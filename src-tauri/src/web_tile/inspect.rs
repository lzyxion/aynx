//! WebView2 읽기와 조작. 이동마다 문서와 주소를 다시 확인한다. 표에서는 손잡이만 복제하고 COM 호출은 UI 에서, 대기와 결과 변환은 일꾼에서 한다.
use super::{is_suspended, read, wake};
use crate::mcp::browser::{self, Page};
use crate::server::{client, ipc::Grade, serve::now_ms};
use crate::web_tile::{cursor, on_ui, page_text, snap};
use serde_json::{json, Value};
use std::cell::{Cell, RefCell};
use std::rc::Rc;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::AppHandle;
use webview2_com::Microsoft::Web::WebView2::Win32::*;
use webview2_com::{take_pwstr, CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler, TrySuspendCompletedHandler};
use windows::core::{Interface, HSTRING, PWSTR};

#[path = "act.rs"]
mod act;
#[path = "cast.rs"]
pub(crate) mod cast;
#[path = "turn.rs"]
pub(crate) mod turn;
use std::collections::{HashMap,HashSet};
use futures_util::StreamExt;
use crate::web_tile::popup;
type Errors = Arc<Mutex<Vec<Value>>>;

pub(in crate::web_tile) struct Document {
    pub(super) tile: RefCell<Option<String>>,
    pub(super) hidden_at: Cell<Option<Instant>>,
    cast: RefCell<Option<cast::Cast>>,
    controller: Cell<Option<cast::Controller>>,
    ai: RefCell<Option<turn::Ai>>,
    paused_ai: RefCell<Option<turn::Ai>>,
    // 로컬 인계는 원격 구독 종료와 무관하다.
    local_pause: RefCell<Option<turn::Ai>>,
    control: Cell<&'static str>,
    take_requested: Cell<bool>,
    sink: Option<crate::web_tile::Sink>,
    watching: Cell<bool>,
    handoff: Cell<Option<(u64,Instant)>>,
    remote_wait: Cell<Option<(u64,Instant)>>,
    remote_size: Cell<Option<(u32,u32)>>,
    ai_view: Cell<bool>,
    pub(in crate::web_tile) saved_zoom: Cell<Option<f64>>,
    tile_scale: Cell<f64>,
    view_pending: Cell<bool>,
    pressed: Cell<Option<(u64,u32,f64,f64)>>,
    pub(in crate::web_tile) history: Cell<(bool, bool)>,
    pub(in crate::web_tile) remote_link: RefCell<Option<tokio::sync::oneshot::Sender<String>>>,
    id: String,
    revision: Cell<u64>,
    document: Cell<u64>,
    refs: RefCell<HashSet<i32>>,
    image_scale: Cell<(f64,f64)>,
    pub(in crate::web_tile) events: RefCell<Option<Value>>,
    pending: Cell<Option<(u64, u64)>>,
    committed: Cell<Option<u64>>,
    first: Cell<Option<u64>>,
    nav: Cell<u64>,
    pub(super) shown: Cell<bool>,
    pub(super) reading: Cell<bool>,
    /// 이 시각(ms)까지 페이지가 스스로 가져간 포커스는 앱으로 돌린다. 닫힌 대화 상자와 오류 화면은 도구가 끝난 뒤에도 가져간다.
    keep_app: Cell<u64>,
    pub(in crate::web_tile) returning: Cell<bool>,
    pub(super) suspending: Cell<bool>,
    pub(super) restore_sleep: Cell<bool>,
    requests: RefCell<HashMap<String,Instant>>,
    listeners: RefCell<Vec<(ICoreWebView2DevToolsProtocolEventReceiver, i64)>>,
}

