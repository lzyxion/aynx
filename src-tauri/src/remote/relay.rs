//! "로컬 서버 보기" 중계 — 원격 기기의 브라우저가 메인 PC 의 루프백 HTTP 서버(예: vite `localhost:5173`)를 앱을 거쳐 연다.
//! 관문과 따로 듣는 **자리 넷**이다 — 자리마다 127.0.0.1 리스너 하나([`crate::instance::relay_ports`])와 tailnet 쪽
//! `tailscale serve --https=8443`–`8446` 하나(`serve.rs`). 메인 PC 의 스위치 하나가 넷을 함께 켜고 끈다.
//!
//! 불변식:
//! - **지나는 것은 관문의 열림 단계(페어링 + 원격 가림막을 걷은 세션) 기기뿐이다.** 관문 쿠키는 호스트 쿠키라 8443–8446 에도 실린다. 판정은
//!   [`open_session_quiet`] — 원격 세션의 무입력 시계를 **되감지 않는다**(HMR 핑이 세션을 영원히 살리지 않게).
//! - **대상은 세션 · 자리마다 하나이고 바꾸는 길은 앱이 낸 1회용 표뿐이다**(`remote_relay_ticket` → 그 자리의 `GET /.aynx-relay/open?t=`).
//!   한 자리의 페이지는 모두 같은 출처라, 페이지 스크립트가 대상을 고를 수 있으면 메인 PC 의 모든 루프백 서비스를 같은 출처로 읽게 된다.
//!   표는 낸 자리의 리스너에서만 통한다. 자리는 서버가 고른다([`relay_rules::pick_slot`] — 이미 걸린 자리 · 빈 자리 · 가장 오래전에 건 자리).
//!   원격 창의 동작은 serve 를 부르지 않는다 — 고르는 것은 이미 선 자리 가운데서다.
//! - 대상은 루프백 http 하나(`relay_rules::parse_target`) · **앱 자신의 포트와 SSH 포트 포워드 포트는 거절**([`check_app_port`] — 표를 낼 때와
//!   대상에 붙을 때마다), 또는 사람이 누른 로컬 html 이 든 폴더 하나(2026-12-10 — 읽기만 · 규칙은 `relay_files.rs`). 두 대상 모두 같은
//!   [`relay_rules::admit`] 를 지난다. 대상을 바꾸면 `Clear-Site-Data: "cache", "storage"` 로 그 자리의 앞 대상 저장소 · 캐시를 지운다
//!   (쿠키는 아니다 — 관문 쿠키가 지워진다). 서비스 워커 스크립트는 받지 않는다(앞 대상의 워커가 다음 대상을 가로채지 못하게).
//! - 관문이 멈추거나(`stop` · Funnel) 리스너가 멈추면 업그레이드된 연결(WebSocket)까지 끊고, 세션이 끝나거나 그 자리의 대상이 바뀌면
//!   [`SESSION_CHECK`] 안에 끊는다(WebSocket · 흐르는 응답 · 놀고 있는 연결 모두). Funnel 이 자리 0 의 포트를 내보내면 중계 전체를, 자리 1~3 의
//!   포트를 내보내면 그 자리만 열지 않는다(관문과 같은 판정).
//! - 관문 쪽 짝: 관문은 8443–8446 으로 온 요청과 다른 출처의 하위 자원 · iframe GET 을 받지 않는다(`gateway::fetch_ok`) — 중계된 페이지가 관문
//!   쿠키를 싣고 관문을 부르지 못하게.
//! - 중계된 페이지는 원격 기기 브라우저의 새 탭으로도, 원격 창 타일의 iframe 으로도 연다. 틀로 품을 수 있는 것은 관문 출처뿐이다
//!   ([`relay_rules::frame_ancestors`] — 안내 쪽도 같다). 틀 안의 안내 쪽에는 관문으로 가는 링크를 두지 않는다(틀이 관문으로 가다 막힌다).

use std::collections::HashMap;
use std::convert::Infallible;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use http_body_util::{Either, Full};
use hyper::body::{Bytes, Incoming};
use hyper::header::{self, HeaderMap, HeaderValue};
use hyper::{Method, Request, Response, StatusCode, Version};
use hyper_util::rt::{TokioIo, TokioTimer};
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{watch, Semaphore};

use super::auth::{self, Auth, Secret};
use super::gate::{self, DEVICE_COOKIE, SESSION_COOKIE};
use super::gateway::{Allowed, MAX_HEAD_BYTES};
use super::relay_files::{self, FileBody};
use super::relay_rules::{self, Owner, Server, Slot, Target, OPEN_PATH, SLOTS};
use super::serve::{Public, ServeState};
use crate::i18n::tr;
use crate::loopback_http::READ_TIMEOUT;

/// 표 수명 — 앱이 낸 주소를 원격 브라우저가 곧바로 연다.
pub(crate) const TICKET_TTL: Duration = Duration::from_secs(60);
const MAX_TICKETS: usize = 32;
/// 동시 HTTP 연결(관문의 `MAX_INFLIGHT` 와 같은 값). 업그레이드된 연결은 [`MAX_TUNNELS`] 로 따로 센다.
const MAX_CONNS: usize = 64;
const MAX_TUNNELS: usize = 32;
/// 상한이 찼을 때 새 연결이 자리를 기다리는 시간 — 지나면 버린다(받는 고리도 그동안 멈춰 OS 대기열이 받친다).
const SLOT_WAIT: Duration = Duration::from_secs(5);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
/// 개발 서버의 첫 빌드가 느리다.
const RESPONSE_HEAD_TIMEOUT: Duration = Duration::from_secs(60);
/// 세션 · 대상 재확인 간격 — 스트리밍 응답 · WebSocket 이 세션이 끝난 뒤에도 남지 않게.
pub(crate) const SESSION_CHECK: Duration = Duration::from_secs(5);
const FUNNEL_RECHECK: Duration = Duration::from_secs(60);
/// 통과한 포트 판정을 이만큼 다시 쓴다 — 페이지 하나가 모듈 수백 개를 받을 때마다 OS 표를 읽지 않게. 거절은 담아 두지 않는다.
const GUARD_TTL: Duration = Duration::from_secs(2);
/// 앞 회차 리스너가 막 닫히는 중일 수 있다.
const BIND_TRIES: u32 = 10;

/// 대상 서버의 흐르는 몸 · 폴더 파일 · 짧은 몸.
pub(crate) type Body = Either<Either<Incoming, FileBody>, Full<Bytes>>;
/// 대상 포트 문(`Err` = 사용자 문구). 시험은 가짜를 꽂는다.
pub(crate) type PortGuard = Arc<dyn Fn(u16) -> Result<(), String> + Send + Sync>;

// ── 상태: 표 · 세션 · 자리별 대상 ──

struct Pending {
    session: [u8; 32],
    slot: Slot,
    target: Target,
    path: String,
    expires: Instant,
}

/// 열쇠 = (원격 세션 열쇠(`sha256(세션 토큰)`), 자리).
type SlotKey = ([u8; 32], Slot);

