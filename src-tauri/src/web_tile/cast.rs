//! 주 창의 페이지를 공유한다. 공유를 켜면 숨긴 탭도 공유하고, 아직 열지 않은 탭은 원격이 고를 때 화면 밖에서 연다
//! (`tab_list.rs`). CDP가 보낸 최신 한 장만 남긴다.
//! 영상은 한 장까지 미리 ACK하고 JPEG 구독은 다음 요청에서 ACK해 느린 기기에 이미지가 쌓이지 않는다.
use super::*;
use crate::remote::browser_view::{background, watch, Access, Delivery, Input, Phase};
use data_encoding::BASE64;
use std::sync::atomic::{AtomicU32, Ordering};
use tauri::Emitter;
#[path = "cast/input.rs"]
mod input;

static NEXT: AtomicU32 = AtomicU32::new(1);
const IDLE: Duration = Duration::from_secs(3);
const CONTROL_IDLE: Duration = Duration::from_secs(300);
const HEADER: usize = 13;

// cssVisualViewport의 크기는 스크롤바를 빼지만 JPEG는 포함한다. WebView2 호스트의
// 실제 크기를 써서 원격 누름과 AI 커서가 서로 같은 점을 가리키게 한다.
fn page_size(t: &Target) -> Option<(f64, f64)> {
    if let Some((w, h)) = t.doc.emulated() {
        return Some((w.into(), h.into()));
    }
    let popup::Seat::Page { host, .. } = t.seat else {
        return None;
    };
    let (scale, zoom) = t.scales()?;
    let mut rect = windows::Win32::Foundation::RECT::default();
    // SAFETY: UI 스레드에서 이 페이지의 살아 있는 호스트 크기만 읽는다.
    unsafe {
        windows::Win32::UI::WindowsAndMessaging::GetClientRect(super::super::hwnd(host), &mut rect)
            .ok()?;
    }
    viewport(rect.right, rect.bottom, scale * zoom)
}

fn viewport(w: i32, h: i32, dpr: f64) -> Option<(f64, f64)> {
    (w > 0 && h > 0 && dpr > 0.0 && dpr.is_finite())
        .then(|| (f64::from(w) / dpr, f64::from(h) / dpr))
}

fn marker(who: &str, x: f64, y: f64) -> [u8; 5] {
    let name = match who {
        "Claude" => 1,
        "Codex" => 2,
        "Antigravity" => 3,
        _ => 4,
    };
    let encode = |p: f64| ((p.clamp(0., 1.) * 65535.).round() as u16).to_le_bytes();
    let [a, b] = encode(x);
    let [c, d] = encode(y);
    [name, a, b, c, d]
}

impl Target {
    pub(super) fn mark_cursor(&self, who: &str, x: f64, y: f64, hit: bool) {
        if self.doc.cast.borrow().is_none() {
            return;
        }
        if let Some((w, h)) = page_size(self) {
            if let Some(c) = self.doc.cast.borrow_mut().as_mut() {
                let mut m = marker(who, x / w, y / h);
                if hit {
                    m[0] |= 0x10;
                }
                c.marker = Some((Instant::now(), m));
                watch::changed();
            }
        }
    }
}

pub(super) struct Cast {
    marker: Option<(Instant, [u8; 5])>,
    started: Instant,
    app: AppHandle,
    /// 공유 표시를 붙일 페이지 탭(프런트 `WebPage.id`). 팝업은 탭이 없어 빈 값이다.
    page: String,
    core: ICoreWebView2,
    receiver: ICoreWebView2DevToolsProtocolEventReceiver,
    token: i64,
    stream: u32,
    generation: u64,
    active: bool,
    last: Instant,
    pending: Vec<i64>,
    prefetch: bool,
    capture: u8,
    last_video: Option<Instant>,
    seq: u32,
    jpeg: Arc<str>,
    moving: bool,
    received: Instant,
    still_count: u8,
    motion: Option<Instant>,
    actions: Vec<Value>,
    highlight: Option<(Instant, Value)>,
}

/// AI 조작 중인 페이지와 숨은 페이지를 읽을 때의 고정 뷰포트(CSS px).
pub(super) const AI_VIEW: (u32, u32) = (1280, 800);

fn fit_scale(w: i32, h: i32, dpi: f64) -> f64 {
    let (width, height) = AI_VIEW;
    (f64::from(w.max(1)) / f64::from(width))
        .min(f64::from(h.max(1)) / f64::from(height)) / dpi
}

// CDP의 캡처와 DOM 좌표는 원본 크기지만 마우스 위치와 휠 이동량은 표시 배율을 거친다.
pub(super) fn scale_mouse(params: &mut Value, scale: f64) {
    if scale == 1.0 { return; }
    for key in ["x", "y", "deltaX", "deltaY"] {
        if let Some(n) = params[key].as_f64() {
            params[key] = json!(n * scale);
        }
    }
}

fn override_size(core: &ICoreWebView2, (width, height): (u32, u32)) {
    fire(
        core,
        "Emulation.setDeviceMetricsOverride",
        json!({"width":width,"height":height,"deviceScaleFactor":1,"mobile":false}),
    );
}

fn fire(core: &ICoreWebView2, method: &str, params: Value) {
    let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
    unsafe {
        let _ = core.CallDevToolsProtocolMethod(
            &HSTRING::from(method),
            &HSTRING::from(params.to_string()),
            &done,
        );
    }
}

impl Drop for Cast {
    fn drop(&mut self) {
        let _ = self.app.emit_to(
            "main",
            "browser-sharing",
            json!({"page":self.page,"stream":self.stream,"active":false}),
        );
        unsafe {
            let _ = self
                .receiver
                .remove_DevToolsProtocolEventReceived(self.token);
        }
        fire(&self.core, "Page.stopScreencast", json!({}));
    }
}

// 조작은 WebView에, 입력 좌표는 스트림에 묶인다. 이동 중에도 최초 화면 번호로 조작을 끝낼 수 있다.
#[derive(Clone, Copy)]
pub(super) struct Controller {
    connection: u64,
    generation: u64,
    initial_stream: u32,
    last_input: Instant,
    last_view: Instant,
}