impl Default for Document {
    fn default() -> Self {
        Self {
            tile: RefCell::default(),
            hidden_at: Cell::default(),
            cast: RefCell::default(),
            controller: Cell::default(),
            ai: RefCell::default(),
            paused_ai: RefCell::default(),
            local_pause: RefCell::default(),
            control: Cell::new("idle"),
            take_requested: Cell::new(false),
            sink: None,
            watching: Cell::new(false),
            handoff: Cell::default(),
            remote_wait: Cell::default(),
            remote_size: Cell::default(),
            ai_view: Cell::new(false),
            saved_zoom: Cell::new(None),
            tile_scale: Cell::new(1.0),
            view_pending: Cell::new(false),
            pressed: Cell::default(),
            history: Cell::default(),
            remote_link: RefCell::default(),
            id: crate::token::generate_token().unwrap_or_default(),
            revision: Cell::new(0),
            document: Cell::new(0),
            refs: RefCell::default(),
            image_scale: Cell::new((1.0,1.0)),
            events: RefCell::default(),
            pending: Cell::new(None),
            committed: Cell::new(None),
            first: Cell::new(None),
            nav: Cell::new(0),
            shown: Cell::new(true),
            reading: Cell::new(false),
            keep_app: Cell::new(0),
            returning: Cell::new(false),
            suspending: Cell::new(false),
            restore_sleep: Cell::new(false),
            requests: RefCell::default(),
            listeners: RefCell::default(),
        }
    }
}

impl Document {
    pub(super) fn new(sink: crate::web_tile::Sink) -> Self {
        Self { sink: Some(sink), ..Self::default() }
    }

    pub(in crate::web_tile) fn keeps_app(&self) -> bool {
        now_ms() < self.keep_app.get()
    }

    /// 사람이 이 페이지로 포커스를 옮겼다.
    pub(in crate::web_tile) fn human_focus(&self) {
        self.keep_app.set(0);
        self.returning.set(false);
    }

    pub(in crate::web_tile) fn changed(&self) {
        self.remote_link.take();
        // 같은 WebView의 이동은 화면만 교체한다. 이전 좌표로 새 문서를 조작할 수 없다.
        self.invalidate_frame();
        self.revision.set(self.revision.get().wrapping_add(1));
    }

    pub(in crate::web_tile) fn start(&self, id: u64, history: bool) {
        self.changed();
        if self.pending.get().is_none_or(|(n, _)| n != id) {
            let now = now_ms();
            let first = self.first.get().unwrap_or(now);
            self.first.set(Some(first));
            // 뒤로 가기는 캐시에서 옛 문서를 되살릴 수 있다. 새로고침 전까지 가장 이른 시작으로 판정한다.
            self.pending.set(Some((id, if history { first } else { now })));
        }
    }

    // 다운로드 · 204 · 중지는 옛 문서를 남긴다. 실제 새 문서가 생긴 때만 시작 시각을 갈아 끼운다.
    pub(in crate::web_tile) fn commit(&self, id: u64) {
        self.changed();
        self.committed.set(Some(id));
        self.document.set(self.document.get().wrapping_add(1));
        self.refs.borrow_mut().clear();
        self.image_scale.set((1.0,1.0));
        self.nav.set(self.pending.get().filter(|(n, _)| *n == id).map_or(0, |(_, ms)| ms));
    }

    pub(in crate::web_tile) fn finish(&self, id: u64) {
        if self.pending.get().is_some_and(|(n, _)| n == id) {
            self.pending.set(None);
        }
    }

    pub(in crate::web_tile) fn invalidate(&self) {
        self.controller.set(None);
        self.paused_ai.take();
        self.local_pause.take();
        self.ai.take();
        self.handoff.set(None);
        self.nav.set(0);
        self.changed();
    }
}

struct Target {
    doc: Rc<Document>,
    core: ICoreWebView2,
    ctl: ICoreWebView2Controller,
    inspected: bool,
    seat: popup::Seat,
}

fn targets(id: &str) -> Vec<Target> {
    read(|t| t.all().filter(|(_, p)| !p.document.id.is_empty() && (id.is_empty() || p.document.id == id))
        .map(|(id, p)| Target { seat:popup::Seat::Page {top:p.top,host:p.host,id:id.to_owned()}, doc:p.document.clone(), core:p.core.clone(), ctl:p.ctl.clone(), inspected:p.inspected.get() })
        .collect()).unwrap_or_default()
}

impl Target {
    fn snapshot(&self) -> Option<Page> {
        self.snapshot_at(false)
    }

