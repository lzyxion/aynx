//! **Tailscale 연결** — 설정 › 원격 접속의 [연결] · [serve 끄기](관문 · tailnet 443), 그리고 "로컬 서버 보기" 켜기 · 끄기(중계 자리 넷 ·
//! tailnet 8443–8446).
//!
//! 불변식(두 갈래 모두):
//! - **메인 PC 전용**이다(`deny.rs` 의 `HOME_ONLY` — 원격 창에서는 여섯 명령 모두 거절). 원격 창의 표 청하기는 이미 걸린 자리 가운데서
//!   고를 뿐 serve 를 부르지 않는다.
//! - **실행 인자는 고정이고 포트 숫자(`u16`) 하나만 끼운다** — tailnet 쪽 포트는 [`Public`] 의 443 · 8443–8446 뿐이고(중계 자리는 형이 막는다),
//!   프런트 문자열은 인자에 닿지 않는다(`replace` 는 판정 대상과 견주기만 한다).
//! - **Funnel 길이 없다** — Funnel 을 켜는 인자가 없고, 그 공개 포트나 이 포트가 Funnel 로 나가 있으면 확인으로도 덮지 않고 거절한다.
//! - **남의 443 · 8443 은 사람이 확인해야 덮는다** — 확인한 대상과 지금 대상이 다르면 다시 묻는다. 중계의 8444–8446 은 묻지 않고 비었을 때만
//!   걸고 남의 것이면 건너뛴다. serve 끄기는 우리 포트일 때만.
//! - 저장은 serve 가 우리 포트를 가리키는 것을 **확인한 뒤에만** 하고, 디스크의 설정에서 그 칸만 바꾼다(관문 = `[remote]` · 중계 = `relay`).
//! - 관문 토글과 serve 는 따로다 — [serve 끄기] 는 `[remote]` 를 안 바꾸고, 토글은 serve 를 안 건드린다. 중계는 켜기 · 끄기가 serve 와 짝이다
//!   (끄기는 serve 를 못 거둬도 리스너는 멈춘다).

use std::path::Path;
use std::time::Duration;

use serde_json::Value;
use tauri::AppHandle;

use super::funnel::{self, config_funnels, targets_port, CliExit, CliRun};
use super::relay_rules::Slot;
use crate::i18n::tr;

/// tailnet 에서 serve 가 꺼져 있으면 CLI 가 활성화 주소를 찍고 기다린다 — 그래서 시한 뒤에도 부분 출력을 본다.
const SERVE_TIMEOUT: Duration = Duration::from_secs(15);

/// tailnet 쪽 HTTPS 포트 — 443 · 8443–8446 밖의 값은 인자에 들어가지 않는다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Public {
    /// 관문(443).
    Gateway,
    /// "로컬 서버 보기" 중계 자리(8443 + 자리 번호).
    Relay(Slot),
}

impl Public {
    pub(crate) const fn https(self) -> u16 {
        match self {
            Public::Gateway => 443,
            Public::Relay(slot) => slot.public_port(),
        }
    }

    const fn flag(self) -> &'static str {
        match self {
            Public::Gateway => "--https=443",
            Public::Relay(slot) => match slot.index() {
                0 => "--https=8443",
                1 => "--https=8444",
                2 => "--https=8445",
                _ => "--https=8446",
            },
        }
    }

    const fn off_args(self) -> [&'static str; 3] {
        ["serve", self.flag(), "off"]
    }
}

#[cfg(test)]
const SERVE_OFF_ARGS: [&str; 3] = Public::Gateway.off_args();

#[cfg(test)]
fn serve_on_args(port: u16) -> [String; 4] {
    serve_on_args_at(Public::Gateway, port)
}

