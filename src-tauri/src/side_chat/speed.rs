//! 출력 청크 사이의 활성 시간을 재는 채팅용 미터. 버킷의 시계는 도구 · 권한 · 긴 공백 동안 멈춘다.

use std::collections::VecDeque;
use std::time::Instant;

use super::Ev;

const SEG_GAP_MS: u64 = 2_500;
const BUCKET_MS: u64 = 400;
const MAX_SAMPLES: usize = 16;
const LIVE_BUCKETS: usize = 5;
const EMIT_INTERVAL_MS: u64 = 350;
const MIN_TOKENS: u64 = 8;
const MIN_GEN_MS: u64 = 250;

fn estimate_tokens(text: &str) -> f64 {
    let ascii_bytes = text.bytes().filter(u8::is_ascii).count();
    let non_ascii_chars = text.chars().filter(|c| !c.is_ascii()).count();
    ascii_bytes as f64 / 4.0 + non_ascii_chars as f64 * 0.7
}

#[derive(Debug)]
struct Bucket {
    start_ms: u64,
    tokens: f64,
    duration_ms: u64,
}

#[derive(Debug, Default)]
pub(crate) struct SpeedMeter {
    clock: Option<Instant>,
    active: bool,
    turn_started_ms: u64,
    first_chunk_ms: Option<u64>,
    ttft_ms: Option<u64>,
    seg_start_ms: Option<u64>,
    last_chunk_ms: Option<u64>,
    /// 닫힌 구간의 생성 시간. 열린 구간은 마지막 청크까지 더한다.
    gen_ms: u64,
    paused: bool,
    est_tokens: f64,
    exact_tokens: Option<u64>,
    exact_step_sum: u64,
    buckets: VecDeque<Bucket>,
    last_emit_ms: Option<u64>,
    emitted_any: bool,
    #[cfg(test)]
    test_ms: Option<u64>,
}

impl SpeedMeter {
    pub(crate) fn on_turn_start(&mut self, now_ms: u64) {
        *self = Self { active: true, turn_started_ms: now_ms, ..Self::default() };
    }

    pub(crate) fn on_chunk(&mut self, now_ms: u64, text: &str) -> Option<Ev> {
        if !self.active || text.is_empty() {
            return None;
        }
        if self.first_chunk_ms.is_none() {
            self.first_chunk_ms = Some(now_ms);
            self.ttft_ms = Some(now_ms.saturating_sub(self.turn_started_ms));
        }
        if self.gap_at(now_ms) {
            self.close_segment();
        }
        let started = *self.seg_start_ms.get_or_insert(now_ms);
        self.last_chunk_ms = Some(now_ms);
        // 재개는 상태 전환이므로 스로틀을 기다리지 않는다.
        let resumed = std::mem::replace(&mut self.paused, false);
        let gen_ms = self.gen_ms + now_ms.saturating_sub(started);
        let estimated = estimate_tokens(text);
        self.est_tokens += estimated;
        self.fill_buckets(gen_ms, estimated);
        let tokens = self.est_tokens.round() as u64;
        if tokens < MIN_TOKENS
            || gen_ms < MIN_GEN_MS
            || (!resumed && self.last_emit_ms.is_some_and(|last| now_ms.saturating_sub(last) < EMIT_INTERVAL_MS))
        {
            return None;
        }
        self.last_emit_ms = Some(now_ms);
        self.emitted_any = true;
        Some(self.live_event(tokens, gen_ms))
    }

    pub(crate) fn on_pause(&mut self, _now_ms: u64) -> Option<Ev> {
        if !self.active || self.paused {
            return None;
        }
        self.close_segment();
        self.paused = true;
        self.emitted_any.then(|| self.live_event(self.est_tokens.round() as u64, self.gen_ms))
    }

    pub(crate) fn on_exact_total(&mut self, output_tokens: u64) {
        if self.active {
            self.exact_tokens = Some(output_tokens);
        }
    }

    pub(crate) fn on_exact_step(&mut self, step_output_tokens: u64) {
        if self.active {
            self.exact_step_sum = self.exact_step_sum.saturating_add(step_output_tokens);
        }
    }

    pub(crate) fn on_turn_end(&mut self, _now_ms: u64) -> Option<Ev> {
        self.close_segment();
        let exact = self.exact_tokens.or((self.exact_step_sum > 0).then_some(self.exact_step_sum));
        let tokens = exact.unwrap_or(self.est_tokens.round() as u64);
        let ev = (tokens >= MIN_TOKENS && self.gen_ms >= MIN_GEN_MS).then(|| Ev::TurnSpeed {
            tok_s: rate(tokens as f64, self.gen_ms),
            tokens,
            gen_ms: self.gen_ms,
            ttft_ms: self.ttft_ms,
            samples: self.samples(),
            live: false,
            paused: false,
            exact: exact.is_some(),
        });
        *self = Self::default();
        ev
    }