    // 완료가 오지 않아도 새 문서의 커밋을 확인했다면 그 문서에서만 읽는다.
    fn snapshot_at(&self, allow_loading: bool) -> Option<Page> {
        let doc = &self.doc;
        let revision = doc.revision.get();
        if doc.nav.get() == 0 || doc.pending.get().is_some_and(|(id,_)| !allow_loading || doc.committed.get() != Some(id)) {
            return None;
        }
        let mut source = PWSTR::null();
        let mut title = PWSTR::null();
        unsafe {
            self.core.Source(&mut source).ok()?;
            let raw = take_pwstr(source);
            if raw.len() > 16384 { return None; }
            let url = if raw == "about:blank" { raw } else { browser::public_url(&raw)? };
            self.core.DocumentTitle(&mut title).ok()?;
            let title = page_text::redact(&take_pwstr(title)).chars().take(512).collect();
            (revision == doc.revision.get()).then(|| Page {
                page:doc.id.clone(), url, title, visible:doc.shown.get(), nav:doc.nav.get(), revision, document:doc.document.get(),
            })
        }
    }

    /// 모니터 배율과 페이지 확대.
    fn scales(&self) -> Option<(f64,f64)> {
        let (mut scale, mut zoom) = (0.0, 0.0);
        unsafe {
            self.ctl.cast::<ICoreWebView2Controller3>().ok()?.RasterizationScale(&mut scale).ok()?;
            self.ctl.ZoomFactor(&mut zoom).ok()?;
        }
        (scale > 0.0 && zoom > 0.0).then_some((scale,zoom))
    }

    /// 고정 뷰포트의 캡처 · 스냅숏은 화면에 표시한 배율과 무관하게 CSS px 단위다.
    fn dpr(&self) -> Option<f64> {
        if self.doc.emulated().is_some() { return Some(1.0); }
        self.scales().map(|(scale,zoom)| scale*zoom)
    }

    fn begin(&self) -> Option<Page> {
        let before = self.snapshot()?;
        let d = &self.doc;
        if d.suspending.get() || d.reading.replace(true) {
            return None;
        }
        d.keep_app.set(if popup::sense(&self.seat).focused { 0 } else { u64::MAX });
        d.restore_sleep.set(is_suspended(&self.core));
        wake(&self.core);
        // 숨은 호스트는 그대로 둔다. 컨트롤러까지 숨으면 캡처 뒤 명령도 영영 응답하지 않는다.
        if !d.shown.get() && unsafe { self.ctl.SetIsVisible(true) }.is_err() {
            self.restore();
            return None;
        }
        Some(before)
    }

    fn restore(&self) {
        let d = &self.doc;
        d.remote_link.take();
        self.unlisten();
        d.events.take();
        if d.keep_app.get() != 0 { d.keep_app.set(now_ms() + 1500); }
        if !d.reading.replace(false) || d.shown.get() || d.casting_hidden() { return; }
        unsafe {
            let _ = self.ctl.SetIsVisible(false);
            if d.restore_sleep.replace(false) && !self.inspected && !d.shown.get() {
                if let Ok(core) = self.core.cast::<ICoreWebView2_3>() {
                    let doc = d.clone();
                    let done = TrySuspendCompletedHandler::create(Box::new(move |_, _| {
                        doc.suspending.set(false);
                        Ok(())
                    }));
                    d.suspending.set(true);
                    if core.TrySuspend(&done).is_err() { d.suspending.set(false); }
                }
            }
        }
    }

    fn unlisten(&self) {
        self.doc.requests.borrow_mut().clear();
        for (receiver, token) in self.doc.listeners.take() {
            unsafe { let _ = receiver.remove_DevToolsProtocolEventReceived(token); }
        }
    }

    fn listen(&self, errors: Errors) -> windows::core::Result<()> {
        let nav = self.doc.nav.get();
        for name in ["Runtime.consoleAPICalled", "Runtime.exceptionThrown", "Log.entryAdded"] {
            let errors = errors.clone();
            let mut token = 0;
            unsafe {
                let receiver = self.core.GetDevToolsProtocolEventReceiver(&HSTRING::from(name))?;
                let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                    let Some(a) = args else { return Ok(()) };
                    let mut text = PWSTR::null();
                    a.ParameterObjectAsJson(&mut text)?;
                    let raw = take_pwstr(text);
                    if raw.len() <= 65536 {
                        if let Some(err) = serde_json::from_str(&raw).ok().and_then(|v| page_text::error(name, &v, nav)) {
                            if let Ok(mut items) = errors.lock() {
                                if items.len() < 32 { items.push(err); }
                            }
                        }
                    }
                    Ok(())
                }));
                receiver.add_DevToolsProtocolEventReceived(&handler, &mut token)?;
                self.doc.listeners.borrow_mut().push((receiver, token));
            }
        }
        Ok(())
    }
}

