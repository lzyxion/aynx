//! 앨범 병합 시험(`album_merge.rs`) — 진짜 임시 git 저장소 · 진짜 worktree(6단계 시험의 틀을 함께 쓴다). 작업자는 띄우지 않는다.

#![cfg(windows)]

use serde_json::{json, Value};

use super::album_merge::auto_merge_blocker;
use super::integrate::refs;
use super::model::*;
use super::store::*;
use super::tests_stage6::*;

const CMD: &str = "exit 0";

/// 통합 하나를 쌓은 앨범(아직 완료 전). `cmd` = 앨범의 검증 명령.
fn album(h: &H, cmd: Option<&str>) -> (String, Caller) {
    let (run, c) = start(h, cmd, &[]);
    one_integrated(h, &run, &c, "a");
    (run, c)
}

/// 완료(내보냄)까지 간 앨범 — 사람 병합의 출발점.
fn done_album(h: &H) -> String {
    let (run, _c) = album(h, None);
    h.o.complete_run(&run).unwrap();
    run
}

fn edit(h: &H, run: &str, f: impl FnOnce(&mut Run)) {
    f(&mut h.o.lock().runs.get_mut(run).unwrap().run);
}

fn turn_on(h: &H, run: &str) {
    edit(h, run, |r| r.album.as_mut().unwrap().auto_merge = true);
}

fn main_tip(h: &H) -> String {
    rev(&h.repo, "refs/heads/main").unwrap()
}

/// 창이 본 값 그대로 [병합].
fn merge(h: &H, run: &str) -> Value {
    let head = run_of(&h.o, run).integration.unwrap().exported_head.unwrap();
    h.o.merge_album(run, &head, "main").unwrap()
}

fn actions(h: &H, run: &str, action: &str) -> Vec<LogEntry> {
    run_of(&h.o, run).log.into_iter().filter(|e| e.action == action).collect()
}

fn no_merge_state(h: &H) {
    assert_eq!(git_out(&h.repo, &["rev-parse", "--verify", "--quiet", "MERGE_HEAD"]).0, 1, "진행 중인 병합이 남지 않는다");
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn clean_merge_makes_a_no_ff_commit_runs_no_hooks_and_pushes_nothing() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-clean");
    let run = done_album(&h);
    let before = main_tip(&h);
    // 전송용 셸 없이 시험 저장소의 객체만 빌린다. 원격과 추적 ref 는 따로 두고 병합 뒤 두 곳 모두 그대로인지 본다.
    let bare = h.root.join("origin.git");
    git(&h.root, &["init", "-q", "--bare", &bare.to_string_lossy()]);
    let objects = h.repo.join(".git/objects").to_string_lossy().replace('\\', "/");
    std::fs::write(bare.join("objects/info/alternates"), format!("{objects}\n")).unwrap();
    git(&bare, &["update-ref", "refs/heads/main", &before]);
    git(&h.repo, &["remote", "add", "origin", &bare.to_string_lossy()]);
    git(&h.repo, &["update-ref", "refs/remotes/origin/main", &before]);
    assert_eq!(rev(&bare, "refs/heads/main").as_deref(), Some(before.as_str()));
    // 사용자 훅은 돌지 않는다(공용 실행기의 빈 훅 폴더).
    let marker = h.root.join("hook-ran");
    let hook = format!("#!/bin/sh\necho x > '{}'\n", marker.to_string_lossy().replace('\\', "/"));
    for name in ["pre-merge-commit", "post-merge"] {
        std::fs::write(h.repo.join(".git/hooks").join(name), &hook).unwrap();
    }

    let p = h.o.merge_preview(&run).unwrap();
    assert_eq!(p["state"], "ready", "{p}");
    assert_eq!(p["target"], "main");
    assert_eq!((p["commits"].as_u64(), p["files"].as_u64(), p["additions"].as_u64()), (Some(1), Some(1), Some(1)));
    assert_eq!(p["agentConfigFiles"], json!([]), "에이전트 설정 파일을 바꾸지 않은 앨범");
    assert_eq!(main_tip(&h), before, "검사는 저장소를 바꾸지 않는다");

    let integ = run_of(&h.o, &run).integration.unwrap();
    let head = integ.exported_head.clone().unwrap();
    let v = merge(&h, &run);
    assert_eq!(v["merged"], true, "{v}");
    let tip = main_tip(&h);
    assert_eq!(v["commit"], tip.as_str());
    assert_eq!(rev(&h.repo, "main^1").unwrap(), before, "대상 브랜치가 첫 부모");
    assert_eq!(rev(&h.repo, "main^2").unwrap(), head, "--no-ff — 내보낸 머리가 둘째 부모");
    assert!(git(&h.repo, &["log", "-1", "--format=%s", "main"]).starts_with(&format!("Merge branch '{}'", integ.export_branch)));
    assert!(h.repo.join("a.txt").exists(), "작업 폴더도 옮겨 갔다");
    assert_eq!(git(&h.repo, &["status", "--porcelain"]), "");
    assert!(!marker.exists(), "훅이 돌지 않았다");
    assert_eq!(rev(&h.repo, "refs/remotes/origin/main").unwrap(), before, "push 없음");
    assert_eq!(git(&bare, &["rev-parse", "refs/heads/main"]), before, "push 없음");
    // 장부 · Run 칸.
    let m = run_of(&h.o, &run).merge.unwrap().merged.unwrap();
    assert_eq!((m.commit.as_str(), m.head.as_str(), m.target.as_str(), m.by), (tip.as_str(), head.as_str(), "main", Actor::Human));
    let e = actions(&h, &run, "integration_merged");
    assert_eq!(e.len(), 1);
    assert_eq!((e[0].actor, e[0].target.as_deref(), e[0].outcome.as_str()), (Actor::Human, Some("main"), &tip[..7]));
    assert!(audit_events(&h).iter().any(|(ev, _)| ev == "integration_merged"));
    // 다시 눌러도 그대로.
    assert_eq!(merge(&h, &run)["already"], true);
    assert_eq!(main_tip(&h), tip);
    assert_eq!(h.o.merge_preview(&run).unwrap()["state"], "merged");
}

fn worker_wt(h: &H, run: &str) -> String {
    run_of(&h.o, run).attempts.iter().find_map(|a| a.worktree.clone()).expect("작업자 worktree")
}

fn assert_only_guard(h: &H, run: &str, task: &str) {
    let accepted = refs::accepted(&refs::new_base(run), task);
    assert_eq!(run_refs(h, run), accepted);
    let r = run_of(&h.o, run);
    assert_eq!(rev(&h.repo, &accepted), Some(r.valid_artifact(task).unwrap().commit_oid.clone()));
    assert!(r.integration.unwrap().work_ref_removed);
}

