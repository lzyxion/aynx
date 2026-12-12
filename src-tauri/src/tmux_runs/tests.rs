//! 앱이 만든 tmux 세션 장부 — 더하기 · 맞추기 · 폴더별 · 별칭 대소문자 · 상태 칩 · 스트림 이어받기 판정.

use super::*;

fn entry(alias: &str, name: &str, folder: &str, at: u64) -> RunEntry {
    RunEntry {
        alias: alias.into(),
        name: name.into(),
        folder: folder.into(),
        agent: None,
        stream: format!("s-{name}"),
        created_at: at,
    }
}

fn info(name: &str, attached: u32) -> TmuxSessionInfo {
    TmuxSessionInfo {
        name: name.into(),
        windows: 1,
        attached,
        created: 0,
        app_tiles: 0,
    }
}

#[test]
fn add_replaces_the_same_host_and_name_and_keeps_others() {
    let mut f = RunsFile::default();
    add(&mut f, entry("dev-01", "aynx-1", "~/api", 1));
    add(&mut f, entry("dev-01", "aynx-2", "~/api", 2));
    add(&mut f, entry("DEV-01", "aynx-1", "~/web", 3));
    assert_eq!(f.sessions.len(), 2, "같은 호스트(대소문자 무시) · 같은 이름은 하나");
    let one = find(&f, "dev-01", "aynx-1").unwrap();
    assert_eq!((one.folder.as_str(), one.created_at), ("~/web", 3), "새 것이 옛 것을 갈아 치운다");
    add(&mut f, entry("prod", "aynx-1", "~/api", 4));
    assert_eq!(f.sessions.len(), 3, "다른 호스트의 같은 이름은 따로");
}

#[test]
fn add_drops_the_oldest_over_the_cap() {
    let mut f = RunsFile::default();
    for n in 0..(CAP as u64 + 3) {
        add(&mut f, entry("h", &format!("aynx-{n}"), "~/a", 1000 - n));
    }
    assert_eq!(f.sessions.len(), CAP);
    let oldest = f.sessions.iter().map(|e| e.created_at).min();
    assert_eq!(oldest, Some(1000 - CAP as u64 + 1), "가장 오래된 셋이 빠진다");
}

#[test]
fn rows_are_per_folder_case_insensitive_alias_and_newest_first() {
    let mut f = RunsFile::default();
    add(&mut f, entry("Dev-01", "aynx-1", "~/api", 10));
    add(&mut f, entry("dev-01", "aynx-2", "~/api/", 30));
    add(&mut f, entry("dev-01", "aynx-3", "~/api-wt/fix", 20));
    add(&mut f, entry("other", "aynx-4", "~/api", 40));
    let names: Vec<String> = rows_for(&f, "DEV-01", "~/api").into_iter().map(|e| e.name).collect();
    assert_eq!(names, vec!["aynx-2", "aynx-1"], "끝 / 는 같은 폴더 · 워크트리 폴더 · 다른 호스트는 빠진다");
    let wt: Vec<String> = rows_for(&f, "dev-01", "~/api-wt/fix").into_iter().map(|e| e.name).collect();
    assert_eq!(wt, vec!["aynx-3"]);
}

/// 폴더 없이 연 tmux 세션도 장부에 오른다(전환의 "앱이 만든 세션") — 프로젝트 시작 화면 목록에는 뜨지 않는다.
#[test]
fn folderless_sessions_are_owned_but_not_in_project_rows() {
    let mut f = RunsFile::default();
    add(&mut f, entry("Ops-01", "aynx-1", "", 10));
    add(&mut f, entry("Ops-01", "aynx-2", "~/api", 20));
    assert!(find(&f, "ops-01", "aynx-1").is_some());
    let names: Vec<String> = rows_for(&f, "Ops-01", "~/api").into_iter().map(|e| e.name).collect();
    assert_eq!(names, vec!["aynx-2"]);
    let src = include_str!("../ssh/open.rs");
    let at = src.find("crate::tmux_runs::note_created(").unwrap();
    let from = src[..at].rfind("let chosen_tmux").unwrap();
    assert!(!src[from..at].contains(".filter(|c| !c.is_empty())"), "폴더가 없다고 적기를 건너뛰지 않는다");
}

