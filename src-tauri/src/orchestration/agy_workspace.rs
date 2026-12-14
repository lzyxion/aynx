//! agy(Antigravity CLI) 턴 전 검사 — 그 턴의 작업 공간 설정이 Run 시작 커밋과 같은가 · 시작 커밋에 훅이 있는가(실측 agy 1.5.30 · 근거
//! docs/log/2026-12-13-orchestration-in-tile.md 5.9 · 9절 6b · 11.1).
//!
//! 왜 있나: agy 는 cwd 에서 저장소 루트까지 각 단계의 `.agents/` · `.agent/` · `_agents/` · `_agent/` 를 찾아 프로젝트 훅(`hooks.json` ·
//! `plugins/<p>/hooks.json`)을 **승인 없이 실행**하고 프로젝트 MCP 서버(`mcp_config.json` · `plugins/<p>/mcp_config.json`)를 **승인 없이 띄운다**
//! (프로세스의 첫 prompt 때 읽음 · 신뢰 목록과 무관 · 끄는 ACP 옵션 · 환경 변수 · 플래그 없음 — `--include-default-customizations=false` 도 효과 없음).
//! 그 폴더의 `plugins.json` · `skills.json` 이 가리키는 **폴더 밖 경로**(`entries[].path` · `inherits[].path`)의 훅 · MCP 도 같이 실린다(11.1).
//! 작업자가 턴 N 에 accept-edits 로 그 파일을 쓰면(승인 0) 턴 N+1 의 새 프로세스에서 작업자가 고른 명령이 앱의 승인 문 밖에서 돈다 → docs/invariants.md 전문 4.
//!
//! 계약:
//! - 서버 손(`server::workers`)은 agy 턴을 띄우기 **직전**에 이 검사를 부르고, 막을 것이 있거나 **검사가 실패하면** 그 턴을 띄우지 않는다(fail-closed).
//!   턴마다 새 프로세스라 검사와 기동 사이에 그 폴더를 쓸 agy 가 없다(지난 턴 프로세스는 끝났다). 같은 worktree 를 다른 턴에 쓴 Claude · Codex
//!   작업자의 쓰기도 다음 agy 턴 직전에 여기서 걸린다.
//! - 비교 기준은 **Run 시작 커밋**(앨범을 연 때의 HEAD — `Run::start_commit` · `Integration::base_commit`)이다. worktree HEAD 도 Attempt base 도
//!   아니다 — 작업자가 직접 커밋할 수 있고, Attempt base(통합 머리 · 의존 트랙의 수락 커밋)는 다른 트랙의 AI 작업자가 쓰고 AI 조정자가 수락한
//!   커밋일 수 있다(그 트랙이 커밋한 `.agents/hooks.json` 이 통합 머리를 타고 다음 agy 턴의 기준이 되면 안 된다). 기준이 없으면 막는다.
//! - 검사 대상 = 네 폴더 + 그 폴더 바로 아래 `plugins.json` · `skills.json`(대소문자 무시 · 시작 커밋 것과 디스크 것 **둘 다**)이 가리키는 저장소 안 경로
//!   (`inherits` 는 따라 읽는다 · 순환 · 깊이 · 개수 상한). 상대 경로는 agy 문서가 두 기준(선언한 폴더의 부모 · 저장소 루트)을 함께 적어 **둘 다** 본다.
//!   절대 · `~/` · 드라이브 · `..` 로 밖 · 저장소 루트 자체를 가리키거나 JSON 이 깨졌거나 꼴이 어긋나면 검사 실패다.
//! - **시작 커밋에 훅(`hooks.json` — 대소문자 무시 · 검사 대상 어디든)이 있으면 막는다**([`HOOKS_REASON`]). PreToolUse 훅의 `auto_approve` 는
//!   권한 요청 없이 실행하고, `overwrite` 는 카드에 보인 명령과 실제로 도는 명령을 어긋나게 하며, 훅은 그 폴더 밖 스크립트를 부를 수 있다(11.1) —
//!   훅이 있는 저장소에서는 앱의 승인 문이 사람 결정의 뜻을 지키지 못한다. 시작 커밋의 다른 설정(`mcp_config.json` · 규칙 · 스킬)은 막지 않는다 —
//!   사용자 저장소가 커밋한 사용자 자신의 설정이고, 그 MCP 도구 호출은 권한 요청으로 온다. 바뀌면 막는다([`REASON`]).
//! - 디스크는 git 과 따로 걷는다 — agy 는 `.gitignore` 와 무관하게 읽으니 추적 안 됨 · ignore 됨 파일도 기준 커밋에 없으면 다름이다.
//!   추적 파일의 내용 · 지움은 `git diff <base>` 로, assume-unchanged · skip-worktree 표지는 그 자체를 다름으로 본다(diff 가 그 파일을 건너뛴다).
//! - 링크 · junction 은 따라가지 않고 그 자리 하나로 센다(기준 커밋에 그 경로가 없으면 다름). 검사 대상 경로의 **중간**이 디스크에서 링크면 그 자리를
//!   다름으로, 시작 커밋에서 링크 · 서브모듈이면 검사 실패로 본다(안을 볼 수 없다).
//! - 판이 바뀌면(`agy_cli::tested` 밖) 폴더 목록 · 목록 파일 꼴 · "첫 prompt 때 한 번 읽음" 을 다시 잰다.

