//! agy 프로듀서의 서버 자리 P(설계 docs/log/2026-12-13-orchestration-in-tile.md 11.1 · 실측 agy 1.5.30).
//!
//! - **P = `<데이터 루트>/producer/.run/<채팅 id>.agy`** — 프로듀서 채팅마다 하나 · 그 채팅이 표에서 떠날 때([`Folder`] 의 `Drop`)와 앨범이 끝나 프로세스가 닫혔을 때 지운다. 프로세스가
//!   바뀌어도(서버 안 재시작 · 재개) 같은 P · 같은 에이전트 이름이다 — agy 의 `session/resume` 은 처음 cwd 를 잇기 때문이다.
//! - P 는 **스스로 저장소 루트**다(최소 `.git` — HEAD · objects · refs). agy 는 cwd 에서 저장소 루트까지 `.agents` · `GEMINI.md` · `AGENTS.md` 를 찾는다 —
//!   사용자 홈이 git 저장소여도 P 위의 폴더가 섞이지 않게.
//! - 에이전트 `.agents/agents/<이름>/agent.md` — `tools: [read_file]` · `inheritCustomizations: false` · `inheritMcp: false` · `mainAgent: true` ·
//!   `subagent: false`. 이름은 추측 불가 꼬리(`aynx-producer-<난수>`) — agy 는 `--agent` 를 **이름으로만** 찾고(절대 경로는 안 됨) 못 찾으면 **오류 없이
//!   기본 에이전트로 떨어진다**. 그래서 확인이 둘이다: 어댑터가 명령 목록(`side_chat::agy::DEFAULT_AGENT_COMMANDS`)을, 이 파일이 로그의 떨어짐 줄을 본다.
//! - 로그 `--log-file` = `P/agy-<세대>.log` — 앱 소유 · 계정 이메일 · cwd 가 남는다(실측). 그 프로세스가 끝나면 임시 자리(`Spot`)가 지운다.
//!   agy front 가 띄운 worker 는 그 이름 뒤에 `.<pid>` 를 붙여 따로 쓴다 — 지우기 · 쓸기는 `agy-*.log*` 전부를 본다. 앨범이 끝나 닫히면 P 째 지운다([`Folder::clear`]).
//!   로그 줄은 버퍼에 늦게 내려갈 수 있어(glog 꼴 · 내림 시점 미실측) "적용됨" 줄(`agentOverride=true` · `agentScript=true`)은 요구하지 않고
//!   **떨어짐 줄이 있으면 끊는다** — 적용의 적극 신호는 명령 목록이다.
//! - 지우기는 정확한 경로로만 — 재귀 삭제는 정션을 따라가므로 쓰지 않는다. 남은 것은 서버 시작 때 [`sweep`] 이 같은 이름표로 쓸어 낸다.

use std::path::{Path, PathBuf};

use crate::server::chat_proc::ProcId;

/// 에이전트 이름 머리 — 쓸기가 이 머리의 폴더만 본다.
pub(super) const AGENT_PREFIX: &str = "aynx-producer-";
/// P 폴더 이름 꼬리.
const DIR_SUFFIX: &str = ".agy";
/// agy 가 에이전트를 못 찾았을 때의 로그 줄(1.5.30 실측 `session_handlers.go` — `Agent "<이름>" not found, falling back to default`).
pub(crate) const FALLBACK_MARK: &str = "not found, falling back to default";
/// 로그를 읽는 상한 — 떨어짐 줄은 세션을 열 때 적힌다.
const LOG_READ_MAX: u64 = 8 * 1024 * 1024;

/// 앱 에이전트 파일 — 본문은 짧은 표지뿐(프로듀서 지침은 세션 열기 줄의 `_meta` 가 싣는다).
pub(crate) fn agent_md(name: &str) -> String {
    format!(
        "---\nname: {name}\ndescription: Aynx album producer (coordinates workers through Aynx tools; cannot edit files or run commands)\nmainAgent: true\nsubagent: false\ntools: [read_file]\ninheritCustomizations: false\ninheritMcp: false\n---\n\n\
You are the Aynx album producer. Use only the Aynx tools and read_file. Any other tool request is refused by Aynx and ends your turn.\n"
    )
}

