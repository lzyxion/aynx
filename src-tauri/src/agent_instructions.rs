//! 에이전트 지침 — 실제 지침 파일을 직접 고치는 문과 다시 쓰는 템플릿 라이브러리.
//!
//! 지침 파일(전역 `~/.claude/CLAUDE.md` · `~/.codex/AGENTS.md`, 등록한 프로젝트의 허용 목록 파일)이 유일한 원본이다.
//! 관리 블록 · 표식 주석 · 반영 기록은 없고, 템플릿은 사람이 고른 파일에 한 번 넣을 뿐(교체/덧붙이기) 계속 맞추지 않는다.
//! 템플릿은 instance::config_root()/instructions/<이름>.md 에만 산다. 옛 머리말(targets · aynx · agentsmd …)은 읽되 무시한다.
//! 본문은 사람이 쓴 글이며 Debug·오류에는 싣지 않는다.
//! MCP 도구는 없다 — 지침을 바꾸는 문은 사람의 Tauri 명령뿐이다. SSH 는 이미 열린 대화형 타일 연결만 빌린다.
//! 프로젝트 폴더 · 하위 폴더는 만들지 않는다(`.claude/` 하나만 예외). git 은 모른다.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::i18n::tr;
use crate::projects::Project;

// ── 템플릿 ──

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstructionTemplate {
    pub name: String,
    pub description: Option<String>,
    pub body: String,
}

impl std::fmt::Debug for InstructionTemplate {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("InstructionTemplate")
            .field("name", &self.name)
            .field("description", &self.description)
            .field("body_lines", &self.body.lines().count())
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrokenInstruction {
    pub name: String,
    pub reason: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstructionTemplateList {
    pub items: Vec<InstructionTemplate>,
    pub broken: Vec<BrokenInstruction>,
}

fn name_ok(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 48
        && name.bytes().all(|c| {
            c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_' || c == b'-'
        })
}

fn validate_name(name: &str) -> Result<(), String> {
    if name_ok(name) {
        Ok(())
    } else {
        Err(tr!(ko: "이름은 영문 소문자·숫자·_·- 1~48자로 적으세요", en: "Use 1–48 lowercase letters, digits, _ or - for the name"))
    }
}

fn header_error() -> String {
    tr!(ko: "지침 머리말의 형식이 올바르지 않습니다", en: "The instruction front matter has an invalid format")
}

/// 따옴표 값이면 닫는 따옴표 바로 뒤의 바이트 위치.
fn closing_quote(value: &str, quote: char) -> Option<usize> {
    let mut escaped = false;
    let mut chars = value.char_indices().skip(1).peekable();
    while let Some((i, c)) = chars.next() {
        if quote == '"' {
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                return Some(i + 1);
            }
        } else if c == '\'' {
            if chars.peek().is_some_and(|(_, c)| *c == '\'') {
                chars.next();
            } else {
                return Some(i + 1);
            }
        }
    }
    None
}

/// 따옴표 밖의 YAML 주석만 걷는다. # 이 맨 글자 가운데 붙어 있으면 값의 일부다.
fn uncomment(value: &str) -> Result<&str, String> {
    let value = value.trim();
    if let Some(quote @ ('"' | '\'')) = value.chars().next() {
        let end = closing_quote(value, quote).ok_or_else(header_error)?;
        let rest = value[end..].trim_start();
        return if rest.is_empty() || rest.starts_with('#') { Ok(&value[..end]) } else { Err(header_error()) };
    }
    let mut previous_space = true;
    for (i, c) in value.char_indices() {
        if c == '#' && previous_space {
            return Ok(value[..i].trim_end());
        }
        previous_space = c.is_whitespace();
    }
    Ok(value)
}

fn scalar(value: &str) -> Result<String, String> {
    let value = value.trim();
    if value.starts_with('"') {
        // 쓰기도 JSON 인용을 쓴다 — YAML 과 겹치는 문자열 부분 집합이다.
        serde_json::from_str::<String>(value).map_err(|_| header_error())
    } else if value.starts_with('\'') {
        let inner = value.strip_prefix('\'').and_then(|s| s.strip_suffix('\''))
            .ok_or_else(header_error)?;
        let mut chars = inner.chars().peekable();
        let mut out = String::new();
        while let Some(c) = chars.next() {
            if c == '\'' && chars.next() != Some('\'') {
                return Err(header_error());
            }
            out.push(c);
        }
        Ok(out)
    } else if value.chars().any(char::is_control)
        || value.starts_with(['[', '{', '&', '*', '!', '|', '>'])
    {
        Err(header_error())
    } else {
        Ok(value.to_owned())
    }
}

fn first_line_is_fence(text: &str) -> bool {
    text.split_inclusive('\n').next().map(str::trim) == Some("---")
}

/// 머리말에서 읽는 것은 최상위 `description:` 하나다 — 옛 칸 · 들여쓴 줄 · 주석 · 모르는 키는 건너뛴다.
fn parse(name: &str, text: &str) -> Result<InstructionTemplate, String> {
    validate_name(name)?;
    let mut item = InstructionTemplate { name: name.to_owned(), description: None, body: String::new() };
    if !first_line_is_fence(text) {
        item.body = text.to_owned();
        return Ok(item);
    }
    let mut lines = text.split_inclusive('\n');
    let mut offset = lines.next().map_or(0, str::len);
    let mut seen = false;
    for raw in lines {
        offset += raw.len();
        let line = raw.trim_end_matches(['\r', '\n']);
        if line.trim() == "---" {
            item.body = text[offset..].to_owned();
            return Ok(item);
        }
        if line.starts_with(char::is_whitespace) || line.trim_start().starts_with('#') {
            continue;
        }
        let Some(value) = line.strip_prefix("description:") else { continue; };
        if seen {
            return Err(header_error());
        }
        seen = true;
        let value = uncomment(value)?;
        item.description = if value.is_empty() { None } else { Some(scalar(value)?) };
    }
    Err(tr!(ko: "지침 머리말의 닫는 --- 줄이 없습니다", en: "The instruction front matter is missing its closing --- line"))
}

fn quoted(value: &str) -> String {
    serde_json::to_string(value).expect("문자열 직렬화")
}

/// 설명이 없으면 머리말 없이 본문만 쓴다. 본문이 --- 로 시작하면 빈 머리말을 앞에 둬 다시 읽어도 본문이 그대로다.
fn serialize(item: &InstructionTemplate, newline: &str) -> String {
    match item.description.as_deref().map(str::trim).filter(|d| !d.is_empty()) {
        Some(description) => format!("---{newline}description: {}{newline}---{newline}{}", quoted(description), item.body),
        None if first_line_is_fence(&item.body) => format!("---{newline}---{newline}{}", item.body),
        None => item.body.clone(),
    }
}

fn line_ending_bytes(bytes: &[u8]) -> &'static str {
    if bytes.windows(2).any(|pair| pair == b"\r\n") { "\r\n" } else { "\n" }
}

