// 가짜 관문 — 에뮬레이터에서 Android 앱의 다리(`AynxAndroid`)를 진짜 관문 없이 시험한다. 의존성 없음.
//   node android/dev/stub-gateway.mjs [포트] [마스터 암호] [ping 초]   (기본 8787 · aynx-test · 300 · 127.0.0.1 에만 묶인다)
//   adb reverse tcp:<포트> tcp:<포트>                        → 앱 디버그 빌드에 http://127.0.0.1:<포트> 를 연다
// 폴리필 · gate.js · gate.css 는 디스크의 진짜 `src-tauri/src/remote/` 파일을 요청마다 읽어 준다(고치고 새로 읽으면 바로 반영).
// 페어링은 흉내 내지 않는다 — 세션 쿠키가 없으면 `gate.rs` `unlock_page(true)` 꼴의 잠금 해제 쪽, 있으면 시험 화면.
// 암호를 바꿔 다시 띄우면 "메인 PC 에서 마스터 암호를 바꾼 경우" 가 된다(세션은 메모리뿐이라 다시 잠긴다).
// 알림 길 `GET /remote/alerts` 는 노트의 알림 길 설계안 "규격" 절을 따른다. 기기 쿠키(`stub_dev`)는 잠금 해제 때 받고 잠가도 남는다.
// 알림은 시험 화면이나 `curl -X POST <주소>/stub/alert -d '{"kind":"stop","title":"…","body":"…","delay":30}'` 로 보낸다.
// 상시 알림 수(`event: status`)는 hello 바로 뒤에 한 번 가고, `curl -X POST <주소>/stub/status -d '{"running":2,"waiting":1,"finished":3,"delay":0}'`
// 로 바꾼다. 세 수 중 하나라도 없으면(`-d '{}'`) "모름" 인 `data: {}` 를 보낸다.
// 앱 업데이트 시험: `AYNX_STUB_APK_DIR=<폴더>` 를 주면 `/stub/update/v<버전>/Aynx_<버전>_android.apk` 를 한 번 돌려(302) 그 폴더의 같은 이름 파일로
// 낸다. 앱은 `-Paynx.updateTestBase=http://127.0.0.1:<포트>/stub/update` 로 지은 디버그 빌드여야 한다(android/README.md "App update").
// ws 는 hello 하나를 보내고 열어 둔다 — 폴리필은 소켓이 닫히면 페이지를 다시 읽는다. invoke · listen · unlisten 에는 빈 성공 답만 준다.
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createServer } from "node:http";

const PORT = Number(process.argv[2]) || 8787;
const MASTER = process.argv[3] || "aynx-test";
const POLYFILL = new URL("../../src-tauri/src/remote/polyfill.js", import.meta.url);
const GATE_JS = new URL("../../src-tauri/src/remote/gate/gate.js", import.meta.url);
const GATE_CSS = new URL("../../src-tauri/src/remote/gate/gate.css", import.meta.url);
const PAGE_JS = new URL("./stub-page.js", import.meta.url);
// 진짜 관문(`remote/gateway.rs`)의 앱 셸 CSP 와 같은 꼴.
const CSP = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self'";
// `gate.rs` GATE_CSP 와 같다.
const GATE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const SESSION_COOKIE = "stub_ses";
const sessions = new Set();
const PING_MS = (Number(process.argv[4]) || 300) * 1000;
const APK_DIR = process.env.AYNX_STUB_APK_DIR || "";
// 취소 · 진행 표시 시험용. 켜면 APK 를 64KB 씩 천천히 보낸다.
const APK_SLOW = process.env.AYNX_STUB_APK_SLOW === "1";

// ── 알림 길 ──
const DEVICE_COOKIE = "stub_dev";
const devices = new Set();
const EPOCH = randomBytes(4).toString("hex");
const KINDS = ["stop", "failed", "permission", "plan"];
const KEEP = 20;
const KEEP_MS = 15 * 60_000;
const kept = [];
let lastAlertId = 0;
/** 기기 → 열린 응답. 같은 기기의 새 연결이 앞의 것을 끊는다. */
const streams = new Map();
/** `{running, waiting, finished}` 또는 `{}`(모름). */
let status = { running: 0, waiting: 0, finished: 0 };