fn serve_on_args_at(public: Public, port: u16) -> [String; 4] {
    [
        "serve".to_string(),
        "--bg".to_string(),
        public.flag().to_string(),
        format!("http://127.0.0.1:{port}"),
    ]
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ServeState {
    /// 그 공개 포트(443 · 8443–8446) 또는 이 포트가 공개 인터넷에 나가 있다.
    Funnel443,
    Ours,
    Other { target: String },
    None,
}

/// 관문(443) 판정.
#[cfg(test)]
pub(crate) fn serve_state(json: &str, port: u16) -> Result<ServeState, String> {
    serve_state_at(json, Public::Gateway, port)
}

pub(crate) fn serve_state_at(json: &str, public: Public, port: u16) -> Result<ServeState, String> {
    let json = json.trim();
    if json.is_empty() {
        return Ok(ServeState::None);
    }
    let https = public.https();
    let cfg: Value = serde_json::from_str(json).map_err(|e| e.to_string())?;
    if funnels_at(&cfg, https, 0) || config_funnels(&cfg, port, 0) {
        return Ok(ServeState::Funnel443);
    }
    let roots: Vec<&Value> = webs_at(&cfg, https).filter_map(|web| web.get("Handlers")?.get("/")).collect();
    let ours = roots
        .iter()
        .any(|h| h.get("Proxy").and_then(Value::as_str).is_some_and(|p| targets_port(p, port)));
    if ours {
        return Ok(ServeState::Ours);
    }
    let other = roots
        .first()
        .map(|h| handler_label(h))
        .or_else(|| tcp_forward_at(&cfg, https))
        .or_else(|| foreground_at(&cfg, https, 0));
    Ok(other.map_or(ServeState::None, |target| ServeState::Other { target }))
}

/// `Foreground` 안도 본다(`config_funnels` 와 같은 깊이 제한).
fn funnels_at(cfg: &Value, https: u16, depth: u8) -> bool {
    if depth > 4 {
        return false;
    }
    let suffix = format!(":{https}");
    let here = cfg
        .get("AllowFunnel")
        .and_then(Value::as_object)
        .is_some_and(|m| m.iter().any(|(k, on)| k.ends_with(&suffix) && on.as_bool() == Some(true)));
    here || foregrounds(cfg).any(|inner| funnels_at(inner, https, depth + 1))
}

fn foregrounds(cfg: &Value) -> impl Iterator<Item = &Value> {
    cfg.get("Foreground").and_then(Value::as_object).into_iter().flat_map(|m| m.values())
}

fn webs_at(cfg: &Value, https: u16) -> impl Iterator<Item = &Value> {
    let suffix = format!(":{https}");
    cfg.get("Web")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .filter(move |(k, _)| k.ends_with(&suffix))
        .map(|(_, web)| web)
}

fn tcp_forward_at(cfg: &Value, https: u16) -> Option<String> {
    cfg.get("TCP")?.get(https.to_string())?.get("TCPForward")?.as_str().map(str::to_string)
}

fn foreground_at(cfg: &Value, https: u16, depth: u8) -> Option<String> {
    if depth > 4 {
        return None;
    }
    foregrounds(cfg).find_map(|inner| {
        let web = webs_at(inner, https)
            .filter_map(|web| web.get("Handlers")?.as_object()?.values().next())
            .map(handler_label)
            .next();
        web.or_else(|| tcp_forward_at(inner, https))
            .or_else(|| inner.get("TCP")?.get(https.to_string()).map(|_| "(foreground)".to_string()))
            .or_else(|| foreground_at(inner, https, depth + 1))
    })
}

fn handler_label(handler: &Value) -> String {
    let text = |key: &str| handler.get(key).and_then(Value::as_str).filter(|s| !s.is_empty());
    if let Some(proxy) = text("Proxy") {
        proxy.to_string()
    } else if let Some(path) = text("Path") {
        path.to_string()
    } else if text("Text").is_some() {
        "(text)".to_string()
    } else {
        "(other)".to_string()
    }
}

/// `https://login.tailscale.com/` 로 시작하는 토큰만 받는다 — 다른 도메인은 버린다.
pub(crate) fn admin_url(text: &str) -> Option<String> {
    const PREFIX: &str = "https://login.tailscale.com/";
    text.split_whitespace()
        .map(|t| t.trim_start_matches(['(', '<', '[', '"', '\'']))
        .map(|t| t.trim_end_matches(['.', ',', ';', ':', '!', '?', ')', '>', ']', '"', '\'']))
        .find(|t| t.starts_with(PREFIX))
        .map(str::to_string)
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ServeOutcome {
    Connected {
        host: String,
        url: String,
    },
    /// 사람이 이 `target` 을 `replace` 로 돌려줘야 덮는다.
    Confirm {
        target: String,
    },
    Admin {
        message: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        url: Option<String>,
    },
}

#[derive(Debug, PartialEq, Eq)]
enum Plan {
    SaveOnly,
    Run,
    Confirm(String),
    RefuseFunnel,
}

fn plan(state: &ServeState, replace: Option<&str>) -> Plan {
    match state {
        ServeState::Funnel443 => Plan::RefuseFunnel,
        ServeState::Ours => Plan::SaveOnly,
        ServeState::None => Plan::Run,
        ServeState::Other { target } if replace == Some(target.as_str()) => Plan::Run,
        ServeState::Other { target } => Plan::Confirm(target.clone()),
    }
}

fn first_line(run: &CliRun) -> Option<String> {
    run.stderr
        .lines()
        .chain(run.stdout.lines())
        .map(str::trim)
        .find(|l| !l.is_empty())
        .map(str::to_string)
}

fn admin_with_url(url: String) -> ServeOutcome {
    ServeOutcome::Admin {
        message: tr!(
            ko: "이 tailnet 에서 serve 또는 HTTPS 인증서가 꺼져 있습니다.",
            en: "Serve or HTTPS certificates are off on this tailnet."
        ),
        url: Some(url),
    }
}

fn classify_failure(run: &CliRun) -> Result<ServeOutcome, String> {
    if let Some(url) = admin_url(&format!("{}\n{}", run.stdout, run.stderr)) {
        return Ok(admin_with_url(url));
    }
    let line = first_line(run);
    let lower = line.as_deref().unwrap_or("").to_ascii_lowercase();
    if run.exit == CliExit::TimedOut || lower.contains("https") || lower.contains("not enabled") {
        let message = line.unwrap_or_else(|| {
            tr!(
                ko: "tailscale serve 가 시간 안에 끝나지 않았습니다. 관리 화면에서 serve 와 HTTPS 를 켰는지 보세요.",
                en: "tailscale serve did not finish in time. Check that serve and HTTPS are on in the admin console."
            )
        });
        return Ok(ServeOutcome::Admin { message, url: None });
    }
    let line = line.unwrap_or_else(|| "exit".to_string());
    Err(tr!(
        ko: "tailscale serve 가 실패했습니다: {line}",
        en: "tailscale serve failed: {line}",
        line = line
    ))
}

fn no_cli() -> String {
    tr!(
        ko: "tailscale CLI 를 찾지 못했습니다 — Tailscale 을 설치했는지 보세요",
        en: "Could not find the tailscale CLI — is Tailscale installed?"
    )
}

fn resolve_port(port: Option<u16>) -> u16 {
    port.filter(|p| *p != 0).unwrap_or(crate::instance::remote_port(crate::instance::DEV))
}

fn read_state(bin: &Path, public: Public, port: u16) -> Result<ServeState, String> {
    let json = funnel::run_status(bin, &["serve", "status", "--json"]).map_err(|e| {
        tr!(
            ko: "tailscale serve 상태를 읽지 못했습니다(tailscale 이 꺼져 있나요?): {e}",
            en: "Could not read the tailscale serve status (is tailscale running?): {e}",
            e = e
        )
    })?;
    serve_state_at(&json, public, port).map_err(|e| {
        tr!(
            ko: "tailscale serve 상태를 해석하지 못했습니다: {e}",
            en: "Could not parse the tailscale serve status: {e}",
            e = e
        )
    })
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct ServeStatus {
    /// `none` · `ours` · `other` · `funnel` · `unknown`
    pub state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
}

fn status_of(state: Result<ServeState, String>) -> ServeStatus {
    let (state, target) = match state {
        Ok(ServeState::None) => ("none", None),
        Ok(ServeState::Ours) => ("ours", None),
        Ok(ServeState::Other { target }) => ("other", Some(target)),
        Ok(ServeState::Funnel443) => ("funnel", None),
        Err(_) => ("unknown", None),
    };
    ServeStatus { state, target }
}

/// serve 가 `public` 에서 이 포트를 가리키게 한다. `Ok(None)` = 이제 우리 것(저장해도 된다), `Ok(Some)` = 사람에게 돌려줄 답.
fn ensure_serve(bin: &Path, public: Public, port: u16, replace: Option<&str>) -> Result<Option<ServeOutcome>, String> {
    let https = public.https();
    match plan(&read_state(bin, public, port)?, replace) {
        Plan::RefuseFunnel => Err(tr!(
            ko: "{https} 또는 이 포트가 Funnel 로 공개 인터넷에 나가 있어 연결하지 않았습니다. Funnel 을 끈 뒤 다시 시도하세요.",
            en: "Not connected: port {https} or this port is exposed to the public internet through Funnel. Turn Funnel off and try again.",
            https = https
        )),
        Plan::Confirm(target) => Ok(Some(ServeOutcome::Confirm { target })),
        Plan::SaveOnly => Ok(None),
        Plan::Run => {
            let args = serve_on_args_at(public, port);
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            let run = funnel::run_capture(bin, &args, SERVE_TIMEOUT)?;
            if run.exit != CliExit::Success {
                return classify_failure(&run).map(Some);
            }
            if read_state(bin, public, port)? != ServeState::Ours {
                if let Some(url) = admin_url(&format!("{}\n{}", run.stdout, run.stderr)) {
                    return Ok(Some(admin_with_url(url)));
                }
                return Err(tr!(
                    ko: "tailscale serve 를 걸었지만 {https} 이 이 앱을 가리키지 않습니다",
                    en: "tailscale serve ran, but {https} does not point at this app",
                    https = https
                ));
            }
            Ok(None)
        }
    }
}

fn connect_blocking(app: &AppHandle, port_arg: Option<u16>, replace: Option<String>) -> Result<ServeOutcome, String> {
    let port = resolve_port(port_arg);
    let host = funnel::detect_host()?;
    let bin = funnel::tailscale_binary().ok_or_else(no_cli)?;
    if let Some(answer) = ensure_serve(&bin, Public::Gateway, port, replace.as_deref())? {
        return Ok(answer);
    }
    crate::settings::set_remote_connected(&host, port_arg)?;
    super::sync(app);
    let url = format!("https://{host}/");
    Ok(ServeOutcome::Connected { host, url })
}

fn off_blocking(port_arg: Option<u16>) -> Result<(), String> {
    let port = resolve_port(port_arg);
    let bin = funnel::tailscale_binary().ok_or_else(no_cli)?;
    if read_state(&bin, Public::Gateway, port)? != ServeState::Ours {
        return Err(tr!(
            ko: "443 이 이 앱을 가리키지 않아 아무것도 바꾸지 않았습니다",
            en: "443 does not point at this app, so nothing was changed"
        ));
    }
    serve_off(&bin, Public::Gateway)
}

fn serve_off(bin: &Path, public: Public) -> Result<(), String> {
    let run = funnel::run_capture(bin, &public.off_args(), SERVE_TIMEOUT)?;
    if run.exit == CliExit::Success {
        return Ok(());
    }
    let line = first_line(&run).unwrap_or_else(|| "exit".to_string());
    Err(tr!(
        ko: "tailscale serve 를 끄지 못했습니다: {line}",
        en: "Could not turn off tailscale serve: {line}",
        line = line
    ))
}

// ── 로컬 서버 보기(중계 자리 넷 · 8443–8446) ──

/// 자리 1~3 을 켤 때 — 사람에게 묻지 않는다.
#[derive(Debug, PartialEq, Eq)]
enum Extra {
    Run,
    Keep,
    /// 남의 것 · Funnel — 그 자리는 이번에 쓰지 않는다.
    Skip,
}

fn extra_plan(state: &ServeState) -> Extra {
    match state {
        ServeState::None => Extra::Run,
        ServeState::Ours => Extra::Keep,
        ServeState::Other { .. } | ServeState::Funnel443 => Extra::Skip,
    }
}

/// 자리 1~3 하나를 최선으로 건다 — 우리 것이 되었으면(이미였으면) 참. 실패는 그 자리를 건너뛸 뿐 켜기를 막지 않는다.
fn ensure_extra(bin: &Path, slot: Slot) -> bool {
    let public = Public::Relay(slot);
    let port = slot.loopback_port();
    match read_state(bin, public, port).map(|s| extra_plan(&s)) {
        Ok(Extra::Keep) => true,
        Ok(Extra::Skip) | Err(_) => false,
        Ok(Extra::Run) => {
            let args = serve_on_args_at(public, port);
            let args: Vec<&str> = args.iter().map(String::as_str).collect();
            matches!(funnel::run_capture(bin, &args, SERVE_TIMEOUT), Ok(run) if run.exit == CliExit::Success)
                && read_state(bin, public, port) == Ok(ServeState::Ours)
        }
    }
}

/// 관문이 켜져 있어야 켠다(중계를 지나는 것은 관문의 열린 세션뿐). 자리 0(8443)은 관문과 같은 확인을 거치고, 서면 자리 1~3 을 최선으로 건다.
/// 개발 빌드에서 이름이 없으면 serve 없이 루프백 시험용으로만 켠다.
fn relay_connect_blocking(app: &AppHandle, replace: Option<String>) -> Result<ServeOutcome, String> {
    let cfg = super::Config::from_prefs(&crate::settings::remote_prefs(), crate::instance::DEV);
    if !cfg.enabled {
        return Err(tr!(
            ko: "원격 접속을 먼저 켜세요. 로컬 서버 보기는 열린 원격 기기만 씁니다.",
            en: "Turn on remote access first. Only unlocked remote devices can use local server view."
        ));
    }
    if let Some(error) = super::config_error(&cfg, crate::instance::DEV) {
        return Err(error);
    }
    let first = Slot::FIRST;
    let port = first.loopback_port();
    let (host, url) = match cfg.host {
        Some(host) => {
            let bin = funnel::tailscale_binary().ok_or_else(no_cli)?;
            if let Some(answer) = ensure_serve(&bin, Public::Relay(first), port, replace.as_deref())? {
                return Ok(answer);
            }
            for slot in Slot::ALL.into_iter().skip(1) {
                if !ensure_extra(&bin, slot) {
                    eprintln!("[aynx] 로컬 서버 보기: {} 은 건너뜀(남의 것 · Funnel · 실패)", slot.public_port());
                }
            }
            let url = format!("https://{host}:{}/", first.public_port());
            (host, url)
        }
        None => (String::new(), format!("http://127.0.0.1:{port}/")),
    };
    crate::settings::set_remote_relay(true)?;
    super::sync(app);
    Ok(ServeOutcome::Connected { host, url })
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayOff {
    /// 8443(자리 0) serve 를 어떻게 했나 — `off`(거뒀다) · `none` · `other`(남의 것 — 그대로) · `funnel`(그대로) · `unknown`(CLI 없음 · 못 읽음) ·
    /// `failed`. 자리 1~3 은 우리 것만 거두고 답에 싣지 않는다(못 거두면 기록만 — 리스너가 멈춰 그 serve 는 닿을 곳이 없다).
    pub serve: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

/// 그 자리의 serve 를 우리 것일 때만 거둔다.
fn relay_off_at(bin: &Path, slot: Slot) -> RelayOff {
    let public = Public::Relay(slot);
    match read_state(bin, public, slot.loopback_port()) {
        Ok(ServeState::Ours) => match serve_off(bin, public) {
            Ok(()) => RelayOff { serve: "off", message: None },
            Err(e) => RelayOff { serve: "failed", message: Some(e) },
        },
        Ok(ServeState::None) => RelayOff { serve: "none", message: None },
        Ok(ServeState::Other { .. }) => RelayOff { serve: "other", message: None },
        Ok(ServeState::Funnel443) => RelayOff { serve: "funnel", message: None },
        Err(e) => RelayOff { serve: "unknown", message: Some(e) },
    }
}

/// serve 를 못 거둬도 칸은 끄고 리스너는 멈춘다 — 끄기가 serve 에 막히지 않게.
fn relay_off_blocking(app: &AppHandle) -> Result<RelayOff, String> {
    let serve = match funnel::tailscale_binary() {
        None => RelayOff { serve: "unknown", message: Some(no_cli()) },
        Some(bin) => {
            for slot in Slot::ALL.into_iter().skip(1) {
                if let RelayOff { serve: "failed", message } = relay_off_at(&bin, slot) {
                    eprintln!("[aynx] 로컬 서버 보기: {} serve 를 거두지 못함 — {}", slot.public_port(), message.unwrap_or_default());
                }
            }
            relay_off_at(&bin, Slot::FIRST)
        }
    };
    crate::settings::set_remote_relay(false)?;
    super::sync(app);
    Ok(serve)
}

/// **메인 PC 전용**(`deny.rs`).
#[tauri::command]
pub async fn remote_serve_status(port: Option<u16>) -> Result<ServeStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let port = resolve_port(port);
        status_of(
            funnel::tailscale_binary()
                .ok_or_else(no_cli)
                .and_then(|bin| read_state(&bin, Public::Gateway, port)),
        )
    })
    .await
    .map_err(|e| e.to_string())
}

/// **메인 PC 전용**(`deny.rs`). 8443(자리 0)이 중계 리스너를 가리키는가 — 자리 1~3 은 중계 상태(`RelayStatus::slots`)가 알린다.
#[tauri::command]
pub async fn remote_relay_serve_status() -> Result<ServeStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        status_of(
            funnel::tailscale_binary()
                .ok_or_else(no_cli)
                .and_then(|bin| read_state(&bin, Public::Relay(Slot::FIRST), Slot::FIRST.loopback_port())),
        )
    })
    .await
    .map_err(|e| e.to_string())
}

