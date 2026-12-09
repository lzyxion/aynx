//! 같은 작업안의 승인 대기 알림은 한 번만. 메인 PC 창 · 원격 창이 같은 작업안으로 `messenger_send` 를 저마다 부른다.
//!
//! - 열쇠는 작업안 id 뿐이다(모든 창이 같은 값으로 안다). 창이 스스로 매긴 번호 · 시각은 넣지 않는다.
//! - **처음 본 호출이 판정을 갖는다.** 그 호출이 `when` · 자리 비움으로 안 보내기로 끝나도 기록은 남는다(늦게 온 같은 사건이 나중의 자리 비움으로
//!   통과하지 않게). 단 [`crate::presence::remote_defers`] 로 양보한 호출은 적지 않는다(적으면 뒤에 오는 메인 PC 창의 호출이 버려진다).
//! - 원격 창이 열쇠를 먼저 보내 알림을 막을 수 있지만, 같은 계정의 페어링한 기기라 경계가 아니다.
//! - 메모리에만 둔다.

use std::collections::VecDeque;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

/// 알림 한 통 = 한 줄이다. 작업안이 아무리 많아도 한 시간에 수백 개는 넘지 않는다.
pub(crate) const CAP: usize = 512;
/// 원격 페이지가 백그라운드에서 멈췄다 돌아오면 묵은 사건을 몇십 분 뒤에 처리한다. 원격 무입력 잠금(기본 15분)보다 넉넉히 잡는다.
pub(crate) const TTL: Duration = Duration::from_secs(60 * 60);
const KEY_MAX: usize = 64;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct Key(String);

impl Key {
    /// 좁은 꼴(영숫자 · `:` `-` `_` `.` · 64자 이하)이 아니면 열쇠 없음으로 친다(지금처럼 지나간다).
    pub(crate) fn operation(id: &str) -> Option<Key> {
        let ok = !id.is_empty()
            && id.len() <= KEY_MAX
            && id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b':' | b'-' | b'_' | b'.'));
        ok.then(|| Key(id.to_string()))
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

#[cfg(test)]
mod tests {
    use super::*;

    fn key(id: &str) -> Key {
        Key::operation(id).unwrap()
    }

    #[test]
    fn same_key_twice_drops_the_second() {
        let (mut s, t) = (Seen::default(), Instant::now());
        assert!(admit(&mut s, false, Some(key("op-1")), t));
        assert!(!admit(&mut s, false, Some(key("op-1")), t), "둘째 창의 같은 작업안");
        assert!(admit(&mut s, false, Some(key("op-2")), t));
    }

    #[test]
    fn deferring_call_does_not_record() {
        let (mut s, t) = (Seen::default(), Instant::now());
        assert!(!admit(&mut s, true, Some(key("op-1")), t), "원격 창이 양보");
        assert!(admit(&mut s, false, Some(key("op-1")), t), "뒤에 온 메인 PC 창은 보낸다");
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
            assert!(s.first(key(&i.to_string()), t));
        }
        assert!(s.first(key("new"), t));
        assert!(s.first(key("0"), t), "가장 오래된 것이 밀렸다");
        assert!(!s.first(key("2"), t), "그다음 것은 남았다");
        assert!(s.first(key("2"), t + TTL), "수명이 지나면 다시 처음");
    }

    #[test]
    fn key_shape_is_narrow() {
        assert!(Key::operation("op-3f2a").is_some());
        assert!(Key::operation("").is_none());
        assert!(Key::operation(&"9".repeat(KEY_MAX + 1)).is_none());
        assert!(Key::operation("a b").is_none());
        assert!(Key::operation("한").is_none());
    }
}