#[derive(Default)]
struct State {
    /// 열쇠 = `sha256(표)`.
    tickets: HashMap<[u8; 32], Pending>,
    /// `/open` 이 적은 대상.
    targets: HashMap<SlotKey, Target>,
    /// 자리 배정 장부 — 표를 낼 때 적는다(아직 열지 않은 표도 자리를 잡아, 잇따라 낸 두 표가 한 자리를 다투지 않게). 값 = (대상, 건 때).
    placed: HashMap<SlotKey, (Target, Instant)>,
}

/// 낸 표와 그 자리. `displaced` = 그 자리에 있던 다른 대상(갈아 끼웠을 때).
pub(crate) struct Issued {
    pub ticket: Secret,
    pub slot: Slot,
    pub displaced: Option<Target>,
}

#[derive(Default)]
pub(crate) struct Relay {
    state: Mutex<State>,
}

fn sha(s: &str) -> [u8; 32] {
    Sha256::digest(s.as_bytes()).into()
}

impl Relay {
    fn lock(&self) -> std::sync::MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 표 값은 이 주소 하나에만 싣는다. `up` = 지금 선 자리(번호 순) — 그 가운데서 자리를 고르고, 없으면 `None`.
    pub(crate) fn issue(&self, session: &[u8; 32], target: Target, path: String, up: &[Slot], now: Instant) -> Option<Issued> {
        let mut st = self.lock();
        st.tickets.retain(|_, t| t.expires > now);
        while st.tickets.len() >= MAX_TICKETS {
            let oldest = st.tickets.iter().min_by_key(|(_, t)| t.expires).map(|(k, _)| *k)?;
            st.tickets.remove(&oldest);
        }
        let placed: Vec<(Slot, &Target, Instant)> = Slot::ALL
            .into_iter()
            .filter_map(|s| st.placed.get(&(*session, s)).map(|(t, at)| (s, t, *at)))
            .collect();
        let slot = relay_rules::pick_slot(&placed, &target, up)?;
        let ticket = Secret::generate()?;
        let displaced = match st.placed.get(&(*session, slot)) {
            Some((old, _)) if *old == target => None,
            Some((old, _)) => Some(old.clone()),
            None => None,
        };
        if displaced.is_some() || !st.placed.contains_key(&(*session, slot)) {
            st.placed.insert((*session, slot), (target.clone(), now));
        }
        st.tickets.insert(
            sha(ticket.as_str()),
            Pending {
                session: *session,
                slot,
                target,
                path,
                expires: now + TICKET_TTL,
            },
        );
        Some(Issued { ticket, slot, displaced })
    }

    /// 한 번만 — 맞든 틀리든 그 표는 여기서 끝난다. 같은 세션 · 같은 자리 · 시한 안일 때만 `(대상, 처음 경로)`.
    pub(crate) fn take(&self, ticket: &str, session: &[u8; 32], slot: Slot, now: Instant) -> Option<(Target, String)> {
        if !auth::secret_shape(ticket) {
            return None;
        }
        let t = self.lock().tickets.remove(&sha(ticket))?;
        (t.expires > now && t.slot == slot && bool::from(t.session.ct_eq(session))).then_some((t.target, t.path))
    }

    /// 바뀌었으면(처음 포함) 참.
    pub(crate) fn set_target(&self, session: &[u8; 32], slot: Slot, target: Target) -> bool {
        let mut st = self.lock();
        let key = (*session, slot);
        // 늦게 쓰인 옛 표가 배정 뒤에 대상을 바꿨으면 장부도 그것을 따른다.
        if st.placed.get(&key).map(|(t, _)| t) != Some(&target) {
            st.placed.insert(key, (target.clone(), Instant::now()));
        }
        st.targets.insert(key, target.clone()).as_ref() != Some(&target)
    }

    pub(crate) fn target(&self, session: &[u8; 32], slot: Slot) -> Option<Target> {
        self.lock().targets.get(&(*session, slot)).cloned()
    }

    fn retain_sessions(&self, alive: impl Fn(&[u8; 32]) -> bool) {
        let mut st = self.lock();
        st.targets.retain(|(k, _), _| alive(k));
        st.placed.retain(|(k, _), _| alive(k));
        st.tickets.retain(|_, t| alive(&t.session));
    }

    fn clear(&self) {
        let mut st = self.lock();
        st.tickets.clear();
        st.targets.clear();
        st.placed.clear();
    }
}

// ── 단계 ──

/// 열림이면 `(기기, 세션 열쇠)`. `gate::level` 과 같은 판정이되 무입력 시계를 되감지 않는다.
pub(crate) fn open_session_quiet(auth: &Auth, headers: &HeaderMap, now: Instant) -> Option<(String, [u8; 32])> {
    let mut st = auth.lock();
    let device = gate::cookie(headers, DEVICE_COOKIE).and_then(|t| st.device_for(t))?;
    let key = gate::cookie(headers, SESSION_COOKIE).and_then(auth::session_key)?;
    if !st.session_alive(&key, now) || st.session_key_device(&key)? != device {
        return None;
    }
    Some((device, key))
}

// ── 리스너 ──

pub(crate) struct Ctx {
    pub auth: Arc<Auth>,
    pub relay: Arc<Relay>,
    /// 이 리스너의 자리 — 판정은 자리 넷이 한 벌이고 자리 번호만 다르다.
    pub slot: Slot,
    /// `port` = 이 리스너의 127.0.0.1 포트.
    pub allowed: Allowed,
    /// 안내 쪽의 "앱으로" 링크 — https 로 온 요청이면 이것, 아니면 루프백(개발 빌드).
    pub app_https: Option<String>,
    pub app_loopback: String,
    /// 모든 중계 응답 · 안내 쪽에 다는 `frame-ancestors`.
    pub frame_ancestors: HeaderValue,
    pub guard: PortGuard,
    pub tunnels: Arc<Semaphore>,
    /// 세션 · 대상 재확인 간격(기본 [`SESSION_CHECK`] — 시험만 줄인다).
    pub check_every: Duration,
    /// 폴더 대상이 내주지 않는 앱 폴더(정규 경로 — [`relay_files::app_roots`]). 시험은 바꿔 끼운다.
    pub app_roots: Vec<PathBuf>,
    /// 포트 → 마지막으로 통과한 때.
    passed: Mutex<HashMap<u16, Instant>>,
    /// 대상 → 마지막으로 붙은 주소(`localhost` 의 v4/v6 중 먼저 시도할 쪽).
    preferred: Mutex<HashMap<Server, SocketAddr>>,
}

impl Ctx {
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn new(
        auth: Arc<Auth>,
        relay: Arc<Relay>,
        slot: Slot,
        allowed: Allowed,
        gateway_port: u16,
        app_https: Option<String>,
        app_loopback: String,
        guard: PortGuard,
    ) -> Ctx {
        let frame_ancestors = relay_rules::frame_ancestors(allowed.host.as_deref(), allowed.loopback, gateway_port);
        Ctx {
            auth,
            relay,
            slot,
            allowed,
            app_https,
            app_loopback,
            frame_ancestors,
            guard,
            tunnels: Arc::new(Semaphore::new(MAX_TUNNELS)),
            check_every: SESSION_CHECK,
            app_roots: relay_files::app_roots(),
            passed: Mutex::default(),
            preferred: Mutex::default(),
        }
    }