    pub(crate) fn on_turn_start_now(&mut self) {
        self.on_turn_start(0);
        self.clock = Some(Instant::now());
    }

    pub(crate) fn on_chunk_now(&mut self, text: &str) -> Option<Ev> {
        self.on_chunk(self.now_ms(), text)
    }

    pub(crate) fn on_pause_now(&mut self) -> Option<Ev> {
        self.on_pause(self.now_ms())
    }

    pub(crate) fn on_turn_end_now(&mut self) -> Option<Ev> {
        self.on_turn_end(self.now_ms())
    }

    pub(crate) fn idle_now(&mut self) -> Option<Ev> {
        let now = self.now_ms();
        if !self.gap_at(now) {
            return None;
        }
        self.on_pause(now)
    }

    pub(crate) fn pause_for(&mut self, evs: &mut Vec<Ev>) {
        if self.active && evs.iter().any(|ev| matches!(ev, Ev::ToolStarted { .. } | Ev::Permission { .. })) {
            evs.extend(self.on_pause_now());
        }
    }

    fn now_ms(&self) -> u64 {
        #[cfg(test)]
        if let Some(ms) = self.test_ms {
            return ms;
        }
        self.clock.map_or(0, |start| start.elapsed().as_millis() as u64)
    }

    #[cfg(test)]
    pub(super) fn set_test_ms(&mut self, ms: u64) {
        self.test_ms = Some(ms);
    }

    fn gap_at(&self, now_ms: u64) -> bool {
        self.last_chunk_ms.is_some_and(|last| now_ms.saturating_sub(last) > SEG_GAP_MS)
    }

    fn close_segment(&mut self) {
        // 도구/결과 줄이 늦게 도착해도 마지막 출력 청크 뒤의 시간은 생성 시간에 넣지 않는다.
        if let (Some(start), Some(last)) = (self.seg_start_ms.take(), self.last_chunk_ms.take()) {
            self.gen_ms += last.saturating_sub(start);
        }
    }

    fn fill_buckets(&mut self, gen_ms: u64, tokens: f64) {
        // 경계에서 온 청크는 방금 채운 버킷에 넣는다. 생성 시간이 0인 버킷은 아직 그리지 않는다.
        let current = gen_ms.saturating_sub(1) / BUCKET_MS * BUCKET_MS;
        if let Some(last) = self.buckets.back_mut() {
            last.duration_ms = (gen_ms - last.start_ms).min(BUCKET_MS);
        }
        let first = self.buckets.back().map_or(0, |b| b.start_ms + BUCKET_MS);
        for start_ms in (first..=current).step_by(BUCKET_MS as usize) {
            if self.buckets.len() == MAX_SAMPLES {
                self.buckets.pop_front();
            }
            self.buckets.push_back(Bucket { start_ms, tokens: 0.0, duration_ms: (gen_ms - start_ms).min(BUCKET_MS) });
        }
        if let Some(last) = self.buckets.back_mut() {
            last.tokens += tokens;
        }
    }

    fn samples(&self) -> Vec<u16> {
        self.buckets
            .iter()
            .filter(|b| b.duration_ms > 0)
            .map(|b| rate(b.tokens, b.duration_ms).min(u32::from(u16::MAX)) as u16)
            .collect()
    }

    fn live_event(&self, tokens: u64, gen_ms: u64) -> Ev {
        let (n, ms) = self.buckets.iter().rev().take(LIVE_BUCKETS).fold((0.0, 0), |(n, ms), b| (n + b.tokens, ms + b.duration_ms));
        Ev::TurnSpeed {
            tok_s: rate(n, ms).max(1),
            tokens,
            gen_ms,
            ttft_ms: self.ttft_ms,
            samples: self.samples(),
            live: true,
            paused: self.paused,
            exact: false,
        }
    }
}