/// 병합 때 통합된 작업 폴더 · 트랙 브랜치부터 지우고 복구용 ref 를 회수한다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn merge_with_cleanup_removes_integrated_worktrees_branches_then_refs() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-cleanup");
    let run = done_album(&h);
    let wt = worker_wt(&h, &run);
    assert!(std::path::Path::new(&wt).is_dir());
    let i = run_of(&h.o, &run).integration.unwrap();
    let head = i.exported_head.unwrap();
    let base = refs::new_base(&run);
    for name in [refs::diverged(&base, 1), refs::candidate(&base, "job-x"), refs::conflict(&base, "task-x"), refs::accepted(&base, "task-gone")] {
        git(&h.repo, &["update-ref", &name, &head]);
    }
    // Run 아래 별칭만 지워야 한다. 심볼릭 ref 의 대상은 범위 밖이다.
    git(&h.repo, &["symbolic-ref", &format!("{}alias", base.as_str()), &format!("refs/heads/{}", i.export_branch)]);
    let other = refs::int("run-1111222233334444");
    git(&h.repo, &["update-ref", &other, &head]);
    let v = h.o.merge_album_with(&run, &head, "main", true).unwrap();
    assert_eq!(v["merged"], true, "{v}");
    assert_eq!(v["cleanup"], json!({ "removed": 1, "kept": 0 }), "{v}");
    assert!(!std::path::Path::new(&wt).exists());
    assert_eq!(rev(&h.repo, "refs/heads/a"), None, "트랙 브랜치도 지운다");
    assert_no_run_refs(&h, &run);
    assert_eq!(rev(&h.repo, &other), Some(head.clone()), "다른 Run 의 ref 는 범위 밖이다");
    h.o.flush_saves();
    let (o2, _rx) = orch_at(&h.data, &h.side);
    let saved = run_of(&o2, &run);
    let i = saved.integration.unwrap();
    assert!(i.work_ref_removed);
    assert_eq!(i.expected_head, head);
    assert!(!saved.jobs.is_empty());
    o2.recover_jobs();
    assert!(run_of(&o2, &run).hold.is_none());
    assert_eq!(actions(&h, &run, "run_cleaned").len(), 1);
    assert_eq!(actions(&h, &run, "worktree_removed").iter().map(|e| e.actor).collect::<Vec<_>>(), vec![Actor::Human], "사람의 [병합] 이 지운 것");
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn merge_without_folder_cleanup_keeps_only_the_guard_until_manual_cleanup() {
    let _g = super::tests_stage4::serial();
    let h2 = harness("merge-no-cleanup");
    let run2 = done_album(&h2);
    let v2 = merge(&h2, &run2);
    assert_eq!((v2["merged"].as_bool(), v2.get("cleanup")), (Some(true), None));
    let wt = worker_wt(&h2, &run2);
    let task = run_of(&h2.o, &run2).tasks[0].id.clone();
    assert_only_guard(&h2, &run2, &task);
    assert_eq!(h2.o.settle_sweep(&run2), None, "남기기로 한 폴더는 재시도하지 않는다");
    assert!(std::path::Path::new(&wt).is_dir());
    assert!(rev(&h2.repo, "refs/heads/a").is_some());
    let preview = h2.o.cleanup_preview(&run2).unwrap();
    assert_eq!(preview["refs"][0]["blocker"], "worktree-left");
    assert_eq!(preview["worktrees"][0]["branchDeletes"], true);
    let v = h2.o.cleanup_run(&run2, &[wt], &[], true).unwrap();
    assert_eq!(v["worktrees"][0]["branchDeleted"], true, "{v}");
    assert_eq!(v["failed"], json!([]));
    assert_no_run_refs(&h2, &run2);
    assert_eq!(rev(&h2.repo, "refs/heads/a"), None);
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn merge_without_worktrees_reclaims_refs_and_retries_only_the_locked_ref() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-refs-only");
    let run = done_album(&h);
    let task = run_of(&h.o, &run).tasks[0].id.clone();
    let v = h.o.cleanup_run(&run, &[worker_wt(&h, &run)], &[], true).unwrap();
    assert_eq!(v["worktrees"][0]["branchDeleted"], true, "{v}");
    assert!(run_refs(&h, &run).contains(&refs::accepted(&refs::new_base(&run), &task)));
    let lock = h.repo.join(".git").join(format!("{}.lock", refs::int(&run)));
    std::fs::write(&lock, "").unwrap();
    let merged = merge(&h, &run);
    assert_eq!(merged["merged"], true, "{merged}");
    assert_eq!(run_refs(&h, &run), refs::int(&run), "잠긴 ref 만 남긴다");
    assert!(!run_of(&h.o, &run).integration.unwrap().work_ref_removed);
    h.o.cleanup_tick();
    {
        let mut g = h.o.lock();
        let st = &mut g.runs.get_mut(&run).unwrap().settle;
        assert_eq!(st.tries, 1);
        st.next_at = 0;
    }
    std::fs::remove_file(lock).unwrap();
    h.o.cleanup_tick();
    assert_no_run_refs(&h, &run);
    assert_eq!(h.o.lock().runs[&run].settle.tries, u32::MAX);
    let count = actions(&h, &run, "run_cleaned").len();
    assert_eq!(h.o.settle_sweep(&run), None);
    h.o.cleanup_tick();
    assert_eq!(actions(&h, &run, "run_cleaned").len(), count, "아무것도 없으면 사건도 없다");
}

