//! Antigravity(`agy`) 요금제 한도 % — 공식 CLI 읽기 전용 print 명령(`agy -p "/usage" --output-format json`)으로만 받는다.
//!
//! - 자격증명 · OAuth 토큰 파일은 읽지 않고, 문서화되지 않은 내부 엔드포인트도 부르지 않는다.
//! - print 모드의 `/usage` 는 에이전트 턴을 열지 않고 쿼터를 소모하지 않으며 대화 기록을 남기지 않는다(agy 1.1.11+).
//! - `Claude and GPT models`(`3p-*`) 등 타사 모델 그룹은 제외하고 Gemini 모델 한도만 소제목(`group: None`) 없이 표시한다.
//! - 실행 · 캐시 · 쿨다운 · 강제 새로고침은 `usage_refresh.rs` 가 세 CLI 에 함께 맡는다 — 여기는 출력 풀이와 옛 캐시 정규화만.

use serde_json::Value;

use crate::agent_usage::LimitWindow;
use crate::claude_usage::LimitsFile;

fn contains_gemini(s: &str) -> bool {
    s.to_ascii_lowercase().contains("gemini")
}

/// Antigravity `/usage` 의 Gemini 모델 한도만 남긴다(Claude · GPT 등 타사 모델 그룹 제외).
fn is_gemini_window(group: Option<&str>, kind: Option<&str>) -> bool {
    group.is_some_and(contains_gemini) || kind.is_some_and(contains_gemini)
}

/// 이전 판 캐시(`group` 이 실린 `agy-limits.json`)도 즉시 Gemini 전용 · 소제목 없음 모양으로 정규화한다.
pub(crate) fn normalize_cached(mut snap: LimitsFile) -> Option<LimitsFile> {
    if snap.windows.iter().any(|w| w.group.is_some()) {
        snap.windows
            .retain(|w| is_gemini_window(w.group.as_deref(), w.kind.as_deref()));
        for w in &mut snap.windows {
            w.group = None;
        }
        snap.windows
            .sort_by_key(|w| w.window_minutes.unwrap_or(u64::MAX));
    }
    (!snap.windows.is_empty()).then_some(snap)
}

/// `"5h"` · `"weekly"` · `"daily"` · `"<N>h"` · `"<N>d"` · `"<N>m"` → 분.
fn window_minutes(raw: Option<&str>) -> Option<u64> {
    let s = raw?.trim().to_ascii_lowercase();
    match s.as_str() {
        "weekly" => return Some(7 * 24 * 60),
        "daily" => return Some(24 * 60),
        _ => {}
    }
    if let Some(n) = s.strip_suffix('h').and_then(|x| x.parse::<u64>().ok()) {
        return (n > 0).then(|| n.saturating_mul(60));
    }
    if let Some(n) = s.strip_suffix('d').and_then(|x| x.parse::<u64>().ok()) {
        return (n > 0).then(|| n.saturating_mul(24 * 60));
    }
    if let Some(n) = s.strip_suffix('m').and_then(|x| x.parse::<u64>().ok()) {
        return (n > 0).then_some(n);
    }
    None
}

/// RFC 3339 → epoch 초. `1970-01-01T00:00:00Z`(미시작 창 = 0 이하)은 `None`.
fn parse_reset_time(raw: Option<&str>) -> Option<i64> {
    let ts = chrono::DateTime::parse_from_rfc3339(raw?).ok()?.timestamp();
    (ts > 0).then_some(ts)
}

fn parse_json_payload(bytes: &[u8]) -> Option<Value> {
    if let Ok(v) = serde_json::from_slice::<Value>(bytes) {
        return Some(v);
    }
    // 앞줄에 진단 글이 섞여 나와도 마지막 JSON 한 줄은 읽는다
    let text = std::str::from_utf8(bytes).ok()?;
    text.lines()
        .rev()
        .map(str::trim)
        .filter(|l| l.starts_with('{'))
        .find_map(|l| serde_json::from_str::<Value>(l).ok())
}