// `gate.rs` `shell` + `unlock_page(true)` 의 한국어 판과 같은 모양.
const ICON_LOCK =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></g></svg>';
const UNLOCK = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Aynx</title><link rel="stylesheet" href="/remote/gate.css"><link rel="stylesheet" href="/remote/theme.css"><script src="/remote/gate.js" defer></script></head><body data-page="unlock" data-master="1"><main class="lock-card"><span class="lock-badge">${ICON_LOCK}</span><h1 class="lock-title">잠김</h1><form id="unlock" class="lock-form"><label class="lock-label" for="pw">마스터 암호</label><input id="pw" class="lock-input" type="password" autocomplete="current-password" spellcheck="false" maxlength="1024"><p id="msg" class="msg" role="status" aria-live="polite"></p><button id="open" class="lock-open" type="submit">열기</button></form></main></body></html>
`;

const BOOT = JSON.stringify({ label: "remote-1", gen: 1, ticket: "stub", lang: "ko", device: "stub" });

const INDEX = `<!doctype html>
<html lang="ko">
<head>
<meta name="aynx-remote" content='${BOOT}'>
<script src="/remote/polyfill.js"></script>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Aynx stub gateway</title>
<style>
  body { margin: 0; font: 16px system-ui, sans-serif; background: #15161a; color: #e8e8ea; }
  header { position: sticky; top: 0; padding: 12px 16px; background: #2b2d34; }
  main { padding: 12px 16px 120px; display: grid; gap: 10px; }
  button, input { font: inherit; padding: 14px; border-radius: 10px; border: 1px solid #555; background: #2b2d34; color: inherit; }
  #share { white-space: pre-wrap; overflow-wrap: anywhere; font: 13px ui-monospace, monospace; background: #10241a; padding: 10px; border-radius: 8px; min-height: 3em; }
  #log { white-space: pre-wrap; font: 13px ui-monospace, monospace; background: #0d0e11; padding: 10px; border-radius: 8px; min-height: 6em; }
  footer { position: fixed; left: 0; right: 0; bottom: 0; padding: 12px 16px; background: #2b2d34; }
</style>
</head>
<body>
<header>Aynx stub gateway <span id="shell"></span> · <span id="vvh"></span></header>
<main>
  <button id="notify-ask">Notification.requestPermission()</button>
  <button id="notify-new">new Notification(...)</button>
  <button id="notify-invoke">invoke plugin:notification|notify</button>
  <button id="notify-later">5초 뒤 알림 (앱을 뒤로 보내 보기)</button>
  <button id="save-small">작은 글 파일 저장</button>
  <button id="save-big">5 MiB 파일 저장</button>
  <button id="clip-write">navigator.clipboard.writeText</button>
  <button id="clip-read">invoke plugin:clipboard-manager|read_text</button>
  <input id="files" type="file" multiple>
  <button id="open-url">invoke plugin:opener|open_url (example.com)</button>
  <button id="window-open">window.open("about:blank") → location.replace</button>
  <button id="push-state">history.pushState 한 번 (뒤로 키 시험)</button>
  <button id="bg-swap">바탕색 바꾸기 (가장자리 색)</button>
  <button id="to-locked">잠금 쪽으로</button>
  <button id="lock">잠그기 (POST /remote/lock)</button>
  <button id="reauth">재확인 (마스터 암호 → 표)</button>
  <input id="text" type="text" placeholder="글 입력 (키보드 높이)">
  <input id="upd-version" type="text" placeholder="업데이트할 버전 (x.y.z)">
  <button id="upd-info">앱 버전 · 업데이트 상태 (app · update.state)</button>
  <button id="upd-start">update.start(버전)</button>
  <button id="upd-cancel">update.cancel()</button>
  <button id="share-peek">공유 확인 (peek → 파일마다 file())</button>
  <button id="share-done">공유 버리기 (done)</button>
  <div id="share"></div>
  <p><input id="act-running" type="number" min="0" value="2" style="width:5em"> 실행 중 · <input id="act-waiting" type="number" min="0" value="1" style="width:5em"> 권한 대기 · <input id="act-finished" type="number" min="0" value="3" style="width:5em"> 완료</p>
  <p><input id="act-delay" type="number" min="0" value="0" style="width:5em"> 초 뒤</p>
  <button id="act-send">상시 알림 수 보내기 (알림 길 status)</button>
  <button id="act-unknown">수 모름 보내기 (status {})</button>
  <p><select id="alert-kind"><option>stop</option><option>failed</option><option>permission</option><option>plan</option></select>
    <input id="alert-delay" type="number" min="0" value="30" style="width:5em"> 초 뒤</p>
  <input id="alert-title" type="text" value="proj · Claude Code">
  <input id="alert-body" type="text" value="Claude 작업이 끝났습니다">
  <button id="alert-send">알림 보내기 (알림 길 · 앱을 뒤로 보내 보기)</button>
  <button id="alert-revoke">기기 폐기 흉내 (알림 길 401)</button>
  <div id="log"></div>
</main>
<footer id="foot">아래 가장자리</footer>
<script src="/stub-page.js"></script>
</body>
</html>
`;

const LOCKED = `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Aynx locked (stub)</title></head>
<body style="margin:0;font:16px system-ui,sans-serif;background:#1e1f24;color:#e8e8ea;padding:24px">
<p>잠금 쪽 흉내 — 폴리필 없음.</p><p><a href="/" style="color:#9ecbff">시험 화면으로</a></p>
</body></html>
`;

function send(res, status, type, body, extra = {}) {
  if (type.startsWith("application/json")) console.log(`  → ${status} ${String(body).replace(/"ticket":"[^"]*"/, '"ticket":"…"')}`);
  res.writeHead(status, { "content-type": type, "cache-control": "no-store", ...extra });
  res.end(body);
}

const JSON_TYPE = "application/json; charset=utf-8";

function cookieIn(req, name, set) {
  for (const pair of String(req.headers.cookie || "").split(";")) {
    const [k, v] = pair.trim().split("=");
    if (k === name && set.has(v)) return v;
  }
  return null;
}

const session = (req) => cookieIn(req, SESSION_COOKIE, sessions);

const block = (a) => `id: ${a.id}\ndata: ${JSON.stringify({ kind: a.kind, title: a.title, body: a.body })}\n\n`;
// 번호(`id:`)가 없다. 보관 · 다시 보내기 대상이 아니다.
const statusBlock = () => `event: status\ndata: ${JSON.stringify(status)}\n\n`;

function openAlerts(req, res, url) {
  const dev = cookieIn(req, DEVICE_COOKIE, devices);
  if (!dev) return send(res, 401, "text/plain; charset=utf-8", "unpaired");
  streams.get(dev)?.end();
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
  res.write(`event: hello\ndata: ${JSON.stringify({ epoch: EPOCH, last: lastAlertId })}\n\n`);
  res.write(statusBlock());
  const after = Number(url.searchParams.get("after"));
  if (url.searchParams.get("epoch") === EPOCH && url.searchParams.has("after") && Number.isInteger(after)) {
    const since = Date.now() - KEEP_MS;
    const missed = kept.filter((a) => a.id > after && a.at >= since);
    for (const a of missed) res.write(block(a));
    console.log(`  alerts: after=${after} → 보관분 ${missed.length}개`);
  }
  streams.set(dev, res);
  const ping = setInterval(() => res.write(": ping\n\n"), PING_MS);
  res.on("close", () => {
    clearInterval(ping);
    if (streams.get(dev) === res) streams.delete(dev);
    console.log("  alerts closed");
  });
  console.log(`  alerts open (기기 ${streams.size}대)`);
}

function pushAlert(kind, title, body) {
  const a = { id: ++lastAlertId, at: Date.now(), kind, title, body };
  kept.push(a);
  while (kept.length > KEEP || (kept.length && kept[0].at < Date.now() - KEEP_MS)) kept.shift();
  for (const res of streams.values()) res.write(block(a));
  console.log(`  alert #${a.id} ${kind} → 기기 ${streams.size}대`);
}

// 진짜 관문은 값이 바뀔 때만 보낸다. 가짜는 같은 값도 보낸다(앱이 같은 값을 무시하는지 볼 수 있게).
function pushStatus(next) {
  status = next;
  for (const res of streams.values()) res.write(statusBlock());
  console.log(`  status ${JSON.stringify(status)} → 기기 ${streams.size}대`);
}

function readJson(req) {
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (c) => {
      body += c;
      if (body.length > 4096) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(JSON.parse(body || "{}") || {});
      } catch {
        resolve(null);
      }
    });
  });
}