impl Controller {
    fn permits(&self, connection: u64, generation: u64, now: Instant) -> bool {
        self.connection == connection
            && self.generation == generation
            && now.duration_since(self.last_input) < CONTROL_IDLE
    }

    fn touch(&mut self, input: bool, now: Instant) {
        self.last_view = now;
        if input {
            self.last_input = now;
        }
    }
}

impl turn::Group {
    fn owner(&self) -> Option<u64> {
        self.0.iter().find_map(|d| {
            d.controller
                .get()
                .filter(|_| d.remote_driving())
                .map(|o| o.connection)
        })
    }
}

impl Document {
    pub(super) fn shareable(&self) -> bool {
        self.shown.get() || background()
    }

    pub(in crate::web_tile) fn casting_hidden(&self) -> bool {
        background()
            && self
                .cast
                .borrow()
                .as_ref()
                .is_some_and(|c| c.active && c.last.elapsed() < IDLE)
    }

    /// 원격 사람이 정한 크기가 AI 고정 크기보다 앞선다.
    pub(super) fn emulated(&self) -> Option<(u32, u32)> {
        self.remote_size.get().or(self.ai_view.get().then_some(AI_VIEW))
    }

    pub(super) fn display_scale(&self) -> f64 {
        if self.shown.get() && self.ai_view.get() && self.remote_size.get().is_none() {
            self.tile_scale.get()
        } else {
            1.0
        }
    }

    fn apply_view(&self, core: &ICoreWebView2) {
        if self.remote_size.get().is_some() { return; }
        if self.ai_view.get() {
            let (width, height) = AI_VIEW;
            fire(core, "Emulation.setDeviceMetricsOverride", json!({
                "width":width, "height":height, "deviceScaleFactor":1, "mobile":false,
                "scale":self.display_scale(), "dontSetVisibleSize":self.shown.get()
            }));
        } else {
            fire(core, "Emulation.clearDeviceMetricsOverride", json!({}));
        }
    }

    pub(super) fn set_ai_view(&self, core: &ICoreWebView2, ctl: &ICoreWebView2Controller, fixed: bool) {
        if self.ai_view.replace(fixed) == fixed { return; }
        // WebView2는 확대율 125%에서 1280×800을 1024×640 CSS px로 보고한다.
        // AI 화면을 쓰는 동안 사이트별 확대율은 보관만 하고 100%로 그린다.
        unsafe {
            if fixed {
                let mut zoom = 1.0;
                if ctl.ZoomFactor(&mut zoom).is_ok() {
                    self.saved_zoom.set(Some(zoom));
                    if zoom != 1.0 { let _ = ctl.SetZoomFactor(1.0); }
                }
            } else if let Some(zoom) = self.saved_zoom.take() {
                let _ = ctl.SetZoomFactor(zoom);
            }
        }
        self.view_pending.set(fixed);
        self.image_scale.set((1.0, 1.0));
        self.apply_view(core);
        self.invalidate_frame();
    }

    pub(in crate::web_tile) fn resize_view(&self, core: &ICoreWebView2, w: i32, h: i32, dpi: f64) {
        let scale = fit_scale(w, h, dpi);
        if self.tile_scale.replace(scale) != scale && self.shown.get() && self.ai_view.get() {
            self.apply_view(core);
        }
    }

    pub(in crate::web_tile) fn clear_remote_size(&self, core: &ICoreWebView2) {
        if self.remote_size.take().is_some() {
            self.apply_view(core);
            self.invalidate_frame();
        }
    }

    // 관찰은 조작권을 바꾸지 않는다. 읽기만 한 숨은 페이지는 다시 보일 때 타일로 돌아간다.
    pub(in crate::web_tile) fn sync_visibility(&self, core: &ICoreWebView2, ctl: &ICoreWebView2Controller) {
        if self.shown.get() {
            self.clear_remote_size(core);
            if !self.ai_driving() {
                self.set_ai_view(core, ctl, false);
                return;
            }
        }
        if self.ai_view.get() { self.apply_view(core); }
    }

    fn release_pointer(&self, core: &ICoreWebView2) {
        if let Some((_, _, x, y)) = self.pressed.take() {
            fire(
                core,
                "Input.dispatchMouseEvent",
                json!({"type":"mouseReleased","button":"left","x":x,"y":y,"buttons":0,"clickCount":0}),
            );
        }
    }
    // 제어권을 가진 기기가 화면을 보고 있을 때만 AI 쓰기를 양보시킨다.
    // 다른 기기의 폴링이나 끊어진 연결이 AI를 계속 붙잡아 두면 안 된다.
    pub(super) fn remote_driving(&self) -> bool {
        self.controller.get().is_some_and(|owner| {
            crate::remote::browser_view::enabled(owner.generation)
                && !crate::presence::facts().veiled
                && owner.last_input.elapsed() < CONTROL_IDLE
                && owner.last_view.elapsed() < IDLE
        })
    }

    fn touch_control(&self, a: &Access, input: bool) -> bool {
        let Some(mut owner) = self.controller.get() else {
            return false;
        };
        let now = Instant::now();
        if !owner.permits(a.connection, a.generation, now) {
            return false;
        }
        owner.touch(input, now);
        self.controller.set(Some(owner));
        true
    }

    fn owns_control(&self, access: &Access) -> bool {
        self.controller.get().is_some_and(|owner| {
            owner.permits(access.connection, access.generation, Instant::now())
        })
    }

    pub(super) fn controlled_by(&self, access: &Access) -> bool {
        self.cast.borrow().as_ref().is_some_and(|c| {
            c.active
                && c.stream == access.stream
                && c.generation == access.generation
                && c.seq > 0
                && c.last.elapsed() < IDLE
                && self.owns_control(access)
        })
    }

    pub(in crate::web_tile) fn stop_cast(&self) {
        self.controller.set(None);
        self.paused_ai.take();
        self.invalidate_frame();
    }