use std::collections::{BTreeSet, HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};

use serde_json::Value;

use super::git::{child_env, hex40, Git};
use super::store::reason;

/// 턴 실패 · 알림의 낱말(프런트 `TURN_REASON_KEY`) — 작업 공간 설정이 시작 커밋과 다르다(또는 검사 실패).
pub(crate) const REASON: &str = "agy-workspace-config-changed";
/// 시작 커밋에 Antigravity 훅이 있다 — 그 저장소에서는 agy 아티스트를 띄우지 않는다.
pub(crate) const HOOKS_REASON: &str = "agy-workspace-hooks";

/// agy 가 작업 공간 설정으로 읽는 폴더 이름(대소문자 무시).
pub(crate) const DIRS: [&str; 4] = [".agents", ".agent", "_agents", "_agent"];
/// 폴더 밖 경로를 끌어오는 목록 파일(그 폴더 바로 아래 · 대소문자 무시).
const MANIFESTS: [&str; 2] = ["plugins.json", "skills.json"];
const HOOKS_FILE: &str = "hooks.json";
/// 목록 파일의 최상위 · 항목 칸(agy `json_configs.md`). 모르는 칸은 검사 실패 — 경로를 실은 새 칸을 놓치지 않게.
const TOP_KEYS: [&str; 5] = ["entries", "inherits", "exclude", "include_only", "$schema"];
const ITEM_KEYS: [&str; 3] = ["path", "include_only", "exclude"];

const ENTRIES_MAX: usize = 4096;
const DEPTH_MAX: usize = 24;
const MANIFEST_BYTES_MAX: usize = 256 * 1024;
/// 읽는 목록 파일 수(시작 커밋 · 디스크 따로 센다).
const MANIFESTS_MAX: usize = 64;
const INHERIT_DEPTH_MAX: usize = 16;
const TARGETS_MAX: usize = 256;
/// 사유 글에 싣는 경로 수.
const SHOWN_MAX: usize = 8;

pub(crate) fn is_config_dir(name: &str) -> bool {
    DIRS.iter().any(|d| name.eq_ignore_ascii_case(d))
}

fn is_manifest(name: &str) -> bool {
    MANIFESTS.iter().any(|m| name.eq_ignore_ascii_case(m))
}

fn is_hooks(path: &str) -> bool {
    path.rsplit('/').next().is_some_and(|n| n.eq_ignore_ascii_case(HOOKS_FILE))
}

/// 서버 손이 지은 실패 사유(`<낱말>: …`)의 낱말 — 이 검사의 것이 아니면 `None`.
pub(crate) fn refusal(why: &str) -> Option<&'static str> {
    [REASON, HOOKS_REASON].into_iter().find(|w| why.strip_prefix(w).is_some_and(|r| r.starts_with(':')))
}