fn rate(tokens: f64, ms: u64) -> u32 {
    (tokens * 1000.0 / ms as f64).round() as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    const CHUNK: &str = "abcdefghijklmnop"; // 4 tok

    #[test]
    fn estimates_ascii_and_multibyte_characters() {
        assert_eq!(estimate_tokens(""), 0.0);
        assert_eq!(estimate_tokens("hello world!"), 3.0);
        assert!((estimate_tokens("abcd한글字") - 3.1).abs() < 1e-9);
    }

    #[test]
    fn excludes_ttft_and_trailing_wait_and_throttles_live_updates() {
        let mut m = SpeedMeter::default();
        m.on_turn_start(100);
        assert_eq!(m.on_chunk(600, ""), None);
        assert_eq!(m.on_chunk(900, CHUNK), None);
        assert_eq!(
            m.on_chunk(1_150, CHUNK),
            Some(Ev::TurnSpeed { tok_s: 32, tokens: 8, gen_ms: 250, ttft_ms: Some(800), samples: vec![32], live: true, paused: false, exact: false })
        );
        assert_eq!(m.on_chunk(1_499, CHUNK), None);
        assert!(matches!(m.on_chunk(1_500, CHUNK), Some(Ev::TurnSpeed { gen_ms: 600, .. })));
        assert!(matches!(m.on_turn_end(9_000), Some(Ev::TurnSpeed { gen_ms: 600, tok_s: 27, live: false, exact: false, .. })));
    }

    #[test]
    fn pauses_on_tools_and_resumes_at_the_next_chunk() {
        let mut m = SpeedMeter::default();
        m.on_turn_start(0);
        m.on_chunk(10, CHUNK);
        m.on_chunk(310, CHUNK);
        assert!(matches!(m.on_pause(700), Some(Ev::TurnSpeed { gen_ms: 300, live: true, paused: true, .. })));
        assert_eq!(m.on_pause(900), None);
        assert!(matches!(m.on_chunk(5_000, CHUNK), Some(Ev::TurnSpeed { gen_ms: 300, paused: false, .. })));
        m.on_chunk(5_400, CHUNK);
        assert!(matches!(m.on_turn_end(5_500), Some(Ev::TurnSpeed { gen_ms: 700, tok_s: 23, .. })));
    }

    #[test]
    fn idle_timer_pauses_and_a_gap_also_splits_without_a_timer_tick() {
        let mut m = SpeedMeter::default();
        m.on_turn_start(0);
        m.on_chunk(0, CHUNK);
        m.on_chunk(300, CHUNK);
        m.set_test_ms(2_800);
        assert_eq!(m.idle_now(), None);
        m.set_test_ms(2_801);
        assert!(matches!(m.idle_now(), Some(Ev::TurnSpeed { gen_ms: 300, paused: true, .. })));
        assert_eq!(m.idle_now(), None);
        m.on_chunk(3_000, CHUNK);
        m.on_chunk(3_500, CHUNK);
        assert!(matches!(m.on_chunk(6_001, CHUNK), Some(Ev::TurnSpeed { gen_ms: 800, paused: false, .. })));
        assert!(matches!(m.on_turn_end(6_010), Some(Ev::TurnSpeed { gen_ms: 800, tok_s: 25, .. })));
    }

    #[test]
    fn buckets_keep_sixteen_points_and_live_rate_uses_the_last_five() {
        let mut m = SpeedMeter::default();
        m.on_turn_start(0);
        let mut ev = m.on_chunk(0, CHUNK);
        for i in 1..=22 {
            ev = m.on_chunk(i * BUCKET_MS, if i <= 17 { CHUNK } else { "abcdefgh" });
        }
        let Some(Ev::TurnSpeed { tok_s, samples, .. }) = ev else { panic!("missing live rate") };
        assert_eq!(samples.len(), 16);
        assert_eq!(&samples[..11], &[10; 11]);
        assert_eq!(&samples[11..], &[5; 5]);
        assert_eq!(tok_s, 5);
    }

    #[test]
    fn prefers_whole_turn_usage_to_summed_steps_and_clears_on_end() {
        for (total, expected) in [(None, 20), (Some(36), 36)] {
            let mut m = SpeedMeter::default();
            m.on_turn_start(0);
            m.on_chunk(0, CHUNK);
            m.on_exact_step(9);
            m.on_chunk(500, CHUNK);
            m.on_exact_step(11);
            if let Some(total) = total {
                m.on_exact_total(total);
            }
            assert!(matches!(m.on_turn_end(7_000), Some(Ev::TurnSpeed { tokens, tok_s, exact: true, live: false, .. })
                if tokens == expected && u64::from(tok_s) == expected * 2));
            assert_eq!(m.on_chunk(7_500, CHUNK), None);
            assert_eq!(m.on_turn_end(8_000), None);
        }
    }

    #[test]
    fn short_turns_are_silent() {
        for (t, chunk) in [(249, CHUNK), (250, "abcd")] {
            let mut m = SpeedMeter::default();
            m.on_turn_start(0);
            m.on_chunk(0, chunk);
            assert_eq!(m.on_chunk(t, chunk), None);
            assert_eq!(m.on_pause(4_000), None);
            assert_eq!(m.on_turn_end(5_000), None);
        }
    }
}