/// 병합 성공과 폴더 지우기는 따로 판정한다 — 파일이 잠겨 지우지 못해도 병합은 성공이고 남은 수를 싣는다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn merge_cleanup_failure_keeps_the_merge() {
    use std::os::windows::fs::OpenOptionsExt;
    let _g = super::tests_stage4::serial();
    let h = harness("merge-cleanup-locked");
    let run = done_album(&h);
    let wt = worker_wt(&h, &run);
    // 공유 없이 연 손잡이 — 다른 프로세스(git)가 지우지 못한다
    let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(std::path::Path::new(&wt).join("a.txt")).unwrap();
    let head = run_of(&h.o, &run).integration.unwrap().exported_head.unwrap();
    let v = h.o.merge_album_with(&run, &head, "main", true).unwrap();
    assert_eq!(v["merged"], true, "{v}");
    assert_eq!((v["cleanup"]["removed"].as_u64(), v["cleanup"]["kept"].as_u64()), (Some(0), Some(1)), "{v}");
    assert!(run_of(&h.o, &run).merge.unwrap().merged.is_some(), "병합 기록은 그대로");
    let task = run_of(&h.o, &run).tasks[0].id.clone();
    assert_only_guard(&h, &run, &task);
    // 잠긴 채로 자동 정리 — server.log 에 앨범마다 한 줄(수 · 까닭 코드 · 다음 차례만)
    h.o.cleanup_tick();
    let short: String = run.chars().take(12).collect();
    let lines = || -> Vec<String> {
        crate::server::log::CAPTURED.lock().unwrap_or_else(|e| e.into_inner()).iter().filter(|l| l.contains("auto-cleanup") && l.contains(&short)).cloned().collect()
    };
    let first = lines();
    assert_eq!(first.len(), 1, "{first:?}");
    assert!(first[0].starts_with(&format!("[orch] auto-cleanup {short} · removed 0 · kept 1 (")), "{first:?}");
    assert!(!first[0].contains(&wt) && !first[0].contains(&*h.repo.to_string_lossy()), "경로는 쓰지 않는다 — {first:?}");
    // 서버 재시작과 같게 차례를 처음으로(잠긴 채 본 차례는 다시 보지 않는다)
    h.o.lock().runs.get_mut(&run).unwrap().settle = super::cleanup::SettleSweep::default();
    drop(held);
    assert!(std::path::Path::new(&wt).join("a.txt").exists());
    // 잠김이 풀리면 서버의 자동 정리가 폴더 · 브랜치를 지운 뒤 마지막 보존 ref 도 회수한다.
    h.o.cleanup_tick();
    assert!(!std::path::Path::new(&wt).exists(), "남은 폴더는 자동 정리가 지운다");
    assert_eq!(lines().last().map(String::as_str), Some(format!("[orch] auto-cleanup {short} · removed 1 · kept 0 · refs removed 1 · failed 0").as_str()));
    // 장부의 지운 사람 — 서버 자동 정리는 server(2026-12-14 실기 7: human 으로 적혔다)
    let removed = actions(&h, &run, "worktree_removed");
    assert_eq!(removed.iter().map(|e| e.actor).collect::<Vec<_>>(), vec![Actor::Server], "{removed:?}");
    assert_no_run_refs(&h, &run);
    assert_eq!(rev(&h.repo, "refs/heads/a"), None);
    let cleaned = actions(&h, &run, "run_cleaned").len();
    h.o.cleanup_tick();
    assert_eq!(actions(&h, &run, "run_cleaned").len(), cleaned, "지울 것이 없으면 장부에 적지 않는다");
}

/// 체크아웃한 지 지난 파일이 잠기면 `git status` 는 깨끗하고 `git worktree remove` 는 등록만 지운 채 실패한다 — 등록이 사라지면 다시 시도해도
/// 지울 수 없으니, 잠긴 동안은 등록 · 폴더를 그대로 두고 풀린 뒤의 차례가 지운다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn locked_folder_stays_registered_until_the_next_sweep() {
    use std::os::windows::fs::OpenOptionsExt;
    let _g = super::tests_stage4::serial();
    let h = harness("merge-cleanup-locked-old");
    let (run, c) = album(&h, None);
    let wt = worker_wt(&h, &run);
    let task = run_of(&h.o, &run).tasks[0].id.clone();
    one_integrated(&h, &run, &c, "b");
    h.o.complete_run(&run).unwrap();
    let file = std::path::Path::new(&wt).join("a.txt");
    let old = std::time::SystemTime::now() - std::time::Duration::from_secs(3600);
    std::fs::OpenOptions::new().write(true).open(&file).unwrap().set_modified(old).unwrap();
    // 인덱스가 새 시각을 적게 한다 — 그래야 git 이 잠긴 파일을 다시 읽지 않는다
    assert_eq!(git(std::path::Path::new(&wt), &["status", "--porcelain"]), "");
    let held = std::fs::OpenOptions::new().read(true).share_mode(0).open(&file).unwrap();
    assert_eq!(git(std::path::Path::new(&wt), &["status", "--porcelain"]), "", "잠겨 있어도 깨끗해 보인다");
    let head = run_of(&h.o, &run).integration.unwrap().exported_head.unwrap();
    let v = h.o.merge_album_with(&run, &head, "main", true).unwrap();
    assert_eq!((v["cleanup"]["removed"].as_u64(), v["cleanup"]["kept"].as_u64()), (Some(1), Some(1)), "{v}");
    assert_eq!(rev(&h.repo, "refs/heads/b"), None);
    assert_only_guard(&h, &run, &task);
    h.o.cleanup_tick();
    let listed = || git(&h.repo, &["worktree", "list", "--porcelain"]).contains("branch refs/heads/a");
    assert!(listed(), "등록이 남아야 다시 지울 수 있다");
    assert!(std::path::Path::new(&wt).join(".git").exists());
    {
        let mut g = h.o.lock();
        let st = &mut g.runs.get_mut(&run).unwrap().settle;
        assert_eq!(st.tries, 1, "다시 볼 차례가 남는다");
        st.next_at = 0;
    }
    drop(held);
    h.o.cleanup_tick();
    assert!(!std::path::Path::new(&wt).exists(), "잠금이 풀린 뒤의 차례가 지운다");
    assert!(!listed());
    assert_eq!(rev(&h.repo, "refs/heads/a"), None, "트랙 브랜치도 지운다");
    assert_no_run_refs(&h, &run);
}