struct Reader<'a> {
    remote: Option<&'a crate::remote::browser_view::Access>,
    app: &'a AppHandle,
    page: Page,
    expires: u64,
    ticket: &'a Value,
    /// 커서의 이름표.
    who: &'static str,
}

impl Reader<'_> {
    async fn with<T: Send + 'static>(&self, f: impl FnOnce(Target) -> Option<T> + Send + 'static) -> Option<T> {
        let p = self.page.clone();
        let expires = self.expires;
        let call = on_ui(self.app, move || {
            if now_ms() >= expires { return None; }
            let target = targets(&p.page).pop()?;
            if !target.doc.reading.get() || target.doc.revision.get() != p.revision { return None; }
            f(target)
        });
        tokio::time::timeout(Duration::from_secs(1), call).await.ok()?.ok()?
    }

    async fn cdp(&self, method: &'static str, params: Value) -> Option<Value> {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let disable = matches!(method, "Performance.disable" | "Network.disable" | "Runtime.disable" | "Log.disable" | "Page.disable" | "Runtime.releaseObject")
            || (method == "Page.setInterceptFileChooserDialog" && params["enabled"] == false);
        let expires = self.expires;
        let page = self.page.clone();
        let remote = self.remote.cloned();
        let call = async {
            on_ui(self.app, move || unsafe {
                if tx.is_closed() || (!disable && now_ms() >= expires) { return None; }
                let t = targets(&page.page).pop()?;
                let allowed = match &remote {
                    None => t.doc.reading.get(),
                    Some(access) => disable || (access.valid() && t.doc.shareable()
                        && (!access.input || t.doc.controlled_by(access))
                        && t.snapshot().is_some_and(|p| page.same(&p))),
                };
                if !allowed || (!disable && t.doc.revision.get() != page.revision) {
                    return None;
                }
                let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |r, s| {
                    if r.is_ok() { let _ = tx.send(s); }
                    Ok(())
                }));
                let mut params = params;
                if method == "Input.dispatchMouseEvent" {
                    cast::scale_mouse(&mut params, t.doc.display_scale());
                }
                t.core.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params.to_string()), &done).ok()
            }).await.ok()??;
            rx.await.ok()
        };
        let tree = matches!(method,"Accessibility.getFullAXTree" | "DOMSnapshot.captureSnapshot");
        let limit = if tree || method == "Page.captureScreenshot" { Duration::from_secs(3) } else { Duration::from_millis(1100) };
        let raw = tokio::time::timeout(limit, call).await.ok()??;
        if raw.len() > (if tree { 64 } else { 16 }) * 1024 * 1024 { return None; }
        let v: Value = serde_json::from_str(&raw).ok()?;
        (v.is_object() && v.get("error").is_none()).then_some(v)
    }

    async fn frame(&self, frame: String) -> Option<(i32, Value)> {
        let owner = self.cdp("DOM.getFrameOwner",json!({"frameId":frame})).await?;
        let id = i32::try_from(owner["backendNodeId"].as_i64()?).ok()?;
        if let Some(quads) = self.cdp("DOM.getContentQuads",json!({"backendNodeId":id})).await {
            if act::points(&quads).is_empty() { return Some((id,Value::Null)); }
        }
        let tree = self.cdp("Accessibility.getFullAXTree",json!({"frameId":frame})).await?;
        Some((id,tree))
    }

    async fn lines(&self, frames: Vec<String>, root: Option<i32>, expand: bool) -> Option<Vec<page_text::Line>> {
        if let Some(id) = root { self.with(move |t| t.doc.refs.borrow().contains(&id).then_some(())).await?; }
        let (tree,children) = tokio::join!(
            self.cdp("Accessibility.getFullAXTree",json!({})),
            futures_util::future::join_all(frames.into_iter().map(|id| self.frame(id)))
        );
        let mut tree = tree?;
        let mut subtrees: HashMap<_,_> = children.into_iter().flatten().collect();
        // AX 는 비밀번호 여부를 항상 주지 않는다. 공통 시한 안에 종류를 확인한 값만 보인다.
        let mut inputs = HashSet::new();
        for t in std::iter::once(&mut tree).chain(subtrees.values_mut()).filter(|v| !v.is_null()) {
            for n in t["nodes"].as_array_mut().into_iter().flatten() {
                if matches!(page_text::role(n),"textbox" | "searchbox" | "combobox")
                    && !n["value"]["value"].is_null() && !page_text::protected(n) {
                    n["masked"] = json!(true);
                    if let Some(id) = page_text::backend(n) { inputs.insert(id); }
                }
            }
        }
        let mut ordinary = HashSet::new();
        let checks = futures_util::stream::iter(inputs).map(|id| async move {
            let result = self.cdp("DOM.describeNode",json!({"backendNodeId":id,"depth":0})).await?;
            page_text::ordinary_input(&result["node"]).then_some(id)
        }).buffer_unordered(64);
        let _ = tokio::time::timeout(Duration::from_millis(900),async {
            tokio::pin!(checks);
            while let Some(id) = checks.next().await { ordinary.extend(id); }
        }).await;
        for t in std::iter::once(&mut tree).chain(subtrees.values_mut()).filter(|v| !v.is_null()) {
            for n in t["nodes"].as_array_mut().into_iter().flatten() {
                if n["masked"] == true && page_text::backend(n).is_some_and(|id| ordinary.contains(&id)) {
                    n["masked"] = json!(false);
                }
            }
        }
        page_text::lines(&tree,&subtrees,root,expand)
    }

    async fn structure(&self, body: &Value, frames: Vec<String>, before: Option<&[page_text::Line]>,
                       height: f64, out: &mut Value) -> Option<()> {
        let root = body["ref"].as_i64().map(|v| v as i32);
        let query = body["find"].as_str();
        let mut lines = self.lines(frames,root,query.is_some()).await?;
        let mut refs = HashSet::new();
        if let Some(query) = query {
            out["structure"] = json!(page_text::find(&lines,query,&mut refs));
        } else {
            let delta = before.filter(|_| out["documentChanged"] != true)
                .and_then(|old| page_text::changes(old,&lines,&mut refs));
            let full = delta.is_none() || body["include"].as_array()?.iter().any(|p| p == "structure");
            if let Some(delta) = delta { out["changes"] = Value::String(delta); }
            if full {
                if page_text::too_long(&lines) {
                    let dpr = self.with(|t| t.dpr()).await?;
                    if let Some(snapshot) = self.cdp("DOMSnapshot.captureSnapshot",json!({"computedStyles":[]})).await {
                        page_text::layout(&mut lines,&snapshot,dpr);
                    }
                }
                out["structure"] = Value::String(page_text::structure(&lines,height,&mut refs));
            }
        }
        self.with(move |t| { t.doc.refs.borrow_mut().extend(refs); Some(()) }).await
    }

    async fn screenshot(&self) -> Option<(String,(f64,f64))> {
        let dpr = self.with(|t| t.dpr()).await?;
        // 경고: clip 으로 축소하면 사용자가 보는 페이지가 깜빡인다. 받은 JPEG 만 줄인다.
        let mut shot = self.cdp("Page.captureScreenshot", json!({"format":"jpeg","quality":80})).await?;
        let Value::String(data) = shot["data"].take() else { return None };
        if !data.starts_with("/9j/") { return None; }
        let resize = tauri::async_runtime::spawn_blocking(move || snap::resize_capture(data, dpr));
        let (jpeg, scale) = tokio::time::timeout(Duration::from_secs(2), resize).await.ok()?.ok()??;
        if jpeg.len() > 3_000_000 { return None; }
        self.with(move |t| { t.doc.image_scale.set(scale); Some(()) }).await?;
        Some((jpeg,scale))
    }

    async fn errors(&self, out: &mut Value) {
        let events = Errors::default();
        let sink = events.clone();
        let subscribed = self.with(move |t| t.listen(sink).ok()).await.is_some();
        let runtime = subscribed && self.cdp("Runtime.enable", json!({})).await.is_some();
        let log = subscribed && self.cdp("Log.enable", json!({})).await.is_some();
        if runtime || log {
            tokio::time::sleep(Duration::from_millis(300)).await;
        }
        let _ = self.with(|t| {
            t.unlisten();
            Some(())
        }).await;
        if subscribed {
            let _ = self.cdp("Runtime.disable", json!({})).await;
            let _ = self.cdp("Log.disable", json!({})).await;
        }
        if !runtime || !log {
            out["failures"]["errors"] = json!("Some error events were unavailable.");
        }
        if let Ok(mut items) = events.lock() {
            out["errors"] = Value::Array(std::mem::take(&mut *items));
        };
    }

    // 경고: 덮어쓴 크기는 다음 프레임에야 렌더러에 닿는다. 기다리지 않으면 첫 읽기가 옛 타일 크기의 배치를 돌려준다.
    async fn settle_view(&self) -> bool {
        let (w, h) = cast::AI_VIEW;
        for _ in 0..20 {
            if let Some(m) = self.cdp("Page.getLayoutMetrics",json!({})).await {
                let view = &m["cssLayoutViewport"];
                // 스크롤바만큼은 모자랄 수 있다.
                let near = |key: &str, want: u32| view[key].as_f64().is_some_and(|v| (f64::from(want) - v).abs() <= 24.0);
                if near("clientWidth", w) && near("clientHeight", h) {
                    // 페이지의 resize 처리기는 다음 프레임에 돈다. 그 결과까지 읽게 몇 프레임 더 둔다.
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    return true;
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        false
    }

    async fn capture(&self, body: &Value, frames: Vec<String>, before: Option<&[page_text::Line]>, out: &mut Value) {
        let wants = |part: &str| body["include"].as_array().is_some_and(|v| v.iter().any(|p| p == part));
        let mut height = 800.0;
        if let Some(m) = self.cdp("Page.getLayoutMetrics",json!({})).await {
            let view = &m["cssLayoutViewport"];
            if let Some(h) = view["clientHeight"].as_f64().filter(|h| *h > 0.0) {
                height = h;
                let y = view["pageY"].as_f64().unwrap_or_default();
                let total = m["cssContentSize"]["height"].as_f64().unwrap_or_default();
                let screens = |px: f64| (px.max(0.0)*10.0/h).round()/10.0;
                let above = screens(y);
                let below = screens(total-y-h);
                if above > 0.0 || below > 0.0 { out["scroll"] = json!({"above":above,"below":below}); }
            }
        }
        if (wants("structure") || wants("changes")) && self.structure(body,frames,before,height,out).await.is_none() {
            out["failures"]["structure"] = if body["ref"].is_number() {
                json!("Subtree unavailable. Check the ref in the current document.")
            } else { json!("Accessibility tree unavailable or too large.") };
        }
        if wants("errors") {
            self.errors(out).await;
        }
        if wants("screenshot") {
            match self.screenshot().await {
                Some((data, scale)) => {
                    out["screenshot"] = Value::String(data);
                    out["imageScale"] = json!(scale);
                }
                None => out["failures"]["screenshot"] = json!("Capture timed out or exceeded the image limit."),
            }
        }
    }
}

async fn reply(app: &AppHandle, body: &Value) -> Option<Value> {
    if body["list"] == true {
        let pages = on_ui(app, || targets("").iter().filter_map(Target::snapshot).take(256).collect::<Vec<_>>()).await.ok()?;
        let visible = tauri::async_runtime::spawn_blocking(move || pages.into_iter()
            .filter(|p| browser::check(&p.url,p.nav, |_| false).is_ok()).collect::<Vec<_>>()).await.ok()?;
        return serde_json::to_value(visible).ok();
    }
    let expires = body["expires"].as_u64()?;
    let ticket = &body["ticket"];
    let mut id = body["page"].as_str()?.to_owned();
    if let Some(url) = body["navigate"]["url"].as_str() {
        if let Err(e) = act::permit(ticket, vec![url.to_owned()], now_ms()).await { return Some(json!({"denied":e})); }
        if !body["origin"].is_null() { id = act::open(app, body, expires).await?; }
    }
    let write = body["actions"].is_array() || body["navigate"].is_object();
    let driver = body["driver"].as_str().unwrap_or("legacy").to_owned();
    let who = match body["who"].as_str() {
        Some("claude") => "Claude",
        Some("codex") => "Codex",
        Some("agy") => "Antigravity",
        _ => "AI",
    };
    let wait_read = !write && body["waitForControl"] == true;
    let mut held = None;
    let mut last_check = Instant::now();
    let (page, refresh, fixed) = loop {
        let key = id.clone();
        let driver = driver.clone();
        // 제어권 확인과 begin을 같은 UI 작업에서 한다. 대기 중에는 페이지를 빌리지 않는다.
        let (tx,rx) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            if now_ms() >= expires || tx.is_closed() { return; }
            // 타일의 다른 탭에 인계했으면 원래 탭이 닫힌 뒤에도 같은 호출자의 대기를 찾는다.
            // 사용자 입력으로 별도 페이지 ID를 지정하는 길은 없다.
            let now = Instant::now();
            let target = targets("").into_iter()
                .find(|t| t.doc.follows(&driver, &key, now)
                    && (write || wait_read || t.doc.ai.borrow().is_some()))
                .or_else(|| targets(&key).pop());
            if let Some(mut target) = target {
                let Some(group) = target.group() else { return; };
                let resume = group.refresh_for(&driver, now);
                let refresh = resume.is_some();
                if let Some(resume) = resume.filter(|_| write || wait_read) {
                    let Some(current) = targets(&resume.id).pop() else { return; };
                    target = current;
                }
                let revision = target.doc.revision.get();
                let prior = group.paused_for(&driver);
                if wait_read && prior != Some(true) && !refresh {
                    let _ = tx.send(Err(turn::Step::Interrupted));
                    return;
                }
                if write && prior == Some(false) {
                    // 다른 실행 회차의 쓰기가 원래 AI의 페이지 요청 자리를 점유하지 않게 한다.
                    let _ = tx.send(Err(turn::Step::Interrupted));
                    return;
                }
                let paused = (write || wait_read) && prior == Some(true);
                let ready = !write || group.ai_ready(&driver, now);
                let step = turn::step(held, revision, paused, refresh, ready);
                if matches!(step, turn::Step::Wait { .. } | turn::Step::Interrupted) {
                    // 대기 요청은 중간에 취소될 수 있으므로 최근 대기 확인만 표시한다.
                    if matches!(step, turn::Step::Wait { .. }) {
                        target.doc.remote_wait.set(Some((revision,now)));
                    }
                    let _ = tx.send(Err(step));
                } else if write && !refresh && !target.doc.ai_driving() && target.user_busy() {
                    // 호스트 입력을 막기 전에 확인한다. 막은 뒤에는 포커스가 이미 빠질 수 있다.
                    let _ = tx.send(Err(turn::Step::Busy));
                } else if let Some(page) = target.begin() {
                    if write && !refresh {
                        group.start(&target.doc, driver, who);
                        group.sync_controls();
                    } else if !target.doc.shown.get() && !target.doc.remote_driving() && target.doc.remote_size.get().is_none()
                        && target.doc.local_pause.borrow().is_none() {
                        target.doc.set_ai_view(&target.core, &target.ctl, true);
                    }
                    let fixed = target.doc.view_pending.replace(false);
                    if tx.send(Ok((page,refresh,fixed))).is_err() {
                        if write && !refresh { target.doc.finish_write(false); }
                        target.restore();
                        target.sync_control();
                    }
                }
            } else if wait_read || held.is_some() {
                let _ = tx.send(Err(turn::Step::Interrupted));
            }
        }).ok()?;
        let next = tokio::time::timeout(Duration::from_millis(expires.saturating_sub(now_ms())),rx).await.ok()?.ok()?;
        match next {
            Ok(page) => break page,
            Err(turn::Step::Busy) => return Some(json!({"denied":"busy"})),
            Err(turn::Step::Wait { revision, paused }) => {
                // 원래 요청의 시한을 늘리거나 이동 뒤의 문서에 보류해 둔 동작을 보내지 않는다.
                if expires.saturating_sub(now_ms()) < 5000 {
                    return Some(json!({"denied":if paused { "paused" } else { "busy" }}));
                }
                held = Some((revision, paused));
                // 대화 취소나 프로세스 교체 뒤 긴 대기 타이머만 남지 않게 한다.
                if last_check.elapsed() >= Duration::from_secs(1) {
                    act::permit(ticket, Vec::new(), 0).await.ok()?;
                    last_check = Instant::now();
                }
                tokio::time::sleep(Duration::from_millis(150)).await;
            }
            Err(_) => return Some(json!({"denied":"interrupted"})),
        }
    };
    let switched = id != page.page;
    let id = page.page.clone();
    let mut reader = Reader { app, page, expires, ticket, who, remote: None };
    let settled = !fixed || reader.settle_view().await;
    let mut out = json!({});
    // 타일에서 읽은 절대 좌표는 반응형 배치가 바뀌면 다른 요소를 가리킨다.
    let stale_point = fixed && !refresh && body["actions"].as_array()
        .is_some_and(|rows| rows.iter().any(|a| a["x"].is_number() && a["y"].is_number()));
    // 새 페이지에서도 권한과 프레임 검사는 그대로 거친다. 보류된 쓰기는 좌표 ·
    // 입력값 · 이동 목적지를 모두 버리고 현재 구조만 반환한다.
    let result = if !settled {
        Err("busy")
    } else if refresh && (write || wait_read || switched) {
        out["resumed"] = json!(true);
        reader.run(&json!({"include":["structure"]}), &mut out).await
    } else if stale_point {
        out["actions"] = json!([{"ok":false,"error":"Viewport changed. Nothing ran. Use the new screenshot to choose coordinates."}]);
        reader.run(&json!({"include":["structure","screenshot"]}), &mut out).await
    } else {
        reader.run(body, &mut out).await
    };
    let keep = result.is_ok() && (stale_point || out["actions"].as_array().is_none_or(|rows| rows.iter().all(|v| v["ok"] != false)));
    let observed = refresh && keep && (out["structure"].is_string() || out["screenshot"].is_string());
    let before = reader.page.clone();
    let after = on_ui(app, move || {
        let t = targets(&id).pop()?;
        t.restore();
        if !settled { t.doc.view_pending.set(t.doc.ai_view.get()); }
        if write && !refresh { t.doc.finish_write(keep); }
        t.sync_control();
        let page = t.snapshot_at(true)?;
        if observed && before.same(&page) {
            t.group()?.observed(&driver, &page.page);
        }
        Some(page)
    }).await.ok()?;
    if let Err(e) = result { return Some(json!({"denied":e})); }
    let after = after?;
    if !reader.page.same(&after) { return None; }
    out["page"] = json!(after);
    Some(out)
}