    // 이동과 숨김 콜백은 페이지 표를 빌린 상태일 수 있다. COM 정리는 다음 UI 작업에서 한다.
    pub(super) fn invalidate_frame(&self) {
        if let Some(c) = self.cast.borrow_mut().as_mut() {
            self.release_pointer(&c.core);
            c.active = false;
            c.jpeg = Arc::from("");
            watch::changed();
        }
    }
}

impl Cast {
    fn start(t: &Target, generation: u64, app: AppHandle) -> Option<Self> {
        let doc = Rc::downgrade(&t.doc);
        let stream = NEXT.fetch_add(1, Ordering::Relaxed);
        let mut token = 0;
        let receiver = unsafe {
            let receiver = t
                .core
                .GetDevToolsProtocolEventReceiver(&HSTRING::from("Page.screencastFrame"))
                .ok()?;
            let handler =
                DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                    let (Some(doc), Some(args)) = (doc.upgrade(), args) else {
                        return Ok(());
                    };
                    let mut raw = PWSTR::null();
                    args.ParameterObjectAsJson(&mut raw)?;
                    let raw = take_pwstr(raw);
                    let mut state = doc.cast.borrow_mut();
                    let Some(c) = state.as_mut().filter(|c| c.stream == stream && c.active) else {
                        return Ok(());
                    };
                    #[derive(serde::Deserialize)]
                    struct Shot<'a> {
                        #[serde(rename = "sessionId")]
                        id: i64,
                        data: &'a str,
                    }
                    if let Ok(frame) = serde_json::from_str::<Shot>(&raw) {
                        if frame.data.len() <= 3_000_000
                            && frame.data.starts_with("/9j/")
                            && c.pending.len() < 8
                        {
                            c.received = Instant::now();
                            c.still_count = 0;
                            // 같은 JPEG에도 CDP 확인은 보내되 재디코딩 · 재인코딩은 생략한다.
                            let changed = c.jpeg.as_ref() != frame.data;
                            if changed {
                                c.seq = c.seq.wrapping_add(1);
                                c.jpeg = Arc::from(frame.data);
                            }
                            // 영상 송신기가 다음 장을 준비하는 동안 한 번만 앞서 받는다.
                            // 구독이 끊겨도 무한 ACK하지 않고 최신 한 장만 보관한다.
                            if std::mem::take(&mut c.prefetch) {
                                let core = c.core.clone();
                                drop(state);
                                fire(
                                    &core,
                                    "Page.screencastFrameAck",
                                    json!({"sessionId":frame.id}),
                                );
                            } else {
                                c.pending.push(frame.id);
                            }
                            if changed {
                                watch::changed();
                            }
                            return Ok(());
                        }
                    }
                    c.active = false;
                    Ok(())
                }));
            receiver
                .add_DevToolsProtocolEventReceived(&handler, &mut token)
                .ok()?;
            receiver
        };
        let page = match &t.seat {
            popup::Seat::Page { id, .. } => id.clone(),
            popup::Seat::Popup(_) => String::new(),
        };
        let _ = app.emit_to(
            "main",
            "browser-sharing",
            json!({"page":page,"stream":stream,"active":true}),
        );
        Some(Self {
            marker: None,
            started: Instant::now(),
            app,
            page,
            core: t.core.clone(),
            receiver,
            token,
            stream,
            generation,
            active: true,
            last: Instant::now(),
            pending: Vec::new(),
            prefetch: false,
            capture: 0,
            last_video: None,
            seq: 0,
            jpeg: Arc::from(""),
            moving: false,
            received: Instant::now(),
            still_count: 0,
            motion: None,
            actions: Vec::new(),
            highlight: None,
        })
    }
}

fn current(tile: &str) -> Option<Target> {
    let id = read(|table| {
        let list = table.of_window("main").collect::<Vec<_>>();
        let visible_owner = list.iter().any(|(_, p)| {
            p.document.shown.get()
                && !p.sunk.get()
                && p.document.tile.borrow().as_deref() == Some(tile)
        });
        let recent = list
            .iter()
            .filter(|(_, p)| p.document.tile.borrow().as_deref() == Some(tile))
            .filter_map(|(_, p)| p.document.hidden_at.get())
            .max();
        let mut ids = list.into_iter().filter(|(_, p)| {
            let visible = !p.sunk.get() && p.document.shown.get();
            let owned = p.document.tile.borrow();
            owned.is_some()
                && (visible || background())
                && match tile.strip_prefix("page/") {
                    Some(id) => p.document.id == id,
                    None => {
                        (visible
                            || (!visible_owner
                                && recent.is_some()
                                && recent == p.document.hidden_at.get()))
                            && owned.as_deref() == Some(tile)
                    }
                }
        });
        let id = ids.next()?.1.document.id.clone();
        (!id.is_empty() && ids.next().is_none()).then_some(id)
    })
    .ok()??;
    targets(&id).pop()
}

