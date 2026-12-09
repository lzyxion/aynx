use super::*;

const GOOD: &str = "https://discord.com/api/webhooks/123456789/abcDEF-token_xyz";
const D: Channel = Channel::Discord;
const WD: Webhook = Webhook::Discord;
const WS: Webhook = Webhook::Slack;

fn msg(app: &str, label: &str, event: &str, second: &str) -> Message {
    Message {
        app: app.into(),
        grade: None,
        label: label.into(),
        event: event.into(),
        second: second.into(),
        lines: Vec::new(),
        alert: false,
    }
}

#[test]
fn channel_is_a_lowercase_string_on_the_wire() {
    assert_eq!(serde_json::to_string(&D).unwrap(), "\"discord\"");
    assert_eq!(serde_json::from_str::<Channel>("\"discord\"").unwrap(), D);
    assert!(serde_json::from_str::<Channel>("\"Discord\"").is_err());
    assert!(serde_json::from_str::<Channel>("\"email\"").is_err());
    assert_eq!(serde_json::to_string(&S).unwrap(), "\"slack\"");
    assert_eq!(serde_json::from_str::<Channel>("\"slack\"").unwrap(), S);
}

// ── Slack ────────────────────────────────────────────────────────────────

const S: Channel = Channel::Slack;
const SLACK_GOOD: &str = "https://hooks.slack.com/services/T0001/B0002/SlackSecretTok";

#[test]
fn slack_accepts_only_hooks_services() {
    assert!(WS.validate(SLACK_GOOD).is_ok());
    assert_eq!(
        WS.validate(&format!("  {SLACK_GOOD}\n")).unwrap().as_str(),
        SLACK_GOOD
    );
    for bad in [
        "",
        "not a url",
        "http://hooks.slack.com/services/T/B/x", // https 아님
        "https://slack.com/services/T/B/x",      // 다른 호스트
        "https://hooks.slack.com.evil.com/services/T/B/x", // 꼬리 붙인 호스트
        "https://evilhooks.slack.com/services/T/B/x",
        "https://hooks.slack.com/service/T/B/x", // 경로가 다르다
        "https://hooks.slack.com/services/",     // 경로 뒤가 비었다
        "https://hooks.slack.com/services//",
        "https://hooks.slack.com:8443/services/T/B/x", // 포트
        "https://u:p@hooks.slack.com/services/T/B/x",  // 사용자 정보
        "https://hooks.slack.com/workflows/T/A/x",     // 워크플로 웹훅은 몸통 모양이 다르다
        GOOD,                                          // Discord 주소는 Slack 칸에 못 넣는다
    ] {
        assert!(WS.validate(bad).is_err(), "{bad}");
    }
    // 반대도 — Slack 주소는 Discord 칸에 못 넣는다.
    assert!(WD.validate(SLACK_GOOD).is_err());
}

#[test]
fn slack_errors_never_contain_the_url() {
    for secret in [
        "https://evil.com/services/T/B/SECRET-TOKEN",
        "http://hooks.slack.com/services/T/B/SECRET-TOKEN",
        "https://hooks.slack.com:1/services/T/B/SECRET-TOKEN",
    ] {
        let err = WS.validate(secret).unwrap_err();
        assert!(!err.contains("SECRET-TOKEN"), "{err}");
    }
    assert!(!format!("{:?}", WS.validate(SLACK_GOOD).unwrap()).contains("SlackSecretTok"));
}

#[test]
fn slack_payload_shape() {
    let v = WS.payload("<!everyone> 빌드 끝남", "aynx (dev)", false);
    assert_eq!(
        v["text"], "<!everyone> 빌드 끝남",
        "몸통은 그려 둔 글자 그대로 — 걷기는 render 가 한다"
    );
    assert_eq!(v["unfurl_links"], false);
    assert_eq!(v["unfurl_media"], false);
    let keys: Vec<&str> = v.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(
        keys.len(),
        3,
        "username 등 다른 키는 싣지 않는다 ({keys:?})"
    );
    let long = "가".repeat(5000);
    let text = WS.payload(&long, "aynx", false)["text"].as_str().unwrap().to_owned();
    assert_eq!(text.chars().count(), SLACK_TEXT_MAX_CHARS);
    assert!(text.ends_with('…'));
}

#[test]
fn slack_escaping_blocks_mentions_and_links() {
    assert_eq!(S.escape("<!everyone> hi"), "&lt;!everyone&gt; hi");
    assert_eq!(S.escape("<@U123> <!here>"), "&lt;@U123&gt; &lt;!here&gt;");
    assert_eq!(S.escape("<https://x|y>"), "&lt;https://x|y&gt;");
    assert_eq!(S.escape("a & b &amp;"), "a &amp; b &amp;amp;");
    // 한 줄로 편다 · 서식 기호는 그대로(백슬래시 이스케이프가 없다)
    assert_eq!(
        S.escape("  *굵게*\n\n_기울임_ `x` ~s~  "),
        "*굵게* _기울임_ `x` ~s~"
    );
    assert!(!S.escape("a > b").contains('>'));
}