/// 사유 글의 경로 칸 — 앞 몇 개와 남은 수.
pub(crate) fn shown(paths: &[String]) -> String {
    let mut s = paths.iter().take(SHOWN_MAX).map(String::as_str).collect::<Vec<_>>().join(", ");
    if paths.len() > SHOWN_MAX {
        s.push_str(&format!(" and {} more", paths.len() - SHOWN_MAX));
    }
    s
}

/// 검사 결과 — 경로는 root 기준 `/` 꼴 · 정렬.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub(crate) struct Findings {
    /// 시작 커밋과 다른 설정 경로.
    pub changed: Vec<String>,
    /// 시작 커밋의 훅 파일.
    pub base_hooks: Vec<String>,
    /// 디스크의 훅 파일(시작 커밋에 없으면 `changed` 에도 든다).
    pub disk_hooks: Vec<String>,
}

impl Findings {
    /// 막는 낱말과 그 경로 — 시작 커밋의 훅(되돌려도 풀리지 않는다) → 다름 → 디스크의 훅. 비면 통과.
    pub(crate) fn refusal(&self) -> Option<(&'static str, &[String])> {
        if !self.base_hooks.is_empty() {
            Some((HOOKS_REASON, &self.base_hooks))
        } else if !self.changed.is_empty() {
            Some((REASON, &self.changed))
        } else if !self.disk_hooks.is_empty() {
            Some((HOOKS_REASON, &self.disk_hooks))
        } else {
            None
        }
    }
}

/// cwd 에서 root 까지(둘 다 포함) 각 단계 — `(실제 경로, root 기준 상대 머리)`. 머리는 `/` 구분이고 root 는 `""`. cwd 가 root 밖이면 `None`.
pub(crate) fn levels(root: &Path, cwd: &Path) -> Option<Vec<(PathBuf, String)>> {
    let root = super::worktree::real_path(root)?;
    let cwd = super::worktree::real_path(cwd)?;
    let rest = cwd.strip_prefix(&root).ok()?;
    let mut out = vec![(root.clone(), String::new())];
    let (mut abs, mut rel) = (root, String::new());
    for c in rest.components() {
        let std::path::Component::Normal(name) = c else { return None };
        let name = name.to_str()?;
        abs.push(name);
        rel = if rel.is_empty() { name.to_string() } else { format!("{rel}/{name}") };
        out.push((abs.clone(), rel.clone()));
    }
    Some(out)
}

fn join(prefix: &str, name: &str) -> String {
    if prefix.is_empty() {
        name.to_string()
    } else {
        format!("{prefix}/{name}")
    }
}

fn parent(rel: &str) -> String {
    rel.rsplit_once('/').map(|(p, _)| p.to_string()).unwrap_or_default()
}

fn walk(abs: &Path, rel: &str, depth: usize, out: &mut Vec<String>) -> Result<(), String> {
    let md = std::fs::symlink_metadata(abs).map_err(|e| format!("could not read {rel}: {e}"))?;
    // 링크 · junction(`is_symlink`) · 파일은 그 자리 하나로 — 따라가지 않는다
    if !md.is_dir() {
        out.push(rel.to_string());
        return if out.len() > ENTRIES_MAX { Err(format!("more than {ENTRIES_MAX} files under the agent config folders")) } else { Ok(()) };
    }
    if depth >= DEPTH_MAX {
        return Err(format!("{rel} is nested deeper than {DEPTH_MAX} folders"));
    }
    for e in std::fs::read_dir(abs).map_err(|e| format!("could not list {rel}: {e}"))? {
        let e = e.map_err(|e| format!("could not list {rel}: {e}"))?;
        let name = e.file_name();
        let name = name.to_str().ok_or_else(|| format!("{rel} has a file with an unreadable name"))?;
        walk(&abs.join(name), &format!("{rel}/{name}"), depth + 1, out)?;
    }
    Ok(())
}

/// 디스크에서 `rel` 까지 — 중간이 링크면 `Link(그 자리)`, 없거나 중간이 파일이면 `Absent`, 있으면 `Here(실제 경로)`.
enum Reach {
    Here(PathBuf),
    Absent,
    Link(String),
}

