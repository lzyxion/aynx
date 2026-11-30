//! Codex 상태 DB(`state_5.sqlite`)로 받는 대화 — 2026-11-30 실측 모양(0.172 페이지형 · `source:"vscode"` · 표본에 턴 줄도 첫 말도 없음 ·
//! `session_index.jsonl` 에 없음 · `threads.has_user_event = 0` · `title = first_user_message`)만 본떴다. 값은 모두 지어냄.

use super::*;

/// 사람 말도 턴 줄도 표본(앞 128 KB · 꼬리 64 KB)에 없는 페이지형 롤아웃 — 개발자 지침과 답 글만 보인다.
fn paginated_rollout(id: &str, cwd: &str, source: Value) -> String {
    let mut meta = codex_meta_line(id, cwd, source, None);
    meta["payload"]["cli_version"] = json!("0.172.0");
    meta["payload"]["history_mode"] = json!("paginated");
    let mut vs = vec![meta];
    vs.push(json!({"type": "response_item", "payload": {"type": "message", "role": "developer", "content": [{"type": "input_text", "text": "<permissions instructions>"}]}}));
    vs.extend((0..3).map(|i| json!({"type": "response_item", "payload": {"type": "message", "role": "assistant", "content": [{"type": "output_text", "text": format!("answer {i}")}]}})));
    lines(&vs)
}

const SCHEMA: &str = "CREATE TABLE threads (
    id TEXT PRIMARY KEY, rollout_path TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT 'cli', cwd TEXT NOT NULL DEFAULT '', title TEXT NOT NULL DEFAULT '',
    has_user_event INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
    first_user_message TEXT NOT NULL DEFAULT '', name TEXT, agent_nickname TEXT, agent_role TEXT)";

struct Row<'a> {
    id: &'a str,
    cwd: &'a str,
    source: &'a str,
    first: &'a str,
    title: &'a str,
    user_event: i64,
    archived: i64,
    name: Option<&'a str>,
    nick: Option<&'a str>,
}

fn row<'a>(id: &'a str, cwd: &'a str, first: &'a str) -> Row<'a> {
    Row { id, cwd, source: "vscode", first, title: first, user_event: 0, archived: 0, name: None, nick: None }
}

