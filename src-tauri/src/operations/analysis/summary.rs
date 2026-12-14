//! AI 가 쓴 설명(`summary`) 다듬기.

pub(crate) const SUMMARY_MAX_CHARS: usize = 300;

/// 화면에 보이지 않는 서식 문자 — 양방향 제어(U+202A–202E · U+2066–2069 · U+061C)와 폭 없는 글자(U+200B–200F · U+2060–2064 · U+FEFF).
/// 화면에서 글자 순서를 뒤집거나 숨겨 다른 명령 · 경로처럼 보이게 할 수 있다. 승인 카드(`orchestration::worker_ask`)도 이 집합을 쓴다.
pub(crate) fn hidden_format(c: char) -> bool {
    matches!(c, '\u{061c}' | '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{2064}' | '\u{2066}'..='\u{2069}' | '\u{feff}')
}

/// 숨은 서식 문자를 `⟨U+202E⟩` 꼴로 드러낸다 — 카드에서 글자 순서가 뒤집혀 다른 명령 · 경로 · 스크립트로 보이지 않게
/// (작업자 승인 카드 `orchestration::worker_ask` · 채팅 타일 agy `run_workflow` 카드).
pub(crate) fn reveal_hidden(s: &str) -> String {
    if !s.chars().any(hidden_format) {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len() + 16);
    for c in s.chars() {
        if hidden_format(c) {
            out.push_str(&format!("⟨U+{:04X}⟩", c as u32));
        } else {
            out.push(c);
        }
    }
    out
}

pub(crate) fn clean_summary(raw: &str) -> Option<String> {
    let spaced: String = raw
        .chars()
        .filter_map(|c| {
            if c.is_whitespace() {
                Some(' ')
            } else if c.is_control() || hidden_format(c) {
                None
            } else {
                Some(c)
            }
        })
        .collect();
    let flat = spaced.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.is_empty() {
        return None;
    }
    if flat.chars().count() <= SUMMARY_MAX_CHARS {
        return Some(flat);
    }
    let mut out: String = flat.chars().take(SUMMARY_MAX_CHARS - 1).collect();
    out.push('…');
    Some(out)
}