#[test]
fn slack_render_shapes() {
    assert_eq!(
        S.render(&msg("aynx", "web-01", "끝", ""), &[]),
        "*web-01*\n끝"
    );
    assert_eq!(
        S.render(&msg("aynx (dev)", "a<b>", "x & y", "  "), &[]),
        "*a&lt;b&gt;*\nx &amp; y"
    );
    assert_eq!(
        S.render(&msg("aynx", "a", "x", "12분 30초"), &[]),
        "*a*\nx\n12분 30초"
    );
    // 실패 문구의 괄호는 Slack 에서 걷지 않는다(Discord 와 달리 제어 글자가 아니다)
    assert_eq!(
        S.render(&msg("aynx", "t", "명령 실패 · 3분 05초 (코드 1)", ""), &[]),
        "*t*\n명령 실패 · 3분 05초 (코드 1)"
    );
    assert_eq!(
        S.render(
            &msg("aynx", "t", "프로그램 알림 — <!channel> [x](y)", ""),
            &[]
        ),
        "*t*\n프로그램 알림 — &lt;!channel&gt; [x](y)"
    );
    assert!(S
        .test_text()
        .starts_with(&format!("*{}*", crate::instance::WINDOW_TITLE)));
}

#[test]
fn slack_conversation_lines_keep_our_quote_marker() {
    // 발췌는 마크다운으로 해석하되 Slack mrkdwn 에는 기호를 걷은 평문 — 자동 링크 `<url|글자>` 는 주소 글자로 풀리고 멘션 꼴은 걷힌다
    let t = tail_of(
        Some("see <!here> <@U1> & <https://evil|here> **more**\nlines"),
        Some("Bash<x>"),
    );
    let stop: Vec<String> = conversation_block(AgentEvent::Stop, Some("제목 <!here>"), &t)
        .iter()
        .map(|l| S.render_convo_line(l))
        .collect();
    assert_eq!(
        stop,
        vec![
            "제목 &lt;!here&gt;".to_string(),
            "> see &lt;!here&gt; &lt;@U1&gt; &amp; https://evil|here more\n> lines".to_string(),
        ]
    );
    // 대화 제목은 둘째 줄 사건 앞에 — 걷은 채로 · 굵게 하지 않는다
    assert_eq!(
        S.render(&msg("aynx", "p", "e", ""), &conversation_block(AgentEvent::Stop, Some("제목 <!here>"), &t)),
        "*p*\n제목 &lt;!here&gt; · e\n> see &lt;!here&gt; &lt;@U1&gt; &amp; https://evil|here more\n> lines"
    );
    let perm: Vec<String> = conversation_block(AgentEvent::Permission, None, &t)
        .iter()
        .map(|l| S.render_convo_line(l))
        .collect();
    assert_eq!(perm.len(), 1);
    assert!(
        perm[0].starts_with("> ") && perm[0].ends_with("Bash&lt;x&gt;"),
        "{perm:?}"
    );
    let body = S.render(
        &msg("aynx", "p", "e", "1분 00초"),
        &conversation_block(AgentEvent::Stop, None, &t),
    );
    assert_eq!(
        body,
        "*p*\ne\n1분 00초\n> see &lt;!here&gt; &lt;@U1&gt; &amp; https://evil|here more\n> lines"
    );
}

#[test]
fn accepts_discord_webhook_hosts() {
    assert!(WD.validate(GOOD).is_ok());
    for host in DISCORD_HOSTS {
        let url = format!("https://{host}/api/webhooks/1/tok");
        assert!(WD.validate(&url).is_ok(), "{host}");
    }
    // 앞뒤 공백은 뗀다(붙여 넣기에 흔하다).
    assert_eq!(WD.validate(&format!("  {GOOD}\n")).unwrap().as_str(), GOOD);
}

#[test]
fn rejects_everything_else() {
    for bad in [
        "",
        "not a url",
        "http://discord.com/api/webhooks/1/tok", // https 아님
        "https://evil.com/api/webhooks/1/tok",   // 다른 호스트
        "https://discord.com.evil.com/api/webhooks/1/tok", // 꼬리 붙인 호스트
        "https://evildiscord.com/api/webhooks/1/tok",
        "https://discord.com/api/webhook/1/tok", // 경로가 다르다
        "https://discord.com/api/webhooks/",     // 경로 뒤가 비었다
        "https://discord.com/api/webhooks//",
        "https://discord.com:8443/api/webhooks/1/tok", // 포트
        "https://user:pw@discord.com/api/webhooks/1/tok", // 사용자 정보
        "https://discord.com/channels/1/2",
    ] {
        assert!(WD.validate(bad).is_err(), "{bad}");
    }
}