/// 끝나기만 한 Run 의 복구 ref 는 남고, 병합할 때 남기기로 한 폴더는 서버가 시작할 때도 건드리지 않는다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn settle_sweep_never_touches_unmerged_or_kept_albums() {
    let _g = super::tests_stage4::serial();
    // 완료했지만 병합하지 않은 앨범
    let h = harness("settle-scope");
    let done = done_album(&h);
    let done_wt = worker_wt(&h, &done);
    let before = run_refs(&h, &done);
    assert!(before.contains("/int") && before.contains("/accepted/") && before.contains("/done/"));
    // 사람이 "지우기" 를 끄고 병합한 앨범(worktree 이름이 겹치지 않게 저장소를 따로 둔다)
    let h2 = harness("settle-kept");
    let kept = done_album(&h2);
    let kept_wt = worker_wt(&h2, &kept);
    let v = merge(&h2, &kept);
    assert_eq!(v["merged"], true, "{v}");
    assert!(run_of(&h2.o, &kept).auto_cleanup_off, "Run 에 그 선택을 적는다");
    let mut r = run_of(&h2.o, &kept);
    assert!(super::cleanup::settle_due(&r), "폴더를 남겨도 ref 는 정리한다");
    for state in [RunState::Running, RunState::Paused, RunState::Stopping] {
        r.state = state;
        assert!(!super::cleanup::settle_due(&r), "진행 중인 Run 은 정리하지 않는다");
    }
    r.state = RunState::Done;
    r.integration.as_mut().unwrap().expected_head = "a".repeat(40);
    assert!(!super::cleanup::settle_due(&r), "지난 병합 뒤에 새 결과가 있으면 정리하지 않는다");
    for x in [&h, &h2] {
        x.o.cleanup_tick();
        x.o.flush_saves();
    }
    // "서버 재시작" — 같은 영속 폴더로 다시 읽어도 같다
    let (o1, _rx1) = orch_at(&h.data, &h.side);
    let (o2, _rx2) = orch_at(&h2.data, &h2.side);
    o1.cleanup_tick();
    o2.cleanup_tick();
    assert!(std::path::Path::new(&done_wt).is_dir(), "병합하지 않은 앨범은 절대 대상이 아니다");
    assert!(std::path::Path::new(&kept_wt).is_dir(), "정리를 끄고 병합한 앨범은 남긴다");
    assert!(o2.lock().runs[&kept].run.auto_cleanup_off, "영속 칸");
    assert_eq!(run_refs(&h, &done), before);
    assert_only_guard(&h2, &kept, &run_of(&h2.o, &kept).tasks[0].id);
}

/// 버린 앨범 — 사람이 버리기 창에서 기본 고름(통합된 폴더)을 뺐으면 자동 정리도 건너뛴다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn settle_sweep_respects_folders_left_out_of_discard() {
    let _g = super::tests_stage4::serial();
    let h = harness("settle-discard");
    let run = done_album(&h);
    let wt = worker_wt(&h, &run);
    h.o.cleanup_run_by(&run, &[], &[], true, Actor::Human, true).unwrap();
    let r = run_of(&h.o, &run);
    assert!(r.discarded_at.is_some() && r.auto_cleanup_off, "고르지 않은 통합된 폴더");
    h.o.cleanup_tick();
    assert!(std::path::Path::new(&wt).is_dir(), "사람이 고르지 않은 폴더는 자동으로 지우지 않는다");
    assert_only_guard(&h, &run, &r.tasks[0].id);
    // 첫 자동 정리가 끝나고 나서 사람이 폴더를 지웠는데 마지막 ref 가 잠겨 있다.
    assert_eq!(h.o.lock().runs[&run].settle.tries, u32::MAX);
    let guard = refs::accepted(&refs::new_base(&run), &r.tasks[0].id);
    let lock = h.repo.join(".git").join(format!("{guard}.lock"));
    std::fs::write(&lock, "").unwrap();
    let v = h.o.cleanup_run(&run, &[wt], &[], true).unwrap();
    assert_eq!(v["worktrees"][0]["branchDeleted"], true, "{v}");
    assert_eq!(v["failed"][0]["ref"], guard);
    std::fs::remove_file(lock).unwrap();
    h.o.cleanup_tick();
    assert_no_run_refs(&h, &run);
    // 통합되지 않은 폴더는 원래 기본 고름 밖이다 — 버린 앨범이어도 자동 정리가 지우지 않는다
    let (run2, c2) = start(&h, None, &[]);
    let t = create_task(&h.o, &c2, "open");
    let base = head(&h.o, &run2);
    let open = fake_worker(&h, &run2, &t, "orch-open", &base, &[("o.txt", "o\n")]);
    stop_settled(&h, &run2);
    h.o.cleanup_run_by(&run2, &[], &[], true, Actor::Human, true).unwrap();
    assert!(!run_of(&h.o, &run2).auto_cleanup_off, "기본 고름을 뺀 것이 아니다");
    h.o.cleanup_tick();
    assert!(std::path::Path::new(&open).is_dir());
    assert_no_run_refs(&h, &run2);
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn dirty_tree_refuses_tracked_and_paths_the_merge_would_overwrite() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-dirty");
    let run = done_album(&h);
    let before = main_tip(&h);
    // 병합과 무관한 미추적 파일은 막지 않는다.
    std::fs::write(h.repo.join("unrelated.txt"), "keep\n").unwrap();
    assert_eq!(h.o.merge_preview(&run).unwrap()["state"], "ready");
    // 추적 파일의 변경.
    std::fs::write(h.repo.join("f.txt"), "changed\n").unwrap();
    let p = h.o.merge_preview(&run).unwrap();
    assert_eq!((p["state"].as_str(), p["dirty"]["count"].as_u64()), (Some("blocked"), Some(1)));
    assert_eq!(p["dirty"]["paths"][0], "f.txt");
    let v = merge(&h, &run);
    assert_eq!((v["merged"].as_bool(), v["reason"].as_str()), (Some(false), Some("dirty")), "{v}");
    assert_eq!(main_tip(&h), before);
    git(&h.repo, &["checkout", "--", "f.txt"]);
    // 병합이 놓을 자리의 미추적 파일 · 무시 파일(git 은 무시 파일을 조용히 덮는다).
    std::fs::write(h.repo.join("a.txt"), "mine\n").unwrap();
    assert_eq!(h.o.merge_preview(&run).unwrap()["dirty"]["paths"][0], "a.txt");
    std::fs::write(h.repo.join(".git/info/exclude"), "a.txt\n").unwrap();
    assert_eq!(h.o.merge_preview(&run).unwrap()["dirty"]["paths"][0], "a.txt", "무시 파일도 덮지 않는다");
    assert_eq!(merge(&h, &run)["reason"], "dirty");
    assert_eq!(std::fs::read_to_string(h.repo.join("a.txt")).unwrap(), "mine\n");
    assert_eq!(main_tip(&h), before);
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn wrong_branch_refuses_and_stays_put() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-branch");
    let run = done_album(&h);
    let before = main_tip(&h);
    git(&h.repo, &["switch", "-q", "-c", "feat-login"]);
    let p = h.o.merge_preview(&run).unwrap();
    assert_eq!((p["onTarget"].as_bool(), p["current"].as_str()), (Some(false), Some("feat-login")));
    assert_eq!(p["state"], "blocked");
    assert_eq!(merge(&h, &run)["reason"], "wrong-branch");
    assert_eq!(main_tip(&h), before);
    assert_eq!(git(&h.repo, &["symbolic-ref", "--short", "HEAD"]), "feat-login");
    // 분리 HEAD 도 같다.
    git(&h.repo, &["checkout", "-q", "--detach"]);
    let p = h.o.merge_preview(&run).unwrap();
    assert_eq!((p["onTarget"].as_bool(), p["current"].is_null()), (Some(false), true));
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn expected_conflict_refuses_and_leaves_the_repo_untouched() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-conflict");
    let run = done_album(&h);
    // main 이 앨범 시작 뒤 같은 파일을 만들었다.
    std::fs::write(h.repo.join("a.txt"), "main\n").unwrap();
    git(&h.repo, &["add", "a.txt"]);
    git(&h.repo, &["commit", "-qm", "main moved"]);
    let before = main_tip(&h);
    let p = h.o.merge_preview(&run).unwrap();
    assert_eq!((p["state"].as_str(), p["conflicts"]["count"].as_u64()), (Some("blocked"), Some(1)), "{p}");
    assert_eq!(p["conflicts"]["paths"][0], "a.txt");
    let v = merge(&h, &run);
    assert_eq!((v["merged"].as_bool(), v["reason"].as_str()), (Some(false), Some("conflict")));
    assert_eq!(main_tip(&h), before);
    no_merge_state(&h);
    assert_eq!(git(&h.repo, &["status", "--porcelain"]), "");
    assert_eq!(std::fs::read_to_string(h.repo.join("a.txt")).unwrap(), "main\n");
}