    /// 그 세션의 이 자리 대상이 아직 `target` 이고 세션이 살아 있는가.
    fn still(&self, session: &[u8; 32], target: &Target) -> bool {
        // 두 잠금을 겹치지 않는다(`retain_sessions` 는 중계 → 인증 순서로 잡는다).
        let alive = self.auth.lock().session_alive(session, Instant::now());
        alive && self.relay.target(session, self.slot).as_ref() == Some(target)
    }

    async fn port_allowed(&self, port: u16) -> bool {
        let now = Instant::now();
        let fresh = self
            .passed
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .get(&port)
            .is_some_and(|t| now.saturating_duration_since(*t) < GUARD_TTL);
        if fresh {
            return true;
        }
        let guard = Arc::clone(&self.guard);
        let ok = matches!(tokio::task::spawn_blocking(move || guard(port)).await, Ok(Ok(())));
        let mut passed = self.passed.lock().unwrap_or_else(|e| e.into_inner());
        if ok {
            passed.insert(port, Instant::now());
        } else {
            passed.remove(&port);
        }
        ok
    }
}

/// `halt` 가 참이 되거나 보내는 쪽이 사라지면 받기를 멈추고, 연결 · 업그레이드된 연결도 모두 끊긴다.
pub(crate) async fn serve(listener: TcpListener, ctx: Arc<Ctx>, mut halt: watch::Receiver<bool>) {
    let slots = Arc::new(Semaphore::new(MAX_CONNS));
    loop {
        tokio::select! {
            changed = halt.changed() => {
                if changed.is_err() || *halt.borrow() {
                    break;
                }
            }
            accepted = listener.accept() => {
                let Ok((stream, _)) = accepted else { continue };
                let slot = tokio::select! {
                    slot = Arc::clone(&slots).acquire_owned() => slot.ok(),
                    _ = tokio::time::sleep(SLOT_WAIT) => None,
                    _ = halt.changed() => break,
                };
                let Some(slot) = slot else {
                    drop(stream);
                    continue;
                };
                tokio::spawn(connection(Arc::clone(&ctx), stream, halt.clone(), slot));
            }
        }
    }
}

/// 이 연결로 마지막에 온 요청의 (세션, 대상).
type Last = Mutex<Option<([u8; 32], Target)>>;

async fn connection(ctx: Arc<Ctx>, stream: TcpStream, mut halt: watch::Receiver<bool>, _slot: tokio::sync::OwnedSemaphorePermit) {
    // 흐르는 응답(SSE · 롱폴)이 세션이 끝나거나 대상이 바뀐 뒤에도 남지 않게 주기적으로 본다.
    let last: Arc<Last> = Arc::default();
    let service = {
        let ctx = Arc::clone(&ctx);
        let last = Arc::clone(&last);
        let halt = halt.clone();
        hyper::service::service_fn(move |req| {
            let ctx = Arc::clone(&ctx);
            let last = Arc::clone(&last);
            let halt = halt.clone();
            async move { Ok::<_, Infallible>(handle(&ctx, req, &last, halt).await) }
        })
    };
    let mut builder = hyper::server::conn::http1::Builder::new();
    builder
        .timer(TokioTimer::new())
        .header_read_timeout(READ_TIMEOUT)
        .max_buf_size(MAX_HEAD_BYTES);
    let conn = builder.serve_connection(TokioIo::new(stream), service).with_upgrades();
    tokio::pin!(conn);
    let mut check = tokio::time::interval(ctx.check_every);
    check.tick().await;
    loop {
        tokio::select! {
            _ = conn.as_mut() => break,
            changed = halt.changed() => {
                if changed.is_err() || *halt.borrow() {
                    break;
                }
            }
            _ = check.tick() => {
                let seen = last.lock().unwrap_or_else(|e| e.into_inner()).clone();
                if let Some((session, target)) = seen {
                    if !ctx.still(&session, &target) {
                        break;
                    }
                }
            }
        }
    }
}

async fn handle(ctx: &Ctx, mut req: Request<Incoming>, last: &Last, halt: watch::Receiver<bool>) -> Response<Body> {
    let hosts: Vec<&str> = req
        .headers()
        .get_all(header::HOST)
        .iter()
        .map(|v| v.to_str().unwrap_or("\u{0}"))
        .collect();
    let Some(origin) = relay_rules::relay_origin(&hosts, &ctx.allowed, ctx.slot.public_port()) else {
        return plain(StatusCode::MISDIRECTED_REQUEST);
    };
    if !relay_rules::admit(req.headers(), &origin) || relay_rules::is_service_worker_script(req.headers()) {
        return plain(StatusCode::FORBIDDEN);
    }
    let app = if origin.starts_with("https://") {
        ctx.app_https.clone().unwrap_or_else(|| ctx.app_loopback.clone())
    } else {
        ctx.app_loopback.clone()
    };
    let app = &Reply {
        app,
        ancestors: &ctx.frame_ancestors,
        framed: relay_rules::is_iframe_request(req.headers()),
    };
    let path = req.uri().path().to_string();
    if path == OPEN_PATH {
        return open(ctx, &req, app);
    }
    if relay_rules::is_reserved(&path) {
        return page(StatusCode::NOT_FOUND, Notice::Missing, app);
    }
    let now = Instant::now();
    let Some((_, session)) = open_session_quiet(&ctx.auth, req.headers(), now) else {
        return page(StatusCode::UNAUTHORIZED, Notice::Locked, app);
    };
    let Some(target) = ctx.relay.target(&session, ctx.slot) else {
        return page(StatusCode::NOT_FOUND, Notice::NoTarget, app);
    };
    *last.lock().unwrap_or_else(|e| e.into_inner()) = Some((session, target.clone()));
    let server = match target {
        Target::Folder(folder) => {
            return relay_files::respond(req.method(), &path, &folder, &ctx.app_roots, &ctx.frame_ancestors).await;
        }
        Target::Server(s) => s,
    };
    if !ctx.port_allowed(server.port).await {
        return page(StatusCode::FORBIDDEN, Notice::Refused, app);
    }
    let websocket = relay_rules::wants_websocket(req.method(), req.headers());
    let downstream_upgrade = websocket.then(|| hyper::upgrade::on(&mut req));
    forward(ctx, req, session, server, &origin, downstream_upgrade, halt, app).await
}