fn line_ending(text: &str) -> &'static str {
    line_ending_bytes(text.as_bytes())
}

fn normalize_newlines(text: &str, newline: &str) -> String {
    text.replace("\r\n", "\n").replace('\n', newline)
}

fn io_error(e: std::io::Error) -> String {
    tr!(ko: "지침 파일을 다루지 못했습니다: {e}", en: "Could not access the instruction file: {e}")
}

fn not_utf8() -> String {
    tr!(ko: "지침 파일이 UTF-8 이 아닙니다", en: "The instruction file is not UTF-8")
}

fn read_bytes(path: &Path) -> Result<Option<Vec<u8>>, String> {
    match std::fs::read(path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(io_error(e)),
    }
}

fn read_text(path: &Path) -> Result<Option<String>, String> {
    read_bytes(path)?.map(|bytes| String::from_utf8(bytes).map_err(|_| not_utf8())).transpose()
}

fn list_at(root: &Path) -> Result<InstructionTemplateList, String> {
    let files = match std::fs::read_dir(root) {
        Ok(files) => files,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(InstructionTemplateList::default()),
        Err(e) => return Err(io_error(e)),
    };
    let mut out = InstructionTemplateList::default();
    for file in files {
        let file = file.map_err(io_error)?;
        if !file.file_type().map_err(io_error)?.is_file() {
            continue;
        }
        let name = file.file_name();
        let Some(name) = name.to_str().and_then(|s| s.strip_suffix(".md")).filter(|s| name_ok(s)) else {
            continue;
        };
        match read_text(&file.path()).and_then(|text| parse(name, &text.unwrap_or_default())) {
            Ok(item) => out.items.push(item),
            Err(reason) => out.broken.push(BrokenInstruction { name: name.to_owned(), reason }),
        }
    }
    out.items.sort_by(|a, b| a.name.cmp(&b.name));
    out.broken.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

fn read_template_at(root: &Path, name: &str) -> Result<InstructionTemplate, String> {
    validate_name(name)?;
    let text = read_text(&root.join(format!("{name}.md")))?
        .ok_or_else(|| tr!(ko: "템플릿을 찾을 수 없습니다", en: "Could not find the template"))?;
    parse(name, &text)
}

fn save_at(root: &Path, mut item: InstructionTemplate, previous_name: Option<&str>) -> Result<InstructionTemplate, String> {
    validate_name(&item.name)?;
    if let Some(name) = previous_name {
        validate_name(name)?;
    }
    let path = root.join(format!("{}.md", item.name));
    if previous_name != Some(item.name.as_str()) && path.try_exists().map_err(io_error)? {
        return Err(tr!(ko: "이미 있는 템플릿 이름입니다", en: "This template name already exists"));
    }
    let previous_path = previous_name.map(|name| root.join(format!("{name}.md")));
    let previous = match &previous_path {
        Some(path) => read_bytes(path)?,
        None => None,
    };
    let newline = previous.as_deref().map_or("\n", line_ending_bytes);
    item.description = item.description.map(|d| d.trim().to_owned()).filter(|d| !d.is_empty());
    item.body = normalize_newlines(&item.body, newline);
    let text = serialize(&item, newline);
    // IPC 로 온 글자도 파일과 같은 파서를 거친다 — 쓰고 난 뒤 다르게 읽히는 항목은 만들지 않는다.
    let saved = parse(&item.name, &text)?;
    if saved != item {
        return Err(header_error());
    }
    std::fs::create_dir_all(root).map_err(io_error)?;
    write_file(&path, &text)?;
    if let Some(previous) = previous_path.filter(|previous| *previous != path) {
        remove_file(&previous)?;
    }
    Ok(saved)
}

fn delete_at(root: &Path, name: &str) -> Result<(), String> {
    validate_name(name)?;
    remove_file(&root.join(format!("{name}.md")))
}

// ── 지침 파일 자리 ──

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum InstructionTarget {
    Global {
        agent: String,
    },
    Project {
        #[serde(rename = "projectId")]
        project_id: String,
        file: String,
        #[serde(default)]
        subpath: Option<String>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FileStatus {
    Ready,
    Missing,
    Unavailable,
    Error,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstructionFileEntry {
    pub target: InstructionTarget,
    pub path: String,
    pub label: String,
    pub host: Option<String>,
    pub exists: bool,
    pub status: FileStatus,
    pub reason: Option<String>,
    pub bytes: Option<u64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstructionFileContent {
    pub target: InstructionTarget,
    pub path: String,
    pub exists: bool,
    pub body: String,
}

impl std::fmt::Debug for InstructionFileContent {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("InstructionFileContent")
            .field("target", &self.target)
            .field("path", &self.path)
            .field("exists", &self.exists)
            .field("body_lines", &self.body.lines().count())
            .finish()
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ApplyMode {
    Replace,
    Append,
}

/// 프로젝트에서 고칠 수 있는 파일의 전부 — 이 밖의 이름은 받지 않는다. 첫 줄은 목록에 늘 보인다.
const PROJECT_FILES: [&str; 4] = ["AGENTS.md", "CLAUDE.md", ".claude/CLAUDE.md", "CLAUDE.local.md"];
const CLAUDE_DIR_FILE: &str = ".claude/CLAUDE.md";

fn project_file(file: &str) -> Result<&'static str, String> {
    PROJECT_FILES.iter().copied().find(|name| *name == file)
        .ok_or_else(|| tr!(ko: "고칠 수 없는 지침 파일 이름입니다", en: "This instruction file name is not allowed"))
}

/// 정규화한 경로가 비면 프로젝트 루트를 뜻한다.
fn normalize_subpath(value: Option<&str>) -> Result<Option<String>, String> {
    let Some(value) = value.filter(|value| !value.is_empty()) else { return Ok(None); };
    let path = value.replace('\\', "/");
    let path = path.trim_matches('/');
    // 끝 구분자는 걷되 내부의 빈 조각은 고치지 않는다. 프로젝트 루트에 붙이는 값은 항상 상대 경로다.
    if path.contains(':') || path.chars().any(char::is_control)
        || path.chars().count() > 200
    {
        return Err(subpath_error());
    }
    if path.is_empty() { return Ok(None); }
    if path.split('/').any(|part| part.is_empty() || part == "." || part == "..") {
        return Err(subpath_error());
    }
    Ok(Some(path.to_owned()))
}

fn subpath_error() -> String {
    tr!(ko: "하위 폴더는 200자 이하의 상대 경로로 적으세요. 빈 조각·.·..·:·제어 문자는 쓸 수 없습니다", en: "Use a relative subfolder path of at most 200 characters without empty segments, ., .., : or control characters")
}

fn subfolder_missing() -> String {
    tr!(ko: "하위 폴더가 없습니다", en: "The subfolder does not exist")
}

fn folder_missing() -> String {
    tr!(ko: "프로젝트 폴더가 디렉터리로 존재하지 않습니다", en: "The project folder is not an existing directory")
}

fn not_a_file() -> String {
    tr!(ko: "지침 파일 자리에 파일이 아닌 것이 있습니다", en: "Something other than a file is at the instruction file path")
}

fn wsl_path(path: &Path) -> bool {
    let path = crate::worktree::strip_verbatim(&path.to_string_lossy()).replace('\\', "/").to_ascii_lowercase();
    ["//wsl$", "//wsl.localhost"].iter().any(|prefix| {
        path == *prefix || path.strip_prefix(*prefix).is_some_and(|tail| tail.starts_with('/'))
    })
}

fn wsl_unsupported() -> String {
    tr!(ko: "WSL 경로의 지침 파일은 지원하지 않습니다", en: "Instruction files on WSL paths are not supported")
}

fn project_path_reason(path: &Path) -> Option<String> {
    if wsl_path(path) {
        Some(wsl_unsupported())
    } else if path.as_os_str().is_empty() || !path.is_absolute() {
        Some(tr!(ko: "로컬 프로젝트 경로는 비어 있지 않은 절대 경로여야 합니다", en: "Local project paths must be nonempty absolute paths"))
    } else if !path.is_dir() {
        Some(folder_missing())
    } else {
        None
    }
}

/// `.claude/CLAUDE.md` 같은 허용 목록 상대 경로를 조각별로 붙인다.
fn join_relative(base: &Path, relative: &str) -> PathBuf {
    relative.split('/').fold(base.to_owned(), |path, part| path.join(part))
}

fn root_target(project_id: &str) -> InstructionTarget {
    InstructionTarget::Project { project_id: project_id.to_owned(), file: PROJECT_FILES[0].into(), subpath: None }
}

fn file_target(project_id: &str, file: &str) -> InstructionTarget {
    InstructionTarget::Project { project_id: project_id.to_owned(), file: file.into(), subpath: None }
}

fn target_label(target: &InstructionTarget) -> String {
    match target {
        InstructionTarget::Global { agent } if agent == "claude" => "CLAUDE.md".into(),
        InstructionTarget::Global { .. } => "AGENTS.md".into(),
        InstructionTarget::Project { file, .. } => file.clone(),
    }
}

/// 목록 한 줄의 상태 — `Ready` 의 크기는 원격에서 모를 수 있다.
enum Probe {
    Ready(Option<u64>),
    Missing,
    Unavailable(String),
    Error(String),
}

fn entry(target: InstructionTarget, path: String, host: Option<String>, probe: Probe) -> InstructionFileEntry {
    let (exists, status, reason, bytes) = match probe {
        Probe::Ready(bytes) => (true, FileStatus::Ready, None, bytes),
        Probe::Missing => (false, FileStatus::Missing, None, None),
        Probe::Unavailable(reason) => (false, FileStatus::Unavailable, Some(reason), None),
        Probe::Error(reason) => (false, FileStatus::Error, Some(reason), None),
    };
    InstructionFileEntry { label: target_label(&target), target, path, host, exists, status, reason, bytes }
}

fn probe_local(path: &Path) -> Probe {
    match std::fs::metadata(path) {
        Ok(meta) if meta.is_file() => Probe::Ready(Some(meta.len())),
        Ok(_) => Probe::Error(not_a_file()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Probe::Missing,
        Err(e) => Probe::Error(io_error(e)),
    }
}

fn shown(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// 디스크 · 설정에서 읽어 온 자리들 — 테스트는 임시 폴더로 채운다.
struct Env {
    claude_home: Option<PathBuf>,
    codex_home: Option<PathBuf>,
    projects: Vec<Project>,
}

fn global_file(env: &Env, agent: &str) -> Option<Option<PathBuf>> {
    match agent {
        "claude" => Some(env.claude_home.as_ref().map(|home| home.join("CLAUDE.md"))),
        "codex" => Some(env.codex_home.as_ref().map(|home| home.join("AGENTS.md"))),
        _ => None,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MakeParent {
    /// 프로젝트 폴더 · 하위 폴더는 되살리지 않는다.
    No,
    /// 전역 파일의 `~/.claude` · `~/.codex`.
    All,
    /// 있는 폴더 안의 `.claude` 한 단계.
    One,
}

#[derive(Debug)]
enum Place {
    Local { path: PathBuf, parent: MakeParent },
    Remote { project: Box<Project>, file: &'static str, subpath: Option<String> },
}

/// 검증 · 정규화를 마친 대상과 그 실제 자리.
#[derive(Debug)]
struct Located {
    target: InstructionTarget,
    place: Place,
}

fn locate(env: &Env, target: &InstructionTarget) -> Result<Located, String> {
    match target {
        InstructionTarget::Global { agent } => {
            let path = global_file(env, agent)
                .ok_or_else(|| tr!(ko: "전역 지침은 claude 또는 codex 만 고칠 수 있습니다", en: "Only claude or codex global instructions can be edited"))?
                .ok_or_else(|| tr!(ko: "전역 지침 폴더를 찾을 수 없습니다", en: "Could not locate the global instruction folder"))?;
            if wsl_path(&path) {
                return Err(wsl_unsupported());
            }
            Ok(Located { target: target.clone(), place: Place::Local { path, parent: MakeParent::All } })
        }
        InstructionTarget::Project { project_id, file, subpath } => {
            let file = project_file(file)?;
            let subpath = normalize_subpath(subpath.as_deref())?;
            let project = env.projects.iter().find(|project| project.id == *project_id)
                .ok_or_else(|| tr!(ko: "프로젝트를 찾을 수 없습니다", en: "Could not find the project"))?;
            let target = InstructionTarget::Project { project_id: project_id.clone(), file: file.into(), subpath: subpath.clone() };
            if project.host.is_some() {
                return Ok(Located { target, place: Place::Remote { project: Box::new(project.clone()), file, subpath } });
            }
            let root = Path::new(&project.path);
            if let Some(reason) = project_path_reason(root) {
                return Err(reason);
            }
            let base = match &subpath {
                Some(subpath) => {
                    let base = join_relative(root, subpath);
                    if !base.is_dir() {
                        return Err(subfolder_missing());
                    }
                    base
                }
                None => root.to_owned(),
            };
            let parent = if file == CLAUDE_DIR_FILE { MakeParent::One } else { MakeParent::No };
            Ok(Located { target, place: Place::Local { path: join_relative(&base, file), parent } })
        }
    }
}

/// 전역 둘 → 로컬 프로젝트(등록 순서). 원격 프로젝트는 `remote::list_host_files` 가 잇는다.
fn list_local(env: &Env) -> Vec<InstructionFileEntry> {
    let mut out = Vec::new();
    for agent in ["claude", "codex"] {
        let Some(Some(path)) = global_file(env, agent) else { continue; };
        let target = InstructionTarget::Global { agent: agent.into() };
        let probe = if wsl_path(&path) { Probe::Unavailable(wsl_unsupported()) } else { probe_local(&path) };
        out.push(entry(target, shown(&path), None, probe));
    }
    for project in env.projects.iter().filter(|project| project.host.is_none()) {
        let root = Path::new(&project.path);
        if let Some(reason) = project_path_reason(root) {
            out.push(entry(root_target(&project.id), project.path.clone(), None, Probe::Unavailable(reason)));
            continue;
        }
        for file in PROJECT_FILES {
            let path = join_relative(root, file);
            match probe_local(&path) {
                Probe::Missing if file != PROJECT_FILES[0] => {}
                probe => out.push(entry(file_target(&project.id, file), shown(&path), None, probe)),
            }
        }
    }
    out
}

fn read_local(target: InstructionTarget, path: &Path) -> Result<InstructionFileContent, String> {
    let text = read_text(path)?;
    Ok(InstructionFileContent { target, path: shown(path), exists: text.is_some(), body: text.unwrap_or_default() })
}

/// 사람이 고친 본문 — 기존 파일의 줄 끝을 따른다(새 파일은 LF).
fn saved_body(existing: Option<&[u8]>, body: &str) -> String {
    normalize_newlines(body, existing.map_or("\n", line_ending_bytes))
}

/// 덧붙이기 사이에 끼우는 개행 — prefix 의 공백·개행은 지우지 않는다.
fn append_separator(text: &str, newline: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    let mut separator = String::new();
    if !text.ends_with('\n') {
        separator.push_str(newline);
    }
    let last = text.trim_end_matches(['\r', '\n']).rsplit('\n').next().unwrap_or("");
    if !text.ends_with(&format!("{newline}{newline}")) && !last.trim().is_empty() {
        separator.push_str(newline);
    }
    separator
}

/// 템플릿을 한 번 넣은 결과 — 표식 없이 순수 Markdown 이다.
fn compose_applied(existing: Option<&str>, template_body: &str, mode: ApplyMode) -> String {
    let newline = existing.map_or("\n", line_ending);
    let text = match existing {
        Some(text) if !text.is_empty() && mode == ApplyMode::Append => text,
        _ => return normalize_newlines(template_body, newline),
    };
    let tail = template_body.trim_start_matches(['\r', '\n']);
    if tail.is_empty() {
        return text.to_owned();
    }
    format!("{text}{}{}", append_separator(text, newline), normalize_newlines(tail, newline))
}

fn applied_body(existing: Option<&[u8]>, template_body: &str, mode: ApplyMode) -> Result<String, String> {
    let existing = existing.map(|bytes| std::str::from_utf8(bytes).map_err(|_| not_utf8())).transpose()?;
    Ok(compose_applied(existing, template_body, mode))
}

fn write_file(path: &Path, contents: &str) -> Result<(), String> {
    // 같은 바이트면 생략 — 글자로 읽지 않는다(깨진 UTF-8 파일도 덮어써 고칠 수 있게).
    if std::fs::read(path).ok().as_deref() == Some(contents.as_bytes()) {
        return Ok(());
    }
    // 링크 자리에 새 파일이 선다 — 링크를 따라가지 않는다.
    crate::fs_atomic::write_atomic(path, contents.as_bytes()).map_err(io_error)
}

fn make_parent(path: &Path, rule: MakeParent) -> Result<(), String> {
    let Some(parent) = path.parent() else { return Ok(()); };
    match rule {
        MakeParent::No => Ok(()),
        MakeParent::All => std::fs::create_dir_all(parent).map_err(io_error),
        MakeParent::One => match std::fs::create_dir(parent) {
            Err(e) if e.kind() != std::io::ErrorKind::AlreadyExists => Err(io_error(e)),
            _ => Ok(()),
        },
    }
}

fn edit_local(target: InstructionTarget, path: &Path, parent: MakeParent,
    compose: impl FnOnce(Option<&[u8]>) -> Result<String, String>) -> Result<InstructionFileContent, String> {
    let existing = read_bytes(path)?;
    let body = compose(existing.as_deref())?;
    make_parent(path, parent)?;
    write_file(path, &body)?;
    Ok(InstructionFileContent { target, path: shown(path), exists: true, body })
}

fn remove_file(path: &Path) -> Result<(), String> {
    match std::fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(io_error(e)),
    }
}

// ── Tauri 명령 — 디스크는 전부 블로킹 풀 안이다 ──

/// 창이 여럿이어도 지침 파일의 읽기-계산-쓰기 한 벌을 직렬화한다 — 원격을 기다리는 동안 다른 쓰기가 끼어들지 않게.
static PLAN_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static FILE_LOCK: Mutex<()> = Mutex::new(());

fn library_root() -> Result<PathBuf, String> {
    crate::instance::config_root().map(|root| root.join("instructions"))
        .ok_or_else(|| tr!(ko: "지침 설정 폴더를 찾을 수 없습니다", en: "Could not locate the instruction settings folder"))
}

fn current_env() -> Result<Env, String> {
    let projects_path = crate::projects::projects_path()
        .ok_or_else(|| tr!(ko: "프로젝트 설정 폴더를 찾을 수 없습니다", en: "Could not locate the project settings folder"))?;
    Ok(Env {
        claude_home: crate::claude_usage::claude_home(),
        codex_home: crate::codex_mcp::codex_home(),
        projects: crate::projects::load_file(&projects_path).projects,
    })
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = FILE_LOCK.lock().unwrap_or_else(|p| p.into_inner());
        f()
    }).await.map_err(|e| tr!(ko: "지침 작업이 실패했습니다: {e}", en: "The instruction task failed: {e}"))?
}

async fn located(target: InstructionTarget) -> Result<Located, String> {
    blocking(move || locate(&current_env()?, &target)).await
}

async fn edit(app: &tauri::AppHandle, located: Located,
    compose: impl FnOnce(Option<&[u8]>) -> Result<String, String> + Send + 'static) -> Result<InstructionFileContent, String> {
    let Located { target, place } = located;
    match place {
        Place::Local { path, parent } => blocking(move || edit_local(target, &path, parent, compose)).await,
        Place::Remote { project, file, subpath } =>
            remote::edit_file(app, target, &project, file, subpath.as_deref(), compose).await,
    }
}

/// 폴더 읽기 실패는 빈 목록인 척하지 않는다.
#[tauri::command]
pub async fn instructions_list() -> Result<InstructionTemplateList, String> {
    blocking(|| list_at(&library_root()?)).await
}

#[tauri::command]
pub async fn instruction_save(item: InstructionTemplate, previous_name: Option<String>) -> Result<InstructionTemplate, String> {
    blocking(move || save_at(&library_root()?, item, previous_name.as_deref())).await
}

#[tauri::command]
pub async fn instruction_delete(name: String) -> Result<(), String> {
    blocking(move || delete_at(&library_root()?, &name)).await
}

#[tauri::command]
pub async fn instruction_files_list(app: tauri::AppHandle) -> Result<Vec<InstructionFileEntry>, String> {
    let (mut entries, projects) = blocking(|| {
        let env = current_env()?;
        Ok((list_local(&env), env.projects))
    }).await?;
    for group in remote::host_groups(&projects) {
        entries.extend(remote::list_host_files(&app, &group).await);
    }
    Ok(entries)
}

#[tauri::command]
pub async fn instruction_file_read(app: tauri::AppHandle, target: InstructionTarget) -> Result<InstructionFileContent, String> {
    let Located { target, place } = located(target).await?;
    match place {
        Place::Local { path, .. } => blocking(move || read_local(target, &path)).await,
        Place::Remote { project, file, subpath } =>
            remote::read_file(&app, target, &project, file, subpath.as_deref()).await,
    }
}

#[tauri::command]
pub async fn instruction_file_save(app: tauri::AppHandle, target: InstructionTarget, body: String) -> Result<InstructionFileContent, String> {
    let _guard = PLAN_LOCK.lock().await;
    let located = located(target).await?;
    edit(&app, located, move |existing| Ok(saved_body(existing, &body))).await
}

#[tauri::command]
pub async fn instruction_file_delete(app: tauri::AppHandle, target: InstructionTarget) -> Result<(), String> {
    let _guard = PLAN_LOCK.lock().await;
    match located(target).await?.place {
        Place::Local { path, .. } => blocking(move || remove_file(&path)).await,
        Place::Remote { project, file, subpath } =>
            remote::delete_file(&app, &project, file, subpath.as_deref()).await,
    }
}

/// 템플릿 본문을 고른 파일에 한 번 넣는다 — 다음에 템플릿을 고쳐도 파일은 따라가지 않는다.
#[tauri::command]
pub async fn instruction_template_apply(app: tauri::AppHandle, template_name: String, target: InstructionTarget, mode: ApplyMode) -> Result<InstructionFileContent, String> {
    let _guard = PLAN_LOCK.lock().await;
    let (template, located) = blocking(move || {
        let template = read_template_at(&library_root()?, &template_name)?;
        Ok((template, locate(&current_env()?, &target)?))
    }).await?;
    edit(&app, located, move |existing| applied_body(existing, &template.body, mode)).await
}

pub(crate) mod remote;

#[cfg(test)]
mod tests;
