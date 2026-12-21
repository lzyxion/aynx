//! 정리 — 서버 임시 자리 폐기 · ref 회수 · Run 끝 [정리](docs/log/2026-10-15-orchestration-integration-design.md).
//!
//! - **서버 임시 자리 폐기**(검증 · 검증 임시 · 검토 worktree · 검토자 빈 cwd) — 끝난 Run 과 orphaned 를 서버 시계가 **서버 수명마다 한 번**
//!   정리한다(재시작 = 재정리). orphaned [닫기]는 정리가 깨끗할 때만 닫는다.
//! - **병합 · 버리기 전** — 서버는 끝난 Job 의 `candidate/<job>` · 종결된 Task 의 `conflict/<task>` 만 회수한다.
//!   사람이 [정리]에서 통합 ref `int` 를 지우려면 내보낸 브랜치가 품거나 시작 커밋 그대로여야 한다.
//! - **병합 · 버리기 뒤** — 작업 폴더와 트랙 브랜치부터 처리하고 Run 의 Git ref 를 회수한다. 남은 통합 폴더의 브랜치 끝을
//!   확인할 `accepted/<task>` 만 폴더를 지울 때까지 둔다. Run 장부와 커밋 OID 는 남긴다.
//!
//! 서버 임시 자리 폐기 규칙(작업자 worktree 와 **다른 정책**):
//! ① 소유 — 곁 파일(`worktrees.json`) 줄의 `role` + `run` 이 이 Run 이거나 Run 장부가 아는 자리만. 서버가 지은 이름은 **곁 파일 소유 줄이 있을 때만**
//!   (예상 이름만으로는 아니다).
//! ② 원래 경로가 뿌리 아래에서 링크(정션 · symlink)를 지나지 않는다 — 자리 자신이 링크면 **링크만** 걷고 대상은 지우지 않는다. 실제 경로가 Run 자리 안.
//! ③ 그 자리를 쓰는 프로세스 0(`stop-unconfirmed` 가 있었으면 쓰는 중 · orphaned 는 지금 남은 프로세스로).
//! ④ **쉬는 상태와 비교** — 무엇이든 예상 밖으로 남았으면 **지우지 않고 남긴다**(`Run.tempPending` · 알림 `cleanup-pending`).
//! ⑤ 지울 때는 **안의 정션 · 심볼릭 링크를 링크만 먼저 걷고** `git worktree remove --force`. `git worktree remove` 는 정션을 따라가 대상 내용을
//!   지운다(실제로 노트 저장소가 지워진 사고) — 이 순서를 바꾸지 않는다. 쓰는 중인 파일이 있으면 손대지 않고 남긴다. 실패하면 걷은 링크를 되돌리고 남긴다.
//!
//! 불변식: 사람의 worktree · 다른 Run 의 자리 · Run 자리 밖은 건드리지 않는다. 경로는 감사 · 알림에 싣지 않는다(수만).

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::git::{child_env, hex40, Git};
use super::integrate::{refs, run_base, set_hold, TxOutcome};
use super::merge::RefOp;
use super::model::*;
use super::store::{not_found_run, reason, OrchError, Orchestration, Slot};
use crate::audit::OrchestrationAudit;
use crate::server::log;
use crate::worktree as wt;

/// 곁 파일 `role` 값 — 파일에 글자 그대로 남는다.
pub(crate) const ROLE_VERIFY: &str = "verify";
pub(crate) const ROLE_REVIEW: &str = "review";
const ROLE_REVIEW_CWD: &str = "review-cwd";
/// 검증 `prepare` 가 만들 때 적는다.
pub(crate) const ROLE_TEMP: &str = "temp";

pub(super) fn cleanable_state(s: RunState) -> bool {
    matches!(s, RunState::Done | RunState::Stopped | RunState::Orphaned)
}

/// 잠금 안 — 검토 자리 제외 · 같은 글자는 한 번.
pub(super) fn worker_worktree_paths(run: &Run) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for w in run.attempts.iter().filter(|a| a.role != AttemptRole::Reviewer).filter_map(|a| a.worktree.as_ref()) {
        if !out.contains(w) {
            out.push(w.clone());
        }
    }
    out
}

/// 잠금 밖 — 파일 시스템을 본다.
pub(super) fn worktrees_left(paths: &[String]) -> usize {
    paths.iter().filter(|p| Path::new(p).is_dir()).map(|p| super::worktree::wt_key(p)).collect::<HashSet<_>>().len()
}

/// 작업 폴더 · Git ref 정리가 실패하면 다시 본다. 차례를 다 쓰면 다음 서버 시작까지 쉰다.
#[derive(Debug, Clone, Copy, Default)]
pub(crate) struct SettleSweep {
    pub tries: u32,
    pub next_at: u64,
    pub running: bool,
}

/// 마지막 폴더가 사라진 직후에도 ref 정리가 끝나기 전까지는 보관할 수 없다. 오류로 돌아갈 때도 예약을 푼다.
struct CleanupClaim<'a> {
    orch: &'a Orchestration,
    run_id: &'a str,
}

impl Drop for CleanupClaim<'_> {
    fn drop(&mut self) {
        if let Some(slot) = self.orch.lock().runs.get_mut(self.run_id) {
            slot.cleaning = false;
        }
    }
}

/// 첫 차례는 곧바로(서버 시작 · 병합 · 버림 직후), 그 뒤는 이만큼 기다린다.
const SETTLE_RETRY_MS: [u64; 3] = [15_000, 60_000, 300_000];

/// 병합이 확인되거나 사람이 버린 끝난 Run 만. `auto_cleanup_off` 는 작업 폴더와 브랜치에만 적용한다.
pub(super) fn settle_due(r: &Run) -> bool {
    cleanable_state(r.state) && (r.discarded_at.is_some() || super::store::merged_current(r))
}

/// 자동 정리 한 번의 결과 — 수와 까닭 코드만(경로 · 대화 · 토큰은 싣지 않는다). `left` = 지우려다 못 지운 수(다시 볼 것).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct Settled {
    pub removed: usize,
    pub kept: usize,
    pub refs_removed: usize,
    pub refs_failed: usize,
    pub why: Vec<String>,
    pub left: usize,
}

impl Settled {
    /// server.log 한 줄. `retry` = 다음 차례까지 기다릴 ms(없으면 다시 보지 않는다).
    pub(crate) fn log_line(&self, run_id: &str, retry: Option<u64>) -> String {
        let short: String = run_id.chars().take(12).collect();
        let mut out = format!("[orch] auto-cleanup {short} · removed {} · kept {}", self.removed, self.kept);
        if !self.why.is_empty() {
            out.push_str(&format!(" ({})", self.why.join(", ")));
        }
        if self.refs_removed + self.refs_failed > 0 {
            out.push_str(&format!(" · refs removed {} · failed {}", self.refs_removed, self.refs_failed));
        }
        match (self.left, retry) {
            (0, _) => {}
            (_, Some(ms)) => out.push_str(&format!(" · retry in {}s", ms / 1000)),
            (_, None) => out.push_str(" · no more retries"),
        }
        out
    }
}

/// 수만 — 경로는 싣지 않는다.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub(crate) struct Swept {
    pub removed: usize,
    pub kept: usize,
    pub busy: usize,
}

impl Swept {
    pub(crate) fn to_json(self) -> Value {
        json!({ "removed": self.removed, "kept": self.kept, "busy": self.busy })
    }
}

#[derive(Debug, Clone)]
struct Place {
    path: PathBuf,
    role: &'static str,
    /// 검토 자리의 쉬는 상태 — 분리 HEAD 가 이 커밋.
    expect_head: Option<String>,
    busy: bool,
    /// 이름만으로 고른 자리 — 곁 파일에 서버가 만든 소유 줄이 있어야 대상이다.
    needs_record: bool,
}

struct Snap {
    repo: PathBuf,
    wt_dir: PathBuf,
    /// 영속 폴더가 없으면(시험) `None`.
    cwd_root: Option<PathBuf>,
    keep_dirs: Vec<String>,
    places: Vec<Place>,
    /// 검토자 중 자리를 모르는 산 Attempt 가 있으면 참.
    unknown_review_busy: bool,
    verify_busy: bool,
}