// 시험용 가짜 — 실패 셈 · 막음은 없다. 암호는 로그에 찍지 않는다.
async function postRoute(req, res, path) {
  const b = await readJson(req);
  if (!b) return send(res, 400, JSON_TYPE, JSON.stringify({ error: "body" }));
  if (path === "/remote/unlock") {
    if (typeof b.password !== "string" || !b.password) return send(res, 400, JSON_TYPE, JSON.stringify({ error: "password" }));
    if (b.password !== MASTER) return send(res, 401, JSON_TYPE, JSON.stringify({ error: "bad" }));
    const token = randomBytes(16).toString("hex");
    sessions.add(token);
    // 진짜 관문은 페어링 때 기기 쿠키를 준다. 가짜는 첫 잠금 해제가 대신한다.
    const cookies = [`${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict`];
    if (!cookieIn(req, DEVICE_COOKIE, devices)) {
      const dev = randomBytes(16).toString("hex");
      devices.add(dev);
      cookies.push(`${DEVICE_COOKIE}=${dev}; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000`);
    }
    return send(res, 200, JSON_TYPE, JSON.stringify({ ok: true }), { "set-cookie": cookies });
  }
  if (path === "/remote/lock") {
    const s = session(req);
    if (s) sessions.delete(s);
    return send(res, 200, JSON_TYPE, JSON.stringify({ ok: true }), { "set-cookie": `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0` });
  }
  if (path === "/remote/reauth") {
    if (!session(req)) return send(res, 401, JSON_TYPE, JSON.stringify({ error: "session" }));
    if (typeof b.cmd !== "string") return send(res, 400, JSON_TYPE, JSON.stringify({ error: "body" }));
    if (typeof b.password !== "string" || !b.password) return send(res, 400, JSON_TYPE, JSON.stringify({ error: "password" }));
    if (b.password !== MASTER) return send(res, 401, JSON_TYPE, JSON.stringify({ error: "bad" }));
    return send(res, 200, JSON_TYPE, JSON.stringify({ ticket: `stub-${randomBytes(4).toString("hex")}` }));
  }
  // 시험용 — 127.0.0.1 에만 묶여 있어 인증 없이 받는다(PC 의 curl 로 보내려고).
  if (path === "/stub/alert") {
    const kind = KINDS.includes(b.kind) ? b.kind : "stop";
    const title = typeof b.title === "string" && b.title ? b.title : "proj · Claude Code";
    const body = typeof b.body === "string" ? b.body : "";
    const delay = Math.min(3600, Math.max(0, Number(b.delay) || 0));
    setTimeout(() => pushAlert(kind, title, body), delay * 1000);
    return send(res, 200, JSON_TYPE, JSON.stringify({ ok: true, delay }));
  }
  if (path === "/stub/status") {
    const count = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
    const running = count(b.running);
    const waiting = count(b.waiting);
    const finished = count(b.finished);
    const next = running !== null && waiting !== null && finished !== null ? { running, waiting, finished } : {};
    const delay = Math.min(3600, Math.max(0, Number(b.delay) || 0));
    setTimeout(() => pushStatus(next), delay * 1000);
    return send(res, 200, JSON_TYPE, JSON.stringify({ ok: true, status: next, delay }));
  }
  // 기기 폐기 흉내 — 열린 알림 길을 끊고 쿠키를 무효로 한다(다시 붙으면 401).
  if (path === "/stub/revoke") {
    devices.clear();
    for (const r of streams.values()) r.end();
    streams.clear();
    return send(res, 200, JSON_TYPE, JSON.stringify({ ok: true }));
  }
  send(res, 404, JSON_TYPE, JSON.stringify({ error: "route" }));
}