pub(crate) async fn remote_pages(app: &AppHandle, access: &Access) -> Option<Value> {
    let pages = on_ui(app, || {
        let ids = read(|table| {
            table
                .of_window("main")
                .filter_map(|(page, p)| {
                    let d = &p.document;
                    if d.id.is_empty() || !d.shareable() || (p.sunk.get() && !background()) {
                        return None;
                    }
                    // 문서 id(원격 줄 열쇠) · 타일 · 페이지 id(주 창 프런트가 탭 목록에 싣는 값)
                    Some((d.id.clone(), d.tile.borrow().clone()?, page.to_owned()))
                })
                .take(32)
                .collect::<Vec<_>>()
        })
        .ok()?;
        // 타일 열쇠로 보는 원격(따라가기)이 실제로 받는 페이지 — 보이는 페이지가 없으면 가장 최근에 숨긴 페이지다(`current`).
        let tiles: std::collections::HashSet<&String> = ids.iter().map(|(_, tile, _)| tile).collect();
        let follow: std::collections::HashSet<String> =
            tiles.into_iter().filter_map(|tile| current(tile)).map(|t| t.doc.id.clone()).collect();
        Some(
            ids.into_iter()
                .filter_map(|(id, tile, page)| {
                    let followed = follow.contains(&id);
                    let t = targets(&id).pop()?;
                    let p = t.snapshot()?;
                    let c = t.doc.cast.borrow();
                    let c = c
                        .as_ref()
                        .filter(|c| c.active && crate::remote::browser_view::enabled(c.generation));
                    let actions = c.map_or_else(Vec::new, |c| c.actions.clone());
                    let recent = actions
                        .last()
                        .and_then(|row| row["at"].as_u64())
                        .is_some_and(|at| now_ms().saturating_sub(at) < 4000);
                    let highlight = c
                        .and_then(|c| c.highlight.as_ref())
                        .filter(|(at, _)| at.elapsed() < Duration::from_millis(2200))
                        .map(|(_, v)| v.clone());
                    let group = t.group()?;
                    let owner = group.owner();
                    let waiting = owner.is_some() && group.waiting();
                    let paused = group.0.iter().filter(|d| d.remote_driving()).find_map(|d| d.paused_name());
                    Some((
                        tile,
                        page,
                        followed,
                        p,
                        actions,
                        highlight,
                        recent,
                        owner,
                        waiting,
                        group.name(),
                        paused,
                        group.resuming(),
                    ))
                })
                .collect::<Vec<_>>(),
        )
    })
    .await
    .ok()??;
    let mut live = Vec::new();
    for (tile, page, followed, p, actions, highlight, recent, owner, waiting, ai, paused, resuming) in pages {
        if permit(vec![p.url.clone()], p.nav).await.is_some() {
            let controller = owner.and_then(|id| access.controller_name(id));
            let row = json!({"key":format!("page/{}",p.page),"tile":tile,"title":p.title,
                "url":p.url,"visible":p.visible,"follow":followed,"actions":actions,"highlight":highlight,"recent":recent,
                "controller":controller,"mine":owner==Some(access.connection),"waiting":waiting,"ai":ai,
                "resuming":resuming,"pausedAi":paused.filter(|_| owner==Some(access.connection))});
            live.push((page, tile, row));
        }
    }
    let lists = crate::web_tile::tab_list::list();
    let urls: Vec<String> = lists
        .iter()
        .flat_map(|(_, tabs)| tabs.iter().filter(|t| t.page.is_none() && !t.url.is_empty()).map(|t| t.url.clone()))
        .take(64)
        .collect();
    // 대개 모두 통과한다 — 한 번에 묻고, 막힌 주소가 섞였을 때만 하나씩 다시 묻는다.
    let mut allowed = std::collections::HashSet::new();
    if !urls.is_empty() && permit(urls.clone(), now_ms()).await.is_some() {
        allowed.extend(urls);
    } else {
        for url in urls {
            if permit(vec![url.clone()], now_ms()).await.is_some() {
                allowed.insert(url);
            }
        }
    }
    Some(Value::Array(crate::web_tile::tab_list::arrange(live, lists, &allowed)))
}

/// 메인 PC 북마크 가운데 원격에서 열 수 있는 주소만(`permit`) — 대개 모두 통과하니 한 번에 묻고, 막힌 것이 섞였을 때만 하나씩.
pub(crate) async fn remote_bookmarks() -> Option<Value> {
    let marks = crate::web_tile::bookmark_list::list();
    let urls: Vec<String> = marks.iter().map(|m| m.url.clone()).collect();
    let mut allowed = std::collections::HashSet::new();
    if urls.is_empty() || permit(urls.clone(), now_ms()).await.is_some() {
        allowed.extend(urls);
    } else {
        for url in urls {
            if permit(vec![url.clone()], now_ms()).await.is_some() {
                allowed.insert(url);
            }
        }
    }
    serde_json::to_value(marks.into_iter().filter(|m| allowed.contains(&m.url)).collect::<Vec<_>>()).ok()
}

/// 원격 기기가 고른 아직 열지 않은 탭을 메인 PC 프런트에 화면 밖에서 열라고 알린다. 메인 PC 에서 고른 탭은 그대로다.
pub(crate) async fn remote_wake(app: &AppHandle, tile: String, key: String) -> Option<()> {
    let url = crate::web_tile::tab_list::dormant_url(&tile, &key)?;
    permit(vec![url], now_ms()).await?;
    if crate::web_tile::tab_list::first_wake(&tile, &key, Instant::now()) {
        app.emit_to("main", "browser-wake-tab", json!({"tile":tile,"key":key})).ok()?;
    }
    Some(())
}

/// 원격 기기가 빈 탭에 주소를 넣거나(`key`) 같은 타일 끝에 빈 새 탭을 연다(`None` · 주소 없음). 주 창이 알린 타일 · 빈 탭만이고
/// 주소는 주소 이동과 같은 검사를 거친다. 메인 PC 에서 고른 탭은 바뀌지 않는다 — 고른 빈 탭에 넣은 주소만 그 자리에서 열린다.
pub(crate) async fn remote_open(app: &AppHandle, tile: String, key: Option<String>, raw: String) -> Option<()> {
    use crate::web_tile::tab_list;
    let url = match (&key, raw.is_empty()) {
        (None, true) => String::new(),
        (Some(_), true) => return None,
        (_, false) => crate::remote::browser_view::destination(&raw)?,
    };
    match &key {
        Some(k) if !tab_list::blank(&tile, k) => return None,
        None if !tab_list::has_tile(&tile) => return None,
        _ => {}
    }
    if !url.is_empty() {
        permit(vec![url.clone()], now_ms()).await?;
    }
    if tab_list::first_wake(&tile, key.as_deref().unwrap_or(tab_list::NEW_TAB), Instant::now()) {
        app.emit_to("main", "browser-tab-open", json!({"tile":tile,"key":key,"url":url})).ok()?;
    }
    Some(())
}

/// 원격 기기가 빈 탭을 닫는다 — 메인 PC 에서 고르지 않은 빈 탭만이다(메인 PC 화면은 그대로). 주 창 프런트가 한 번 더 본다.
pub(crate) fn remote_drop(app: &AppHandle, tile: String, key: String) -> Option<()> {
    use crate::web_tile::tab_list;
    if !tab_list::blank(&tile, &key) || tab_list::current(&tile, &key) {
        return None;
    }
    app.emit_to("main", "browser-tab-drop", json!({"tile":tile,"key":key})).ok()
}