enum Verdict {
    Gone,
    Removed,
    Kept(&'static str),
    Busy,
}

fn same(a: &Path, b: &Path) -> bool {
    super::worktree::wt_key(&a.to_string_lossy()) == super::worktree::wt_key(&b.to_string_lossy())
}

/// orphaned 는 영속 상태가 아니라 지금 남은 프로세스로 본다. `idle` 도 자기 worktree 를 쥔다.
fn attempt_alive(state: RunState, a: &Attempt) -> bool {
    if state == RunState::Orphaned {
        super::attempts::leftover_process_alive(a)
    } else {
        a.owns_worktree()
    }
}

fn collect_places(slot: &Slot, data_dir: Option<&Path>) -> Snap {
    let r = &slot.run;
    let wt_dir = PathBuf::from(&r.worktree_dir);
    let orphaned = r.state == RunState::Orphaned;
    // 검증 트리 — orphaned 는 옛 서버의 잡이 닫히며 끝났다(KILL_ON_JOB_CLOSE).
    let verify_busy = !orphaned && (slot.verify_trees > 0 || slot.verify_unconfirmed);
    let (vname, tname) = super::verify::place_names(&r.id);
    let mut places = vec![
        Place { path: wt_dir.join(vname), role: ROLE_VERIFY, expect_head: None, busy: verify_busy, needs_record: true },
        Place { path: wt_dir.join(tname), role: ROLE_TEMP, expect_head: None, busy: verify_busy, needs_record: true },
    ];
    let mut unknown_review_busy = false;
    for a in r.attempts.iter().filter(|a| a.role == AttemptRole::Reviewer) {
        let alive = attempt_alive(r.state, a);
        let Some(of) = &a.review_of else { continue };
        if of.place.is_none() && alive {
            unknown_review_busy = true;
        }
        if let Some(p) = &of.place {
            places.push(Place {
                path: PathBuf::from(p),
                role: ROLE_REVIEW,
                expect_head: Some(of.commit_oid.clone()),
                busy: alive,
                needs_record: false,
            });
        }
        if let Some(c) = &of.cwd {
            places.push(Place { path: PathBuf::from(c), role: ROLE_REVIEW_CWD, expect_head: None, busy: alive, needs_record: false });
        }
    }
    // 남긴 자리(지난 정리)도 다시 본다.
    for p in &r.temp_pending {
        let role = match p.role.as_str() {
            ROLE_VERIFY => ROLE_VERIFY,
            ROLE_REVIEW => ROLE_REVIEW,
            ROLE_REVIEW_CWD => ROLE_REVIEW_CWD,
            _ => ROLE_TEMP,
        };
        let path = PathBuf::from(&p.path);
        if !places.iter().any(|x| same(&x.path, &path)) {
            let by_name = role == ROLE_VERIFY || role == ROLE_TEMP;
            let busy = if by_name { verify_busy } else { unknown_review_busy };
            places.push(Place { path, role, expect_head: None, busy, needs_record: by_name });
        }
    }
    Snap {
        repo: PathBuf::from(&r.repo),
        wt_dir,
        cwd_root: data_dir.map(|d| d.join(&r.id)),
        keep_dirs: r.verify.as_ref().map(|v| v.keep_dirs.clone()).unwrap_or_default(),
        places,
        unknown_review_busy,
        verify_busy,
    }
}

/// 잠금 밖 — 장부에 없는 자리(자리를 적기 전에 멈춘 검토 등)를 더 찾는다. 이름만으로 고른 자리는 곁 파일에 이 Run 의 같은 역할 줄이 있을 때만
/// 남긴다(예상 이름이라는 것만으로 남의 폴더를 지우지 않는다).
fn discover(snap: &mut Snap, run_id: &str, sidecar: Option<&Path>) {
    let mut owned: Vec<(PathBuf, &'static str)> = Vec::new();
    if let Some(side) = sidecar {
        let file = wt::load_sidecar(side);
        for (key, role) in wt::server_places_of(&file, run_id) {
            let role = match role.as_str() {
                ROLE_VERIFY => ROLE_VERIFY,
                ROLE_REVIEW => ROLE_REVIEW,
                ROLE_TEMP => ROLE_TEMP,
                _ => continue,
            };
            let path = PathBuf::from(&key);
            owned.push((path.clone(), role));
            if snap.places.iter().any(|x| same(&x.path, &path)) {
                continue;
            }
            let busy = if role == ROLE_REVIEW { snap.unknown_review_busy } else { snap.verify_busy };
            snap.places.push(Place { path, role, expect_head: None, busy, needs_record: false });
        }
    }
    snap.places.retain(|p| !p.needs_record || owned.iter().any(|(k, r)| *r == p.role && same(k, &p.path)));
    if let Some(root) = &snap.cwd_root {
        if let Ok(rd) = std::fs::read_dir(root) {
            for e in rd.flatten() {
                let name = e.file_name().to_string_lossy().into_owned();
                if !name.starts_with("review-") {
                    continue;
                }
                let path = e.path();
                if snap.places.iter().any(|x| same(&x.path, &path)) {
                    continue;
                }
                snap.places.push(Place {
                    path,
                    role: ROLE_REVIEW_CWD,
                    expect_head: None,
                    busy: snap.unknown_review_busy,
                    needs_record: false,
                });
            }
        }
    }
}

fn git_at<'a>(dir: &'a Path, env: &'a [(std::ffi::OsString, std::ffi::OsString)], hooks: &Path) -> Option<Git<'a>> {
    Git::new(dir, hooks, env, reason::WORKTREE_FAILED).ok()
}

fn common_dir(g: &Git) -> Option<String> {
    let o = g.ok(&["rev-parse", "--path-format=absolute", "--git-common-dir"], &[], None).ok()?;
    Some(wt::comparable(o.trim()))
}

fn is_worktree_of(dir: &Path, repo: &Path) -> bool {
    if !dir.join(".git").is_file() {
        return false;
    }
    let env = child_env(std::env::vars_os());
    let hooks = super::worktree::empty_hooks_dir();
    let (Some(d), Some(r)) = (git_at(dir, &env, &hooks), git_at(repo, &env, &hooks)) else { return false };
    let (a, b) = (common_dir(&d), common_dir(&r));
    a.is_some() && a == b
}

/// 다르면 그 까닭 낱말.
fn rest_mismatch(place: &Place, real: &Path, repo: &Path, keep: &[String]) -> Option<&'static str> {
    match place.role {
        ROLE_TEMP => None,
        ROLE_REVIEW_CWD => match std::fs::read_dir(real) {
            Ok(mut rd) => rd.next().is_some().then_some("changed"),
            Err(_) => Some("unreadable"),
        },
        _ => {
            if !is_worktree_of(real, repo) {
                return Some("not-a-worktree");
            }
            let env = child_env(std::env::vars_os());
            let hooks = super::worktree::empty_hooks_dir();
            let Some(g) = git_at(real, &env, &hooks) else { return Some("unreadable") };
            let Ok(st) = g.ok(&["status", "--porcelain=v2", "--ignored", "-z"], &[], None) else {
                return Some("unreadable");
            };
            let keep: &[String] = if place.role == ROLE_VERIFY { keep } else { &[] };
            if !super::verify::clean_status(&st, keep) {
                return Some("changed");
            }
            if let Some(want) = &place.expect_head {
                let head = g.ok(&["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], &[], None).ok();
                if head.as_deref().map(str::trim) != Some(want.as_str()) {
                    return Some("changed");
                }
            }
            None
        }
    }
}

/// **링크 · 정션을 링크만 먼저 걷는다** — worktree 는 `git worktree remove --force`, 그 밖은 링크를 따라가지 않는 재귀 삭제.
fn remove_place(place: &Place, real: &Path, repo: &Path) -> Result<(), String> {
    match place.role {
        ROLE_VERIFY | ROLE_REVIEW if is_worktree_of(real, repo) => {
            if super::worktree::in_use_inside(real) {
                return Err("a program is still using a file in the folder".to_string());
            }
            let unlinked = super::worktree::unlink_links(real, &[])?;
            let env = child_env(std::env::vars_os());
            let hooks = super::worktree::empty_hooks_dir();
            let r = match git_at(repo, &env, &hooks) {
                Some(g) => g.ok(&["worktree", "remove", "--force", &real.to_string_lossy()], &[], None).map(|_| ()).map_err(|e| e.message),
                None => Err("git was not found".to_string()),
            };
            if let Err(e) = r {
                let left = super::worktree::relink(&unlinked);
                if !left.is_empty() {
                    log::line(format!("orchestration — {} link(s) could not be restored after a failed removal", left.len()));
                }
                return Err(e);
            }
            // 링크를 따라가지 않는다.
            if std::fs::symlink_metadata(real).is_ok() {
                super::verify::remove_no_follow(real)?;
            }
            Ok(())
        }
        _ => super::verify::remove_no_follow(real),
    }
}

/// 검토 cwd 는 서버 데이터의 그 Run 폴더, 나머지는 Run 자리 안이어야 한다.
fn inside_root(place: &Place, snap: &Snap) -> bool {
    match place.role {
        ROLE_REVIEW_CWD => snap.cwd_root.as_deref().is_some_and(|root| super::worktree::inside(root, &place.path)),
        _ => super::worktree::inside(&snap.wt_dir, &place.path),
    }
}

/// `root` 아래가 아니면(닿지 못하면) 참(보수적). `path` 자신은 보지 않는다(부르는 쪽이 따로 본다).
fn linked_between(root: &Path, path: &Path) -> bool {
    let mut roots = vec![wt::comparable(&root.to_string_lossy())];
    if let Some(r) = super::worktree::real_path(root) {
        roots.push(wt::comparable(&r.to_string_lossy()));
    }
    let mut cur = path.parent();
    while let Some(c) = cur {
        if roots.contains(&wt::comparable(&c.to_string_lossy())) {
            return false;
        }
        if std::fs::symlink_metadata(c).is_ok_and(|m| m.file_type().is_symlink()) {
            return true;
        }
        cur = c.parent();
    }
    true
}

/// `force` 면 쉬는 상태 비교만 건너뛴다(사람의 [그래도 지우기]).
fn judge(place: &Place, snap: &Snap, force: bool) -> Verdict {
    let Ok(md) = std::fs::symlink_metadata(&place.path) else {
        return Verdict::Gone;
    };
    // 뿌리와 자리 사이의 구성요소가 링크면 손대지 않는다(실제 대상이 뿌리 안이어도 우리가 만든 모양이 아니다). 자리 자신이 링크면 링크만 걷는다.
    let root = match place.role {
        ROLE_REVIEW_CWD => snap.cwd_root.as_deref(),
        _ => Some(snap.wt_dir.as_path()),
    };
    if root.is_none_or(|r| linked_between(r, &place.path)) {
        log::line("orchestration — a server temp folder path goes through a link — left alone");
        return Verdict::Kept("outside");
    }
    if place.busy {
        return Verdict::Busy;
    }
    if md.file_type().is_symlink() {
        return match std::fs::remove_dir(&place.path).or_else(|_| std::fs::remove_file(&place.path)) {
            Ok(()) => Verdict::Removed,
            Err(e) => {
                log::line(format!("orchestration — a linked server temp folder could not be unlinked: {e}"));
                Verdict::Kept("remove-failed")
            }
        };
    }
    if !inside_root(place, snap) {
        // 우리 자리가 아니다 — 손대지 않고 남긴 목록에도 싣지 않는다.
        log::line("orchestration — a server temp folder record points outside its root — left alone");
        return Verdict::Kept("outside");
    }
    let Some(real) = super::worktree::real_path(&place.path) else { return Verdict::Kept("unreadable") };
    if !force {
        if let Some(why) = rest_mismatch(place, &real, &snap.repo, &snap.keep_dirs) {
            return Verdict::Kept(why);
        }
    }
    match remove_place(place, &real, &snap.repo) {
        Ok(()) => Verdict::Removed,
        Err(e) => {
            log::line(format!("orchestration — a server temp folder could not be removed: {e}"));
            Verdict::Kept("remove-failed")
        }
    }
}

fn ref_sig(run: &Run) -> (usize, usize) {
    (
        run.jobs.iter().filter(|j| !j.phase.live()).count(),
        run.tasks.iter().filter(|t| t.state.terminal()).count(),
    )
}

#[derive(Debug, Clone)]
struct WtRow {
    path: String,
    attempt_id: String,
    task_id: String,
    task_title: String,
    task_state: TaskState,
    branch: Option<String>,
    exists: bool,
    in_use: bool,
    shared: bool,
    integrated: bool,
    /// 보존 ref 가 속한 작업과 보고 커밋. 공유 자리에서는 `fill_git` 이 실제 브랜치 끝과 맞는 쌍만 남긴다.
    integrated_reports: Vec<(String, String)>,
    dirty: Option<bool>,
    run_ended: bool,
    /// 미리 보기만 — [정리](브랜치도 지우기 켬)가 이 줄의 브랜치를 지울지(`branch_fates`). 창의 발 문구가 센다.
    branch_deletes: bool,
}

impl WtRow {
    fn head(&self) -> Option<String> {
        wt::run_git(Path::new(&self.path), &["rev-parse", "--verify", "HEAD"], wt::GIT_TIMEOUT)
            .ok()
            .filter(|s| s.ok)
            .map(|s| s.stdout.trim().to_string())
    }

    fn blocker(&self) -> Option<&'static str> {
        if !self.exists {
            return Some("missing");
        }
        if self.in_use {
            return Some("in-use");
        }
        match self.dirty {
            Some(false) => {}
            Some(true) => return Some("dirty"),
            None => return Some("unreadable"),
        }
        // 끝난 Run 의 열린 Task 는 막지 않고 사람이 고른다(기본 해제). 진행 중 Run 은 열린 Task 를 막는다.
        let decided =
            self.run_ended || self.integrated || self.task_state.terminal() || self.task_state == TaskState::Conflict;
        (!decided).then_some("task-open")
    }

    fn to_json(&self) -> Value {
        let blocker = self.blocker();
        json!({
            "path": self.path,
            "attemptId": self.attempt_id,
            "taskId": self.task_id,
            "taskTitle": self.task_title,
            "taskState": self.task_state,
            "branch": self.branch,
            "exists": self.exists,
            "inUse": self.in_use,
            "dirty": self.dirty,
            "integrated": self.integrated,
            "branchDeletes": self.branch_deletes,
            "eligible": blocker.is_none(),
            "blocker": blocker,
            // 통합된 Task 의 것만 기본 체크.
            "defaultChecked": blocker.is_none() && self.integrated,
        })
    }
}

/// 잠금 안 — 경로 하나에 한 줄(이어 쓴 Attempt 들은 묶는다). git 상태는 잠금 밖에서 채운다.
fn worktree_rows(slot: &Slot) -> Vec<WtRow> {
    let r = &slot.run;
    let mut out: Vec<WtRow> = Vec::new();
    for a in r.attempts.iter().filter(|a| a.role != AttemptRole::Reviewer) {
        let Some(path) = a.worktree.clone() else { continue };
        let key = super::worktree::wt_key(&path);
        let task = r.task(&a.task_id);
        let art = r.valid_artifact(&a.task_id).filter(|art| art.attempt_id == a.id);
        let integrated = art.is_some();
        let integrated_report = art.filter(|art| art.integration_commit.is_some()).map(|art| (a.task_id.clone(), art.commit_oid.clone()));
        let alive = attempt_alive(r.state, a);
        if let Some(row) = out.iter_mut().find(|x| super::worktree::wt_key(&x.path) == key) {
            row.in_use |= alive;
            // 공유 폴더는 한 작업만 수락돼도 다른 작업의 결과가 남아 있을 수 있다. 자동 정리는 모두 수락된 뒤에만.
            row.integrated = if row.shared { row.integrated && integrated } else { row.integrated || integrated };
            row.integrated_reports.extend(integrated_report);
            continue;
        }
        out.push(WtRow {
            path,
            attempt_id: a.id.clone(),
            task_id: a.task_id.clone(),
            task_title: task.map(|t| t.title.clone()).unwrap_or_default(),
            task_state: task.map(|t| t.state).unwrap_or(TaskState::Cancelled),
            branch: a.branch.clone(),
            exists: false,
            in_use: alive,
            shared: a.workspace == WorkspaceMode::Shared,
            integrated,
            integrated_reports: integrated_report.into_iter().collect(),
            dirty: None,
            run_ended: cleanable_state(r.state),
            branch_deletes: false,
        });
    }
    out
}

/// 잠금 밖 — 미커밋 변경은 추적 안 된 파일 포함 · 무시 파일 제외.
fn fill_git(rows: &mut [WtRow]) {
    for row in rows.iter_mut() {
        row.exists = Path::new(&row.path).is_dir();
        if !row.exists {
            continue;
        }
        if row.shared {
            // 공유 폴더는 띄운 순서와 커밋 순서가 다를 수 있다. 끝을 못 읽으면 unreadable 로 남기고 다시 본다.
            let Some(head) = row.head() else {
                row.integrated_reports.clear();
                continue;
            };
            row.integrated_reports.retain(|(_, oid)| *oid == head);
            row.integrated &= !row.integrated_reports.is_empty();
        }
        row.dirty = wt::run_git(Path::new(&row.path), &["status", "--porcelain"], wt::GIT_TIMEOUT)
            .ok()
            .filter(|s| s.ok)
            .map(|s| !s.stdout.trim().is_empty());
    }
}

/// `refs/aynx/orch/<run16>/<종류>[/…]`.
fn ref_kind(prefix: &str, name: &str) -> String {
    name.strip_prefix(prefix).unwrap_or(name).split('/').next().unwrap_or_default().to_string()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct RefRow {
    name: String,
    kind: String,
    oid: String,
    eligible: bool,
    blocker: Option<&'static str>,
    default_checked: bool,
}

impl Orchestration {
    pub(crate) fn set_sidecar(&self, path: Option<PathBuf>) {
        *self.sidecar.write().unwrap_or_else(|e| e.into_inner()) = path;
    }

    pub(crate) fn sidecar(&self) -> Option<PathBuf> {
        self.sidecar.read().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// 따로 스레드에서 정리한다(자기 참조가 없으면 — 시험 — 이 자리에서).
    pub(super) fn cleanup_tick(&self) {
        let now = self.now();
        let (refs_due, temps_due, settle_due_ids) = {
            let mut g = self.lock();
            let mut refs_due = Vec::new();
            let mut temps_due = Vec::new();
            let mut settle_ids = Vec::new();
            for (id, slot) in g.runs.iter_mut() {
                let st = slot.settle;
                let settled = settle_due(&slot.run);
                // 병합 직후 정리가 끝난 뒤의 차례가 남은 것만 본다.
                if settled && !st.running && st.tries <= SETTLE_RETRY_MS.len() as u32 && now >= st.next_at && !slot.merging && !slot.cleaning && !slot.archiving {
                    slot.settle.running = true;
                    settle_ids.push(id.clone());
                }
                if !settled && slot.run.integration.is_some() {
                    let sig = ref_sig(&slot.run);
                    if slot.ref_sig != Some(sig) {
                        slot.ref_sig = Some(sig);
                        refs_due.push(id.clone());
                    }
                }
                if !slot.temp_swept && !slot.sweeping && cleanable_state(slot.run.state) {
                    slot.temp_swept = true;
                    temps_due.push(id.clone());
                }
            }
            (refs_due, temps_due, settle_ids)
        };
        if refs_due.is_empty() && temps_due.is_empty() && settle_due_ids.is_empty() {
            return;
        }
        let work = move |o: &Orchestration| {
            for id in &refs_due {
                o.reclaim_refs(id);
            }
            for id in &settle_due_ids {
                let swept = o.settle_sweep(id);
                let left = swept.as_ref().map_or(0, |s| s.left);
                let mut retry = None;
                {
                    let mut g = o.lock();
                    if let Some(slot) = g.runs.get_mut(id) {
                        let st = &mut slot.settle;
                        st.running = false;
                        st.tries = if left == 0 { u32::MAX } else { st.tries + 1 };
                        if let Some(wait) = SETTLE_RETRY_MS.get(st.tries.wrapping_sub(1) as usize) {
                            st.next_at = o.now() + wait;
                            retry = Some(*wait);
                        }
                    }
                }
                if let Some(s) = swept {
                    log::line(s.log_line(id, retry));
                }
            }
            for id in &temps_due {
                let s = o.sweep_temps(id);
                if s != Swept::default() {
                    log::line(format!(
                        "orchestration — {id}: server temp folders removed {}, kept {}, busy {}",
                        s.removed, s.kept, s.busy
                    ));
                }
            }
        };
        let me = self.me.read().unwrap_or_else(|e| e.into_inner()).upgrade();
        if let Some(me) = me {
            if std::thread::Builder::new()
                .name("orchestration-cleanup".into())
                .spawn(move || work(me.as_ref()))
                .is_ok()
            {
                return;
            }
            // 표시는 되돌리지 않는다 — 재시작이 다시 정리한다.
            return;
        }
        work(self);
    }

    /// 새 Job 의 후보 ref 는 이름이 달라 건드리지 않는다. 블로킹(git). 지운 수.
    pub(crate) fn reclaim_refs(&self, run_id: &str) -> usize {
        let Some(git) = self.integrator() else { return 0 };
        let (repo, base, ended_jobs, conflict_tasks, gen, state) = {
            let g = self.lock();
            let Some(s) = g.runs.get(run_id) else { return 0 };
            if s.run.integration.is_none() || settle_due(&s.run) {
                return 0;
            }
            let ended: HashSet<&str> = s.run.tasks.iter().filter(|t| t.state.terminal()).map(|t| t.id.as_str()).collect();
            let mut tasks: Vec<String> = s
                .run
                .jobs
                .iter()
                .filter(|j| j.phase == JobPhase::Conflict && ended.contains(j.task_id.as_str()))
                .map(|j| j.task_id.clone())
                .collect();
            tasks.sort();
            tasks.dedup();
            let ended_jobs: Vec<(String, Option<String>)> =
                s.run.jobs.iter().filter(|j| !j.phase.live()).map(|j| (j.job_id.clone(), j.candidate.clone())).collect();
            (PathBuf::from(&s.run.repo), run_base(&s.run), ended_jobs, tasks, s.run.gen, s.run.state)
        };
        let mut dels: Vec<(String, String)> = Vec::new();
        if !ended_jobs.is_empty() {
            let prefix = refs::candidate_prefix(&base);
            for (name, oid) in git.list_refs(&repo, &prefix).unwrap_or_default() {
                let job = name.strip_prefix(&prefix).unwrap_or_default();
                match ended_jobs.iter().find(|(j, _)| refs::short(j) == job) {
                    // 후보를 적기 전에 끝났으면 지금 OID 로 — 끝난 Job 은 다시 쓰지 않는다.
                    Some((_, Some(c))) if *c != oid => {}
                    Some(_) => dels.push((name, oid)),
                    None => {}
                }
            }
        }
        for name in conflict_tasks.iter().map(|t| refs::conflict(&base, t)) {
            if let Ok(Some(old)) = git.read_ref(&repo, &name) {
                dels.push((name, old));
            }
        }
        let mut n = 0;
        for (name, old) in dels {
            if matches!(git.update_refs(&repo, &[RefOp::Delete { name, old }]), Ok(TxOutcome::Committed)) {
                n += 1;
            }
        }
        if n > 0 {
            self.audit(
                "refs_reclaimed",
                run_id,
                OrchestrationAudit {
                    gen,
                    actor: Actor::Server.as_str().into(),
                    run_state: Some(state.as_str().into()),
                    cleaned: Some(n as u32),
                    ..Default::default()
                },
            );
        }
        n
    }

    /// 끝난 Run · orphaned 만. 지난번 남긴 목록은 이번 판정으로 갈아 끼운다. 블로킹(git · 디스크).
    pub(crate) fn sweep_temps(&self, run_id: &str) -> Swept {
        let data_dir = self.dir.clone();
        let mut snap = {
            let mut g = self.lock();
            let Some(slot) = g.runs.get_mut(run_id) else { return Swept::default() };
            if !cleanable_state(slot.run.state) || slot.sweeping || slot.archiving {
                return Swept::default();
            }
            slot.sweeping = true;
            collect_places(slot, data_dir.as_deref())
        };
        discover(&mut snap, run_id, self.sidecar().as_deref());
        let sidecar = self.sidecar();
        let mut out = Swept::default();
        let mut kept: Vec<(PathBuf, &'static str, &'static str)> = Vec::new();
        for place in &snap.places {
            match judge(place, &snap, false) {
                Verdict::Gone => forget(sidecar.as_deref(), &place.path),
                Verdict::Removed => {
                    out.removed += 1;
                    forget(sidecar.as_deref(), &place.path);
                }
                Verdict::Kept("outside") => {}
                Verdict::Kept(why) => {
                    out.kept += 1;
                    kept.push((place.path.clone(), place.role, why));
                }
                Verdict::Busy => {
                    out.busy += 1;
                    kept.push((place.path.clone(), place.role, "in-use"));
                }
            }
        }
        // 비었을 때만 걷힌다(`remove_dir` 는 빈 폴더만).
        if let Some(root) = &snap.cwd_root {
            let _ = std::fs::remove_dir(root);
        }
        self.record_sweep(run_id, out, kept, "server_temp_cleaned", Actor::Server);
        out
    }

    fn record_sweep(&self, run_id: &str, out: Swept, kept: Vec<(PathBuf, &'static str, &'static str)>, event: &str, actor: Actor) {
        let now = self.now();
        let detail = {
            let mut g = self.lock();
            let Some(slot) = g.runs.get_mut(run_id) else { return };
            slot.sweeping = false;
            let before: Vec<String> = slot.run.temp_pending.iter().map(|p| super::worktree::wt_key(&p.path)).collect();
            let pending: Vec<TempPending> = kept
                .iter()
                .map(|(p, role, why)| TempPending {
                    path: p.to_string_lossy().into_owned(),
                    role: (*role).to_string(),
                    why: (*why).to_string(),
                    at: now,
                })
                .collect();
            let fresh = pending.iter().filter(|p| !before.contains(&super::worktree::wt_key(&p.path))).count();
            let changed = out.removed > 0 || slot.run.temp_pending != pending;
            slot.run.temp_pending = pending;
            if !changed {
                return;
            }
            let ended = matches!(slot.run.state, RunState::Done | RunState::Stopped);
            slot.run.bump(now, actor, event, None, &format!("removed {} · kept {}", out.removed, out.kept + out.busy));
            if fresh > 0 {
                if ended && slot.run.hold.is_none() {
                    // 끝난 Run 의 보류는 표시만.
                    set_hold(slot, HoldReason::CleanupPending, None, now);
                }
                self.raise(slot, "cleanup-pending", None, Some(&fresh.to_string()));
            }
            if slot.run.temp_pending.is_empty() && slot.run.hold.as_ref().is_some_and(|h| h.reason == HoldReason::CleanupPending) {
                slot.run.hold = None;
            }
            if slot.run.state == RunState::Orphaned {
                self.save_orphaned(&g, run_id);
            } else {
                self.after_change(&g, run_id);
            }
            let s = g.runs.get(run_id).map(|s| (s.run.gen, s.run.state));
            let (gen, state) = s.unwrap_or((0, RunState::Orphaned));
            OrchestrationAudit {
                gen,
                actor: actor.as_str().into(),
                run_state: Some(state.as_str().into()),
                cleaned: Some(out.removed as u32),
                kept: Some((out.kept + out.busy) as u32),
                ..Default::default()
            }
        };
        self.audit(event, run_id, detail);
    }

    /// 남긴 목록에 있는 자리만 — 쉬는 상태 비교만 건너뛰고 소유 · 실제 경로 · 프로세스 0 · 링크 먼저 걷기는 그대로. 블로킹.
    pub(crate) fn discard_temp(&self, run_id: &str, path: &str) -> Result<Value, OrchError> {
        let data_dir = self.dir.clone();
        let mut snap = {
            let mut g = self.lock();
            let slot = g.runs.get_mut(run_id).ok_or_else(not_found_run)?;
            if !cleanable_state(slot.run.state) {
                return Err(OrchError::new(reason::NOT_CLEANABLE, "server temp folders are removed only after the run ended"));
            }
            if slot.sweeping {
                return Err(OrchError::new(reason::INVALID_STATE, "a cleanup of this run is running — try again in a moment"));
            }
            let want = super::worktree::wt_key(path);
            if !slot.run.temp_pending.iter().any(|p| super::worktree::wt_key(&p.path) == want) {
                return Err(OrchError::new(reason::NOT_CLEANABLE, "that folder is not a kept server temp folder of this run"));
            }
            slot.sweeping = true;
            collect_places(slot, data_dir.as_deref())
        };
        discover(&mut snap, run_id, self.sidecar().as_deref());
        let want = super::worktree::wt_key(path);
        let place = snap.places.iter().find(|p| super::worktree::wt_key(&p.path.to_string_lossy()) == want).cloned();
        let sidecar = self.sidecar();
        let verdict = match &place {
            Some(p) => judge(p, &snap, true),
            None => Verdict::Kept("outside"),
        };
        let (kept_rest, now_kept): (Vec<TempPending>, Option<&'static str>) = {
            let g = self.lock();
            let rest = g
                .runs
                .get(run_id)
                .map(|s| s.run.temp_pending.iter().filter(|p| super::worktree::wt_key(&p.path) != want).cloned().collect())
                .unwrap_or_default();
            let k = match &verdict {
                Verdict::Kept(w) => Some(*w),
                Verdict::Busy => Some("in-use"),
                _ => None,
            };
            (rest, k)
        };
        let mut out = Swept::default();
        let mut kept: Vec<(PathBuf, &'static str, &'static str)> = Vec::new();
        for p in &kept_rest {
            let role = match p.role.as_str() {
                ROLE_VERIFY => ROLE_VERIFY,
                ROLE_REVIEW => ROLE_REVIEW,
                ROLE_REVIEW_CWD => ROLE_REVIEW_CWD,
                _ => ROLE_TEMP,
            };
            let why = match p.why.as_str() {
                "changed" => "changed",
                "in-use" => "in-use",
                "remove-failed" => "remove-failed",
                "not-a-worktree" => "not-a-worktree",
                _ => "unreadable",
            };
            kept.push((PathBuf::from(&p.path), role, why));
        }
        match (&verdict, &place) {
            (Verdict::Removed | Verdict::Gone, Some(p)) => {
                out.removed += usize::from(matches!(verdict, Verdict::Removed));
                forget(sidecar.as_deref(), &p.path);
            }
            (_, Some(p)) => {
                out.kept += 1;
                kept.push((p.path.clone(), p.role, now_kept.unwrap_or("remove-failed")));
            }
            (_, None) => {}
        }
        out.kept += kept_rest.len();
        self.record_sweep(run_id, out, kept, "server_temp_discarded", Actor::Human);
        match verdict {
            Verdict::Removed | Verdict::Gone => Ok(json!({ "path": path, "removed": true })),
            Verdict::Busy => Err(OrchError::new(reason::CLEANUP_PENDING, "a process may still be using that folder")),
            Verdict::Kept(why) => Err(OrchError::new(reason::CLEANUP_PENDING, format!("the folder was not removed ({why})"))),
        }
    }

    /// 끝난 Run · orphaned 만. 블로킹(git 읽기).
    pub(crate) fn cleanup_preview(&self, run_id: &str) -> Result<Value, OrchError> {
        let (mut rows, repo, integ, pending, state, settled) = {
            let g = self.lock();
            let s = g.runs.get(run_id).ok_or_else(not_found_run)?;
            if !cleanable_state(s.run.state) {
                return Err(OrchError::new(reason::NOT_CLEANABLE, "cleanup is available after the run ended"));
            }
            (worktree_rows(s), PathBuf::from(&s.run.repo), s.run.integration.clone(), s.run.temp_pending.clone(), s.run.state, settle_due(&s.run))
        };
        fill_git(&mut rows);
        self.branch_fates(run_id, &repo, integ.as_ref(), &mut rows);
        let refs_view = match &integ {
            Some(i) => self.ref_rows(run_id, &repo, i, settled)?,
            None => Vec::new(),
        };
        Ok(json!({
            "runId": run_id,
            "state": state,
            "worktrees": rows.iter().map(WtRow::to_json).collect::<Vec<_>>(),
            "refs": refs_view,
            "tempPending": pending,
            "exportBranch": integ.as_ref().map(|i| i.export_branch.clone()),
        }))
    }

    /// 남은 작업 폴더의 브랜치를 [정리]가 지울지 — 지우기(`cleanup_run_by`)와 같은 판정(보존 ref 를 같은 정리에서 지우는 경우는 보지 않는다). 블로킹.
    fn branch_fates(&self, run_id: &str, repo: &Path, integ: Option<&Integration>, rows: &mut [WtRow]) {
        let base = refs::base_of(run_id, integ.map_or("", |i| i.work_ref.as_str()));
        let hand = self.integrator();
        let mut asks: Vec<(usize, (String, Option<String>))> = Vec::new();
        for (i, row) in rows.iter().enumerate() {
            let Some(b) = row.branch.clone().filter(|_| row.exists) else { continue };
            let preserved = row.integrated_reports.last().and_then(|(task_id, oid)| {
                let held = hand.as_ref()?.read_ref(repo, &refs::accepted(&base, task_id)).ok().flatten()?;
                (&held == oid).then_some(held)
            });
            asks.push((i, (b, preserved)));
        }
        if asks.is_empty() {
            return;
        }
        let pairs: Vec<(String, Option<String>)> = asks.iter().map(|(_, p)| p.clone()).collect();
        for ((i, _), del) in asks.iter().zip(super::worktree::branches_deletable(repo, &pairs)) {
            rows[*i].branch_deletes = del;
        }
    }

    /// 지워진 작업 폴더는 장부에 경로가 남아 있어도 빼고, 브랜치 판정에 쓸 수 있는 보고만 지킨다.
    /// 잠긴 폴더도 포함해야 하므로 git status 나 [정리]의 선택 가능 여부는 보지 않는다.
    fn guarded_refs(&self, run_id: &str, repo: &Path, base: &refs::Base) -> Result<HashMap<String, String>, OrchError> {
        let rows = {
            let g = self.lock();
            worktree_rows(g.runs.get(run_id).ok_or_else(not_found_run)?)
        };
        let mut guards = HashMap::new();
        for mut row in rows {
            if !row.integrated || row.integrated_reports.is_empty() || !Path::new(&row.path).is_dir() {
                continue;
            }
            // .git 파일이 잠겼어도 공용 저장소에서 작업 브랜치의 끝을 읽을 수 있다.
            if row.shared {
                let head = row.branch.as_ref().and_then(|b| {
                    self.integrator()?.read_ref(repo, &format!("refs/heads/{b}")).ok().flatten()
                }).or_else(|| row.head());
                if let Some(head) = head {
                    row.integrated_reports.retain(|(_, oid)| *oid == head);
                }
            }
            if let Some((task, oid)) = row.integrated_reports.pop() {
                guards.insert(refs::accepted(base, &task), oid);
            }
        }
        Ok(guards)
    }

    fn ref_rows(&self, run_id: &str, repo: &Path, integ: &Integration, settled: bool) -> Result<Vec<RefRow>, OrchError> {
        let git = self
            .integrator()
            .ok_or_else(|| OrchError::new(reason::INTEGRATION_FAILED, "this server has no integration git"))?;
        // 개명 전에 선 Run 이면 그 옛 뿌리의 머리를 훑는다([`refs::base_of`]) — 옛 Run 파일 호환.
        let base = refs::base_of(run_id, &integ.work_ref);
        let prefix = base.as_str();
        let listed = git
            .list_refs(repo, prefix)
            .map_err(|e| OrchError::new(reason::GIT_FAILED, e.chars().take(240).collect::<String>()))?;
        // 버리기는 내보내지 않은 결과도 버린다는 선택이다. 일반 [정리]만 내보낸 머리를 확인한다.
        let guards = if settled && listed.iter().any(|(n, _)| n.strip_prefix(prefix).is_some_and(|s| s.starts_with("accepted/"))) {
            self.guarded_refs(run_id, repo, &base)?
        } else {
            HashMap::new()
        };
        let mut out = Vec::new();
        for (name, oid) in listed {
            let kind = ref_kind(prefix, &name);
            let blocker = match kind.as_str() {
                "accepted" if guards.get(&name) == Some(&oid) => Some("worktree-left"),
                "int" if !settled && oid != integ.base_commit => match git.read_ref(repo, &format!("refs/heads/{}", integ.export_branch)).ok().flatten() {
                    Some(b) if git.is_ancestor(repo, &oid, &b).unwrap_or(false) => None,
                    Some(_) => Some("export-behind"),
                    None => Some("not-exported"),
                },
                _ => None,
            };
            let eligible = blocker.is_none();
            let default_checked = eligible && (settled || matches!(kind.as_str(), "candidate" | "conflict"));
            out.push(RefRow { name, kind, oid, blocker, eligible, default_checked });
        }
        Ok(out)
    }

    /// 일반 [정리]는 고른 ref 만, 병합 · 버리기 뒤에는 남은 폴더를 지키지 않는 ref 전부를 회수한다.
    fn delete_refs(
        &self,
        run_id: &str,
        repo: &Path,
        integ: &Integration,
        names: &[String],
        settled: bool,
        failed: &mut Vec<Value>,
    ) -> Result<Vec<String>, OrchError> {
        let rows = self.ref_rows(run_id, repo, integ, settled)?;
        if !settled {
            for name in names {
                let blocker = match rows.iter().find(|r| r.name == *name) {
                    Some(r) => r.blocker,
                    None => Some(reason::NOT_CLEANABLE),
                };
                if let Some(why) = blocker {
                    failed.push(json!({ "ref": name, "reason": why }));
                }
            }
        }
        let mut deletes = Vec::new();
        for row in rows.into_iter().filter(|r| r.eligible && (settled || names.contains(&r.name))) {
            if hex40(&row.oid) {
                deletes.push(RefOp::Delete { name: row.name, old: row.oid });
            } else {
                failed.push(json!({ "ref": row.name, "reason": reason::GIT_FAILED }));
            }
        }
        if deletes.is_empty() {
            return Ok(Vec::new());
        }
        // 서버가 ref 삭제 직후 멈춰도 recover_jobs 가 통합 ref 의 부재를 설명할 수 있게 한다.
        if settled {
            let wait = {
                let g = self.lock();
                let slot = g.runs.get(run_id).ok_or_else(not_found_run)?;
                if slot.archiving || !settle_due(&slot.run) {
                    return Err(OrchError::new(reason::NOT_CLEANABLE, "the run changed during cleanup"));
                }
                self.save_cleanup_confirmed(&g, run_id)
            };
            wait.wait().map_err(|e| OrchError::new("persist-failed", e))?;
        }
        let git = self.integrator().ok_or_else(|| OrchError::new(reason::INTEGRATION_FAILED, "this server has no integration git"))?;
        // 먼저 한 트랜잭션으로 시도한다. 한 ref 의 잠금 · OID 변경 때문에 나머지까지 남지 않게 실패한 묶음만 나눠 본다.
        let mut done = Vec::new();
        let mut batches = vec![deletes.as_slice()];
        while let Some(batch) = batches.pop() {
            let committed = matches!(git.update_refs(repo, batch), Ok(TxOutcome::Committed));
            if !committed && batch.len() > 1 {
                let (left, right) = batch.split_at(batch.len() / 2);
                batches.extend([right, left]);
                continue;
            }
            for op in batch {
                if let RefOp::Delete { name, .. } = op {
                    if committed {
                        done.push(name.clone());
                    } else {
                        failed.push(json!({ "ref": name, "reason": reason::GIT_FAILED }));
                    }
                }
            }
        }
        Ok(done)
    }

    #[cfg(test)]
    pub(crate) fn cleanup_run(
        &self,
        run_id: &str,
        worktrees: &[String],
        ref_names: &[String],
        delete_branches: bool,
    ) -> Result<Value, OrchError> {
        self.cleanup_run_by(run_id, worktrees, ref_names, delete_branches, Actor::Human, false)
    }

    /// 고른 줄을 지금 다시 판정한다(지울 수 없으면 그 줄만 거절 · ref 는 CAS). 브랜치는 병합이 확인됐거나 끝이 보존 ref 가 지키는 통합된
    /// 보고 커밋일 때만 지운다(못 지우면 남기고 까닭을 싣는다 — 실패 아님). 블로킹.
    /// `discard` = 사람의 [스웜 버리기] — 지우기가 일부 실패해도 버림을 기록한다. 자동 병합 · 재시도는 서버가 실행한다.
    pub(crate) fn cleanup_run_by(
        &self,
        run_id: &str,
        worktrees: &[String],
        ref_names: &[String],
        delete_branches: bool,
        actor: Actor,
        discard: bool,
    ) -> Result<Value, OrchError> {
        let (repo, integ, gen, state, wt_dir, settled) = {
            let mut g = self.lock();
            let s = g.runs.get_mut(run_id).ok_or_else(not_found_run)?;
            if !cleanable_state(s.run.state) {
                return Err(OrchError::new(reason::NOT_CLEANABLE, "cleanup is available after the run ended"));
            }
            if s.archiving {
                return Err(OrchError::new(reason::INVALID_STATE, "this album is being archived"));
            }
            if s.cleaning {
                return Err(OrchError::new(reason::INVALID_STATE, "a cleanup of this album is running"));
            }
            s.cleaning = true;
            (PathBuf::from(&s.run.repo), s.run.integration.clone(), s.run.gen, s.run.state, s.run.worktree_dir.clone(), discard || settle_due(&s.run))
        };
        let _claim = CleanupClaim { orch: self, run_id };
        // 버리기 창에서 통합된 · 지울 수 있는 폴더를 하나라도 뺐으면 자동 정리도 작업 폴더를 남긴다.
        let left_out = discard && {
            let mut all = {
                let g = self.lock();
                g.runs.get(run_id).map(worktree_rows).unwrap_or_default()
            };
            fill_git(&mut all);
            let picked: HashSet<String> = worktrees.iter().map(|p| super::worktree::wt_key(p)).collect();
            all.iter().any(|r| r.blocker().is_none() && r.integrated && !picked.contains(&super::worktree::wt_key(&r.path)))
        };
        let temps = if settled && !discard && worktrees.is_empty() { Swept::default() } else { self.sweep_temps(run_id) };
        let sidecar = self.sidecar();
        let mut done_wt: Vec<Value> = Vec::new();
        let mut failed: Vec<Value> = Vec::new();
        for path in worktrees {
            let mut rows = {
                let g = self.lock();
                let s = g.runs.get(run_id).ok_or_else(not_found_run)?;
                let want = super::worktree::wt_key(path);
                worktree_rows(s).into_iter().filter(|r| super::worktree::wt_key(&r.path) == want).collect::<Vec<_>>()
            };
            fill_git(&mut rows);
            let Some(row) = rows.into_iter().next() else {
                failed.push(json!({ "path": path, "reason": reason::NOT_CLEANABLE }));
                continue;
            };
            if let Some(b) = row.blocker() {
                failed.push(json!({ "path": path, "reason": b }));
                continue;
            }
            let key = match self.begin_worktree_removal(run_id, &row.path) {
                Ok(k) => k,
                Err(e) => {
                    failed.push(json!({ "path": path, "reason": e.code }));
                    continue;
                }
            };
            // 통합은 squash 라 작업자 브랜치는 통합 ref 의 조상이 될 수 없다 — 끝이 이 Run 이 통합한 보고 커밋이고 보존 ref 가 지키면 지운다.
            // 일반 [정리]는 같은 선택에서 보존 ref 도 지우면 브랜치를 남긴다. 병합 · 버리기는 브랜치를 확인한 뒤 별도로 ref 를 회수한다.
            let base = refs::base_of(run_id, integ.as_ref().map_or("", |i| i.work_ref.as_str()));
            let preserve = row.integrated_reports.last().map(|(task_id, oid)| (refs::accepted(&base, task_id), oid));
            let preserve_dropped = !settled && preserve.as_ref().is_some_and(|(name, _)| ref_names.contains(name));
            let preserved = preserve.filter(|_| delete_branches && !preserve_dropped).and_then(|(name, oid)| {
                self.integrator()?.read_ref(&repo, &name).ok().flatten().filter(|held| held == oid)
            });
            let rule = if delete_branches {
                super::worktree::BranchRule::Lenient { preserved: preserved.as_deref() }
            } else {
                super::worktree::BranchRule::Keep
            };
            // 곁 기록 줄이 빠진 worktree 도 장부 근거로 지운다(`LedgerClaim`).
            let ledger = super::worktree::LedgerClaim { worktree_dir: &wt_dir, branch: row.branch.as_deref() };
            let r = super::worktree::remove_with(&repo, &row.path, rule, run_id, sidecar.as_deref(), Some(ledger));
            if r.is_ok() {
                self.note_worktree_removed(run_id, &row.path, actor);
            }
            self.end_worktree_claim(run_id, &key);
            match r {
                Ok(mut removed) => {
                    if removed.branch_kept == Some("unmerged") && preserve_dropped {
                        removed.branch_kept = Some("preserve-ref-removed");
                    }
                    done_wt.push(removed.to_json(&row.path))
                }
                Err(e) => failed.push(json!({ "path": path, "reason": e.code })),
            }
        }
        // 지우기 시도가 끝난 뒤의 장부 · 디스크로 accepted 를 고른다.
        if discard {
            let mut g = self.lock();
            let slot = g.runs.get_mut(run_id).ok_or_else(not_found_run)?;
            if slot.run.discarded_at.is_none() {
                let now = self.now();
                slot.run.discarded_at = Some(now);
                slot.run.bump(now, actor, "run_discarded", None, "");
                slot.settle = SettleSweep::default();
            }
            slot.run.auto_cleanup_off |= left_out;
        }
        let done_refs = match &integ {
            Some(i) if settled || !ref_names.is_empty() => match self.delete_refs(run_id, &repo, i, ref_names, settled, &mut failed) {
                Ok(done) => done,
                Err(e) if settled => {
                    // 저장소를 읽지 못해도 병합 · 버림은 유효하다. 다음 자동 정리에서 다시 시도한다.
                    failed.push(json!({ "ref": refs::base_of(run_id, &i.work_ref).as_str(), "reason": e.code }));
                    Vec::new()
                }
                Err(e) => return Err(e),
            },
            None if !settled && !ref_names.is_empty() => return Err(OrchError::new(reason::NOT_CLEANABLE, "this run has no integration refs")),
            _ => Vec::new(),
        };
        if settled && !discard && done_wt.is_empty() && done_refs.is_empty() && failed.is_empty() {
            // 지울 것이 없는 서버 차례는 사건 · 감사 줄을 만들지 않는다.
            return Ok(json!({ "runId": run_id, "worktrees": [], "refs": [], "failed": [], "temps": temps.to_json() }));
        }
        let now = self.now();
        {
            let mut g = self.lock();
            if let Some(slot) = g.runs.get_mut(run_id) {
                // 장부에 남긴다 — 재시작 복구 · 내보내기가 그 부재를 기대한 상태로 본다.
                if let Some(i) = slot.run.integration.as_mut() {
                    if done_refs.contains(&i.work_ref) {
                        i.work_ref_removed = true;
                    }
                }
                slot.run.bump(
                    now,
                    actor,
                    "run_cleaned",
                    None,
                    &format!("worktrees {} · refs {} · failed {}", done_wt.len(), done_refs.len(), failed.len()),
                );
                // 남은 폴더를 사람이 나중에 지웠는데 마지막 ref 가 잠겼다면 이미 끝난 자동 정리도 새로 한 차례 시작한다.
                if settled && actor == Actor::Human && !slot.settle.running && failed.iter().any(|f| f.get("ref").is_some()) {
                    slot.settle = SettleSweep::default();
                }
                if slot.run.state == RunState::Orphaned {
                    self.save_orphaned(&g, run_id);
                } else {
                    self.after_change(&g, run_id);
                }
            }
        }
        self.audit(
            "run_cleanup",
            run_id,
            OrchestrationAudit {
                gen,
                actor: actor.as_str().into(),
                run_state: Some(state.as_str().into()),
                cleaned: Some((done_wt.len() + done_refs.len()) as u32),
                kept: Some(failed.len() as u32),
                ..Default::default()
            },
        );
        Ok(json!({
            "runId": run_id,
            "worktrees": done_wt,
            "refs": done_refs,
            "failed": failed,
            "temps": temps.to_json(),
        }))
    }

    /// 폴더를 남기기로 했거나 이미 모두 지웠어도 ref 정리는 실행한다. 병합 창의 수에는 통합된 작업 폴더만 넣는다.
    fn settled_worktrees(&self, run_id: &str) -> Option<Vec<WtRow>> {
        let mut rows = {
            let g = self.lock();
            let slot = g.runs.get(run_id)?;
            if !settle_due(&slot.run) || slot.archiving {
                return None;
            }
            if slot.run.auto_cleanup_off { Vec::new() } else { worktree_rows(slot) }
        };
        fill_git(&mut rows);
        Some(rows)
    }

    /// 서버의 자동 정리 — 통합된 깨끗한 폴더와 트랙 브랜치부터 처리하고 남은 ref 를 회수한다.
    /// 잠금 · ref 회수 실패만 다시 시도한다. 남기기로 한 폴더의 accepted 만 있으면 할 일이 없다.
    pub(crate) fn settle_sweep(&self, run_id: &str) -> Option<Settled> {
        let rows = self.settled_worktrees(run_id)?;
        let mut picked = Vec::new();
        let mut out = Settled::default();
        for row in rows.into_iter().filter(|r| r.exists) {
            let blocker = row.blocker();
            if row.integrated && blocker.is_none() {
                picked.push(row.path);
                continue;
            }
            if row.integrated && matches!(blocker, Some("in-use" | "unreadable")) {
                out.left += 1;
            }
            out.kept += 1;
            out.why.push(blocker.unwrap_or("not-integrated").to_string());
        }
        match self.cleanup_run_by(run_id, &picked, &[], true, Actor::Server, false) {
            Ok(r) => {
                out.removed = r["worktrees"].as_array().map_or(0, Vec::len);
                out.refs_removed = r["refs"].as_array().map_or(0, Vec::len);
                for failure in r["failed"].as_array().into_iter().flatten() {
                    out.why.push(failure["reason"].as_str().unwrap_or("failed").to_string());
                    if failure.get("ref").is_some() {
                        out.refs_failed += 1;
                    } else {
                        out.kept += 1;
                    }
                    out.left += 1;
                }
            }
            Err(e) => {
                out.why.push(e.code.to_string());
                out.kept += picked.len();
                out.left += picked.len().max(1);
            }
        }
        out.why.sort();
        out.why.dedup();
        (out != Settled::default()).then_some(out)
    }

    /// 병합 성공과 정리 결과는 별개다. 실패한 폴더와 ref 는 서버의 자동 정리가 다시 본다.
    pub(crate) fn cleanup_after_merge(&self, run_id: &str, actor: Actor) -> Value {
        let Some(rows) = self.settled_worktrees(run_id) else {
            return json!({ "removed": 0, "kept": 0, "error": reason::NOT_CLEANABLE });
        };
        let planned = rows.iter().filter(|r| r.integrated && r.exists).count();
        let picked: Vec<_> = rows.into_iter().filter(|r| r.integrated && r.blocker().is_none()).map(|r| r.path).collect();
        match self.cleanup_run_by(run_id, &picked, &[], true, actor, false) {
            Ok(r) => {
                let removed = r["worktrees"].as_array().map_or(0, Vec::len);
                json!({ "removed": removed, "kept": planned.saturating_sub(removed) })
            }
            Err(e) => json!({ "removed": 0, "kept": planned, "error": e.code }),
        }
    }
}

/// 서버 임시 자리 줄(`role` 이 있는 줄)만 걷는다.
fn forget(sidecar: Option<&Path>, path: &Path) {
    let Some(side) = sidecar else { return };
    let key = wt::path_key(&path.to_string_lossy());
    let file = wt::load_sidecar(side);
    if wt::role_of(&file, &key).is_none() {
        return;
    }
    if let Err(e) = wt::forget_path(side, &key) {
        log::line(format!("orchestration — worktrees.json not written: {e}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// server.log 의 자동 정리 줄 — 앨범마다 한 줄 · 수 · 까닭 코드 · 다음 차례만(12-14 실기 7: 줄이 없었다)
    #[test]
    fn settle_log_line_has_counts_reasons_and_retry_only() {
        let run = "run-14fcd844f304221cb7197d07a0f7bcf7";
        let done = Settled { removed: 3, ..Default::default() };
        assert_eq!(done.log_line(run, None), "[orch] auto-cleanup run-14fcd844 · removed 3 · kept 0");
        let busy = Settled { kept: 1, why: vec!["in-use".into()], left: 1, ..Default::default() };
        assert_eq!(busy.log_line(run, Some(15_000)), "[orch] auto-cleanup run-14fcd844 · removed 0 · kept 1 (in-use) · retry in 15s");
        assert_eq!(busy.log_line(run, None), "[orch] auto-cleanup run-14fcd844 · removed 0 · kept 1 (in-use) · no more retries");
        let kept = Settled { removed: 1, kept: 2, why: vec!["dirty".into(), "not-integrated".into()], ..Default::default() };
        assert_eq!(kept.log_line(run, Some(15_000)), "[orch] auto-cleanup run-14fcd844 · removed 1 · kept 2 (dirty, not-integrated)");
    }

    fn row(state: TaskState, run_ended: bool) -> WtRow {
        WtRow {
            path: "C:/wt/orch-x".into(),
            attempt_id: "att-1".into(),
            task_id: "task-1".into(),
            task_title: "t".into(),
            task_state: state,
            branch: None,
            exists: true,
            in_use: false,
            shared: false,
            integrated: false,
            integrated_reports: Vec::new(),
            dirty: Some(false),
            run_ended,
            branch_deletes: false,
        }
    }

    /// 끝난 Run 의 열린 Task worktree 는 고를 수 있되 기본 해제 · 진행 중 Run 은 `task-open` 그대로.
    #[test]
    fn open_task_blocks_only_while_the_run_lives() {
        for s in [TaskState::Reported, TaskState::Active, TaskState::Todo] {
            assert_eq!(row(s, false).blocker(), Some("task-open"), "{s:?}");
            let ended = row(s, true);
            assert_eq!(ended.blocker(), None, "{s:?}");
            assert_eq!(ended.to_json()["defaultChecked"], false, "{s:?} — 사람이 고른다");
        }
        let mut dirty = row(TaskState::Reported, true);
        dirty.dirty = Some(true);
        assert_eq!(dirty.blocker(), Some("dirty"));
        let mut busy = row(TaskState::Reported, true);
        busy.in_use = true;
        assert_eq!(busy.blocker(), Some("in-use"));
    }
}
