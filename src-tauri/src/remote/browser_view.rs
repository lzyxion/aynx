//! 원격 사람 전용. 메인 PC의 허용만 저장하고 연결 · 조작권은 저장하지 않는다. 허용과 연결 세대를
//! 프레임 반환 전과 실제 입력 직전에 다시 확인한다. 주소 이동은 검증한 HTTP(S)만 허용한다.
use super::{bridge, Gateway};
use serde::Deserialize;
use std::path::Path;
use std::sync::{
    atomic::{AtomicU64, Ordering},
    Arc,
};
use std::time::Instant;
use tauri::{AppHandle, State, Webview};

const OFF: &str = "browser-unavailable";
#[path = "browser_view/watch.rs"]
pub(crate) mod watch;
// 하위 두 비트 = 꺼짐 / 보기 / 조작. 비트 3 = 영상. 나머지는 공유 설정 세대. 비트 2 는 0.1.25 의 "숨긴 페이지 공유"
// 스위치 자리다 — 저장 파일에 남아 있을 수 있어 받기만 하고 뜻은 없다(이제 공유를 켜면 숨긴 탭도 늘 공유한다).
static SHARE: AtomicU64 = AtomicU64::new(0);

pub(crate) fn enabled(generation: u64) -> bool {
    SHARE.load(Ordering::Acquire) == generation && generation & 3 != 0
}

/// 숨긴 탭도 공유하는가 — 공유가 켜져 있으면 늘 그렇다(사용자 결정 2026-12-21).
pub(crate) fn background() -> bool {
    SHARE.load(Ordering::Acquire) & 3 != 0
}

fn valid_mode(mode: u64) -> bool {
    mode == 0 || (mode < 16 && matches!(mode & 3, 1 | 2))
}

// 원격에서도 저장하는 일반 설정과 분리한다. 세대 비트가 섞이거나 형식이 다르면 공유하지 않는다.
#[derive(serde::Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Sharing {
    mode: u64,
}

const SHARING_FILE: &str = "browser-sharing.json";

fn saved_mode(root: &Path) -> Option<u64> {
    let bytes = std::fs::read(root.join(SHARING_FILE)).ok()?;
    let saved: Sharing = serde_json::from_slice(&bytes).ok()?;
    valid_mode(saved.mode).then_some(saved.mode)
}

// 관문 설치 때 한 번만 읽는다. 연결을 다시 열 때는 실행 중에 거둔 권한을 되살리지 않는다.
pub(super) fn restore_sharing() {
    let mode = crate::instance::config_root()
        .as_deref()
        .and_then(saved_mode);
    SHARE.store(mode.unwrap_or_default(), Ordering::Release);
}

fn save_mode(root: Option<&Path>, mode: u64) -> Result<(), &'static str> {
    let root = root.ok_or(OFF)?;
    let path = root.join(SHARING_FILE);
    if mode == 0 {
        return match std::fs::remove_file(path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err(OFF),
        };
    }
    std::fs::create_dir_all(root).map_err(|_| OFF)?;
    let bytes = serde_json::to_vec(&Sharing { mode }).map_err(|_| OFF)?;
    crate::fs_atomic::write_atomic(&path, &bytes).map_err(|_| OFF)
}