#[test]
fn errors_never_contain_the_url() {
    let secret = "https://evil.com/api/webhooks/1/SECRET-TOKEN";
    let err = WD.validate(secret).unwrap_err();
    assert!(!err.contains("SECRET-TOKEN"), "{err}");
    // 채널 이름만 싣는 문구들
    for c in Channel::ALL {
        assert!(!not_registered(*c).contains("http"));
    }
}

/// 봇 → 웹훅 바꾸기(2026-11-19) — 웹훅이 있는 채널(Discord · Slack)만 · 주소가 틀리면 봇 해제(서버 op)에 가기 전에 거절한다(아무것도 안 바뀜 · 문구에 URL 없음).
#[test]
fn replace_bot_with_webhook_checks_before_touching_the_bot() {
    let run = |c: Channel, url: &str| tauri::async_runtime::block_on(messenger_replace_bot_with_webhook(c, url.into()));
    // Telegram 은 웹훅이 없다 · Slack 칸에 Discord 주소는 검사에서 거절(봇 해제 전)
    for c in [S, Channel::Telegram] {
        assert!(run(c, GOOD).is_err(), "{c:?}");
    }
    assert!(run(S, "  ").is_err());
    assert!(run(D, "  ").is_err());
    let secret = "https://evil.com/api/webhooks/1/SECRET-TOKEN";
    let err = run(D, secret).unwrap_err();
    assert!(!err.contains("SECRET-TOKEN"), "{err}");
    // 순서를 소스로 지킨다 — 검사 → 봇 해제 → 저장
    let src = include_str!("../messenger.rs").replace("\r\n", "\n");
    let body = &src[src.find("pub async fn messenger_replace_bot_with_webhook(").unwrap()..];
    let body = &body[..body.find("\n}\n").unwrap()];
    let (v, r, s) = (body.find(".validate(").unwrap(), body.find("messenger_bot_set_token(None").unwrap(), body.find("save_at(").unwrap());
    assert!(v < r && r < s, "검사 → 봇 해제 → 저장");
    assert!(!body.contains("bot_file") && !body.contains("read_to_string"), "토큰 파일을 읽지 않는다");
}

#[test]
fn debug_is_redacted() {
    let url = WD.validate(GOOD).unwrap();
    let shown = format!("{url:?}");
    assert!(!shown.contains("token"), "{shown}");
    assert!(!shown.contains("discord"), "{shown}");
    assert_eq!(shown, "WebhookUrl(<redacted>)");
    // 감싼 구조체로 흘러도 같다.
    let wrapped = format!("{:?}", Some(url));
    assert!(!wrapped.contains("abcDEF"), "{wrapped}");
}

#[test]
fn truncates_on_char_boundary() {
    assert_eq!(truncate_chars("abc", 5), "abc");
    assert_eq!(truncate_chars("abcde", 5), "abcde");
    assert_eq!(truncate_chars("abcdef", 5), "abcd…");
    // 여러 바이트 글자 — 바이트가 아니라 글자로 센다(경계를 가르면 패닉이다).
    let long = "가".repeat(2500);
    let cut = truncate_chars(&long, DISCORD_CONTENT_MAX_CHARS);
    assert_eq!(cut.chars().count(), DISCORD_CONTENT_MAX_CHARS);
    assert!(cut.ends_with('…'));
    let emoji = "😀".repeat(3);
    assert_eq!(truncate_chars(&emoji, 2), "😀…");
}

#[test]
fn payload_shape_blocks_mentions() {
    let v = WD.payload("@everyone 빌드 끝남", "aynx (dev)", false);
    assert_eq!(v["content"], "@everyone 빌드 끝남");
    assert_eq!(v["username"], "aynx (dev)");
    assert_eq!(v["allowed_mentions"], serde_json::json!({ "parse": [] }));
    assert_eq!(v.as_object().unwrap().len(), 3, "다른 키는 싣지 않는다");
    let long = "x".repeat(5000);
    assert_eq!(
        WD.payload(&long, "aynx", false)["content"]
            .as_str()
            .unwrap()
            .chars()
            .count(),
        DISCORD_CONTENT_MAX_CHARS
    );
}