fn reach(dir: &Path, rel: &str) -> Result<Reach, String> {
    let comps: Vec<&str> = rel.split('/').collect();
    let mut cur = dir.to_path_buf();
    for (i, c) in comps.iter().enumerate() {
        cur.push(c);
        if i + 1 == comps.len() {
            break;
        }
        match std::fs::symlink_metadata(&cur) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Reach::Absent),
            Err(e) => return Err(format!("could not read {}: {e}", comps[..=i].join("/"))),
            Ok(md) if md.file_type().is_symlink() => return Ok(Reach::Link(comps[..=i].join("/"))),
            Ok(md) if !md.is_dir() => return Ok(Reach::Absent),
            Ok(_) => {}
        }
    }
    match std::fs::symlink_metadata(&cur) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Reach::Absent),
        Err(e) => Err(format!("could not read {rel}: {e}")),
        Ok(_) => Ok(Reach::Here(cur)),
    }
}

/// 디스크의 목록 파일 — 없으면 `None`. 링크 · 폴더 · 너무 큼 · UTF-8 아님은 `Err`.
fn read_disk_manifest(dir: &Path, rel: &str) -> Result<Option<String>, String> {
    let abs = match reach(dir, rel)? {
        Reach::Absent => return Ok(None),
        Reach::Link(at) => return Err(format!("{rel} is reached through the link {at}")),
        Reach::Here(p) => p,
    };
    let md = std::fs::symlink_metadata(&abs).map_err(|e| format!("could not read {rel}: {e}"))?;
    if !md.is_file() {
        return Err(format!("{rel} is not a regular file"));
    }
    if md.len() > MANIFEST_BYTES_MAX as u64 {
        return Err(format!("{rel} is larger than {MANIFEST_BYTES_MAX} bytes"));
    }
    let bytes = std::fs::read(&abs).map_err(|e| format!("could not read {rel}: {e}"))?;
    if bytes.len() > MANIFEST_BYTES_MAX {
        return Err(format!("{rel} is larger than {MANIFEST_BYTES_MAX} bytes"));
    }
    String::from_utf8(bytes).map(Some).map_err(|_| format!("{rel} is not UTF-8"))
}

/// 목록 파일 — `(entries 경로, inherits 경로)`. 꼴이 어긋나면 `Err`(fail-closed).
fn parse_manifest(text: &str) -> Result<(Vec<String>, Vec<String>), String> {
    let v: Value = serde_json::from_str(text).map_err(|e| format!("is not valid JSON ({e})"))?;
    let Some(o) = v.as_object() else { return Err("is not a JSON object".into()) };
    if let Some(k) = o.keys().find(|k| !TOP_KEYS.contains(&k.as_str())) {
        return Err(format!("has an unknown field {k:?}"));
    }
    let list = |field: &str| -> Result<Vec<String>, String> {
        let Some(arr) = o.get(field).filter(|x| !x.is_null()) else { return Ok(Vec::new()) };
        let arr = arr.as_array().ok_or_else(|| format!("field {field} is not a list"))?;
        arr.iter()
            .map(|item| {
                let item = item.as_object().ok_or_else(|| format!("an item of {field} is not an object"))?;
                if let Some(k) = item.keys().find(|k| !ITEM_KEYS.contains(&k.as_str())) {
                    return Err(format!("an item of {field} has an unknown field {k:?}"));
                }
                match item.get("path").and_then(Value::as_str) {
                    Some(p) if !p.is_empty() => Ok(p.to_string()),
                    _ => Err(format!("an item of {field} has no path")),
                }
            })
            .collect()
    };
    Ok((list("entries")?, list("inherits")?))
}