fn change_mode(share: &AtomicU64, root: Option<&Path>, mode: u64) -> Result<(), &'static str> {
    // 여러 메인 창에서 바꿔도 파일과 메모리의 순서가 같아야 한다. 저장 실패 시 현재 공유도 중단한다.
    static SAVE: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _guard = SAVE.lock().unwrap_or_else(|e| e.into_inner());
    let generation = (share.load(Ordering::Acquire) & !15).wrapping_add(16);
    let saved = save_mode(root, mode);
    share.store(
        generation | if saved.is_ok() { mode } else { 0 },
        Ordering::Release,
    );
    saved
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub(crate) enum Input {
    // 조작 시작 명령만 만들 수 있다. 입력 JSON은 이 갈래를 만들 수 없다.
    #[serde(skip)]
    Acquire {
        takeover: bool,
    },
    Release,
    HandBack {},
    Back {},
    Forward {},
    Reload {},
    Copy {},
    Cut {
        text: String,
    },
    Resize {
        width: u32,
        height: u32,
    },
    Pointer {
        phase: Phase,
        x: f64,
        y: f64,
    },
    Navigate {
        url: String,
    },
    CloseTab {},
    SelectTab {},
    Drag {
        x: f64,
        y: f64,
        #[serde(rename = "toX")]
        to_x: f64,
        #[serde(rename = "toY")]
        to_y: f64,
    },
    Click {
        x: f64,
        y: f64,
        #[serde(default)]
        twice: bool,
        #[serde(default, rename = "newTab")]
        new_tab: bool,
    },
    Scroll {
        x: f64,
        y: f64,
        dx: f64,
        dy: f64,
    },
    Text {
        text: String,
    },
    Key {
        key: String,
    },
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Phase {
    Hover,
    Down,
    Move,
    Up,
    Cancel,
    Right,
}

pub(crate) fn destination(raw: &str) -> Option<String> {
    let url = crate::web_tile::browser_url(raw)?;
    let parsed = tauri::Url::parse(&url).ok()?;
    (matches!(parsed.scheme(), "http" | "https")
        && parsed.username().is_empty()
        && parsed.password().is_none())
    .then_some(url)
}

impl Input {
    fn valid(&self) -> bool {
        let point = |x: f64, y: f64| (0.0..1.0).contains(&x) && (0.0..1.0).contains(&y);
        match self {
            Self::Acquire { .. }
            | Self::Release
            | Self::HandBack {}
            | Self::Back {}
            | Self::Forward {}
            | Self::Reload {} => true,
            Self::Navigate { url } => destination(url).is_some(),
            Self::CloseTab {} | Self::SelectTab {} => true,
            Self::Drag { x, y, to_x, to_y } => point(*x, *y) && point(*to_x, *to_y),
            Self::Click { x, y, .. } | Self::Pointer { x, y, .. } => point(*x, *y),
            Self::Copy {} => true,
            Self::Cut { text } => !text.is_empty() && text.len() <= 65536,
            Self::Resize { width, height } => matches!(
                (*width, *height),
                (0, 0) | (1280, 720) | (1600, 900) | (1920, 1080)
            ),
            Self::Scroll { x, y, dx, dy } => {
                point(*x, *y) && dx.abs() <= 2000. && dy.abs() <= 2000.
            }
            Self::Text { text } => !text.is_empty() && text.len() <= 4096 && !text.contains('\0'),
            Self::Key { key } => matches!(
                key.as_str(),
                "Enter"
                    | "Ctrl+a"
                    | "Ctrl+z"
                    | "Ctrl+y"
                    | "Ctrl+Shift+z"
                    | "Ctrl+ArrowLeft"
                    | "Ctrl+ArrowRight"
                    | "Ctrl+Shift+ArrowLeft"
                    | "Ctrl+Shift+ArrowRight"
                    | "Ctrl+Backspace"
                    | "Ctrl+Delete"
                    | "Ctrl+Home"
                    | "Ctrl+End"
                    | "Ctrl+Shift+Home"
                    | "Ctrl+Shift+End"
                    | "Shift+Home"
                    | "Shift+End"
                    | "Shift+Enter"
                    | "Shift+Tab"
                    | "Shift+ArrowLeft"
                    | "Shift+ArrowRight"
                    | "Shift+ArrowUp"
                    | "Shift+ArrowDown"
                    | "Backspace"
                    | "Tab"
                    | "Escape"
                    | "Delete"
                    | "ArrowUp"
                    | "ArrowDown"
                    | "ArrowLeft"
                    | "ArrowRight"
                    | "Home"
                    | "End"
                    | "PageUp"
                    | "PageDown"
            ),
        }
    }
}

// 구독 서버에서만 고른다. 영상 재생 중에는 관문이 커서와 조작 상태만 읽는다.
#[derive(Clone, Copy, PartialEq)]
pub(crate) enum Delivery {
    Image,
    Status,
    // 송신기가 요청한 캡처 상한 단계. 페이지의 CSS 크기는 바꾸지 않는다.
    Video(u8),
}

#[derive(Clone)]
pub(crate) struct Access {
    pub(crate) delivery: Delivery,
    pub(crate) connection: u64,
    pub(crate) stream: u32,
    label: String,
    session: [u8; 32],
    auth: Arc<super::auth::Auth>,
    pub(crate) generation: u64,
    pub(crate) input: bool,
}

impl Access {
    #[cfg(windows)]
    pub(crate) fn controller_name(&self, connection: u64) -> Option<String> {
        let session = bridge::browser_session_for(connection)?;
        let mut auth = self.auth.lock();
        if !auth.session_alive(&session, Instant::now()) {
            return None;
        }
        Some(auth.device_name(&auth.session_key_device(&session)?))
    }

    pub(crate) fn valid(&self) -> bool {
        let current = SHARE.load(Ordering::Acquire);
        current == self.generation
            && permitted(current, self.input, crate::presence::facts().veiled)
            && bridge::browser_connection(&self.label) == Some((self.connection, self.session))
            && self
                .auth
                .lock()
                .session_alive(&self.session, Instant::now())
    }
}

fn permitted(generation: u64, input: bool, veiled: bool) -> bool {
    !veiled && matches!((generation & 3, input), (1, false) | (2, _))
}

#[tauri::command]
pub async fn remote_browser_mode() -> u64 {
    SHARE.load(Ordering::Acquire) & 15
}

#[tauri::command]
pub async fn remote_browser_share(window: tauri::Window, mode: u64) -> Result<(), &'static str> {
    if super::is_remote_label(window.label()) || !valid_mode(mode) {
        return Err(OFF);
    }
    tauri::async_runtime::spawn_blocking(move || {
        change_mode(&SHARE, crate::instance::config_root().as_deref(), mode)
    })
    .await
    .map_err(|_| OFF)?
}