// 진짜 릴리스 주소처럼 한 번 돌려보낸다(앱의 리다이렉트 따라가기 시험).
function updateRoute(res, path) {
  const asked = /^\/stub\/update\/v(\d+\.\d+\.\d+)\/Aynx_\1_android\.apk$/.exec(path);
  if (asked) return send(res, 302, "text/plain", "", { location: `/stub/update/blob/Aynx_${asked[1]}_android.apk` });
  const blob = /^\/stub\/update\/blob\/(Aynx_\d+\.\d+\.\d+_android\.apk)$/.exec(path);
  let size = -1;
  try {
    if (blob && APK_DIR) size = statSync(join(APK_DIR, blob[1])).size;
  } catch {
    /* 없는 버전 */
  }
  if (size < 0) return send(res, 404, "text/plain", "no such apk");
  res.writeHead(200, { "content-type": "application/vnd.android.package-archive", "content-length": size });
  const file = createReadStream(join(APK_DIR, blob[1]), { highWaterMark: 64 * 1024 });
  if (!APK_SLOW) return void file.pipe(res);
  file.on("data", (chunk) => {
    file.pause();
    res.write(chunk);
    setTimeout(() => file.resume(), 120);
  });
  file.on("end", () => res.end());
  res.on("close", () => file.destroy());
}