/// 중단된 앨범의 ▶| — 내보내기 전이면 미리 보기는 내보낼 셈으로 검사하고, [병합]은 내보내기부터 한다. 병합이 막혀도 내보낸 것은 남는다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn export_first_merge_exports_then_merges_and_keeps_the_export_when_refused() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-export-first");
    let (run, _c) = album(&h, None);
    h.o.stop(&run).unwrap();
    let integ = |h: &H| run_of(&h.o, &run).integration.unwrap();
    let head = integ(&h).expected_head;
    let branch = format!("refs/heads/{}", integ(&h).export_branch);
    assert_eq!(h.o.merge_preview(&run).unwrap()["reason"], "not-exported", "깃발 없는 미리 보기는 그대로");
    let p = h.o.merge_preview_with(&run, true).unwrap();
    assert_eq!((p["state"].as_str(), p["exportFirst"].as_bool(), p["head"].as_str()), (Some("ready"), Some(true), Some(head.as_str())), "{p}");
    assert_eq!(rev(&h.repo, &branch), None, "미리 보기는 내보내지 않는다");
    // 남이 같은 이름의 브랜치를 세웠으면 내보낼 수 없다.
    let other = main_tip(&h);
    git(&h.repo, &["update-ref", &branch, &other]);
    assert_eq!(h.o.merge_preview_with(&run, true).unwrap()["reason"], "branch-moved");
    git(&h.repo, &["update-ref", "-d", &branch]);
    // 창이 본 머리와 다르면 내보내지도 않는다.
    let v = h.o.export_and_merge(&run, &"1".repeat(40), "main", false).unwrap();
    assert_eq!((v["merged"].as_bool(), v["reason"].as_str(), v["preview"]["exportFirst"].as_bool()), (Some(false), Some("merge-stale"), Some(true)), "{v}");
    assert_eq!(integ(&h).exported_head, None);
    // 내보낸 뒤 병합이 막힌다(더러운 작업 트리) — 내보낸 상태는 남고 막힌 까닭을 돌려준다.
    let before = main_tip(&h);
    std::fs::write(h.repo.join("f.txt"), "changed\n").unwrap();
    let v = h.o.export_and_merge(&run, &head, "main", true).unwrap();
    assert_eq!((v["merged"].as_bool(), v["reason"].as_str()), (Some(false), Some("dirty")), "{v}");
    assert_eq!(integ(&h).exported_head.as_deref(), Some(head.as_str()), "내보낸 것은 남는다");
    assert_eq!(rev(&h.repo, &branch).as_deref(), Some(head.as_str()));
    assert_eq!(actions(&h, &run, "integration_exported").iter().map(|e| e.actor).collect::<Vec<_>>(), vec![Actor::Human]);
    assert_eq!(main_tip(&h), before);
    git(&h.repo, &["checkout", "--", "f.txt"]);
    // 이미 내보냈으면 [병합] 그대로(다시 내보내지 않는다).
    let v = h.o.export_and_merge(&run, &head, "main", false).unwrap();
    assert_eq!(v["merged"], true, "{v}");
    assert_eq!(rev(&h.repo, "main^2").unwrap(), head);
    assert_eq!(actions(&h, &run, "integration_exported").len(), 1);
    assert_eq!(run_of(&h.o, &run).state, RunState::Stopped);
    assert_only_guard(&h, &run, &run_of(&h.o, &run).tasks[0].id);
    // 한 번에 — 내보내고 병합하고 정리까지.
    let h2 = harness("merge-export-first-once");
    let (run2, _c) = album(&h2, None);
    h2.o.stop(&run2).unwrap();
    let head2 = run_of(&h2.o, &run2).integration.unwrap().expected_head;
    let v = h2.o.export_and_merge(&run2, &head2, "main", true).unwrap();
    assert_eq!((v["merged"].as_bool(), v["cleanup"]["kept"].as_u64()), (Some(true), Some(0)), "{v}");
    assert_eq!(run_of(&h2.o, &run2).integration.unwrap().exported_head.as_deref(), Some(head2.as_str()));
    assert_eq!(rev(&h2.repo, "main^2").unwrap(), head2);
    assert_no_run_refs(&h2, &run2);
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn moved_heads_refuse() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-moved");
    let (run, c) = album(&h, None);
    let integ = |h: &H| run_of(&h.o, &run).integration.unwrap();
    // 아직 내보내지 않았다.
    assert_eq!(h.o.merge_preview(&run).unwrap()["reason"], "not-exported");
    h.o.export_branch(&run).unwrap();
    let branch = format!("refs/heads/{}", integ(&h).export_branch);
    let seen = integ(&h).exported_head.unwrap();
    // 창이 본 값과 다르면 하지 않는다.
    let v = h.o.merge_album(&run, &"1".repeat(40), "main").unwrap();
    assert_eq!((v["merged"].as_bool(), v["reason"].as_str()), (Some(false), Some("merge-stale")));
    assert_eq!(h.o.merge_album(&run, &seen, "develop").unwrap()["reason"], "merge-stale");
    // 내보낸 브랜치를 앱 밖에서 옮겼다.
    let other = git(&h.repo, &["rev-parse", "main"]);
    git(&h.repo, &["update-ref", &branch, &other]);
    assert_eq!(h.o.merge_preview(&run).unwrap()["reason"], "branch-moved");
    git(&h.repo, &["update-ref", &branch, &seen]);
    // 내보낸 뒤 통합이 더 쌓였다.
    one_integrated(&h, &run, &c, "b");
    let p = h.o.merge_preview(&run).unwrap();
    assert_eq!((p["state"].as_str(), p["reason"].as_str()), (Some("blocked"), Some("stale")));
    let before = main_tip(&h);
    assert_eq!(merge(&h, &run)["reason"], "stale");
    assert_eq!(main_tip(&h), before);
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn already_contained_reads_as_merged_without_a_ledger_line() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-outside");
    let run = done_album(&h);
    assert_eq!(h.o.run_detail_fresh(&run).unwrap()["mergedOutside"], false);
    // 터미널에서 직접.
    let branch = run_of(&h.o, &run).integration.unwrap().export_branch;
    git(&h.repo, &["merge", "-q", "--no-ff", "--no-edit", &branch]);
    let tip = main_tip(&h);
    assert_eq!(h.o.merge_preview(&run).unwrap()["state"], "merged");
    assert_eq!(h.o.run_detail_fresh(&run).unwrap()["mergedOutside"], true);
    let before = run_refs(&h, &run);
    assert_eq!(h.o.settle_sweep(&run), None, "미리 보기만으로는 정리하지 않는다");
    assert!(before.contains("/int") && before.contains("/done/"));
    let v = merge(&h, &run);
    assert_eq!((v["merged"].as_bool(), v["already"].as_bool()), (Some(true), Some(true)));
    assert_eq!(main_tip(&h), tip);
    assert!(run_of(&h.o, &run).merge.is_none(), "앱이 한 병합이 아니다");
    assert!(actions(&h, &run, "integration_merged").is_empty());
    assert_only_guard(&h, &run, &run_of(&h.o, &run).tasks[0].id);
    assert_eq!(h.o.merge_album_with(&run, &head(&h.o, &run), "main", true).unwrap()["already"], true);
    assert_no_run_refs(&h, &run);
    assert_eq!(rev(&h.repo, "refs/heads/a"), None);
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn detached_start_has_no_target_and_blocks() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-detached");
    git(&h.repo, &["checkout", "-q", "--detach"]);
    let run = done_album(&h);
    let i = run_of(&h.o, &run).integration.unwrap();
    assert!(i.base_branch.is_none(), "분리 HEAD 시작");
    let p = h.o.merge_preview(&run).unwrap();
    assert_eq!((p["state"].as_str(), p["reason"].as_str()), (Some("blocked"), Some("no-base-branch")));
    assert_eq!(h.o.merge_album(&run, &i.exported_head.unwrap(), "main").unwrap()["merged"], false);
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn other_identity_and_merge_in_progress_block() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-identity");
    let run = done_album(&h);
    // 진행 중인 병합.
    git(&h.repo, &["switch", "-q", "-c", "side"]);
    std::fs::write(h.repo.join("s.txt"), "s\n").unwrap();
    git(&h.repo, &["add", "s.txt"]);
    git(&h.repo, &["commit", "-qm", "side"]);
    git(&h.repo, &["switch", "-q", "main"]);
    git(&h.repo, &["merge", "-q", "--no-ff", "--no-commit", "side"]);
    let p = h.o.merge_preview(&run).unwrap();
    assert_eq!((p["inProgress"].as_bool(), p["state"].as_str()), (Some(true), Some("blocked")));
    assert_eq!(merge(&h, &run)["reason"], "in-progress");
    assert_eq!(git(&h.repo, &["rev-parse", "MERGE_HEAD"]), git(&h.repo, &["rev-parse", "side"]), "남의 병합을 걷지 않는다");
    git(&h.repo, &["merge", "--abort"]);
    // 저장소 신원이 다르면 git 을 읽지 않는다.
    edit(&h, &run, |r| r.delegation.as_mut().unwrap().repo_id = Some("someone-else".into()));
    let p = h.o.merge_preview(&run).unwrap();
    assert_eq!((p["state"].as_str(), p["reason"].as_str()), (Some("blocked"), Some("repo-changed")));
    assert_eq!(merge(&h, &run)["reason"], "repo-changed");
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn unsupported_repo_setting_blocks_before_merge_tree() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-driver");
    let run = done_album(&h);
    let before = main_tip(&h);
    git(&h.repo, &["config", "merge.foo.driver", "does-not-exist %A"]);
    let p = h.o.merge_preview(&run).unwrap();
    assert_eq!((p["reason"].as_str(), p["detail"].as_str()), (Some("git-unsupported"), Some("merge-driver")), "{p}");
    assert_eq!(merge(&h, &run)["reason"], "git-unsupported");
    assert_eq!(main_tip(&h), before);
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn failed_merge_reports_honestly_and_leaves_the_repo() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-fail");
    let run = done_album(&h);
    let before = main_tip(&h);
    // 신원이 없으면 git 이 병합 커밋을 만들지 못한다 — 검사를 지난 뒤의 실패.
    git(&h.repo, &["config", "user.name", ""]);
    git(&h.repo, &["config", "user.useConfigOnly", "true"]);
    let v = merge(&h, &run);
    assert_eq!((v["merged"].as_bool(), v["reason"].as_str(), v["unchanged"].as_bool()), (Some(false), Some("merge-failed"), Some(true)), "{v}");
    assert!(!v["detail"].as_str().unwrap().is_empty());
    assert_eq!(main_tip(&h), before);
    no_merge_state(&h);
    assert_eq!(git(&h.repo, &["status", "--porcelain"]), "");
}