fn write_db(home: &Path, rows: &[Row<'_>]) {
    let c = rusqlite::Connection::open(home.join(codex_state::DB_FILE)).unwrap();
    c.execute_batch(SCHEMA).unwrap();
    for r in rows {
        c.execute(
            "INSERT INTO threads (id, source, cwd, title, first_user_message, has_user_event, archived, name, agent_nickname)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            rusqlite::params![r.id, r.source, r.cwd, r.title, r.first, r.user_event, r.archived, r.name, r.nick],
        )
        .unwrap();
    }
}

/// `<home>/sessions/2026/11/30/` — 상태 DB 는 `<home>` 에 둔다(다른 시험의 임시 폴더와 섞이지 않게 home 을 따로).
fn codex_home(tag: &str) -> (PathBuf, PathBuf, PathBuf) {
    let home = temp_dir(tag);
    let root = home.join("sessions");
    let day = root.join("2026").join("11").join("30");
    std::fs::create_dir_all(&day).unwrap();
    (home, root, day)
}

fn ids(n: usize) -> Vec<String> {
    (0..n).map(|i| format!("01a22000-0000-7000-8000-{i:012}")).collect()
}

fn listed(list: &AgentSessionList) -> Vec<(&str, &str, TitleSource)> {
    list.groups
        .iter()
        .flat_map(|g| &g.sessions)
        .chain(&list.others)
        .map(|s| (s.id.as_str(), s.title.as_str(), s.title_source))
        .collect()
}

#[test]
fn turnless_paginated_rollouts_are_listed_with_the_state_db_first_message() {
    let (home, root, day) = codex_home("state-ok");
    let cwd = home.join("proj");
    std::fs::create_dir_all(&cwd).unwrap();
    let cwd = cwd.to_string_lossy().into_owned();
    let other = home.join("elsewhere").to_string_lossy().into_owned();
    let id = ids(13);
    for (i, x) in id.iter().enumerate() {
        let src = match i {
            9 => json!("exec"),
            _ => json!("vscode"),
        };
        std::fs::write(day.join(format!("rollout-2026-11-30T00-00-{i:02}-{x}.jsonl")), paginated_rollout(x, &cwd, src)).unwrap();
    }
    let long = format!("Explain {}", "why ".repeat(40));
    let mut rows = vec![
        row(&id[0], &cwd, "Fix the login\n   redirect"),
        // 사람이 붙인 이름은 Custom 자리
        Row { name: Some("Login work"), ..row(&id[1], &cwd, "first words") },
        Row { archived: 1, ..row(&id[2], &cwd, "archived one") },
        Row { source: "exec", ..row(&id[3], &cwd, "exec one") },
        Row { nick: Some("guardian"), ..row(&id[4], &cwd, "subagent one") },
        row(&id[5], &other, "other folder"),
        row(&id[6], &cwd, "<environment_context>\n<cwd>/w</cwd>\n</environment_context>"),
        row(&id[7], &cwd, "   "),
        // 8 = 행 없음
        // 9 = 롤아웃 메타가 exec — 행이 있어도 메타에서 빠진다
        row(&id[9], &cwd, "meta says exec"),
        Row { source: "{\"subagent\":{\"thread_spawn\":{}}}", ..row(&id[10], &cwd, "structured source") },
        // 사람 사건만 있고 첫 말은 모른다 — 대체 글
        Row { user_event: 1, ..row(&id[11], &cwd, "") },
        row(&id[12], &cwd, &long),
    ];
    // 첫 말 칸 · 제목 칸이 모두 주입 글이면 대화라는 증거도 제목도 아니다
    rows[6].title = "# AGENTS.md instructions";
    write_db(&home, &rows);
    let list = scan(&[(codex(), vec![root.clone()])], std::slice::from_ref(&cwd), 50);
    let mut got = listed(&list);
    got.sort_by_key(|(i, _, _)| i.to_string());
    let want_long = one_line(&long).unwrap();
    assert!(want_long.ends_with('…') && want_long.chars().count() <= TITLE_MAX_CHARS + 1);
    assert_eq!(
        got,
        vec![
            (id[0].as_str(), "Fix the login redirect", TitleSource::Prompt),
            (id[1].as_str(), "Login work", TitleSource::Custom),
            (id[11].as_str(), "Codex · wt/one", TitleSource::Fallback),
            (id[12].as_str(), want_long.as_str(), TitleSource::Prompt),
        ]
    );
    // id 를 아는 조회(채팅 타일 머리줄 · 메신저)도 같은 제목 — 증거는 묻지 않아 행이 없으면 대체 글
    let roots = [root.clone()];
    let title_of = |x: &str| conversation_title_of(codex(), &roots, &conversation_file(codex(), &roots, x).unwrap());
    assert_eq!(title_of(&id[0]).map(|(t, _)| t).as_deref(), Some("Fix the login redirect"));
    assert_eq!(title_of(&id[1]).map(|(_, s)| s), Some(TitleSource::Custom));
    assert_eq!(title_of(&id[6]).map(|(_, s)| s), Some(TitleSource::Fallback), "주입 글은 제목이 아니다");
    assert_eq!(title_of(&id[8]).map(|(_, s)| s), Some(TitleSource::Fallback));
    assert_eq!(title_of(&id[5]).map(|(_, s)| s), Some(TitleSource::Fallback), "cwd 가 다른 행은 버린다");
    let _ = std::fs::remove_dir_all(&home);
}

/// 이름은 `session_index.jsonl`(Codex `/rename` · 우리 이름 바꾸기) → DB 이름 · 제목은 DB 에 저장된 제목 → 표본이 본 첫 말 → DB 의 첫 말.
#[test]
fn explicit_names_then_saved_titles_then_sampled_prompts() {
    let (home, root, day) = codex_home("state-order");
    let cwd = home.to_string_lossy().into_owned();
    let id = ids(4);
    std::fs::write(day.join(format!("rollout-2026-11-30T00-00-00-{}.jsonl", id[0])), paginated_rollout(&id[0], &cwd, json!("vscode"))).unwrap();
    // 1 · 2 · 3 = 표본이 첫 말("Add a retry loop")을 본 파일
    for (i, x) in id.iter().enumerate().skip(1) {
        let mut vs = vec![codex_meta_line(x, &cwd, json!("cli"), None)];
        vs.extend(codex_body());
        std::fs::write(day.join(format!("rollout-2026-11-30T00-00-0{i}-{x}.jsonl")), lines(&vs)).unwrap();
    }
    write_db(
        &home,
        &[
            Row { name: Some("db name"), title: "db title", ..row(&id[0], &cwd, "db first") },
            Row { title: "Saved title", ..row(&id[1], &cwd, "db first two") },
            Row { title: "", ..row(&id[2], &cwd, "db first three") },
            Row { name: Some("db name four"), title: "Saved four", ..row(&id[3], &cwd, "db first four") },
        ],
    );
    std::fs::write(home.join("session_index.jsonl"), lines(&[json!({"id": id[0], "thread_name": "index name"})])).unwrap();
    let list = scan(&[(codex(), vec![root.clone()])], std::slice::from_ref(&cwd), 10);
    let mut got = listed(&list);
    got.sort_by_key(|(i, _, _)| i.to_string());
    let want = vec![
        (id[0].as_str(), "index name", TitleSource::Custom),
        (id[1].as_str(), "Saved title", TitleSource::Prompt),
        (id[2].as_str(), "Add a retry loop", TitleSource::Prompt),
        (id[3].as_str(), "db name four", TitleSource::Custom),
    ];
    assert_eq!(got, want);
    // id 를 아는 조회도 같은 순서
    let roots = [root.clone()];
    for (x, title, src) in &want {
        let got = conversation_title_of(codex(), &roots, &conversation_file(codex(), &roots, x).unwrap());
        assert_eq!(got, Some((title.to_string(), *src)), "{x}");
    }
    let _ = std::fs::remove_dir_all(&home);
}

/// 같은 id 의 롤아웃 둘이 메타 cwd 가 다르다 — 최근 파일이 DB 행과 cwd 가 달라도 cwd 가 맞는 옛 파일이 그 행(증거 · 제목)을 받는다.
#[test]
fn a_state_db_row_applies_only_to_the_rollout_whose_cwd_matches() {
    use std::time::{Duration, SystemTime};
    let (home, root, day) = codex_home("state-dup-cwd");
    let cwd = home.to_string_lossy().into_owned();
    let other = home.join("elsewhere").to_string_lossy().into_owned();
    let id = &ids(1)[0];
    let newer = day.join(format!("rollout-2026-11-30T09-00-00-{id}.jsonl"));
    let older = day.join(format!("rollout-2026-11-30T00-00-00-{id}.jsonl"));
    std::fs::write(&newer, paginated_rollout(id, &other, json!("vscode"))).unwrap();
    std::fs::write(&older, paginated_rollout(id, &cwd, json!("vscode"))).unwrap();
    let now = SystemTime::now();
    let at = |p: &Path, t: SystemTime| std::fs::OpenOptions::new().write(true).open(p).unwrap().set_modified(t).unwrap();
    at(&older, now - Duration::from_secs(3600));
    at(&newer, now);
    write_db(&home, &[Row { title: "Saved title", ..row(id, &cwd, "db first") }]);
    let list = scan(&[(codex(), vec![root.clone()])], std::slice::from_ref(&cwd), 10);
    assert_eq!(listed(&list), vec![(id.as_str(), "Saved title", TitleSource::Prompt)]);
    assert_eq!(list.groups[0].sessions.len(), 1, "cwd 가 맞는 옛 파일이 선다");
    // id 를 아는 조회는 최근 파일을 고르고, 그 파일과 cwd 가 다른 행은 얹지 않는다
    let roots = [root.clone()];
    let got = conversation_title_of(codex(), &roots, &conversation_file(codex(), &roots, id).unwrap());
    assert_eq!(got.map(|(_, s)| s), Some(TitleSource::Fallback));
    let _ = std::fs::remove_dir_all(&home);
}

/// DB 가 없거나 · 옛 판(칸 · 표 없음)이거나 · 망가졌으면 예전 그대로 — 표본이 턴을 본 대화만 목록에 선다.
#[test]
fn missing_old_or_broken_state_dbs_fall_back_to_the_sampled_list() {
    let id = ids(2);
    let setups: [(&str, Option<&str>); 4] = [
        ("none", None),
        ("old-columns", Some("CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT)")),
        ("no-table", Some("CREATE TABLE other (id TEXT)")),
        ("garbage", Some("")),
    ];
    for (tag, sql) in setups {
        let (home, root, day) = codex_home(&format!("state-{tag}"));
        let cwd = home.to_string_lossy().into_owned();
        std::fs::write(day.join(format!("rollout-2026-11-30T00-00-00-{}.jsonl", id[0])), paginated_rollout(&id[0], &cwd, json!("vscode"))).unwrap();
        let mut vs = vec![codex_meta_line(&id[1], &cwd, json!("cli"), None)];
        vs.extend(codex_body());
        std::fs::write(day.join(format!("rollout-2026-11-30T00-00-01-{}.jsonl", id[1])), lines(&vs)).unwrap();
        match sql {
            Some("") => std::fs::write(home.join(codex_state::DB_FILE), b"not a database at all").unwrap(),
            Some(sql) => rusqlite::Connection::open(home.join(codex_state::DB_FILE)).unwrap().execute_batch(sql).unwrap(),
            None => {}
        }
        let list = scan(&[(codex(), vec![root.clone()])], std::slice::from_ref(&cwd), 10);
        let got: Vec<&str> = listed(&list).into_iter().map(|(i, _, _)| i).collect();
        assert_eq!(got, vec![id[1].as_str()], "{tag}");
        let _ = std::fs::remove_dir_all(&home);
    }
}

/// 같은 id 의 롤아웃 둘 — 표본이 못 본 최근 파일도 DB 가 증거면 그 파일이 이긴다(목록 한 줄), DB 가 없으면 옛 파일이 선다.
#[test]
fn a_state_db_confirmed_newer_file_takes_the_row_of_its_id() {
    use std::time::{Duration, SystemTime};
    let (home, root, day) = codex_home("state-dup");
    let cwd = home.to_string_lossy().into_owned();
    let id = &ids(1)[0];
    let newer = day.join(format!("rollout-2026-11-30T00-00-00-{id}.jsonl"));
    let older = day.join(format!("rollout-2026-11-30T09-00-00-{id}.jsonl"));
    std::fs::write(&newer, paginated_rollout(id, &cwd, json!("vscode"))).unwrap();
    let mut vs = vec![codex_meta_line(id, &cwd, json!("cli"), None)];
    vs.extend(codex_body());
    std::fs::write(&older, lines(&vs)).unwrap();
    let now = SystemTime::now();
    let at = |p: &Path, t: SystemTime| std::fs::OpenOptions::new().write(true).open(p).unwrap().set_modified(t).unwrap();
    at(&older, now - Duration::from_secs(3600));
    at(&newer, now);
    let scan_now = || scan(&[(codex(), vec![root.clone()])], std::slice::from_ref(&cwd), 10);
    let before = scan_now();
    assert_eq!(listed(&before), vec![(id.as_str(), "Add a retry loop", TitleSource::Prompt)], "DB 없음 — 옛 파일");
    write_db(&home, &[Row { name: Some("Named later"), ..row(id, &cwd, "db first") }]);
    let after = scan_now();
    assert_eq!(listed(&after), vec![(id.as_str(), "Named later", TitleSource::Custom)]);
    let _ = std::fs::remove_dir_all(&home);
}
