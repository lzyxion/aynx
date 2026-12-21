//! 지난 대화 지우기 — 그 CLI 의 기록에서 영구히 지운다(보관함 · 휴지통 없음). 로컬 대화만이다 (docs/log/2026-10-24-convo-rename.md "지우기").
//! Claude: 링크를 따라가지 않는다 — 딸린 폴더나 그 안에 링크가 하나라도 있으면 아무것도 지우지 않고 거절한다(정션을 따라 다른 저장소를 지운 사고).
//! 대화 파일을 먼저 지운다 — 도는 CLI 가 쥐고 있으면 여기서 실패해 아무것도 바뀌지 않는다. `file-history/<id>/` 는 남긴다 — 갈라 나간 대화가 옛 체크포인트로 그 백업을 가리킨다.
//! Codex: 파일을 직접 지우지 않고 app-server `thread/delete` 를 부른다. 오류 문구에는 제목을 싣지 않는다 — 경로 · id · OS 문구만.
//! Antigravity(`agy`): `agy conversations clean --yes <id>` 가 `conversations/<id>.db` 만 지우고 `brain/<id>/` 를 남기므로,
//! `brain/<id>/` 안 링크를 먼저 검사한 뒤 DB 가 있을 때만 CLI 로 지우고 `brain/<id>/` 와 남은 `annotations/<id>.pbtxt` 를 링크 안전하게 걷는다.

use std::collections::HashSet;

use serde::Deserialize;
use serde_json::json;

use super::edit::{self, now_ms, Located};
use crate::agent_state::convo::ConvoLinkRow;
use super::*;