const server = createServer((req, res) => {
  const url = new URL(req.url || "/", "http://x");
  const path = url.pathname;
  console.log(`${req.method} ${path}`);
  try {
    if (req.method === "POST") return void postRoute(req, res, path);
    if (path === "/remote/alerts") return openAlerts(req, res, url);
    if (path.startsWith("/stub/update/")) return void updateRoute(res, path);
    if (path === "/") {
      if (!session(req)) return send(res, 200, "text/html; charset=utf-8", UNLOCK, { "content-security-policy": GATE_CSP });
      return send(res, 200, "text/html; charset=utf-8", INDEX, { "content-security-policy": CSP });
    }
    if (path === "/locked") return send(res, 200, "text/html; charset=utf-8", LOCKED, { "content-security-policy": CSP });
    if (path === "/remote/polyfill.js") return send(res, 200, "text/javascript; charset=utf-8", readFileSync(POLYFILL));
    if (path === "/remote/gate.js") return send(res, 200, "text/javascript; charset=utf-8", readFileSync(GATE_JS));
    if (path === "/remote/gate.css") return send(res, 200, "text/css; charset=utf-8", readFileSync(GATE_CSS));
    // 진짜는 메인 PC 가 칠한 색. 비우면 gate.css 의 기본값(기기 밝기)을 따른다.
    if (path === "/remote/theme.css") return send(res, 200, "text/css; charset=utf-8", "");
    if (path === "/stub-page.js") return send(res, 200, "text/javascript; charset=utf-8", readFileSync(PAGE_JS));
  } catch (e) {
    return send(res, 500, "text/plain; charset=utf-8", String(e));
  }
  send(res, 404, "text/plain; charset=utf-8", "not found");
});

// ── WebSocket(RFC 6455) 최소 구현 ──
function frame(opcode, payload) {
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0x80 | opcode, len]) : Buffer.from([0x80 | opcode, 126, len >> 8, len & 0xff]);
  return Buffer.concat([head, payload]);
}

server.on("upgrade", (req, socket) => {
  const path = new URL(req.url || "/", "http://x").pathname;
  const key = req.headers["sec-websocket-key"];
  if (path !== "/remote/ws" || typeof key !== "string") {
    socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    return;
  }
  const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" + `Sec-WebSocket-Accept: ${accept}\r\n\r\n`,
  );
  socket.setNoDelay(true);
  socket.write(frame(0x1, Buffer.from(JSON.stringify({ t: "hello", version: "stub" }))));
  console.log("ws open");

  // invoke · listen · unlisten 은 답을 기다린다 — 폴리필은 돌아올 때의 `tray_status` 에 답이 없으면 페이지를 다시 읽는다.
  let nextEventId = 1;
  const onText = (text) => {
    console.log(`ws <- ${text.slice(0, 200)}`);
    let m;
    try {
      m = JSON.parse(text);
    } catch {
      return;
    }
    if (!m || typeof m.id !== "number") return;
    let b;
    if (m.t === "invoke" || m.t === "unlisten") b = null;
    else if (m.t === "listen") b = nextEventId++;
    else return;
    socket.write(frame(0x1, Buffer.from(JSON.stringify({ t: "res", id: m.id, ok: true, b }))));
  };

  let buf = Buffer.alloc(0);
  socket.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      if (buf.length < 2) return;
      const opcode = buf[0] & 0x0f;
      const masked = (buf[1] & 0x80) !== 0;
      let len = buf[1] & 0x7f;
      let at = 2;
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2);
        at = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        len = Number(buf.readBigUInt64BE(2));
        at = 10;
      }
      const total = at + (masked ? 4 : 0) + len;
      if (buf.length < total) return;
      const mask = masked ? buf.subarray(at, at + 4) : null;
      const data = Buffer.from(buf.subarray(total - len, total));
      if (mask) for (let i = 0; i < data.length; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(total);
      if (opcode === 0x8) {
        socket.end(frame(0x8, Buffer.alloc(0)));
        return;
      }
      if (opcode === 0x9) socket.write(frame(0xa, data));
      else if (opcode === 0x1) onText(data.toString("utf8"));
      else if (opcode === 0x2 && data.length >= 5 && data[0] === 3) {
        // 이진 invoke 도 빈 성공 답(`[2][id]`).
        socket.write(frame(0x2, Buffer.from([2, data[1], data[2], data[3], data[4]])));
      }
    }
  });
  socket.on("error", () => {});
  socket.on("close", () => console.log("ws closed"));
});

server.listen(PORT, "127.0.0.1", () =>
  console.log(`stub gateway: http://127.0.0.1:${PORT}/  (pid ${process.pid} · epoch ${EPOCH} · ping ${PING_MS / 1000}s)`),
);