#[test]
fn reconcile_drops_only_that_hosts_missing_names_in_every_folder() {
    let mut f = RunsFile::default();
    add(&mut f, entry("dev-01", "aynx-1", "~/api", 1));
    add(&mut f, entry("dev-01", "aynx-2", "~/web", 2));
    add(&mut f, entry("prod", "aynx-2", "~/api", 3));
    assert!(reconcile(&mut f, "DEV-01", &[info("aynx-1", 0), info("mine", 1)]));
    assert!(find(&f, "dev-01", "aynx-1").is_some());
    assert!(find(&f, "dev-01", "aynx-2").is_none(), "다른 폴더의 사라진 이름도 지운다");
    assert!(find(&f, "prod", "aynx-2").is_some(), "다른 호스트는 그대로");
    assert!(!reconcile(&mut f, "dev-01", &[info("aynx-1", 0)]), "바뀐 것이 없으면 쓰지 않는다");
    assert!(remove(&mut f, "Prod", "aynx-2"));
    assert!(!remove(&mut f, "prod", "aynx-2"));
}

#[test]
fn the_record_never_holds_a_token_and_reads_back() {
    let mut f = RunsFile::default();
    add(&mut f, RunEntry { agent: Some("claude".into()), ..entry("dev-01", "aynx-1", "~/api", 5) });
    let json = serde_json::to_string(&f).unwrap();
    assert_eq!(
        json,
        r#"{"sessions":[{"alias":"dev-01","name":"aynx-1","folder":"~/api","agent":"claude","stream":"s-aynx-1","createdAt":5}]}"#
    );
    assert_eq!(serde_json::from_str::<RunsFile>(&json).unwrap(), f);
}

#[test]
fn has_session_asks_for_the_exact_quoted_name() {
    assert_eq!(has_session_command("aynx-1"), "tmux has-session -t '=aynx-1'");
    assert_eq!(has_session_command("it's x"), r"tmux has-session -t '=it'\''s x'");
}

#[test]
fn exists_maps_exit_codes_and_failures() {
    assert_eq!(exists_of(Some(0), false, false), Exists::Yes);
    assert_eq!(exists_of(Some(1), false, false), Exists::No, "세션 · tmux 서버 없음");
    assert_eq!(exists_of(Some(127), false, false), Exists::No, "tmux 없음");
    assert_eq!(exists_of(Some(0), true, false), Exists::Unknown, "시한");
    assert_eq!(exists_of(None, false, true), Exists::Unknown, "exec 거절");
    assert_eq!(exists_of(Some(2), false, false), Exists::Unknown);
}

#[test]
fn rows_carry_the_state_chip_and_drop_names_missing_on_the_server() {
    let rows = vec![
        entry("h", "aynx-3", "~/a", 3),
        entry("h", "aynx-2", "~/a", 2),
        entry("h", "aynx-1", "~/a", 1),
        entry("h", "gone", "~/a", 0),
    ];
    let server = [info("aynx-3", 2), info("aynx-2", 3), info("aynx-1", 0)];
    let app = vec![("aynx-3".to_string(), "tile-a".to_string())];
    let out = build_rows(rows.clone(), Some(&server), &app, |s| s == "tile-a" || s == "s-aynx-3");
    let got: Vec<(&str, RunState, u32, bool)> =
        out.iter().map(|r| (r.name.as_str(), r.state, r.clients, r.stream_free)).collect();
    assert_eq!(
        got,
        vec![
            ("aynx-3", RunState::App, 1, false),
            ("aynx-2", RunState::Attached, 3, true),
            ("aynx-1", RunState::Idle, 0, true),
        ],
        "앱 타일 수는 클라이언트 수에서 뺀다 · 서버에 없는 이름은 빠진다"
    );
    assert_eq!(out[0].app_streams, vec!["tile-a"]);

    let unchecked = build_rows(rows, None, &app, |_| false);
    assert_eq!(unchecked.len(), 4, "확인 전에는 장부 그대로");
    assert_eq!(unchecked[0].state, RunState::App, "앱 타일이 붙어 있으면 확인 없이도 열림");
    assert!(unchecked[1..].iter().all(|r| r.state == RunState::Unchecked));
}