fn agent_name() -> Option<String> {
    let r = crate::token::generate_token()?;
    Some(format!("{AGENT_PREFIX}{}", r[..16].to_ascii_lowercase()))
}

/// 순수 — 로그 글의 판정. 떨어짐 줄이 있으면 `Err`, 아니면 적용 줄을 봤는지.
pub(crate) fn log_verdict(text: &str) -> Result<bool, &'static str> {
    if text.contains(FALLBACK_MARK) {
        return Err(crate::side_chat::agy::AGENT_NOT_APPLIED);
    }
    Ok(text.contains("agentOverride=true") || text.contains("agentScript=true"))
}

/// 없으면 빈 글(아직 안 적혔다).
pub(super) fn read_log(path: &Path) -> String {
    use std::io::Read;
    let Ok(f) = std::fs::File::open(path) else { return String::new() };
    let mut buf = Vec::new();
    let _ = f.take(LOG_READ_MAX).read_to_end(&mut buf);
    String::from_utf8_lossy(&buf).into_owned()
}

/// 프로듀서 채팅 하나의 P — 떨어지면 정확한 경로로 지운다.
pub(super) struct Folder {
    dir: PathBuf,
    name: String,
}

impl Folder {
    pub(super) fn create(root: &Path, chat: &str) -> Result<Folder, String> {
        let name = agent_name().ok_or("no randomness")?;
        let dir = root.join(".run").join(format!("{chat}{DIR_SUFFIX}"));
        let f = Folder { dir, name };
        f.write().map_err(|e| e.to_string())?;
        Ok(f)
    }

    /// 띄울 때마다 다시 쓴다 — 지워졌거나 바뀌었어도 같은 내용으로.
    pub(super) fn write(&self) -> std::io::Result<()> {
        let git = self.dir.join(".git");
        std::fs::create_dir_all(git.join("objects"))?;
        std::fs::create_dir_all(git.join("refs"))?;
        crate::fs_atomic::write_atomic(&git.join("HEAD"), b"ref: refs/heads/main\n")?;
        let agent = self.agent_dir();
        std::fs::create_dir_all(&agent)?;
        crate::fs_atomic::write_atomic(&agent.join("agent.md"), agent_md(&self.name).as_bytes())
    }

    fn agent_dir(&self) -> PathBuf {
        self.dir.join(".agents").join("agents").join(&self.name)
    }

    pub(super) fn dir(&self) -> &Path {
        &self.dir
    }

    pub(super) fn agent(&self) -> &str {
        &self.name
    }

    pub(super) fn log_path(&self, proc: ProcId) -> PathBuf {
        self.dir.join(format!("agy-{proc}.log"))
    }

    /// 로그 파일을 앱이 먼저 만든다 — 유닉스는 0600, Windows 는 데이터 폴더의 사용자 전용 ACL 을 물려받는다.
    pub(super) fn create_log(&self, proc: ProcId) -> std::io::Result<PathBuf> {
        let p = self.log_path(proc);
        let mut o = std::fs::OpenOptions::new();
        o.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            o.mode(0o600);
        }
        o.open(&p)?;
        Ok(p)
    }
}

impl Folder {
    /// 앨범이 끝나 프로세스가 없을 때 — 채팅은 표에 남아도 P 는 지운다(계정 이메일이 든 로그). 다시 띄우면 [`Folder::write`] 가 같은 자리 · 같은 이름으로 세운다.
    /// 앨범 뒤 채팅 타일의 `session/fork` 는 P 를 쓰지 않는다 — 대화는 agy 자기 저장소에서 복사되고 cwd 는 저장소다(11.1 실측).
    pub(super) fn clear(&self) {
        clean_or_retry(&self.dir);
    }

    pub(super) fn exists(&self) -> bool {
        self.dir.exists()
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        clean_or_retry(&self.dir);
    }
}

