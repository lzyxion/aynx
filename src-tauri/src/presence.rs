//! 메인 PC 의 자리 비움 판정 — 메신저 알림(`messenger_send` · AI 타일 알림)과 폰 알림 길(`remote/alerts.rs`)이 이 판정 하나를 지난다.
//!
//! - 사실은 메인 PC 창이 알린다(마지막 입력 · 가림막 — [`presence_input`] · [`presence_veil`]). 원격 창은 거절한다(`deny::HOME_ONLY` + 여기서 한 번 더).
//!   값은 메모리에만 둔다.
//! - 메인 PC 창이 하나도 없으면(트레이) 자리 비움이다 — 세션 서버 쪽 전송(`operations::notify` · `server/ai.rs`)의 "창 없음" 과 같은 뜻.
//! - 메인 PC 창이 있으면 원격 창이 부른 `messenger_send` 는 건너뛴다([`remote_defers`]). 같은 사건이 두 통 나가지 않게.

use std::collections::HashSet;
use std::sync::{LazyLock, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use tauri::AppHandle;

use crate::settings::MessengerPrefs;

/// `[messenger] away_after_min` 을 안 정했을 때. 프런트 `messenger-notify.ts` 의 `DEFAULT_MESSENGER_AWAY_AFTER_MIN` 과 같은 값(두 쪽 시험이 못 박는다).
pub(crate) const DEFAULT_AWAY_AFTER_MIN: u32 = 5;
/// `[messenger] when` 에서 "늘 보냄" 인 값. 그 밖(안 정함 · 모르는 값)은 프런트 `DEFAULT_MESSENGER_WHEN`(`away`)처럼 자리 비움일 때만.
pub(crate) const WHEN_ALWAYS: &str = "always";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Facts {
    pub home_windows: usize,
    pub veiled: bool,
    pub idle: Duration,
}

/// 순수.
pub(crate) fn away(prefs: &MessengerPrefs, f: Facts) -> bool {
    if f.home_windows == 0 || f.veiled {
        return true;
    }
    let min = prefs.away_after_min.unwrap_or(DEFAULT_AWAY_AFTER_MIN);
    min > 0 && f.idle >= Duration::from_secs(u64::from(min) * 60)
}

/// 순수 — 전송 조건(`[messenger] when` · `away_after_min`)만. 종류 스위치는 부르는 쪽이 본다.
pub(crate) fn send_now(prefs: &MessengerPrefs, f: Facts) -> bool {
    prefs.when.as_deref() == Some(WHEN_ALWAYS) || away(prefs, f)
}

/// 순수 — 원격 창의 메신저 전송을 건너뛸지. 원격 창은 메인 PC 창의 거울이라 같은 사건을 받으므로, 메인 PC 창이 있으면 그 창이 보낸다.
pub(crate) fn remote_defers(remote: bool, f: Facts) -> bool {
    remote && f.home_windows > 0
}

struct State {
    last_input: Instant,
    /// 가림막이 걸렸다고 알린 메인 PC 창 label.
    veiled: HashSet<String>,
}

/// 창이 아무것도 알리기 전에는 앱이 뜬 시각이 마지막 입력이다(프런트 `idle-lock` 의 모듈 시각과 같은 뜻).
static STATE: LazyLock<Mutex<State>> = LazyLock::new(|| Mutex::new(State { last_input: Instant::now(), veiled: HashSet::new() }));
static APP: OnceLock<AppHandle> = OnceLock::new();

fn state() -> MutexGuard<'static, State> {
    STATE.lock().unwrap_or_else(|e| e.into_inner())
}

pub(crate) fn install(app: &AppHandle) {
    LazyLock::force(&STATE);
    let _ = APP.set(app.clone());
}

/// 창이 부서졌다(GUI `lib.rs` 의 창 파괴 처리).
pub(crate) fn forget_window(label: &str) {
    state().veiled.remove(label);
}

/// 지금의 사실. 앱 핸들이 없으면(시험 · 설치 전) 창 0개로 본다.
pub(crate) fn facts() -> Facts {
    let home_windows = APP.get().map_or(0, |app| crate::remote::home_windows(app).len());
    let st = state();
    Facts { home_windows, veiled: !st.veiled.is_empty(), idle: st.last_input.elapsed() }
}