// ---------------------------------------------------------------------------
// 자동 병합
// ---------------------------------------------------------------------------

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn auto_merge_merges_once_after_complete_when_every_condition_holds() {
    let _g = super::tests_stage4::serial();
    let h = harness("auto-ok");
    let (run, _c) = album(&h, Some(CMD));
    turn_on(&h, &run);
    let before = main_tip(&h);
    let v = h.o.complete_run(&run).unwrap();
    assert_eq!(v["autoMerge"]["merged"], true, "{v}");
    // 자동 병합도 확인 창의 정리 기본값(켬)
    assert_eq!(v["autoMerge"]["cleanup"], json!({ "removed": 1, "kept": 0 }), "{v}");
    assert_eq!(v["workerWorktrees"], "removedAfterMerge");
    assert_no_run_refs(&h, &run);
    assert_eq!(rev(&h.repo, "refs/heads/a"), None);
    let tip = main_tip(&h);
    assert_ne!(tip, before);
    assert_eq!(v["autoMerge"]["commit"], tip.as_str());
    assert_eq!(rev(&h.repo, "main^1").unwrap(), before);
    let m = run_of(&h.o, &run).merge.unwrap().merged.unwrap();
    assert_eq!(m.by, Actor::Server);
    let e = actions(&h, &run, "integration_auto_merged");
    assert_eq!((e.len(), e[0].actor, e[0].outcome.as_str()), (1, Actor::Server, &tip[..7]));
    assert!(audit_events(&h).iter().any(|(ev, _)| ev == "integration_auto_merged"));
    assert!(h.o.notices_view().as_array().unwrap().iter().all(|n| n["kind"] != "auto-merge-stopped"));
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn auto_merge_off_does_nothing() {
    let _g = super::tests_stage4::serial();
    let h = harness("auto-off");
    let (run, _c) = album(&h, Some(CMD));
    let before = main_tip(&h);
    let v = h.o.complete_run(&run).unwrap();
    assert!(v.get("autoMerge").is_none());
    assert_eq!(main_tip(&h), before);
    assert!(run_of(&h.o, &run).merge.is_none());
}

/// 멈춤 공통 — 병합 없음 · 까닭이 Run 칸 · 장부 · 사람 알림에 · 재시도 없음.
fn assert_stopped(h: &H, run: &str, before: &str, v: &Value, word: &str) {
    assert!(rev(&h.repo, &refs::int(run)).is_some(), "병합이 막히면 복구 ref 도 남는다");
    assert_eq!((v["autoMerge"]["merged"].as_bool(), v["autoMerge"]["reason"].as_str()), (Some(false), Some(word)), "{v}");
    assert_eq!(main_tip(h), before, "병합하지 않는다");
    assert_eq!(run_of(&h.o, run).merge.unwrap().stopped.unwrap().reason, word);
    let e = actions(h, run, "auto_merge_stopped");
    assert_eq!((e.len(), e[0].actor, e[0].outcome.as_str()), (1, Actor::Server, word), "장부에 한 줄 — 재시도 없음");
    let notices = h.o.notices_view();
    let n = notices.as_array().unwrap().iter().find(|n| n["kind"] == "auto-merge-stopped").expect("사람 알림").clone();
    assert_eq!(n["detail"], word);
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn auto_merge_stops_without_a_verify_command() {
    let _g = super::tests_stage4::serial();
    let h = harness("auto-noverify");
    let (run, _c) = album(&h, None);
    turn_on(&h, &run);
    let before = main_tip(&h);
    let v = h.o.complete_run(&run).unwrap();
    assert_stopped(&h, &run, &before, &v, "no-verify-command");
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn auto_merge_stops_on_a_verify_override() {
    let _g = super::tests_stage4::serial();
    let h = harness("auto-override");
    let (run, _c) = album(&h, Some(CMD));
    turn_on(&h, &run);
    edit(&h, &run, |r| {
        let j = r.jobs.iter_mut().find(|j| j.phase == JobPhase::Integrated).unwrap();
        j.override_ = Some(VerifyOverride {
            failed_job_id: "job-x".into(),
            verify_id: "v".into(),
            candidate: j.candidate.clone().unwrap(),
            old: j.old.clone().unwrap(),
            by: Reviewer::Human,
            at: 1,
        });
    });
    let before = main_tip(&h);
    let v = h.o.complete_run(&run).unwrap();
    assert_stopped(&h, &run, &before, &v, "verify-overridden");
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn auto_merge_stops_on_a_waiver() {
    let _g = super::tests_stage4::serial();
    let h = harness("auto-waived");
    let (run, _c) = album(&h, Some(CMD));
    turn_on(&h, &run);
    edit(&h, &run, |r| {
        r.accepted[0].waived.push(Waiver { rule: "judgment".into(), role: Some("j".into()), role_name: None, need: 1, have: 0 });
    });
    let before = main_tip(&h);
    let v = h.o.complete_run(&run).unwrap();
    assert_stopped(&h, &run, &before, &v, "waived");
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn auto_merge_reads_the_accept_rules_of_the_current_config() {
    let _g = super::tests_stage4::serial();
    let h = harness("auto-rules");
    let (run, _c) = album(&h, Some(CMD));
    turn_on(&h, &run);
    // 수락 뒤 사람이 규칙을 올렸다 — 지금 구성으로 다시 센다.
    edit(&h, &run, |r| {
        r.album.as_mut().unwrap().accept.require.push(crate::orchestration::config::AcceptRule { role: "judge".into(), passes: 1 });
    });
    let before = main_tip(&h);
    let v = h.o.complete_run(&run).unwrap();
    assert_stopped(&h, &run, &before, &v, "accept-rule-unmet");
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn auto_merge_stops_on_the_pre_merge_checks_and_a_person_finishes_it() {
    let _g = super::tests_stage4::serial();
    let h = harness("auto-dirty");
    let (run, _c) = album(&h, Some(CMD));
    turn_on(&h, &run);
    std::fs::write(h.repo.join("f.txt"), "changed\n").unwrap();
    std::fs::write(h.repo.join("g.txt"), "x\n").unwrap();
    git(&h.repo, &["add", "g.txt"]);
    let before = main_tip(&h);
    let v = h.o.complete_run(&run).unwrap();
    assert_stopped(&h, &run, &before, &v, "dirty");
    assert_eq!(run_of(&h.o, &run).merge.unwrap().stopped.unwrap().detail.as_deref(), Some("2"));
    // 앱은 혼자 다시 시도하지 않는다 — 사람이 치우고 [병합].
    assert_eq!(h.o.run_detail_fresh(&run).unwrap()["merge"]["stopped"]["reason"], "dirty");
    assert_eq!(main_tip(&h), before);
    assert_eq!(actions(&h, &run, "auto_merge_stopped").len(), 1);
    git(&h.repo, &["reset", "-q", "--hard"]);
    assert_eq!(merge(&h, &run)["merged"], true);
    let m = run_of(&h.o, &run).merge.unwrap();
    assert!(m.stopped.is_none(), "병합이 서면 멈춤 기록을 걷는다");
    assert_eq!(m.merged.unwrap().by, Actor::Human);
}

/// 앨범이 에이전트 설정 파일을 바꿨다 — 미리보기가 목록을 싣고(사람 [병합]은 막지 않는다) 자동 병합은 멈춘다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn agent_config_files_warn_and_stop_auto_merge() {
    let _g = super::tests_stage4::serial();
    let h = harness("auto-agent-config");
    let (run, c) = start(&h, Some(CMD), &[]);
    let t = create_task(&h.o, &c, "cfg");
    let base = head(&h.o, &run);
    fake_worker(&h, &run, &t, "cfg", &base, &[(".claude/settings.json", "{}\n"), ("docs/AGENTS.md", "x\n"), ("src/.claude/settings.json", "{}\n"), ("b.txt", "b\n")]);
    accept(&h.o, &c, &run, &t, "acc-cfg");
    turn_on(&h, &run);
    let before = main_tip(&h);
    let v = h.o.complete_run(&run).unwrap();
    assert_stopped(&h, &run, &before, &v, "agent-config");
    assert_eq!(run_of(&h.o, &run).merge.unwrap().stopped.unwrap().detail.as_deref(), Some("3"), "하위 폴더의 .claude/ 도 센다");
    let p = h.o.merge_preview(&run).unwrap();
    assert_eq!(p["state"], "ready", "사람 [병합]은 막지 않는다 — {p}");
    assert_eq!(p["agentConfigFiles"], json!([".claude/settings.json", "docs/AGENTS.md", "src/.claude/settings.json"]));
    assert_eq!(merge(&h, &run)["merged"], true);
    assert_eq!(run_of(&h.o, &run).merge.unwrap().merged.unwrap().by, Actor::Human);
}

#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn auto_merge_stops_when_the_album_gate_fails() {
    let _g = super::tests_stage4::serial();
    let h = harness("auto-gate");
    let (run, _c) = album(&h, Some(CMD));
    // 위험 확인 없이 켜진 구성은 관문이 닫는다.
    edit(&h, &run, |r| {
        let a = r.album.as_mut().unwrap();
        a.auto_merge = true;
        a.verify_auto = false;
        a.risk_confirmed_at = None;
    });
    let before = main_tip(&h);
    let v = h.o.complete_run(&run).unwrap();
    assert_stopped(&h, &run, &before, &v, "role-invalid");
}

/// 장부 판정 — 내보낸 머리가 검증된 후보가 아니면([조정]으로 사람이 올린 머리) 무인으로 넣지 않는다 · 끝나지 않은 앨범 · 보류도.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn blocker_requires_a_verified_head_and_a_done_run() {
    let _g = super::tests_stage4::serial();
    let h = harness("auto-pure");
    let (run, _c) = album(&h, Some(CMD));
    let mut r = run_of(&h.o, &run);
    let album = r.album.clone().unwrap();
    assert_eq!(auto_merge_blocker(&r, &album), Some("run-state"), "앨범이 아직 산다");
    r.state = RunState::Stopped;
    assert_eq!(auto_merge_blocker(&r, &album), Some("run-state"), "중단은 제외");
    r.state = RunState::Done;
    assert_eq!(auto_merge_blocker(&r, &album), None);
    let mut shared = r.clone();
    shared.attempts[0].workspace = WorkspaceMode::Shared;
    assert_eq!(auto_merge_blocker(&shared, &album), Some("shared-worktree"));
    let mut moved = r.clone();
    moved.integration.as_mut().unwrap().expected_head = "2".repeat(40);
    assert_eq!(auto_merge_blocker(&moved, &album), Some("head-not-verified"));
    let mut held = r.clone();
    held.hold = Some(RunHold { reason: HoldReason::CleanupPending, at: 1, detail: None });
    assert_eq!(auto_merge_blocker(&held, &album), Some("on-hold"));
    let mut failed = r.clone();
    let j = failed.jobs.iter_mut().find(|j| j.phase == JobPhase::Integrated).unwrap();
    j.verify.as_mut().unwrap().outcome = VerifyOutcome::Fail;
    assert_eq!(auto_merge_blocker(&failed, &album), Some("verify-not-passed"));
    let mut none = r.clone();
    none.accepted.clear();
    assert_eq!(auto_merge_blocker(&none, &album), Some("no-accepted"));
}

/// 깨움 허용 목록은 그대로 — 병합 낱말은 프로듀서를 깨우지 않는다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn merge_words_do_not_wake_the_producer() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-wake");
    let (run, _c) = album(&h, None);
    edit(&h, &run, |r| {
        let from = r.seq;
        r.bump(1, Actor::Human, "integration_merged", Some("main"), "abc1234");
        r.bump(1, Actor::Server, "integration_auto_merged", Some("main"), "abc1234");
        r.bump(1, Actor::Server, "auto_merge_stopped", None, "dirty");
        let scan = super::wake::wake_items(r, from, r.seq);
        assert!(scan.items.is_empty());
    });
}

/// **AI 에는 길이 없다** — MCP 역할 전부 목록 · 디스패치 · 미리 허용에 없고, MCP 쪽 소스에 병합 몸을 부르는 곳이 없다.
#[test]
#[cfg_attr(not(feature = "slow-tests"), ignore = "느린 테스트 — cargo test --features slow-tests")]
fn album_merge_has_no_mcp_path() {
    let _g = super::tests_stage4::serial();
    let h = harness("merge-mcp");
    let (run, c) = album(&h, None);
    let callers = [
        c.clone(),
        Caller::Global,
        Caller::SideChat { chat: "side".into() },
        Caller::Tile { stream: "tile".into() },
        Caller::Producer { chat: "pc-writer".into(), proc: crate::server::chat_proc::ProcId::next() },
        Caller::Worker { run_id: run.clone(), gen: 1, attempt_id: "worker".into() },
        Caller::Reviewer { run_id: run.clone(), gen: 1, attempt_id: "judge".into() },
    ];
    for tool in ["orchestration_merge", "orchestration_merge_preview", "merge", "merge_album", "auto_merge", "set_auto_merge"] {
        for caller in &callers {
            assert!(!super::is_tool_for(caller, tool), "{tool}");
            let e = h.o.call_tool(caller, tool, Some(&json!({}))).unwrap_err();
            assert!(e.contains("Unknown tool"), "{tool}: {e}");
        }
        assert!(!super::preallowed_tools().any(|name| name == tool), "{tool}");
    }
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
    let mut files = vec![root.join("mcp.rs"), root.join("orchestration/tools.rs"), root.join("orchestration/start.rs"), root.join("server/ai.rs")];
    files.extend(std::fs::read_dir(root.join("mcp")).unwrap().flatten().map(|e| e.path()).filter(|p| p.extension().is_some_and(|x| x == "rs")));
    for path in files {
        let src = std::fs::read_to_string(&path).unwrap();
        // (`complete_run` 설명의 결과 칸 이름 `autoMerge` 는 읽기 — 몸을 부르는 낱말만 본다.)
        for word in ["merge_album", "merge_preview", "orchestration_merge", "auto_merge", "export_and_merge"] {
            assert!(!src.contains(word), "{}: {word}", path.display());
        }
    }
    // 조정자의 보기에는 병합 칸이 없다(사람 보드만).
    assert!(h.o.lock().runs.get(&run).map(|s| super::store::view(s, 0, false)).unwrap().get("merge").is_none());
}
