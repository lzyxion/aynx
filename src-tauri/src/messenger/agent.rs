//! AI 타일의 턴 완료 · 실패 · 권한 대기 메신저 알림. 창이 아니라 GUI Rust 가 폰 알림 길의 사건 입구(`remote/alerts.rs`)에서 보낸다.
//! 그래서 창 수와 상관없이(원격 창 · 트레이 포함) 사건 하나에 한 통이다. 보낼지 · 이름표 · 사건 글은 폰 알림과 같은 것을 쓴다.
//!
//! - 같은 타일 · 같은 종류는 [`COALESCE`] 안에 한 통이다([`Gate`]).
//! - 둘째 줄은 걸린 시간뿐이다.
//! - `stream` · `kind` 는 봇 몫에만 간다. 다리 턴의 같은 알림 건너뛰기와 권한 알림의 단추가 이 둘로 선다(실패도 `stop`).

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use crate::i18n::tr;
use crate::remote::alerts::Kind;
use crate::settings::MessengerPrefs;

use super::{ConversationRef, Grade, Message};

pub(crate) const COALESCE: Duration = Duration::from_secs(30);
const GATE_MAX: usize = 200;

/// 열쇠 = (스트림 또는 채팅 id, 종류).
#[derive(Default)]
pub(crate) struct Gate {
    last: HashMap<(String, Kind), Instant>,
}

impl Gate {
    pub(crate) fn admit(&mut self, tile: &str, kind: Kind, now: Instant) -> bool {
        let key = (tile.to_string(), kind);
        if self.last.get(&key).is_some_and(|at| now.saturating_duration_since(*at) < COALESCE) {
            return false;
        }
        self.last.insert(key, now);
        if self.last.len() > GATE_MAX {
            self.last.retain(|_, at| now.saturating_duration_since(*at) < COALESCE);
        }
        true
    }
}

static GATE: LazyLock<Mutex<Gate>> = LazyLock::new(Default::default);

/// 걸린 시간의 꼴 — 프런트 `finish-notify.ts` 의 `formatDuration` 과 같은 반올림이다.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Took {
    Under,
    /// 0.1초 단위
    Tenths(u64),
    MinSec(u64, u64),
    HourMin(u64, u64),
}

pub(crate) fn took(ms: u64) -> Took {
    let tenths = (ms + 50) / 100;
    if tenths == 0 {
        return Took::Under;
    }
    if tenths < 600 {
        return Took::Tenths(tenths);
    }
    let secs = (ms + 500) / 1000;
    if secs < 3600 {
        return Took::MinSec(secs / 60, secs % 60);
    }
    let mins = (ms + 30_000) / 60_000;
    Took::HourMin(mins / 60, mins % 60)
}

pub(crate) fn took_text(ms: u64) -> String {
    match took(ms) {
        Took::Under => tr!(ko: "0.1초 미만", en: "< 0.1s"),
        Took::Tenths(t) => {
            let n = format!("{}.{}", t / 10, t % 10);
            tr!(ko: "{n}초", en: "{n}s")
        }
        Took::MinSec(m, s) => {
            let s = format!("{s:02}");
            tr!(ko: "{m}분 {s}초", en: "{m}m {s}s")
        }
        Took::HourMin(h, m) => {
            let m = format!("{m:02}");
            tr!(ko: "{h}시간 {m}분", en: "{h}h {m}m")
        }
    }
}

pub(crate) fn grade(kind: Kind) -> Grade {
    match kind {
        Kind::Stop => Grade::Done,
        Kind::Failed => Grade::Failed,
        Kind::Permission | Kind::Plan => Grade::Action,
    }
}

/// 다리의 중복 거르기(`turns.owns`)는 `stop` · `permission` 만 안다.
pub(crate) fn wire(kind: Kind) -> &'static str {
    match kind {
        Kind::Permission => "permission",
        _ => "stop",
    }
}

/// 순수 — 한 통(작업안이면 `None`). `label` 은 폰 알림 제목과 같은 이름표다.
pub(crate) fn message(app: &str, label: String, kind: Kind, turn_ms: Option<u64>) -> Option<Message> {
    let event = crate::remote::alerts::agent_body(kind)?;
    let mut m = Message::plain(app, label, event).graded(Some(grade(kind)));
    m.second = turn_ms.filter(|ms| *ms > 0).map(took_text).unwrap_or_default();
    Some(m)
}

/// 대화의 가리킴(CLI 이름 · 대화 id) — 글자가 아니다. `Debug` 없음.
pub(crate) struct Convo {
    pub agent: String,
    pub id: String,
}

/// 켠 사람에게만 싣는다(`include_conversation`). `deliver` 도 보내는 순간 설정을 다시 본다.
fn conversation(prefs: &MessengerPrefs, convo: Option<Convo>, kind: Kind) -> Option<ConversationRef> {
    let c = convo.filter(|_| prefs.include_conversation != Some(false))?;
    Some(ConversationRef { agent: c.agent, id: c.id, event: wire(kind).to_string() })
}

