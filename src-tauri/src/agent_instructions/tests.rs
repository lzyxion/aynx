//! 지침 테스트는 임시 폴더만 쓴다. 사용자 홈·실제 설정·git·모델 호출은 없다.

use super::*;

struct Temp(PathBuf);

static TEMP_SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

impl Temp {
    fn new() -> Self {
        let sequence = TEMP_SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
        let path = std::env::temp_dir().join(format!("aynx-instructions-{}-{nanos}-{sequence}", std::process::id()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn path(&self, name: &str) -> PathBuf {
        join_relative(&self.0, name)
    }

    fn write(&self, name: &str, text: &str) -> PathBuf {
        let path = self.path(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        path
    }

    fn read(&self, name: &str) -> String {
        std::fs::read_to_string(self.path(name)).unwrap()
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn template(name: &str, description: Option<&str>, body: &str) -> InstructionTemplate {
    InstructionTemplate { name: name.into(), description: description.map(str::to_owned), body: body.into() }
}

fn project(id: &str, path: &Path) -> Project {
    serde_json::from_value(serde_json::json!({
        "id": id, "name": id, "path": path.to_string_lossy(), "host": null, "agent": null
    })).unwrap()
}

fn remote_project(id: &str, host: &str, path: &str) -> Project {
    serde_json::from_value(serde_json::json!({ "id": id, "name": id, "host": host, "path": path, "agent": null })).unwrap()
}

fn env(temp: &Temp, projects: Vec<Project>) -> Env {
    Env { claude_home: Some(temp.path("home/.claude")), codex_home: Some(temp.path("home/.codex")), projects }
}

fn project_target(id: &str, file: &str, subpath: Option<&str>) -> InstructionTarget {
    InstructionTarget::Project { project_id: id.into(), file: file.into(), subpath: subpath.map(str::to_owned) }
}

fn global(agent: &str) -> InstructionTarget {
    InstructionTarget::Global { agent: agent.into() }
}

fn local_path(located: &Located) -> (&Path, MakeParent) {
    match &located.place {
        Place::Local { path, parent } => (path.as_path(), *parent),
        Place::Remote { .. } => panic!("로컬 자리여야 한다"),
    }
}

/// 명령과 같은 순서 — 자리를 찾고 그 자리에 쓴다.
fn save(env: &Env, target: InstructionTarget, body: &str) -> Result<InstructionFileContent, String> {
    let located = locate(env, &target)?;
    let (path, parent) = local_path(&located);
    edit_local(located.target.clone(), path, parent, |existing| Ok(saved_body(existing, body)))
}

fn apply(env: &Env, target: InstructionTarget, body: &str, mode: ApplyMode) -> Result<InstructionFileContent, String> {
    let located = locate(env, &target)?;
    let (path, parent) = local_path(&located);
    edit_local(located.target.clone(), path, parent, |existing| applied_body(existing, body, mode))
}

// ── 템플릿 머리말 ──

#[test]
fn legacy_front_matter_keeps_description_and_ignores_other_keys() {
    let text = "---\r\ntargets: [\"claudecode\", 'codexcli'] # 도구\r\ndescription: 'It''s # a, rule' # 주석\r\naynx:\r\n  enabled: false\r\n  scope: project\r\n  projects: [\"p1\", 'p2']\r\nagentsmd:\r\n  subprojectPath: \"pkg/api\"\r\ncursor:\r\n  globs: [\"**/*.rs\"]\r\n\r\n# 주석 줄\r\nother: plain\r\n---\r\n본문\r\n";
    let parsed = parse("rule", text).unwrap();
    assert_eq!(parsed.description.as_deref(), Some("It's # a, rule"));
    assert_eq!(parsed.body, "본문\r\n");
    let escaped = parse("quotes", "---\ndescription: \"a \\\"quote\\\" \\n line\"\n---\nbody").unwrap();
    assert_eq!(escaped.description.as_deref(), Some("a \"quote\" \n line"));
    let plain = parse("plain", "---\ndescription: don't change # comment\n---\nbody").unwrap();
    assert_eq!(plain.description.as_deref(), Some("don't change"));
    let hash = parse("hash", "---\ndescription: C# rules\n---\n").unwrap();
    assert_eq!(hash.description.as_deref(), Some("C# rules"));
    let empty = parse("empty", "---\ndescription:\ntargets: \"*\"\n---\nbody").unwrap();
    assert_eq!(empty.description, None);
    let none = parse("none", "---\n---\nbody\n").unwrap();
    assert_eq!((none.description, none.body.as_str()), (None, "body\n"));
}

#[test]
fn plain_markdown_template_is_body_only() {
    let parsed = parse("plain", "# 규칙\n\n- 하나\n").unwrap();
    assert_eq!(parsed, template("plain", None, "# 규칙\n\n- 하나\n"));
    assert_eq!(parse("empty", "").unwrap().body, "");
}

#[test]
fn malformed_front_matter_is_an_error() {
    for bad in [
        "---\ndescription: x\nbody without close",
        "---\ndescription: \"unterminated\n---\n",
        "---\ndescription: 'a' trailing\n---\n",
        "---\ndescription: [list]\n---\n",
        "---\ndescription: a\ndescription: b\n---\n",
    ] {
        assert!(parse("bad", bad).is_err(), "{bad:?}");
    }
    assert!(parse("Bad", "body").is_err());
}

#[test]
fn serialize_round_trips_and_keeps_bodies_starting_with_fence() {
    for (item, newline) in [
        (template("a", Some("설명 \"따옴표\" # 해시"), "본문\n"), "\n"),
        (template("b", None, "plain\r\nbody\r\n"), "\r\n"),
        (template("c", None, "---\ntitle: not front matter\n---\nbody"), "\n"),
        (template("d", Some("x"), "---\nbody"), "\n"),
        (template("e", None, ""), "\n"),
    ] {
        let text = serialize(&item, newline);
        assert_eq!(parse(&item.name, &text).unwrap(), item, "{text:?}");
    }
    assert_eq!(serialize(&template("a", Some("  "), "body"), "\n"), "body");
    assert_eq!(serialize(&template("a", Some(" d "), "body"), "\r\n"), "---\r\ndescription: \"d\"\r\n---\r\nbody");
    assert_eq!(serialize(&template("a", None, "---\nx"), "\n"), "---\n---\n---\nx");
}

// ── 템플릿 라이브러리 ──

#[test]
fn templates_list_legacy_files_and_report_broken_without_body() {
    let temp = Temp::new();
    temp.write("legacy.md", "---\ntargets: [\"*\"]\naynx:\n  enabled: true\n  scope: global\n  projects: []\n---\nLEGACY_BODY");
    temp.write("plain.md", "PLAIN_BODY");
    temp.write("close.md", "---\ndescription: x\nPRIVATE_BODY");
    temp.write("Bad.md", "ignored");
    temp.write("unused.txt", "ignored");
    std::fs::create_dir_all(temp.path("folder.md")).unwrap();
    let listed = list_at(&temp.0).unwrap();
    assert_eq!(listed.items.iter().map(|i| i.name.as_str()).collect::<Vec<_>>(), ["legacy", "plain"]);
    assert_eq!(listed.items[0].body, "LEGACY_BODY");
    assert_eq!(listed.broken.iter().map(|b| b.name.as_str()).collect::<Vec<_>>(), ["close"]);
    assert!(!listed.broken[0].reason.contains("PRIVATE_BODY"));
    assert!(!format!("{:?}", listed.items[0]).contains("LEGACY_BODY"));
    let json = serde_json::to_value(&listed).unwrap();
    assert_eq!(json["items"][0]["name"], "legacy");
    assert!(json["items"][0].get("targets").is_none());
    assert!(list_at(&temp.path("missing")).unwrap().items.is_empty());
}

#[test]
fn template_save_rename_duplicate_and_delete() {
    let temp = Temp::new();
    let root = temp.path("instructions");
    let saved = save_at(&root, template("first", Some(" 설명 "), "a\r\nb"), None).unwrap();
    assert_eq!(saved.description.as_deref(), Some("설명"));
    assert_eq!(temp.read("instructions/first.md"), "---\ndescription: \"설명\"\n---\na\nb");
    assert!(save_at(&root, template("first", None, "x"), None).is_err());
    save_at(&root, template("second", None, "x"), None).unwrap();
    assert!(save_at(&root, template("second", None, "x"), Some("first")).is_err());
    // 옛 파일의 CRLF 를 이어받고, 이름을 바꾸면 옛 파일을 지운다.
    temp.write("instructions/legacy.md", "---\r\ntargets: [\"*\"]\r\n---\r\nold\r\n");
    let renamed = save_at(&root, template("renamed", None, "new\nline"), Some("legacy")).unwrap();
    assert_eq!(renamed.body, "new\r\nline");
    assert_eq!(temp.read("instructions/renamed.md"), "new\r\nline");
    assert!(!root.join("legacy.md").exists());
    assert_eq!(read_template_at(&root, "renamed").unwrap(), renamed);
    let long = "x".repeat(49);
    for bad in ["", "Upper", "../x", "a/b", long.as_str()] {
        assert!(save_at(&root, template(bad, None, "x"), None).is_err());
        assert!(delete_at(&root, bad).is_err());
        assert!(read_template_at(&root, bad).is_err());
    }
    assert!(save_at(&root, template("ok", None, "x"), Some("../x")).is_err());
    delete_at(&root, "renamed").unwrap();
    delete_at(&root, "renamed").unwrap();
    assert!(read_template_at(&root, "renamed").is_err());
    temp.write("instructions/broken.md", "---\nSECRET");
    assert!(!read_template_at(&root, "broken").unwrap_err().contains("SECRET"));
}

// ── 대상 검증 ──

#[test]
fn target_json_shape() {
    let target: InstructionTarget = serde_json::from_value(serde_json::json!({ "kind": "project", "projectId": "p", "file": "AGENTS.md" })).unwrap();
    assert_eq!(target, project_target("p", "AGENTS.md", None));
    assert_eq!(serde_json::to_value(global("claude")).unwrap(), serde_json::json!({ "kind": "global", "agent": "claude" }));
    assert_eq!(serde_json::to_value(ApplyMode::Append).unwrap(), "append");
    assert_eq!(serde_json::to_value(FileStatus::Unavailable).unwrap(), "unavailable");
}

#[test]
fn targets_are_strictly_validated() {
    let temp = Temp::new();
    let root = temp.path("repo");
    std::fs::create_dir_all(root.join("pkg/api")).unwrap();
    let env = env(&temp, vec![project("p", &root), remote_project("r", "dev", "~/api")]);
    for agent in ["gemini", "", "CLAUDE", "../claude"] {
        assert!(locate(&env, &global(agent)).is_err(), "{agent}");
    }
    for file in ["README.md", "../AGENTS.md", "agents.md", "sub/AGENTS.md", ".claude/../CLAUDE.md", "/etc/passwd", "C:\\x\\AGENTS.md", ""] {
        assert!(locate(&env, &project_target("p", file, None)).is_err(), "{file}");
        assert!(locate(&env, &project_target("r", file, None)).is_err(), "{file}");
    }
    let long = "x".repeat(201);
    for subpath in ["..", "a/../b", "a//b", "./a", "C:/x", "a\u{0}b", long.as_str()] {
        assert!(locate(&env, &project_target("p", "AGENTS.md", Some(subpath))).is_err(), "{subpath:?}");
    }
    assert!(locate(&env, &project_target("missing", "AGENTS.md", None)).is_err());
    let located = locate(&env, &project_target("p", "AGENTS.md", Some("\\pkg\\api\\"))).unwrap();
    assert_eq!(located.target, project_target("p", "AGENTS.md", Some("pkg/api")));
    assert_eq!(local_path(&located).0, root.join("pkg").join("api").join("AGENTS.md"));
    let located = locate(&env, &project_target("p", "AGENTS.md", Some("/"))).unwrap();
    assert_eq!(located.target, project_target("p", "AGENTS.md", None));
    let remote = locate(&env, &project_target("r", ".claude/CLAUDE.md", Some("pkg"))).unwrap();
    assert!(matches!(remote.place, Place::Remote { file: ".claude/CLAUDE.md", ref subpath, .. } if subpath.as_deref() == Some("pkg")));
}

#[test]
fn missing_or_invalid_project_roots_are_never_created() {
    let temp = Temp::new();
    let missing = temp.path("gone");
    let env = env(&temp, vec![
        project("gone", &missing), project("relative", Path::new("relative/path")),
        project("wsl", Path::new(r"\\wsl.localhost\Ubuntu\home\me")), project("repo", &temp.path("repo")),
    ]);
    std::fs::create_dir_all(temp.path("repo")).unwrap();
    for id in ["gone", "relative", "wsl"] {
        assert!(save(&env, project_target(id, "AGENTS.md", None), "x").is_err(), "{id}");
    }
    assert!(!missing.exists());
    assert_eq!(save(&env, project_target("repo", "AGENTS.md", Some("pkg")), "x").unwrap_err(), subfolder_missing());
    assert!(!temp.path("repo/pkg").exists());
    let wsl = Env { claude_home: Some(PathBuf::from(r"\\wsl$\Ubuntu\home\me\.claude")), codex_home: None, projects: Vec::new() };
    assert_eq!(locate(&wsl, &global("claude")).unwrap_err(), wsl_unsupported());
    assert!(locate(&wsl, &global("codex")).is_err());
}

// ── 템플릿 넣기 ──

#[test]
fn compose_applied_writes_plain_markdown() {
    assert_eq!(compose_applied(None, "rule\r\nnext", ApplyMode::Append), "rule\nnext");
    assert_eq!(compose_applied(Some(""), "rule", ApplyMode::Append), "rule");
    assert_eq!(compose_applied(Some("old\r\n"), "new\nline\n", ApplyMode::Replace), "new\r\nline\r\n");
    assert_eq!(compose_applied(Some("human"), "\n\nrule", ApplyMode::Append), "human\n\nrule");
    assert_eq!(compose_applied(Some("human\n"), "rule\n", ApplyMode::Append), "human\n\nrule\n");
    assert_eq!(compose_applied(Some("human\n\n"), "rule", ApplyMode::Append), "human\n\nrule");
    assert_eq!(compose_applied(Some("human\r\n"), "rule\nnext", ApplyMode::Append), "human\r\n\r\nrule\r\nnext");
    assert_eq!(compose_applied(Some("human"), "\n\r\n", ApplyMode::Append), "human");
    for out in [compose_applied(Some("a"), "b", ApplyMode::Append), compose_applied(None, "b", ApplyMode::Replace)] {
        assert!(!out.contains("<!--") && !out.contains("aynx"));
    }
    assert!(applied_body(Some(&[0xff_u8, 0xfe][..]),"x", ApplyMode::Append).is_err());
}

// ── 로컬 파일 ──

#[test]
fn local_files_save_read_apply_and_delete() {
    let temp = Temp::new();
    let root = temp.path("repo");
    std::fs::create_dir_all(root.join("pkg")).unwrap();
    let env = env(&temp, vec![project("p", &root)]);
    let target = project_target("p", "AGENTS.md", None);
    let located = locate(&env, &target).unwrap();
    let missing = read_local(located.target.clone(), local_path(&located).0).unwrap();
    assert!(!missing.exists && missing.body.is_empty());
    let saved = save(&env, target.clone(), "PRIVATE_BODY\nrule").unwrap();
    assert!(saved.exists);
    assert!(!format!("{saved:?}").contains("PRIVATE_BODY"));
    assert_eq!(temp.read("repo/AGENTS.md"), "PRIVATE_BODY\nrule");
    let read = read_local(saved.target.clone(), local_path(&located).0).unwrap();
    assert_eq!((read.exists, read.body.as_str()), (true, "PRIVATE_BODY\nrule"));
    // 기존 CRLF 를 지킨다.
    temp.write("repo/CLAUDE.md", "human\r\n");
    save(&env, project_target("p", "CLAUDE.md", None), "a\nb\n").unwrap();
    assert_eq!(temp.read("repo/CLAUDE.md"), "a\r\nb\r\n");
    let applied = apply(&env, project_target("p", "CLAUDE.md", None), "tmpl\n", ApplyMode::Append).unwrap();
    assert_eq!(applied.body, "a\r\nb\r\n\r\ntmpl\r\n");
    apply(&env, project_target("p", "CLAUDE.md", None), "only", ApplyMode::Replace).unwrap();
    assert_eq!(temp.read("repo/CLAUDE.md"), "only");
    // .claude 는 있는 폴더 안에 한 단계만 만든다.
    let claude_dir = save(&env, project_target("p", ".claude/CLAUDE.md", Some("pkg")), "dir").unwrap();
    assert_eq!(temp.read("repo/pkg/.claude/CLAUDE.md"), "dir");
    assert_eq!(claude_dir.target, project_target("p", ".claude/CLAUDE.md", Some("pkg")));
    apply(&env, project_target("p", "CLAUDE.local.md", None), "local", ApplyMode::Append).unwrap();
    assert_eq!(temp.read("repo/CLAUDE.local.md"), "local");
    for file in ["AGENTS.md", "CLAUDE.md"] {
        let located = locate(&env, &project_target("p", file, None)).unwrap();
        remove_file(local_path(&located).0).unwrap();
        remove_file(local_path(&located).0).unwrap();
        assert!(!temp.path(&format!("repo/{file}")).exists());
    }
}

#[test]
fn global_files_create_their_parent_folder() {
    let temp = Temp::new();
    let env = env(&temp, Vec::new());
    save(&env, global("claude"), "claude rule").unwrap();
    apply(&env, global("codex"), "codex rule", ApplyMode::Append).unwrap();
    assert_eq!(temp.read("home/.claude/CLAUDE.md"), "claude rule");
    assert_eq!(temp.read("home/.codex/AGENTS.md"), "codex rule");
}

#[test]
fn local_listing_covers_globals_projects_and_unavailable_roots() {
    let temp = Temp::new();
    let root = temp.path("repo");
    temp.write("repo/CLAUDE.local.md", "12345");
    temp.write("home/.codex/AGENTS.md", "abc");
    std::fs::create_dir_all(root.join("CLAUDE.md")).unwrap();
    let env = env(&temp, vec![
        project("p", &root), project("gone", &temp.path("gone")), remote_project("r", "dev", "~/api"),
    ]);
    let entries = list_local(&env);
    let summary: Vec<_> = entries.iter().map(|e| (e.label.as_str(), e.status, e.exists)).collect();
    assert_eq!(summary, [
        ("CLAUDE.md", FileStatus::Missing, false),
        ("AGENTS.md", FileStatus::Ready, true),
        ("AGENTS.md", FileStatus::Missing, false),
        ("CLAUDE.md", FileStatus::Error, false),
        ("CLAUDE.local.md", FileStatus::Ready, true),
        ("AGENTS.md", FileStatus::Unavailable, false),
    ]);
    assert_eq!(entries[0].target, global("claude"));
    assert_eq!(entries[1].bytes, Some(3));
    assert_eq!(entries[2].target, project_target("p", "AGENTS.md", None));
    assert_eq!(entries[4].target, project_target("p", "CLAUDE.local.md", None));
    assert_eq!(entries[4].bytes, Some(5));
    assert_eq!(entries[5].target, project_target("gone", "AGENTS.md", None));
    assert_eq!(entries[5].reason, Some(folder_missing()));
    assert!(entries.iter().all(|e| e.host.is_none()));
    let json = serde_json::to_value(&entries[4]).unwrap();
    assert_eq!(json["target"]["projectId"], "p");
    assert_eq!(json["status"], "ready");
    let wsl = Env { claude_home: Some(PathBuf::from(r"\\wsl$\Ubuntu\home\me\.claude")), codex_home: None, projects: Vec::new() };
    let entries = list_local(&wsl);
    assert_eq!(entries.len(), 1);
    assert_eq!((entries[0].status, entries[0].reason.clone()), (FileStatus::Unavailable, Some(wsl_unsupported())));
}