/// `GET /.aynx-relay/open?t=<표>` — 표를 쓰고 그 세션의 대상으로 적은 뒤 처음 경로로 보낸다.
fn open(ctx: &Ctx, req: &Request<Incoming>, app: &Reply) -> Response<Body> {
    if req.method() != Method::GET {
        let mut r = plain(StatusCode::METHOD_NOT_ALLOWED);
        r.headers_mut().insert(header::ALLOW, HeaderValue::from_static("GET"));
        return r;
    }
    let now = Instant::now();
    let Some((device, session)) = open_session_quiet(&ctx.auth, req.headers(), now) else {
        return page(StatusCode::UNAUTHORIZED, Notice::Locked, app);
    };
    let Some(ticket) = super::static_files::query_param(req.uri().query(), "t") else {
        return page(StatusCode::GONE, Notice::Expired, app);
    };
    let Some((target, path)) = ctx.relay.take(&ticket, &session, ctx.slot, now) else {
        return page(StatusCode::GONE, Notice::Expired, app);
    };
    // 갈 곳을 못 만들면 대상을 적지 않는다(빈 302 로 표만 바뀌지 않게).
    let Ok(location) = HeaderValue::from_str(&relay_rules::encode_non_ascii(&path)) else {
        return page(StatusCode::BAD_REQUEST, Notice::Missing, app);
    };
    let changed = ctx.relay.set_target(&session, ctx.slot, target.clone());
    let mut r = Response::new(Either::Right(Full::new(Bytes::new())));
    *r.status_mut() = StatusCode::FOUND;
    let h = r.headers_mut();
    h.insert(header::LOCATION, location);
    if changed {
        // 쿠키는 넣지 않는다 — 관문 쿠키가 지워진다.
        h.insert("clear-site-data", HeaderValue::from_static("\"cache\", \"storage\""));
        let name = ctx.auth.lock().device_name(&device);
        super::activity::record_with(super::activity::Kind::RelayOpened, &device, &name, &target.label());
    }
    no_store(h);
    r
}

#[allow(clippy::too_many_arguments)]
async fn forward(
    ctx: &Ctx,
    req: Request<Incoming>,
    session: [u8; 32],
    target: Server,
    relay_origin: &str,
    downstream_upgrade: Option<hyper::upgrade::OnUpgrade>,
    halt: watch::Receiver<bool>,
    app: &Reply<'_>,
) -> Response<Body> {
    let websocket = downstream_upgrade.is_some();
    let tunnel = if websocket {
        match Arc::clone(&ctx.tunnels).try_acquire_owned() {
            Ok(p) => Some(p),
            Err(_) => return plain(StatusCode::SERVICE_UNAVAILABLE),
        }
    } else {
        None
    };
    let (parts, body) = req.into_parts();
    let path = parts.uri.path_and_query().map_or("/", |p| p.as_str()).to_string();
    let mut up = Request::new(body);
    *up.method_mut() = parts.method;
    *up.version_mut() = Version::HTTP_11;
    let Ok(uri) = path.parse() else {
        return plain(StatusCode::BAD_REQUEST);
    };
    *up.uri_mut() = uri;
    *up.headers_mut() = relay_rules::upstream_headers(&parts.headers, &target, relay_origin, websocket);

    let Some(stream) = connect(ctx, &target).await else {
        return page(StatusCode::BAD_GATEWAY, Notice::Unreachable, app);
    };
    let Ok((mut sender, conn)) = hyper::client::conn::http1::Builder::new()
        .max_buf_size(MAX_HEAD_BYTES)
        .handshake::<_, Incoming>(TokioIo::new(stream))
        .await
    else {
        return page(StatusCode::BAD_GATEWAY, Notice::Unreachable, app);
    };
    tokio::spawn(async move {
        let _ = conn.with_upgrades().await;
    });
    let mut resp = match tokio::time::timeout(RESPONSE_HEAD_TIMEOUT, sender.send_request(up)).await {
        Ok(Ok(r)) => r,
        _ => return page(StatusCode::BAD_GATEWAY, Notice::Unreachable, app),
    };
    let upgraded = websocket && resp.status() == StatusCode::SWITCHING_PROTOCOLS;
    let headers = relay_rules::downstream_headers(resp.headers(), &target, relay_origin, &ctx.frame_ancestors, upgraded);
    if upgraded {
        if let (Some(down), Some(permit)) = (downstream_upgrade, tunnel) {
            let up_upgrade = hyper::upgrade::on(&mut resp);
            let auth = Arc::clone(&ctx.auth);
            let relay = Arc::clone(&ctx.relay);
            let target = Target::Server(target.clone());
            let every = ctx.check_every;
            let slot = ctx.slot;
            tokio::spawn(async move {
                let _permit = permit;
                let (Ok(down), Ok(up)) = tokio::join!(down, up_upgrade) else {
                    return;
                };
                pipe(TokioIo::new(down), TokioIo::new(up), auth, relay, (session, slot, target), every, halt).await;
            });
        }
        let mut r = Response::new(Either::Right(Full::new(Bytes::new())));
        *r.status_mut() = StatusCode::SWITCHING_PROTOCOLS;
        *r.headers_mut() = headers;
        return r;
    }
    let status = resp.status();
    let mut r = Response::new(Either::Left(Either::Left(resp.into_body())));
    *r.status_mut() = status;
    *r.headers_mut() = headers;
    r
}

/// 지난번에 붙은 주소가 있으면 그쪽 먼저, 실패하면(또는 처음이면) 모든 주소를 함께 시도해 먼저 붙는 쪽 — Windows 는 듣지 않는 루프백 포트에
/// 붙을 때 거절을 약 2초 되풀이한다(vite 가 `[::1]` 에만 듣는 흔한 경우에 요청마다 그만큼 늦지 않게).
async fn connect(ctx: &Ctx, target: &Server) -> Option<TcpStream> {
    let remembered = ctx.preferred.lock().unwrap_or_else(|e| e.into_inner()).get(target).copied();
    if let Some(addr) = remembered {
        if let Ok(Ok(s)) = tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect(addr)).await {
            return Some(s);
        }
    }
    let (stream, addr) = race(target.addrs()).await?;
    ctx.preferred.lock().unwrap_or_else(|e| e.into_inner()).insert(target.clone(), addr);
    Some(stream)
}

/// 먼저 붙는 주소 하나(남은 시도는 `JoinSet` 이 버려질 때 멈춘다).
pub(crate) async fn race(addrs: Vec<SocketAddr>) -> Option<(TcpStream, SocketAddr)> {
    let mut tries = tokio::task::JoinSet::new();
    for addr in addrs {
        tries.spawn(async move {
            match tokio::time::timeout(CONNECT_TIMEOUT, TcpStream::connect(addr)).await {
                Ok(Ok(s)) => Some((s, addr)),
                _ => None,
            }
        });
    }
    while let Some(done) = tries.join_next().await {
        if let Ok(Some(won)) = done {
            return Some(won);
        }
    }
    None
}

/// 업그레이드된 두 끝의 바이트를 그대로 옮긴다. 멈춤 · 세션 끝 · 대상 바뀜이면 끊는다.
async fn pipe<A, B>(
    mut down: A,
    mut up: B,
    auth: Arc<Auth>,
    relay: Arc<Relay>,
    (session, slot, target): ([u8; 32], Slot, Target),
    every: Duration,
    mut halt: watch::Receiver<bool>,
) where
    A: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
    B: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin,
{
    let mut check = tokio::time::interval(every);
    check.tick().await;
    let copy = tokio::io::copy_bidirectional(&mut down, &mut up);
    tokio::pin!(copy);
    loop {
        tokio::select! {
            _ = copy.as_mut() => break,
            changed = halt.changed() => {
                if changed.is_err() || *halt.borrow() {
                    break;
                }
            }
            _ = check.tick() => {
                let alive = auth.lock().session_alive(&session, Instant::now());
                if !alive || relay.target(&session, slot).as_ref() != Some(&target) {
                    break;
                }
            }
        }
    }
}