/// 보낼지(종류 스위치 · 1분 · 전송 조건)는 부르는 쪽이 이미 봤다. 실패는 로그 한 줄이다.
pub(crate) async fn send(prefs: &MessengerPrefs, kind: Kind, stream: String, label: String, turn_ms: Option<u64>, convo: Option<Convo>) {
    if !GATE.lock().unwrap_or_else(|e| e.into_inner()).admit(&stream, kind, Instant::now()) {
        return;
    }
    let app = crate::instance::window_title(crate::instance::DEV);
    let Some(message) = message(app, label, kind, turn_ms) else {
        return;
    };
    let conversation = conversation(prefs, convo, kind);
    let channels = crate::operations::notify::channels(prefs);
    if let Err(e) = super::deliver(message, conversation, channels, None, Some(stream), Some(wire(kind).to_string())).await {
        eprintln!("[messenger] AI 타일 알림을 보내지 못했습니다: {e}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gate_sends_one_per_tile_and_kind_in_thirty_seconds() {
        let (mut g, t) = (Gate::default(), Instant::now());
        assert_eq!(COALESCE, Duration::from_secs(30));
        assert!(g.admit("s-1", Kind::Stop, t));
        assert!(!g.admit("s-1", Kind::Stop, t + Duration::from_secs(29)), "같은 타일 · 같은 종류");
        assert!(g.admit("s-1", Kind::Permission, t), "종류가 다르면 따로");
        assert!(g.admit("s-1", Kind::Failed, t), "실패는 완료와 따로");
        assert!(g.admit("ct-1", Kind::Stop, t), "타일이 다르면 따로");
        assert!(g.admit("s-1", Kind::Stop, t + COALESCE), "30초가 지나면 다시");
    }

    #[test]
    fn gate_stays_bounded() {
        let (mut g, t) = (Gate::default(), Instant::now());
        for i in 0..GATE_MAX {
            assert!(g.admit(&format!("s-{i}"), Kind::Stop, t));
        }
        assert!(g.admit("late", Kind::Stop, t + COALESCE));
        assert_eq!(g.last.len(), 1, "넘치면 지난 것을 걷는다");
    }

    /// 프런트 `formatDuration` 시험과 같은 경계.
    #[test]
    fn took_rounds_like_the_front() {
        assert_eq!(took(0), Took::Under);
        assert_eq!(took(49), Took::Under);
        assert_eq!(took(50), Took::Tenths(1));
        assert_eq!(took(42_300), Took::Tenths(423));
        assert_eq!(took(59_949), Took::Tenths(599));
        assert_eq!(took(59_950), Took::MinSec(1, 0));
        assert_eq!(took(750_000), Took::MinSec(12, 30));
        assert_eq!(took(3_599_499), Took::MinSec(59, 59));
        assert_eq!(took(3_599_500), Took::HourMin(1, 0));
        assert_eq!(took(5_430_000), Took::HourMin(1, 31));
        crate::i18n::set_lang(crate::i18n::Lang::Ko);
        assert_eq!(took_text(134_000), "2분 14초");
        assert_eq!(took_text(61_000), "1분 01초");
        assert_eq!(took_text(42_300), "42.3초");
        assert_eq!(took_text(7_500_000), "2시간 05분");
        crate::i18n::set_lang(crate::i18n::Lang::En);
        assert_eq!(took_text(134_000), "2m 14s");
        crate::i18n::set_lang(crate::i18n::Lang::Ko);
    }

    /// 등급 · 사건 글 · 둘째 줄(걸린 시간만) · 와이어 종류 — 창이 넘기던 것과 같다.
    #[test]
    fn message_is_graded_with_the_time_only() {
        crate::i18n::set_lang(crate::i18n::Lang::Ko);
        let m = message("Aynx", "proj · Claude Code".into(), Kind::Stop, Some(134_000)).unwrap();
        assert_eq!((m.grade(), m.second.as_str()), (Some(Grade::Done), "2분 14초"));
        assert_eq!(m.debug_lines(), vec!["proj · Claude Code".to_string(), "작업이 끝났습니다".into()]);
        let m = message("Aynx", "x".into(), Kind::Failed, Some(90_000)).unwrap();
        assert_eq!((m.grade(), m.event.as_str()), (Some(Grade::Failed), "답변이 실패했습니다"));
        let m = message("Aynx", "x".into(), Kind::Permission, None).unwrap();
        assert_eq!((m.grade(), m.second.as_str()), (Some(Grade::Action), ""), "모르면 둘째 줄 없음");
        assert_eq!(message("Aynx", "x".into(), Kind::Stop, Some(0)).unwrap().second, "");
        assert!(message("Aynx", "x".into(), Kind::Plan, None).is_none(), "작업안은 따로 짓는다");
        assert_eq!((wire(Kind::Stop), wire(Kind::Failed), wire(Kind::Permission)), ("stop", "stop", "permission"));
    }

    #[test]
    fn conversation_goes_only_to_those_who_opted_in() {
        let convo = || Some(Convo { agent: "codex".into(), id: "0123abcd-0000-0000-0000-000000000001".into() });
        let c = conversation(&MessengerPrefs::default(), convo(), Kind::Failed).expect("안 정하면 켬");
        assert_eq!((c.agent.as_str(), c.event.as_str()), ("codex", "stop"), "실패의 대화 사건은 stop");
        let off = MessengerPrefs { include_conversation: Some(false), ..Default::default() };
        assert!(conversation(&off, convo(), Kind::Stop).is_none());
        assert!(conversation(&MessengerPrefs::default(), None, Kind::Stop).is_none());
    }
}