fn options(moving: bool, size: Option<(u32, u32)>, capture: u8) -> Value {
    let (width, height) = size.unwrap_or((1920, 1080));
    // 같은 화면을 보는 기기들이 CDP 캡처 하나를 공유한다. 숨긴 페이지의 사용자 지정
    // 크기는 상한으로만 쓰고 실제 뷰포트나 입력 좌표는 변경하지 않는다.
    let (w, h) = match capture {
        0 => (1920, 1080),
        1 => (1600, 900),
        _ => (1280, 720),
    };
    json!({"format":"jpeg","quality":if moving {54}else{86},"maxWidth":width.min(w),"maxHeight":height.min(h),"sendLastFrame":true})
}

fn reap(app: AppHandle, id: String, stream: u32) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let key = id.clone();
            let Ok(Some(true)) = on_ui(&app, move || {
                let t = targets(&key).pop()?;
                let keep = {
                    let state = t.doc.cast.borrow();
                    let c = state.as_ref().filter(|c| c.stream == stream)?;
                    let allowed = !crate::presence::facts().veiled
                        && crate::remote::browser_view::enabled(c.generation);
                    if t.doc.pressed.get().is_some() && !t.doc.remote_driving() {
                        t.doc.release_pointer(&t.core);
                    }
                    if !allowed || (c.active && c.last.elapsed() >= IDLE) {
                        t.doc.controller.set(None);
                        t.doc.paused_ai.take();
                    }
                    // 크기를 바꿔 번호가 무효가 된 직후 새 구독이 크기를 이어받을 틈을 둔다.
                    (c.active || t.doc.remote_size.get().is_some())
                        && c.last.elapsed() < IDLE
                        && allowed
                };
                if !keep {
                    t.doc.release_pointer(&t.core);
                    t.doc.clear_remote_size(&t.core);
                    drop(t.doc.cast.take());
                    if !t.doc.shown.get() && !t.doc.reading.get() {
                        unsafe {
                            let _ = t.ctl.SetIsVisible(false);
                        }
                    }
                }
                Some(keep)
            })
            .await
            else {
                break;
            };
        }
    });
}

pub(super) async fn permit(urls: Vec<String>, nav: u64) -> Option<()> {
    if urls.is_empty() || urls.len() > 64 {
        return None;
    }
    let server = client::request_now(
        Grade::Write,
        "browser_answer",
        json!({"remoteFrames":urls,"nav":nav}),
    );
    let gui = tauri::async_runtime::spawn_blocking(move || {
        urls.iter()
            .all(|u| browser::check(u, nav, |_| false).is_ok())
    });
    let (a, b) = tokio::join!(gui, server);
    (a.ok()? && b.ok()? == true).then_some(())
}

fn usable(t: &Target, p: &Page, access: &Access) -> bool {
    access.valid() && t.doc.shareable() && t.snapshot().is_some_and(|s| s.same(p))
}

