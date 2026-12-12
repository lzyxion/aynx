use super::*;

/// Claude Code 2.1.346 `claude -p "/usage" --output-format stream-json --verbose` 실측(2026-12-12) — 다른 칸은 줄였다.
const CLAUDE_SAMPLE: &str = concat!(
    r#"{"type":"system","subtype":"init","cwd":"C:\\tmp","tools":[]}"#,
    "\n",
    r#"{"type":"assistant","message":{"id":"x","role":"assistant","content":[{"type":"text","text":"..."}]},"usage_report":{"session":{"total_cost_usd":0},"rate_limits":{"limits":[{"kind":"weekly_all","group":"weekly","percent":4,"resets_at":"2026-12-19T05:59:59.949433+00:00","scope":null,"severity":"normal","is_active":true},{"kind":"weekly_scoped","group":"weekly","percent":0,"resets_at":"2026-12-19T05:59:59.949571+00:00","scope":{"model":{"display_name":"Fable"},"surface":null},"severity":"normal","is_active":false}],"extra_usage":{"is_enabled":false}}}}"#,
    "\n",
    r#"{"type":"result","subtype":"success","total_cost_usd":0,"num_turns":0}"#,
    "\n",
);

#[test]
fn claude_usage_maps_plan_rows_then_scoped_rows() {
    let ws = parse_claude_usage(CLAUDE_SAMPLE.as_bytes()).expect("parse");
    assert_eq!(ws.len(), 2);
    assert_eq!(ws[0].kind.as_deref(), Some("seven_day"));
    assert_eq!(ws[0].window_minutes, Some(10080));
    assert_eq!(ws[0].group, None);
    assert_eq!(ws[0].used_percent, 4.0);
    assert_eq!(ws[0].resets_at, Some(1_797_659_999));
    assert_eq!(ws[1].kind.as_deref(), Some("weekly_scoped"));
    assert_eq!(ws[1].group.as_deref(), Some("Fable"));
    assert_eq!(ws[1].window_minutes, Some(10080));
    assert_eq!(ws[1].used_percent, 0.0);
}

#[test]
fn claude_usage_session_row_comes_first_and_unknown_kinds_drop() {
    let line = r#"{"type":"assistant","usage_report":{"rate_limits":{"limits":[{"kind":"weekly_all","percent":10,"resets_at":null},{"kind":"weekly_scoped","percent":50,"scope":{"model":null,"surface":{"display_name":"Claude Design"}}},{"kind":"weekly_scoped","percent":70,"scope":null},{"kind":"monthly_spend","percent":90},{"kind":"session","percent":20.5,"resets_at":"2026-12-12T13:00:00Z"}]}}}"#;
    let ws = parse_claude_usage(line.as_bytes()).expect("parse");
    let got: Vec<(Option<&str>, Option<u64>, Option<&str>)> =
        ws.iter().map(|w| (w.kind.as_deref(), w.window_minutes, w.group.as_deref())).collect();
    assert_eq!(
        got,
        vec![
            (Some("five_hour"), Some(300), None),
            (Some("seven_day"), Some(10080), None),
            (Some("weekly_scoped"), Some(10080), Some("Claude Design")),
        ]
    );
    assert_eq!(ws[1].resets_at, None);
}