// ── 응답 ──

pub(super) fn no_store(h: &mut HeaderMap) {
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
}

fn plain(status: StatusCode) -> Response<Body> {
    let mut r = Response::new(Either::Right(Full::new(Bytes::new())));
    *r.status_mut() = status;
    no_store(r.headers_mut());
    r
}

#[derive(Debug, Clone, Copy)]
enum Notice {
    /// 열림 단계가 아니다.
    Locked,
    /// 표가 없거나 · 끝났거나 · 다른 세션의 것.
    Expired,
    NoTarget,
    Refused,
    Unreachable,
    Missing,
}

/// 안내 쪽을 그리는 데 드는 값.
struct Reply<'a> {
    /// "앱으로" 링크.
    app: String,
    ancestors: &'a HeaderValue,
    /// 틀 안이면 링크를 뺀다.
    framed: bool,
}

/// 관문의 페어링 · 잠금 해제 쪽은 여기서 그리지 않는다 — 앱으로 가는 링크 하나(틀 밖에서만).
fn page(status: StatusCode, notice: Notice, reply: &Reply) -> Response<Body> {
    let (title, body) = match notice {
        Notice::Locked => (
            tr!(ko: "잠겨 있습니다", en: "Locked"),
            tr!(ko: "Aynx 원격 창을 열고 잠금을 푼 뒤 다시 여세요.", en: "Open the Aynx remote client, unlock it, then open this again."),
        ),
        Notice::Expired => (
            tr!(ko: "링크가 끝났습니다", en: "This link has expired"),
            tr!(ko: "원격 창에서 로컬 서버를 다시 여세요.", en: "Open the local server again from the remote client."),
        ),
        Notice::NoTarget => (
            tr!(ko: "연 로컬 서버가 없습니다", en: "No local server is open"),
            tr!(ko: "원격 창에서 로컬 서버를 여세요.", en: "Open a local server from the remote client."),
        ),
        Notice::Refused => (
            tr!(ko: "열 수 없는 포트입니다", en: "This port cannot be opened"),
            tr!(ko: "Aynx 가 쓰는 포트는 열지 않습니다.", en: "Ports that Aynx itself uses are not opened."),
        ),
        Notice::Unreachable => (
            tr!(ko: "로컬 서버에 닿지 못했습니다", en: "Could not reach the local server"),
            tr!(ko: "메인 PC 에서 서버가 돌고 있는지 보세요.", en: "Check that the server is running on the main PC."),
        ),
        Notice::Missing => (tr!(ko: "없는 경로입니다", en: "Not found"), String::new()),
    };
    let link = if reply.framed {
        String::new()
    } else {
        format!(
            "<p><a href=\"{}\">{}</a></p>",
            reply.app,
            tr!(ko: "Aynx 원격 창으로", en: "Go to the Aynx remote client")
        )
    };
    let lang = match crate::i18n::lang() {
        crate::i18n::Lang::Ko => "ko",
        crate::i18n::Lang::En => "en",
    };
    let html = format!(
        "<!doctype html>\n<html lang=\"{lang}\"><head><meta charset=\"utf-8\">\
<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"robots\" content=\"noindex\">\
<title>Aynx</title></head><body><h1>{title}</h1><p>{body}</p>{link}</body></html>\n"
    );
    let mut r = Response::new(Either::Right(Full::new(Bytes::from(html))));
    *r.status_mut() = status;
    let h = r.headers_mut();
    h.insert(header::CONTENT_TYPE, HeaderValue::from_static("text/html; charset=utf-8"));
    // 틀 정책은 따로 한 줄 — 두 머리의 교집합이다.
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'none'; base-uri 'none'; form-action 'none'"));
    h.append(header::CONTENT_SECURITY_POLICY, reply.ancestors.clone());
    no_store(h);
    r
}

// ── 앱 포트 ──

/// 관문 포트(두 인스턴스 기본값 포함) · 중계 자리 넷의 포트(두 인스턴스) · 세션 서버 포트 · 그 포트를 듣는 프로세스가 앱(GUI · GUI 의 직계
/// 자식 = 웹뷰 · 세션 서버 — SSH 포트 포워드도 세션 서버가 듣는다 · 다른 Aynx 인스턴스와 그 자식)이면 거절한다. 블로킹(OS 표 읽기).
pub(crate) fn check_app_port(port: u16, gateway_port: u16) -> Result<(), String> {
    let (server_pid, server_ports) = crate::server::client::loopback_ports();
    let mut fixed = app_fixed_ports(gateway_port);
    fixed.extend(server_ports);
    let me = std::process::id();
    let my_image = crate::server::os::own_image();
    let owners = listener_owners(port);
    let is_app = |o: &Owner| {
        relay_rules::is_app_owner(o, me, server_pid)
            || my_image
                .as_deref()
                .is_some_and(|mine| crate::server::os::image_path(o.pid).is_some_and(|theirs| crate::server::os::same_exe(mine, &theirs)))
    };
    match relay_rules::port_refusal(port, &fixed, owners.as_deref(), is_app) {
        None => Ok(()),
        Some(refusal) => Err(refusal.message(port)),
    }
}

/// 듣는 프로세스를 보지 않고도 거절하는 앱 포트 — 관문(이 설정 · 두 인스턴스 기본값)과 두 인스턴스의 중계 자리 넷.
pub(crate) fn app_fixed_ports(gateway_port: u16) -> Vec<u16> {
    use crate::instance::{relay_ports, remote_port};
    let mut fixed = vec![gateway_port, remote_port(false), remote_port(true)];
    fixed.extend(relay_ports(false));
    fixed.extend(relay_ports(true));
    fixed
}