#[test]
fn a_stream_held_by_any_tile_is_never_free() {
    let rows = vec![entry("h", "aynx-1", "~/a", 1)];
    let held = |s: &str| s == "s-aynx-1";
    let out = build_rows(rows, Some(&[info("aynx-1", 0)]), &[], held);
    assert!(!out[0].stream_free, "코어가 쥔 스트림(끝난 항목 포함)은 이어받지 않는다");
}

#[test]
fn tmux_tiles_are_live_tiles_of_that_host_only() {
    let rows = [
        (1, "Dev-01", true, Some("aynx-1")),
        (2, "dev-01", true, Some("aynx-1")),
        (3, "dev-01", false, Some("aynx-1")),
        (4, "prod", true, Some("aynx-1")),
        (5, "dev-01", true, None),
        (6, "DEV-01 ", true, Some("work")),
    ];
    assert_eq!(
        tmux_tiles_of("dev-01", rows),
        vec![(1, "aynx-1".to_string()), (2, "aynx-1".to_string()), (6, "work".to_string())],
        "별칭은 대소문자 · 끝 공백 무시 · 끝난(헤드리스 · 닫힌) 세션 · 다른 호스트 · tmux 아닌 타일은 빠진다"
    );
}

#[test]
fn app_tile_counts_go_to_each_listed_session() {
    let mut list = vec![info("aynx-1", 3), info("work", 1), info("idle", 0)];
    let names = vec!["aynx-1".to_string(), "work".to_string(), "aynx-1".to_string(), "gone".to_string()];
    count_app_tiles(&mut list, &names);
    let got: Vec<(&str, u32)> = list.iter().map(|s| (s.name.as_str(), s.app_tiles)).collect();
    assert_eq!(got, vec![("aynx-1", 2), ("work", 1), ("idle", 0)]);
    assert_eq!(serde_json::to_value(&list[0]).unwrap()["appTiles"], 2);
}

#[test]
fn row_json_uses_the_front_names() {
    let out = build_rows(vec![entry("h", "aynx-1", "~/a", 1)], None, &[], |_| false);
    let v = serde_json::to_value(&out[0]).unwrap();
    assert_eq!(v["state"], "unchecked");
    assert_eq!(v["createdAt"], 1);
    assert_eq!(v["streamFree"], true);
    assert_eq!(v["appStreams"], serde_json::json!([]));
}

#[test]
fn switch_facts_carry_ledger_clients_windows_and_app_tiles() {
    let mut a = info("aynx-1", 1);
    a.windows = 2;
    let list = vec![a, info("work", 3)];
    let names = vec!["aynx-1".to_string(), "work".to_string(), "aynx-1".to_string()];
    let f = switch_facts_of("aynx-1", Some(&list), true, &names);
    assert_eq!(
        f,
        SwitchFacts { checked: true, found: true, owned: true, killable: true, attached: 1, windows: 2, app_tiles: 2 }
    );
    let gone = switch_facts_of("aynx-9", Some(&list), false, &names);
    assert!(gone.checked && !gone.found && gone.attached == 0 && gone.app_tiles == 0);
    let unchecked = switch_facts_of("aynx-1", None, true, &names);
    assert!(!unchecked.checked && !unchecked.owned, "확인 전에는 장부도 보지 않는다");
    assert!(!switch_facts_of("-bad", Some(&list), false, &[]).killable);
    let v = serde_json::to_value(&f).unwrap();
    assert_eq!(v["appTiles"], 2);
    assert_eq!(v["owned"], true);
}

/// 전환은 tmux 를 묻기만 한다 — 끄기는 사람 단추와 같은 `ssh_tmux_kill`(`tmux_kill_command`) 하나뿐이다.
#[test]
fn switch_facts_only_list_never_kill() {
    let me = include_str!("../tmux_runs.rs");
    let body = me.split("pub(crate) async fn switch_facts(").nth(1).unwrap();
    let body = &body[..body.find("\n}\n").or_else(|| body.find("\r\n}\r\n")).unwrap()];
    assert!(body.contains("tmux_list_command()"));
    for bad in ["kill", "send-keys", "write_session", "has_session_command"] {
        assert!(!body.contains(bad), "{bad}");
    }
}
