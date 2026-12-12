// 쉬는 동안의 렌더러 비용을 잰다 — 최적화 전후 비교용.
//   CDP_PORT=9222 node scripts/dev/perf-idle.mjs <outdir> [seconds=10]
// 앱 페이지 타깃(tauri.localhost · localhost:1420)마다 차례로:
//   1) Performance.getMetrics 차이 + 트레이스(N초) → 메인 스레드 바쁜 비율 · 프레임 · 페인트 수 · 무거운 호출 위치
//   2) CPU 프로파일(N초) → self time 상위 함수
// 원본(trace-*.json · cpu-*.cpuprofile)은 <outdir> 에 남긴다 — DevTools Performance 패널에 그대로 끌어다 볼 수 있다.
// 측정 중에는 앱을 만지지 않는다(조작이 섞이면 "쉬는 비용"이 아니다).
import fs from "node:fs";
import path from "node:path";

const [outdir, secsArg] = process.argv.slice(2);
if (!outdir) { console.error("usage: node perf-idle.mjs <outdir> [seconds]"); process.exit(1); }
const SECS = Number(secsArg ?? 10);
const PORT = Number(process.env.CDP_PORT ?? 9222);
fs.mkdirSync(outdir, { recursive: true });

const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const targets = list.filter((t) => t.type === "page" && /^(http:\/\/tauri\.localhost|tauri:\/\/|http:\/\/localhost:1420)/.test(t.url));
if (!targets.length) { console.error("no app page target on port", PORT); process.exit(2); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect(target) {
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let seq = 0; const pending = new Map(); const listeners = [];
  ws.onmessage = (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); }
    else if (d.method) for (const l of listeners) l(d);
  };
  const send = (method, params = {}) => new Promise((r) => { const id = ++seq; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  return { ws, send, on: (fn) => listeners.push(fn) };
}

const metricMap = (r) => Object.fromEntries((r.result?.metrics ?? []).map((m) => [m.name, m.value]));
const ms = (s) => Math.round(s * 1000);
const site = (d) => `${d.functionName || "(anon)"} ${String(d.url ?? "").replace(/^.*\//, "")}:${d.lineNumber ?? "?"}:${d.columnNumber ?? "?"}`;

function topN(map, n) { return [...map.entries()].sort((a, b) => b[1].dur - a[1].dur).slice(0, n); }

function summarizeTrace(events) {
  const threads = new Map();
  for (const e of events) if (e.ph === "M" && e.name === "thread_name") threads.set(`${e.pid}:${e.tid}`, e.args.name);
  const tname = (e) => threads.get(`${e.pid}:${e.tid}`) ?? "?";
  const counts = {};
  const busy = new Map(); // 스레드 이름 → RunTask 합계(µs)
  const calls = new Map(); // 호출 위치 → { dur, n }
  const timers = new Map(); // 반복 타이머 설치 위치 → { dur: timeout, n }
  for (const e of events) {
    if (e.ph !== "X" && e.ph !== "B" && e.ph !== "I" && e.ph !== "i" && e.ph !== "n") continue;
    counts[e.name] = (counts[e.name] ?? 0) + 1;
    if (e.name === "RunTask" && e.ph === "X") busy.set(tname(e), (busy.get(tname(e)) ?? 0) + (e.dur ?? 0));
    if ((e.name === "FunctionCall" || e.name === "TimerFire" || e.name === "EventDispatch" || e.name === "FireAnimationFrame") && e.ph === "X") {
      const d = e.args?.data ?? {};
      const key = e.name === "FunctionCall" ? `FunctionCall ${site(d)}` : e.name === "EventDispatch" ? `EventDispatch ${d.type}` : e.name;
      const c = calls.get(key) ?? { dur: 0, n: 0 }; c.dur += e.dur ?? 0; c.n++; calls.set(key, c);
    }
    if (e.name === "TimerInstall") {
      const d = e.args?.data ?? {};
      const top = d.stackTrace?.[0];
      const key = `${d.singleShot ? "timeout" : "interval"} ${d.timeout}ms @ ${top ? site(top) : "?"}`;
      const c = timers.get(key) ?? { dur: 0, n: 0 }; c.n++; c.dur = c.n; timers.set(key, c);
    }
  }
  return { counts, busy, calls, timers };
}

async function measureTarget(target, idx) {
  const label = `${idx}-${(target.title || "page").replace(/[^\w가-힣-]+/g, "_").slice(0, 30)}`;
  const { ws, send, on } = await connect(target);
  const out = [`## [${label}] ${target.url}`];

  // 1) 지표 + 트레이스
  await send("Performance.enable", { timeDomain: "timeTicks" });
  const chunks = [];
  let done; const complete = new Promise((r) => (done = r));
  on((d) => {
    if (d.method === "Tracing.dataCollected") chunks.push(...d.params.value);
    if (d.method === "Tracing.tracingComplete") done();
  });
  const m0 = metricMap(await send("Performance.getMetrics"));
  await send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: {
      includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "disabled-by-default-devtools.timeline.frame",
        "disabled-by-default-devtools.timeline.stack", "v8.execute", "blink.user_timing", "toplevel", "cc", "gpu", "viz"],
    },
  });
  await sleep(SECS * 1000);
  const m1 = metricMap(await send("Performance.getMetrics"));
  await send("Tracing.end");
  await complete;
  fs.writeFileSync(path.join(outdir, `trace-${label}.json`), JSON.stringify({ traceEvents: chunks }));

  const d = (k) => (m1[k] ?? 0) - (m0[k] ?? 0);
  const span = SECS;
  out.push(`metrics (${span}s): Task ${ms(d("TaskDuration"))}ms (${(d("TaskDuration") / span * 100).toFixed(1)}%) · Script ${ms(d("ScriptDuration"))}ms · Layout ${ms(d("LayoutDuration"))}ms ×${d("LayoutCount")} · Style ${ms(d("RecalcStyleDuration"))}ms ×${d("RecalcStyleCount")} · JSHeap ${(m1.JSHeapUsedSize / 1048576).toFixed(0)}MB · Nodes ${m1.Nodes}`);

  const s = summarizeTrace(chunks);
  out.push("thread busy (RunTask 합계):");
  for (const [name, us] of [...s.busy.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) out.push(`  ${name}: ${Math.round(us / 1000)}ms (${(us / 1000 / (span * 1000) * 100).toFixed(1)}%)`);
  const pick = ["BeginFrame", "DrawFrame", "Commit", "BeginMainThreadFrame", "Paint", "Layout", "UpdateLayoutTree", "PrePaint", "Layerize",
    "TimerFire", "FunctionCall", "FireAnimationFrame", "EventDispatch", "ParseHTML", "MinorGC", "MajorGC", "V8.GC_SCAVENGER"];
  out.push("counts: " + pick.filter((k) => s.counts[k]).map((k) => `${k} ${s.counts[k]}`).join(" · "));
  out.push("top calls (합계 시간):");
  for (const [k, v] of topN(s.calls, 15)) out.push(`  ${(v.dur / 1000).toFixed(1)}ms ×${v.n}  ${k}`);
  if (s.timers.size) {
    out.push("timer installs:");
    for (const [k, v] of [...s.timers.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 12)) out.push(`  ×${v.n}  ${k}`);
  }

  // 2) CPU 프로파일
  await send("Profiler.enable");
  await send("Profiler.setSamplingInterval", { interval: 500 });
  await send("Profiler.start");
  await sleep(SECS * 1000);
  const prof = (await send("Profiler.stop")).result.profile;
  fs.writeFileSync(path.join(outdir, `cpu-${label}.cpuprofile`), JSON.stringify(prof));
  const dt = new Map(); // node id → self µs
  for (let i = 0; i < prof.samples.length; i++) dt.set(prof.samples[i], (dt.get(prof.samples[i]) ?? 0) + (prof.timeDeltas[i] ?? 0));
  const self = new Map();
  for (const n of prof.nodes) {
    const t = dt.get(n.id) ?? 0; if (!t) continue;
    const key = site(n.callFrame);
    const c = self.get(key) ?? { dur: 0, n: 0 }; c.dur += t; c.n++; self.set(key, c);
  }
  const total = [...self.values()].reduce((a, b) => a + b.dur, 0);
  const idle = self.get("(idle) :-1:-1")?.dur ?? 0;
  out.push(`cpu profile (${SECS}s): non-idle ${((total - idle) / 1000).toFixed(0)}ms`);
  for (const [k, v] of topN(self, 20)) if (!k.startsWith("(idle)")) out.push(`  ${(v.dur / 1000).toFixed(1)}ms  ${k}`);

  ws.close();
  return out.join("\n");
}

const report = [];
for (const [i, t] of targets.entries()) report.push(await measureTarget(t, i));
const text = report.join("\n\n");
fs.writeFileSync(path.join(outdir, "summary.txt"), text);
console.log(text);