/// **메인 PC 전용**(`deny.rs`). serve 8443 걸기(+ 8444–8446 최선) → 확인 뒤 `[remote] relay` 저장 → 리스너 시작. `replace` 는 [`remote_serve_connect`] 와 같다.
#[tauri::command]
pub async fn remote_relay_connect(app: AppHandle, replace: Option<String>) -> Result<ServeOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || relay_connect_blocking(&app, replace))
        .await
        .map_err(|e| e.to_string())?
}

/// **메인 PC 전용**(`deny.rs`). serve 8443–8446 거둠(우리 것일 때만) → 칸 끔 → 리스너 멈춤.
#[tauri::command]
pub async fn remote_relay_off(app: AppHandle) -> Result<RelayOff, String> {
    tauri::async_runtime::spawn_blocking(move || relay_off_blocking(&app))
        .await
        .map_err(|e| e.to_string())?
}

/// **메인 PC 전용**(`deny.rs`).
#[tauri::command]
pub async fn remote_serve_connect(app: AppHandle, port: Option<u16>, replace: Option<String>) -> Result<ServeOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || connect_blocking(&app, port, replace))
        .await
        .map_err(|e| e.to_string())?
}

/// **메인 PC 전용**(`deny.rs`).
#[tauri::command]
pub async fn remote_serve_off(port: Option<u16>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || off_blocking(port))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const MEASURED: &str = r#"{"TCP":{"443":{"HTTPS":true}},"Web":{"mypc.tail1234.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47821"}}}}}"#;
    const RELAY0: Public = Public::Relay(Slot::FIRST);

    fn run(exit: CliExit, stdout: &str, stderr: &str) -> CliRun {
        CliRun {
            stdout: stdout.to_string(),
            stderr: stderr.to_string(),
            exit,
        }
    }

    #[test]
    fn measured_json_is_ours_only_for_that_port() {
        assert_eq!(serve_state(MEASURED, 47821), Ok(ServeState::Ours));
        assert_eq!(
            serve_state(MEASURED, 47822),
            Ok(ServeState::Other { target: "http://127.0.0.1:47821".to_string() })
        );
    }

    #[test]
    fn empty_outputs_are_none() {
        for empty in ["", "  \n", "{}", "null"] {
            assert_eq!(serve_state(empty, 47821), Ok(ServeState::None), "{empty:?}");
        }
        assert!(serve_state("not json", 47821).is_err());
    }

    #[test]
    fn other_targets_are_named() {
        let proxy = r#"{"Web":{"a.b.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}"#;
        assert_eq!(serve_state(proxy, 47821), Ok(ServeState::Other { target: "http://127.0.0.1:3000".to_string() }));
        let text = r#"{"Web":{"a.b.ts.net:443":{"Handlers":{"/":{"Text":"hello"}}}}}"#;
        assert_eq!(serve_state(text, 47821), Ok(ServeState::Other { target: "(text)".to_string() }));
        let path = r#"{"Web":{"a.b.ts.net:443":{"Handlers":{"/":{"Path":"C:/www"}}}}}"#;
        assert_eq!(serve_state(path, 47821), Ok(ServeState::Other { target: "C:/www".to_string() }));
        let tcp = r#"{"TCP":{"443":{"TCPForward":"127.0.0.1:47821"}}}"#;
        assert_eq!(serve_state(tcp, 47821), Ok(ServeState::Other { target: "127.0.0.1:47821".to_string() }));
    }

    #[test]
    fn funnel_refuses_even_if_it_points_elsewhere() {
        let other = r#"{"AllowFunnel":{"a.b.ts.net:443":true},"Web":{"a.b.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}"#;
        assert_eq!(serve_state(other, 47821), Ok(ServeState::Funnel443));
        let off = r#"{"AllowFunnel":{"a.b.ts.net:443":false},"Web":{"a.b.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47821"}}}}}"#;
        assert_eq!(serve_state(off, 47821), Ok(ServeState::Ours));
        let port8443 = r#"{"AllowFunnel":{"a.b.ts.net:8443":true},"Web":{"a.b.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47821"}}}}}"#;
        assert_eq!(serve_state(port8443, 47821), Ok(ServeState::Funnel443));
        let fg = r#"{"Foreground":{"s1":{"AllowFunnel":{"a.b.ts.net:443":true}}}}"#;
        assert_eq!(serve_state(fg, 47821), Ok(ServeState::Funnel443));
    }

    #[test]
    fn foreground_holding_443_is_other() {
        let web = r#"{"Foreground":{"s1":{"Web":{"a.b.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47821"}}}}}}}"#;
        assert_eq!(serve_state(web, 47821), Ok(ServeState::Other { target: "http://127.0.0.1:47821".to_string() }));
        let tcp = r#"{"Foreground":{"s1":{"TCP":{"443":{"HTTPS":true}}}}}"#;
        assert_eq!(serve_state(tcp, 47821), Ok(ServeState::Other { target: "(foreground)".to_string() }));
        let elsewhere = r#"{"Foreground":{"s1":{"TCP":{"8443":{"HTTPS":true}}}}}"#;
        assert_eq!(serve_state(elsewhere, 47821), Ok(ServeState::None));
    }

    #[test]
    fn other_paths_and_ports_are_not_overwritten() {
        let foo = r#"{"TCP":{"443":{"HTTPS":true}},"Web":{"a.b.ts.net:443":{"Handlers":{"/foo":{"Proxy":"http://127.0.0.1:3000"}}}}}"#;
        assert_eq!(serve_state(foo, 47821), Ok(ServeState::None));
        let port8443 = r#"{"Web":{"a.b.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:3000"}}}}}"#;
        assert_eq!(serve_state(port8443, 47821), Ok(ServeState::None));
    }

    #[test]
    fn proxy_forms_match_targets_port() {
        for proxy in ["http://localhost:47821", "http://127.0.0.1:47821/", "localhost:47821", "47821"] {
            let json = format!(r#"{{"Web":{{"a.b.ts.net:443":{{"Handlers":{{"/":{{"Proxy":"{proxy}"}}}}}}}}}}"#);
            assert!(targets_port(proxy, 47821), "{proxy}");
            assert_eq!(serve_state(&json, 47821), Ok(ServeState::Ours), "{proxy}");
        }
    }

    #[test]
    fn admin_url_takes_only_the_login_domain() {
        assert_eq!(
            admin_url("To enable, visit:\n\n   https://login.tailscale.com/f/serve?node=abc.\n"),
            Some("https://login.tailscale.com/f/serve?node=abc".to_string())
        );
        assert_eq!(
            admin_url("see (https://login.tailscale.com/admin/dns), then retry"),
            Some("https://login.tailscale.com/admin/dns".to_string())
        );
        assert_eq!(admin_url("visit https://login.tailscale.com.evil.example/f/serve"), None);
        assert_eq!(admin_url("visit https://evil.example/https://login.tailscale.com/"), None);
        assert_eq!(admin_url("http://login.tailscale.com/f/serve"), None);
        assert_eq!(admin_url("nothing here"), None);
    }

    #[test]
    fn plan_asks_again_when_the_target_changed() {
        let other = ServeState::Other { target: "http://127.0.0.1:3000".to_string() };
        assert_eq!(plan(&other, None), Plan::Confirm("http://127.0.0.1:3000".to_string()));
        assert_eq!(plan(&other, Some("http://127.0.0.1:4000")), Plan::Confirm("http://127.0.0.1:3000".to_string()));
        assert_eq!(plan(&other, Some("http://127.0.0.1:3000")), Plan::Run);
        assert_eq!(plan(&ServeState::None, None), Plan::Run);
        assert_eq!(plan(&ServeState::Ours, None), Plan::SaveOnly);
        assert_eq!(plan(&ServeState::Funnel443, Some("anything")), Plan::RefuseFunnel);
    }

    #[test]
    fn failures_are_classified() {
        let waiting = run(CliExit::TimedOut, "Serve is not enabled.\nhttps://login.tailscale.com/f/serve?node=x\n", "");
        assert!(matches!(
            classify_failure(&waiting),
            Ok(ServeOutcome::Admin { url: Some(u), .. }) if u == "https://login.tailscale.com/f/serve?node=x"
        ));
        let silent = run(CliExit::TimedOut, "", "");
        assert!(matches!(classify_failure(&silent), Ok(ServeOutcome::Admin { url: None, .. })));
        let https = run(CliExit::Failed, "", "HTTPS certificates are not available\nmore\n");
        assert_eq!(
            classify_failure(&https),
            Ok(ServeOutcome::Admin { message: "HTTPS certificates are not available".to_string(), url: None })
        );
        let other = run(CliExit::Failed, "", "Access denied\n");
        assert!(classify_failure(&other).unwrap_err().contains("Access denied"));
    }

    #[test]
    fn args_are_fixed_and_never_funnel() {
        assert_eq!(serve_on_args(47821), ["serve", "--bg", "--https=443", "http://127.0.0.1:47821"]);
        assert_eq!(SERVE_OFF_ARGS, ["serve", "--https=443", "off"]);
        for arg in serve_on_args(47821).iter().map(String::as_str).chain(SERVE_OFF_ARGS) {
            assert!(!arg.to_ascii_lowercase().contains("funnel"), "{arg}");
        }
    }

    /// 중계 자리 0 은 8443 만 본다 — 443 의 관문과 서로를 "남의 것" 으로 보지 않는다.
    #[test]
    fn relay_reads_only_8443() {
        let both = r#"{"TCP":{"443":{"HTTPS":true},"8443":{"HTTPS":true}},"Web":{
            "a.b.ts.net:443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47821"}}},
            "a.b.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47823"}}}}}"#;
        assert_eq!(serve_state_at(both, RELAY0, 47823), Ok(ServeState::Ours));
        assert_eq!(serve_state_at(both, Public::Gateway, 47821), Ok(ServeState::Ours));
        assert_eq!(serve_state(MEASURED, 47821), Ok(ServeState::Ours));
        assert_eq!(serve_state_at(MEASURED, RELAY0, 47823), Ok(ServeState::None), "443 만 걸린 상태");
        let vite = r#"{"Web":{"a.b.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:5173"}}}}}"#;
        assert_eq!(serve_state_at(vite, RELAY0, 47823), Ok(ServeState::Other { target: "http://127.0.0.1:5173".to_string() }));
        let tcp = r#"{"TCP":{"8443":{"TCPForward":"127.0.0.1:9000"}}}"#;
        assert_eq!(serve_state_at(tcp, RELAY0, 47823), Ok(ServeState::Other { target: "127.0.0.1:9000".to_string() }));
        let fg = r#"{"Foreground":{"s1":{"TCP":{"8443":{"HTTPS":true}}}}}"#;
        assert_eq!(serve_state_at(fg, RELAY0, 47823), Ok(ServeState::Other { target: "(foreground)".to_string() }));
        assert_eq!(serve_state_at(fg, Public::Gateway, 47821), Ok(ServeState::None));
    }

    #[test]
    fn relay_funnel_refuses() {
        let on = r#"{"AllowFunnel":{"a.b.ts.net:8443":true},"Web":{"a.b.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:5173"}}}}}"#;
        assert_eq!(serve_state_at(on, RELAY0, 47823), Ok(ServeState::Funnel443));
        assert_eq!(plan(&serve_state_at(on, RELAY0, 47823).unwrap(), Some("http://127.0.0.1:5173")), Plan::RefuseFunnel);
        // 다른 포트가 중계 리스너를 Funnel 로 내보내도 거절.
        let elsewhere = r#"{"AllowFunnel":{"a.b.ts.net:10000":true},"Web":{"a.b.ts.net:10000":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47823"}}}}}"#;
        assert_eq!(serve_state_at(elsewhere, RELAY0, 47823), Ok(ServeState::Funnel443));
        // 443 의 Funnel 은 중계 판정과 무관(관문이 따로 본다).
        let gw = r#"{"AllowFunnel":{"a.b.ts.net:443":true}}"#;
        assert_eq!(serve_state_at(gw, RELAY0, 47823), Ok(ServeState::None));
    }

    #[test]
    fn relay_args_are_fixed_and_never_funnel() {
        assert_eq!(serve_on_args_at(RELAY0, 47823), ["serve", "--bg", "--https=8443", "http://127.0.0.1:47823"]);
        assert_eq!(RELAY0.off_args(), ["serve", "--https=8443", "off"]);
        assert_eq!(RELAY0.https(), 8443);
        for arg in serve_on_args_at(RELAY0, 47823).iter().map(String::as_str).chain(RELAY0.off_args()) {
            assert!(!arg.to_ascii_lowercase().contains("funnel"), "{arg}");
        }
        assert_eq!(
            serde_json::to_value(RelayOff { serve: "off", message: None }).unwrap(),
            serde_json::json!({"serve": "off"})
        );
    }

    /// 자리마다 제 `--https=844x` 와 제 루프백 포트 — 고정 인자 넷 밖의 값은 없다.
    #[test]
    fn relay_slots_have_their_own_fixed_args() {
        let release = [47823, 47825, 47827, 47829];
        for (i, slot) in Slot::ALL.into_iter().enumerate() {
            let public = Public::Relay(slot);
            let https = 8443 + i as u16;
            assert_eq!(public.https(), https);
            assert_eq!(
                serve_on_args_at(public, release[i]),
                ["serve".to_string(), "--bg".to_string(), format!("--https={https}"), format!("http://127.0.0.1:{}", release[i])]
            );
            assert_eq!(public.off_args(), ["serve", format!("--https={https}").as_str(), "off"]);
            for arg in serve_on_args_at(public, release[i]).iter().map(String::as_str).chain(public.off_args()) {
                assert!(!arg.to_ascii_lowercase().contains("funnel"), "{arg}");
            }
        }
    }

    /// 자리마다 제 공개 포트만 본다 — 8444 에 우리 것이 걸려도 8443 판정은 그대로.
    #[test]
    fn relay_slots_read_only_their_own_port() {
        let json = r#"{"Web":{
            "a.b.ts.net:8443":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:5173"}}},
            "a.b.ts.net:8444":{"Handlers":{"/":{"Proxy":"http://127.0.0.1:47825"}}}},
            "AllowFunnel":{"a.b.ts.net:8446":true}}"#;
        let at = |i: usize, port: u16| serve_state_at(json, Public::Relay(Slot::new(i).unwrap()), port);
        assert_eq!(at(0, 47823), Ok(ServeState::Other { target: "http://127.0.0.1:5173".to_string() }));
        assert_eq!(at(1, 47825), Ok(ServeState::Ours));
        assert_eq!(at(2, 47827), Ok(ServeState::None));
        assert_eq!(at(3, 47829), Ok(ServeState::Funnel443));
    }

    /// 자리 0 은 관문과 같은 확인(위 시험들) · 자리 1~3 은 묻지 않는다 — 비었으면 걸고 · 우리 것이면 그대로 · 남의 것 · Funnel 은 건너뜀.
    #[test]
    fn extra_slots_never_ask() {
        assert_eq!(extra_plan(&ServeState::None), Extra::Run);
        assert_eq!(extra_plan(&ServeState::Ours), Extra::Keep);
        assert_eq!(extra_plan(&ServeState::Other { target: "http://127.0.0.1:3000".to_string() }), Extra::Skip);
        assert_eq!(extra_plan(&ServeState::Funnel443), Extra::Skip);
    }

    #[test]
    fn port_zero_or_none_means_instance_default() {
        let default = crate::instance::remote_port(crate::instance::DEV);
        assert_eq!(resolve_port(None), default);
        assert_eq!(resolve_port(Some(0)), default);
        assert_eq!(resolve_port(Some(50000)), 50000);
    }

    #[test]
    fn answers_serialize_as_the_front_expects() {
        let connected = ServeOutcome::Connected { host: "a.b.ts.net".to_string(), url: "https://a.b.ts.net/".to_string() };
        assert_eq!(
            serde_json::to_value(&connected).unwrap(),
            serde_json::json!({"kind": "connected", "host": "a.b.ts.net", "url": "https://a.b.ts.net/"})
        );
        let admin = ServeOutcome::Admin { message: "m".to_string(), url: None };
        assert_eq!(serde_json::to_value(&admin).unwrap(), serde_json::json!({"kind": "admin", "message": "m"}));
        assert_eq!(
            serde_json::to_value(status_of(Ok(ServeState::Other { target: "t".to_string() }))).unwrap(),
            serde_json::json!({"state": "other", "target": "t"})
        );
        assert_eq!(status_of(Err("x".to_string())).state, "unknown");
    }
}
