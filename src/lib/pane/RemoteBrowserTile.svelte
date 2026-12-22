<script lang="ts">
  // 구독이 끊기면 한 장씩 받으며 재구독한다. 잠금 · 원격 창 숨김 · 모드 전환 시 화면과 입력 대상을 버린다.
  // [↗] 는 지금 탭(빈 탭이면 적은 주소)을 이 기기에서 연다. 외부 사이트는 이 기기의 브라우저, 메인 PC 의 로컬 서버 · html 은
  // 중계(`openHere` — 이 타일의 틀 · 새 탭). 적은 주소로는 루프백 서버만 연다(파일 경로를 적어 여는 길은 없다).
  import { tick, untrack } from "svelte";
  import { pasteParts, remoteEditKey } from "$lib/web/browser-input";
  import { invoke, isRemote, remoteDeviceId, remoteDeviceName } from "$lib/ipc";
  import { writeClipboard } from "$lib/clipboard";
  import { settings } from "$lib/settings.svelte.js";
  import { watchBrowser, type Playback, type SharedPage } from "$lib/web/browser-feed";
  import { bottleneck, videoLimits, videoPriority, type Recovery, type VideoFailure, type VideoPriority, type VideoRate } from "$lib/web/browser-quality";
  import { fitResolution, loadView, saveView, resolutions, type Resolution, loadPlayback, rememberPage, savedPage, savePlayback, showStats, statsShown } from "$lib/web/browser-preferences";
  import { t } from "$lib/i18n/i18n.svelte.js";
  import { frameDelay, frameOf, frameWait, pagePoint, remoteDestination } from "$lib/web/remote-view";
  import UiIcon from "$lib/UiIcon.svelte";
  import BusyRing from "$lib/BusyRing.svelte";
  import { handheld, mobileLayout } from "$lib/app/mobile.svelte.js";
  import { browserSwipeMove, browserSwipeThrough } from "$lib/mobile/tile-swipe";
  import RemoteBrowserFiles from "./RemoteBrowserFiles.svelte";
  import RemoteCursor from "./RemoteCursor.svelte";
  import { pinchOf, pinchView, panBy, zoomCentered, type Pinch } from "$lib/image/view-math";
  import { relayUsable, watchRelayStatus } from "$lib/app/local-relay.svelte.js";
  import { relayView } from "$lib/web/relay";
  import { webHost } from "$lib/web/url";
  import { bookmarkFrom, bookmarkName, type WebBookmark } from "$lib/web/bookmarks";

  let { tile:home, url:homeUrl = "", allowInput, allowVideo=false, openHere, onPage }: {
    tile: string; url?: string; allowInput: boolean; allowVideo?:boolean;
    /** 메인 PC 의 로컬 서버 · html 을 이 기기에서 — 중계로 이 타일의 틀(`tile`) 또는 새 탭(`tab`) */
    openHere: (url: string, how: "tile" | "tab") => void;
    /** 이 기기에서 고른 탭(따라가는 중이면 `null`) — 타일 · 탭 이름이 그 탭을 따른다(이 창에서만) */
    onPage?: (page: { title: string; url: string } | null) => void;
  } = $props();
  let selected=$state("");
  let pages=$state.raw<SharedPage[]>([]);
  let panel=$state<"settings"|"files"|null>(null);
  let addressBar: HTMLInputElement;
  /** 메인 PC 의 답을 기다리는 탭 일 — `target` = 스피너를 돌릴 탭 줄 열쇠(＋ 로 여는 새 탭은 "+") */
  let pendingTab=$state.raw<{ tile:string; keys:Set<string>; target:string; closing?:string; resume?:boolean; stay?:boolean; fresh?:boolean; until:number } | null>(null);
  let carry: { tile:string; until:number } | null = null;
  /** [＋] 로 옮긴 빈 탭 — 화면이 없어 조작이 풀려도, 주소를 넣어 열린 페이지에서 조작을 이어 간다 */
  let resumeBlank=false;
  let transferring=false;
  let activeTab: HTMLDivElement;
  const deviceName=remoteDeviceName();
  let timeline=$state(false);
  let stats=$state("");
  let statsOn=$state(statsShown());
  const deviceId = remoteDeviceId();
  // 부모가 타일 키별로 다시 만든다. 복원은 새 연결에서 받은 공유 목록 안에서만 한다.
  const previousPage = untrack(() => savedPage(deviceId, home));
  let restoring = $state(!!previousPage);
  const initial = untrack(() => loadView(deviceId, home));
  let resolution = $state<Resolution>(initial.resolution);
  let preferredZoom = initial.zoom;
  const preferences = loadPlayback(deviceId);
  let video = $state(preferences.video);
  let rate = $state<VideoRate>(preferences.fps);
  let priority = $state<VideoPriority>(preferences.priority);
  function choosePlayback(enabled: boolean, fps: VideoRate, mode = priority) {
    video = enabled;
    rate = fps;
    priority = mode;
    savePlayback(deviceId, { video, fps, priority });
  }
  let playback=$state.raw<Playback|null>(null);
  let recovery=$state.raw<Recovery|null>(null);
  const failures={
    ports:"pane.mirror.cast.ports",offer:"pane.mirror.cast.offer",answer:"pane.mirror.cast.answer",
    connect:"pane.mirror.cast.connect",first:"pane.mirror.cast.first",closed:"pane.mirror.cast.closed",
    draw:"pane.mirror.cast.paint",stalled:"pane.mirror.cast.stalled",stats:"pane.mirror.cast.statsFailed",
    sender:"pane.mirror.cast.sender",
  } as const satisfies Record<VideoFailure,string>;
  const ms=(n:number|null)=>n==null?"—":n+" ms";
  const tile=$derived(selected || home);
  const followed=(row:SharedPage)=>row.tile===home && (row.follow ?? row.visible);
  const page=$derived(selected ? pages.find(p=>p.key===selected) :
    pages.find(followed) ?? pages.find(p=>p.tile===home && !p.wake));
  const url=$derived(page?.url ?? (selected ? "" : homeUrl));
  /** 페이지가 없는 탭(빈 탭 · 여는 중) — 화면을 받지 않는다. 빈 탭이면 주소를 넣어 연다(조작 허용 · `remote_browser_open`). */
  const idle=$derived(!!page?.wake);
  const blankTab=$derived(idle && !!page?.blank);
  const latest=$derived(page?.actions.at(-1));
  const mark=$derived(page?.highlight);
  const actionLabels={
    click:"pane.mirror.cast.click",hover:"pane.mirror.cast.hover",type:"pane.mirror.cast.typing",
    navigate:"pane.mirror.cast.go",select:"pane.mirror.cast.select",key:"pane.mirror.cast.key",
    wait:"pane.mirror.cast.wait",scroll:"pane.mirror.cast.scroll",
  } as const;
  $effect(()=>{
    if(paused || !isRemote)return;
    let live=true;
    let timer:ReturnType<typeof setTimeout>;
    async function refresh(){
      const rows=await invoke<SharedPage[]>("remote_browser_pages").catch(()=>null);
      if(!live)return;
      if (restoring && rows) {
        if (rows.some(row => row.key === previousPage)) selected = previousPage;
        else rememberPage(deviceId, home, "");
        restoring = false;
      }
      if (rows) {
        pages=rows;
        // 공유 목록은 탐색 중 잠깐 비기도 한다. 닫기를 요청한 경우에만 자동으로 이웃을 고른다.
        const pending=pendingTab;
        if (pending && Date.now()>pending.until) {
          pendingTab=null;
          inputError=true;
        } else if (pending) {
          const siblings=rows.filter(row=>row.tile===pending.tile);
          if (pending.closing) {
            if (!rows.some(row=>row.key===pending.closing)) {
              const next=siblings.find(row=>row.visible) ?? siblings[0];
              chooseTab(next?.key ?? "", !!next);
            }
          } else if (pending.fresh) {
            // [＋] 로 연 빈 새 탭 — 그 탭으로 옮겨 주소를 받는다
            const fresh=siblings.find(row=>!pending.keys.has(row.key) && row.wake && row.blank);
            if (fresh) {
              chooseTab(fresh.key, false);
              resumeBlank=!!pending.resume;
              // 폰은 화면 키보드가 튀지 않게 — 주소 칸은 사람이 누를 때만
              if (!handheld()) void tick().then(()=>addressBar?.focus());
            }
          } else {
            const opened=siblings.filter(row=>!pending.keys.has(row.key) && !row.wake);
            // 따라가던 빈 탭에 주소를 넣었으면 새 줄로 옮기지 않고 계속 따라간다
            if (opened.length===1) {
              if (pending.stay) pendingTab=null;
              else chooseTab(opened[0].key, pending.resume ?? true);
            }
          }
        }
      } else pages=[];
      timer=setTimeout(refresh,rows?.length && !allowInput && !timeline && !page?.recent ? 2000 : 750);
    }
    void refresh();
    return ()=>{live=false;clearTimeout(timer);pages=[];carry=pendingTab=null;};
  });
  let viewer: HTMLDivElement;
  let fullscreen = $state(false);
  let expanded = $state(false);
  let address = $state<string | null>(null);
  let invalid = $state(false);
  let back = $state(false);
  let forward = $state(false);
  async function toggleFull() {
    if (expanded) { expanded = false; return; }
    try {
      if (document.fullscreenElement === viewer) await document.exitFullscreen();
      else await viewer.requestFullscreen();
    } catch { expanded = true; }
  }
  function chooseTab(key:string, resume=control) {
    pendingTab=null;
    resumeBlank=false;
    keysOpen=false;
    address=null;
    invalid=false;
    panel=null;
    hereMenu=null;
    const next=key || home;
    if (tile===next && !resume) carry=null;
    if (tile!==next) {
      const destination=key ? pages.find(row=>row.key===key) : pages.find(followed);
      // 같은 타일은 다음 페이지가 인수할 때 서버가 이전 페이지를 해제한다.
      transferring=!!(resume && control && page && destination?.tile===page.tile);
      carry=resume ? {tile:next, until:Date.now()+5000} : null;
      selected=key;
      rememberPage(deviceId,home,key);
    }
    void tick().then(()=>activeTab?.querySelector('[aria-current="page"]')?.scrollIntoView({block:"nearest",inline:"nearest"}));
  }
  // [＋] — 브라우저처럼 보던 탭의 타일 끝에 빈 새 탭을 열고 그 탭으로 옮긴다(메인 PC 에서 고른 탭은 그대로).
  async function beginTab() {
    if (pendingTab || !canInput) return;
    keysOpen=false;
    panel=null;
    const pending={ tile:page?.tile ?? home, keys:new Set(pages.map(p=>p.key)), target:"+", resume:control, fresh:true, until:Date.now()+10000 };
    pendingTab=pending;
    const ok=await invoke("remote_browser_open",{tile:pending.tile,key:null,url:""}).then(()=>true,()=>false);
    if (!ok && pendingTab===pending) { pendingTab=null; inputError=true; }
  }
  // 메인 PC 에서 고르지 않은 빈 탭 닫기 — 닫히면 이웃 탭으로 옮긴다
  async function dropTab(row:SharedPage) {
    if (pendingTab || !canInput || !row.wake) return;
    const pending={ tile:row.tile, keys:new Set(pages.map(p=>p.key)), target:row.key, closing:row.key, until:Date.now()+7000 };
    pendingTab=pending;
    const ok=await invoke("remote_browser_drop",{tile:row.tile,key:row.wake}).then(()=>true,()=>false);
    if (!ok && pendingTab===pending) { pendingTab=null; inputError=true; }
  }
  // 메인 PC 에서 아직 열지 않은 탭 — 메인 PC 가 화면 밖에서 열면 새 줄이 생기고, 그 줄을 고른다(새 탭 열기와 같은 기다림).
  async function wakeTab(row:SharedPage) {
    if (pendingTab || !row.wake) return;
    const pending={ tile:row.tile, keys:new Set(pages.map(p=>p.key)), target:row.key, resume:control, until:Date.now()+10000 };
    pendingTab=pending;
    const ok=await invoke("remote_browser_wake",{tile:row.tile,key:row.wake}).then(()=>true,()=>false);
    if (!ok && pendingTab===pending) { pendingTab=null; inputError=true; }
  }
  // 빈 탭(`row`)에 주소를 넣거나 같은 타일에 새 탭을 연다 — 메인 PC 가 열면 새 줄이 생기고, 그 줄을 고른다.
  async function openTab(row:SharedPage, dest:string) {
    if (pendingTab || !canInput) return;
    const pending={ tile:row.tile, keys:new Set(pages.map(p=>p.key)), target:row.key, resume:control || resumeBlank,
      stay:!selected && !!row.follow, until:Date.now()+10000 };
    pendingTab=pending;
    const ok=await invoke("remote_browser_open",{tile:pending.tile,key:row.wake,url:dest}).then(()=>true,()=>false);
    if (!ok && pendingTab===pending) { pendingTab=null; inputError=true; }
  }
  async function changeTabs(kind:"closetab") {
    if (!page || sending || pendingTab || !canInput) return;
    const pending={ tile:page.tile, keys:new Set(pages.map(p=>p.key)), target:page.key,
      closing:kind==="closetab" ? page.key : undefined, until:Date.now()+7000 };
    pendingTab=pending;
    if (!await send({kind}) && pendingTab===pending) pendingTab=null;
  }
  /** [↗] 가 열 주소 — 빈 탭은 적은 주소(외부 사이트 · 루프백 서버), 그 밖은 지금 탭의 주소 */
  const hereUrl=$derived.by(()=>{
    if (blankTab) return (address ?? "").trim() ? remoteDestination(address ?? "",settings.webSearchEngine) : null;
    return page?.url || null;
  });
  $effect(()=>{
    const seen=selected && page ? { title:page.title || (page.blank ? t("pane.mirror.cast.newLabel") : ""), url:page.url } : null;
    untrack(()=>onPage?.(seen));
  });
  $effect(()=>()=>untrack(()=>onPage?.(null)));
  /** 메인 PC 북마크 — 북마크 바(어느 탭이나)와 빈 탭 목록. 누르면 지금 탭(메인 PC)에서 연다. 원격에서는 고치지 못한다 */
  let marks=$state.raw<WebBookmark[]>([]);
  $effect(()=>{
    // 조작 권한이면 읽는다 — 다른 기기 · AI 가 잠깐 조작을 쥐어도 바를 걷지 않는다(화면이 위아래로 튀지 않게)
    if (!allowInput) return;
    let live=true;
    void invoke<{url:string;title:string;icon?:string}[]>("remote_browser_bookmarks").then(rows=>{
      if (live) marks=Array.isArray(rows) ? rows.flatMap(r=>bookmarkFrom(r.url,r.title,r.icon) ?? []) : [];
    },()=>{ if (live) marks=[]; });
    return ()=>{ live=false; };
  });
  /** 로컬 서버 · html 이면 고르는 메뉴(그 주소) */
  let hereMenu=$state<string|null>(null);
  $effect(()=>{ if (hereMenu!==null) return watchRelayStatus(); });
  /** 누른 그 자리에서 창을 연다 — `await` 를 앞에 두지 않는다 */
  function openOnDevice() {
    const dest=hereUrl;
    if (!dest) { invalid=blankTab && !!(address ?? "").trim(); return; }
    const local=relayView(dest);
    // 적은 주소로는 루프백 서버만 — html 은 메인 PC 가 연 탭일 때만
    if (local && (local.kind==="server" || !blankTab)) { panel=null; keysOpen=false; hereMenu=dest; return; }
    if (!local && webHost(dest)!=="") window.open(dest,"_blank","noopener,noreferrer");
  }
  function pickHere(how:"tile"|"tab") {
    const dest=hereMenu;
    hereMenu=null;
    if (dest) openHere(dest,how);
  }
  /** 북마크 열기 — 빈 탭이면 그 자리에 페이지를, 그 밖에는 지금 탭에서 연다(메인 PC) */
  function openMark(dest:string) {
    if (!page || sending || pendingTab || !canInput) return;
    address=null;
    if (blankTab) void openTab(page,dest);
    else if (!idle) void send({kind:"navigate",url:dest});
  }
  function navigate() {
    const raw=address ?? url;
    const dest = remoteDestination(raw,settings.webSearchEngine);
    invalid = !dest;
    if (!dest || sending) return;
    address=null;
    if (blankTab && page) void openTab(page,dest);
    else void send({kind:"navigate",url:dest});
  }
  let canvas: HTMLCanvasElement;
  let screen: HTMLDivElement;
  let width = $state(0);
  let height = $state(0);
  let aspect = $state(1);
  let marker = $state<ReturnType<typeof frameOf>["cursor"]>(null);
  const imageWidth = $derived(Math.min(width, height * aspect));
  const imageHeight = $derived(imageWidth / aspect);
  const fit = { scale: 1, x: 0, y: 0 };
  let view = $state(fit);
  let pinch: { origin: Pinch; start: typeof fit } | null = null;
  const size = () => ({ w: screen.clientWidth, h: screen.clientHeight });
  function fingers(ev: TouchEvent) {
    const box = screen.getBoundingClientRect();
    const at = (p: Touch) => ({ x: p.clientX - box.left, y: p.clientY - box.top });
    return pinchOf(at(ev.touches[0]), at(ev.touches[1]));
  }
  function pinchStart(ev: TouchEvent) {
    if (gesture?.swipe && ev.touches.length === 1) gesture.useTouchMove = true;
    if (ev.touches.length !== 2 || !hasImage) return;
    gesture = null;
    pinch = { origin: fingers(ev), start: view };
  }
  function touchMove(ev: TouchEvent) {
    if (pinch && ev.touches.length === 2) {
      view = pinchView(pinch.start, size(), size(), pinch.origin, fingers(ev));
      return;
    }
    if (ev.touches.length === 1) moveSwipe(ev.touches[0]);
  }
  function moveSwipe(finger: Touch | PointerEvent) {
    if (!gesture?.swipe) return;
    const dy = gesture.y - finger.clientY;
    const move = browserSwipeMove(gesture.swipe, gesture.x - finger.clientX, dy);
    if (!move) return;
    if (move === "swipe") return cancelGesture();
    gesture.swipe = "vertical";
    gesture.moved = true;
    if (Math.abs(dy) < 6) return;
    gesture.y = finger.clientY;
    scroll(finger, move.dx, move.dy);
  }
  function zoom() {
    view = view.scale > 1 ? fit : zoomCentered(view, size(), size(), 2);
  }
  let hasImage = $state(false);
  let waitStatus = $state<ReturnType<typeof frameWait>["status"]>("silent");
  let paused = $state(false);
  const pauseLabel = $derived(t(paused ? "pane.mirror.cast.resume" : "pane.mirror.cast.pause"));
  let control = $state(false);
  const swipeThrough = $derived(browserSwipeThrough({ mobile: mobileLayout(), scale: view.scale, fullscreen, expanded }));
  let taking = $state(false);
  const ai = $derived(!control ? page?.ai : null);
  const other = $derived(!control && !page?.mine ? page?.controller : null);
  const occupied = $derived(!!ai || !!other);
  /** 조작 단추를 보이고 누를 수 있게 둔다 — `canInput` 에서 조작을 가져오는 중(`taking`)을 뺀 값. 자주 바뀌는 값을 넣으면 단추가
   * 사라졌다 나타나거나 흐려졌다 돌아오며 깜빡인다. 그 검사는 누를 때 한다 */
  const inputShown = $derived(allowInput && !occupied);
  const pausedAi = $derived(control && page?.mine ? page.pausedAi : null);
  const canInput = $derived(allowInput && !occupied && !taking);
  // 목록이 갱신되기 전의 경합은 서버가 다시 막는다. 다른 소유자에게 초안을 넘기지 않는다.
  $effect(()=>{
    if (occupied) {
      cancelCommit();
      composing=false;
      draft="";
      keysOpen=invalid=false;
      address=null;
      click=dragEnd=null;
      gesture=null;
    }
  });
  let draft = $state("");
  let keyboard = $state<HTMLInputElement>();
  let keysOpen = $state(false);
  let keysButton = $state<HTMLButtonElement>();
  async function toggleKeys(open: boolean) {
    panel=null;
    keysOpen=open;
    await tick();
    if (open || direct) keyboard?.focus({preventScroll:true});
    else keysButton?.focus({preventScroll:true});
  }
  let direct = $state(initial.direct);
  $effect(()=>{
    const scale=hasImage ? view.scale : preferredZoom;
    const choice=resolution, mode=direct;
    const timer=setTimeout(()=>{
      preferredZoom=scale;
      saveView(deviceId,home,{zoom:scale,direct:mode,resolution:choice});
    },150);
    return ()=>clearTimeout(timer);
  });
  const adjustable=$derived(control && allowInput && hasImage && !!page && !page.visible);
  // 크기 변경은 스트림을 교체한다. 첫 프레임마다 같은 요청을 반복하지 않는다.
  let appliedSize="";
  const targetSize=$derived(adjustable && width && height ? fitResolution(resolution,width,height) : "");
  const shown=$derived(page?.visible);
  $effect(()=>{
    if (!control || shown) appliedSize="";
    if (!targetSize || appliedSize===targetSize) return;
    const [w,h]=targetSize.split("x").map(Number);
    const timer=setTimeout(()=>void send({kind:"resize",width:w,height:h}),300);
    return ()=>clearTimeout(timer);
  });
  let composing = false;
  let commitTimer: ReturnType<typeof setTimeout> | undefined;
  function cancelCommit() {
    clearTimeout(commitTimer);
    commitTimer = undefined;
    composing = false;
  }
  type Position = {x:number; y:number};
  let click = $state<Position | null>(null);
  let dragEnd = $state<Position | null>(null);
  let inputError = $state(false);
  let pendingError = false;
  let sending = $state(false);
  let stream = 0;
  let controlStart = 0;
  let controlTile = "";
  let seq = 0;
  let gesture: {
    x: number; y: number; from: Position; moved: boolean; live: boolean;
    swipe: "pending" | "vertical" | null;
    useTouchMove: boolean;
  } | null = null;
  let hoverAt=0;
  let lastClick:{at:number;x:number;y:number}|null=null;
  let generation = 0;
  let controlTimer: ReturnType<typeof setTimeout>;
  let wake: (() => void) | null = null;
  function renewControl() {
    clearTimeout(controlTimer);
    controlTimer = setTimeout(endControl, 300_000);
  }

  function release(key: string, id: number) {
    void invoke("remote_browser_input", { tile: key, stream: id, input: { kind: "release" } }).catch(() => {});
  }
  function endControl() {
    pendingTab=carry=null;
    stopControl();
  }
  // 유휴 종료와 달리 사람이 직접 돌려줄 때만 원래 AI의 이어 읽기를 요청한다.
  async function handBack() {
    if (!control || sending || !hasImage) return;
    if (!pausedAi) {
      panel=null;
      endControl();
      return;
    }
    const mine=generation, owned=page?.tile;
    sending=true;
    panel=null;
    queued.length=0;
    try {
      const who=await invoke<string>("remote_browser_input",{tile,stream,input:{kind:"handback"}});
      if (mine!==generation) return;
      if (owned) pages=pages.map(row=>row.tile===owned
        ? {...row, ai:who, pausedAi:null, resuming:true, waiting:false, controller:null, mine:false} : row);
      controlStart=0;
      endControl();
    } catch {
      if (mine===generation) inputError=true;
    } finally {
      if (mine===generation) {
        queued.length=0;
        sending=false;
      }
    }
  }
  function stopControl() {
    cancelCommit();
    clearTimeout(controlTimer);
    generation++;
    queued.length = 0;
    sending = composing = false;
    address = click = dragEnd = null;
    invalid = false;
    keyboard?.blur();
    if (controlStart && !transferring) release(controlTile, controlStart);
    transferring=taking=false;
    controlStart = 0;
    control = false;
    keysOpen = false;
    pendingError = inputError = false;
    draft = "";
    gesture = null;
    lastClick=null;
  }
  async function acquire(takeover:boolean) {
    const mine=generation, id=stream, key=tile;
    await invoke("remote_browser_control",{tile:key,stream:id,takeover});
    if (mine!==generation || tile!==key || !allowInput || !hasImage) {
      release(key,id);
      return false;
    }
    controlStart=id;
    controlTile=key;
    control=true;
    // 인계 직후 폴링 전에 같은 타일의 다른 탭을 골라도 이전 소유자를 표시하지 않는다.
    const owned=page?.tile;
    if (owned) pages=pages.map(row=>row.tile===owned ? {...row,
      pausedAi:takeover ? row.ai : row.pausedAi, ai:null, controller:deviceName, mine:true} : row);
    inputError=false;
    renewControl();
    wake?.();
    return true;
  }
  // 일반 입력은 자동 획득만 시도한다. 다른 소유자에게서 인계받는 경로는 이 버튼뿐이다.
  async function takeControl(takeover:boolean) {
    if (sending || control || !hasImage || !allowInput || (!takeover && occupied)) return;
    const mine=generation;
    sending=true;
    taking=takeover;
    try {
      if (!await acquire(takeover)) return;
      taking=false;
      await tick();
      if (takeover && direct && mine===generation) keyboard?.focus({preventScroll:true});
    } catch {
      if (mine===generation) {
        queued.length=0;
        inputError=true;
      }
    } finally {
      if (mine===generation) {
        sending=taking=false;
        const next=queued.shift();
        if(next && control)void send(next);
      }
    }
  }

  // 새 페이지에 이전 문서의 대기 입력 · 글자 조합 · 제스처를 보내지 않는다.
  function clearFrame() {
    cancelCommit();
    generation++;
    queued.length = 0;
    composing = back = forward = false;
    click = dragEnd = null;
    gesture = null;
    lastClick=null;
    draft = "";
    stream = seq = 0;
    hasImage = sending = taking = inputError = pendingError = false;
    pinch = null;
    view = fit;
    marker = null;
    canvas.width = 0;
  }

  $effect(() => {
    const key = tile;
    if (idle) untrack(clearFrame);
    if (paused || restoring || idle) return;
    let live = true;
    let attempt = 0;
    let retryAt = 0, retryDelay = 1000;
    let close: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let activeUntil = 0;
    let unchanged = 0;
    let again = false;
    // 첫 입력은 느린 대기를 깨운다. 연속 입력은 55ms 간격을 지키고 빠른 구간만 연장한다.
    function wakePull() {
      const now = performance.now();
      const active = now < activeUntil;
      activeUntil = now + 1400;
      if (active) return;
      if (timer === undefined) { again = true; return; }
      clearTimeout(timer);
      timer = setTimeout(pull, 0);
    }
    let missingSince: number | null = null;
    async function render(bytes:ArrayBuffer,started:number,checkInput:boolean) {
      const mine = attempt;
      try {
        if (!live) return;
        const frame = frameOf(bytes);
        // 시작 요청보다 앞서 출발한 화면 응답으로 새 조작을 끊지 않는다.
        if (started && started === controlStart && !frame.controlled) stopControl();
        if (stream !== frame.stream) {
          clearFrame();
          stream = frame.stream;
        }
        back = frame.back;
        forward = frame.forward;
        if (frame.jpeg) {
          const image = await createImageBitmap(frame.jpeg);
          try {
            if (!live || mine !== attempt) return;
            if (canvas.width !== image.width || canvas.height !== image.height) {
              canvas.width = image.width;
              canvas.height = image.height;
            }
            canvas.getContext("2d")!.drawImage(image, 0, 0);
            aspect = image.width / image.height;
            seq = frame.seq;
            if (!hasImage && preferredZoom>1) view=zoomCentered(fit,size(),size(),preferredZoom);
            hasImage = true;
            // 사용자가 방금 전환한 페이지의 첫 프레임에서만 한 번 시도한다.
            const intent=carry;
            carry=null;
            if (intent?.tile===key && Date.now()<intent.until && allowInput && !control && !occupied) {
              void takeControl(false);
            }
          } finally { image.close(); }
        }
        unchanged = frame.jpeg ? 0 : unchanged + 1;
        // 이동 뒤 새 스트림이면 clearFrame이 이전 입력의 실패도 버린다.
        if (checkInput && pendingError && hasImage) {
          pendingError = false;
          inputError = true;
        }
        marker = frame.cursor;
      } catch {
        if (!live || mine !== attempt) return;
        // 잠금과 숨김도 같은 응답이므로 이전 픽셀과 입력 대상은 지체 없이 지운다.
        clearFrame();
      }
      const wait = frameWait(missingSince, hasImage, performance.now());
      missingSince = wait.since;
      waitStatus = wait.status;
    }
    async function pull() {
      timer = undefined;
      const began = performance.now();
      const started = controlStart;
      const checkInput = pendingError;
      const bytes = await invoke<ArrayBuffer>("remote_browser_frame", { tile: key, stream, seq }).catch(()=>new ArrayBuffer(0));
      if(!live)return;
      await render(bytes,started,checkInput);
      if(!live)return;
      const now = performance.now();
      // 단건 응답을 확인한 뒤에만 재구독한다. 두 경로가 같은 캔버스에 동시에 쓰지 않는다.
      if(isRemote && hasImage && now >= retryAt){subscribe();return;}
      const delay = hasImage ? frameDelay(now < activeUntil, unchanged, now - began)
        : waitStatus === "silent" ? 75 : waitStatus === "loading" ? 300 : 1100;
      timer = setTimeout(pull, again ? 0 : delay);
      again = false;
    }
    function subscribe(){
      const began=performance.now();
      let started=0;
      wake=null;
      close=watchBrowser(key,()=>video && allowVideo,{
        fps:()=>rate,
        priority:()=>priority,
        packet:async bytes=>{
          await render(bytes,started,pendingError);
          started=controlStart;
          return stream;
        },
        draw(v,w,h){
          if(!live || !hasImage)return;
          if(canvas.width!==w || canvas.height!==h){
            canvas.width=w;canvas.height=h;
            aspect=canvas.width/canvas.height;
          }
          canvas.getContext("2d")!.drawImage(v,0,0);
        },
        fallback(){
          if(!live)return;
          carry=pendingTab=null;
          attempt++;
          clearFrame();
          playback=null;
          stats="JPEG";
          if(performance.now()-began>=5000)retryDelay=1000;
          retryAt=performance.now()+retryDelay;
          retryDelay=Math.min(15000,retryDelay*2);
          wake=wakePull;
          void pull();
        },
        stats(fps,b,ack,rtc,sample,lastFailure){
          recovery=lastFailure;
          playback=sample;
          stats=(rtc?"WebRTC":"JPEG")+" · "+fps+" fps · ACK "+ack+" ms · "+Math.round(b/1024)+" KiB/s";
        },
      });
    }
    if(isRemote)subscribe();
    else {wake=wakePull;void pull();}
    return () => {
      live = false;
      close?.();
      stats="";
      playback=null;
      recovery=null;
      wake = null;
      clearTimeout(timer);
      waitStatus = "silent";
      stopControl();
      clearFrame();
    };
  });

  // 단추의 disabled 에 `sending` · `hasImage` 를 넣지 않는다 — 화면을 읽는 동안 수시로 바뀌어 단추가 흐려졌다 돌아오며 깜빡인다.
  // `send` 가 보내는 중이면 줄에 쌓고, 화면이 없으면 거절한다.
  type Command = {kind:string; [key:string]: unknown};
  const queued: Command[] = [];
  async function send(input: Command) {
    if (!canInput || !hasImage) return false;
    if (!control && (input.phase==="hover" || input.kind==="resize")) return false;
    if (sending) {
      const prev = queued.at(-1);
      if (input.kind==="pointer" && prev?.kind==="pointer" && input.phase===prev.phase && ["move","hover"].includes(String(input.phase))) {
        Object.assign(prev,input);
      } else if (input.kind === "scroll" && prev?.kind === "scroll") {
        for (const k of ["dx", "dy"]) prev[k] = clamp(Number(prev[k]) + Number(input[k]));
      } else if (input.kind === "text" && prev?.kind === "text" &&
                 String(prev.text).length + String(input.text).length <= 1024) {
        prev.text = String(prev.text) + String(input.text);
      } else if (queued.length < 48 || (input.kind==="pointer" && (input.phase==="up" || input.phase==="cancel"))) queued.push(input);
      else inputError = true;
      return false;
    }
    const mine = generation;
    pendingError = inputError = false;
    if (input.kind==="resize") appliedSize=String(input.width)+"x"+input.height;
    sending = true;
    wake?.();
    try {
      if (!control && !await acquire(false)) return false;
      if (mine!==generation || !control || !allowInput || !hasImage) return false;
      if (input.kind === "clipboard") {
        const text=await invoke<string>("remote_browser_input",{tile,stream,input:{kind:"copy"}});
        if(mine!==generation)return false;
        if(!text || !await writeClipboard(text))throw Error();
        if(mine!==generation)return false;
        if(input.cut)await invoke("remote_browser_input",{tile,stream,input:{kind:"cut",text}});
      } else {
        await invoke("remote_browser_input", { tile, stream, input });
      }
      if (mine !== generation) return false;
      if(input.phase!=="hover" && input.kind!=="resize")renewControl();
      inputError = false;
      return true;
    } catch {
      if (mine===generation && input.kind==="resize") appliedSize="";
      // 클릭이 이동을 시작하면 입력 응답보다 먼저 이전 화면이 무효화될 수 있다.
      if (mine === generation) {
        if (!control) {
          queued.length=0;
          gesture=null;
          inputError=true;
        } else if (gesture?.live || input.kind==="pointer" && input.phase!=="hover" ||
            queued.some(cmd=>cmd.phase==="up" || cmd.phase==="cancel")) {
          stopControl();
          inputError = true;
        } else {
          queued.length = 0;
          pendingError = true;
        }
      }
      return false;
    } finally {
      if (mine === generation) {
        sending = false;
        wake?.();
        const next = queued.shift();
        if (next) void send(next);
      }
    }
  }

  function point(ev: MouseEvent | Touch) {
    return pagePoint(canvas.getBoundingClientRect(), canvas.width, canvas.height, ev.clientX, ev.clientY);
  }
  const clamp = (n: number) => Math.min(2000, Math.max(-2000,n));
  function scroll(ev: MouseEvent | Touch, dx: number, dy: number) {
    const at = point(ev);
    if (at) void send({kind:"scroll", ...at, dx:clamp(dx), dy:clamp(dy)});
  }
  function down(ev: PointerEvent) {
    const from = point(ev);
    if ((!canInput && view.scale === 1) || !ev.isPrimary || ev.button !== 0 || !from || !hasImage) return;
    canvas.setPointerCapture(ev.pointerId);
    const swipe = ev.pointerType !== "mouse" && swipeThrough ? "pending" : null;
    gesture = {x:ev.clientX, y:ev.clientY, from, moved:false,live:false, swipe, useTouchMove:ev.pointerType === "touch"};
    if (canInput) { click = from; wake?.(); }
  }
  function move(ev: PointerEvent) {
    if (!ev.isPrimary) return;
    if (!gesture) {
      if(control && ev.pointerType==="mouse" && !ev.buttons && performance.now()-hoverAt>55){
        const at=point(ev);
        hoverAt=performance.now();
        if(at)void send({kind:"pointer",phase:"hover",...at});
      }
      return;
    }
    const dx = gesture.x - ev.clientX, dy = gesture.y - ev.clientY;
    if (!gesture.live && Math.hypot(dx,dy) < 6) return;
    gesture.moved = true;
    if (gesture.swipe) {
      // 터치는 타일 넘기기와 같은 touchmove 로 축을 정한다. 터치 이벤트가 없는 펜은 pointermove 로 스크롤한다.
      if (!gesture.useTouchMove) moveSwipe(ev);
      return;
    }
    if (canInput && (control || view.scale===1) && ev.pointerType === "mouse") {
      dragEnd = point(ev);
      if(!gesture.live){
        gesture.live=true;
        void send({kind:"pointer",phase:"down",...gesture.from});
      }
      if(dragEnd) void send({kind:"pointer",phase:"move",...dragEnd});
    } else {
      if (!canInput || (!control && view.scale>1)) view = panBy(view, size(), size(), -dx, -dy);
      else if (ev.pointerType !== "mouse") scroll(ev, dx*2, dy*2);
      gesture.x = ev.clientX;
      gesture.y = ev.clientY;
    }
  }
  function cancelGesture(){
    if (gesture?.swipe) click = lastClick = null;
    if(gesture?.live)void send({kind:"pointer",phase:"cancel",...(dragEnd ?? gesture.from)});
    gesture=dragEnd=null;
  }
  function up(ev: PointerEvent) {
    if (!ev.isPrimary) return;
    const at = point(ev);
    const held=gesture;
    if(!held || !at){cancelGesture();return;}
    dragEnd=gesture=null;
    if (canInput) {
      if (!held.moved) {
        const now=performance.now();
        const twice=!!lastClick && now-lastClick.at<420 && Math.hypot(lastClick.x-ev.clientX,lastClick.y-ev.clientY)<6;
        lastClick=twice?null:{at:now,x:ev.clientX,y:ev.clientY};
        if (ev.pointerType === "mouse" && direct) keyboard?.focus({preventScroll:true});
        void send({kind:"click", ...at,twice,newTab:ev.ctrlKey});
      } else if (held.live) {
        void send({kind:"pointer",phase:"up",...at});
        if(direct)keyboard?.focus({preventScroll:true});
      }
    }
  }
  function wheel(ev:WheelEvent){
    if(ev.ctrlKey){
      ev.preventDefault();
      const scale=Math.min(4,Math.max(1,view.scale*(ev.deltaY<0?1.2:1/1.2)));
      view=scale===1 ? fit : zoomCentered(view,size(),size(),scale);
    }else if(canInput){ev.preventDefault();scroll(ev,ev.deltaX,ev.deltaY);}
    else if(occupied)ev.preventDefault();
  }
  // 조합 중인 한글은 브라우저가 편집한다. 확정된 글자만 한 번 보내고 입력 칸을 비운다.
  function flushText(el: HTMLInputElement) {
    if (!direct || composing || !hasImage || !el.value || el!==keyboard) return;
    cancelCommit();
    const text = el.value;
    el.value = draft = "";
    void send({kind:"text", text});
  }
  function finishComposition(el: HTMLInputElement) {
    if(!composing)return;
    cancelCommit();
    if(!direct)return;
    // 브라우저마다 마지막 input과 compositionend 순서가 다르다. input이 먼저
    // 확정값을 보내면 예약을 취소하고, 마지막 input이 없을 때만 직접 비운다.
    commitTimer=setTimeout(()=>{commitTimer=undefined;flushText(el);},0);
  }
  function paste(ev: ClipboardEvent) {
    if(!direct || composing)return;
    ev.preventDefault();
    ev.stopPropagation();
    if(keyboard)flushText(keyboard);
    const parts=pasteParts(ev.clipboardData?.getData("text/plain") ?? "");
    if(!parts.length || queued.length+parts.length>48){inputError=true;return;}
    for(const text of parts)void send({kind:"text",text});
  }
  async function submit() {
    const text = draft;
    if (text && await send({kind:"text",text}) && draft === text) draft = "";
  }
  function specialKey(ev: KeyboardEvent) {
    if (ev.isComposing || composing || ev.keyCode===229) {ev.stopPropagation();return;}
    if (commitTimer!==undefined && keyboard)flushText(keyboard);
    if (draft || ev.altKey || ev.metaKey) return;
    if(ev.ctrlKey && !ev.shiftKey && (ev.code==="KeyC" || ev.code==="KeyX")){
      ev.preventDefault();ev.stopPropagation();
      if (!ev.repeat) void send({kind:"clipboard",cut:ev.code==="KeyX"});
      return;
    }
    const key=remoteEditKey(ev);
    if(!key)return;
    ev.preventDefault();
    ev.stopPropagation();
    void send({ kind: "key", key });
  }