impl Reader<'_> {
    // 타임라인은 공유 중인 문서의 동작 종류만 기억한다. 값, 텍스트, 요소 이름은 담지 않는다.
    pub(super) async fn activity(&self, kind: &'static str) {
        let who = self.who.to_owned();
        let _ = self
            .with(move |t| {
                let mut state = t.doc.cast.borrow_mut();
                let c = state.as_mut().filter(|c| c.active)?;
                if c.actions.len() >= 12 {
                    c.actions.remove(0);
                }
                c.actions.push(json!({"at":now_ms(),"who":who,"kind":kind}));
                c.highlight = None;
                Some(())
            })
            .await;
    }

    pub(super) async fn highlight(&self, points: &[(f64, f64)]) {
        let Some(&(x, y)) = points.first() else {
            return;
        };
        let (hw, hh) = points
            .iter()
            .skip(1)
            .take(4)
            .fold((0f64, 0f64), |(w, h), (a, b)| {
                (w.max((a - x).abs() * 2.), h.max((b - y).abs() * 2.))
            });
        let _ = self
            .with(move |t| {
                let (w, h) = page_size(&t)?;
                let c = &mut t.doc.cast.borrow_mut();
                c.as_mut()?.highlight = Some((
                    Instant::now(),
                    json!({"x":(x-hw)/w,"y":(y-hh)/h,"w":hw*2./w,"h":hh*2./h}),
                ));
                Some(())
            })
            .await;
    }

    async fn pull(&self, tile: String, access: &Access, stream: u32, seq: u32) -> Option<Vec<u8>> {
        let p = self.page.clone();
        let a = access.clone();
        let app = self.app.clone();
        let (id, mut n, mut data, start, cursor, still, size, status) =
            on_ui(self.app, move || {
                let t = current(&tile)?;
                if !usable(&t, &p, &a) {
                    return None;
                }
                let start = t.doc.cast.borrow().as_ref().is_none_or(|c| {
                    !c.active
                        || c.generation != a.generation
                        || c.last.elapsed() >= IDLE
                        || (c.seq == 0 && c.started.elapsed() > IDLE)
                });
                if start {
                    drop(t.doc.cast.take());
                    if !t.doc.shown.get() {
                        if t.doc.suspending.get() {
                            return None;
                        }
                        wake(&t.core);
                        unsafe {
                            t.ctl.SetIsVisible(true).ok()?;
                        }
                    }
                    let cast = Cast::start(&t, a.generation, app.clone())?;
                    reap(app, p.page, cast.stream);
                    t.doc.cast.replace(Some(cast));
                }
                let (id, n, data, pending, mut cursor, status) = {
                    let mut state = t.doc.cast.borrow_mut();
                    let c = state.as_mut()?;
                    c.last = Instant::now();
                    let status = a.delivery == Delivery::Status && c.stream == stream;
                    let moving = c
                        .motion
                        .is_some_and(|m| m.elapsed() < Duration::from_millis(400));
                    let capture = match a.delivery {
                        Delivery::Video(level) => {
                            c.last_video = Some(Instant::now());
                            c.prefetch = true;
                            level
                        }
                        // JPEG 구독자가 끼어들 때마다 원본 크기를 되돌리지 않는다.
                        Delivery::Image
                            if c.last_video.is_none_or(|seen| seen.elapsed() >= IDLE) =>
                        {
                            0
                        }
                        _ => c.capture,
                    };
                    if !start && !status && (c.moving != moving || c.capture != capture) {
                        c.moving = moving;
                        c.capture = capture;
                        // WebView2에서는 실행 중인 캡처에 start만 다시 보내면 기존
                        // 해상도가 유지된다. 문서와 조작권은 그대로 두고 캡처만 교체한다.
                        c.pending.clear();
                        fire(&t.core, "Page.stopScreencast", json!({}));
                        fire(
                            &t.core,
                            "Page.startScreencast",
                            options(moving, t.doc.emulated(), capture),
                        );
                    }
                    (
                        c.stream,
                        c.seq,
                        c.jpeg.clone(),
                        if status {
                            Vec::new()
                        } else {
                            std::mem::take(&mut c.pending)
                        },
                        c.marker
                            .filter(|(time, _)| time.elapsed() < Duration::from_secs(4))
                            .map_or([0; 5], |(_, v)| v),
                        status,
                    )
                };
                // 제어권 · 뒤로 · 앞으로 · AI 클릭 · 움직임 각 1비트, 커서 종류 3비트.
                // 움직임은 메인 창 인코더에만 보낸다.
                if matches!(a.delivery, Delivery::Video(_)) && t.doc.cast.borrow().as_ref()?.moving
                {
                    cursor[0] |= 0x08;
                }
                let (back, forward) = t.doc.history.get();
                cursor[0] |= (u8::from(back) << 6) | (u8::from(forward) << 5);
                if t.doc.touch_control(&a, false) {
                    cursor[0] |= 0x80;
                }
                for ack in pending {
                    fire(&t.core, "Page.screencastFrameAck", json!({"sessionId":ack}));
                }
                let still = if !status && !t.doc.shown.get() {
                    let mut state = t.doc.cast.borrow_mut();
                    let c = state.as_mut()?;
                    let due = c.received.elapsed() >= still_interval(c.still_count);
                    // 동시에 여러 기기가 보더라도 같은 정지 화면의 재촬영은 한 번만 시작한다.
                    if due {
                        c.received = Instant::now();
                    }
                    due
                } else {
                    false
                };
                Some((
                    id,
                    n,
                    data,
                    start,
                    cursor,
                    still,
                    t.doc.emulated(),
                    status,
                ))
            })
            .await
            .ok()??;
        if start
            && self
                .cdp("Page.startScreencast", options(false, size, 0))
                .await
                .is_none()
        {
            let key = self.page.page.clone();
            let _ = on_ui(self.app, move || {
                if let Some(t) = targets(&key).pop() {
                    if t.doc.cast.borrow().as_ref().is_some_and(|c| c.stream == id) {
                        t.doc.stop_cast();
                    }
                }
            })
            .await;
            return None;
        }
        // 숨은 HWND는 프레임 사건이 멎기도 한다. 그때만 같은 문서에서 한 장을 다시 찍는다.
        if still {
            let shot = self
                .cdp(
                    "Page.captureScreenshot",
                    json!({"format":"jpeg","quality":78}),
                )
                .await?;
            let raw = shot["data"].as_str()?;
            if !raw.starts_with("/9j/") || raw.len() > 3_000_000 {
                return None;
            }
            let fresh: Arc<str> = Arc::from(raw);
            let key = self.page.page.clone();
            (n, data) = on_ui(self.app, move || {
                let t = targets(&key).pop()?;
                let mut state = t.doc.cast.borrow_mut();
                let c = state.as_mut().filter(|c| c.active && c.stream == id)?;
                if c.seq == n {
                    c.received = Instant::now();
                    if c.jpeg != fresh {
                        c.jpeg = fresh;
                        c.seq = c.seq.wrapping_add(1);
                        c.still_count = 0;
                    } else {
                        c.still_count = c.still_count.saturating_add(1);
                    }
                }
                Some((c.seq, c.jpeg.clone()))
            })
            .await
            .ok()??;
        }
        // u32 둘(문서별 스트림 · 프레임) + 상태 u8 · 상대 좌표 u16 둘(LE). 변경이 없으면 머리만 보낸다.
        let image = !status && !data.is_empty() && (stream, seq) != (id, n);
        let mut out = Vec::with_capacity(HEADER + if image { data.len() / 4 * 3 } else { 0 });
        out.extend(id.to_le_bytes());
        out.extend(n.to_le_bytes());
        out.extend(cursor);
        if image {
            // 1080p 프레임마다 별도 디코딩 버퍼를 만들고 다시 복사하지 않는다.
            out.resize(HEADER + BASE64.decode_len(data.len()).ok()?, 0);
            let written = BASE64
                .decode_mut(data.as_bytes(), &mut out[HEADER..])
                .ok()?;
            out.truncate(HEADER + written);
        }
        Some(out)
    }

    async fn input(&self, input: Input) -> Option<Vec<u8>> {
        match input {
            Input::Acquire { .. } | Input::Release | Input::HandBack {} => return None,
            Input::Back {} => self.history(-1).await?,
            Input::Forward {} => self.history(1).await?,
            Input::Reload {} => {
                self.cdp("Page.reload", json!({})).await?;
            }
            Input::Navigate { url } => self.visit(&url).await?,
            Input::CloseTab {} => self.tab_action("close").await?,
            Input::SelectTab {} => self.tab_action("select").await?,
            Input::Drag { x, y, to_x, to_y } => self.drag((x, y), (to_x, to_y)).await?,
            Input::Text { text } => {
                self.cdp("Input.insertText", json!({"text":text})).await?;
            }
            Input::Key { key } => {
                if matches!(key.as_str(), "Ctrl+z" | "Ctrl+y" | "Ctrl+Shift+z") {
                    // 운영체제의 편집 이력에 닿지 않게 현재 문서에만 실행한다.
                    self.edit_history(key != "Ctrl+z").await?;
                } else {
                    self.key(&key, false).await.ok()?;
                }
            }
            Input::Pointer { phase, x, y } => self.pointer(phase, x, y).await?,
            Input::Resize { width, height } => self.resize(width, height).await?,
            Input::Copy {} => return self.selection(None).await,
            Input::Cut { text } => return self.selection(Some(text)).await,
            Input::Click { x, y, .. } | Input::Scroll { x, y, .. } => {
                let (w, h) = self.with(|t| page_size(&t)).await?;
                let (x, y) = (x * w, y * h);
                self.cdp(
                    "Input.dispatchMouseEvent",
                    json!({"type":"mouseMoved","x":x,"y":y}),
                )
                .await?;
                if let Input::Scroll { dx, dy, .. } = input {
                    self.cdp(
                        "Input.dispatchMouseEvent",
                        json!({"type":"mouseWheel","x":x,"y":y,"deltaX":dx,"deltaY":dy}),
                    )
                    .await?;
                } else if let Input::Click { twice, new_tab, .. } = input {
                    self.click_link(x, y, twice, new_tab).await?;
                }
            }
        }
        Some(Vec::new())
    }
}