/// 지우지 못한 P — 프로세스가 끝난 직후엔 agy worker 가 로그를 아직 쥐고 있을 수 있다(Windows 잠금). 수거기가 틱마다 다시 지운다.
static RETRY: std::sync::Mutex<Vec<(PathBuf, u32)>> = std::sync::Mutex::new(Vec::new());
/// 틱(약 1초) — 그 뒤에도 남으면 서버 시작 쓸기([`sweep`])가 맡는다.
const RETRY_TICKS: u32 = 600;

fn clean_or_retry(dir: &Path) {
    clean(dir);
    if dir.exists() {
        let mut q = RETRY.lock().unwrap_or_else(|e| e.into_inner());
        if !q.iter().any(|(d, _)| d == dir) {
            q.push((dir.to_path_buf(), 0));
        }
    }
}

/// 수거기 틱마다 — 남은 P 를 이름표대로 다시 지운다. 남은 수.
pub(super) fn retry_pending() -> usize {
    let mut q = RETRY.lock().unwrap_or_else(|e| e.into_inner());
    q.retain_mut(|(dir, n)| {
        clean(dir);
        *n += 1;
        dir.exists() && *n < RETRY_TICKS
    });
    q.len()
}

/// 순수 — 앱이 준 `--log-file`(`agy-<세대>.log`)과 agy 가 그 이름에 꼬리를 붙여 쓴 worker 로그(`agy-5.log.29376` — 1.5.30 실측)인가.
fn is_log_name(n: &str) -> bool {
    n.strip_prefix("agy-").and_then(|r| r.split_once(".log")).is_some_and(|(_, tail)| tail.is_empty() || tail.starts_with('.'))
}

/// 이름표대로만 지운다 — `agent.md`(머리가 맞는 에이전트 폴더 안) · `agy-*.log*` · 최소 `.git` 셋. 모르는 것이 남으면 폴더도 남는다.
fn clean(dir: &Path) {
    let agents = dir.join(".agents").join("agents");
    if let Ok(rd) = std::fs::read_dir(&agents) {
        for e in rd.flatten() {
            if e.file_name().to_str().is_some_and(|n| n.starts_with(AGENT_PREFIX)) {
                let _ = std::fs::remove_file(e.path().join("agent.md"));
                let _ = std::fs::remove_dir(e.path());
            }
        }
    }
    let _ = std::fs::remove_dir(&agents);
    let _ = std::fs::remove_dir(dir.join(".agents"));
    let git = dir.join(".git");
    let _ = std::fs::remove_file(git.join("HEAD"));
    let _ = std::fs::remove_dir(git.join("objects"));
    let _ = std::fs::remove_dir(git.join("refs"));
    let _ = std::fs::remove_dir(&git);
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            if e.file_name().to_str().is_some_and(is_log_name) && e.file_type().is_ok_and(|t| t.is_file()) {
                let _ = std::fs::remove_file(e.path());
            }
        }
    }
    let _ = std::fs::remove_dir(dir);
}