</script>

<svelte:document onfullscreenchange={() => fullscreen = document.fullscreenElement === viewer}/>
<svelte:window onblur={cancelGesture} onkeydown={e=>{
  if(e.code==="Escape" && panel && viewer.contains(e.target as Node)) panel=null;
}}/>
<div class="viewer" bind:this={viewer} class:expanded data-float={expanded || fullscreen ? "" : undefined}>
  <div class="tools tabbar">
    <div class="tabs" onwheel={ev=>{
      const tabs=ev.currentTarget;
      if (tabs.scrollWidth>tabs.clientWidth && Math.abs(ev.deltaY)>Math.abs(ev.deltaX)) {
        ev.preventDefault();
        tabs.scrollLeft+=ev.deltaY;
      }
    }} role="group" aria-label={t("pane.mirror.cast.page")} style:--tab-n={pages.length} bind:this={activeTab}>
      {#each pages as row (row.key)}
        {@const current = page?.key===row.key}
        <div class="tab" class:current>
          <button type="button" class="label" aria-current={current?"page":undefined}
            title={(row.visible?"":t("pane.mirror.cast.hidden")+" · ")+(row.title||row.url)}
            disabled={!!row.wake && !row.blank && !!pendingTab} onclick={()=>row.wake && !row.blank ? void wakeTab(row) : chooseTab(row.key)}>
            <span class="ico" class:visible={row.visible} aria-hidden="true">{#if pendingTab?.target===row.key}<BusyRing size={14}/>{:else}<UiIcon name="globe" size={14}/>{/if}</span>
            <span class="truncate">{row.title||row.url||t("pane.mirror.cast.newLabel")}</span>
          </button>
          {#if current && inputShown && (!row.wake || (row.blank && !row.visible))}
            <!-- 빈 탭은 메인 PC 에서 고르지 않았을 때만 닫는다(메인 PC 화면은 그대로) -->
            <button type="button" class="close-tab" disabled={!!pendingTab}
              title={t("pane.mirror.cast.closeTab")} aria-label={t("pane.mirror.cast.closeTab")}
              onclick={()=>void (row.wake ? dropTab(row) : changeTabs("closetab"))}><UiIcon name="close" size={12}/></button>
          {/if}
        </div>
      {:else}
        <span class="truncate">{t("pane.mirror.cast.title")}</span>
      {/each}
    </div>
    {#if inputShown && (page || pages.some(row=>row.tile===home))}
      <button type="button" class="new-tab" title={t("pane.mirror.cast.newTab")} aria-label={t("pane.mirror.cast.newTab")}
        disabled={!!pendingTab} onclick={()=>void beginTab()}>{#if pendingTab?.target==="+"}<BusyRing size={16}/>{:else}<UiIcon name="plus" size={16}/>{/if}</button>
    {/if}
  </div>
  <form class="tools navigation" onsubmit={(e) => { e.preventDefault(); if(canInput) navigate(); }}>
    {#if inputShown}
      <button type="button" aria-label={t("pane.web.back")} title={t("pane.web.back")} disabled={!back} onclick={() => void send({kind:"back"})}><UiIcon name="chevron-left"/></button>
      <button type="button" aria-label={t("pane.web.forward")} title={t("pane.web.forward")} disabled={!forward} onclick={() => void send({kind:"forward"})}><UiIcon name="chevron"/></button>
      <button type="button" aria-label={t("pane.web.reload")} title={t("pane.web.reload")} onclick={() => void send({kind:"reload"})}><UiIcon name="refresh"/></button>
    {/if}
    <div class="address">
      <UiIcon name={blankTab?"search":"globe"}/>
      <input bind:this={addressBar} readonly={!canInput} type="text" inputmode="url" autocomplete="off" spellcheck="false" value={address ?? url}
        aria-label={t("pane.web.address")} aria-invalid={invalid} placeholder={blankTab?t("pane.mirror.cast.newAddress"):"https://"} maxlength="16384"
        onfocus={(e) => e.currentTarget.select()} oninput={(e) => { address = e.currentTarget.value; invalid = false; }}
        onkeydown={(e) => { if (e.code === "Escape") { address = null; invalid = false; } }}/>
      {#if canInput && address!==null}<button aria-label={t("pane.mirror.cast.go")} title={t("pane.mirror.cast.go")}><UiIcon name="arrow-right"/></button>{/if}
    </div>
    {#if page && (!blankTab || inputShown)}
      <button type="button" class="here" title={t("pane.mirror.cast.here")} aria-label={t("pane.mirror.cast.here")}
        aria-expanded={hereMenu!==null} disabled={!hereUrl} onclick={openOnDevice}><UiIcon name="external"/></button>
    {/if}
    <button type="button" class="pause" title={pauseLabel} aria-label={pauseLabel} onclick={() => { panel=null; paused=!paused; }}>
      <UiIcon name={paused ? "play" : "pause"}/>
    </button>
    {#if isRemote}
      <button type="button" class="transfer" title={t("pane.mirror.cast.files")} aria-label={t("pane.mirror.cast.files")}
        aria-expanded={panel==="files"} onclick={()=>{keysOpen=false; panel=panel==="files"?null:"files";}}><UiIcon name="folder"/></button>
    {/if}
    <button type="button" class="full" aria-pressed={fullscreen || expanded} onclick={() => void toggleFull()}
      title={t("pane.mirror.cast.full")} aria-label={t("pane.mirror.cast.full")}><UiIcon name={fullscreen||expanded?"restore":"maximize"}/></button>
    <button type="button" class="options" aria-expanded={panel==="settings"} onclick={()=>{keysOpen=false; panel=panel==="settings"?null:"settings";}}
      title={t("pane.mirror.cast.details")} aria-label={t("pane.mirror.cast.details")}><UiIcon name="settings" size={16}/></button>
  </form>
  {#if invalid}<small role="alert">{t("pane.mirror.cast.invalid")}</small>{/if}
  {#if allowInput && marks.length}
    <!-- 메인 PC 북마크 바(`WebView.svelte` `.bm-bar`)와 같은 모양 · 넘치면 가로로 민다 -->
    <div class="bm-bar" role="toolbar" aria-label={t("pane.web.bookmarksBar")}>
      {#each marks as mark (mark.url)}
        <button type="button" class="bm-item" title={mark.url} disabled={!inputShown}
          onclick={()=>openMark(mark.url)}>
          {#if mark.icon}<img class="bm-ico" src={mark.icon} alt="" draggable="false"/>{:else}<UiIcon name="globe" size={14}/>{/if}
          <span class="bm-name">{bookmarkName(mark)}</span>
        </button>
      {/each}
    </div>
  {/if}
  {#if pendingTab}<span class="sr-only" role="status">{t("pane.mirror.cast.openPending")}</span>{/if}
  <div class="screen" bind:this={screen} bind:clientWidth={width} bind:clientHeight={height}>
    <canvas bind:this={canvas} class:control={canInput} onpointerdown={down} onpointermove={move} onpointerup={up}
      data-swipe-through={swipeThrough ? "" : undefined}
      style:transform={`translate(${view.x}px, ${view.y}px) scale(${view.scale})`}
      ontouchstart={pinchStart} ontouchmove={touchMove} ontouchend={() => (pinch = null)} ontouchcancel={() => (pinch = null)}
      onpointercancel={cancelGesture} onlostpointercapture={cancelGesture}
      oncontextmenu={ev=>{ev.preventDefault();const at=point(ev);if(at && canInput)void send({kind:"pointer",phase:"right",...at});}}
      onwheel={wheel}
      aria-label={t("pane.mirror.cast.title")}></canvas>
    {#if statsOn && stats}<span class="stats-float" aria-live="off">{stats}</span>{/if}
    {#if hasImage}
      {#if mark && !control}
        <div class="highlight"
          style:left="{view.x+((width-imageWidth)/2+imageWidth*mark.x)*view.scale}px"
          style:top="{view.y+((height-imageHeight)/2+imageHeight*mark.y)*view.scale}px"
          style:width="{imageWidth*mark.w*view.scale}px" style:height="{imageHeight*mark.h*view.scale}px"></div>
      {/if}
      <RemoteCursor marker={control ? null : marker}
        activity={latest && page?.recent && latest.who===marker?.who ? t(actionLabels[latest.kind]) : ""}
        {click} {dragEnd} screenWidth={width} screenHeight={height}
        left={view.x + (width-imageWidth)/2*view.scale} top={view.y + (height-imageHeight)/2*view.scale}
        width={imageWidth*view.scale} height={imageHeight*view.scale}/>
      {#if !control && !panel && (occupied || taking)}
        <!-- 보는 동안에는 상태만 띄우고 첫 클릭과 스크롤은 화면으로 통과시킨다. 그냥 보는 중에는 띄우지 않는다(공유 표시는 메인 PC 의 페이지 탭). -->
        <div class="cast-status" class:occupied={occupied || taking}>
          <span class="status-label" role="status">
            {#if ai}
              <UiIcon name="ai" size={16}/>
              <span class="ai-owner truncate">{ai} · {t(page?.resuming ? "pane.mirror.cast.resuming" : "pane.mirror.cast.working")}</span>
            {:else if other}
              <UiIcon name="monitor" size={15}/>
              <span class="owner truncate" title={other}>{other} · {t("pane.mirror.cast.driving")}</span>
            {/if}
          </span>
          {#if allowInput && (occupied || taking)}
            <button type="button" class="control-toggle" disabled={taking} onclick={()=>void takeControl(true)}>
              <UiIcon name={taking?"clock":"pointer"} size={15}/>
              {t(taking ? "pane.mirror.cast.taking" : "pane.mirror.cast.take")}
            </button>
          {/if}
        </div>
      {/if}
    {/if}
    {#if idle && blankTab && allowInput && marks.length}
      <div class="marks">
        <div class="marks-in" role="group" aria-label={t("pane.web.bookmarks")}>
          <h4 class="marks-head">{t("pane.web.bookmarks")}</h4>
          {#each marks as mark (mark.url)}
            <button type="button" class="mark" title={mark.url} disabled={!inputShown} onclick={()=>openMark(mark.url)}>
              <span class="mark-lead" class:pic={mark.icon!==undefined} aria-hidden="true">
                {#if mark.icon}<img src={mark.icon} alt="" draggable="false"/>{:else}<UiIcon name="globe" size={16}/>{/if}
              </span>
              <span class="mark-name">{bookmarkName(mark)}</span>
              <span class="mark-host">{webHost(mark.url)}</span>
            </button>
          {/each}
        </div>
      </div>
    {:else if idle}
      <div class="idle-tab" role="status">
        <UiIcon name="globe" size={28}/>
        <p>{t(!blankTab ? "pane.mirror.cast.loading" : canInput ? "pane.mirror.cast.blankInput" : "pane.mirror.cast.blank")}</p>
      </div>
    {:else if !hasImage && (paused || waitStatus !== "silent")}
      <p role="status">{t(paused ? "pane.mirror.cast.paused" : waitStatus === "delayed" ? "pane.mirror.cast.unavailable" : "pane.mirror.cast.loading")}</p>
    {/if}
    {#if canInput}
      {#if pausedAi && page?.waiting && !panel && !keysOpen}
        <button type="button" class="resume-ai" onclick={()=>void handBack()}
          title={pausedAi+" · "+t("pane.mirror.cast.waiting")}>
          <UiIcon name="ai" size={15}/>{t("pane.mirror.cast.handBack")}
        </button>
      {/if}
      <!-- 빈 탭 · 여는 중인 탭에는 글을 보낼 페이지가 없다 -->
      {#if !keysOpen && !panel && !idle}
        <button type="button" class="open-keys" bind:this={keysButton} title={t("pane.mirror.cast.keyboard")}
          aria-label={t("pane.mirror.cast.keyboard")} onclick={()=>toggleKeys(true)}><UiIcon name="keyboard" size={18}/></button>
      {/if}
      <!-- 직접 입력과 IME가 같은 칸을 계속 사용하도록 접을 때도 입력 요소는 유지한다. -->
      <form class="tools keys" class:collapsed={!keysOpen} onsubmit={(e) => { e.preventDefault(); if (!direct && !composing) void submit(); }}>
        <button type="button" aria-pressed={direct} title={t("pane.mirror.cast.direct")} aria-label={t("pane.mirror.cast.direct")}
          onclick={() => { cancelCommit(); direct = !direct; draft = ""; keyboard?.focus(); }}><UiIcon name="keyboard"/></button>
        <input type="text" bind:this={keyboard} tabindex={keysOpen?0:-1} disabled={!hasImage || (!keysOpen && !direct)} autocomplete="off" spellcheck="false" autocapitalize="off"
          onpaste={paste}
          bind:value={draft} onkeydown={specialKey} aria-label={t("pane.mirror.cast.text")}
          oncompositionstart={(ev) => { if(commitTimer!==undefined)flushText(ev.currentTarget);composing=true; }}
          oncompositionend={(ev) => finishComposition(ev.currentTarget)}
          oninput={(ev) => { if (!(ev instanceof InputEvent && ev.isComposing)) flushText(ev.currentTarget); }}
          placeholder={t(direct ? "pane.mirror.cast.direct" : "pane.mirror.cast.text")} maxlength="1024" />
        {#if !direct}<button disabled={!draft}>{t("pane.mirror.cast.send")}</button>{/if}
        {#each ["Backspace","Tab","Enter","Escape"] as key,i}
          <button type="button" aria-label={key} title={key} onclick={() => void send({kind:"key",key})}>
            <span class="key-name">{key}</span><span class="key-short">{["⌫","⇥","↵","Esc"][i]}</span>
          </button>
        {/each}
        <button type="button" class="close-keys" aria-label={t("pane.mirror.cast.close")} title={t("pane.mirror.cast.close")}
          onclick={()=>toggleKeys(false)}><UiIcon name="close"/></button>
      </form>
    {/if}
    {#if hereMenu!==null}
      {@const off=relayUsable()===false}
      <button type="button" class="backdrop" aria-label={t("pane.mirror.cast.close")} onclick={()=>hereMenu=null}></button>
      <div class="here-menu" role="menu" aria-label={t("pane.mirror.cast.here")}>
        <button type="button" role="menuitem" disabled={off} onclick={()=>pickHere("tile")}>
          <strong>{t("pane.mirror.cast.hereTile")}</strong><small>{t("pane.mirror.cast.hereTileHint")}</small>
        </button>
        <button type="button" role="menuitem" disabled={off} onclick={()=>pickHere("tab")}>
          <strong>{t("pane.mirror.cast.hereTab")}</strong><small>{t("pane.mirror.cast.hereTabHint")}</small>
        </button>
        {#if off}<small class="off">{t("app.localServer.off")}</small>{/if}
      </div>
    {/if}
    {#if panel}
      <button type="button" class="backdrop" aria-label={t("pane.mirror.cast.close")} onclick={()=>panel=null}></button>
      <aside class="details">
        <div class="row heading">
          <strong>{t(panel==="files"?"pane.mirror.cast.files":"pane.mirror.cast.details")}</strong>
          <button type="button" aria-label={t("pane.mirror.cast.close")} onclick={()=>panel=null}><UiIcon name="close"/></button>
        </div>
        {#if panel==="files"}
          <RemoteBrowserFiles/>
        {:else}
          {#if control}
            <button type="button" class="end-control" title={pausedAi || (page?.waiting ? t("pane.mirror.cast.waiting") : undefined)}
              onclick={()=>void handBack()}>
              <UiIcon name={pausedAi || page?.waiting?"ai":"check"}/>
              {#if pausedAi || page?.waiting}
                <span class="waiting">{t("pane.mirror.cast.handBack")}</span>
              {:else}
                {t("pane.mirror.cast.end")}
              {/if}
            </button>
          {/if}
          <div class="row">
            <span>{t("pane.mirror.cast.zoom")}</span>
            <button type="button" disabled={!hasImage} onclick={zoom}>
              <UiIcon name={view.scale>1?"zoom-out":"zoom-in"}/>{Math.round(view.scale*100)}%
            </button>
          </div>
          <label class="row">
            {t("pane.mirror.cast.resolution")}
            <select class="resolution" bind:value={resolution}>
              {#each resolutions as size}
                <option value={size}>{size==="auto"?t("pane.mirror.cast.auto"):size==="0x0"?t("pane.mirror.cast.original"):size.replace("x","×")}</option>
              {/each}
            </select>
          </label>
          {#if !adjustable}<small>{t("pane.mirror.cast.sizeHint")}</small>{/if}
          {#if adjustable}
            <button type="button" class="show-tab" onclick={()=>void send({kind:"selecttab"})}>
              <UiIcon name="monitor"/>{t("pane.mirror.cast.showTab")}
            </button>
          {/if}
          <div class="row playback">
            {#if allowVideo}
              <button type="button" aria-pressed={video} onclick={()=>choosePlayback(!video, rate)}>WebRTC</button>
              {#if video}
                <select value={rate} aria-label={t("pane.mirror.cast.rate")}
                  onchange={ev=>choosePlayback(video, ev.currentTarget.value === "60" ? 60 : 30)}>
                  <option value={30}>30 fps</option>
                  <option value={60}>60 fps</option>
                </select>
                <select value={priority} aria-label={t("pane.mirror.cast.priority")}
                  onchange={ev=>choosePlayback(video, rate, videoPriority(ev.currentTarget.value))}>
                  <option value="auto">{t("pane.mirror.cast.auto")}</option>
                  <option value="detail">{t("pane.mirror.cast.detail")}</option>
                  <option value="motion">{t("pane.mirror.cast.motion")}</option>
                </select>
              {/if}
            {/if}
          </div>
          <div class="row">
            <button type="button" aria-pressed={statsOn} onclick={()=>{statsOn=!statsOn; showStats(statsOn);}}>{t("pane.mirror.cast.showStats")}</button>
          </div>
          <div class="diagnostics">
            <strong>{stats}</strong>
            {#if video && allowVideo && recovery}
              <small class="metrics">
                {t("pane.mirror.cast.lastFailure")} · {t(failures[recovery.reason])}
                · {t("pane.mirror.cast.failureCount")} {recovery.failures} ·
                {playback ? t("pane.mirror.cast.restored") : recovery.retrySeconds
                  ? t("pane.mirror.cast.retry")+" "+recovery.retrySeconds+"s" : t("pane.mirror.cast.negotiating")}
              </small>
            {/if}
            {#if video && allowVideo && playback?.sender}
              {@const sample=playback.sender}
              {@const limits=videoLimits(rate,sample.level,priority,sample.moving)}
              {@const stage=bottleneck(sample,rate,playback.decodeMs,playback.drawMs,playback.loss)}
              <small class="metrics">
                {t("pane.mirror.cast.diagnosis")} · {t(`pane.mirror.cast.${stage}`)}
                · {sample.width}×{sample.height}
                · {t("pane.mirror.cast.capture")} {[1080,900,720][sample.captureLevel]}p
                · {t("pane.mirror.cast.read")} {ms(sample.readMs??null)}
              </small>
              <small class="metrics">
                {playback.codec} {sample.efficient===true?t("pane.mirror.cast.efficient"):""}
                · {t("pane.mirror.cast.source")} {sample.sourceFps} fps ({ms(sample.sourceMs)})
                · {t("pane.mirror.cast.prepare")} {ms(sample.prepareMs)}
                · {t("pane.mirror.cast.encode")} {ms(sample.encodeMs)}
                · RTT {ms(sample.rttMs)}
                · {t("pane.mirror.cast.decode")} {ms(playback.decodeMs)}
                · {t("pane.mirror.cast.draw")} {ms(playback.drawMs)}
                · {t("pane.mirror.cast.limit")} {limits.maxFramerate} fps / {limits.maxBitrate/1e6} Mbps
              </small>
            {/if}
            {#if video && allowVideo && playback}
              <small class="metrics">
                {t("pane.mirror.cast.gaps")} {ms(playback.gaps?.mean ?? null)}
                · P95 {ms(playback.gaps?.p95 ?? null)}
                · {t("pane.mirror.cast.max")} {ms(playback.gaps?.max ?? null)}
                · {t("pane.mirror.cast.jitter")} {ms(playback.jitterMs)}
                · {t("pane.mirror.cast.loss")} {playback.loss===null?"—":playback.loss+"%"}
              </small>
            {/if}
          </div>
          <div class="row">
            <button type="button" aria-expanded={timeline} onclick={()=>timeline=!timeline}><UiIcon name="clock"/>{t("pane.mirror.cast.timeline")}</button>
          </div>
          {#if timeline}
            <ol>
              {#each [...(page?.actions ?? [])].reverse() as action}
                <li>{new Date(action.at).toLocaleTimeString()} · {action.who} · {t(actionLabels[action.kind])}</li>
              {:else}<li>{t("pane.mirror.cast.noActivity")}</li>{/each}
            </ol>
          {/if}
          {#if !handheld()}<small>{t("pane.mirror.cast.gestures")}</small>{/if}
        {/if}
      </aside>
    {/if}
  </div>
  {#if inputError}<small role="alert">{t("pane.mirror.cast.inputError")}</small>{/if}
</div>

<style>
  .viewer { --tint:color-mix(in srgb,var(--accent) 13%,transparent); font-size:12px; container-type:inline-size; display:flex; flex-direction:column; height:100%; min-width:0; color:var(--fg); background:var(--surface-raised-solid); }
  .screen { flex:1; min-height:0; position:relative; overflow:hidden; background:var(--tile-inner, var(--bg-panel)); }
  canvas { width:100%; height:100%; object-fit:contain; display:block; touch-action:none; transform-origin:top left; }
  canvas.control { cursor:crosshair; }
  .viewer:fullscreen, .expanded { width:100%; height:100%; }
  .expanded { position:fixed; inset:0; z-index:10000; }
  .tools,.tabs,.tab,.address,.row,button { display:flex; align-items:center; gap:4px; min-width:0; }
  .tools { padding:4px 7px; }
  button, input, select { box-sizing:border-box; color:inherit; background:transparent; border:1px solid transparent; border-radius:6px; font:inherit; }
  button { cursor:pointer; min-height:28px; padding:4px 6px; justify-content:center; flex-shrink:0; white-space:nowrap; }
  button:hover:enabled,button[aria-pressed=true],button[aria-expanded=true] { background:var(--tint); color:var(--accent); }
  button:disabled { cursor:default; opacity:.45; }
  button:focus-visible,select:focus-visible { outline:1px solid var(--accent); outline-offset:-1px; }
  .tabbar { background:var(--surface); border-bottom:1px solid var(--border); }
  /* 탭 모양 · 폭 · 간격은 메인 PC 브라우저 타일의 탭 줄(`WebTile.svelte` `.wtab`)과 같은 값 — 고른 면도 같은 토큰 */
  /* 폭은 탭 수로 준다 — 내용 폭으로 두면 넉넉해도 탭이 줄어든다(메인 PC `.wtabs` 와 같은 식) */
  .tabs { flex:0 1 calc(var(--tab-n, 1) * 170px - 2px); overflow-x:auto; scrollbar-width:none; height:28px; gap:2px; }
  .tab { gap:0; flex:0 1 168px; min-width:30px; height:24px; box-sizing:border-box; overflow:hidden; font-size:12px;
    color:var(--fg-3); border-radius:var(--radius-sm); border:1px solid transparent; }
  .tab.current { color:var(--fg-1); background:var(--glass-pick, var(--surface-field)); border-color:var(--glass-border, var(--line)); }
  /* 호버 배경은 제목과 × 를 묶은 탭 전체에 — 안쪽 단추는 따로 칠하지 않는다. */
  .tab:hover { color:var(--fg-1); background:var(--bg-hover); }
  .tab .label:hover:enabled { background:transparent; color:inherit; }
  .label { flex:1 1 0; height:100%; min-height:0; justify-content:flex-start; gap:6px; padding:0 4px 0 7px; border:0; border-radius:0; }
  /* 메인 PC 에서 보이는 탭은 강조색 아이콘 */
  .ico { flex:none; display:inline-flex; width:14px; height:14px; align-items:center; justify-content:center; }
  .ico.visible { color:var(--accent); }
  .bm-bar { flex:none; display:flex; align-items:center; gap:2px; height:28px; padding:0 6px; overflow-x:auto; scrollbar-width:none;
    border-bottom:1px solid var(--border); background:var(--tile-inner, var(--bg-panel)); }
  .bm-bar::-webkit-scrollbar { display:none; }
  .bm-item { flex:0 0 auto; max-width:140px; height:22px; gap:5px; padding:0 7px; font-size:11px; color:var(--fg-2); border-radius:var(--radius-sm); }
  .bm-item:hover:enabled { color:var(--fg-1); background:var(--bg-hover); }
  .bm-item :global(.ui-icon) { flex:none; color:var(--fg-3); }
  .bm-ico { flex:none; width:14px; height:14px; object-fit:contain; border-radius:2px; }
  .bm-name { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .sr-only { position:absolute; width:1px; height:1px; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; }
  .close-tab { width:16px; height:16px; min-height:16px; padding:0; margin-right:4px; border:0; border-radius:999px; color:var(--fg-3); }
  .tab .close-tab:hover:enabled { color:var(--fg-1); background:var(--bg-hover); }
  @media (pointer:coarse) {
    .tabs { height:34px; }
    .tab { height:30px; }
    .close-tab { width:24px; height:24px; min-height:24px; }
  }
  .truncate { white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
  .navigation { box-sizing:border-box; height:40px; flex:none; padding-block:5px; border-bottom:1px solid var(--border); }
  /* 화면 크기가 자동 해상도와 입력 좌표에 쓰인다. 접고 펼쳐도 영상 영역을 밀지 않는다. */
  .open-keys,.keys {
    position:absolute; bottom:8px; left:50%; transform:translateX(-50%);
    box-sizing:border-box; border:1px solid var(--border); border-radius:12px;
    background:var(--surface-raised-solid); box-shadow:0 2px 12px #0004;
  }
  .open-keys { width:42px; min-height:26px; padding:3px; opacity:.72; }
  .open-keys:is(:hover,:focus-visible):enabled { opacity:1; background:var(--surface-raised-solid); color:var(--accent); }
  .keys { width:min(660px,100% - 16px); padding:6px; }
  .keys.collapsed { width:1px; height:1px; padding:0; overflow:hidden; opacity:0; pointer-events:none; border:0; }
  .keys.collapsed button { display:none; }
  .keys.collapsed input { flex:none; width:1px; min-height:1px; height:1px; padding:0; border:0; }
  .key-short { display:none; }
  input { min-width:0; flex:1; padding:4px 6px; outline:none; }
  .address,.keys input { background:var(--surface); border:1px solid var(--border); border-radius:8px; min-height:28px; }
  .address { flex:1; padding-inline:9px 2px; margin-inline:2px; gap:1px; }
  .address:focus-within,.keys input:focus { border-color:var(--accent); }
  .address:has([aria-invalid=true]) { border-color:#df7459; }
  .address button { min-height:24px; }
  .keys button { border-color:var(--border); }
  .keys input { padding-inline:10px; }
  .backdrop { position:absolute; inset:0; width:100%; height:100%; }
  .backdrop:hover:enabled { background:transparent; }
  .details { position:absolute; top:6px; right:6px; box-sizing:border-box; width:min(346px,100% - 12px); max-height:calc(100% - 12px);
    overflow:auto; display:flex; flex-direction:column; gap:10px; background:var(--surface-raised-solid); border:1px solid var(--border);
    padding:12px; border-radius:10px; box-shadow:0 6px 24px #0003; line-height:1.45; }
  .details > * { flex-shrink:0; }
  .details button,select { border-color:var(--border); }
  .heading { padding-bottom:8px; border-bottom:1px solid var(--border); font-size:13px; }
  .heading button { border-color:transparent; }
  .row { justify-content:space-between; flex-wrap:wrap; }
  .playback:empty,.diagnostics:has(strong:empty):not(:has(small)) { display:none; }
  select { padding:4px 7px; min-width:0; max-width:160px; background:var(--surface-raised-solid); }
  .details small { opacity:.82; font-size:11px; }
  .diagnostics { font-variant-numeric:tabular-nums; background:var(--surface); padding:10px; border-radius:6px; display:grid; gap:6px; }
  /* 메인 PC 빈 탭의 북마크 목록(`WebView.svelte` `.marks`)과 같은 모양 */
  .marks { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; padding:20px 16px 16px; overflow-y:auto;
    background:var(--tile-inner, var(--bg-panel)); }
  .marks-in { display:flex; flex-direction:column; gap:2px; width:100%; max-width:380px; }
  .marks-head { margin:0; padding:0 12px 6px; font-size:10.5px; font-weight:600; letter-spacing:.06em; color:var(--fg-muted); }
  .mark { justify-content:flex-start; gap:10px; width:100%; height:36px; min-height:36px; padding:0 12px 0 4px; font-size:var(--t-sm);
    color:var(--fg-1); text-align:left; border:0; border-radius:var(--radius-row); }
  .mark:hover:enabled { color:var(--fg-1); background:color-mix(in srgb, var(--fg-1) var(--state-hover), transparent); }
  .mark-lead { flex:0 0 28px; display:grid; place-items:center; height:28px; color:var(--m3-on-primary-container);
    background:var(--m3-primary-container); border-radius:50%; }
  .mark-lead.pic { background:color-mix(in srgb, var(--fg-1) 8%, transparent); }
  .mark-lead img { width:16px; height:16px; object-fit:contain; border-radius:3px; }
  .mark-name { flex:0 1 auto; min-width:0; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
  .mark-host { flex:1 1 0; min-width:0; overflow:hidden; font-size:var(--t-xs); color:var(--fg-3); text-align:right; white-space:nowrap; text-overflow:ellipsis; }
  .here-menu { position:absolute; top:6px; right:6px; width:min(260px,100% - 12px); display:flex; flex-direction:column; gap:2px; padding:5px;
    background:var(--surface-raised-solid); border-radius:10px; box-shadow:0 6px 24px #0003; }
  .here-menu button { flex-direction:column; align-items:flex-start; gap:1px; padding:7px 10px; border-color:transparent; text-align:left; white-space:normal; }
  .here-menu small { opacity:.72; font-size:11px; }
  .here-menu .off { padding:4px 10px 6px; }
  .idle-tab { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; gap:10px; padding:16px; color:#dedfe2; }
  .idle-tab p { position:static; display:block; padding:0; }
  ol { max-height:140px; overflow:auto; margin:0; padding:4px; list-style:none; }
  .viewer > small { padding:4px 8px; }
  p { position:absolute; inset:0; display:grid; place-items:center; text-align:center; padding:16px; font-size:13px; color:#dedfe2; }
  .cast-status {
    position:absolute; top:12px; left:50%; transform:translateX(-50%); pointer-events:none;
    display:flex; align-items:center; gap:8px; box-sizing:border-box; max-width:calc(100% - 16px); width:max-content;
    padding:6px 12px; border:1px solid #ffffff29; border-radius:22px; box-shadow:0 3px 14px #0003;
    background:#181a23e8; color:#fff; font-size:12px; line-height:18px; white-space:nowrap;
  }
  .cast-status.occupied { background:#191926f5; padding-block:4px; min-height:36px; }
  .cast-status:has(.control-toggle) { padding-right:4px; }
  .status-label { display:flex; align-items:center; gap:6px; min-width:0; }
  .status-label:empty { display:none; }
  .control-toggle { pointer-events:auto; border-radius:16px; padding:5px 10px; gap:5px; color:#272043; background:#ded8ff; font-weight:600; }
  .control-toggle:hover:enabled { background:#f4f1ff; color:#201743; }
  .control-toggle:focus-visible { outline:2px solid white; outline-offset:1px; }
  .control-toggle:disabled { opacity:.85; }
  .end-control { gap:6px; }
  .resume-ai { position:absolute; top:12px; left:50%; transform:translateX(-50%); gap:6px;
    border:1px solid #ffffff29; border-radius:18px; padding:7px 13px; box-shadow:0 3px 14px #0003;
    color:#fff; background:#191926f5; }
  .resume-ai:hover:enabled { color:#272043; background:#ded8ff; }
  .stats-float { position:absolute; top:8px; right:8px; pointer-events:none; max-width:calc(100% - 16px); overflow:hidden; text-overflow:ellipsis;
    padding:3px 8px; border-radius:6px; background:#181a23c8; color:#fff; font-size:11px; line-height:16px;
    font-variant-numeric:tabular-nums; white-space:nowrap; }
  .highlight { position:absolute; pointer-events:none; outline:2px solid #936df5; box-shadow:0 0 0 4px #936df540; border-radius:3px; }
  @container (max-width:610px) {
    .tools { padding-inline:4px; gap:2px; }
    .tools button { padding-inline:5px; }
  }
  @container (max-width:500px) {
    .key-short { display:inline; }
    .key-name { display:none; }
    .keys input { padding-inline:5px; }
  }
  @container (max-width:440px) {
    .cast-status { top:8px; gap:5px; padding-left:9px; }
    .control-toggle { padding-inline:8px; }
    .tools button { padding-inline:4px; }
  }
  @container (max-width:325px) {
    .tools.navigation,.tools.keys { gap:1px; padding-inline:2px; }
    .navigation button,.keys button { padding-inline:3px; }
    .address { padding-inline:3px; margin:0; }
    .address input { padding-inline:2px; }
  }
</style>