pub(crate) fn browser_request(app: &AppHandle, body: &Value) {
    let app = app.clone();
    let ticket = body["ticket"].clone();
    tauri::async_runtime::spawn(async move {
        let take = json!({"ticket":ticket,"take":true});
        let Ok(body) = client::request_now(Grade::Write, "browser_answer", take).await else { return };
        if body["ticket"] != ticket || !ticket.is_string() { return; }
        let mut value = reply(&app, &body).await.unwrap_or_default();
        if value.to_string().len() > 8 * 1024 * 1024 { value = Value::Null; }
        let answer = json!({"ticket":body["ticket"],"reply":value});
        let _ = client::request_now(Grade::Write, "browser_answer", answer).await;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redirects_cancellations_and_history() {
        let doc = Document::default();
        doc.refs.borrow_mut().insert(42);
        doc.start(1, false);
        doc.pending.set(Some((1, 10)));
        doc.first.set(Some(10));
        doc.start(1, false);
        doc.commit(1);
        assert!(doc.refs.borrow().is_empty());
        assert_eq!(doc.document.get(),1);
        doc.finish(1);
        assert_eq!(doc.nav.get(), 10);
        doc.start(2, false);
        doc.finish(2);
        assert_eq!(doc.document.get(),1);
        assert_eq!(doc.nav.get(), 10);
        doc.start(3, true);
        doc.commit(3);
        assert_eq!(doc.document.get(),2);
        doc.finish(3);
        assert_eq!(doc.nav.get(), 10);
    }
}