/// 목록 파일의 경로 → 저장소 안 후보(선언한 폴더의 부모 기준 · 저장소 루트 기준 — agy 문서가 둘 다 적는다). 밖 · 루트 자체 · 절대 · `~/` 는 `Err`.
fn candidates(anchor: &str, raw: &str) -> Result<Vec<String>, String> {
    let bad = raw.trim() != raw || raw.chars().any(|c| c.is_control() || c == ':') || raw.starts_with(['/', '\\', '~']);
    if bad {
        return Err(format!("points outside the worktree or is not a plain relative path: {raw:?}"));
    }
    let raw = raw.replace('\\', "/");
    let norm = |from: &str| -> Result<String, String> {
        let mut parts: Vec<&str> = from.split('/').filter(|c| !c.is_empty()).collect();
        for c in raw.split('/') {
            match c {
                "" | "." => {}
                ".." => {
                    parts.pop().ok_or_else(|| format!("points outside the worktree: {raw:?}"))?;
                }
                // Windows 는 끝의 점 · 빈칸을 지운다 — git 경로와 맞출 수 없다
                c if c.ends_with(['.', ' ']) => return Err(format!("has a path part ending in a dot or space: {raw:?}")),
                c => parts.push(c),
            }
        }
        if parts.is_empty() {
            return Err(format!("points at the worktree root: {raw:?}"));
        }
        Ok(parts.join("/"))
    };
    let mut out = vec![norm(anchor)?];
    let at_root = norm("")?;
    if key(&at_root) != key(&out[0]) {
        out.push(at_root);
    }
    Ok(out)
}

/// git 경로 비교 열쇠 — Windows 는 대소문자를 가리지 않는 파일 시스템이다.
fn key(p: &str) -> String {
    if cfg!(windows) {
        p.to_lowercase()
    } else {
        p.to_string()
    }
}

fn split0(out: &str) -> impl Iterator<Item = &str> {
    out.split('\0').filter(|p| !p.is_empty())
}

#[derive(Clone)]
struct TreeEntry {
    mode: String,
    kind: String,
    oid: String,
    name: String,
}

/// 시작 커밋의 트리 — 이름은 [`key`] 로 맞춘다(Windows 대소문자). `ls-tree` 는 `:(icase)` 를 받지 않아 단계마다 목록을 읽는다.
struct BaseTree<'g, 'a> {
    g: &'g Git<'a>,
    base: String,
    root: String,
    cache: HashMap<String, Vec<TreeEntry>>,
}

impl<'g, 'a> BaseTree<'g, 'a> {
    fn new(g: &'g Git<'a>, base: &str) -> Result<Self, String> {
        let git = |args: &[&str]| g.ok(args, &[], None).map_err(|e| e.message);
        git(&["cat-file", "-e", &format!("{base}^{{commit}}")])?;
        let root = git(&["rev-parse", "--verify", "-q", &format!("{base}^{{tree}}")])?.trim().to_string();
        Ok(BaseTree { g, base: base.to_string(), root, cache: HashMap::new() })
    }

    fn git(&self, args: &[&str]) -> Result<String, String> {
        self.g.ok(args, &[], None).map_err(|e| e.message)
    }

    fn ls(&mut self, oid: &str) -> Result<Vec<TreeEntry>, String> {
        if let Some(v) = self.cache.get(oid) {
            return Ok(v.clone());
        }
        let out = self.git(&["ls-tree", "-z", oid])?;
        let mut v = Vec::new();
        for line in split0(&out) {
            let (head, name) = line.split_once('\t').ok_or("git ls-tree printed an unexpected line")?;
            let mut it = head.split(' ');
            let (Some(mode), Some(kind), Some(oid)) = (it.next(), it.next(), it.next()) else {
                return Err("git ls-tree printed an unexpected line".into());
            };
            v.push(TreeEntry { mode: mode.into(), kind: kind.into(), oid: oid.into(), name: name.into() });
        }
        self.cache.insert(oid.to_string(), v.clone());
        Ok(v)
    }

