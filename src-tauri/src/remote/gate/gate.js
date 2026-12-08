// 원격 관문의 페어링 · 잠금 해제 쪽 스크립트(CSP: script-src 'self' — 인라인 없음). 쿠키는 HttpOnly 라 여기서 보지 못한다.
// Android 앱 안에서는 마스터 암호를 그 폰의 생체 인증 저장분으로 넣을 수 있다(관문 쪽 길은 그대로 · docs/invariants.md 전문 2).
"use strict";
(() => {
  const page = document.body.dataset.page;
  const msg = document.getElementById("msg");
  const say = (text, kind) => {
    msg.textContent = text;
    msg.dataset.kind = kind || "";
  };
  const seconds = (ms) => Math.max(1, Math.ceil((Number(ms) || 0) / 1000));
  // 관문이 앱 언어로 적은 `<html lang>` 을 따른다(앱 번들 밖이라 프런트 사전이 없다).
  const en = document.documentElement.lang === "en";
  const tr = (ko, english) => (en ? english : ko);

  async function post(path, body) {
    try {
      const r = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body || {}),
        credentials: "same-origin",
        cache: "no-store",
      });
      let data = {};
      try {
        data = await r.json();
      } catch {
        data = {};
      }
      return { status: r.status, data };
    } catch {
      return { status: 0, data: {} };
    }
  }

  if (page === "pair") {
    const button = document.getElementById("pair");
    const code = document.getElementById("code");
    let timer = 0;
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = 0;
      button.disabled = false;
    };
    button.addEventListener("click", async () => {
      button.disabled = true;
      say(tr("요청을 보내는 중…", "Sending the request…"));
      const { status, data } = await post("/remote/pair/request");
      if (status === 200 && data.code && data.poll) {
        code.textContent = data.code;
        code.hidden = false;
        say(tr("메인 PC 화면에 같은 코드가 떴는지 보고 [허용] 을 누르세요.", "Check that the main PC shows the same code, then press [Allow] there."));
        const poll = data.poll;
        const deadline = Date.now() + (Number(data.expiresInMs) || 120000);
        timer = setInterval(async () => {
          if (Date.now() > deadline) {
            stop();
            code.hidden = true;
            say(tr("시간이 지났습니다 — 다시 요청하세요.", "Timed out. Request again."), "err");
            return;
          }
          const r = await post("/remote/pair/status", { poll });
          const state = r.data.state;
          if (state === "allowed") {
            stop();
            button.disabled = true;
            say(tr("연결했습니다.", "Connected."), "ok");
            location.replace("/");
          } else if (state === "denied") {
            stop();
            code.hidden = true;
            say(tr("메인 PC 에서 거절했습니다.", "The main PC declined."), "err");
          } else if (state !== "pending") {
            stop();
            code.hidden = true;
            say(tr("요청이 끝났습니다 — 다시 요청하세요.", "The request ended. Request again."), "err");
          }
        }, 1500);
        return;
      }
      button.disabled = false;
      if (data.error === "paired") location.replace("/");
      else if (data.error === "busy") say(tr("다른 연결 요청이 진행 중입니다 — 잠시 뒤 다시 하세요.", "Another connection request is in progress. Try again shortly."), "err");
      else if (status === 429) say(tr("요청이 너무 잦습니다 — 잠시 뒤 다시 하세요.", "Too many requests. Try again shortly."), "err");
      else if (data.error === "full") say(tr("연결된 기기가 너무 많습니다 — 메인 PC 에서 안 쓰는 기기를 지우세요.", "Too many connected devices. Remove unused ones on the main PC."), "err");
      else say(tr("요청하지 못했습니다(", "Could not send the request (") + status + ").", "err");
    });
  }

  if (page === "unlock") {
    const form = document.getElementById("unlock");
    const pw = document.getElementById("pw");
    const button = document.getElementById("open");
    if (pw) pw.focus();
    else button.focus();
    const bio = pw && document.body.dataset.master === "1" ? shellCred() : null;
    let saveBox = null;
    let bioButton = null;
    const busy = (on) => {
      button.disabled = on;
      if (bioButton) bioButton.disabled = on;
    };

    // 앱 껍데기(Aynx Android)의 생체 인증. 상태에 따라 체크 줄 또는 둘째 단추를 그린다.
    const drawBio = (state) => {
      if (saveBox) saveBox.parentElement.remove();
      if (bioButton) bioButton.remove();
      saveBox = bioButton = null;
      if (state === "none") {
        const row = document.createElement("label");
        row.className = "lock-check";
        saveBox = document.createElement("input");
        saveBox.type = "checkbox";
        row.append(saveBox, tr("다음부터 생체 인증으로 열기", "Unlock with biometrics next time"));
        pw.after(row);
      } else if (state === "saved") {
        bioButton = document.createElement("button");
        bioButton.type = "button";
        bioButton.className = "lock-alt";
        bioButton.textContent = tr("생체 인증으로 열기", "Unlock with biometrics");
        bioButton.addEventListener("click", () => bioUnlock());
        button.after(bioButton);
      }
    };

    const unlockFailed = (status, data) => {
      busy(false);
      if (data.error === "unpaired") location.replace("/");
      else if (data.error === "bad")
        say(
          data.retryAfterMs
            ? tr("암호가 맞지 않습니다 — " + seconds(data.retryAfterMs) + "초 뒤에 다시 하세요.", "Wrong password. Try again in " + seconds(data.retryAfterMs) + "s.")
            : tr("암호가 맞지 않습니다.", "Wrong password."),
          "err",
        );
      else if (status === 429) say(tr("시도가 너무 많습니다 — " + seconds(data.retryAfterMs) + "초 뒤에 다시 하세요.", "Too many attempts. Try again in " + seconds(data.retryAfterMs) + "s."), "err");
      else if (data.error === "password") say(tr("마스터 암호를 입력하세요.", "Enter the master password."), "err");
      else if (data.error === "master") location.replace("/");
      else if (status === 503) say(tr("메인 PC 의 세션 서버에 닿지 못했습니다 — 잠시 뒤 다시 하세요.", "Could not reach the main PC session server. Try again shortly."), "err");
      else say(tr("열지 못했습니다(", "Could not unlock (") + status + ").", "err");
      if (pw) pw.focus();
    };

    async function bioUnlock() {
      busy(true);
      say(tr("생체 인증을 기다리는 중…", "Waiting for biometrics…"));
      const m = await bio.ask({ t: "cred-get", why: "unlock" }, 120000);
      if (!m || typeof m.secret !== "string") {
        busy(false);
        if (m && m.state === "none") {
          drawBio("none");
          say(tr("생체 인증을 다시 켜야 합니다. 마스터 암호를 입력하세요.", "Biometric unlock needs to be turned on again. Enter the master password."), "err");
          pw.focus();
        } else {
          if (m && m.state === "off") drawBio("off");
          say("");
        }
        return;
      }
      say(tr("여는 중…", "Unlocking…"));
      const { status, data } = await post("/remote/unlock", { password: m.secret });
      m.secret = "";
      if (status === 200) {
        say(tr("열었습니다.", "Unlocked."), "ok");
        location.replace("/");
        return;
      }
      if (data.error === "bad") {
        bio.post({ t: "cred-clear" });
        drawBio("none");
        busy(false);
        say(tr("저장된 암호가 맞지 않습니다. 마스터 암호를 입력하세요.", "The saved password is wrong. Enter the master password."), "err");
        pw.focus();
        return;
      }
      unlockFailed(status, data);
    }

    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      busy(true);
      say(tr("여는 중…", "Unlocking…"));
      // 저장에 쓸 값은 따로 쥐고 칸은 곧바로 비운다. 끝나면 이 값도 버린다.
      let secret = pw ? pw.value : "";
      const { status, data } = await post("/remote/unlock", pw ? { password: secret } : {});
      if (pw) pw.value = "";
      if (status === 200) {
        say(tr("열었습니다.", "Unlocked."), "ok");
        if (bio && saveBox && saveBox.checked && secret.length >= 1 && secret.length <= 1024) {
          say(tr("생체 인증을 기다리는 중…", "Waiting for biometrics…"));
          await bio.ask({ t: "cred-save", secret }, 120000);
        }
        secret = "";
        location.replace("/");
        return;
      }
      secret = "";
      unlockFailed(status, data);
    });

    if (bio) {
      bio.ask({ t: "cred-state" }, 1500).then((m) => {
        const state = m && m.state;
        if (state !== "none" && state !== "saved") return;
        drawBio(state);
        if (state !== "saved") return;
        // 쪽 로드마다 한 번만. 백그라운드에서 다시 읽힌 쪽은 처음 보일 때 띄운다.
        const auto = () => {
          if (document.visibilityState !== "visible") return;
          document.removeEventListener("visibilitychange", auto);
          if (bioButton && !bioButton.disabled) bioUnlock();
        };
        document.addEventListener("visibilitychange", auto);
        auto();
      });
    }
  }

  // 앱 껍데기의 다리. `hello` 는 보내지 않는다(앱이 그것을 "열린 원격 창" 으로 센다). 규격은 앱의 `Bridge.kt` 머리말.
  function shellCred() {
    const shell = window.AynxAndroid;
    if (!shell || typeof shell.postMessage !== "function") return null;
    const waits = new Map();
    let nextId = 1;
    const send = (m) => {
      try {
        shell.postMessage(JSON.stringify(m));
      } catch {}
    };
    shell.onmessage = (ev) => {
      let m;
      try {
        m = JSON.parse(String(ev.data));
      } catch {
        return;
      }
      const w = m && typeof m === "object" ? waits.get(m.id) : undefined;
      if (w) w(m);
    };
    // 시한 안에 답이 없으면 `null`.
    const ask = (msg, ms) =>
      new Promise((resolve) => {
        const id = nextId++;
        const timer = setTimeout(() => {
          waits.delete(id);
          resolve(null);
        }, ms);
        waits.set(id, (m) => {
          clearTimeout(timer);
          waits.delete(id);
          resolve(m);
        });
        send({ ...msg, id });
      });
    return { ask, post: send };
  }
})();