pub(crate) type Delete = fn(&Located) -> Result<(), String>;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RunDeleteTargets {
    #[serde(default)]
    pub(crate) runs: Vec<RunDeleteTarget>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RunDeleteTarget {
    pub(crate) run_id: String,
    #[serde(default)]
    pub(crate) blocker: Option<String>,
    #[serde(default)]
    pub(crate) worker_convs: Vec<ConvRef>,
    #[serde(default)]
    pub(crate) chat_convs: Vec<ConvRef>,
    #[serde(default)]
    pub(crate) producer_convs: Vec<ConvRef>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConvRef {
    #[serde(default)]
    pub(crate) cli: Option<String>,
    pub(crate) id: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct CascadeEntry {
    pub(crate) cli: String,
    pub(crate) id: String,
    pub(crate) primary: bool,
}

pub(crate) fn swarm_blocker_error(code: &str) -> String {
    match code {
        "run-active" => tr!(
            ko: "연결된 스웜이 아직 진행 중입니다 — 먼저 끝내거나 버린 뒤 삭제하세요",
            en: "A linked swarm is still active — finish or discard it first"
        ),
        "run-unsettled" => tr!(
            ko: "병합하거나 버리지 않은 스웜이 연결되어 있습니다 — 먼저 병합하거나 버린 뒤 삭제하세요",
            en: "A linked swarm has not been merged or discarded yet — merge or discard it first"
        ),
        "worktrees-left" => tr!(
            ko: "연결된 스웜의 워커 작업 폴더가 남아 있습니다 — 먼저 정리한 뒤 삭제하세요",
            en: "Worker work folders remain for a linked swarm — clean them up first"
        ),
        "cleanup-pending" => tr!(
            ko: "연결된 스웜의 서버 임시 폴더가 남아 있습니다 — 진행 칸에서 먼저 정리하세요",
            en: "Server temp folders remain for a linked swarm — clean them up in the progress pane first"
        ),
        "run-busy" => tr!(
            ko: "연결된 스웜을 정리하는 중입니다 — 잠시 뒤 다시 시도하세요",
            en: "A linked swarm is currently being cleaned up — try again in a moment"
        ),
        _ => tr!(
            ko: "연결된 스웜을 삭제할 수 없는 상태입니다",
            en: "A linked swarm cannot be deleted right now"
        ),
    }
}

/// 워커 대화(독립) → 채팅 대화(자식/최신) → 조정자 대화(부모) 순으로 중복 없이 묶는다.
/// 워커 삭제가 실패하면 본 대화와 스웜 기록(`run-*.json`)을 건드리지 않아 워커 대화가 목록에 노출되지 않는다.
pub(crate) fn build_cascade_plan(primary_agent: &str, primary_id: &str, runs: &[RunDeleteTarget]) -> Vec<CascadeEntry> {
    let p_cli = primary_agent.to_ascii_lowercase();
    let p_id = primary_id.to_ascii_lowercase();
    let mut seen: HashSet<(String, String)> = HashSet::new();
    let mut workers = Vec::new();
    let mut chats = Vec::new();
    let mut producers = Vec::new();
    let mut primary_placed = false;

    for run in runs {
        for w in &run.worker_convs {
            let cli = w.cli.as_deref().unwrap_or(primary_agent).to_ascii_lowercase();
            let id = w.id.to_ascii_lowercase();
            if (cli == p_cli && id == p_id) || !seen.insert((cli.clone(), id.clone())) {
                continue;
            }
            workers.push(CascadeEntry { cli, id, primary: false });
        }
    }
    for run in runs {
        for c in &run.chat_convs {
            let cli = c.cli.as_deref().unwrap_or(primary_agent).to_ascii_lowercase();
            let id = c.id.to_ascii_lowercase();
            if !seen.insert((cli.clone(), id.clone())) {
                continue;
            }
            let primary = cli == p_cli && id == p_id;
            primary_placed |= primary;
            chats.push(CascadeEntry { cli, id, primary });
        }
    }
    for run in runs {
        for p in &run.producer_convs {
            let cli = p.cli.as_deref().unwrap_or(primary_agent).to_ascii_lowercase();
            let id = p.id.to_ascii_lowercase();
            if !seen.insert((cli.clone(), id.clone())) {
                continue;
            }
            let primary = cli == p_cli && id == p_id;
            primary_placed |= primary;
            producers.push(CascadeEntry { cli, id, primary });
        }
    }
    if !primary_placed {
        chats.insert(0, CascadeEntry { cli: p_cli, id: p_id, primary: true });
    }
    workers.extend(chats);
    workers.extend(producers);
    workers
}

/// 모든 대상의 열림 · 최근 쓰임을 먼저 확인한 뒤 순서대로 지운다.
/// 보조(워커 · 숨겨진) 대화가 이미 디스크에 없으면(`NotFound`) 건너뛰고, 본 대화가 없거나 어느 대화든 열려 있으면 아무것도 지우지 않고 거절한다.
pub(crate) fn delete_cascade_in(
    plan: &[CascadeEntry],
    now_ms: i64,
    links: &[ConvoLinkRow],
    roots_for: impl Fn(&'static SessionTarget) -> Vec<PathBuf>,
) -> Result<(), String> {
    let mut ready: Vec<(&'static SessionTarget, Located, Delete)> = Vec::with_capacity(plan.len());
    for entry in plan {
        let t = target(&entry.cli)?;
        let Some(delete) = t.delete else {
            return Err(tr!(
                ko: "{name} 대화는 지울 수 없습니다",
                en: "{name} conversations cannot be deleted",
                name = t.display
            ));
        };
        let roots = roots_for(t);
        match edit::check_idle(t, &roots, &entry.id, now_ms, links) {
            Ok(at) => ready.push((t, at, delete)),
            Err(edit::Refusal::NotFound(_)) if !entry.primary => {}
            Err(e) => return Err(e.message()),
        }
    }
    for (t, at, delete) in ready {
        let out = delete(&at);
        let companion = companion_dir(t, &at);
        edit::forget_cached(t.id, &at.id, &at.path, Some(&companion));
        crate::agent_usage::forget(&at.path, Some(&companion));
        out?;
    }
    Ok(())
}

pub(crate) fn delete_in(
    t: &'static SessionTarget,
    roots: &[PathBuf],
    id: &str,
    now_ms: i64,
    links: &[ConvoLinkRow],
) -> Result<(), String> {
    let Some(delete) = t.delete else {
        return Err(tr!(
            ko: "{name} 대화는 지울 수 없습니다",
            en: "{name} conversations cannot be deleted",
            name = t.display
        ));
    };
    let at = edit::locate_idle(t, roots, id, now_ms, links)?;
    let out = delete(&at);
    // 일부만 지워졌어도(딸린 폴더 실패) 캐시는 뺀다 — 다음 목록이 있는 그대로를 다시 읽는다.
    let companion = companion_dir(t, &at);
    edit::forget_cached(t.id, &at.id, &at.path, Some(&companion));
    crate::agent_usage::forget(&at.path, Some(&companion));
    out
}

fn companion_dir(t: &'static SessionTarget, at: &Located) -> PathBuf {
    match t.source {
        SessionSource::JsonlFiles { layout: Layout::BrainDir, .. } => agy_brain_dir(at),
        _ => at.path.with_extension(""),
    }
}

fn agy_brain_dir(at: &Located) -> PathBuf {
    at.root.join("brain").join(&at.id)
}

// ── 링크를 따라가지 않는 걸음 — OS 를 타는 것은 [`is_link`] 하나다 ──

/// 정션을 포함한 모든 재분석 지점이 링크다. `symlink_metadata` 로 읽은 것이어야 한다.
pub(crate) fn is_link(md: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const REPARSE_POINT: u32 = 0x400;
        md.file_type().is_symlink() || md.file_attributes() & REPARSE_POINT != 0
    }
    #[cfg(not(windows))]
    {
        md.file_type().is_symlink()
    }
}

/// 링크 안으로는 들어가지 않는다.
pub(crate) fn find_link(dir: &Path) -> std::io::Result<Option<PathBuf>> {
    let mut stack = vec![dir.to_path_buf()];
    while let Some(d) = stack.pop() {
        let md = std::fs::symlink_metadata(&d)?;
        if is_link(&md) {
            return Ok(Some(d));
        }
        if !md.is_dir() {
            continue;
        }
        for e in std::fs::read_dir(&d)? {
            stack.push(e?.path());
        }
    }
    Ok(None)
}

/// 링크만 걷는다 — 가리키는 곳은 건드리지 않는다.
fn remove_link(p: &Path) -> std::io::Result<()> {
    std::fs::remove_dir(p).or_else(|_| std::fs::remove_file(p))
}

/// 제 손으로 걷고 링크 안으로 들어가지 않는다(걸음 사이에 생긴 링크는 링크만 걷는다).
/// `std::fs::remove_dir_all` 도 요즘은 링크를 따라가지 않지만(CVE-2022-21658 뒤) 그 약속에 기대지 않는다.
pub(crate) fn remove_tree(dir: &Path) -> std::io::Result<()> {
    let md = std::fs::symlink_metadata(dir)?;
    if is_link(&md) {
        return remove_link(dir);
    }
    if !md.is_dir() {
        return std::fs::remove_file(dir);
    }
    for e in std::fs::read_dir(dir)? {
        remove_tree(&e?.path())?;
    }
    std::fs::remove_dir(dir)
}

// ── Claude ──

pub(crate) fn claude_delete(at: &Located) -> Result<(), String> {
    let companion = at.path.with_extension("");
    // 색인이 고른 파일은 루트 아래 · 이름이 `<id>.jsonl` 이다 — 딸린 폴더도 같은 프로젝트 폴더 안 `<id>` 하나뿐인지 한 번 더 본다.
    if !companion.starts_with(&at.root) || companion.file_name() != Some(std::ffi::OsStr::new(&at.id)) {
        return Err(tr!(ko: "그 대화를 찾지 못했습니다", en: "Could not find that conversation"));
    }
    let companion = match std::fs::symlink_metadata(&companion) {
        Ok(md) if is_link(&md) || md.is_dir() => {
            if let Some(link) = find_link(&companion).map_err(|e| folder_err(&companion, e))? {
                return Err(tr!(
                    ko: "대화 폴더 안에 링크가 있어 지우지 않았습니다(아무것도 지우지 않음): {p}",
                    en: "Not deleted — there is a link inside the conversation folder (nothing was removed): {p}",
                    p = link.display()
                ));
            }
            Some(companion)
        }
        // 같은 이름의 **파일**은 이 대화의 것이 아니다 — 두고 간다.
        Ok(_) => None,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
        Err(e) => return Err(folder_err(&companion, e)),
    };
    std::fs::remove_file(&at.path).map_err(|e| {
        tr!(
            ko: "대화 파일을 지우지 못했습니다(아무것도 지우지 않음): {e}",
            en: "Could not delete the conversation file (nothing was removed): {e}"
        )
    })?;
    if let Some(dir) = companion {
        remove_tree(&dir).map_err(|e| {
            tr!(
                ko: "대화는 지웠지만 딸린 폴더 일부가 남았습니다({p}): {e}",
                en: "The conversation was deleted, but part of its folder remains ({p}): {e}",
                p = dir.display()
            )
        })?;
    }
    // 설정 폴더(`projects` 의 부모)의 빈 `session-env/<id>/` — 비어 있지 않거나 링크면 두고 간다(`remove_dir` 은 빈 폴더만 지운다).
    if let Some(env) = at.root.parent().map(|c| c.join("session-env").join(&at.id)) {
        if std::fs::symlink_metadata(&env).is_ok_and(|md| md.is_dir() && !is_link(&md)) {
            let _ = std::fs::remove_dir(&env);
        }
    }
    Ok(())
}

fn folder_err(p: &Path, e: std::io::Error) -> String {
    tr!(
        ko: "대화 폴더를 읽지 못했습니다(아무것도 지우지 않음 — {p}): {e}",
        en: "Could not read the conversation folder (nothing was removed — {p}): {e}",
        p = p.display()
    )
}

// ── Codex ──

/// Codex(0.164)가 갈라 나간 대화가 있는 대화를 거절할 때의 문구.
const CODEX_FORK_REFUSAL: &str = "forked history still references";

pub(crate) fn codex_delete_error(msg: &str) -> String {
    if msg.contains(CODEX_FORK_REFUSAL) {
        tr!(
            ko: "이 대화에서 갈라 나간 대화가 있어 Codex 가 지우지 않습니다 — 갈라 나간 대화를 먼저 지우세요",
            en: "Codex will not delete this conversation while conversations forked from it exist — delete those first"
        )
    } else {
        tr!(ko: "Codex 가 대화를 지우지 못했습니다: {msg}", en: "Codex could not delete the conversation: {msg}")
    }
}

pub(crate) fn codex_delete(at: &Located) -> Result<(), String> {
    codex_rpc::request(&at.root, "thread/delete", json!({"threadId": at.id}))
        .map_err(|f| codex_rpc::fail_text(f, codex_delete_error))?;
    // 답은 `{}` 뿐이다 — 목록이 본 그 파일이 정말 사라졌는지 본다(다른 집을 본 Codex 면 남는다).
    if at.path.exists() {
        return Err(tr!(
            ko: "Codex 가 지웠다고 답했지만 대화 파일이 남았습니다: {p}",
            en: "Codex reported the conversation deleted, but its file remains: {p}",
            p = at.path.display()
        ));
    }
    Ok(())
}

// ── Antigravity (`agy`) ──

pub(crate) fn agy_delete(at: &Located) -> Result<(), String> {
    agy_delete_with(at, agy_clean_db)
}

fn agy_clean_db(id: &str) -> Result<(), String> {
    let exe = crate::agy_cli::find().ok_or_else(|| {
        tr!(
            ko: "Antigravity CLI(agy)를 찾지 못했습니다",
            en: "Could not find the Antigravity CLI (agy)"
        )
    })?;
    let mut cmd = std::process::Command::new(&exe);
    cmd.args(["conversations", "clean", "--yes", id])
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    let out = cmd.output().map_err(|e| {
        tr!(
            ko: "Antigravity 가 대화를 지우지 못했습니다: {e}",
            en: "Antigravity could not delete the conversation: {e}"
        )
    })?;
    if !out.status.success() {
        let err = String::from_utf8_lossy(&out.stderr);
        let msg = err.lines().find(|l| !l.trim().is_empty()).unwrap_or("exit error").trim();
        return Err(tr!(
            ko: "Antigravity 가 대화를 지우지 못했습니다: {msg}",
            en: "Antigravity could not delete the conversation: {msg}"
        ));
    }
    Ok(())
}

pub(crate) fn agy_delete_with(at: &Located, clean_db: impl FnOnce(&str) -> Result<(), String>) -> Result<(), String> {
    let brain_root = at.root.join("brain");
    let brain = agy_brain_dir(at);
    if !brain.starts_with(&brain_root) || brain.file_name() != Some(std::ffi::OsStr::new(&at.id)) {
        return Err(tr!(ko: "그 대화를 찾지 못했습니다", en: "Could not find that conversation"));
    }
    // `agy conversations clean` 을 부르기 전에 `brain/<id>` 안 링크부터 막는다 — 링크가 있으면 아무것도 지우지 않는다.
    let has_brain = match std::fs::symlink_metadata(&brain) {
        Ok(md) if is_link(&md) || md.is_dir() => {
            if let Some(link) = find_link(&brain).map_err(|e| folder_err(&brain, e))? {
                return Err(tr!(
                    ko: "대화 폴더 안에 링크가 있어 지우지 않았습니다(아무것도 지우지 않음): {p}",
                    en: "Not deleted — there is a link inside the conversation folder (nothing was removed): {p}",
                    p = link.display()
                ));
            }
            true
        }
        Ok(_) => false,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => false,
        Err(e) => return Err(folder_err(&brain, e)),
    };
    let db = at.root.join("conversations").join(format!("{}.db", at.id));
    // `agy conversations clean` 은 `conversations/<id>.db` 만 지우고 `brain/<id>/` 를 남긴다.
    // 이미 DB 만 사라져 `brain/<id>/` 만 남은 대화는 CLI 가 not found 로 거절하므로 DB 가 있을 때만 부른다.
    if db.exists() {
        clean_db(&at.id)?;
        if db.exists() {
            return Err(tr!(
                ko: "Antigravity 가 지웠다고 답했지만 대화 파일이 남았습니다: {p}",
                en: "Antigravity reported the conversation deleted, but its file remains: {p}",
                p = db.display()
            ));
        }
    }
    if has_brain {
        remove_tree(&brain).map_err(|e| {
            tr!(
                ko: "Antigravity 대화 기록 폴더를 지우지 못했습니다({p}): {e}",
                en: "Could not delete the Antigravity conversation folder ({p}): {e}",
                p = brain.display()
            )
        })?;
    }
    let ann = at.root.join("annotations").join(format!("{}.pbtxt", at.id));
    if std::fs::symlink_metadata(&ann).is_ok_and(|md| md.is_file() && !is_link(&md)) {
        let _ = std::fs::remove_file(&ann);
    }
    if at.path.exists() {
        return Err(tr!(
            ko: "Antigravity 가 지웠다고 답했지만 대화 파일이 남았습니다: {p}",
            en: "Antigravity reported the conversation deleted, but its file remains: {p}",
            p = at.path.display()
        ));
    }
    Ok(())
}

// ── 명령 ──

#[tauri::command]
pub async fn agent_session_delete(agent: String, id: String) -> Result<(), String> {
    let t = target(&agent)?;
    let links = crate::server::proxy::conversation_links_now().await;
    let runs = match crate::server::orchestration_proxy::delete_targets_for_conv(&id).await? {
        Some(v) => serde_json::from_value::<RunDeleteTargets>(v)
            .map_err(|e| e.to_string())?
            .runs,
        None => Vec::new(),
    };
    if runs.is_empty() {
        return tauri::async_runtime::spawn_blocking(move || delete_in(t, &(t.roots)(), &id, now_ms(), &links))
            .await
            .map_err(|e| e.to_string())?;
    }
    if let Some(code) = runs.iter().find_map(|r| r.blocker.as_deref()) {
        return Err(swarm_blocker_error(code));
    }
    let plan = build_cascade_plan(&agent, &id, &runs);
    let run_ids: Vec<String> = runs.into_iter().map(|r| r.run_id).collect();
    tauri::async_runtime::spawn_blocking(move || delete_cascade_in(&plan, now_ms(), &links, |target| (target.roots)()))
        .await
        .map_err(|e| e.to_string())??;
    for run_id in run_ids {
        crate::server::orchestration_proxy::delete_settled_run(&run_id).await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests;