async fn request(
    app: AppHandle,
    webview: Webview,
    gateway: &Gateway,
    tile: String,
    stream: u32,
    seq: u32,
    input: Option<Input>,
) -> Result<Vec<u8>, &'static str> {
    let access = access_for(&webview, gateway, stream, input.is_some())?;
    if tile.is_empty()
        || tile.len() > 256
        || input.as_ref().is_some_and(|i| !i.valid() || stream == 0)
    {
        return Err(OFF);
    }
    let bytes = page(&app, &access, tile, stream, seq, input)
        .await
        .ok_or(OFF)?;
    access.valid().then_some(bytes).ok_or(OFF)
}

fn access_for(
    webview: &Webview,
    gateway: &Gateway,
    stream: u32,
    input: bool,
) -> Result<Access, &'static str> {
    let (connection, session) = bridge::browser_connection(webview.label()).ok_or(OFF)?;
    let access = Access {
        delivery: Delivery::Image,
        connection,
        session,
        stream,
        label: webview.label().to_owned(),
        auth: gateway.auth.clone(),
        generation: SHARE.load(Ordering::Acquire),
        input,
    };
    access.valid().then_some(access).ok_or(OFF)
}

async fn page(
    app: &AppHandle,
    access: &Access,
    tile: String,
    stream: u32,
    seq: u32,
    input: Option<Input>,
) -> Option<Vec<u8>> {
    #[cfg(windows)]
    {
        crate::web_tile::remote_page(app, access, tile, stream, seq, input).await
    }
    #[cfg(not(windows))]
    {
        let _ = (app, access, tile, stream, seq, input);
        None
    }
}

#[tauri::command]
pub async fn remote_browser_frame(
    app: AppHandle,
    webview: Webview,
    state: State<'_, Gateway>,
    tile: String,
    stream: u32,
    seq: u32,
) -> Result<tauri::ipc::Response, &'static str> {
    request(app, webview, &state, tile, stream, seq, None)
        .await
        .map(tauri::ipc::Response::new)
}

#[tauri::command]
pub async fn remote_browser_control(
    app: AppHandle,
    webview: Webview,
    state: State<'_, Gateway>,
    tile: String,
    stream: u32,
    takeover: Option<bool>,
) -> Result<(), &'static str> {
    request(
        app,
        webview,
        &state,
        tile,
        stream,
        0,
        Some(Input::Acquire {
            takeover: takeover.unwrap_or(false),
        }),
    )
    .await
    .map(|_| ())
}

#[tauri::command]
pub async fn remote_browser_input(
    app: AppHandle,
    webview: Webview,
    state: State<'_, Gateway>,
    tile: String,
    stream: u32,
    input: Input,
) -> Result<String, &'static str> {
    request(app, webview, &state, tile, stream, 0, Some(input))
        .await
        .and_then(|v| String::from_utf8(v).map_err(|_| OFF))
}

#[tauri::command]
pub async fn remote_browser_pages(
    app: AppHandle,
    webview: Webview,
    state: State<'_, Gateway>,
) -> Result<serde_json::Value, &'static str> {
    let a = access_for(&webview, &state, 0, false)?;
    #[cfg(windows)]
    let result = crate::web_tile::remote_pages(&app, &a).await;
    #[cfg(not(windows))]
    let result = {
        let _ = app;
        None
    };
    result.filter(|_| a.valid()).ok_or(OFF)
}

