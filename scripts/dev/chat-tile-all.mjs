// 채팅 모양 AI 타일 하네스 조각(`chat-tile-*-harness.mjs`)을 모두 — 또는 고른 것만 — 돌린다.
// vite 는 이 실행기가 **한 벌만** 띄워 조각들이 나눠 쓴다(dev 서버 둘이 같은 `.vite/deps` 를 쓰면 서로의 청크를 지운다).
// 조각마다 `run-harness.mjs --vite-port` 가 제 Edge 를 띄우고 끈다.
//
//   node scripts/dev/chat-tile-all.mjs <outdir> [--jobs 3] [--only 이름일부[,이름일부…]] [--size 1280x860] [--timeout 600]
//
// - 스크린샷은 `<outdir>` 한 곳(조각끼리 이름이 겹치지 않는다) · 조각 로그는 `<outdir>/<조각>.log`.
// - 긴 조각부터 돌린다. 첫 조각의 페이지가 가라앉은 뒤에 나머지를 띄운다 — 찬 vite 의 의존성 최적화 리로드가 다른 조각의 판에 끼지 않게.
// - 끝에 조각별 ok · FAIL 수 · 걸린 시간과 합계를 찍는다. 실패(FAIL · 종료 코드 ≠ 0)가 하나라도 있으면 종료 코드 1.
// - vite 는 **받은 PID 로만** 끈다(성공 · 실패 · 예외 · Ctrl+C). 강제로 죽으면 Windows 의 Node 가 detached 아닌 자식을 함께 거둔다.
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { killTree } from "./kill-harness-edge.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");
const RUN = path.join(HERE, "run-harness.mjs");
const log = (...a) => console.log("[chat-tile-all]", ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function usage(msg) {
  if (msg) console.error("chat-tile-all: " + msg);
  console.error("usage: node scripts/dev/chat-tile-all.mjs <outdir> [--jobs N] [--only 이름일부[,…]] [--size WxH] [--timeout SEC]");
  process.exit(2);
}
const opt = { jobs: 3, only: [], size: "1280x860", timeout: 600 };
const pos = [];
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  const val = () => { if (i + 1 >= argv.length) usage(`${a} 에 값이 없다`); return argv[++i]; };
  if (a === "--jobs") opt.jobs = Math.max(1, Number(val()) || 1);
  else if (a === "--only") opt.only = val().split(",").map((s) => s.trim()).filter(Boolean);
  else if (a === "--size") opt.size = val();
  else if (a === "--timeout") opt.timeout = Number(val());
  else if (a === "-h" || a === "--help") usage();
  else if (a.startsWith("--")) usage(`모르는 옵션 ${a}`);
  else pos.push(a);
}
const outDir = pos[0];
if (!outDir) usage("<outdir> 가 없다");
fs.mkdirSync(outDir, { recursive: true });

const all = fs.readdirSync(HERE).filter((f) => /^chat-tile-.+-harness\.mjs$/.test(f)).sort();
const pieces = opt.only.length ? all.filter((f) => opt.only.some((s) => f.includes(s))) : all;
if (!pieces.length) usage(`고른 조각이 없다(${opt.only.join(",")}) — 있는 것: ${all.join(" ")}`);
const short = (f) => f.replace(/^chat-tile-/, "").replace(/-harness\.mjs$/, "");

// ─── vite (이 실행기가 띄운 것만 끈다) ──────────────────────────────────────────
let vitePid = 0;
const running = new Map(); // run-harness pid -> 조각
function stopAll() {
  for (const pid of running.keys()) killTree(pid); // 러너의 감시 프로세스가 그 판의 Edge · 프로필을 치운다
  running.clear();
  if (vitePid) { killTree(vitePid); vitePid = 0; }
}
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP", "SIGBREAK"]) process.on(sig, () => { log(`${sig} — 정리하고 끝낸다`); stopAll(); process.exit(130); });
process.on("exit", stopAll);

function portFree(port, host) {
  return new Promise((r) => {
    const s = net.createServer();
    s.once("error", (e) => r(e.code === "EADDRNOTAVAIL" || e.code === "EAFNOSUPPORT"));
    s.listen(port, host, () => s.close(() => r(true)));
  });
}
async function pickPort() {
  for (let i = 0; i < 200; i++) {
    const p = 20000 + Math.floor(Math.random() * 20000);
    if ((await portFree(p, "127.0.0.1")) && (await portFree(p, "::1"))) return p;
  }
  throw new Error("빈 포트를 못 찾았다");
}
async function httpStatus(url) {
  try { return (await fetch(url, { signal: AbortSignal.timeout(1500) })).status; } catch { return 0; }
}