    /// `rel` 의 항목 — `(시작 커밋 속 정확한 경로, 항목)`. 없으면 `None`. 중간이 링크 · 서브모듈이거나 이름이 둘로 맞으면 `Err`.
    fn resolve(&mut self, rel: &str) -> Result<Option<(String, TreeEntry)>, String> {
        let root = TreeEntry { mode: "040000".into(), kind: "tree".into(), oid: self.root.clone(), name: String::new() };
        if rel.is_empty() {
            return Ok(Some((String::new(), root)));
        }
        let comps: Vec<&str> = rel.split('/').collect();
        let (mut oid, mut exact) = (self.root.clone(), String::new());
        for (i, c) in comps.iter().enumerate() {
            let entries = self.ls(&oid)?;
            let hits: Vec<&TreeEntry> = entries.iter().filter(|e| key(&e.name) == key(c)).collect();
            let e = match hits.as_slice() {
                [] => return Ok(None),
                [one] => (*one).clone(),
                _ => return Err(format!("{} names more than one entry in the album start commit", join(&exact, c))),
            };
            exact = join(&exact, &e.name);
            if i + 1 == comps.len() {
                return Ok(Some((exact, e)));
            }
            if e.kind == "tree" {
                oid = e.oid;
            } else if e.mode == "120000" || e.kind == "commit" {
                return Err(format!("{exact} is a link or submodule in the album start commit"));
            } else {
                return Ok(None);
            }
        }
        Ok(None)
    }

    /// 정확한 경로 아래 파일 전부(그 자리가 파일이면 그것 하나).
    fn files_under(&self, exact: &str) -> Result<Vec<String>, String> {
        let spec = format!(":(literal){exact}");
        Ok(split0(&self.git(&["ls-tree", "-r", "-z", "--name-only", "--full-tree", &self.base, "--", &spec])?).map(str::to_string).collect())
    }

    /// 목록 파일 — 없으면 `None`. 일반 파일이 아니거나 너무 크거나 UTF-8 아니면 `Err`.
    fn read_manifest(&mut self, rel: &str) -> Result<Option<String>, String> {
        let Some((exact, e)) = self.resolve(rel)? else { return Ok(None) };
        if e.kind != "blob" || !matches!(e.mode.as_str(), "100644" | "100755") {
            return Err(format!("{exact} is not a regular file in the album start commit"));
        }
        let size: u64 = self.git(&["cat-file", "-s", &e.oid])?.trim().parse().map_err(|_| "git cat-file printed an unexpected size")?;
        if size > MANIFEST_BYTES_MAX as u64 {
            return Err(format!("{exact} is larger than {MANIFEST_BYTES_MAX} bytes"));
        }
        let text = self.git(&["cat-file", "blob", &e.oid])?;
        // 출력은 UTF-8 로 못 읽는 바이트를 바꿔 넣는다 — 그 표지가 있으면 읽지 않는다
        if text.contains('\u{fffd}') {
            return Err(format!("{exact} is not UTF-8"));
        }
        Ok(Some(text))
    }
}

/// 읽을 목록 파일 하나.
struct Pending {
    disk: bool,
    rel: String,
    /// 상대 경로의 첫째 기준(선언한 폴더의 부모 · 물려받은 파일의 폴더).
    anchor: String,
    depth: usize,
}