/// 메인 PC 의 브라우저 북마크 — 원격 빈 탭이 같은 목록을 보인다(읽기만 · 보기 허용 · 주소 검사를 지난 것만).
#[tauri::command]
pub async fn remote_browser_bookmarks(webview: Webview, state: State<'_, Gateway>) -> Result<serde_json::Value, &'static str> {
    let a = access_for(&webview, &state, 0, false)?;
    #[cfg(windows)]
    let result = crate::web_tile::remote_bookmarks().await;
    #[cfg(not(windows))]
    let result = None;
    result.filter(|_| a.valid()).ok_or(OFF)
}

/// 원격에서 아직 열지 않은 탭을 고른다 — 메인 PC 프런트가 화면 밖에서 연다. 숨긴 탭 보기와 같은 급이라 보기 허용이면 된다.
/// 주 창이 알린 목록(`web_tile/tab_list.rs`)에 있는 탭만 연다.
#[tauri::command]
pub async fn remote_browser_wake(
    app: AppHandle,
    webview: Webview,
    state: State<'_, Gateway>,
    tile: String,
    key: String,
) -> Result<(), &'static str> {
    let a = access_for(&webview, &state, 0, false)?;
    if tile.is_empty() || tile.len() > 256 || key.is_empty() || key.len() > 32 {
        return Err(OFF);
    }
    #[cfg(windows)]
    let result = crate::web_tile::remote_wake(&app, tile, key).await;
    #[cfg(not(windows))]
    let result = {
        let _ = (app, tile, key);
        None
    };
    result.filter(|_| a.valid()).ok_or(OFF)
}

/// 원격에서 빈 탭에 주소를 넣거나(`key`) 같은 타일에 빈 새 탭을 연다(`key` 없음 · 빈 `url`) — 조작 허용일 때만. 주 창이 알린 타일 · 빈 탭만이고
/// 페이지가 없어 조작권을 잡을 화면이 없으므로 조작 허용(설정)만 본다. 대상 페이지 id 는 받지 않는다.
#[tauri::command]
pub async fn remote_browser_open(
    app: AppHandle,
    webview: Webview,
    state: State<'_, Gateway>,
    tile: String,
    key: Option<String>,
    url: String,
) -> Result<(), &'static str> {
    let a = access_for(&webview, &state, 0, true)?;
    if tile.is_empty()
        || tile.len() > 256
        || key.as_ref().is_some_and(|k| k.is_empty() || k.len() > 32)
        || url.len() > 16384
        || (!url.is_empty() && destination(&url).is_none())
    {
        return Err(OFF);
    }
    #[cfg(windows)]
    let result = crate::web_tile::remote_open(&app, tile, key, url).await;
    #[cfg(not(windows))]
    let result = {
        let _ = (app, tile, key, url);
        None
    };
    result.filter(|_| a.valid()).ok_or(OFF)
}