// ─── 조각 하나 ──────────────────────────────────────────────────────────────
function runPiece(file, vitePort) {
  const logFile = path.join(outDir, short(file) + ".log");
  const fd = fs.openSync(logFile, "w");
  const t0 = Date.now();
  const child = spawn(process.execPath, [RUN, file, outDir, "--size", opt.size, "--vite-port", String(vitePort), "--timeout", String(opt.timeout)], {
    cwd: REPO, stdio: ["ignore", fd, fd], windowsHide: true,
  });
  running.set(child.pid, file);
  const done = new Promise((r) => {
    child.on("exit", (code, sig) => r(code ?? (sig ? 1 : 0)));
    child.on("error", (e) => { fs.appendFileSync(logFile, `[chat-tile-all] 실행 오류: ${e.message}\n`); r(1); });
  }).then((code) => {
    running.delete(child.pid);
    fs.closeSync(fd);
    const text = fs.readFileSync(logFile, "utf8").split(/\r?\n/);
    const ok = text.filter((l) => l.startsWith("ok  ")).length;
    const fails = text.filter((l) => l.startsWith("FAIL"));
    return { file, code, ok, fails, secs: (Date.now() - t0) / 1000, allOk: text.includes("ALL OK") };
  });
  // 페이지가 가라앉았나 — 러너가 "페이지 적재 끝" 을 찍은 뒤
  const settled = (async () => {
    for (;;) {
      if (fs.readFileSync(logFile, "utf8").includes("페이지 적재 끝")) return true;
      if (!running.has(child.pid)) return false;
      await sleep(300);
    }
  })();
  return { done, settled };
}

// ─── 본 판 ───────────────────────────────────────────────────────────────────
const T0 = Date.now();
let exitCode = 1;
try {
  const viteBin = path.join(REPO, "node_modules", "vite", "bin", "vite.js");
  if (!fs.existsSync(viteBin)) throw new Error(`vite 가 없다(${viteBin}) — npm ci 먼저`);
  const vitePort = await pickPort();
  const vite = spawn(process.execPath, [viteBin, "--port", String(vitePort), "--strictPort"], { cwd: REPO, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  vitePid = vite.pid;
  let viteLog = "", viteExit = null;
  const keep = (b) => { viteLog = (viteLog + b.toString()).slice(-4000); };
  vite.stdout.on("data", keep); vite.stderr.on("data", keep);
  vite.on("exit", (c) => { viteExit = c; });
  log(`vite ${vitePort} 띄움 (pid ${vite.pid}) · 조각 ${pieces.length}개 · 동시 ${opt.jobs}`);
  const tv = Date.now();
  while ((await httpStatus(`http://localhost:${vitePort}/`)) !== 200) {
    if (viteExit !== null) throw new Error(`vite 가 끝나 버렸다 (코드 ${viteExit})\n${viteLog}`);
    if (Date.now() - tv > 90_000) throw new Error(`vite 가 90초 안에 200 을 안 준다\n${viteLog}`);
    await sleep(300);
  }

  const results = [];
  // 긴 조각부터(파일 크기 ≈ 걸리는 시간) — 끝에 긴 것 하나만 홀로 도는 꼬리를 줄인다
  const queue = [...pieces].sort((a, b) => fs.statSync(path.join(HERE, b)).size - fs.statSync(path.join(HERE, a)).size);
  const start = (file) => {
    log(`시작 ${short(file)}`);
    const r = runPiece(file, vitePort);
    r.done.then((x) => {
      results.push(x);
      log(`끝 ${short(file).padEnd(8)} ok ${x.ok} · FAIL ${x.fails.length} · ${x.secs.toFixed(1)}s${x.code ? ` · 종료 코드 ${x.code}` : ""}`);
    });
    return r;
  };
  // 첫 조각이 페이지를 데운 뒤 나머지
  const first = start(queue.shift());
  await first.settled;
  const worker = async () => { while (queue.length) await start(queue.shift()).done; };
  const workers = [first.done.then(worker)];
  for (let j = 1; j < opt.jobs; j++) workers.push(worker());
  await Promise.all(workers);

  results.sort((a, b) => pieces.indexOf(a.file) - pieces.indexOf(b.file));
  console.log("");
  for (const x of results) {
    console.log(`${short(x.file).padEnd(8)} ok ${String(x.ok).padStart(4)} · FAIL ${String(x.fails.length).padStart(3)} · ${x.secs.toFixed(1).padStart(6)}s${x.code ? ` · 종료 코드 ${x.code}` : ""}`);
    for (const f of x.fails) console.log("    " + f);
  }
  const okN = results.reduce((s, x) => s + x.ok, 0);
  const failN = results.reduce((s, x) => s + x.fails.length, 0);
  const broken = results.filter((x) => x.code !== 0 || !x.allOk).length;
  console.log(`합계 ok ${okN} · FAIL ${failN}${broken ? ` · 끝까지 못 간 조각 ${broken}` : ""} · ${((Date.now() - T0) / 1000).toFixed(1)}s (동시 ${opt.jobs})`);
  exitCode = failN === 0 && broken === 0 ? 0 : 1;
} catch (e) {
  log("실패:", e?.message ?? e);
  exitCode = 1;
} finally {
  stopAll();
}
process.exit(exitCode);