/// 그 TCP 포트에서 듣는 프로세스들(부모 pid 포함). `None` = 이 OS 에서는 모른다 — 부르는 쪽이 닫히는 쪽으로 다룬다.
///
/// - Windows: `GetExtendedTcpTable`(IPv4 · IPv6 듣는 표) + ToolHelp 스냅숏의 부모.
/// - Linux · macOS: 미구현 스텁.
pub(crate) fn listener_owners(port: u16) -> Option<Vec<Owner>> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, ERROR_INSUFFICIENT_BUFFER, INVALID_HANDLE_VALUE, NO_ERROR};
        use windows_sys::Win32::NetworkManagement::IpHelper::{
            GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCP6TABLE_OWNER_PID, MIB_TCPROW_OWNER_PID, MIB_TCPTABLE_OWNER_PID,
            TCP_TABLE_OWNER_PID_LISTENER,
        };
        use windows_sys::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
        };
        const AF_INET: u32 = 2;
        const AF_INET6: u32 = 23;

        /// 8바이트 정렬 버퍼 — 표 구조체를 그 자리에서 읽는다.
        fn table(af: u32) -> Option<Vec<u64>> {
            let mut size: u32 = 0;
            let mut buf: Vec<u64> = Vec::new();
            for _ in 0..4 {
                let ptr = if buf.is_empty() { std::ptr::null_mut() } else { buf.as_mut_ptr().cast() };
                // SAFETY: `ptr` 는 null(크기 묻기) 또는 `size` 바이트 이상인 버퍼다.
                let r = unsafe { GetExtendedTcpTable(ptr, &mut size, 0, af, TCP_TABLE_OWNER_PID_LISTENER, 0) };
                if r == NO_ERROR && !buf.is_empty() {
                    return Some(buf);
                }
                if r != ERROR_INSUFFICIENT_BUFFER && r != NO_ERROR {
                    return None;
                }
                buf = vec![0u64; (size as usize).div_ceil(8) + 1];
                size = (buf.len() * 8) as u32;
            }
            None
        }

        fn port_of(raw: u32) -> u16 {
            u16::from_be((raw & 0xFFFF) as u16)
        }

        let mut pids: Vec<u32> = Vec::new();
        let v4 = table(AF_INET)?;
        // SAFETY: 성공한 표 — `dwNumEntries` 와 그 수만큼의 행이 버퍼 안에 있다(아래에서 길이를 다시 잰다).
        unsafe {
            let t = v4.as_ptr().cast::<MIB_TCPTABLE_OWNER_PID>();
            let n = (*t).dwNumEntries as usize;
            let rows = std::ptr::addr_of!((*t).table).cast::<MIB_TCPROW_OWNER_PID>();
            let fits = (rows as usize - t as usize) + n * std::mem::size_of::<MIB_TCPROW_OWNER_PID>() <= v4.len() * 8;
            if !fits {
                return None;
            }
            for row in std::slice::from_raw_parts(rows, n) {
                if port_of(row.dwLocalPort) == port {
                    pids.push(row.dwOwningPid);
                }
            }
        }
        let v6 = table(AF_INET6)?;
        // SAFETY: 위와 같다.
        unsafe {
            let t = v6.as_ptr().cast::<MIB_TCP6TABLE_OWNER_PID>();
            let n = (*t).dwNumEntries as usize;
            let rows = std::ptr::addr_of!((*t).table).cast::<MIB_TCP6ROW_OWNER_PID>();
            let fits = (rows as usize - t as usize) + n * std::mem::size_of::<MIB_TCP6ROW_OWNER_PID>() <= v6.len() * 8;
            if !fits {
                return None;
            }
            for row in std::slice::from_raw_parts(rows, n) {
                if port_of(row.dwLocalPort) == port {
                    pids.push(row.dwOwningPid);
                }
            }
        }
        pids.sort_unstable();
        pids.dedup();
        if pids.is_empty() {
            return Some(Vec::new());
        }
        // pid → (부모, 실행 파일 이름) — 주인과 그 부모의 이름을 함께 본다.
        let mut procs: std::collections::HashMap<u32, (u32, String)> = std::collections::HashMap::new();
        // SAFETY: 스냅숏 핸들은 이 안에서 닫는다 · 구조체 크기를 채운 뒤 넘긴다.
        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE {
                return None;
            }
            let mut e: PROCESSENTRY32W = std::mem::zeroed();
            e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
            let mut ok = Process32FirstW(snap, &mut e);
            while ok != 0 {
                let len = e.szExeFile.iter().position(|&c| c == 0).unwrap_or(e.szExeFile.len());
                procs.insert(e.th32ProcessID, (e.th32ParentProcessID, String::from_utf16_lossy(&e.szExeFile[..len])));
                ok = Process32NextW(snap, &mut e);
            }
            CloseHandle(snap);
        }
        let owners = pids
            .iter()
            .map(|&pid| {
                let (ppid, image) = procs.get(&pid).cloned().unwrap_or_default();
                let parent_image = procs.get(&ppid).map(|(_, n)| n.clone()).unwrap_or_default();
                Owner { pid, ppid, image, parent_image }
            })
            .collect();
        Some(owners)
    }
    #[cfg(not(windows))]
    {
        let _ = port;
        None
    }
}

// ── 수명 · 상태 ──

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayStatus {
    /// `[remote] relay` — 메인 PC 에서 켰는가.
    pub enabled: bool,
    /// 지금 쓸 수 있는가(자리 0 의 리스너가 돈다).
    pub listening: bool,
    /// 자리 0 의 tailnet 쪽 포트.
    pub public_port: u16,
    /// 자리 0 의 127.0.0.1 포트.
    pub port: u16,
    /// 자리 넷(번호 순).
    pub slots: Vec<RelaySlotStatus>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelaySlotStatus {
    pub public_port: u16,
    pub port: u16,
    pub listening: bool,
    /// 표를 낼 수 있는 자리인가 — 리스너가 돌고 serve 가 우리 것(자리 0 · 이름 없는 개발 루프백은 리스너만 본다).
    pub ready: bool,
}

impl Default for RelayStatus {
    fn default() -> Self {
        RelayStatus {
            enabled: false,
            listening: false,
            public_port: Slot::FIRST.public_port(),
            port: Slot::FIRST.loopback_port(),
            slots: Slot::ALL
                .into_iter()
                .map(|s| RelaySlotStatus { public_port: s.public_port(), port: s.loopback_port(), listening: false, ready: false })
                .collect(),
            error: None,
        }
    }
}

impl RelayStatus {
    /// 표를 낼 수 있는 자리(번호 순).
    fn ready_slots(&self) -> Vec<Slot> {
        Slot::ALL.into_iter().filter(|s| self.slots.get(s.index()).is_some_and(|x| x.ready)).collect()
    }
}

/// 자리 0 은 지금까지처럼 리스너만 본다(serve 어긋남은 설정 줄이 알린다). 자리 1~3 은 이름이 있으면 serve 도 우리 것이어야 한다.
pub(crate) fn slot_ready(slot: Slot, listening: bool, named: bool, served: bool) -> bool {
    listening && (slot == Slot::FIRST || !named || served)
}

/// 한 번 읽은 serve 설정으로 본 자리 하나 — Funnel 이 그 리스너 포트를 내보내는가 · 그 공개 포트의 serve 가 우리 것인가.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Probe {
    pub funnel: bool,
    pub served: bool,
}

/// `json` = `tailscale funnel|serve status --json`(없으면 모름 — 열되 serve 는 우리 것이 아닌 것으로). `ports` = 자리 순서의 리스너 포트.
pub(crate) fn probe_from(json: Option<&str>, ports: [u16; SLOTS]) -> [Probe; SLOTS] {
    Slot::ALL.map(|slot| {
        let port = ports[slot.index()];
        let Some(json) = json else { return Probe::default() };
        Probe {
            funnel: super::funnel::port_is_funneled(json, port) == Ok(true),
            served: super::serve::serve_state_at(json, Public::Relay(slot), port) == Ok(ServeState::Ours),
        }
    })
}