pub(crate) async fn remote_page(
    app: &AppHandle,
    access: &Access,
    tile: String,
    stream: u32,
    seq: u32,
    input: Option<Input>,
) -> Option<Vec<u8>> {
    let key = tile.clone();
    let a = access.clone();
    let expires = now_ms() + 4000;
    if matches!(input, Some(Input::HandBack {})) {
        // 일반 해제(창 닫기 · 유휴 · 연결 정리)는 작업 재개 의사가 아니다.
        return on_ui(app, move || {
            let t = current(&key)?;
            if !a.valid() || now_ms() >= expires || !t.doc.controlled_by(&a)
                || !t.doc.remote_driving() || t.doc.reading.get() || t.snapshot().is_none()
            {
                return None;
            }
            let who = t.doc.hand_back(Instant::now())?;
            t.doc.release_pointer(&t.core);
            t.doc.clear_remote_size(&t.core);
            t.sync_control();
            watch::changed();
            Some(who.as_bytes().to_vec())
        }).await.ok()?;
    }
    if matches!(input, Some(Input::Release)) {
        // 이동 중에는 snapshot이 비어도 해제한다. 새로 조작을 시작한 연결은 건드리지 않는다.
        return on_ui(app, move || {
            let t = current(&key)?;
            if a.valid()
                && t.doc.owns_control(&a)
                && t.doc.controller.get()?.initial_stream == stream
            {
                t.doc.release_pointer(&t.core);
                t.doc.controller.set(None);
                t.doc.paused_ai.take();
                t.doc.clear_remote_size(&t.core);
            }
            Some(Vec::new())
        })
        .await
        .ok()?;
    }
    if let Some(Input::Acquire { takeover }) = input {
        // 자동 입력은 남의 조작권을 가져오지 못한다. 명시적인 인계도 묶음이 끝나고
        // 원래 화면이 여전히 유효할 때만 허용한다.
        let deadline = if takeover { now_ms() + 45000 } else { expires };
        loop {
            let key = tile.clone();
            let a = access.clone();
            let acquired = on_ui(app, move || {
                let t = current(&key)?;
                if !a.valid()
                    || now_ms() >= deadline
                    || !t.doc.cast.borrow().as_ref().is_some_and(|c| {
                        c.active
                            && c.generation == a.generation
                            && c.stream == stream
                            && c.seq > 0
                            && c.last.elapsed() < IDLE
                    })
                {
                    return None;
                }
                let group = t.group()?;
                let other = group.owner().is_some_and(|owner| owner != a.connection);
                if !group.acquire(&t.doc, a.connection, takeover, other, Instant::now())? {
                    return Some(false);
                }
                t.snapshot()?;
                if !t
                    .doc
                    .cast
                    .borrow()
                    .as_ref()
                    .is_some_and(|c| c.active && c.stream == stream)
                {
                    return None;
                }
                let carry = group.owner() == Some(a.connection);
                group.pause(&t.doc, takeover, carry, Instant::now());
                group.sync_controls();
                t.doc.set_ai_view(&t.core, &t.ctl, false);
                let mut old = Vec::new();
                for d in group.0 {
                    if d.controller.take().is_some() {
                        old.push(d);
                    }
                }
                t.doc.controller.set(Some(Controller {
                    connection: a.connection,
                    generation: a.generation,
                    initial_stream: stream,
                    last_input: Instant::now(),
                    last_view: Instant::now(),
                }));
                for d in old {
                    if let Some(prev) = targets(&d.id).pop() {
                        d.release_pointer(&prev.core);
                        if !Rc::ptr_eq(&d, &t.doc) {
                            d.clear_remote_size(&prev.core);
                        }
                    }
                }
                Some(true)
            })
            .await
            .ok()??;
            if acquired {
                return Some(Vec::new());
            }
            tokio::time::sleep(Duration::from_millis(75)).await;
        }
    }
    let moving = matches!(
        input,
        Some(
            Input::Scroll { .. }
                | Input::Pointer {
                    phase: Phase::Down | Phase::Move,
                    ..
                }
        )
    );
    let passive = matches!(
        input,
        Some(
            Input::Pointer {
                phase: Phase::Hover,
                ..
            } | Input::Resize { .. }
        )
    );
    let page = on_ui(app, move || {
        let t = current(&key)?;
        if !a.valid() || now_ms() >= expires {
            return None;
        }
        if a.input {
            if !t.doc.cast.borrow().as_ref().is_some_and(|c| {
                c.active
                    && c.generation == a.generation
                    && c.stream == stream
                    && c.seq > 0
                    && c.last.elapsed() < IDLE
            }) {
                return None;
            }
            if !t.doc.controlled_by(&a) {
                return None;
            }
            if moving {
                t.doc.cast.borrow_mut().as_mut()?.motion = Some(Instant::now());
                watch::changed();
            }
            t.begin()
        } else {
            t.snapshot()
        }
    })
    .await
    .ok()??;
    let r = Reader {
        app,
        page,
        expires,
        ticket: &Value::Null,
        who: "",
        remote: Some(access),
    };
    if let Some(input) = input {
        let result = async {
            r.guard().await.ok()?;
            // 원격 클릭이나 키 입력으로 메인 PC의 파일 선택기를 열지 않는다.
            r.cdp(
                "Page.setInterceptFileChooserDialog",
                json!({"enabled":true}),
            )
            .await?;
            r.input(input).await
        }
        .await;
        let _ = r
            .cdp(
                "Page.setInterceptFileChooserDialog",
                json!({"enabled":false}),
            )
            .await;
        let id = r.page.page;
        let accepted = result.is_some();
        let owner = access.clone();
        on_ui(app, move || {
            if let Some(t) = targets(&id).pop() {
                if accepted && !passive && owner.valid() {
                    t.doc.touch_control(&owner, true);
                    if let Some(c) = t.doc.cast.borrow_mut().as_mut() {
                        c.still_count = 0;
                    }
                }
                t.restore();
                watch::changed();
            }
        })
        .await
        .ok()?;
        result
    } else {
        r.guard().await.ok()?;
        let bytes = r.pull(tile.clone(), access, stream, seq).await?;
        if bytes.len() > HEADER {
            r.guard().await.ok()?;
        }
        let p = r.page;
        let a = access.clone();
        on_ui(app, move || {
            usable(&current(&tile)?, &p, &a).then_some(bytes)
        })
        .await
        .ok()?
    }
}