/// 설정 파일을 읽는다(블로킹은 따로 돌린다). 읽지 못하면 보내지 않는다.
pub(crate) async fn send_now_live() -> bool {
    match tauri::async_runtime::spawn_blocking(crate::settings::messenger_prefs).await {
        Ok(prefs) => send_now(&prefs, facts()),
        Err(_) => false,
    }
}

fn home_only(window: &tauri::Window) -> Result<(), String> {
    if crate::remote::is_remote_label(window.label()) {
        return Err("[presence-home-only] only home windows report presence".into());
    }
    Ok(())
}

/// 메인 PC 창의 사람 입력(창이 30초에 한 번쯤 — `idle-lock.svelte.ts`).
#[tauri::command]
pub async fn presence_input(window: tauri::Window) -> Result<(), String> {
    home_only(&window)?;
    state().last_input = Instant::now();
    Ok(())
}

/// 그 창의 가림막이 걸림 · 걷힘(바뀔 때마다 · 창이 뜰 때 한 번).
#[tauri::command]
pub async fn presence_veil(window: tauri::Window, veiled: bool) -> Result<(), String> {
    home_only(&window)?;
    let mut st = state();
    if veiled {
        st.veiled.insert(window.label().to_string());
    } else {
        st.veiled.remove(window.label());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const HERE: Facts = Facts { home_windows: 1, veiled: false, idle: Duration::ZERO };

    fn prefs(when: Option<&str>, away_after_min: Option<u32>) -> MessengerPrefs {
        MessengerPrefs { when: when.map(str::to_string), away_after_min, ..Default::default() }
    }

    /// 프런트 `messenger-notify.test.ts` 의 "기본값" 시험과 같은 값이어야 한다.
    #[test]
    fn defaults_match_the_front() {
        assert_eq!(DEFAULT_AWAY_AFTER_MIN, 5);
        assert_eq!(WHEN_ALWAYS, "always");
    }

    #[test]
    fn no_window_or_veil_is_away() {
        let p = prefs(None, None);
        assert!(!away(&p, HERE));
        assert!(away(&p, Facts { home_windows: 0, ..HERE }), "창 없음(트레이)");
        assert!(away(&p, Facts { veiled: true, ..HERE }), "가림막");
        assert!(away(&prefs(None, Some(0)), Facts { veiled: true, ..HERE }), "0 분이어도 가림막은 본다");
    }

    #[test]
    fn idle_clock_counts_from_the_limit() {
        let at = |secs| Facts { idle: Duration::from_secs(secs), ..HERE };
        let p = prefs(None, None);
        assert!(!away(&p, at(5 * 60 - 1)));
        assert!(away(&p, at(5 * 60)), "넘거나 같으면");
        assert!(away(&prefs(None, Some(1)), at(60)));
        assert!(!away(&prefs(None, Some(0)), at(10 * 3600)), "0 분 = 입력 시계를 보지 않는다");
    }

    #[test]
    fn always_sends_and_unknown_when_is_away() {
        assert!(send_now(&prefs(Some("always"), None), HERE));
        assert!(!send_now(&prefs(Some("away"), None), HERE));
        assert!(!send_now(&prefs(Some("sometimes"), None), HERE), "모르는 값 = away");
        assert!(!send_now(&prefs(None, None), HERE));
        assert!(send_now(&prefs(None, None), Facts { home_windows: 0, ..HERE }));
    }

    #[test]
    fn remote_window_defers_to_home_windows() {
        assert!(remote_defers(true, HERE), "원격 + 메인 PC 창 있음 = 건너뜀");
        assert!(!remote_defers(true, Facts { home_windows: 0, ..HERE }), "원격 + 창 0개(트레이) = 보냄");
        assert!(!remote_defers(false, HERE), "메인 PC 창 = 보냄");
    }

    #[test]
    fn facts_live_in_memory_per_window() {
        state().veiled.insert("aux-test".into());
        assert!(facts().veiled);
        forget_window("aux-test");
        assert!(!facts().veiled);
        assert_eq!(facts().home_windows, 0, "앱 핸들이 없으면 창 0개");
    }
}
