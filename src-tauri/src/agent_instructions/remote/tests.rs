//! 실제 SSH 없이 순수 판정만 시험한다.
use super::*;

fn remote(id: &str, host: &str, path: &str) -> Project {
    serde_json::from_value(serde_json::json!({ "id": id, "name": id, "host": host, "path": path, "agent": null })).unwrap()
}

#[test]
fn picks_smallest_interactive_session_ignoring_alias_case() {
    let sessions = [(2, "DEV-01", false), (8, "dev-01", true), (4, "Dev-01", true), (1, "other", true)];
    assert_eq!(tile_id("dev-01", sessions.into_iter()), Some(4));
    assert_eq!(tile_id("unknown", sessions.into_iter()), None);
    assert_eq!(tile_id("dev-01", [(2, "DEV-01", false)].into_iter()), None);
}

#[test]
fn host_groups_keep_first_registration_order_and_skip_local() {
    let local: Project = serde_json::from_value(serde_json::json!({ "id": "l", "name": "l", "path": "C:/x", "host": null, "agent": null })).unwrap();
    let projects = [remote("a", "DEV", "~/a"), local, remote("b", "other", "~/b"), remote("c", "dev", "~/c")];
    let groups = host_groups(&projects);
    let ids: Vec<Vec<&str>> = groups.iter().map(|g| g.iter().map(|p| p.id.as_str()).collect()).collect();
    assert_eq!(ids, [vec!["a", "c"], vec!["b"]]);
}

#[test]
fn no_connection_is_one_unavailable_root_row() {
    let project = remote("p", "dev-01", "~/api");
    let row = no_connection(&project);
    assert_eq!(row.target, InstructionTarget::Project { project_id: "p".into(), file: "AGENTS.md".into(), subpath: None });
    assert_eq!(row.path, "~/api");
    assert_eq!(row.label, "AGENTS.md");
    assert_eq!(row.host.as_deref(), Some("dev-01"));
    assert!(!row.exists);
    assert_eq!(row.status, FileStatus::Unavailable);
    assert_eq!(row.bytes, None);
    assert_eq!(row.reason, Some(tr!(ko: "이 호스트에 열린 SSH 연결이 없습니다 — 그 호스트의 타일을 열고 다시 확인하세요", en: "There is no open SSH connection to this host — open a tile for that host and refresh")));
}

#[test]
fn remote_paths_show_in_tilde_form_only_under_home() {
    assert_eq!(crate::git_repo::tilde_form("/home/me/api/AGENTS.md", Some("/home/me")), "~/api/AGENTS.md");
    assert_eq!(crate::git_repo::tilde_form("/home/me-other/api", Some("/home/me")), "/home/me-other/api");
    assert_eq!(join_remote("/home/me/api", CLAUDE_DIR_FILE), "/home/me/api/.claude/CLAUDE.md");
}
