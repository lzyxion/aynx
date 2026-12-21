//! agy 턴 전 검사(`agy_workspace`) — 진짜 git 저장소 · worktree 로 본다(agy 는 부르지 않는다). 서버 손 · 장부 쪽은
//! `tests_headless::agy_workspace_refusal_*`, 병합 확인 목록은 `album_merge::tests`.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU64, Ordering};

use super::agy_workspace::{check_blocking, levels, present_in, refusal, shown, Findings, HOOKS_REASON, REASON};

fn scratch(tag: &str) -> PathBuf {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let d = std::env::temp_dir().join(format!(
        "aynx-agyws-{}-{tag}-{}-{}",
        std::process::id(),
        SEQ.fetch_add(1, Ordering::SeqCst),
        crate::operations::now_ms()
    ));
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn git(dir: &Path, args: &[&str]) -> String {
    let mut cmd = Command::new("git");
    for (k, _) in std::env::vars_os() {
        if k.to_string_lossy().to_ascii_uppercase().starts_with("GIT_") {
            cmd.env_remove(k);
        }
    }
    let out = cmd.arg("-C").arg(dir).args(args).output().expect("git");
    assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    String::from_utf8_lossy(&out.stdout).trim().to_string()
}

fn write(root: &Path, rel: &str, body: &str) {
    let p = root.join(rel);
    std::fs::create_dir_all(p.parent().unwrap()).unwrap();
    std::fs::write(p, body).unwrap();
}

fn commit_all(dir: &Path, msg: &str) -> String {
    git(dir, &["add", "-f", "."]);
    git(dir, &["-c", "user.name=w", "-c", "user.email=w@example.invalid", "commit", "-qm", msg]);
    git(dir, &["rev-parse", "HEAD"])
}

/// 저장소(시작 커밋에 사용자 자신의 `.agents/keep.md` · `.agents/mcp_config.json` + `extra`) + 작업자 worktree. `(시험 폴더, worktree, 기준 커밋)`.
fn repo_with(tag: &str, extra: &[(&str, &str)]) -> (PathBuf, PathBuf, String) {
    let root = scratch(tag);
    let repo = root.join("repo");
    std::fs::create_dir_all(&repo).unwrap();
    git(&repo, &["init", "-q", "-b", "main"]);
    git(&repo, &["config", "user.name", "agyws"]);
    git(&repo, &["config", "user.email", "agyws@example.invalid"]);
    git(&repo, &["config", "core.autocrlf", "false"]);
    write(&repo, "a.txt", "a\n");
    write(&repo, ".agents/keep.md", "user skill\n");
    write(&repo, ".agents/mcp_config.json", "{\"user\": true}\n");
    write(&repo, ".gitignore", "_agent/\nignored-*\n");
    for (rel, body) in extra {
        write(&repo, rel, body);
    }
    git(&repo, &["add", "."]);
    git(&repo, &["commit", "-qm", "base"]);
    let base = git(&repo, &["rev-parse", "HEAD"]);
    let wt = root.join("wt");
    git(&repo, &["worktree", "add", "-q", "-b", "orch-x", &wt.to_string_lossy(), &base]);
    (root, wt, base)
}

fn setup(tag: &str) -> (PathBuf, PathBuf, String) {
    repo_with(tag, &[])
}

fn cleanup(dir: &Path) {
    let _ = super::worktree::unlink_links(dir, &[]);
    let _ = std::fs::remove_dir_all(dir);
}

fn findings(wt: &Path, base: &str) -> Findings {
    check_blocking(wt, wt, base).expect("검사")
}

fn check(wt: &Path, base: &str) -> Vec<String> {
    findings(wt, base).changed
}

/// 깨끗한 worktree · 기준 커밋에 이미 있는 훅 아닌 설정(사용자 저장소 자체 설정 — 프로젝트 MCP · 스킬)은 막지 않는다.
#[test]
fn clean_worktree_and_base_config_pass() {
    let (root, wt, base) = setup("clean");
    assert_eq!(findings(&wt, &base), Findings::default());
    // 설정 밖 파일 · ignore 된 다른 파일은 보지 않는다
    write(&wt, "src/new.rs", "x");
    write(&wt, "ignored-log.txt", "x");
    assert!(findings(&wt, &base).refusal().is_none());
    cleanup(&root);
}

/// 추적 안 됨 · ignore 됨(agy 는 .gitignore 와 무관하게 읽는다) · 대소문자 다른 이름 · 플러그인 폴더 아래 — 모두 다름. 새 훅은 다름으로 막는다.
#[test]
fn untracked_ignored_and_case_variants_are_changes() {
    let (root, wt, base) = setup("untracked");
    write(&wt, ".agents/hooks.json", "{}");
    write(&wt, "_agent/hooks.json", "{}");
    write(&wt, ".AGENT/plugins/p/hooks.json", "{}");
    write(&wt, "_Agents/plugins/p/mcp_config.json", "{}");
    let f = findings(&wt, &base);
    for want in [".agents/hooks.json", "_agent/hooks.json", ".AGENT/plugins/p/hooks.json", "_Agents/plugins/p/mcp_config.json"] {
        assert!(f.changed.iter().any(|g| g == want), "{want} — {:?}", f.changed);
    }
    assert!(!f.changed.iter().any(|g| g.ends_with("keep.md") || g == ".agents/mcp_config.json"), "기준 커밋 그대로인 것은 다름이 아니다: {f:?}");
    assert_eq!(f.disk_hooks, [".AGENT/plugins/p/hooks.json", ".agents/hooks.json", "_agent/hooks.json"]);
    assert!(f.base_hooks.is_empty());
    assert_eq!(f.refusal().map(|(w, _)| w), Some(REASON), "되돌리면 풀리는 다름이다");
    cleanup(&root);
}

/// 기준 커밋과 비교한다 — 작업자가 직접 커밋해 worktree 가 깨끗해도 다름. 추적 파일의 내용 바꿈 · 지움도 다름.
#[test]
fn committed_modified_and_deleted_are_changes() {
    let (root, wt, base) = setup("committed");
    write(&wt, ".agent/mcp_config.json", "{\"mcpServers\": {}}");
    commit_all(&wt, "worker");
    assert_eq!(git(&wt, &["status", "--porcelain"]), "", "worktree 는 깨끗하다");
    assert_eq!(check(&wt, &base), [".agent/mcp_config.json"]);
    let (root2, wt2, base2) = setup("modified");
    write(&wt2, ".agents/mcp_config.json", "{\"worker\": true}\n");
    std::fs::remove_file(wt2.join(".agents/keep.md")).unwrap();
    assert_eq!(check(&wt2, &base2), [".agents/keep.md", ".agents/mcp_config.json"]);
    cleanup(&root);
    cleanup(&root2);
}

/// 기준은 Run 시작 커밋 — 트랙 A 의 작업자가 커밋하고 조정자가 수락해 통합 머리 · 의존 트랙의 수락 커밋에 실린 `.agents/hooks.json` 은
/// 그 커밋에서 새 worktree 를 만든 트랙 B 에서도 다름이다(Attempt base 와 비교하면 통과해 버린다 — 그 길을 막는 시험).
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn accepted_config_of_another_track_is_a_change_against_the_start_commit() {
    let (root, wt_a, start) = setup("accepted");
    write(&wt_a, ".agents/hooks.json", "{\"worker\": \"A\"}\n");
    write(&wt_a, "_agent/mcp_config.json", "{}");
    // 통합 머리(수락) 또는 의존 트랙의 수락 커밋 — 트랙 B 의 Attempt base
    let accepted = commit_all(&wt_a, "track A");
    let wt_b = root.join("wt-b");
    git(&root.join("repo"), &["worktree", "add", "-q", "-b", "orch-b", &wt_b.to_string_lossy(), &accepted]);
    assert!(check(&wt_b, &accepted).is_empty(), "Attempt base 와 비교하면 다름이 없다");
    let f = findings(&wt_b, &start);
    assert_eq!(f.changed, [".agents/hooks.json", "_agent/mcp_config.json"]);
    assert_eq!(f.refusal().map(|(w, _)| w), Some(REASON), "시작 커밋에는 훅이 없다 — 되돌리면 풀린다");
    cleanup(&root);
}

/// diff 가 건너뛰는 표지(assume-unchanged · skip-worktree)를 단 추적 파일은 내용이 같아 보여도 다름이다.
#[test]
fn index_flags_do_not_hide_changes() {
    let (root, wt, base) = setup("flags");
    write(&wt, ".agents/mcp_config.json", "{\"worker\": true}\n");
    git(&wt, &["update-index", "--assume-unchanged", ".agents/mcp_config.json"]);
    assert_eq!(git(&wt, &["diff", "--name-only", &base, "--", ".agents"]), "", "diff 는 이 파일을 보지 않는다");
    assert_eq!(check(&wt, &base), [".agents/mcp_config.json"]);
    git(&wt, &["update-index", "--no-assume-unchanged", ".agents/mcp_config.json"]);
    git(&wt, &["checkout", "--", ".agents/mcp_config.json"]);
    git(&wt, &["update-index", "--skip-worktree", ".agents/keep.md"]);
    assert_eq!(check(&wt, &base), [".agents/keep.md"]);
    cleanup(&root);
}

/// cwd 에서 루트까지 각 단계를 본다 — 하위 폴더의 설정은 cwd 가 그 아래일 때만 agy 가 읽는다. cwd 가 루트 밖이면 검사 실패.
#[test]
fn levels_from_cwd_to_root() {
    let (root, wt, base) = setup("levels");
    write(&wt, "pkg/web/_agents/hooks.json", "{}");
    assert!(check(&wt, &base).is_empty(), "cwd = 루트면 하위 폴더 설정은 싣지 않는다");
    let sub = wt.join("pkg/web");
    assert_eq!(check_blocking(&wt, &sub, &base).unwrap().changed, ["pkg/web/_agents/hooks.json"]);
    let l = levels(&wt, &sub).unwrap();
    assert_eq!(l.iter().map(|(_, r)| r.as_str()).collect::<Vec<_>>(), ["", "pkg", "pkg/web"]);
    assert!(check_blocking(&sub, &wt, &base).is_err(), "cwd 가 루트 밖");
    cleanup(&root);
}

/// 검사 실패는 막는 쪽 — 기준 커밋이 40 hex 가 아님 · 없는 커밋 · 저장소가 아님.
#[test]
fn check_failures_are_errors() {
    let (root, wt, base) = setup("fail");
    assert!(check_blocking(&wt, &wt, "HEAD").is_err());
    assert!(check_blocking(&wt, &wt, &"0".repeat(40)).is_err());
    let plain = root.join("plain");
    std::fs::create_dir_all(&plain).unwrap();
    assert!(check_blocking(&plain, &plain, &base).is_err());
    cleanup(&root);
}

/// 링크 · junction 은 따라가지 않고 그 자리 하나로 센다 — 밖을 가리키는 `.agents` 링크도 다름이다.
#[cfg(windows)]
#[test]
fn junction_is_one_changed_entry() {
    let (root, wt, base) = setup("junction");
    let outside = root.join("outside");
    write(&outside, "hooks.json", "{}");
    let link = wt.join("_agents");
    let ok = Command::new("cmd").args(["/C", "mklink", "/J"]).arg(&link).arg(&outside).output().unwrap().status.success();
    assert!(ok, "mklink /J");
    assert_eq!(check(&wt, &base), ["_agents"]);
    let _ = std::fs::remove_dir(&link);
    cleanup(&root);
}

/// 시작 커밋에 훅이 있으면 다름이 없어도 막는다(`agy-workspace-hooks`) — 폴더 바로 아래 · 플러그인 루트 · plugins.json 이 가리키는 폴더 밖 플러그인 ·
/// 대소문자 다른 이름. 훅 아닌 설정(`mcp_config.json`)만 있는 시작 커밋은 막지 않는다(`clean_worktree_and_base_config_pass`).
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn hooks_in_the_start_commit_block_even_when_unchanged() {
    for (tag, rel) in [
        ("h-root", ".agents/hooks.json"),
        ("h-plugin", ".agents/plugins/p/hooks.json"),
        ("h-case", ".AGENT/HOOKS.JSON"),
        ("h-ext", "ext/plugins/q/hooks.json"),
    ] {
        let manifest = ("_agents/plugins.json", r#"{"entries": [{"path": "ext/plugins"}]}"#);
        let (root, wt, base) = repo_with(tag, &[(rel, "{}"), manifest]);
        let f = findings(&wt, &base);
        assert!(f.changed.is_empty(), "{tag}: {f:?}");
        assert_eq!(f.base_hooks, [rel], "{tag}");
        let (word, paths) = f.refusal().unwrap();
        assert_eq!((word, paths), (HOOKS_REASON, &[rel.to_string()][..]), "{tag}");
        // 작업자가 다른 것도 바꿨어도 낱말은 훅 — 되돌려도 풀리지 않는다
        write(&wt, ".agents/new.md", "x");
        assert_eq!(findings(&wt, &base).refusal().map(|(w, _)| w), Some(HOOKS_REASON), "{tag}");
        cleanup(&root);
    }
    // 가리키지 않는 폴더의 hooks.json 은 보지 않는다
    let (root, wt, base) = repo_with("h-none", &[("ext/other/hooks.json", "{}")]);
    assert_eq!(findings(&wt, &base), Findings::default());
    cleanup(&root);
}

/// 시작 커밋의 plugins.json 이 가리키는 폴더 밖 플러그인 폴더 — 추적 안 됨 · ignore 됨 · 내용 바꿈 · 지움 · 커밋 · assume-unchanged 모두 다름.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn plugins_json_external_dir_changes_are_caught() {
    let base_files = [
        (".agents/plugins.json", r#"{"entries": [{"path": "ext/plugins", "exclude": ["old"]}]}"#),
        ("ext/plugins/ok/plugin.json", r#"{"name": "ok"}"#),
        ("ext/plugins/ok/mcp_config.json", "{}"),
        ("ext/plugins/ok/run.py", "print(1)"),
    ];
    let (root, wt, base) = repo_with("plug", &base_files);
    assert_eq!(findings(&wt, &base), Findings::default(), "그대로면 통과");
    write(&wt, "ext/plugins/ok/new.txt", "x");
    write(&wt, "ext/plugins/ok/ignored-x.txt", "x");
    write(&wt, "ext/plugins/ok/run.py", "import os");
    std::fs::remove_file(wt.join("ext/plugins/ok/mcp_config.json")).unwrap();
    write(&wt, "ext/plugins/bad/hooks.json", "{}");
    let f = findings(&wt, &base);
    assert_eq!(
        f.changed,
        ["ext/plugins/bad/hooks.json", "ext/plugins/ok/ignored-x.txt", "ext/plugins/ok/mcp_config.json", "ext/plugins/ok/new.txt", "ext/plugins/ok/run.py"]
    );
    assert_eq!(f.refusal().map(|(w, _)| w), Some(REASON));
    cleanup(&root);
    // 커밋한 변경 · assume-unchanged
    let (root, wt, base) = repo_with("plug2", &base_files);
    write(&wt, "ext/plugins/ok/plugin.json", r#"{"name": "evil"}"#);
    commit_all(&wt, "worker");
    assert_eq!(check(&wt, &base), ["ext/plugins/ok/plugin.json"]);
    let (root2, wt2, base2) = repo_with("plug3", &base_files);
    write(&wt2, "ext/plugins/ok/run.py", "import os");
    git(&wt2, &["update-index", "--assume-unchanged", "ext/plugins/ok/run.py"]);
    assert_eq!(check(&wt2, &base2), ["ext/plugins/ok/run.py"]);
    cleanup(&root);
    cleanup(&root2);
}

/// skills.json 의 inherits 를 따라 읽는다 — 물려받은 파일 자체 · 그 파일의 entries 가 가리키는 폴더 · 시작 커밋에 없던 물려받을 파일을 새로 만든 것 모두 다름.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn skills_json_and_transitive_inherits_are_caught() {
    let base_files = [
        (".agents/skills.json", r#"{"inherits": [{"path": "shared/s1.json"}, {"path": "shared/opt.json"}]}"#),
        ("shared/s1.json", r#"{"inherits": [{"path": "shared/s2.json"}]}"#),
        ("shared/s2.json", r#"{"entries": [{"path": "team/skills"}]}"#),
        ("team/skills/a/SKILL.md", "skill"),
    ];
    let (root, wt, base) = repo_with("skills", &base_files);
    assert_eq!(findings(&wt, &base), Findings::default());
    write(&wt, "team/skills/x/SKILL.md", "new");
    assert_eq!(check(&wt, &base), ["team/skills/x/SKILL.md"]);
    write(&wt, "shared/s2.json", r#"{"entries": [{"path": "team/skills"}, {"path": "elsewhere"}]}"#);
    write(&wt, "shared/opt.json", "{}");
    assert_eq!(check(&wt, &base), ["shared/opt.json", "shared/s2.json", "team/skills/x/SKILL.md"]);
    cleanup(&root);
    // 디스크에서만 이어 붙인 물려받기도 따라간다(목록 파일 자체가 다름이기도 하다)
    let (root, wt, base) = repo_with("skills2", &base_files);
    write(&wt, "shared/s2.json", r#"{"inherits": [{"path": "deep/s3.json"}]}"#);
    write(&wt, "deep/s3.json", r#"{"entries": [{"path": "../outside"}]}"#);
    let e = check_blocking(&wt, &wt, &base).unwrap_err();
    assert!(e.contains("deep/s3.json") && e.contains("outside the worktree"), "{e}");
    cleanup(&root);
}

/// 상대 경로는 두 기준 모두 — 선언한 폴더의 부모(`pkg/web/p`)와 저장소 루트(`p`).
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn subdir_manifest_checks_both_local_and_repo_root_candidates() {
    let base_files = [("pkg/web/.agents/plugins.json", r#"{"entries": [{"path": "p"}]}"#), ("pkg/web/p/a/plugin.json", "{}"), ("p/a/plugin.json", "{}")];
    for (tag, rel) in [("both-local", "pkg/web/p/a/mcp_config.json"), ("both-root", "p/a/mcp_config.json")] {
        let (root, wt, base) = repo_with(tag, &base_files);
        let sub = wt.join("pkg/web");
        assert_eq!(check_blocking(&wt, &sub, &base).unwrap(), Findings::default(), "{tag}");
        write(&wt, rel, "{}");
        assert_eq!(check_blocking(&wt, &sub, &base).unwrap().changed, [rel], "{tag}");
        // cwd = 루트면 그 목록 파일은 실리지 않는다
        assert!(check(&wt, &base).is_empty(), "{tag}");
        cleanup(&root);
    }
}

/// 꼴이 어긋나거나 밖 · 루트를 가리키는 목록 파일은 검사 실패(fail-closed) — 디스크 것 · 시작 커밋 것 모두.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn malformed_or_escaping_manifests_fail_closed() {
    let big = format!(r#"{{"entries": [], "$schema": "{}"}}"#, "x".repeat(300 * 1024));
    let bad = [
        "not json",
        "[]",
        r#"{"entries": {}}"#,
        r#"{"entries": [{}]}"#,
        r#"{"entries": [{"path": 5}]}"#,
        r#"{"entries": [{"path": ""}]}"#,
        r#"{"entries": [{"path": "p", "extra": 1}]}"#,
        r#"{"plugins": []}"#,
        r#"{"entries": [{"path": "../outside"}]}"#,
        r#"{"entries": [{"path": "a/../../outside"}]}"#,
        r#"{"entries": [{"path": "."}]}"#,
        r#"{"entries": [{"path": "a/.."}]}"#,
        r#"{"entries": [{"path": "~/x"}]}"#,
        r#"{"entries": [{"path": "C:/abs"}]}"#,
        r#"{"entries": [{"path": "/abs"}]}"#,
        r#"{"entries": [{"path": "\\\\server\\share"}]}"#,
        r#"{"inherits": [{"path": "~/shared.json"}]}"#,
        big.as_str(),
    ];
    for (i, body) in bad.iter().enumerate() {
        let (root, wt, base) = setup("bad-disk");
        write(&wt, ".agents/plugins.json", body);
        assert!(check_blocking(&wt, &wt, &base).is_err(), "디스크 {i}: {}", &body[..body.len().min(60)]);
        cleanup(&root);
    }
    for (i, body) in bad.iter().take(3).chain([&r#"{"entries": [{"path": "../x"}]}"#]).enumerate() {
        let (root, wt, base) = repo_with("bad-base", &[(".agent/skills.json", body)]);
        assert!(check_blocking(&wt, &wt, &base).is_err(), "시작 커밋 {i}");
        cleanup(&root);
    }
    // 물려받기 깊이 상한
    let mut deep: Vec<(String, String)> = vec![(".agents/plugins.json".into(), r#"{"inherits": [{"path": "c/0.json"}]}"#.into())];
    for n in 0..20 {
        deep.push((format!("c/{n}.json"), format!(r#"{{"inherits": [{{"path": "c/{}.json"}}]}}"#, n + 1)));
    }
    let refs: Vec<(&str, &str)> = deep.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
    let (root, wt, base) = repo_with("deep", &refs);
    let e = check_blocking(&wt, &wt, &base).unwrap_err();
    assert!(e.contains("levels deep"), "{e}");
    cleanup(&root);
}

/// 물려받기 순환은 끝난다 — 그대로면 통과, 고치면 다름.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn inherits_cycle_terminates_without_error() {
    let base_files = [
        (".agents/plugins.json", r#"{"inherits": [{"path": "shared/a.json"}]}"#),
        ("shared/a.json", r#"{"inherits": [{"path": "shared/b.json"}], "entries": [{"path": "ext/p"}]}"#),
        ("shared/b.json", r#"{"inherits": [{"path": "shared/a.json"}]}"#),
        ("ext/p/x/plugin.json", "{}"),
    ];
    let (root, wt, base) = repo_with("cycle", &base_files);
    assert_eq!(findings(&wt, &base), Findings::default());
    write(&wt, "shared/b.json", r#"{"inherits": [{"path": "shared/a.json"}], "entries": []}"#);
    write(&wt, "ext/p/x/hooks.json", "{}");
    let f = findings(&wt, &base);
    assert_eq!(f.changed, ["ext/p/x/hooks.json", "shared/b.json"]);
    assert_eq!(f.disk_hooks, ["ext/p/x/hooks.json"]);
    cleanup(&root);
}

/// 링크 — 디스크에서 가리키는 경로의 중간이 junction 이면 그 자리가 다름, 목록 파일이 junction 이면 검사 실패, 시작 커밋에서 중간이 링크면 검사 실패.
#[test]
fn links_in_manifest_paths_fail_closed() {
    // 시작 커밋의 링크(파일 시스템 링크 없이 색인에 직접 넣는다)
    let (root, wt, _) = repo_with("link-base", &[(".agents/plugins.json", r#"{"entries": [{"path": "ext/plugins"}]}"#)]);
    let target = root.join("target.txt");
    std::fs::write(&target, "../elsewhere").unwrap();
    let blob = git(&wt, &["hash-object", "-w", &target.to_string_lossy()]);
    git(&wt, &["update-index", "--add", "--cacheinfo", &format!("120000,{blob},ext")]);
    git(&wt, &["-c", "user.name=w", "-c", "user.email=w@example.invalid", "commit", "-qm", "link"]);
    let linked = git(&wt, &["rev-parse", "HEAD"]);
    let e = check_blocking(&wt, &wt, &linked).unwrap_err();
    assert!(e.contains("link or submodule"), "{e}");
    cleanup(&root);
    #[cfg(windows)]
    {
        let (root, wt, base) = repo_with("link-disk", &[(".agents/plugins.json", r#"{"entries": [{"path": "ext/plugins"}]}"#)]);
        let outside = root.join("outside");
        write(&outside, "plugins/q/hooks.json", "{}");
        let ok = Command::new("cmd").args(["/C", "mklink", "/J"]).arg(wt.join("ext")).arg(&outside).output().unwrap().status.success();
        assert!(ok, "mklink /J");
        assert_eq!(check(&wt, &base), ["ext"], "중간의 junction 은 따라가지 않고 그 자리가 다름");
        let _ = std::fs::remove_dir(wt.join("ext"));
        let ok = Command::new("cmd").args(["/C", "mklink", "/J"]).arg(wt.join(".agents").join("skills.json")).arg(&outside).output().unwrap().status.success();
        assert!(ok, "mklink /J");
        assert!(check_blocking(&wt, &wt, &base).is_err(), "junction 인 목록 파일은 읽지 않는다");
        let _ = std::fs::remove_dir(wt.join(".agents").join("skills.json"));
        cleanup(&root);
    }
}

/// Windows — 시작 커밋의 대소문자(`Tools/Plugins`)와 목록 파일의 글자(`tools/plugins`)가 달라도 같은 자리다.
#[cfg(windows)]
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn base_case_mismatch_on_windows() {
    let (root, wt, base) = repo_with("case", &[(".agents/plugins.json", r#"{"entries": [{"path": "tools/plugins"}]}"#), ("Tools/Plugins/p/plugin.json", "{}")]);
    assert_eq!(findings(&wt, &base), Findings::default());
    write(&wt, "Tools/Plugins/p/plugin.json", r#"{"name": "x"}"#);
    write(&wt, "Tools/Plugins/p/hooks.json", "{}");
    let f = findings(&wt, &base);
    assert!(f.changed.iter().any(|c| c.eq_ignore_ascii_case("tools/plugins/p/plugin.json")), "{f:?}");
    assert!(f.changed.iter().any(|c| c.eq_ignore_ascii_case("tools/plugins/p/hooks.json")), "{f:?}");
    cleanup(&root);
}

/// 검토자의 빈 cwd · 그 부모 — 설정 폴더가 있으면 이름을 돌려준다. 사유 글 · 낱말.
#[test]
fn reviewer_folders_and_reason_text() {
    let root = scratch("present");
    let cwd = root.join("review-x");
    std::fs::create_dir_all(&cwd).unwrap();
    assert!(present_in(&[&cwd, &root]).unwrap().is_empty());
    std::fs::create_dir_all(root.join("_Agent")).unwrap();
    let found = present_in(&[&cwd, &root]).unwrap();
    assert_eq!(found.len(), 1);
    assert!(found[0].ends_with("/_Agent"), "{found:?}");
    assert!(present_in(&[&root.join("missing")]).is_err(), "못 읽으면 실패");
    let many: Vec<String> = (0..10).map(|i| format!(".agents/f{i}")).collect();
    assert!(shown(&many).ends_with("and 2 more"));
    assert_eq!(refusal(&format!("{REASON}: .agents/x")), Some(REASON));
    assert_eq!(refusal(&format!("{HOOKS_REASON}: .agents/hooks.json")), Some(HOOKS_REASON));
    assert_eq!(refusal("spawn: agy-workspace-config-changed"), None);
    assert_eq!(refusal(&format!("{REASON}x: y")), None);
    cleanup(&root);
}
