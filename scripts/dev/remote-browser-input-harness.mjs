// node scripts/dev/run-harness.mjs remote-browser-input-harness.mjs out
// 별도 Edge 프로필의 빈 프레임에서 입력 UI만 마운트한다. 실제 클립보드와 공유 페이지에는 닿지 않는다.
import assert from "node:assert/strict";
import { once } from "node:events";

const tabs = await (await fetch("http://127.0.0.1:" + process.env.CDP_PORT + "/json")).json();
const page = tabs.find(tab => tab.type === "page" && tab.url.includes("localhost:" + process.env.PAGE_PORT));
const ws = new WebSocket(page.webSocketDebuggerUrl);
await once(ws, "open");

async function check() {
  window.__AYNX_REMOTE__ = true;
  const commands = [], writes = [], claims = [], here = [], popups = [], named = [];
  window.open = (url, name, features) => { popups.push([url, features]); return null; };
  let finishTakeover;
  let failWrite = false;
  Object.defineProperty(navigator, "clipboard", { value: {
    writeText: async text => {
      if (failWrite) throw Error("blocked");
      writes.push(text);
    },
  }});
  const jpeg = atob(document.createElement("canvas").toDataURL("image/jpeg").split(",")[1]);
  const frame = new Uint8Array(13 + jpeg.length);
  frame[0] = frame[4] = 1;
  frame.set(Uint8Array.from(jpeg, ch => ch.charCodeAt(0)), 13);
  const pages = [
    { key:"page/1", tile:"k:x", title:"First", visible:true, url:"https://example.org", actions:[] },
    { key:"page/2", tile:"k:x", title:"Second", visible:false, url:"https://example.org/next", actions:[] },
  ];
  let onFrame, endWatch;
  window.__TAURI_INTERNALS__ = {
    transformCallback(fn) { onFrame = fn; return 1; },
    unregisterCallback() { onFrame = null; },
    async invoke(cmd, args) {
      if (cmd === "remote_browser_pages") return structuredClone(pages);
      // 메인 PC 북마크 — 막힌 주소 · 다른 형식 아이콘은 원격도 한 번 더 거른다
      if (cmd === "remote_browser_bookmarks") return [
        { url:"https://example.net/", title:"Example" },
        { url:"javascript:alert(1)", title:"Bad" },
        { url:"https://example.com/", title:"", icon:"data:image/svg+xml;base64,PHN2Zz4=" },
      ];
      if (cmd === "remote_browser_watch") {
        queueMicrotask(() => onFrame({ message: frame.buffer, index: 0 }));
        return new Promise(resolve => { endWatch = resolve; });
      }
      if (cmd === "remote_browser_ack" && args.stop) endWatch();
      if (cmd === "remote_browser_control") {
        claims.push(args.takeover);
        if (args.takeover) await new Promise(resolve => { finishTakeover=resolve; });
        return;
      }
      if (cmd === "remote_browser_open") {
        // [＋] = 끝에 빈 새 탭 · 빈 탭에 주소 = 그 자리에 페이지
        if (args.key === null && args.url === "") {
          pages.push({ key:"wake/k:x/p9", tile:"k:x", wake:"p9", blank:true, title:"", url:"", visible:false, follow:false, actions:[] });
          return;
        }
        const i = pages.findIndex(row => row.wake === args.key && row.blank);
        if (i < 0) throw Error("unexpected open target");
        pages[i] = { ...pages[0], key:"page/3", title:"New", url:args.url, visible:false };
        return;
      }
      if (cmd === "remote_browser_input") {
        commands.push(args.input);
        if (args.input.kind === "handback") {
          if (Object.keys(args.input).length!==1 || args.stream!==1) throw Error("unexpected handback target");
          for (const row of pages) Object.assign(row,{ai:"Codex",pausedAi:null,mine:false,waiting:false});
          return "Codex";
        }
        if (args.input.kind === "closetab") pages.pop();
        if (args.input.kind === "copy") return "선택";
      }
    },
  };
  const path = "/src/lib/pane/RemoteBrowserTile.svelte";
  const code = await (await fetch(path)).text();
  const version = code.match(/\.js\?v=([a-z0-9]+)/)[1];
  const { mount, unmount } = await import("/node_modules/.vite/deps/svelte.js?v=" + version);
  const component = (await import(path)).default;
  const target = document.body;
  const instance = mount(component, { target, props: { tile: "k:x", allowInput: true, allowVideo: false, openHere(url, how) { here.push([url, how]); }, onPage(seen) { named.push(seen); } } });
  const at = selector => target.querySelector(selector);
  const settle = () => new Promise(resolve => setTimeout(resolve, 15));
  try {
    for (let i = 0; i < 100 && !at("canvas").width; i++) await settle();
    const until = async (test, message) => {
      for (let i=0; i<220; ++i) {
        if (test()) return;
        await settle();
      }
      throw Error(message);
    };
    await until(()=>at("canvas").width===300 && !!at(".open-keys") && !!at(".tab"),"first frame");
    // 그냥 보는 중에는 공유 칩을 띄우지 않는다(공유 표시는 메인 PC 의 페이지 탭).
    if (at(".cast-status") || at(".control-toggle") || at(".tabbar [role=status]")) throw Error("sharing overlay");
    const bounds = () => {
      const {x,y,width,height} = at("canvas").getBoundingClientRect();
      return [x,y,width,height].join(",");
    };
    const sizes = [320,360,440,640,960];
    const before = new Map();
    for (const width of sizes) {
      target.style.width = width+"px";
      before.set(width,bounds());
    }
    const stable = (mode) => {
      for (const width of sizes) {
        target.style.width = width+"px";
        if (bounds()!==before.get(width)) throw Error(mode+" changed canvas "+before.get(width)+" to "+bounds());
        const screen = at(".screen").getBoundingClientRect();
        const keys = at(".open-keys") ?? at(".keys");
        const box = keys.getBoundingClientRect();
        if (screen.bottom-box.bottom!==8 || box.left<screen.left || box.right>screen.right ||
            box.top<screen.top || !at(".address input").getClientRects().length) {
          throw Error(mode+" keyboard placement at "+width);
        }
        for (const bar of target.querySelectorAll(".tools:not(.collapsed)")) {
          if (bar.scrollWidth>bar.clientWidth+1) throw Error(mode+" overflow "+bar.className+" at "+width);
        }
      }
    };
    target.style.width="640px";
    const surface=at("canvas");
    const wheel=()=>surface.dispatchEvent(new WheelEvent("wheel",{
      deltaY:50,clientX:320,clientY:200,bubbles:true,cancelable:true,
    }));
    wheel();
    await until(()=>commands.some(c=>c.kind==="scroll"),"scroll acquires control");
    if (claims.shift()!==false || at(".cast-status") || at(".control-toggle")) throw Error("silent automatic control");
    at(".options").click();
    await settle();
    if(!at(".details .end-control")?.getClientRects().length) throw Error("no visible release in options");
    at(".end-control").click();
    // 그냥 보는 중으로 돌아가면 상태 칩도 없다
    await until(()=>commands.some(c=>c.kind==="release") && !at(".details") && !at(".cast-status"),"release to viewing");
    await settle();
    commands.length=0;
    pages[0].controller=pages[1].controller="Laptop";
    await until(()=>at(".owner")?.textContent.includes("Laptop"),"other device");
    wheel();
    await settle();
    if (claims.length || commands.length || at(".open-keys") || !at(".control-toggle")) throw Error("device write barrier");
    pages[0].controller=pages[1].controller=null;
    pages[0].ai=pages[1].ai="Codex";
    await until(()=>at(".ai-owner")?.textContent.includes("Codex"),"AI owner");
    for (const width of sizes) {
      target.style.width=width+"px";
      const bar=at(".screen .cast-status"), rect=bar.getBoundingClientRect();
      const screen=at(".screen").getBoundingClientRect();
      if (Math.abs(rect.left+rect.right-screen.left-screen.right)>1 || rect.top-screen.top<7 ||
          bar.scrollWidth>bar.clientWidth+1 || bounds()!==before.get(width) || !bar.querySelector(".control-toggle")) {
        throw Error("AI owner layout "+width);
      }
    }
    target.style.width="640px";
    wheel();
    surface.dispatchEvent(new PointerEvent("pointerdown",{isPrimary:true,button:0,clientX:320,clientY:200,bubbles:true}));
    surface.dispatchEvent(new PointerEvent("pointerup",{isPrimary:true,button:0,clientX:320,clientY:200,bubbles:true}));
    await settle();
    if (claims.length || commands.length || at(".open-keys") || !at(".address input").readOnly || at(".new-tab")) throw Error("AI write barrier");
    at(".control-toggle").click();
    await settle();
    if (claims.shift()!==true || !at(".control-toggle").disabled || commands.length) throw Error("handoff barrier");
    for (const row of pages) Object.assign(row,{ai:null,pausedAi:"Codex",mine:true});
    finishTakeover();
    await settle();
    const edit = at(".keys input");
    if (!edit || document.activeElement !== edit) throw Error("keyboard focus");
    if (at(".cast-status") || at(".control-toggle")) throw Error("control overlay persisted");
    stable("control");
    if (edit.getBoundingClientRect().height>1) throw Error("keyboard not collapsed");
    at(".open-keys").click();
    await settle();
    if (edit.getBoundingClientRect().height<20 || document.activeElement!==edit) throw Error("open keyboard");
    stable("direct");
    at(".keys button[aria-pressed]").click();
    await settle();
    stable("manual");
    at(".keys button[aria-pressed]").click();
    await settle();
    at(".close-keys").click();
    await settle();
    stable("collapsed");
    if (document.activeElement!==edit) throw Error("direct focus after collapse");
    target.style.width = "640px";
    const ime = (text, last) => {
      edit.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      edit.value = text;
      edit.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: text }));
      edit.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, isComposing: true, code: "Enter" }));
      edit.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: text }));
      if (last) edit.dispatchEvent(new InputEvent("input", { bubbles: true, data: text }));
    };
    ime("한", true);
    await settle();
    ime("글", false);
    await settle();
    if (commands.map(c => c.text).join("|") !== "한|글" || edit.value) throw Error("IME");
    const key = (code, shiftKey = false) => edit.dispatchEvent(new KeyboardEvent("keydown", {
      bubbles: true, ctrlKey: true, code, shiftKey, cancelable: true,
    }));
    key("KeyA"); key("KeyC"); key("KeyX"); key("KeyZ"); key("KeyZ", true); key("ArrowLeft", true);
    await settle();
    const got = commands.splice(0).map(c => c.key || c.kind).join("|");
    if (got !== "text|text|Ctrl+a|copy|copy|cut|Ctrl+z|Ctrl+Shift+z|Ctrl+Shift+ArrowLeft" ||
        writes.join("") !== "선택선택") throw Error("queued keys " + got);
    failWrite = true;
    key("KeyX");
    await settle();
    if (commands.length !== 1 || commands.pop().kind !== "copy") throw Error("cut after failure");
    const data = new DataTransfer();
    const paste = "가".repeat(1023) + "🚀" + "나".repeat(3300);
    data.setData("text/plain", paste);
    edit.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data }));
    await settle();
    if (commands.length !== 5 || commands.splice(0).map(c => c.text).join("") !== paste) throw Error("paste");
    const canvas = at("canvas");
    // 합성 이벤트에는 OS 포인터가 없다. 캡처 해제 사건은 아래에서 직접 넣는다.
    canvas.setPointerCapture = () => {};
    canvas.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 600, height: 400 });
    const move = (type, x) => canvas.dispatchEvent(new PointerEvent(type, {
      isPrimary: true, button: 0, pointerType: "mouse", clientX: x, clientY: 200, bubbles: true,
    }));
    for (const cancel of ["blur", "lostpointercapture", "pointerup"]) {
      move("pointerdown", 200);
      move("pointermove", 320);
      if (cancel === "blur") window.dispatchEvent(new Event("blur"));
      else move(cancel, 340);
      await settle();
      const phases = commands.splice(0).map(c => c.phase).join(",");
      if (phases !== "down,move," + (cancel === "pointerup" ? "up" : "cancel")) throw Error("drag " + phases);
    }
    at(".tab:nth-child(2) .label").click();
    await until(() => at(".tab.current")?.textContent.includes("Second") && claims.length && !at(".cast-status"), "switch");
    await until(() => commands.some(c => c.kind==="resize" && c.width===1280), "auto resize");
    if (claims.shift()!==false) throw Error("tab carry");
    // 이 기기에서 고른 탭으로 타일 이름이 따라간다(이 창에서만)
    if (named.at(-1)?.title !== "Second") throw Error("tile name "+JSON.stringify(named.at(-1)));
    // 북마크 바는 페이지 탭에도 있고, 메인 PC 따라가기 단추는 없다(탭 줄이 메인 PC 순서를 그대로 보여 준다)
    await until(() => target.querySelectorAll(".bm-bar .bm-item").length === 2, "bookmarks bar");
    if (at(".follow") || at("[role=status]")?.offsetHeight) throw Error("follow button or pending row");
    at(".new-tab").click();
    await until(() => at(".tab.current")?.textContent.includes("새 탭") || at(".tab.current")?.textContent.includes("New tab"), "blank new tab");
    const address = at(".address input");
    await until(() => document.activeElement === address, "new tab focus");
    await until(() => target.querySelectorAll(".marks .mark").length === 2, "bookmarks in blank tab");
    const names = [...target.querySelectorAll(".marks .mark-name")].map(el => el.textContent).join(",");
    if (names !== "Example,example.com" || at(".marks img")) throw Error("bookmark rows " + names);
    // 이 기기에서 열기 — 적은 루프백 서버는 메뉴(이 타일 · 새 탭), 외부 사이트는 이 기기의 새 탭
    const type = text => { address.value = text; address.dispatchEvent(new InputEvent("input", {bubbles:true})); };
    type("localhost:5173");
    await until(() => at(".here") && !at(".here").disabled, "device choice");
    at(".here").click();
    await until(() => at(".here-menu"), "local server menu");
    at(".here-menu [role=menuitem]").click();
    await settle();
    if (at(".here-menu") || JSON.stringify(here) !== JSON.stringify([["http://localhost:5173/","tile"]])) throw Error("open here tile "+JSON.stringify(here));
    type("example.com");
    await settle();
    at(".here").click();
    await settle();
    if (at(".here-menu") || popups.length !== 1 || popups[0][0] !== "https://example.com/" || !popups[0][1].includes("noopener")) throw Error("open here external "+JSON.stringify(popups));
    address.value = "https://example.org/new";
    address.dispatchEvent(new InputEvent("input", {bubbles:true}));
    await settle();
    at(".navigation").requestSubmit();
    await until(() => at(".tab.current")?.textContent.includes("New") && claims.length && !at(".cast-status"), "open tab");
    if (claims.shift()!==false) throw Error("new tab carry");
    at(".close-tab").click();
    await until(() => pages.length===2 && at(".tab.current")?.textContent.includes("First") && claims.length && !at(".cast-status"), "close tab");
    if (at(".resume-ai")) throw Error("premature resume prompt");
    at(".options").click();
    await until(()=>at(".end-control .waiting")?.getClientRects().length,"AI handback without pending calls");
    if (at(".cast-status") || at(".tabbar .waiting")) throw Error("direct control shows a status");
    at(".options").click();
    pages[0].waiting=true;
    await until(()=>at(".resume-ai")?.getClientRects().length,"waiting AI handback prompt");
    commands.length=0;
    at(".resume-ai").click();
    await until(()=>at(".ai-owner")?.textContent.includes("Codex") && !at(".details"),"original AI handback");
    wheel();
    await settle();
    if (commands.length!==1 || commands[0].kind!=="handback") throw Error("duplicate release or stale input");
  } finally {
    await unmount(instance);
  }
  if (claims.some(Boolean)) throw Error("tab takeover");
  if (onFrame) throw Error("channel cleanup");
}

function run(source) {
  return new Promise(resolve => {
    const frame = document.createElement("iframe");
    frame.style = "width:640px;height:460px";
    frame.srcdoc = "<body style=\"margin:0;height:100vh\"></body>";
    frame.onload = () => {
      frame.contentWindow.done = resolve;
      const script = frame.contentDocument.createElement("script");
      script.type = "module";
      script.textContent = "(" + source + ")().then(() => window.done('ok'), e => window.done(e.stack))";
      frame.contentDocument.body.append(script);
    };
    document.body.append(frame);
    setTimeout(() => resolve("timeout"), 30000);
  });
}

try {
  const expression = "(" + run + ")(" + JSON.stringify(String(check)) + ")";
  ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { expression, awaitPromise: true, returnByValue: true } }));
  const response = JSON.parse((await once(ws, "message"))[0].data);
  assert.equal(response.result?.result?.value, "ok", JSON.stringify(response));
  console.log("PASS floating status, silent control, release and handback in options, auto control, AI barrier, explicit handoff, stable canvas, keyboard, IME, clipboard, paste, drag, tabs, control, auto resize and cleanup");
} finally {
  ws.close();
}