#[test]
fn file_round_trip_and_removal() {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("aynx-messenger-{}-{nanos}", std::process::id()));
    let path = dir.join(WD.webhook_file());

    assert!(load_at(WD, &path).is_none(), "파일이 없으면 등록 안 됨");
    let url = WD.validate(GOOD).unwrap();
    save_at(&path, Some(&url)).expect("쓰기(부모 폴더도 만든다)");
    assert_eq!(load_at(WD, &path), Some(url));

    // 손으로 고쳐 망가진 파일은 등록 안 됨으로 읽는다.
    std::fs::write(&path, "https://evil.com/api/webhooks/1/x").unwrap();
    assert!(load_at(WD, &path).is_none());

    save_at(&path, None).expect("지우기");
    assert!(!path.exists());
    save_at(&path, None).expect("없는 파일을 지워도 성공");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn discord_escaping_rules() {
    // 옛 프런트 `escapeDiscordMarkdown` 시험(messenger-notify.test.ts)과 같은 입력 · 같은 결과.
    assert_eq!(
        D.escape("[click](https://evil.example)"),
        r"\[click\]\(https://evil.example\)"
    );
    assert_eq!(
        D.escape("[눌러](https://evil.example)"),
        r"\[눌러\]\(https://evil.example\)"
    );
    assert_eq!(D.escape("  a\n\n b\t*c*  "), r"a b \*c\*");
    assert_eq!(
        D.escape("**굵게** _기울임_ `코드` ~~취소~~ ||가림|| > 인용 # 제목"),
        r"\*\*굵게\*\* \_기울임\_ \`코드\` \~\~취소\~\~ \|\|가림\|\| \> 인용 \# 제목"
    );
    assert_eq!(D.escape("a\n\nb\\c <@123>"), r"a b\\c \<@123\>");
    assert_eq!(
        D.escape(r"<@123> # h > q `x` ~s~ |sp| _u_ \"),
        r"\<@123\> \# h \> q \`x\` \~s\~ \|sp\| \_u\_ \\"
    );
}

/// 옛 프런트 서식 시험(`messengerLine` · `messengerBody` · 사건 문구의 이스케이프)을 옮겨 온 것. 첫 줄 = 이름표 · 둘째 줄 = 사건.
#[test]
fn discord_render_matches_the_old_front_format() {
    // 머리 — 이름표만 굵게
    assert_eq!(
        D.render(&msg("aynx", "web-01", "끝", ""), &[]),
        "**web-01**\n끝"
    );
    assert_eq!(
        D.render(&msg("aynx (dev)", "a*b", "끝", ""), &[]),
        "**a\\*b**\n끝"
    );
    // 통계 줄 — 비면 싣지 않는다
    assert_eq!(
        D.render(&msg("aynx", "a", "x", "  "), &[]),
        "**a**\nx"
    );
    assert_eq!(
        D.render(&msg("aynx", "a", "x", "12분 30초"), &[]),
        "**a**\nx\n12분 30초"
    );
    // 사건에 섞인 남의 글자 — 명령 줄 · OSC 본문 · 에이전트 이름 · 여러 줄
    assert_eq!(
        D.render(
            &msg("aynx", "t", "\"npm run *build*\" 끝남 · 3분 05초", ""),
            &[]
        ),
        "**t**\n\"npm run \\*build\\*\" 끝남 · 3분 05초"
    );
    assert_eq!(
        D.render(&msg("aynx", "t", "Program notification — [x](y)", ""), &[]),
        "**t**\nProgram notification — \\[x\\]\\(y\\)"
    );
    assert_eq!(
        D.render(&msg("aynx", "t", "작업이 끝났습니다", ""), &[]),
        "**t**\n작업이 끝났습니다"
    );
    assert_eq!(
        D.render(&msg("aynx", "t", "프로그램 알림 — a\n\nb", ""), &[]),
        "**t**\n프로그램 알림 — a b"
    );
    // 알려진 차이 하나: 실패 문구의 괄호 `(코드 1)` 는 이제 걷힌다(Discord 가 그리는 모양은 같다).
    assert_eq!(
        D.render(&msg("aynx", "t", "명령 실패 · 3분 05초 (코드 1)", ""), &[]),
        "**t**\n명령 실패 · 3분 05초 \\(코드 1\\)"
    );
}

#[test]
fn clip_cuts_on_char_boundary() {
    assert_eq!(clip("짧다", EXCERPT_MAX_CHARS), "짧다");
    assert_eq!(clip("😀😀😀", 2), "😀…");
    assert_eq!(clip("a\n\n b", 10), "a b");
}

fn chars(lines: &[md::Line]) -> usize {
    lines.iter().map(md::Line::visible).sum()
}

fn texts(lines: &[md::Line]) -> Vec<String> {
    lines.iter().map(md::Line::text).collect()
}

#[test]
fn excerpt_keeps_lines_and_tidies_markdown() {
    let x = excerpt_lines("## 바뀐 것\n- `a.ts` — 고침\n* b\n+ c\n\n```rust\nlet x = 1;\n# 주석 · - 목록 아님\n```\n---\n다음으로 할까요?");
    assert_eq!(texts(&x), ["바뀐 것", "• a.ts — 고침", "• b", "• c", "let x = 1;", "# 주석 · - 목록 아님", "다음으로 할까요?"]);
    // 서식은 Discord · Telegram 에서 그대로 서식 — 제목 = 굵은 줄 · 코드 블록의 줄 = 인라인 코드(그 안은 해석하지 않는다)
    let lines: Vec<String> = x.iter().map(|l| D.excerpt(l)).collect();
    assert_eq!(lines[0], "**바뀐 것**");
    assert_eq!(lines[1], "• `a.ts` — 고침");
    assert_eq!(lines[5], "`# 주석 · - 목록 아님`");
    assert_eq!(Channel::Telegram.excerpt(&x[4]), "<code>let x = 1;</code>");
    assert_eq!(S.excerpt(&x[0]), "바뀐 것", "Slack 은 기호를 걷은 평문");
    // `#해시` 처럼 공백이 없는 `#` 는 제목이 아니다 — 그대로.
    assert_eq!(texts(&excerpt_lines("#123 고침")), ["#123 고침"]);
    assert!(excerpt_lines(" \n \n").is_empty());
}

#[test]
fn excerpt_long_keeps_first_and_last_paragraph() {
    let middle = "가운데 ".repeat(60);
    let text = format!("첫 문단입니다.\n\n{middle}\n\n{middle}\n\n다음으로 비밀번호 칸도 고칠까요?");
    let x = texts(&excerpt_lines(&text));
    assert_eq!(x.first().map(String::as_str), Some("첫 문단입니다."));
    assert_eq!(x.last().map(String::as_str), Some("다음으로 비밀번호 칸도 고칠까요?"), "끝 문단이 먼저 자리를 잡는다");
    assert!(x.iter().any(|l| l == "…"), "{x:?}");
    let x = excerpt_lines(&text);
    assert!(chars(&x) <= EXCERPT_MAX_CHARS && x.len() <= EXCERPT_MAX_LINES);

    // 줄이 많으면 8줄 안
    let many: String = (0..20).map(|i| format!("- 항목 {i}\n")).collect();
    let x = texts(&excerpt_lines(&many));
    assert_eq!(x.len(), EXCERPT_MAX_LINES);
    assert!(x.last().unwrap().ends_with('…'), "{x:?}");

    // 문단 하나가 너무 길면 앞에서부터 자른다(글자 경계)
    let x = texts(&excerpt_lines(&"가".repeat(900)));
    assert_eq!(x.len(), 1);
    assert_eq!(x[0].chars().count(), EXCERPT_MAX_CHARS);
    assert!(x[0].ends_with('…'));

    // 상한은 보이는 글자로 — 서식 기호는 글자 수를 먹지 않고, 굵게 가운데서 잘려도 닫힌다
    let bold = format!("**{}**", "가".repeat(900));
    let x = excerpt_lines(&bold);
    assert_eq!(chars(&x), EXCERPT_MAX_CHARS);
    let tg = Channel::Telegram.excerpt(&x[0]);
    assert!(tg.starts_with("<b>") && tg.ends_with("</b>…"), "{tg}");
    crate::messenger::md::tests::balanced(&tg).unwrap();
    let dc = D.excerpt(&x[0]);
    assert!(dc.starts_with("**") && dc.ends_with("**…"), "{dc}");
}

/// 발췌는 마크다운으로 그리되 남의 글자는 줄마다 걷는다 — 멘션 · 링크는 어느 채널에서도 서식으로 읽히지 않는다.
#[test]
fn excerpt_lines_are_escaped_one_by_one() {
    let t = tail_of(Some("<@123> **굵게**는\n\n> 인용 [x](y)"), None);
    let d = rendered(&conversation_block(AgentEvent::Stop, None, &t));
    assert_eq!(d, vec![r"> \<@123\> **굵게**는".to_string() + "\n" + r"> 인용 x \(y\)"]);
    let s: Vec<String> = conversation_block(AgentEvent::Stop, None, &t).iter().map(|l| S.render_convo_line(l)).collect();
    assert_eq!(s, vec!["> &lt;@123&gt; 굵게는\n> 인용 x (y)".to_string()]);
    let tg: Vec<String> = conversation_block(AgentEvent::Stop, None, &t).iter().map(|l| Channel::Telegram.render_convo_line(l)).collect();
    assert_eq!(tg, vec!["&gt; &lt;@123&gt; <b>굵게</b>는\n&gt; 인용 x (y)".to_string()]);
}

#[test]
fn permission_line_carries_the_tool_input() {
    crate::i18n::set_lang(crate::i18n::Lang::Ko);
    let mut t = tail_of(Some("고칠게요"), Some("Bash"));
    t.pending_input = Some(format!("npm run *build* {}", "x".repeat(300)));
    let perm = rendered(&conversation_block(AgentEvent::Permission, None, &t));
    assert_eq!(perm.len(), 1);
    assert!(perm[0].starts_with(r"> 묻는 도구: Bash · npm run \*build\* "), "{perm:?}");
    assert!(perm[0].ends_with('…'), "200자에서 자른다: {perm:?}");
    assert!(!perm[0].contains('\n'));
}

#[test]
fn grade_heads_the_first_line() {
    crate::i18n::set_lang(crate::i18n::Lang::Ko);
    let m = msg("Aynx", "proj · feat", "Claude 턴 끝", "").graded(Some(Grade::Action));
    assert_eq!(D.render(&m, &[]), "🟡 **확인 필요 · proj · feat**\nClaude 턴 끝");
    assert_eq!(S.render(&m, &[]), "🟡 *확인 필요 · proj · feat*\nClaude 턴 끝");
    let done = msg("Aynx", "p", "e", "").graded(Some(Grade::Done));
    assert_eq!(D.render(&done, &[]), "🟢 **완료 · p**\ne");
    let failed = msg("Aynx", "p", "e", "").graded(Some(Grade::Failed));
    assert_eq!(S.render(&failed, &[]), "❌ *실패 · p*\ne");
    // 이름표가 비면 앱 이름
    assert_eq!(D.render(&msg("Aynx", " ", "e", ""), &[]), "**Aynx**\ne");
    // 프런트 몸통의 등급 — 소문자 글자 · 없거나 null 이면 표시 없음 · 모르는 글자는 거절
    let front: Message =
        serde_json::from_value(serde_json::json!({ "app": "a", "label": "b", "event": "c", "grade": "done" })).unwrap();
    assert_eq!(front.grade, Some(Grade::Done));
    let none: Message = serde_json::from_value(serde_json::json!({ "app": "a", "label": "b", "event": "c", "grade": null })).unwrap();
    assert_eq!(none.grade, None);
    assert!(serde_json::from_value::<Message>(serde_json::json!({ "app": "a", "label": "b", "event": "c", "grade": "loud" })).is_err());
}

fn tail_of(text: Option<&str>, tool: Option<&str>) -> crate::agent_transcript::TurnTail {
    crate::agent_transcript::TurnTail {
        text: text.map(str::to_owned),
        pending_tool: tool.map(str::to_owned),
        pending_input: None,
    }
}

fn rendered(lines: &[ConvoLine]) -> Vec<String> {
    lines.iter().map(|l| D.render_convo_line(l)).collect()
}

#[test]
fn conversation_block_shapes() {
    let t = tail_of(Some("Split the **center**\ninto two."), Some("Bash"));
    let stop = conversation_block(AgentEvent::Stop, Some("알림 [센터]"), &t);
    assert_eq!(
        rendered(&stop),
        vec![
            r"알림 \[센터\]".to_string(),
            "> Split the **center**\n> into two.".to_string()
        ]
    );
    let perm = rendered(&conversation_block(AgentEvent::Permission, None, &t));
    assert_eq!(perm.len(), 1);
    assert!(
        perm[0].starts_with("> ") && perm[0].ends_with("Bash"),
        "{perm:?}"
    );
    assert!(
        !perm[0].contains("center"),
        "권한 물음에는 답 발췌를 싣지 않는다"
    );
    assert!(conversation_block(AgentEvent::Stop, None, &tail_of(None, None)).is_empty());
    assert!(
        conversation_block(AgentEvent::Stop, Some("  "), &tail_of(Some(" \n "), None)).is_empty()
    );
    // 첫 줄 이름표 · 둘째 줄 `[대화 제목 · ]사건` · 통계 줄 · 대화 줄들
    assert_eq!(D.render(&msg("aynx", "p", "e", ""), &[]), "**p**\ne");
    assert_eq!(
        D.render(&msg("aynx", "p", "e", "1분 00초"), &stop),
        "**p**\n알림 \\[센터\\] · e\n1분 00초\n> Split the **center**\n> into two."
    );
    // 제목이 없으면(대화 발췌를 끈 사람 · 제목 없는 대화) 사건만
    let untitled = conversation_block(AgentEvent::Stop, None, &t);
    assert_eq!(
        D.render(&msg("aynx", "p", "e", "1분 00초"), &untitled),
        "**p**\ne\n1분 00초\n> Split the **center**\n> into two."
    );
    // 등급 머리 · 세 채널
    let graded = msg("aynx", "proj · Claude Code", "작업이 끝났습니다", "3분 12초").graded(Some(Grade::Done));
    assert_eq!(
        D.render(&graded, &stop),
        "🟢 **완료 · proj · Claude Code**\n알림 \\[센터\\] · 작업이 끝났습니다\n3분 12초\n> Split the **center**\n> into two."
    );
    assert_eq!(
        S.render(&graded, &stop),
        "🟢 *완료 · proj · Claude Code*\n알림 [센터] · 작업이 끝났습니다\n3분 12초\n> Split the center\n> into two."
    );
    assert_eq!(
        Channel::Telegram.render(&graded, &stop),
        "🟢 <b>완료 · proj · Claude Code</b>\n알림 [센터] · 작업이 끝났습니다\n3분 12초\n&gt; Split the <b>center</b>\n&gt; into two."
    );
    // 사건이 비어도 제목은 둘째 줄에 · 둘 다 비면 첫 줄만
    assert_eq!(D.render(&msg("aynx", "p", " ", ""), &stop[..1]), "**p**\n알림 \\[센터\\]");
    assert_eq!(D.render(&msg("aynx", "p", " ", ""), &[]), "**p**");
}

const CONVO_ID: &str = "11111111-2222-4333-8444-5555555555aa";

/// 임시 Claude 루트 하나에 대화 파일 하나 — 루트.
fn claude_fixture(tag: &str, lines: &[serde_json::Value]) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let root = std::env::temp_dir().join(format!(
        "aynx-messenger-convo-{tag}-{}-{nanos}",
        std::process::id()
    ));
    let dir = root.join("C--w-p");
    std::fs::create_dir_all(&dir).unwrap();
    let body: String = lines.iter().map(|v| v.to_string() + "\n").collect();
    std::fs::write(dir.join(format!("{CONVO_ID}.jsonl")), body).unwrap();
    root
}