#[test]
fn claude_usage_without_plan_rows_is_none() {
    // 구독이 없거나(API 키) 서버가 못 준 경우 — `rate_limits: null`
    let none = r#"{"type":"assistant","usage_report":{"session":{},"rate_limits":null}}"#;
    assert!(parse_claude_usage(none.as_bytes()).is_none());
    assert!(parse_claude_usage(br#"{"type":"assistant","usage_report":{"rate_limits":{"limits":[]}}}"#).is_none());
    assert!(parse_claude_usage(b"not json").is_none());
    // 옛 판처럼 `message` 안에 실려도 읽는다
    let nested = r#"{"type":"assistant","message":{"usage_report":{"rate_limits":{"limits":[{"kind":"weekly_all","percent":3}]}}}}"#;
    assert_eq!(parse_claude_usage(nested.as_bytes()).unwrap().len(), 1);
}

#[test]
fn claude_args_skip_user_customizations_and_never_use_bare() {
    assert!(CLAUDE_ARGS.contains(&"--safe-mode"));
    assert!(CLAUDE_ARGS.contains(&"--no-session-persistence"));
    // `--bare` 는 rate_limits 가 비어 온다
    assert!(!CLAUDE_ARGS.contains(&"--bare"));
}

/// Codex 0.177.1 `account/rateLimits/read` 실측(2026-12-12 · 계정 칸은 뺐다).
const CODEX_SAMPLE: &str = r#"{"ordinaryUsageAllowed":true,"rateLimits":{"limitId":"codex","limitName":null,"planType":"plus","primary":{"usedPercent":0,"windowDurationMins":10080,"resetsAt":1797669973},"secondary":null},"rateLimitsByLimitId":{"codex":{"limitId":"codex","limitName":null,"planType":"plus","primary":{"usedPercent":0,"windowDurationMins":10080,"resetsAt":1797669973},"secondary":null}},"rateLimitResetCredits":null,"rateLimitUpsell":null}"#;

#[test]
fn codex_rate_limits_read_maps_primary_and_secondary() {
    let v: Value = serde_json::from_str(CODEX_SAMPLE).unwrap();
    let ws = parse_codex_rate_limits(&v).expect("parse");
    assert_eq!(ws.len(), 1);
    assert_eq!(ws[0].kind.as_deref(), Some("primary"));
    assert_eq!(ws[0].window_minutes, Some(10080));
    assert_eq!(ws[0].used_percent, 0.0);
    assert_eq!(ws[0].resets_at, Some(1_797_669_973));

    let both: Value = serde_json::json!({"rateLimits": {"limitId": null,
        "primary": {"usedPercent": 42, "windowDurationMins": 300, "resetsAt": 1_800_000_000},
        "secondary": {"usedPercent": 7, "windowDurationMins": 10080, "resetsAt": null}}});
    let ws = parse_codex_rate_limits(&both).unwrap();
    assert_eq!(ws.len(), 2);
    assert_eq!((ws[0].window_minutes, ws[0].used_percent), (Some(300), 42.0));
    assert_eq!((ws[1].kind.as_deref(), ws[1].resets_at), (Some("secondary"), None));
}

#[test]
fn codex_rate_limits_skip_other_limit_ids_and_empty_answers() {
    // `codex` 가 아닌 한도(늘 0% 인 base_model_inference 등)는 요금제 한도가 아니다
    let other: Value = serde_json::json!({"rateLimits": {"limitId": "base_model_inference",
        "primary": {"usedPercent": 0, "windowDurationMins": 300}}});
    assert!(parse_codex_rate_limits(&other).is_none());
    let empty: Value = serde_json::json!({"rateLimits": {"limitId": "codex", "primary": null, "secondary": null}});
    assert!(parse_codex_rate_limits(&empty).is_none());
    assert!(parse_codex_rate_limits(&Value::Null).is_none());
}

#[test]
fn saves_and_reads_cached_limits_file_atomically() {
    let dir = std::env::temp_dir().join(format!("aynx-usage-refresh-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let path = dir.join("claude-cli-limits.json");
    let snap = LimitsFile {
        windows: parse_claude_usage(CLAUDE_SAMPLE.as_bytes()).unwrap(),
        measured_at: 1_700_000_000_000,
    };
    save_limits(&path, &snap).unwrap();
    assert_eq!(read_limits_file(&path).unwrap(), snap);
    // 서버 이름표 말고는 담지 않는다 — 숫자 · 시각 · kind · group 뿐
    let text = std::fs::read_to_string(&path).unwrap();
    assert!(!text.contains("severity") && !text.contains("total_cost_usd"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn cli_order_matches_agent_ids() {
    let ids: Vec<&str> = UsageCli::ALL.iter().map(|c| c.agent()).collect();
    assert_eq!(ids, ["claude", "codex", "agy"]);
    for (i, c) in UsageCli::ALL.iter().enumerate() {
        assert_eq!(*c as usize, i);
    }
}

/// **진짜 CLI** 로 — 세 CLI 를 한 번씩 띄워 풀이 결과와 걸린 시간을 찍는다(AI 요청 없음 · 대화 기록 없음):
/// `cargo test --lib real_clis_answer_without_a_turn -- --ignored --nocapture`.
#[test]
#[ignore]
fn real_clis_answer_without_a_turn() {
    for cli in UsageCli::ALL {
        let Some(exe) = cli.exe() else {
            eprintln!("{}: 설치 안 됨", cli.agent());
            continue;
        };
        let started = Instant::now();
        let got = cli.fetch(&exe);
        eprintln!("{}: {:?} ms → {got:?}", cli.agent(), started.elapsed().as_millis());
        assert!(got.is_some(), "{}", cli.agent());
    }
}