/// 서버 시작 때 한 번 — 옛 서버가 남긴 P(`<루트>/.run/pc-*.agy`)를 이름표대로 쓸어 낸다. 지운 폴더 수.
pub(crate) fn sweep(root: &Path) -> usize {
    let Ok(rd) = std::fs::read_dir(root.join(".run")) else { return 0 };
    let mut n = 0;
    for e in rd.flatten() {
        let ok = e.file_name().to_str().is_some_and(|x| x.starts_with(super::ID_PREFIX) && x.ends_with(DIR_SUFFIX));
        // 링크 · 정션은 따라가지 않는다
        if !ok || !e.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        clean(&e.path());
        if !e.path().exists() {
            n += 1;
        }
    }
    n
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agy_producer_agent_file_and_log_verdict() {
        let md = agent_md("aynx-producer-abc");
        for want in ["name: aynx-producer-abc\n", "mainAgent: true\n", "subagent: false\n", "tools: [read_file]\n", "inheritCustomizations: false\n", "inheritMcp: false\n"] {
            assert!(md.contains(want), "{want}");
        }
        assert!(md.starts_with("---\n"));
        for (n, want) in [("agy-5.log", true), ("agy-5.log.29376", true), ("agy-12.log.1", true), ("agy-5.logx", false), ("agy-log.txt", false), ("x-agy-5.log", false), ("agy-5.txt", false)] {
            assert_eq!(is_log_name(n), want, "{n}");
        }
        assert_eq!(log_verdict(""), Ok(false));
        assert_eq!(log_verdict("I1213 server.go:1385] Creating new cascade trajectory (agentScript=true)"), Ok(true));
        assert_eq!(log_verdict("I1213 x] Forking conversation abc (agentOverride=true)"), Ok(true));
        assert_eq!(
            log_verdict("W1213 session_handlers.go:155] Agent \"aynx-producer-abc\" not found, falling back to default\n... (agentScript=true)"),
            Err(crate::side_chat::agy::AGENT_NOT_APPLIED),
            "떨어짐 줄은 적용 줄보다 앞선다"
        );
    }

    /// P 만들기 · 지우기 · 쓸기 — 정확한 이름표만 지우고, 모르는 파일이 있으면 폴더를 남긴다.
    #[test]
    fn agy_producer_folder_lifecycle_and_sweep() {
        let root = std::env::temp_dir().join(format!("aynx-agy-producer-{}-{}", std::process::id(), crate::operations::now_ms()));
        std::fs::create_dir_all(&root).unwrap();
        let f = Folder::create(&root, "pc-aaa").unwrap();
        let dir = f.dir().to_path_buf();
        assert!(f.agent().starts_with(AGENT_PREFIX) && f.agent().len() == AGENT_PREFIX.len() + 16);
        let md = dir.join(".agents").join("agents").join(f.agent()).join("agent.md");
        assert!(md.is_file() && dir.join(".git").join("HEAD").is_file());
        let log = f.create_log(ProcId::next()).unwrap();
        assert!(log.is_file() && log.parent() == Some(dir.as_path()));
        // agy front 의 worker 가 앱 로그 이름 뒤에 pid 를 붙여 쓴 로그(계정 이메일)도 함께 지운다
        let worker = dir.join(format!("{}.29376", log.file_name().unwrap().to_string_lossy()));
        std::fs::write(&worker, "user@example.com").unwrap();
        // 앨범 끝 — 채팅은 남아도 P 째 지우고, 다시 띄우면 같은 자리 · 같은 이름으로 선다
        f.clear();
        assert!(!dir.exists(), "앨범 끝에 P 가 사라진다");
        f.write().unwrap();
        assert!(dir.join(".agents").join("agents").join(f.agent()).join("agent.md").is_file());
        drop(f);
        assert!(!dir.exists(), "떨어지면 P 가 사라진다");

        // 옛 서버가 남긴 P 둘 — 하나는 모르는 파일이 있어 남는다 · 이름표 밖 폴더는 건드리지 않는다
        let a = Folder::create(&root, "pc-old1").unwrap();
        let b = Folder::create(&root, "pc-old2").unwrap();
        let alog = a.create_log(ProcId::next()).unwrap();
        std::fs::write(a.dir().join(format!("{}.4242", alog.file_name().unwrap().to_string_lossy())), "x").unwrap();
        std::fs::write(b.dir().join("user-note.txt"), "x").unwrap();
        std::fs::write(b.dir().join("agy-log.txt"), "x").unwrap();
        let other = root.join(".run").join("pc-x-7");
        std::fs::create_dir_all(&other).unwrap();
        let (ad, bd) = (a.dir().to_path_buf(), b.dir().to_path_buf());
        std::mem::forget(a);
        std::mem::forget(b);
        assert_eq!(sweep(&root), 1);
        assert!(!ad.exists());
        assert!(bd.join("user-note.txt").is_file() && bd.join("agy-log.txt").is_file() && !bd.join(".git").exists(), "모르는 파일은 남는다");
        assert!(other.is_dir());
        let _ = std::fs::remove_dir_all(&root);
    }
}
