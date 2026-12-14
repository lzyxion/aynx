// 가짜 관문의 시험 화면 — `stub-gateway.mjs` 가 낸다. 단추마다 id 가 있어 DevTools 에서 `document.getElementById(id).click()` 으로 누를 수 있다.
"use strict";
(() => {
  const $ = (id) => document.getElementById(id);
  const log = (line) => {
    const el = $("log");
    el.textContent = `${new Date().toLocaleTimeString()} ${line}\n${el.textContent}`.slice(0, 4000);
  };
  const show = (what, p) =>
    Promise.resolve()
      .then(() => p())
      .then(
        (v) => log(`${what} → ${JSON.stringify(v)}`),
        (e) => log(`${what} ✗ ${String(e)}`),
      );
  const invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args);
  const on = (id, fn) => $(id).addEventListener("click", fn);

  $("shell").textContent = window.AynxAndroid ? "· AynxAndroid 있음" : "· AynxAndroid 없음";
  const vv = () => {
    $("vvh").textContent = `visualViewport ${Math.round(window.visualViewport ? visualViewport.height : innerHeight)} / inner ${innerHeight}`;
  };
  vv();
  if (window.visualViewport) visualViewport.addEventListener("resize", vv);
  window.addEventListener("resize", vv);

  const notifyNow = (tag) => {
    if (!window.Notification) return "Notification 없음";
    new Notification("Aynx stub", { body: `${tag} ${new Date().toLocaleTimeString()}` });
    return `permission=${Notification.permission}`;
  };

  on("notify-ask", () => show("requestPermission", () => Notification.requestPermission()));
  on("notify-new", () => show("new Notification", () => notifyNow("new Notification")));
  on("notify-invoke", () =>
    show("plugin notify", () => invoke("plugin:notification|notify", { options: { title: "Aynx stub", body: "plugin:notification|notify" } })),
  );
  on("notify-later", () => {
    log("5초 뒤 알림 예약");
    setTimeout(() => show("5초 뒤 알림", () => notifyNow("5초 뒤")), 5000);
  });

  const save = (blob, name) => {
    const dev = window.__AYNX_DEVICE__;
    if (!dev) return Promise.reject("__AYNX_DEVICE__ 없음");
    const t = performance.now();
    return dev.saveBlob(blob, name).then((ok) => `ok=${ok} ${Math.round(performance.now() - t)}ms`);
  };
  on("save-small", () => show("작은 파일", () => save(new Blob([`Aynx stub ${new Date().toISOString()}\n`], { type: "text/plain" }), "aynx-stub.txt")));
  on("save-big", () =>
    show("5 MiB", () => {
      const bytes = new Uint8Array(5 * 1024 * 1024);
      for (let i = 0; i < bytes.length; i++) bytes[i] = i & 0xff;
      return save(new Blob([bytes], { type: "application/octet-stream" }), "aynx-stub-5mib.bin");
    }),
  );

  on("clip-write", () => {
    const text = `aynx stub ${new Date().toLocaleTimeString()}`;
    show(`writeText "${text}"`, () => navigator.clipboard.writeText(text));
  });
  on("clip-read", () => show("read_text", () => invoke("plugin:clipboard-manager|read_text")));

  $("files").addEventListener("change", (e) => {
    const names = Array.from(e.target.files || []).map((f) => `${f.name} (${f.size})`);
    log(`고른 파일 ${names.length}: ${names.join(", ")}`);
  });

  on("open-url", () => show("open_url", () => invoke("plugin:opener|open_url", { url: "https://example.com" })));
  on("window-open", () => {
    const w = window.open("about:blank", "_blank");
    log(`window.open → ${w ? "창" : "null"}`);
    if (w) setTimeout(() => w.location.replace("https://example.com/"), 300);
  });
  let pushes = 0;
  on("push-state", () => {
    pushes += 1;
    history.pushState({ n: pushes }, "", `#step-${pushes}`);
    log(`pushState #step-${pushes}`);
  });
  window.addEventListener("popstate", () => log(`popstate → ${location.hash || "(없음)"}`));

  const BG = [
    ["#15161a", "#2b2d34", "#2b2d34"],
    ["#f4f1ea", "#c62828", "#1565c0"],
    ["#0b3d2e", "#ffb300", "#6a1b9a"],
  ];
  let bg = 0;
  on("bg-swap", () => {
    bg = (bg + 1) % BG.length;
    const [body, head, foot] = BG[bg];
    document.body.style.background = body;
    document.querySelector("header").style.background = head;
    $("foot").style.background = foot;
    // 폴리필은 `<html>` 속성 변화로 가장자리 색을 다시 본다 — 앱의 테마 전환처럼.
    document.documentElement.dataset.stubTheme = String(bg);
    log(`바탕 ${bg}: 위 ${head} · 아래 ${foot}`);
  });
  on("to-locked", () => {
    location.href = "/locked";
  });
  on("lock", async () => {
    await fetch("/remote/lock", { method: "POST", credentials: "same-origin", body: "{}" });
    location.replace("/");
  });
  // 폴리필의 재확인 길 그대로(앱 껍데기면 생체 인증 → 아니면 암호 칸).
  on("reauth", () => show("재확인", () => window.__AYNX_REMOTE_REAUTH__("vault_set")));

  // 공유 받기 — 머리 · 파일마다 크기와 SHA-256 을 #share 에 적는다(adb 로 원본과 견준다).
  let shareSid = null;
  const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
  const sharePeek = async (why) => {
    const box = $("share");
    const dev = window.__AYNX_DEVICE__;
    if (!dev || !dev.share) {
      box.textContent = "__AYNX_DEVICE__.share 없음";
      return;
    }
    const t = performance.now();
    const head = await dev.share.peek();
    if (!head) {
      shareSid = null;
      box.textContent = `${why}: 공유 없음`;
      return;
    }
    shareSid = head.sid;
    const lines = [
      `${why}: sid=${head.sid} files=${head.files.length} skipped=${head.skipped} cut=${head.cut} (${Math.round(performance.now() - t)}ms)`,
      head.text === null ? "text=null" : `text(${head.text.length})=${JSON.stringify(head.text.slice(0, 120))}`,
    ];
    box.textContent = lines.join("\n");
    for (let i = 0; i < head.files.length; i++) {
      const f = head.files[i];
      try {
        let ticks = 0;
        const file = await dev.share.file(head.sid, i, () => ticks++);
        const sum = hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()));
        lines.push(`#${i} ${JSON.stringify(file.name)} ${file.type} size=${file.size}/${f.size} chunks=${ticks} sha256=${sum}`);
      } catch (e) {
        lines.push(`#${i} ${JSON.stringify(f.name)} ✗ ${String(e)}`);
      }
      box.textContent = lines.join("\n");
    }
  };
  window.addEventListener("aynx-device-share", () => {
    log("aynx-device-share 이벤트");
    sharePeek("이벤트");
  });
  on("share-peek", () => sharePeek("단추"));
  on("share-done", () => {
    const dev = window.__AYNX_DEVICE__;
    if (!dev || !dev.share || shareSid === null) return log("버릴 공유 없음");
    dev.share.done(shareSid);
    log(`done sid=${shareSid}`);
    shareSid = null;
    $("share").textContent = "버림";
  });

  // 앱 버전 — `state` 답의 `app{version, update}`(update = 릴리스 빌드라 Release APK 로 덮어 깔 수 있다).
  on("app-info", () => {
    const dev = window.__AYNX_DEVICE__;
    log(`app=${JSON.stringify(dev ? dev.app : null)}`);
  });
  on("voice", () => {
    const v = window.__AYNX_DEVICE__ && window.__AYNX_DEVICE__.voice;
    if (!v) return log("voice 없음");
    log(`voice.available=${v.available}`);
    show("voice.listen", () => v.listen("ko-KR"));
  });

  // 알림 길 — 가짜 관문이 몇 초 뒤 알림 길로 흘린다. 앱이 가려져 있으면 서비스가 폰 알림으로 띄운다.
  const postJson = (path, body) =>
    fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

  // 상시 알림 수 — 알림 길의 `event: status` 로 간다. 앱의 서비스가 떠 있을 때(앱을 뒤로 보낸 뒤)만 보인다.
  on("act-send", () =>
    show("상시 알림 수", () =>
      postJson("/stub/status", {
        running: Number($("act-running").value),
        waiting: Number($("act-waiting").value),
        finished: Number($("act-finished").value),
        delay: Number($("act-delay").value),
      }),
    ),
  );
  on("act-unknown", () => show("수 모름", () => postJson("/stub/status", { delay: Number($("act-delay").value) })));
  on("alert-send", () =>
    show("알림 보내기", () =>
      postJson("/stub/alert", {
        kind: $("alert-kind").value,
        title: $("alert-title").value,
        body: $("alert-body").value,
        delay: Number($("alert-delay").value),
      }),
    ),
  );
  on("alert-revoke", () => show("기기 폐기 흉내", () => postJson("/stub/revoke", {})));
  // 알림을 눌러 왔다 — 프런트(`app/device-open`)처럼 이벤트와 뜰 때 한 번 `takeOpen()` 으로 가져간다
  const takeOpen = (why) => {
    const d = window.__AYNX_DEVICE__;
    const o = d && typeof d.takeOpen === "function" ? d.takeOpen() : null;
    if (o) log(`열 곳(${why}) ${JSON.stringify(o)}`);
  };
  window.addEventListener("aynx-device-open", () => takeOpen("이벤트"));
  takeOpen("뜰 때");
  // 첫 state 답이 온 뒤에 참이 된다
  setTimeout(() => log(`__AYNX_DEVICE__.alerts = ${window.__AYNX_DEVICE__ ? String(window.__AYNX_DEVICE__.alerts) : "없음"}`), 500);
})();