fn claude_lines(answer: &str) -> Vec<serde_json::Value> {
    use serde_json::json;
    vec![
        json!({"type": "user", "cwd": "/w/p", "sessionId": CONVO_ID, "timestamp": "2026-09-27T01:00:00.000Z",
               "origin": {"kind": "human"}, "message": {"role": "user", "content": "please split the center"}}),
        json!({"type": "ai-title", "aiTitle": "알림 센터 두 칸으로 나누기", "sessionId": CONVO_ID}),
        json!({"type": "assistant", "cwd": "/w/p", "sessionId": CONVO_ID, "timestamp": "2026-09-27T01:00:05.000Z",
               "message": {"model": "m", "content": [{"type": "thinking", "thinking": "SECRET-THOUGHT"}, {"type": "text", "text": answer}]}}),
    ]
}

#[test]
fn conversation_lines_read_title_and_excerpt_only_when_on() {
    let answer = format!(
        "NotificationCenter.svelte 에 두 칸을 나눴습니다.\n\n{}",
        "자세히 ".repeat(200)
    );
    let root = claude_fixture("on", &claude_lines(&answer));
    let roots = vec![root.clone()];
    let c = ConversationRef {
        agent: "claude".into(),
        id: CONVO_ID.into(),
        event: "stop".into(),
    };

    let lines = rendered(&conversation_lines_in(true, &c, Some(&roots)));
    assert_eq!(lines.len(), 2, "{lines:?}");
    assert!(lines[0].contains("알림 센터 두 칸으로 나누기"), "{lines:?}");
    assert!(
        lines[1].starts_with("> NotificationCenter.svelte 에 두 칸을"),
        "{lines:?}"
    );
    assert!(lines[1].ends_with('…'), "{lines:?}");
    assert!(lines[1].contains("
> …
> 자세히"), "첫 문단 · … · 끝 문단: {lines:?}");
    assert!(
        lines.iter().all(|l| !l.contains("SECRET-THOUGHT")),
        "생각은 싣지 않는다"
    );

    // 꺼져 있으면 아무것도 — 파일을 열지도 않는다.
    assert!(conversation_lines_in(false, &c, Some(&roots)).is_empty());
    // 모르는 사건 · 모르는 에이전트 · 모양이 틀린 id · 없는 대화 → 빈 목록(오류 문구 없음).
    for bad in [
        ConversationRef {
            agent: "claude".into(),
            id: CONVO_ID.into(),
            event: "other".into(),
        },
        ConversationRef {
            agent: "nope".into(),
            id: CONVO_ID.into(),
            event: "stop".into(),
        },
        ConversationRef {
            agent: "claude".into(),
            id: "../../etc/passwd".into(),
            event: "stop".into(),
        },
        ConversationRef {
            agent: "claude".into(),
            id: "99999999-2222-4333-8444-555555555555".into(),
            event: "stop".into(),
        },
    ] {
        assert!(conversation_lines_in(true, &bad, Some(&roots)).is_empty());
    }
    let _ = std::fs::remove_dir_all(&root);
}

#[test]
fn webhook_file_lives_in_the_config_root() {
    // 개발 폴더 씨앗에 들지 않는 것은 `instance.rs` 의 `seed_list_never_carries_secrets_or_tokens` 가 잰다.
    for c in Webhook::ALL {
        let path = webhook_path(*c).expect("설정 루트");
        assert_eq!(path.file_name().unwrap(), c.webhook_file());
        assert_eq!(c.channel().secret_files()[0], c.webhook_file());
        assert_eq!(path.parent(), crate::instance::config_root().as_deref());
    }
    assert_eq!(
        WD.webhook_file(),
        "discord-webhook",
        "파일 이름은 1단계 전과 같다(기존 등록이 산다)"
    );
    assert_eq!(WS.webhook_file(), "slack-webhook");
}

/// 승인 대기(승인 요약) — Rust 가 지은 덧줄도 **한 줄씩 똑같이 걷는다**(AI 가 쓴 설명이 섞여 있다). 어긋남은 Discord 붉은 embed.
#[test]
fn pending_lines_are_escaped_and_alert_is_an_embed() {
    let m = Message::with_lines(
        "Aynx",
        "원격 명령 승인 대기".into(),
        "제목".into(),
        vec!["AI 설명: <!everyone> **굵게** [링크](https://evil)".into(), "  ".into()],
        true,
    );
    let s = S.render(&m, &[]);
    assert!(s.contains("&lt;!everyone&gt;"), "{s}");
    assert!(!s.contains("<!everyone>"), "{s}");
    assert_eq!(s.lines().count(), 3, "이름표 · 사건 · 덧줄 하나(빈 덧줄은 싣지 않는다): {s}");
    let d = D.render(&m, &[]);
    assert!(d.contains(r"\*\*굵게\*\*") && d.contains(r"\[링크\]\(https://evil\)"), "{d}");
    let v = WD.payload(&d, "aynx", true);
    assert!(v.get("content").is_none(), "{v}");
    assert_eq!(v["embeds"][0]["color"], DISCORD_ALERT_COLOR);
    assert_eq!(v["allowed_mentions"]["parse"], serde_json::json!([]));
    let calm = WD.payload(&d, "aynx", false);
    assert!(calm.get("embeds").is_none() && calm["content"].is_string());
    // 프런트가 보낸 몸통에는 덧줄 · 경고 칸이 없다(역직렬화하지 않는다).
    let from_front: Message =
        serde_json::from_value(serde_json::json!({ "app": "a", "label": "b", "event": "c", "lines": ["x"], "alert": true })).unwrap();
    assert!(from_front.lines.is_empty() && !from_front.alert);
}

/// Telegram(2026-11-18) — HTML 서식: 굵게 `<b>` · 남의 글자의 `& < >` 를 걷는다(태그를 만들 수 없다) · 대화 줄도 줄마다. 웹훅 칸은 없다.
#[test]
fn telegram_renders_escaped_html() {
    const T: Channel = Channel::Telegram;
    assert_eq!(serde_json::to_string(&T).unwrap(), "\"telegram\"");
    assert!(T.webhook().is_none());
    assert_eq!((T.bot_file(), T.secret_files()), (Some("telegram-bot"), vec!["telegram-bot"]));
    // 3b · 4단계 — Discord · Slack 은 웹훅 · 봇 두 비밀 파일
    assert_eq!(Channel::Discord.secret_files(), ["discord-webhook", "discord-bot"]);
    assert_eq!(Channel::Slack.secret_files(), ["slack-webhook", "slack-bot"]);
    assert_eq!(Channel::Slack.bot_file(), Some("slack-bot"));
    let m = msg("aynx", "<a href=x>tile</a>", "턴 끝 & 다음", "2분").graded(Some(Grade::Done));
    let s = T.render(&m, &[ConvoLine::Excerpt(vec![md::Line::plain("<b>굵게</b> & 끝")])]);
    assert!(s.starts_with("🟢 <b>"), "{s}");
    assert!(s.contains("&lt;a href=x&gt;tile&lt;/a&gt;") && s.contains("턴 끝 &amp; 다음"), "{s}");
    assert!(s.contains("&gt; &lt;b&gt;굵게&lt;/b&gt; &amp; 끝"), "{s}");
    assert!(!s.contains("\n> "), "우리 인용 표식도 걷는다: {s}");
    assert_eq!(s.matches("<b>").count(), 1, "우리 태그 하나만: {s}");
    assert!(T.test_text().starts_with("<b>"));
    assert!(not_registered(T).contains("Telegram") && !not_registered(T).contains("http"));
    let long = T.clip_rendered(format!("<b>x</b> {}", "가".repeat(5000)));
    assert!(crate::telegram::units(&long) <= crate::telegram::TEXT_MAX);
}

/// 채팅 모양 AI 타일(`ct-`)의 알림은 대화 파일의 "묻는 도구" 줄을 싣지 않는다(실기 11-30 — 하위 에이전트의 WebFetch 가 부모의 `Agent` 로 적혔다) ·
/// 제목 · 발췌는 그대로 · 터미널 타일 알림은 그대로.
#[test]
fn chat_tile_alert_drops_the_transcript_tool_line() {
    let lines = || vec![ConvoLine::Title("t".into()), ConvoLine::PendingTool { name: "Agent".into(), input: Some("x".into()) }];
    let tools = |v: &[ConvoLine]| v.iter().filter(|l| matches!(l, ConvoLine::PendingTool { .. })).count();
    let chat = convo_for_stream(Some("ct-0000aaaa-1111-4222-8333-000000000001"), lines());
    assert_eq!((chat.len(), tools(&chat)), (1, 0));
    for s in [Some("local-s1"), None] {
        assert_eq!(tools(&convo_for_stream(s, lines())), 1, "{s:?}");
    }
}