/// 원격에서 빈 탭을 닫는다 — 조작 허용일 때만 · 메인 PC 에서 고르지 않은 빈 탭만. 받는 것은 타일 · 탭 열쇠뿐이다.
#[tauri::command]
pub async fn remote_browser_drop(
    app: AppHandle,
    webview: Webview,
    state: State<'_, Gateway>,
    tile: String,
    key: String,
) -> Result<(), &'static str> {
    let a = access_for(&webview, &state, 0, true)?;
    if tile.is_empty() || tile.len() > 256 || key.is_empty() || key.len() > 32 {
        return Err(OFF);
    }
    #[cfg(windows)]
    let result = crate::web_tile::remote_drop(&app, tile, key);
    #[cfg(not(windows))]
    let result = {
        let _ = (app, tile, key);
        None
    };
    result.filter(|_| a.valid()).ok_or(OFF)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sharing_restores_only_permissions_and_forgets_revoked_access() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root = std::env::temp_dir().join(format!("aynx-share-{}-{nanos}", std::process::id()));
        let share = AtomicU64::new(0);
        assert_eq!(saved_mode(&root), None);
        for mode in [1, 2, 5, 6, 9, 10, 13, 14] {
            let previous = share.load(Ordering::Acquire);
            change_mode(&share, Some(&root), mode).unwrap();
            let current = share.load(Ordering::Acquire);
            assert_ne!(previous & !15, current & !15);
            assert_eq!(current & 15, mode);
            assert_eq!(saved_mode(&root), Some(mode));
        }
        for _ in 0..2 {
            change_mode(&share, Some(&root), 0).unwrap();
            assert_eq!(share.load(Ordering::Acquire) & 15, 0);
            assert_eq!(saved_mode(&root), None);
        }
        let path = root.join(SHARING_FILE);
        for bad in [
            r#"{"mode":30}"#,
            r#"{"mode":4}"#,
            r#"{"mode":1,"extra":2}"#,
            "{",
        ] {
            std::fs::write(&path, bad).unwrap();
            assert_eq!(saved_mode(&root), None);
        }
        std::fs::remove_file(path).unwrap();
        std::fs::remove_dir(root).unwrap();
    }

    #[test]
    fn failed_sharing_save_stops_current_access_and_never_grants_more() {
        let share = AtomicU64::new(14);
        for mode in [0, 14] {
            assert!(change_mode(&share, None, mode).is_err());
            assert_eq!(share.load(Ordering::Acquire) & 15, 0);
        }
    }

    #[test]
    fn browser_view_permissions() {
        for mode in 0..32 {
            assert_eq!(
                valid_mode(mode),
                matches!(mode, 0 | 1 | 2 | 5 | 6 | 9 | 10 | 13 | 14)
            );
            assert_eq!(permitted(mode, true, false), mode & 3 == 2);
            assert!(!permitted(mode, false, true));
        }
        for input in [false, true] {
            assert!(!permitted(4, input, false));
            assert!(!permitted(6, input, true));
            assert_eq!(permitted(5, input, false), !input);
            assert!(permitted(6, input, false));
        }
    }
    #[test]
    fn browser_view_input() {
        let valid = |v| serde_json::from_value::<Input>(v).is_ok_and(|i| i.valid());
        assert!(valid(json!({"kind":"handback"})));
        assert!(!valid(json!({"kind":"handback","driver":"chat:one/24"})));
        // 새 탭은 입력이 아니라 `remote_browser_open` 이다
        assert!(!valid(json!({"kind":"opentab","url":"https://example.org"})));
        assert!(valid(json!({"kind":"closetab"})));
        assert!(valid(json!({"kind":"selecttab"})));
        for url in [
            "file:///C:/page.html",
            "https://me:pw@example.org/",
            "javascript:alert(1)",
        ] {
            assert!(!valid(json!({"kind":"navigate","url":url})));
        }
        for kind in ["closetab", "selecttab"] {
            assert!(!valid(json!({"kind":kind,"id":"another-page"})));
        }
        use serde_json::json;
        assert!(valid(json!({"kind":"click","x":0.2,"y":0.9})));
        assert!(valid(json!({"kind":"click","x":0.2,"y":0.9,"newTab":true})));
        for phase in ["hover", "down", "move", "up", "cancel", "right"] {
            assert!(valid(
                json!({"kind":"pointer","phase":phase,"x":0.2,"y":0.9})
            ));
        }
        assert!(!valid(
            json!({"kind":"pointer","phase":"script","x":0,"y":0})
        ));
        assert!(valid(json!({"kind":"resize","width":1280,"height":720})));
        assert!(!valid(json!({"kind":"resize","width":2048,"height":1080})));
        assert!(valid(json!({"kind":"copy"})));
        assert!(!valid(json!({"kind":"copy","function":"test"})));
        assert!(!valid(json!({"kind":"cut","text":""})));
        assert!(!valid(json!({"kind":"scroll","x":0,"y":1,"dy":90,"dx":0})));
        for key in [
            "Ctrl+z",
            "Ctrl+y",
            "Ctrl+Shift+z",
            "Ctrl+ArrowLeft",
            "Ctrl+Shift+End",
            "Shift+Enter",
        ] {
            assert!(valid(json!({"kind":"key","key":key})));
        }
        // 클립보드와 창 단축키는 메인 PC의 키 이벤트로 보내지 않는다.
        for key in [
            "Ctrl+V",
            "Ctrl+v",
            "Ctrl+c",
            "Ctrl+x",
            "Ctrl+w",
            "Shift+Insert",
            "Alt+F4",
        ] {
            assert!(!valid(json!({"kind":"key","key":key})));
        }
        assert!(!valid(
            json!({"kind":"text","text":"a","url":"https://example.org"})
        ));
        assert!(!valid(json!({"kind":"evaluate"})));
        assert!(!valid(json!({"kind":"acquire"})));
        for kind in ["back", "forward", "reload"] {
            assert!(valid(json!({"kind":kind})));
            assert!(!valid(json!({"kind":kind,"url":"https://example.org/"})));
        }
        assert!(valid(
            json!({"kind":"drag","x":0.1,"y":0.2,"toX":0.8,"toY":0.5})
        ));
        assert!(!valid(
            json!({"kind":"drag","x":0.1,"y":0.2,"toX":1,"toY":0.5})
        ));
        assert!(valid(
            json!({"kind":"navigate","url":"https://example.org/"})
        ));
        for url in [
            "javascript:alert(1)",
            "file:///C:/a.html",
            "http://tauri.localhost/",
            "http://a:b@example.org",
            "about:blank",
        ] {
            assert!(!valid(json!({"kind":"navigate","url":url})));
        }
        assert!(!valid(json!({"kind":"key","key":"Ctrl+v"})));
    }
}