// 숨긴 페이지에서 CDP 사건이 없고 재촬영 결과도 같을 때만 빈도를 줄인다.
fn still_interval(unchanged: u8) -> Duration {
    Duration::from_millis(match unchanged {
        0..=2 => 160,
        3..=5 => 320,
        _ => 480,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_view_capture_limits_respect_the_requested_size() {
        for (level, w, h) in [(0, 1920, 1080), (1, 1600, 900), (2, 1280, 720)] {
            let o = options(false, None, level);
            assert_eq!(o["maxWidth"], w);
            assert_eq!(o["maxHeight"], h);
            assert_eq!(options(true, Some((1280, 720)), level)["maxWidth"], 1280);
        }
    }

    #[test]
    fn ai_display_fits_logical_tile_and_scales_only_pointer_input() {
        assert_eq!(fit_scale(640, 600, 1.0), 0.5);
        assert_eq!(fit_scale(1200, 600, 1.5), 0.5);
        assert_eq!(fit_scale(1920, 1200, 1.0), 1.5);
        let d = Document::default();
        d.tile_scale.set(0.5);
        assert_eq!(d.display_scale(), 1.0);
        d.ai_view.set(true);
        let mut event = json!({"x":1240,"y":760,"deltaX":-40,"deltaY":100,"clickCount":2});
        scale_mouse(&mut event, d.display_scale());
        assert_eq!(event, json!({"x":620.0,"y":380.0,"deltaX":-20.0,"deltaY":50.0,"clickCount":2}));
        d.shown.set(false);
        assert_eq!(d.display_scale(), 1.0);
        assert_eq!(d.emulated(), Some(AI_VIEW));
        d.shown.set(true);
        assert_eq!(d.display_scale(), 0.5);
        assert_eq!(d.emulated(), Some(AI_VIEW));
    }

    #[test]
    fn hidden_page_viewport_prefers_remote_size_over_ai_view() {
        let d = Document::default();
        assert_eq!(d.emulated(), None);
        d.ai_view.set(true);
        assert_eq!(d.emulated(), Some(AI_VIEW));
        d.remote_size.set(Some((390, 700)));
        assert_eq!(d.emulated(), Some((390, 700)));
        d.remote_size.set(None);
        assert_eq!(d.emulated(), Some(AI_VIEW));
    }

    #[test]
    fn browser_view_still_capture_rate_is_bounded() {
        assert_eq!(still_interval(0).as_millis(), 160);
        assert_eq!(still_interval(4).as_millis(), 320);
        assert_eq!(still_interval(u8::MAX).as_millis(), 480);
    }

    #[test]
    fn browser_view_only_successful_input_renews_idle_limit() {
        let now = Instant::now();
        let mut control = Controller {
            connection: 73,
            generation: 6,
            initial_stream: 12,
            last_input: now,
            last_view: now,
        };
        assert!(!control.permits(74, 6, now));
        assert!(!control.permits(73, 10, now));
        assert!(control.permits(73, 6, now + Duration::from_secs(299)));
        control.touch(false, now + Duration::from_secs(299));
        assert!(!control.permits(73, 6, now + Duration::from_secs(300)));
        control.touch(true, now + Duration::from_secs(299));
        assert!(control.permits(73, 6, now + Duration::from_secs(598)));
        assert!(!control.permits(73, 6, now + Duration::from_secs(599)));
    }

    #[test]
    fn browser_view_navigation_keeps_control_until_hidden_or_invalidated() {
        let doc = Document::default();
        let owner = Controller {
            connection: 73,
            generation: 6,
            initial_stream: 12,
            last_input: Instant::now(),
            last_view: Instant::now(),
        };
        doc.controller.set(Some(owner));
        doc.start(1, false);
        doc.commit(1);
        doc.finish(1);
        assert_eq!(doc.controller.get().unwrap().initial_stream, 12);
        assert_eq!(doc.controller.get().unwrap().last_input, owner.last_input);
        doc.stop_cast();
        assert!(doc.controller.get().is_none());
        doc.controller.set(Some(owner));
        doc.invalidate();
        assert!(doc.controller.get().is_none());
    }

    #[test]
    fn browser_view_full_host_and_cursor() {
        // 세로 스크롤바가 15px여도 전체 호스트의 중앙은 x=332이다.
        let (w, h) = viewport(1328, 842, 2.).unwrap();
        assert_eq!((w * 0.5, h * 0.5), (332., 210.5));
        assert_eq!(marker("Codex", 332. / w, 210.5 / h), [2, 0, 128, 0, 128]);
        assert_eq!(marker("Claude", -0.1, 1.2), [1, 0, 0, 255, 255]);
        assert!(viewport(0, 421, 1.).is_none());
        assert!(viewport(664, 421, 0.).is_none());
    }
}