/// 읽기만 한다(`tailscale serve` 를 바꾸지 않는다) — 넷을 CLI 한 번으로.
async fn probe() -> [Probe; SLOTS] {
    let ports = crate::instance::relay_ports(crate::instance::DEV);
    tokio::task::spawn_blocking(move || {
        let json = super::funnel::tailscale_binary().and_then(|bin| {
            super::funnel::run_status(&bin, &["funnel", "status", "--json"])
                .or_else(|_| super::funnel::run_status(&bin, &["serve", "status", "--json"]))
                .ok()
        });
        probe_from(json.as_deref(), ports)
    })
    .await
    .unwrap_or_default()
}

/// 리스너를 띄울 조건 — 관문이 돌고 있을 때의 그 이름 · 관문 포트.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Wanted {
    host: Option<String>,
    gateway_port: u16,
}

#[derive(Clone)]
pub(super) struct RelayHandle {
    pub(super) inner: Arc<Mutex<super::Inner>>,
    pub(super) generation: u64,
}

impl RelayHandle {
    fn update(&self, stopped: bool, f: impl FnOnce(&mut RelayStatus)) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if inner.relay_generation != self.generation {
            return;
        }
        f(&mut inner.status.relay);
        if stopped {
            inner.relay_stop = None;
        }
    }

    /// 이 회차가 아직 지금 회차일 때만 표 · 대상을 지운다 — 회차 번호를 보는 잠금 안에서 지워, 다음 회차가 막 낸 표를 지우지 않는다.
    pub(super) fn clear_if_current(&self, relay: &Relay) {
        let inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        if inner.relay_generation == self.generation {
            relay.clear();
        }
    }
}

/// `super::apply` 가 관문 뒤에 부른다. 관문을 다시 열었으면(`gateway_restarted`) 중계도 다시 연다 — 옛 관문의 멈춤 신호를 들고 있으므로.
pub(super) fn apply(gateway: &super::Gateway, inner: &mut super::Inner, relay_on: bool, gateway_restarted: bool) {
    let want = match (&inner.applied, inner.stop.as_ref()) {
        (Some(c), Some(_)) if relay_on && c.enabled && super::config_error(c, crate::instance::DEV).is_none() => Some(Wanted {
            host: c.host.clone(),
            gateway_port: c.port,
        }),
        _ => None,
    };
    let running = inner.relay_stop.is_some();
    if running && !gateway_restarted && inner.relay_applied == want {
        inner.status.relay.enabled = relay_on;
        return;
    }
    if let Some(stop) = inner.relay_stop.take() {
        let _ = stop.send(true);
    }
    // 회차가 바뀌는 이 자리에서 지운다(옛 회차는 끝날 때 회차 번호를 보고 지우지 않는다).
    inner.relay_generation += 1;
    inner.relay_applied = want.clone();
    gateway.relay.clear();
    let mut status = RelayStatus {
        enabled: relay_on,
        ..RelayStatus::default()
    };
    let Some(want) = want else {
        if relay_on {
            status.error = Some(tr!(
                ko: "원격 접속이 꺼져 있거나 열리지 않아 로컬 서버 보기를 멈췄습니다",
                en: "Local server view is stopped: remote access is off or did not open"
            ));
        }
        inner.status.relay = status;
        return;
    };
    inner.status.relay = status;
    let Some(gw) = inner.stop.as_ref().map(|s| s.subscribe()) else {
        return;
    };
    let (stop, stopped) = watch::channel(false);
    inner.relay_stop = Some(stop);
    let handle = RelayHandle {
        inner: Arc::clone(&gateway.inner),
        generation: inner.relay_generation,
    };
    let auth = Arc::clone(&gateway.auth);
    let relay = Arc::clone(&gateway.relay);
    tauri::async_runtime::spawn(run(handle, want, auth, relay, stopped, gw));
}


/// 도는 자리 하나.
struct Running {
    halt: watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

impl Running {
    async fn stop(self) {
        let _ = self.halt.send(true);
        let _ = self.task.await;
    }
}

/// 앞 회차 리스너가 막 닫히는 중일 수 있어 잠깐 되풀이한다.
async fn bind(port: u16, stopped: &watch::Receiver<bool>) -> std::io::Result<TcpListener> {
    let mut tries = 0;
    loop {
        match TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, port))).await {
            Ok(l) => return Ok(l),
            Err(_) if tries + 1 < BIND_TRIES && !*stopped.borrow() => {
                tries += 1;
                tokio::time::sleep(Duration::from_millis(100)).await;
            }
            Err(e) => return Err(e),
        }
    }
}

/// 자리 하나의 리스너 — 판정은 [`handle`] 한 벌이고 자리만 다르다.
fn start(slot: Slot, listener: TcpListener, want: &Wanted, auth: &Arc<Auth>, relay: &Arc<Relay>) -> Running {
    let port = slot.loopback_port();
    let ctx = Arc::new(Ctx::new(
        Arc::clone(auth),
        Arc::clone(relay),
        slot,
        Allowed {
            host: want.host.clone(),
            port,
            loopback: crate::instance::DEV,
        },
        want.gateway_port,
        want.host.as_ref().map(|h| format!("https://{h}/")),
        format!("http://127.0.0.1:{}/", want.gateway_port),
        app_guard(want.gateway_port),
    ));
    let (halt, halted) = watch::channel(false);
    Running {
        halt,
        task: tokio::spawn(serve(listener, ctx, halted)),
    }
}

fn report(handle: &RelayHandle, running: &[Option<Running>; SLOTS], probes: &[Probe; SLOTS], named: bool) {
    handle.update(false, |s| {
        for slot in Slot::ALL {
            let i = slot.index();
            let listening = running[i].is_some();
            if let Some(x) = s.slots.get_mut(i) {
                x.listening = listening;
                x.ready = slot_ready(slot, listening, named, probes[i].served);
            }
        }
        s.listening = running[0].is_some();
        s.error = None;
    });
}

