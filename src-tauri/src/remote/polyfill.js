// Aynx 원격 창 폴리필 — 관문이 앱 셸(index.html)의 **첫 스크립트**로 끼워 `window.__TAURI_INTERNALS__` 를 관문 ws 로 세운다.
// 빌드를 거치지 않는 그대로의 파일이다(CSP `script-src 'self'` — 인라인 스크립트·스타일을 쓰지 않는다). 프레임 모양은 `remote/frames.rs` 와 맞춘다.
// 앱 명령의 문은 관문 `remote/deny.rs` 하나다 — 여기서는 재확인 표 받기와 `NOOP` 만 한다.
// 재확인 암호는 `POST /remote/reauth` 몸으로만 간다 — ws 프레임에 싣지 않는다.
// 앱 껍데기 절의 메시지 모양은 Android 앱의 다리(`android/app/src/main/java/io/github/lzyxion/aynx/Bridge.kt` 머리말)와 맞춘다.
// 프런트가 보는 것은 `__AYNX_DEVICE__`(saveBlob · share · alerts · app · voice · takeOpen) 와 `aynx-device-share` · `aynx-device-update` · `aynx-device-open` 이벤트뿐이다.
// 브라우저에서는 모두 없다.
"use strict";
(() => {
  const polyfillAt = Math.round(performance.now());
  const meta = document.querySelector('meta[name="aynx-remote"]');
  if (!meta) return;
  let boot;
  try {
    boot = JSON.parse(meta.getAttribute("content") || "{}");
  } catch {
    return;
  }
  meta.remove(); // 부팅 표는 DOM 에 남기지 않는다
  const LABEL = String(boot.label || "");
  const GEN = Number(boot.gen) >>> 0;
  // 셸의 처음 `<html lang>` 은 고정값이라 보지 않는다 — 앱이 `setLocale` 로 적은 뒤의 값만 따른다.
  let lang = boot.lang === "en" ? "en" : "ko";
  new MutationObserver(() => {
    const l = document.documentElement.lang;
    if (l === "en" || l === "ko") lang = l;
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
  const L = (pair) => (lang === "en" ? pair[1] : pair[0]);
  const UNSUPPORTED = ["원격에서는 할 수 없습니다", "Not available in the remote client"];
  const CLOSED = ["원격 연결이 끊겼습니다", "The remote connection was closed"];
  const CANCELLED = ["마스터 암호 확인을 취소했습니다", "Master password check cancelled"];
  const PLUGIN_LABEL = {
    "plugin:opener|open_path": ["메인 PC 에서 파일 열기", "Open a file on the main PC"],
    "plugin:opener|reveal_item_in_dir": ["탐색기에서 보기", "Show in File Explorer"],
    "plugin:dialog|open": ["파일·폴더 고르기", "Choose a file or folder"],
    "plugin:dialog|save": ["저장 위치 고르기", "Choose where to save"],
    "plugin:drag|start_drag": ["탐색기로 끌어내기", "Drag out to File Explorer"],
  };
  const REAUTH_LABEL = {
    approve_operation: ["작업안 승인", "Approve a task plan"],
    modify_operation_targets: ["작업안 대상 고치기", "Change task plan targets"],
    delegation_set_target: ["호스트의 AI 권한 바꾸기", "Change a host's AI permission"],
    db_ai_set: ["DB 연결의 AI 권한 바꾸기", "Change a DB connection's AI permission"],
    orchestration_approve_verify: ["오케스트레이션 검증 실행", "Run orchestration verification"],
    orchestration_override_verify: ["오케스트레이션 검증 실패 덮어쓰기", "Override a failed orchestration verification"],
    orchestration_delete_archived: ["보관한 앨범 영구 삭제", "Permanently delete an archived album"],
  };
  const unsupportedFor = (cmd) => `${L(UNSUPPORTED)} — ${PLUGIN_LABEL[cmd] ? L(PLUGIN_LABEL[cmd]) : cmd}`;
  const REAUTH = new Set(Array.isArray(boot.reauth) ? boot.reauth.map(String) : []);
  // 이름은 모두 `deny.rs` 의 UNSUPPORTED 여야 한다(시험 `polyfill_noops_are_unsupported`).
  const NOOP = new Set(["set_app_icon", "focus_window", "take_tray_intent"]);

  // ── 콜백 표 ──
  const callbacks = new Map();
  let nextCallback = 1;
  function transformCallback(callback, once = false) {
    const id = nextCallback++;
    callbacks.set(id, (data) => {
      if (once) callbacks.delete(id);
      return callback && callback(data);
    });
    return id;
  }
  function unregisterCallback(id) {
    callbacks.delete(id);
  }
  function runCallback(id, data) {
    const cb = callbacks.get(id);
    if (cb) cb(data);
  }
  const listenerCallbacks = new Map();

  // ── 접속 계측 ──
  const RESUME_KEY = "aynx-timing-resume";
  const marks = Object.create(null);
  marks.polyfill = polyfillAt;
  let bootReported = false;
  let rtts = [];
  let queueMaxMs = 0;
  let textBytes = 0;
  let binaryBytes = 0;

  function mark(name) {
    if (typeof name !== "string" || !/^[a-z0-9:-]{1,40}$/.test(name)) return;
    const done = name === "boot-done";
    const limit = done || bootReported ? 64 : 63;
    if (!(name in marks) && Object.keys(marks).length < limit) marks[name] = Math.round(performance.now());
    if (!done || bootReported || !ready || ws?.readyState !== 1) return;
    bootReported = true;
    setTimeout(() => {
      reportTiming("settle");
      rtts = null;
    }, 10000);
    reportTiming("boot");
  }
  window.__AYNX_TIMING__ = { mark };

  function takeResume() {
    try {
      const raw = sessionStorage.getItem(RESUME_KEY);
      if (!raw) return;
      sessionStorage.removeItem(RESUME_KEY);
      const saved = JSON.parse(raw);
      const resume = {};
      for (const key of ["awayMs", "probeMs", "reloaded", "closeReload", "readyBefore", "aliveMs"]) {
        if (Number.isFinite(saved?.[key])) resume[key] = saved[key];
      }
      if (Object.keys(resume).length) return resume;
    } catch {}
  }

  function bootTiming() {
    const rounded = (n) => Number.isFinite(n) ? Math.round(n) : 0;
    const navigation = performance.getEntriesByType?.("navigation")?.[0];
    const nav = {};
    for (const key of ["responseStart", "responseEnd", "domInteractive", "domContentLoadedEventEnd", "loadEventEnd", "transferSize"]) {
      nav[key] = rounded(navigation?.[key]);
    }
    const bundle = { count: 0, transferSize: 0, encodedBodySize: 0, decodedBodySize: 0, responseEnd: 0 };
    const largest = { duration: 0, transferSize: 0, decodedBodySize: 0 };
    for (const entry of performance.getEntriesByType?.("resource") ?? []) {
      try {
        if (!new URL(entry.name, location.origin).pathname.startsWith("/_app/")) continue;
      } catch {
        continue;
      }
      bundle.count++;
      bundle.transferSize += rounded(entry.transferSize);
      bundle.encodedBodySize += rounded(entry.encodedBodySize);
      bundle.decodedBodySize += rounded(entry.decodedBodySize);
      bundle.responseEnd = Math.max(bundle.responseEnd, rounded(entry.responseEnd));
      if (bundle.count === 1 || entry.decodedBodySize > largest.decodedBodySize) {
        largest.duration = rounded(entry.duration);
        largest.transferSize = rounded(entry.transferSize);
        largest.decodedBodySize = rounded(entry.decodedBodySize);
      }
    }
    rtts.sort((a, b) => a - b);
    const count = rtts.length;
    const percentile = (q) => rtts[Math.ceil(count * q) - 1] ?? 0;
    const ipc = { count, p50: percentile(0.5), p90: percentile(0.9), max: percentile(1), queueMaxMs };
    return { marks: { ...marks }, ipc, rx: { textBytes, binaryBytes }, nav, bundle, largest };
  }

  function reportTiming(phase, resume) {
    if (reloading || !ready || ws?.readyState !== 1) return;
    try {
      const data = phase === "resume" ? { resume } : bootTiming();
      if (phase === "boot") {
        const saved = takeResume();
        if (saved) data.resume = saved;
      }
      console.info("[aynx] timing", phase, data);
      ws.send(JSON.stringify({ t: "timing", v: 1, phase, data }));
    } catch {
      /* 계측 실패로 부팅을 막지 않는다 */
    }
  }

  // ── ws ──
  let ws = null;
  let ready = false;
  let version = null;
  const versionWaiters = [];
  const queue = [];
  const pending = new Map();
  let nextId = 1;
  let reloading = false;

  function reloadSoon(ms, resume) {
    if (reloading) return;
    reloading = true;
    for (const p of pending.values()) p.reject(L(CLOSED));
    pending.clear();
    queue.length = 0;
    // 끊어진 창은 즉시 가린다. 오프라인에서 바로 새로 읽으면 브라우저 오류 쪽에 갇힌다.
    function cover() {
      document.body.inert = true;
      document.body.style.display = "none";
      const notice = document.createElement("div");
      notice.setAttribute("role", "status");
      notice.textContent = L(["메인 PC에 다시 연결하는 중…", "Reconnecting to the main PC…"]);
      Object.assign(notice.style, {
        position: "fixed", inset: "0", display: "grid", placeItems: "center",
        background: "#1e1f24", color: "#e8e8ea", font: "14px system-ui, sans-serif",
      });
      document.documentElement.append(notice);
    }
    if (document.body) cover();
    else document.addEventListener("DOMContentLoaded", cover, { once: true });

    // 공개 정적 파일로 도달 여부만 확인한다. 인증과 1회용 연결 표 발급은 다음 부팅에서 다시 한다.
    let delay = 1000;
    let timer = setTimeout(check, ms);
    let busy = false;
    function retryNow() {
      clearTimeout(timer);
      void check();
    }
    window.addEventListener("online", retryNow);
    async function check() {
      if (busy) return;
      busy = true;
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 4000);
      try {
        const response = await fetch("/remote/gate.css", {
          cache: "no-store", credentials: "omit", redirect: "error", signal: controller.signal,
        });
        if (response.status !== 200) throw new Error("gateway unavailable");
      } catch {
        busy = false;
        timer = setTimeout(check, delay);
        delay = Math.min(8000, delay * 2);
        return;
      } finally {
        clearTimeout(timeout);
      }
      try {
        sessionStorage.setItem(RESUME_KEY, JSON.stringify(resume));
      } catch {}
      location.reload();
    }
  }

  function sendNow(frame, request) {
    if (request) {
      request.sentAt = performance.now();
      if (request.queuedAt !== undefined) queueMaxMs = Math.max(queueMaxMs, Math.round(request.sentAt - request.queuedAt));
    }
    ws.send(frame);
  }

  function send(frame, request) {
    if (reloading) return;
    if (ready && ws && ws.readyState === 1) sendNow(frame, request);
    else {
      if (request) request.queuedAt = performance.now();
      queue.push({ frame, request });
    }
  }

  function takePending(id, receivedAt) {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    if (rtts && p.sentAt !== undefined) rtts.push(Math.round(receivedAt - p.sentAt));
    return p;
  }

  function connect() {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    const started = performance.now();
    ws = new WebSocket(`${scheme}://${location.host}/remote/ws?t=${encodeURIComponent(String(boot.ticket || ""))}`);
    ws.binaryType = "arraybuffer";
    ws.onopen = () => mark("ws-open");
    ws.onmessage = (ev) => {
      if (typeof ev.data === "string") {
        textBytes += ev.data.length;
        onText(ev.data);
      } else {
        binaryBytes += ev.data.byteLength;
        onBinary(ev.data);
      }
    };
    ws.onclose = () => reloadSoon(ready ? 1500 : 4000, {
      closeReload: 1, readyBefore: ready ? 1 : 0, aliveMs: Math.round(performance.now() - started),
    });
    ws.onerror = () => {};
  }

  function onText(text) {
    const receivedAt = rtts && performance.now();
    let m;
    try {
      m = JSON.parse(text);
    } catch {
      return;
    }
    switch (m.t) {
      case "hello":
        mark("hello");
        version = m.version;
        for (const w of versionWaiters.splice(0)) w(version);
        ready = true;
        for (const { frame, request } of queue.splice(0)) sendNow(frame, request);
        break;
      case "res": {
        const p = takePending(m.id, receivedAt);
        if (!p) return;
        if (m.ok) p.resolve(m.b);
        else p.reject(m.b);
        break;
      }
      case "event":
        runCallback(m.h, { event: m.e, id: m.i, payload: m.p });
        break;
      case "bye":
        console.warn("[remote] 관문이 연결을 닫습니다:", m.reason);
        break;
    }
  }

  const decoder = new TextDecoder();
  function onBinary(buf) {
    const v = new DataView(buf);
    const kind = v.getUint8(0);
    if (kind === 1) {
      if (v.getUint32(1, true) !== GEN) return; // 옛 연결의 늦은 메시지
      const cb = v.getUint32(5, true);
      const index = v.getUint32(9, true);
      const raw = v.getUint8(13) === 1;
      const body = buf.slice(14);
      let message;
      try {
        message = raw ? body : JSON.parse(decoder.decode(body));
      } catch {
        return;
      }
      runCallback(cb, { message, index });
    } else if (kind === 2) {
      const id = v.getUint32(1, true);
      const p = takePending(id, rtts && performance.now());
      if (!p) return;
      p.resolve(buf.slice(5));
    }
  }

  // tauri 의 processIpcMessage 와 같은 규칙.
  function replacer(_key, value) {
    if (value && typeof value === "object" && typeof value.__TAURI_TO_IPC_KEY__ === "function") {
      return value.__TAURI_TO_IPC_KEY__();
    }
    return value;
  }

  function headersObject(options) {
    const out = {};
    const h = options && options.headers;
    if (!h) return out;
    const entries = typeof h.entries === "function" && !Array.isArray(h) ? Array.from(h.entries()) : Array.isArray(h) ? h : Object.entries(h);
    for (const [k, val] of entries) out[k] = String(val);
    return out;
  }

  function call(frameFor, isInvoke = false) {
    return new Promise((resolve, reject) => {
      if (reloading) return reject(L(CLOSED));
      const id = nextId++;
      const p = { resolve, reject };
      pending.set(id, p);
      send(frameFor(id), isInvoke && rtts ? p : null);
    });
  }

  function remoteInvoke(cmd, args, options, reauth) {
    const raw = args instanceof ArrayBuffer ? new Uint8Array(args) : ArrayBuffer.isView(args) ? new Uint8Array(args.buffer, args.byteOffset, args.byteLength) : null;
    if (raw) {
      return call((id) => {
        const head = new TextEncoder().encode(JSON.stringify({ cmd, headers: headersObject(options) }));
        const out = new Uint8Array(9 + head.length + raw.length);
        const dv = new DataView(out.buffer);
        out[0] = 3;
        dv.setUint32(1, id, true);
        dv.setUint32(5, head.length, true);
        out.set(head, 9);
        out.set(raw, 9 + head.length);
        return out.buffer;
      }, true);
    }
    const json = JSON.stringify(args === undefined ? {} : args, replacer);
    const extra = reauth ? `,"reauth":${JSON.stringify(reauth)}` : "";
    return call((id) => `{"t":"invoke","id":${id},"cmd":${JSON.stringify(cmd)},"args":${json},"headers":${JSON.stringify(headersObject(options))}${extra}}`, true);
  }

  // ── 재확인 ──
  let reauthChain = Promise.resolve();
  // 앱 껍데기의 생체 인증 저장분 `{get, clear}` — 아래 앱 껍데기 절이 채운다. 브라우저에서는 늘 null.
  let shellCred = null;

  async function postReauth(body) {
    let res;
    try {
      res = await fetch("/remote/reauth", {
        method: "POST",
        credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch {
      return { status: 0, data: {} };
    }
    let data = {};
    try {
      data = await res.json();
    } catch {}
    return { status: res.status, data };
  }

  function reauthFailure(r) {
    if (r.status === 429) {
      const s = Math.ceil((Number(r.data.retryAfterMs) || 0) / 1000);
      return L([`잠시 뒤 다시 하세요 (${s}초)`, `Try again in a moment (${s}s)`]);
    }
    if (r.status === 401 && r.data.error === "session") return L(["원격 세션이 끝났습니다 — 다시 여세요", "The remote session has ended — open it again"]);
    if (r.status === 401) return L(["마스터 암호가 맞지 않습니다", "Wrong master password"]);
    return L(["마스터 암호를 확인하지 못했습니다", "Couldn't check the master password"]);
  }

  // 앱이 뜨기 전에만 쓰는 암호 칸. 앱의 단축키가 가로채지 않게 키 이벤트는 여기서 멈춘다.
  function askMaster(cmd) {
    return new Promise((resolve, reject) => {
      const veil = document.createElement("div");
      Object.assign(veil.style, {
        position: "fixed", inset: "0", zIndex: "2147483647", display: "flex", alignItems: "center", justifyContent: "center",
        background: "rgba(0,0,0,.45)", font: "14px system-ui, sans-serif",
      });
      const box = document.createElement("form");
      Object.assign(box.style, {
        background: "#1e1f24", color: "#e8e8ea", padding: "20px", borderRadius: "10px", width: "min(360px, calc(100vw - 32px))",
        boxShadow: "0 12px 40px rgba(0,0,0,.4)", display: "flex", flexDirection: "column", gap: "10px",
      });
      box.setAttribute("role", "dialog");
      box.setAttribute("aria-modal", "true");
      const title = document.createElement("strong");
      title.textContent = L(["마스터 암호 확인", "Confirm master password"]);
      const lead = document.createElement("div");
      lead.textContent = L([
        "원격에서 이 일을 하려면 메인 PC 볼트의 마스터 암호를 다시 확인합니다. 확인하면 5분 동안은 다시 묻지 않습니다.",
        "To do this remotely, confirm the master password of the main PC's vault again. Once confirmed, you won't be asked again for 5 minutes.",
      ]);
      lead.style.opacity = "0.8";
      const what = document.createElement("code");
      what.textContent = REAUTH_LABEL[cmd] ? L(REAUTH_LABEL[cmd]) : cmd;
      what.style.opacity = "0.6";
      const input = document.createElement("input");
      input.type = "password";
      input.autocomplete = "current-password";
      input.maxLength = 1024;
      input.setAttribute("aria-label", L(["마스터 암호", "Master password"]));
      Object.assign(input.style, {
        padding: "8px", borderRadius: "6px", border: "1px solid #444", background: "#111216", color: "inherit", font: "inherit",
      });
      const msg = document.createElement("div");
      msg.setAttribute("role", "status");
      msg.style.color = "#ff8a80";
      msg.style.minHeight = "1.2em";
      const row = document.createElement("div");
      Object.assign(row.style, { display: "flex", gap: "8px", justifyContent: "flex-end" });
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.textContent = L(["취소", "Cancel"]);
      const ok = document.createElement("button");
      ok.type = "submit";
      ok.textContent = L(["확인", "OK"]);
      for (const b of [cancel, ok]) Object.assign(b.style, { padding: "6px 14px", borderRadius: "6px", border: "1px solid #555", background: "#2b2d34", color: "inherit", font: "inherit" });
      row.append(cancel, ok);
      box.append(title, lead, what, input, msg, row);
      veil.append(box);
      const done = (fn) => {
        input.value = "";
        veil.remove();
        fn();
      };
      for (const type of ["keydown", "keyup", "keypress"]) {
        veil.addEventListener(type, (e) => {
          if (type === "keydown" && e.key === "Escape") done(() => reject(L(CANCELLED)));
          e.stopPropagation();
        });
      }
      cancel.addEventListener("click", () => done(() => reject(L(CANCELLED))));
      box.addEventListener("submit", async (e) => {
        e.preventDefault();
        if (!input.value) return;
        ok.disabled = true;
        msg.textContent = "";
        const r = await postReauth({ cmd, password: input.value });
        ok.disabled = false;
        if (r.status === 200 && typeof r.data.ticket === "string") return done(() => resolve(r.data.ticket));
        input.value = "";
        msg.textContent = reauthFailure(r);
        input.focus();
      });
      document.body.append(veil);
      input.focus();
    });
  }

  // 앱이 건 모달 손잡이(`src/lib/app/remote-dialog.svelte.ts`) — 앱이 뜨기 전에는 없다.
  function appUi(name) {
    const ui = window.__AYNX_REMOTE_UI__;
    return ui && typeof ui[name] === "function" ? ui : null;
  }

  // 표 수명(`auth.rs` REAUTH_TTL 60초)보다 짧아야 한다 — 확인이 이보다 오래 걸렸으면 표를 새로 받는다.
  const REAUTH_FRESH_MS = 45000;

  // 앱 모달은 `submit` 을 부를 뿐 암호를 쥐지 않는다.
  function reauthTicket(cmd) {
    const run = async () => {
      const started = Date.now();
      const first = await postReauth({ cmd });
      if (first.status === 200 && typeof first.data.ticket === "string") {
        // 관문이 이 세션의 유지 시간 안이라고 판정했다(판정은 관문뿐 — 여기서 기억하지 않는다).
        if (first.data.fresh === true) return first.data.ticket;
        const ui = appUi("reauth");
        if (!ui) return first.data.ticket;
        await ui.reauth({ cmd, hasMaster: false }); // 취소면 거절이 그대로 위로
        if (Date.now() - started < REAUTH_FRESH_MS) return first.data.ticket;
        const again = await postReauth({ cmd });
        if (again.status === 200 && typeof again.data.ticket === "string") return again.data.ticket;
        throw reauthFailure(again);
      }
      if (first.status === 400 && first.data.error === "password") {
        // 취소 · 실패면 아래 암호 칸으로 그대로 넘어간다.
        const secret = shellCred ? await shellCred.get() : null;
        if (typeof secret === "string") {
          const r = await postReauth({ cmd, password: secret });
          if (r.status === 200 && typeof r.data.ticket === "string") return r.data.ticket;
          if (r.status === 401 && r.data.error === "bad") shellCred.clear();
        }
        const ui = appUi("reauth");
        if (ui) return ui.reauth({ cmd, hasMaster: true, submit: (password) => postReauth({ cmd, password: String(password) }) });
        return askMaster(cmd);
      }
      throw reauthFailure(first);
    };
    const next = reauthChain.then(run, run);
    reauthChain = next.catch(() => {});
    return next;
  }


  // ── 플러그인 가르기 ──
  const resolved = (v) => () => Promise.resolve(v);

  function dialogMessage(a) {
    // 아래 단추·결과 글자 규칙은 `src/lib/remote-dialog.ts` 의 `dialogChoices` 와 같아야 한다.
    const ui = appUi("message");
    if (ui) {
      return Promise.resolve(ui.message({ message: a && a.message, title: a && a.title, kind: a && a.kind, buttons: a && a.buttons }));
    }
    const message = String((a && a.message) || "");
    const text = a && a.title ? `${a.title}\n\n${message}` : message;
    const b = a && a.buttons;
    if (b === "YesNo") return Promise.resolve(window.confirm(text) ? "Yes" : "No");
    if (b === "OkCancel") return Promise.resolve(window.confirm(text) ? "Ok" : "Cancel");
    if (b === "YesNoCancel") return Promise.resolve(window.confirm(text) ? "Yes" : "Cancel");
    if (b && b.OkCancelCustom) return Promise.resolve(window.confirm(text) ? b.OkCancelCustom[0] : b.OkCancelCustom[1]);
    if (b && b.YesNoCancelCustom) return Promise.resolve(window.confirm(text) ? b.YesNoCancelCustom[0] : b.YesNoCancelCustom[2]);
    window.alert(text);
    return Promise.resolve(b && b.OkCustom ? b.OkCustom : "Ok");
  }

  function notify(a) {
    const o = (a && a.options) || a || {};
    try {
      if (window.Notification && Notification.permission === "granted") new Notification(o.title || "Aynx", { body: o.body });
    } catch {}
    return Promise.resolve(null);
  }

  const windowGetters = {
    is_maximized: () => false,
    is_minimized: () => false,
    is_fullscreen: () => false,
    is_focused: () => document.hasFocus(),
    is_visible: () => true,
    is_decorated: () => false,
    is_resizable: () => true,
    is_maximizable: () => false,
    is_minimizable: () => false,
    is_closable: () => false,
    is_enabled: () => true,
    is_always_on_top: () => false,
    scale_factor: () => window.devicePixelRatio || 1,
    inner_size: () => ({ width: Math.round(innerWidth * (devicePixelRatio || 1)), height: Math.round(innerHeight * (devicePixelRatio || 1)) }),
    outer_size: () => ({ width: Math.round(outerWidth * (devicePixelRatio || 1)), height: Math.round(outerHeight * (devicePixelRatio || 1)) }),
    inner_position: () => ({ x: 0, y: 0 }),
    outer_position: () => ({ x: 0, y: 0 }),
    title: () => document.title,
    theme: () => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"),
    get_all_windows: () => [LABEL],
  };

  const PLUGINS = {
    // null = 그대로 관문으로 — `capabilities/remote.json` 이 여는 것만 둔다.
    "event|listen": (a) =>
      call((id) => JSON.stringify({ t: "listen", id, event: a.event, target: a.target, handler: a.handler })).then((eventId) => {
        listenerCallbacks.set(eventId, a.handler);
        return eventId;
      }),
    "event|unlisten": (a) => call((id) => JSON.stringify({ t: "unlisten", id, event: a.event, eventId: a.eventId })),
    "event|emit": null,
    "event|emit_to": null,
    "path|*": null,
    // 보안 컨텍스트(tailscale serve 의 https)에서만 된다.
    "clipboard-manager|read_text": () => navigator.clipboard.readText(),
    "clipboard-manager|write_text": (a) => navigator.clipboard.writeText(String((a && (a.text ?? (a.data && a.data.plainText && a.data.plainText.text))) || "")),
    "opener|open_url": (a) => {
      window.open(String(a.url), "_blank", "noopener");
      return Promise.resolve(null);
    },
    "opener|open_path": () => Promise.reject(unsupportedFor("plugin:opener|open_path")),
    "opener|reveal_item_in_dir": () => Promise.reject(unsupportedFor("plugin:opener|reveal_item_in_dir")),
    "notification|is_permission_granted": () =>
      Promise.resolve(window.Notification ? Notification.permission === "granted" : false),
    "notification|request_permission": () =>
      window.Notification ? Notification.requestPermission() : Promise.resolve("denied"),
    "notification|notify": notify,
    "dialog|message": dialogMessage,
    "dialog|ask": (a) => dialogMessage({ ...a, buttons: "YesNo" }).then((r) => r === "Yes"),
    "dialog|confirm": (a) => dialogMessage({ ...a, buttons: "OkCancel" }).then((r) => r === "Ok"),
    "dialog|open": () => Promise.reject(unsupportedFor("plugin:dialog|open")),
    "dialog|save": () => Promise.reject(unsupportedFor("plugin:dialog|save")),
    "drag|start_drag": () => Promise.reject(unsupportedFor("plugin:drag|start_drag")),
    "app|version": () => (version !== null ? Promise.resolve(version) : new Promise((r) => versionWaiters.push(r))),
    "app|name": resolved("Aynx"),
    // CSS zoom 은 웹뷰 확대와 달리 px 값에도 곱해진다 — `--css-zoom` 을 빼면 폰 배치의 `--app-h` 높이가 어긋난다.
    "webview|set_webview_zoom": (a) => {
      const factor = String(Number(a && a.value) || 1);
      document.documentElement.style.zoom = factor;
      document.documentElement.style.setProperty("--css-zoom", factor);
      return Promise.resolve(null);
    },
  };

  function pluginHandler(cmd) {
    const name = cmd.slice("plugin:".length);
    if (Object.prototype.hasOwnProperty.call(PLUGINS, name)) return PLUGINS[name] === null ? "pass" : PLUGINS[name];
    const plugin = name.split("|")[0];
    const command = name.split("|")[1] || "";
    if (Object.prototype.hasOwnProperty.call(PLUGINS, `${plugin}|*`)) return PLUGINS[`${plugin}|*`] === null ? "pass" : PLUGINS[`${plugin}|*`];
    if (plugin === "window" || plugin === "webview") {
      if (Object.prototype.hasOwnProperty.call(windowGetters, command)) return () => Promise.resolve(windowGetters[command]());
      if (/^(show|hide|close|destroy|minimize|unminimize|maximize|unmaximize|toggle_maximize|start_dragging|start_resize_dragging|set_[a-z_]+|center|request_user_attention|webview_show|webview_hide|webview_close)$/.test(command)) {
        return resolved(null);
      }
    }
    return null;
  }

  function invoke(cmd, args = {}, options) {
    if (typeof cmd === "string" && cmd.startsWith("plugin:")) {
      const h = pluginHandler(cmd);
      if (h === null) {
        console.error(`[remote] 원격에서 지원하지 않는 플러그인 명령: ${cmd}`);
        return Promise.reject(unsupportedFor(cmd));
      }
      if (h !== "pass") {
        try {
          return Promise.resolve(h(args || {}));
        } catch (e) {
          return Promise.reject(String(e));
        }
      }
    }
    if (NOOP.has(cmd)) return Promise.resolve(null);
    if (REAUTH.has(cmd)) return reauthTicket(cmd).then((ticket) => remoteInvoke(cmd, args, options, ticket));
    return remoteInvoke(cmd, args, options);
  }

  function convertFileSrc(filePath) {
    return `${location.origin}/remote/asset?path=${encodeURIComponent(String(filePath))}`;
  }

  window.__AYNX_REMOTE__ = true;
  window.__AYNX_REMOTE_DEVICE__ = String(boot.device || "");
  // 비밀이 아니다 — 기기 목록이 이미 내보내는 값.
  window.__AYNX_REMOTE_DEVICE_ID__ = String(boot.deviceId || "");
  window.__AYNX_REMOTE_REAUTH__ = (what) => reauthTicket(String(what || "")).then(() => true);
  window.__TAURI_INTERNALS__ = {
    invoke,
    transformCallback,
    unregisterCallback,
    runCallback,
    callbacks,
    convertFileSrc,
    metadata: {
      currentWindow: { label: LABEL },
      currentWebview: { windowLabel: LABEL, label: LABEL },
    },
    plugins: { path: { sep: String(boot.sep || "/"), delimiter: String(boot.delimiter || ":") } },
  };
  window.__TAURI_EVENT_PLUGIN_INTERNALS__ = {
    unregisterListener(_event, eventId) {
      const handler = listenerCallbacks.get(eventId);
      listenerCallbacks.delete(eventId);
      if (handler !== undefined) unregisterCallback(handler);
    },
  };

  // 원격 세션의 무입력 시계를 되감는다.
  let lastActive = 0;
  const active = () => {
    const now = Date.now();
    if (now - lastActive < 20000) return;
    lastActive = now;
    send('{"t":"active"}');
  };
  for (const type of ["keydown", "pointerdown", "wheel", "touchstart"]) {
    window.addEventListener(type, active, { capture: true, passive: true });
  }

  // 폰 브라우저는 뒤로 간 탭의 연결을 소리 없이 끊기도 한다(열린 것처럼 보이는 죽은 소켓) — 돌아오면 답을 확인하고 없으면 다시 읽는다.
  const RESUME_PROBE_TIMEOUT_MS = 2500;
  let hiddenAt = 0;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      hiddenAt = Date.now();
      return;
    }
    const away = hiddenAt ? Date.now() - hiddenAt : 0;
    hiddenAt = 0;
    if (away >= 10000) probeConnection(away);
  });
  let probing = false;
  window.addEventListener("online", () => probeConnection(0));
  function probeConnection(away) {
    if (probing || reloading || !ready || !ws || ws.readyState !== 1) return;
    probing = true;
    const sock = ws;
    const probeAt = performance.now();
    const timer = setTimeout(() => {
      try {
        sock.close();
      } catch {
        /* 이미 닫힘 */
      }
      reloadSoon(0, { awayMs: away, probeMs: RESUME_PROBE_TIMEOUT_MS, reloaded: 1 });
    }, RESUME_PROBE_TIMEOUT_MS);
    const answered = () => {
      probing = false;
      clearTimeout(timer);
      reportTiming("resume", { awayMs: away, probeMs: Math.round(performance.now() - probeAt) });
    };
    remoteInvoke("tray_status", {}).then(answered, answered);
  }

  // ── 앱 껍데기(Aynx Android) ── 앱이 관문 출처의 주 프레임에만 `AynxAndroid` 를 넣는다. 없으면 이 절은 아무것도 하지 않는다.
  const shell = window.AynxAndroid;
  if (shell && typeof shell.postMessage === "function") {
    const post = (m) => {
      try {
        shell.postMessage(JSON.stringify(m));
      } catch {}
    };
    const waits = new Map();
    let nextShellId = 1;
    // 답이 `ms` 안에 오지 않으면 `late(resolve, reject)`.
    const ask = (msg, ms, late) =>
      new Promise((resolve, reject) => {
        const id = nextShellId++;
        const timer = setTimeout(() => {
          waits.delete(id);
          late(resolve, reject);
        }, ms);
        waits.set(id, (m) => {
          clearTimeout(timer);
          waits.delete(id);
          resolve(m);
        });
        post({ ...msg, id });
      });
    const PERMS = ["granted", "default", "denied"];
    let notifyPerm = "default";
    const takePerm = (v) => {
      if (PERMS.includes(v)) notifyPerm = v;
      return notifyPerm;
    };
    // 앱이 턴 완료 · 권한 대기 · 작업안 승인 대기를 관문 알림 길로 직접 받는다. 첫 `state` 답에서 정해진다.
    let deviceAlerts = false;
    // 앱 버전 `{version, update}` — `state` 전에는 undefined, `app` 을 보내지 않는 앱(0.1.15)이면 null.
    // `update` = 릴리스 빌드라 Release APK 로 덮어 깔 수 있다. 앱은 설치하지 않고, 프런트가 APK 주소를 `opener|open_url` 로 바깥 브라우저에 연다.
    let deviceApp;
    // 기기에 음성 인식 화면을 띄울 앱이 있다. 첫 `state` 답에서 정해진다(0.1.16 까지의 앱은 보내지 않아 false).
    let deviceVoice = false;
    // 알림을 눌러 온 열 곳 — 한 번 가져가면 비운다.
    let deviceOpen = null;
    // `hello` 답 바로 뒤에 오면 앱 스크립트가 아직 듣지 않는다. 읽기가 끝난 뒤에 알린다(프런트도 뜰 때 한 번 읽는다).
    const ring = (name) => {
      const fire = () => window.dispatchEvent(new Event(name));
      if (document.readyState === "complete") fire();
      else window.addEventListener("load", fire, { once: true });
    };
    shell.onmessage = (ev) => {
      let m;
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      if (!m || typeof m !== "object") return;
      if (m.t === "state") {
        deviceAlerts = m.alerts === true;
        const a = m.app;
        deviceApp = a && typeof a === "object" && typeof a.version === "string" ? { version: a.version, update: a.update === true } : null;
        deviceVoice = m.voice === true;
        ring("aynx-device-update");
      }
      if (m.t === "state" || m.t === "notify-asked") takePerm(m.notify);
      else if (m.t === "share-ready") {
        ring("aynx-device-share");
        return;
      } else if (m.t === "open") {
        // 알림을 눌러 왔다 — 열 곳(스트림 · 채팅 id 또는 작업안 화면)만 쥐고 귀띔한다. 프런트가 아직 안 떴으면 뜰 때 `takeOpen()` 으로 가져간다.
        // 고르기는 프런트가 폰에서만 한다(`app/device-open`).
        const id = (v) => (typeof v === "string" && v !== "" && v.length <= 128 ? v : undefined);
        deviceOpen = { stream: id(m.stream), chat: id(m.chat), plans: m.plans === true };
        ring("aynx-device-open");
        return;
      }
      const w = m.id !== undefined ? waits.get(m.id) : undefined;
      const answers = ["notify-asked", "saved", "clip", "cred", "cred-got", "share", "share-chunk", "voice-heard"];
      if (w && answers.includes(m.t)) w(m);
    };
    post({ t: "hello", v: 1 });

    // 생체 인증 저장분(재확인). 저장분이 없으면 앱이 생체 인증 창 없이 곧바로 `secret:null` 로 답한다.
    shellCred = {
      async get() {
        const m = await ask({ t: "cred-get", why: "reauth" }, 120000, (resolve) => resolve(null));
        return m && typeof m.secret === "string" ? m.secret : null;
      },
      clear: () => post({ t: "cred-clear" }),
    };

    // 알림 — WebView 에는 `Notification` 이 없다. 플러그인 JS 와 위의 `notify` 가 이것을 쓴다.
    if (!window.Notification) {
      class ShellNotification {
        constructor(title, options) {
          this.title = String(title ?? "");
          this.body = String((options && options.body) || "");
          this.onclick = this.onclose = this.onerror = this.onshow = null;
          if (notifyPerm === "granted") post({ t: "notify", title: this.title, body: this.body });
        }
        close() {}
        addEventListener() {}
        removeEventListener() {}
        static get permission() {
          return notifyPerm;
        }
        static requestPermission(cb) {
          const p = ask({ t: "notify-ask" }, 30000, (resolve) => resolve(null)).then((m) => takePerm(m && m.notify));
          if (typeof cb === "function") p.then(cb);
          return p;
        }
      }
      window.Notification = ShellNotification;
    }

    // 저장 — `<a download>` + `blob:` 은 앱이 받지 못한다. 조각씩 읽어 보낸다(통째로 올리지 않는다).
    const SAVE_MAX = 64 * 1024 * 1024;
    const SAVE_CHUNK = 256 * 1024;
    const b64 = (bytes) => {
      let s = "";
      for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(s);
    };
    async function saveBlob(blob, name) {
      if (!(blob instanceof Blob) || blob.size > SAVE_MAX) return false;
      const id = nextShellId++;
      let settle = () => {};
      const answer = new Promise((resolve) => {
        settle = resolve;
        waits.set(id, (m) => {
          waits.delete(id);
          resolve(m.ok === true);
        });
      });
      post({ t: "save-begin", id, name: String(name || "download"), mime: blob.type || "application/octet-stream", size: blob.size });
      try {
        // 앱이 먼저 답했으면(거절) 더 보내지 않는다.
        for (let at = 0; at < blob.size && waits.has(id); at += SAVE_CHUNK) {
          const buf = await blob.slice(at, at + SAVE_CHUNK).arrayBuffer();
          post({ t: "save-chunk", id, data: b64(new Uint8Array(buf)) });
        }
      } catch {
        waits.delete(id);
        post({ t: "save-abort", id });
        return false;
      }
      if (!waits.has(id)) return answer;
      post({ t: "save-end", id });
      setTimeout(() => {
        if (!waits.delete(id)) return;
        post({ t: "save-abort", id });
        settle(false);
      }, 60000);
      return answer;
    }

    // 공유 받기 — 다른 앱이 [공유] 로 보낸 것을 앱이 쥐고, 여기서 끌어온다. 넣을 곳은 프런트에서 사람이 고르고 보내지는 않는다.
    const shareHeads = new Map();
    const unb64 = (s) => {
      const bin = atob(s);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    };
    const share = {
      async peek() {
        // 앱은 복사가 끝난 뒤 답한다(파일 여럿이면 몇 초).
        const m = await ask({ t: "share-peek" }, 120000, (resolve) => resolve(null));
        const s = m && m.share;
        if (!s || typeof s !== "object" || typeof s.sid !== "number" || !Array.isArray(s.files)) return null;
        // 순서가 앱 쪽 파일 번호라 걸러 내지 않는다.
        const head = {
          sid: s.sid,
          text: typeof s.text === "string" ? s.text : null,
          cut: s.cut === true,
          files: s.files.map((f) => ({
            name: String((f && f.name) || "shared"),
            mime: String((f && f.mime) || "application/octet-stream"),
            size: Number(f && f.size) || 0,
          })),
          skipped: Number(s.skipped) >>> 0,
        };
        shareHeads.set(head.sid, head);
        return head;
      },
      async file(sid, index, onProgress) {
        const head = shareHeads.get(sid);
        const f = head && head.files[index];
        if (!f) throw new Error("share: unknown file");
        const parts = [];
        let at = 0;
        for (;;) {
          const m = await ask({ t: "share-read", sid, file: index, at }, 30000, (_resolve, reject) =>
            reject(new Error("share: read timed out")),
          );
          if (typeof m.data !== "string") throw new Error("share: read failed");
          if (!m.data) break;
          const bytes = unb64(m.data);
          at += bytes.length;
          if (at > f.size) throw new Error("share: size mismatch");
          parts.push(bytes);
          if (typeof onProgress === "function") {
            try {
              onProgress(at);
            } catch {}
          }
        }
        if (at !== f.size) throw new Error("share: size mismatch");
        return new File(parts, f.name, { type: f.mime });
      },
      done(sid) {
        shareHeads.delete(sid);
        post({ t: "share-done", sid });
      },
    };
    window.__AYNX_DEVICE__ = {
      saveBlob,
      share,
      get alerts() {
        return deviceAlerts;
      },
      get app() {
        return deviceApp;
      },
      takeOpen() {
        const o = deviceOpen;
        deviceOpen = null;
        return o;
      },
      // 음성 입력 — 앱이 시스템 음성 인식 화면을 띄우고 받은 글을 답한다. 넣는 것은 프런트(입력 칸)이고 보내지 않는다.
      voice: {
        get available() {
          return deviceVoice;
        },
        async listen(lang) {
          // 사람이 말하는 동안 기다린다. 답이 없으면 말없이 닫은 것으로 본다.
          const m = await ask({ t: "voice-listen", lang: String(lang) }, 180000, (resolve) => resolve(null));
          if (m && typeof m.text === "string") return { text: m.text };
          return { why: m && m.why === "fail" ? "fail" : "cancel" };
        },
      },
    };

    // 클립보드 — WebView 의 웹 API 읽기는 거절된다. 쓰기는 웹 API 먼저, 거절되면 앱으로.
    PLUGINS["clipboard-manager|read_text"] = () =>
      ask({ t: "clip-read" }, 5000, (_resolve, reject) => reject("clipboard read timed out")).then((m) => {
        // `src/lib/clipboard.ts` 는 이 문장을 "빈 클립보드" 로 읽는다.
        if (typeof m.text !== "string") throw "The clipboard is empty";
        return m.text;
      });
    const shellWrite = (orig) => (text) =>
      Promise.resolve()
        .then(() => orig(text))
        .catch(() => post({ t: "clip-write", text: String(text) }));
    const clip = navigator.clipboard;
    if (clip && typeof clip.writeText === "function") {
      clip.writeText = shellWrite(clip.writeText.bind(clip));
    } else {
      try {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: { writeText: shellWrite(() => Promise.reject()), readText: () => PLUGINS["clipboard-manager|read_text"]() },
        });
      } catch {}
    }

    // 가장자리 색 — 앱이 상태 표시줄 · 내비게이션 쪽 바탕을 이 색으로 칠한다.
    const opaqueBg = (x, y) => {
      for (let el = document.elementFromPoint(x, y); el; el = el.parentElement) {
        const c = getComputedStyle(el).backgroundColor;
        const m = /^rgba?\(([^)]*)\)$/.exec(c || "");
        if (!m) continue;
        const parts = m[1].split(/[\s,/]+/).filter(Boolean);
        if (parts.length >= 4 && parseFloat(parts[3]) < 1) continue;
        return `rgb(${parts.slice(0, 3).join(", ")})`;
      }
      return null;
    };
    let lastEdge = "";
    const sendEdge = () => {
      if (!document.body || document.visibilityState === "hidden") return;
      const x = Math.floor(innerWidth / 2);
      const top = opaqueBg(x, 0);
      const bottom = opaqueBg(x, Math.max(0, innerHeight - 1));
      if (!top || !bottom) return;
      const key = `${top}|${bottom}`;
      if (key === lastEdge) return;
      lastEdge = key;
      post({ t: "chrome", top, bottom });
    };
    let edgeQueued = false;
    const edgeSoon = () => {
      if (edgeQueued) return;
      edgeQueued = true;
      requestAnimationFrame(() => {
        edgeQueued = false;
        sendEdge();
      });
    };
    const edgeFirst = () => {
      requestAnimationFrame(() => requestAnimationFrame(sendEdge));
      setTimeout(sendEdge, 500);
      setTimeout(sendEdge, 1500);
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", edgeFirst, { once: true });
    else edgeFirst();
    // 테마 전환의 바탕 전이가 끝난 뒤 한 번 더.
    new MutationObserver(() => {
      edgeSoon();
      setTimeout(sendEdge, 400);
    }).observe(document.documentElement, { attributes: true });
    window.addEventListener("resize", edgeSoon);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") edgeSoon();
    });
  }

  connect();
})();