/// 기준(Run 시작 커밋)과 다른 설정 경로 · 훅. `Err` = 검사 실패 — 부르는 쪽은 그 턴을 띄우지 않는다. **블로킹**(git).
pub(crate) fn check_blocking(root: &Path, cwd: &Path, base: &str) -> Result<Findings, String> {
    if !hex40(base) {
        return Err("the album start commit is not a full object id".into());
    }
    let levels = levels(root, cwd).ok_or("the turn's folder is not inside its worktree")?;
    let env = child_env(std::env::vars_os());
    let hooks = super::worktree::empty_hooks_dir();
    let dir = levels[0].0.clone();
    let g = Git::new(&dir, &hooks, &env, reason::GIT_FAILED).map_err(|e| e.message)?;
    let mut t = BaseTree::new(&g, base)?;

    // 검사할 자리(root 기준) · 디스크 파일 · 읽을 목록 파일
    let mut guarded: Vec<String> = Vec::new();
    let mut files: Vec<String> = Vec::new();
    let mut links: Vec<String> = Vec::new();
    let mut queue: VecDeque<Pending> = VecDeque::new();
    for (abs, rel) in &levels {
        // 디스크 — 이름이 맞는 항목은 걷고, 진짜 폴더면 바로 아래 목록 파일을 줄 세운다
        for e in std::fs::read_dir(abs).map_err(|e| format!("could not list a folder of the turn: {e}"))? {
            let e = e.map_err(|e| format!("could not list a folder of the turn: {e}"))?;
            let name = e.file_name();
            // 글자로 못 읽는 이름(짝 없는 UTF-16)은 ASCII 이름 넷과 같을 수 없다
            let Some(name) = name.to_str() else { continue };
            if !is_config_dir(name) {
                continue;
            }
            let top = join(rel, name);
            walk(&abs.join(name), &top, 0, &mut files)?;
            guarded.push(top.clone());
            let md = std::fs::symlink_metadata(abs.join(name)).map_err(|e| format!("could not read {top}: {e}"))?;
            if md.is_dir() {
                for c in std::fs::read_dir(abs.join(name)).map_err(|e| format!("could not list {top}: {e}"))? {
                    let c = c.map_err(|e| format!("could not list {top}: {e}"))?;
                    let cname = c.file_name();
                    let Some(cname) = cname.to_str() else { continue };
                    if is_manifest(cname) {
                        queue.push_back(Pending { disk: true, rel: join(&top, cname), anchor: rel.clone(), depth: 0 });
                    }
                }
            }
        }
        // 시작 커밋 — 같은 단계의 폴더 넷과 그 바로 아래 목록 파일
        let Some((_, lv)) = t.resolve(rel)? else { continue };
        if lv.kind != "tree" {
            continue;
        }
        for e in t.ls(&lv.oid)? {
            if !is_config_dir(&e.name) {
                continue;
            }
            let top = join(rel, &e.name);
            if e.mode == "120000" || e.kind == "commit" {
                return Err(format!("{top} is a link or submodule in the album start commit"));
            }
            guarded.push(top.clone());
            if e.kind != "tree" {
                continue;
            }
            for c in t.ls(&e.oid)? {
                if is_manifest(&c.name) {
                    queue.push_back(Pending { disk: false, rel: join(&top, &c.name), anchor: rel.clone(), depth: 0 });
                }
            }
        }
    }

    // 목록 파일이 가리키는 자리 — 시작 커밋 것과 디스크 것 둘 다 · inherits 는 따라 읽는다
    let mut targets: Vec<String> = Vec::new();
    let mut target_keys: HashSet<String> = HashSet::new();
    let mut seen: HashSet<(bool, String)> = HashSet::new();
    let mut read = [0usize; 2];
    while let Some(p) = queue.pop_front() {
        if !seen.insert((p.disk, key(&p.rel))) {
            continue;
        }
        let n = &mut read[usize::from(p.disk)];
        *n += 1;
        if *n > MANIFESTS_MAX {
            return Err(format!("more than {MANIFESTS_MAX} plugins.json or skills.json files to read"));
        }
        let text = if p.disk { read_disk_manifest(&dir, &p.rel)? } else { t.read_manifest(&p.rel)? };
        let Some(text) = text else { continue };
        let side = if p.disk { "" } else { " in the album start commit" };
        let (entries, inherits) = parse_manifest(&text).map_err(|e| format!("{}{side} {e}", p.rel))?;
        let mut add = |c: String| -> Result<(), String> {
            if target_keys.insert(key(&c)) {
                targets.push(c);
            }
            if targets.len() > TARGETS_MAX {
                return Err(format!("plugins.json and skills.json point at more than {TARGETS_MAX} paths"));
            }
            Ok(())
        };
        for raw in &entries {
            for c in candidates(&p.anchor, raw).map_err(|e| format!("{}{side} {e}", p.rel))? {
                add(c)?;
            }
        }
        for raw in &inherits {
            if p.depth + 1 > INHERIT_DEPTH_MAX {
                return Err(format!("{}{side} inherits more than {INHERIT_DEPTH_MAX} levels deep", p.rel));
            }
            for c in candidates(&p.anchor, raw).map_err(|e| format!("{}{side} {e}", p.rel))? {
                add(c.clone())?;
                let anchor = parent(&c);
                queue.push_back(Pending { disk: true, rel: c.clone(), anchor: anchor.clone(), depth: p.depth + 1 });
                queue.push_back(Pending { disk: false, rel: c, anchor, depth: p.depth + 1 });
            }
        }
    }
    // 폴더 넷 아래면 이미 걸었다 — 겹쳐 걷지 않는다(정렬하면 부모가 먼저다)
    targets.sort_by_key(|a| key(a));
    for target in targets {
        let tk = key(&target);
        if guarded.iter().any(|g| {
            let gk = key(g);
            tk == gk || tk.starts_with(&format!("{gk}/"))
        }) {
            continue;
        }
        match reach(&dir, &target)? {
            Reach::Here(abs) => walk(&abs, &target, 0, &mut files)?,
            Reach::Link(at) => links.push(at),
            Reach::Absent => {}
        }
        guarded.push(target);
    }

    // 1) 디스크에 있는데 기준 커밋에 없는 것 — 추적 안 됨 · ignore 됨 · 새로 커밋함 모두. 기준 커밋 쪽 파일 목록은 훅 판정에도 쓴다
    let mut in_base: HashSet<String> = HashSet::new();
    let mut base_files: BTreeSet<String> = BTreeSet::new();
    let mut listed: HashSet<String> = HashSet::new();
    for g in &guarded {
        let Some((exact, _)) = t.resolve(g)? else { continue };
        if !listed.insert(key(&exact)) {
            continue;
        }
        for p in t.files_under(&exact)? {
            in_base.insert(key(&p));
            base_files.insert(p);
        }
    }
    let mut changed: BTreeSet<String> = files.iter().filter(|f| !in_base.contains(&key(f))).cloned().collect();
    changed.extend(links);
    // 2) 기준 커밋 ↔ 작업 트리(추적 파일의 내용 · 지움 · 커밋된 변경)
    let mut specs: Vec<String> = levels
        .iter()
        .flat_map(|(_, rel)| DIRS.iter().map(move |d| format!(":(icase,literal){}", join(rel, d))))
        .collect();
    specs.extend(guarded.iter().map(|g| format!(":(icase,literal){g}")));
    specs.sort();
    specs.dedup();
    let git = |args: &[&str]| g.ok(args, &[], None).map_err(|e| e.message);
    let mut diff: Vec<&str> = vec!["diff", "--name-only", "-z", "--no-renames", "--no-ext-diff", "--no-textconv", base, "--"];
    diff.extend(specs.iter().map(String::as_str));
    changed.extend(split0(&git(&diff)?).map(str::to_string));
    // 3) diff 가 건너뛰는 표지 — assume-unchanged(소문자 꼬리표) · skip-worktree(`S`)
    let mut flags: Vec<&str> = vec!["ls-files", "-v", "-z", "--"];
    flags.extend(specs.iter().map(String::as_str));
    for entry in split0(&git(&flags)?) {
        let Some((tag, path)) = entry.split_once(' ') else { continue };
        if tag.chars().any(|c| c.is_ascii_lowercase() || c == 'S') {
            changed.insert(path.to_string());
        }
    }
    let disk_hooks: BTreeSet<String> = files.into_iter().filter(|f| is_hooks(f)).collect();
    Ok(Findings {
        changed: changed.into_iter().collect(),
        base_hooks: base_files.into_iter().filter(|f| is_hooks(f)).collect(),
        disk_hooks: disk_hooks.into_iter().collect(),
    })
}

/// 저장소가 아닌 자리(검토자의 빈 cwd 와 그 부모)에 설정 폴더가 있는가 — 있으면 그 이름들. 못 읽으면 `Err`.
pub(crate) fn present_in(dirs: &[&Path]) -> Result<Vec<String>, String> {
    let mut found = Vec::new();
    for d in dirs {
        for e in std::fs::read_dir(d).map_err(|e| format!("could not list the reviewer's folder: {e}"))? {
            let e = e.map_err(|e| format!("could not list the reviewer's folder: {e}"))?;
            let name = e.file_name().to_string_lossy().into_owned();
            if is_config_dir(&name) {
                found.push(d.join(&name).to_string_lossy().replace('\\', "/"));
            }
        }
    }
    Ok(found)
}