async fn run(
    handle: RelayHandle,
    want: Wanted,
    auth: Arc<Auth>,
    relay: Arc<Relay>,
    mut stopped: watch::Receiver<bool>,
    mut gateway: watch::Receiver<bool>,
) {
    let named = want.host.is_some();
    let first_port = Slot::FIRST.loopback_port();
    let fail = |error: String| {
        eprintln!("[aynx] 로컬 서버 보기: {error}");
        handle.update(true, |s| {
            s.listening = false;
            for x in &mut s.slots {
                x.listening = false;
                x.ready = false;
            }
            s.error = Some(error);
        });
    };
    let mut probes = probe().await;
    if probes[0].funnel {
        fail(funnel_on_error(first_port));
        return;
    }
    let mut running: [Option<Running>; SLOTS] = Default::default();
    for slot in Slot::ALL {
        // 자리 1~3 은 최선 — Funnel 이 내보내거나 묶지 못하면 그 자리만 건너뛴다.
        if slot != Slot::FIRST && probes[slot.index()].funnel {
            continue;
        }
        let port = slot.loopback_port();
        match bind(port, &stopped).await {
            Ok(listener) => running[slot.index()] = Some(start(slot, listener, &want, &auth, &relay)),
            Err(e) if slot == Slot::FIRST => {
                fail(tr!(ko: "127.0.0.1:{port} 에 묶지 못했습니다: {e}", en: "Could not bind 127.0.0.1:{port}: {e}", port = port, e = e));
                return;
            }
            Err(e) => eprintln!("[aynx] 로컬 서버 보기: 127.0.0.1:{port} 은 건너뜀 — {e}"),
        }
    }
    report(&handle, &running, &probes, named);
    let mut recheck = tokio::time::interval(FUNNEL_RECHECK);
    recheck.tick().await;
    let mut failed = false;
    loop {
        tokio::select! {
            changed = stopped.changed() => {
                if changed.is_err() || *stopped.borrow() {
                    break;
                }
            }
            changed = gateway.changed() => {
                if changed.is_err() || *gateway.borrow() {
                    break;
                }
            }
            _ = recheck.tick() => {
                probes = probe().await;
                if probes[0].funnel {
                    fail(funnel_on_error(first_port));
                    failed = true;
                    break;
                }
                for slot in Slot::ALL.into_iter().skip(1) {
                    if probes[slot.index()].funnel {
                        if let Some(r) = running[slot.index()].take() {
                            eprintln!("[aynx] 로컬 서버 보기: {}", funnel_on_error(slot.loopback_port()));
                            r.stop().await;
                        }
                    }
                }
                report(&handle, &running, &probes, named);
                let now = Instant::now();
                relay.retain_sessions(|k| auth.lock().session_alive(k, now));
            }
        }
    }
    for r in running.into_iter().flatten() {
        r.stop().await;
    }
    handle.clear_if_current(&relay);
    if !failed {
        handle.update(true, |s| {
            s.listening = false;
            for x in &mut s.slots {
                x.listening = false;
                x.ready = false;
            }
        });
    }
}

fn app_guard(gateway_port: u16) -> PortGuard {
    Arc::new(move |port| check_app_port(port, gateway_port))
}

fn funnel_on_error(port: u16) -> String {
    tr!(
        ko: "Tailscale Funnel 이 중계 포트({port})를 공개 인터넷에 내보내고 있어 로컬 서버 보기를 닫았습니다. Funnel 을 끄고 serve 만 쓰세요.",
        en: "Local server view closed: Tailscale Funnel exposes the relay port ({port}) to the public internet. Turn funnel off and use serve only.",
        port = port
    )
}

// ── 명령 ──

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayTicket {
    /// 원격 브라우저가 열 주소(1회용 · [`TICKET_TTL`]) — 그 자리의 출처.
    pub url: String,
    /// `localhost:5173` · 로컬 html 의 경로 — 화면 표시용.
    pub target: String,
    /// 고른 자리의 tailnet 포트(8443–8446) — 원격 창의 틀 장부가 자리를 가르는 열쇠.
    pub public_port: u16,
    /// 갈아 끼운 자리에 있던 대상(화면 표시용 글자).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub displaced: Option<String>,
}

/// 자리의 여는 주소 앞부분 — 이름이 있으면 tailnet 쪽, 없으면(개발 루프백) 그 자리의 리스너.
fn slot_base(host: Option<&str>, slot: Slot) -> String {
    match host {
        Some(h) => format!("https://{h}:{}", slot.public_port()),
        None => format!("http://127.0.0.1:{}", slot.loopback_port()),
    }
}

/// 원격 허용(`deny.rs`) — 그 원격 창 자신의 세션에만 묶인 1회용 표. 메인 PC 창에서는 뜻이 없어 거절한다. 자리는 이미 선 것 가운데서
/// 고른다(serve 를 부르지 않는다).
/// `url` = 루프백 http, 또는 메인 PC 의 로컬 html(`file:///C:/…/x.html` — 그 파일이 든 폴더가 대상 · `relay_files.rs`).
#[tauri::command]
pub async fn remote_relay_ticket(webview: tauri::Webview, state: tauri::State<'_, super::Gateway>, url: String) -> Result<RelayTicket, String> {
    let Some(session) = super::bridge::session_of(webview.label()) else {
        return Err(tr!(
            ko: "원격 창에서만 쓰는 기능입니다. 메인 PC 에서는 브라우저로 바로 여세요.",
            en: "This is for the remote client only. On the main PC, open the address in a browser directly."
        ));
    };
    let reason = |e: String| crate::errors::with_reason(crate::errors::RELAY_TARGET, e);
    // 로컬 html 은 꺼짐을 먼저 알린다 — 원격 창이 그 답으로 문서 타일로 돌아선다(파일 확인은 그 뒤).
    let server = if crate::web_tile::local_page(url.trim()) {
        None
    } else {
        Some(relay_rules::parse_target(&url).map_err(|e| reason(e.message()))?)
    };
    let (host, gateway_port) = {
        let inner = state.inner.lock().unwrap_or_else(|e| e.into_inner());
        match (&inner.relay_applied, inner.status.relay.listening) {
            (Some(w), true) => (w.host.clone(), w.gateway_port),
            _ => {
                return Err(crate::errors::with_reason(
                    crate::errors::RELAY_OFF,
                    tr!(
                        ko: "로컬 서버 보기가 꺼져 있습니다. 메인 PC 의 설정 › 원격 접속에서 켜세요.",
                        en: "Local server view is off. Turn it on in Settings › Remote access on the main PC."
                    ),
                ))
            }
        }
    };
    let (target, path) = match server {
        Some((server, path)) => {
            let port = server.port;
            tauri::async_runtime::spawn_blocking(move || check_app_port(port, gateway_port))
                .await
                .map_err(|e| e.to_string())?
                .map_err(|e| crate::errors::with_reason(crate::errors::RELAY_APP_PORT, e))?;
            (Target::Server(server), path)
        }
        None => {
            let (folder, path) = tauri::async_runtime::spawn_blocking(move || relay_files::folder_target(&url, &relay_files::app_roots()))
                .await
                .map_err(|e| e.to_string())?
                .map_err(|e| reason(e.message()))?;
            (Target::Folder(folder), path)
        }
    };
    let now = Instant::now();
    if !state.auth.lock().session_alive(&session, now) {
        return Err(crate::errors::with_reason(
            crate::errors::SESSION_GONE,
            tr!(ko: "원격 세션이 끝났습니다", en: "The remote session has ended"),
        ));
    }
    // 자리는 표를 내는 그 순간의 상태로 — 위의 블로킹 확인 사이에 자리가 내려갔을 수 있다.
    let up = state.inner.lock().unwrap_or_else(|e| e.into_inner()).status.relay.ready_slots();
    let authority = target.label();
    let issued = state
        .relay
        .issue(&session, target, path, &up, now)
        .ok_or_else(|| tr!(ko: "표를 만들지 못했습니다", en: "Could not create the link"))?;
    Ok(RelayTicket {
        url: format!("{}{OPEN_PATH}?t={}", slot_base(host.as_deref(), issued.slot), issued.ticket.as_str()),
        target: authority,
        public_port: issued.slot.public_port(),
        displaced: issued.displaced.map(|t| t.label()),
    })
}
