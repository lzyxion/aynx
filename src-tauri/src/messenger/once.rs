//! 같은 사건의 메신저 알림은 한 번만. 메인 PC 창 · 원격 창이 같은 타일을 쥐어 같은 사건으로 `messenger_send` 를 저마다 부른다.
//!
//! - 열쇠는 사건을 모든 창이 같은 값으로 아는 것뿐이다(세션 서버가 매긴 `seq` · 작업안 id). 창이 스스로 매긴 번호 · 시각은 넣지 않는다.
//! - **처음 본 호출이 판정을 갖는다.** 그 호출이 `when` · 자리 비움으로 안 보내기로 끝나도 기록은 남는다(늦게 온 같은 사건이 나중의 자리 비움으로
//!   통과하지 않게). 단 [`crate::presence::remote_defers`] 로 양보한 호출은 적지 않는다(적으면 뒤에 오는 메인 PC 창의 호출이 버려진다).
//! - 원격 창이 열쇠를 먼저 보내 알림을 막을 수 있지만, 같은 계정의 페어링한 기기라 경계가 아니다.
//! - 메모리에만 둔다. 서버가 바뀌면 `seq` 가 1부터 다시 세므로 [`forget_all`] 로 비운다(`server::client`).

use std::collections::VecDeque;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

/// 알림 한 통 = 한 줄이다. 터미널 · 채팅 타일이 아무리 바빠도 한 시간에 수백 통은 넘지 않는다.
pub(crate) const CAP: usize = 512;
/// 원격 페이지가 백그라운드에서 멈췄다 돌아오면 묵은 사건을 몇십 분 뒤에 처리한다. 원격 무입력 잠금(기본 15분)보다 넉넉히 잡는다.
pub(crate) const TTL: Duration = Duration::from_secs(60 * 60);
const EVENT_KEY_MAX: usize = 64;
/// 작업안 승인 대기는 프런트가 열쇠를 싣지 않고 작업안 id 를 쓴다.
const OPERATION_KIND: &str = "operation";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Key {
    stream: String,
    kind: String,
    event: String,
}

impl Key {
    /// 열쇠 글자가 좁은 꼴(영숫자 · `:` `-` `_` `.` · 64자 이하)이 아니면 열쇠 없음으로 친다(지금처럼 지나간다).
    pub(crate) fn new(stream: Option<&str>, kind: Option<&str>, event: &str) -> Option<Key> {
        let ok = !event.is_empty()
            && event.len() <= EVENT_KEY_MAX
            && event.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'-' | b'_' | b'.'));
        ok.then(|| Key { stream: stream.unwrap_or_default().to_string(), kind: kind.unwrap_or_default().to_string(), event: event.to_string() })
    }

    /// 작업안이면 그 id, 아니면 창이 실은 `event_key`.
    pub(crate) fn of(operation: Option<&str>, stream: Option<&str>, kind: Option<&str>, event_key: Option<&str>) -> Option<Key> {
        match operation {
            Some(id) => Key::new(None, Some(OPERATION_KIND), id),
            None => Key::new(stream, kind, event_key?),
        }
    }
}

#[derive(Debug, Default)]
pub(crate) struct Seen {
    /// 넣은 순서 = 시각 순서다.
    order: VecDeque<(Key, Instant)>,
}

impl Seen {
    /// 처음이면 적고 `true`. 수명이 지난 것을 먼저 걷고, 상한이면 가장 오래된 것을 민다.
    pub(crate) fn first(&mut self, key: Key, now: Instant) -> bool {
        while self.order.front().is_some_and(|(_, at)| now.saturating_duration_since(*at) >= TTL) {
            self.order.pop_front();
        }
        if self.order.iter().any(|(k, _)| *k == key) {
            return false;
        }
        if self.order.len() >= CAP {
            self.order.pop_front();
        }
        self.order.push_back((key, now));
        true
    }
}

/// 순수. 양보한 호출은 적지 않고, 열쇠 없는 호출은 지나간다.
pub(crate) fn admit(seen: &mut Seen, defers: bool, key: Option<Key>, now: Instant) -> bool {
    if defers {
        return false;
    }
    key.is_none_or(|k| seen.first(k, now))
}

static SEEN: LazyLock<Mutex<Seen>> = LazyLock::new(Default::default);

pub(crate) fn admit_live(defers: bool, key: Option<Key>) -> bool {
    admit(&mut SEEN.lock().unwrap_or_else(|e| e.into_inner()), defers, key, Instant::now())
}

pub(crate) fn forget_all() {
    SEEN.lock().unwrap_or_else(|e| e.into_inner()).order.clear();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(stream: &str, kind: &str, event: &str) -> Key {
        Key::new(Some(stream), Some(kind), event).unwrap()
    }

    #[test]
    fn same_key_twice_drops_the_second() {
        let (mut s, t) = (Seen::default(), Instant::now());
        assert!(admit(&mut s, false, Some(key("p1", "stop", "41")), t));
        assert!(!admit(&mut s, false, Some(key("p1", "stop", "41")), t), "둘째 창의 같은 사건");
    }

    #[test]
    fn other_kind_or_stream_is_its_own() {
        let (mut s, t) = (Seen::default(), Instant::now());
        assert!(admit(&mut s, false, Some(key("p1", "stop", "41")), t));
        assert!(admit(&mut s, false, Some(key("p1", "permission", "41")), t));
        assert!(admit(&mut s, false, Some(key("p2", "stop", "41")), t));
        assert!(admit(&mut s, false, Some(key("p1", "stop", "42")), t));
    }

    #[test]
    fn deferring_call_does_not_record() {
        let (mut s, t) = (Seen::default(), Instant::now());
        assert!(!admit(&mut s, true, Some(key("p1", "stop", "41")), t), "원격 창이 양보");
        assert!(admit(&mut s, false, Some(key("p1", "stop", "41")), t), "뒤에 온 메인 PC 창은 보낸다");
    }

    #[test]
    fn no_key_always_passes() {
        let (mut s, t) = (Seen::default(), Instant::now());
        assert!(admit(&mut s, false, None, t));
        assert!(admit(&mut s, false, None, t));
    }

    #[test]
    fn cap_pushes_out_the_oldest_and_ttl_expires() {
        let (mut s, t) = (Seen::default(), Instant::now());
        for i in 0..CAP {
            assert!(s.first(key("p", "stop", &i.to_string()), t));
        }
        assert!(s.first(key("p", "stop", "new"), t));
        assert!(s.first(key("p", "stop", "0"), t), "가장 오래된 것이 밀렸다");
        assert!(!s.first(key("p", "stop", "2"), t), "그다음 것은 남았다");
        assert!(s.first(key("p", "stop", "2"), t + TTL), "수명이 지나면 다시 처음");
    }

    #[test]
    fn event_key_shape_is_narrow() {
        assert!(Key::new(None, None, "3:41").is_some());
        assert!(Key::new(None, None, "").is_none());
        assert!(Key::new(None, None, &"9".repeat(EVENT_KEY_MAX + 1)).is_none());
        assert!(Key::new(None, None, "a b").is_none());
        assert!(Key::new(None, None, "한").is_none());
    }

    #[test]
    fn operation_id_is_the_key() {
        let a = Key::of(Some("op-1"), Some("x"), Some("stop"), Some("9"));
        assert_eq!(a, Key::new(None, Some(OPERATION_KIND), "op-1"));
        assert_eq!(Key::of(None, Some("p1"), Some("stop"), None), None, "열쇠 없음");
        assert_eq!(Key::of(None, Some("p1"), Some("stop"), Some("9")), Some(key("p1", "stop", "9")));
    }
}