/// `agy -p "/usage" --output-format json` 출력 → Gemini 모델 한도만 추려 짧은 창 먼저 정렬한다(소제목 없이 표시).
pub(crate) fn parse_usage_json(bytes: &[u8]) -> Option<Vec<LimitWindow>> {
    let v = parse_json_payload(bytes)?;
    if v.get("status").and_then(Value::as_str).is_some_and(|s| !s.eq_ignore_ascii_case("SUCCESS")) {
        return None;
    }
    let groups = v["command"]["data"]["groups"].as_array()?;
    let mut out = Vec::new();
    for g in groups {
        let group = g["name"].as_str().map(str::trim).filter(|s| !s.is_empty());
        let Some(buckets) = g["buckets"].as_array() else {
            continue;
        };
        let group_rows = buckets.iter().filter_map(|b| {
            let kind = b["id"]
                .as_str()
                .or_else(|| b["window"].as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned);
            if !is_gemini_window(group, kind.as_deref()) {
                return None;
            }
            let rem = b["remaining_fraction"].as_f64().filter(|f| f.is_finite())?;
            let used_percent = ((1.0 - rem) * 100.0).clamp(0.0, 100.0);
            Some(LimitWindow {
                window_minutes: window_minutes(b["window"].as_str()),
                kind,
                used_percent,
                resets_at: parse_reset_time(b["reset_time"].as_str()),
                group: None,
            })
        });
        out.extend(group_rows);
    }
    out.sort_by_key(|w| w.window_minutes.unwrap_or(u64::MAX));
    (!out.is_empty()).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `agy -p "/usage" --output-format json` 1.5.21 실측 모양.
    const SAMPLE: &str = r#"{"conversation_id":"","status":"SUCCESS","response":"...","duration_seconds":0,"num_turns":0,"usage":{"input_tokens":0,"output_tokens":0,"thinking_tokens":0,"cache_read_tokens":0,"total_tokens":0},"command":{"name":"usage","data":{"groups":[{"name":"Gemini Models","buckets":[{"id":"gemini-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":0.969,"reset_time":"2026-12-08T11:10:57Z"},{"id":"gemini-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":0.942,"reset_time":"2026-12-02T09:57:51Z"}]},{"name":"Claude and GPT models","buckets":[{"id":"3p-weekly","name":"Weekly Limit Remaining","window":"weekly","remaining_fraction":1,"reset_time":"1970-01-01T00:00:00Z"},{"id":"3p-5h","name":"Five Hour Limit Remaining","window":"5h","remaining_fraction":1,"reset_time":"1970-01-01T00:00:00Z"}]}]}}}"#;

    #[test]
    fn keeps_only_gemini_windows_sorted_without_group_header() {
        let ws = parse_usage_json(SAMPLE.as_bytes()).expect("parse");
        assert_eq!(ws.len(), 2);
        // Gemini Models 만 남고 Claude and GPT models(3p-*) 는 제외, 소제목(group) 없음, 5h → weekly 순
        assert_eq!(ws[0].group, None);
        assert_eq!(ws[0].kind.as_deref(), Some("gemini-5h"));
        assert_eq!(ws[0].window_minutes, Some(300));
        assert!((ws[0].used_percent - 5.8).abs() < 0.01);
        assert!(ws[0].resets_at.is_some());

        assert_eq!(ws[1].group, None);
        assert_eq!(ws[1].kind.as_deref(), Some("gemini-weekly"));
        assert_eq!(ws[1].window_minutes, Some(10080));
        assert!((ws[1].used_percent - 3.1).abs() < 0.01);
        assert!(ws[1].resets_at.is_some());
    }

    #[test]
    fn ignores_third_party_only_groups() {
        let only_3p = br#"{"status":"SUCCESS","command":{"data":{"groups":[{"name":"Claude and GPT models","buckets":[{"id":"3p-5h","window":"5h","remaining_fraction":0.5,"reset_time":"1970-01-01T00:00:00Z"}]}]}}}"#;
        assert!(parse_usage_json(only_3p).is_none());
    }

    #[test]
    fn tolerates_leading_diagnostic_lines_and_rejects_errors() {
        let with_warn = format!("WARN something\n{SAMPLE}\n");
        assert_eq!(parse_usage_json(with_warn.as_bytes()).unwrap().len(), 2);
        assert!(parse_usage_json(br#"{"status":"ERROR","command":{"data":{"groups":[]}}}"#).is_none());
        assert!(parse_usage_json(br#"{"status":"SUCCESS","command":{"data":{"groups":[]}}}"#).is_none());
        assert!(parse_usage_json(b"not json").is_none());
    }

    #[test]
    fn parses_window_units_and_clamps_percent() {
        assert_eq!(window_minutes(Some("5h")), Some(300));
        assert_eq!(window_minutes(Some("weekly")), Some(10080));
        assert_eq!(window_minutes(Some("daily")), Some(1440));
        assert_eq!(window_minutes(Some("30m")), Some(30));
        assert_eq!(window_minutes(Some("2d")), Some(2880));
        assert_eq!(window_minutes(Some("0h")), None);
        assert_eq!(window_minutes(Some("unknown")), None);

        let clamp = br#"{"status":"SUCCESS","command":{"data":{"groups":[{"name":"Gemini Models","buckets":[{"id":"a","window":"5h","remaining_fraction":-0.2},{"id":"b","window":"weekly","remaining_fraction":1.5}]}]}}}"#;
        let ws = parse_usage_json(clamp).unwrap();
        assert_eq!(ws.len(), 2);
        assert_eq!(ws[0].group, None);
        assert_eq!(ws[0].used_percent, 100.0);
        assert_eq!(ws[1].used_percent, 0.0);
    }

    #[test]
    fn normalizes_legacy_cached_limits_and_preserves_new_cache() {
        let legacy = LimitsFile {
            windows: vec![
                LimitWindow {
                    window_minutes: Some(10080),
                    kind: Some("gemini-weekly".into()),
                    used_percent: 3.1,
                    resets_at: Some(1_700_000_000),
                    group: Some("Gemini Models".into()),
                },
                LimitWindow {
                    window_minutes: Some(300),
                    kind: Some("gemini-5h".into()),
                    used_percent: 5.8,
                    resets_at: Some(1_700_000_000),
                    group: Some("Gemini Models".into()),
                },
                LimitWindow {
                    window_minutes: Some(300),
                    kind: Some("3p-5h".into()),
                    used_percent: 0.0,
                    resets_at: None,
                    group: Some("Claude and GPT models".into()),
                },
            ],
            measured_at: 1_700_000_000_000,
        };
        let norm = normalize_cached(legacy).expect("normalized");
        assert_eq!(norm.windows.len(), 2);
        assert_eq!(norm.windows[0].kind.as_deref(), Some("gemini-5h"));
        assert_eq!(norm.windows[0].group, None);
        assert_eq!(norm.windows[1].kind.as_deref(), Some("gemini-weekly"));
        assert_eq!(norm.windows[1].group, None);

        // 이미 정규화된 캐시(group: None)는 버킷 id 에 "gemini" 가 없어도 그대로 유지한다
        let already = LimitsFile {
            windows: vec![LimitWindow {
                window_minutes: Some(300),
                kind: Some("5h".into()),
                used_percent: 10.0,
                resets_at: None,
                group: None,
            }],
            measured_at: 1_700_000_000_000,
        };
        assert_eq!(normalize_cached(already.clone()), Some(already));
    }
}
