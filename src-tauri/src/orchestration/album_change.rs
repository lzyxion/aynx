//! 사람의 앨범 권한 · 이름 변경. 파일 읽기는 잠금 밖, rev 비교부터 장부 · 저장 요청 · 이벤트까지 한 잠금이다.
//! 검증 설정(`AlbumNext.verify`)은 **첫 검증이 서기 전까지만** 바뀐다(`verify-locked`) — 후보별 사람 확인이 명령 해시에 묶이기 때문이다.
//! 명령을 넣거나 바꾸면 넓힘(`_widen` · 위험 확인)이고 `command_sha` 는 서버가 다시 짓는다.

use serde::Deserialize;
use serde_json::{json, Value};

use super::album::{verify_widens, widens, RunInputs};
use super::album_start::{member_shape, AlbumLimits, MemberInput};
use super::model::*;
use super::store::{human_slot, reason, state_error, OrchError, Orchestration};
use super::verify::{validate_input, verify_locked, VerifyInput};
use crate::audit::{AuditAlbumMember, OrchestrationAudit};
use crate::orchestration::config::{self as repo, AcceptRules, RoleKind};

/// 부분 패치가 아니다(검증 · 모드 · 외부 MCP · 한도는 칸 없음 = 그대로). 서버 메타데이터는 이 몸에 들어올 수 없다.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct AlbumNext {
    pub members: Vec<MemberInput>,
    pub accept: AcceptRules,
    pub verify_auto: bool,
    pub plan_tools: bool,
    pub wake_max: u32,
    /// 칸 없음 = 꺼짐(켜진 값만 싣는다 — 판 26 서버의 `deny_unknown_fields` 가 새 칸을 거절하지 않게).
    #[serde(default)]
    pub auto_merge: bool,
    /// 칸 없음 = 지금 모드 그대로(옛 화면의 몸도 받는다). 넓히면(`Ask < Edits < Auto`) `_widen` 이어야 한다.
    #[serde(default)]
    pub mode: Option<AlbumMode>,
    /// 칸 없음 = 지금 목록 그대로. 새 이름이 늘면 넓힘이다.
    #[serde(default)]
    pub external_mcp: Option<Vec<String>>,
    /// 칸 없음 = 지금 검증 그대로. 있으면 검증 설정 전체(명령이 비면 검증 없음) — 첫 검증이 선 뒤에 다르면 `verify-locked`.
    #[serde(default)]
    pub verify: Option<VerifyNext>,
    pub limits: Option<AlbumLimits>,
}

/// [앨범 권한] 의 검증 칸. 해시 · 자동 실행은 받지 않는다(해시는 서버가 짓고 자동 실행은 앨범의 `verifyAuto`).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct VerifyNext {
    pub command: String,
    #[serde(default)]
    pub timeout_minutes: Option<u32>,
    #[serde(default)]
    pub keep_dirs: Vec<String>,
    #[serde(default)]
    pub cache_key_files: Vec<String>,
    #[serde(default)]
    pub extra_env_names: Vec<String>,
}

/// 해시 · 자동 실행 칸을 빼고 같은가 — 잠긴 뒤에도 같은 값을 다시 보내는 몸은 받는다.
fn same_verify(a: Option<&VerifyConfig>, b: Option<&VerifyConfig>) -> bool {
    match (a, b) {
        (None, None) => true,
        (Some(a), Some(b)) => {
            a.command == b.command
                && a.timeout_minutes == b.timeout_minutes
                && a.keep_dirs == b.keep_dirs
                && a.cache_key_files == b.cache_key_files
                && a.extra_env_names == b.extra_env_names
        }
        _ => false,
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SetBody {
    run_id: String,
    expect_rev: u32,
    next: AlbumNext,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct WidenBody {
    run_id: String,
    expect_rev: u32,
    next: AlbumNext,
    risk_confirmed: bool,
}

/// 작업자 승인 결정 — 사람 op 하나(Tauri 전용 · 원격 REAUTH). MCP · 메신저 · 프로듀서에는 이 op 가 없다.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DecideBody {
    run_id: String,
    approval_id: String,
    decision: ApprovalDecision,
}

/// 앨범 기억 허용 지우기 — 사람 op 하나(Tauri 전용 · 좁히기라 원격 ALLOW). MCP · 메신저 · 프로듀서에는 이 op 가 없다.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AllowRemoveBody {
    run_id: String,
    approval_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct RenameBody {
    run_id: String,
    name: String,
}

fn bad(text: &str) -> OrchError {
    OrchError::new("bad-args", text)
}

fn body<T: for<'de> Deserialize<'de>>(value: Value) -> Result<T, OrchError> {
    serde_json::from_value(value).map_err(|_| bad("앨범 변경 몸이 올바르지 않습니다"))
}

/// 사람 op 전용 입구. MCP 도구에는 등록하지 않는다.
pub(crate) fn handle(op: &str, value: Value, o: &Orchestration) -> Result<Value, OrchError> {
    match op {
        "orchestration_album_set" => {
            let b: SetBody = body(value)?;
            o.change_album(&b.run_id, b.expect_rev, b.next, false, false)
        }
        "orchestration_album_widen" => {
            let b: WidenBody = body(value)?;
            o.change_album(&b.run_id, b.expect_rev, b.next, true, b.risk_confirmed)
        }
        "orchestration_rename_album" => {
            let b: RenameBody = body(value)?;
            o.rename_album(&b.run_id, &b.name)
        }
        "orchestration_worker_approval_decide" => {
            let b: DecideBody = serde_json::from_value(value).map_err(|_| bad("승인 결정 몸이 올바르지 않습니다"))?;
            o.worker_approval_decide(&b.run_id, &b.approval_id, b.decision)
        }
        "orchestration_album_allow_remove" => {
            let b: AllowRemoveBody = serde_json::from_value(value).map_err(|_| bad("기억 허용 지우기 몸이 올바르지 않습니다"))?;
            o.album_allow_remove(&b.run_id, &b.approval_id)
        }
        _ => Err(bad("모르는 앨범 변경 명령입니다")),
    }
}

impl Orchestration {
    fn change_album(&self, id: &str, expect_rev: u32, mut next: AlbumNext, allow_widen: bool, confirmed: bool) -> Result<Value, OrchError> {
        let inputs = self.album_inputs(id);
        let (result, audit) = {
            let mut g = self.lock();
            let now = self.now();
            let slot = human_slot(&mut g, id)?;
            let run = &mut slot.run;
            if !run.state.active() {
                return Err(state_error(run.state));
            }
            let old = run.album.as_ref().ok_or_else(|| bad("앨범 구성이 없습니다"))?;
            if expect_rev != old.rev {
                return Err(OrchError::new("album-changed", "앨범 권한이 바뀌었습니다 — 다시 읽고 적용하세요"));
            }
            if next.members.len() > repo::ROLES_MAX || next.wake_max > 200 || next.accept.max_rework > repo::REWORK_MAX {
                return Err(bad("앨범 멤버 · 깨움 · 되돌림 한도가 올바르지 않습니다"));
            }
            let verify = match next.verify.take() {
                None => run.verify.clone(),
                Some(v) => {
                    let input = VerifyInput {
                        command: v.command,
                        timeout_minutes: v.timeout_minutes,
                        auto_run: false,
                        keep_dirs: v.keep_dirs,
                        cache_key_files: v.cache_key_files,
                        extra_env_names: v.extra_env_names,
                    };
                    let cfg = validate_input(input, false).map_err(|e| if e.code == reason::INVALID_ARGUMENT { bad(&e.message) } else { e })?;
                    if !same_verify(run.verify.as_ref(), cfg.as_ref()) && verify_locked(run) {
                        return Err(OrchError::new("verify-locked", "첫 검증이 선 뒤에는 검증 설정을 바꿀 수 없습니다"));
                    }
                    cfg
                }
            };
            if (next.verify_auto || next.auto_merge) && verify.as_ref().is_none_or(|v| v.command.is_empty()) {
                return Err(OrchError::new("no-verify-command", "검증 명령이 없는 앨범입니다"));
            }
            let artists = inputs.artists.as_ref().map_err(|_| bad("아티스트 목록을 읽을 수 없습니다"))?;
            let rev = old.rev.checked_add(1).ok_or_else(|| bad("앨범 구성 판이 상한에 닿았습니다"))?;
            let mut members = member_shape(&next.members, &next.accept)?;
            for m in &mut members {
                let a = artists
                    .iter()
                    .find(|a| a.id == m.artist)
                    .ok_or_else(|| OrchError::new("unknown-role", "목록에 없는 아티스트입니다"))?;
                if a.kind == RoleKind::Judge && (m.grade != MemberGrade::Read || !m.allowed_commands.is_empty()) {
                    return Err(bad("판정형은 읽기 전용이어야 합니다"));
                }
                // agy 는 앱의 권한 답 말고는 막는 것이 없다 — 전체 접근은 주지 않는다(`album::pick_role` 과 같은 거절)
                if a.cli == repo::RoleCli::Agy && m.grade == MemberGrade::Full {
                    return Err(OrchError::new("agy-no-full", "Antigravity 아티스트는 전체 접근 등급을 쓸 수 없습니다"));
                }
                let previous = old.members.iter().find(|p| p.artist == m.artist);
                m.name = previous.map_or_else(|| a.name.clone(), |p| p.name.clone());
                m.joined_rev = previous.map_or(rev, |p| p.joined_rev);
            }
            if next.accept.require.iter().any(|q| {
                !members.iter().any(|m| m.artist == q.role) || !artists.iter().any(|a| a.id == q.role && a.kind == RoleKind::Judge)
            }) {
                return Err(bad("필수 판정은 앨범의 판정형 멤버만 가리킬 수 있습니다"));
            }
            let mut new = AlbumConfig {
                rev,
                members,
                accept: next.accept,
                verify_auto: next.verify_auto,
                plan_tools: next.plan_tools,
                wake_max: next.wake_max,
                risk_confirmed_at: None,
                changed_at: now,
                auto_merge: next.auto_merge,
                mode: next.mode.unwrap_or(old.mode),
                external_mcp: match next.external_mcp {
                    Some(names) => super::album_start::external_mcp_names(names)?,
                    None => old.external_mcp.clone(),
                },
            };
            let verify_changed = !same_verify(run.verify.as_ref(), verify.as_ref());
            let verify_widened = verify_changed && verify_widens(run.verify.as_ref(), verify.as_ref());
            let (limits, limits_widened) = match next.limits {
                Some(input) => {
                    if !matches!(run.state, RunState::Running | RunState::Paused) || now >= run.execution_deadline_at {
                        return Err(OrchError::new("run-stopped", "실행이 끝난 스웜의 한도는 바꿀 수 없습니다"));
                    }
                    input.apply(run.limits)?
                }
                None => (run.limits, false),
            };
            let widened = widens(old, &new) || verify_widened || limits_widened;
            if widened && !allow_widen {
                return Err(OrchError::new("widens", "앨범 권한 넓히기 재확인이 필요합니다"));
            }
            let risky = new.verify_auto || new.plan_tools || new.auto_merge || new.members.iter().any(|m| m.grade == MemberGrade::Full);
            let new_risk = (!old.verify_auto && new.verify_auto)
                || (!old.plan_tools && new.plan_tools)
                || (!old.auto_merge && new.auto_merge)
                || new.members.iter().any(|m| {
                    m.grade == MemberGrade::Full && !old.members.iter().any(|p| p.artist == m.artist && p.grade == MemberGrade::Full)
                });
            // 이미 확인한 위험을 유지하며 좁히는 _set은 그 확인을 잇는다. 새 위험은 반드시 다시 확인한다 — 검증 명령을 넣거나 넓히는 것도.
            if ((risky && (new_risk || old.risk_confirmed_at.is_none())) || verify_widened) && !confirmed {
                return Err(OrchError::new("risk-not-confirmed", "위험 확인이 필요합니다"));
            }
            new.risk_confirmed_at = if !risky {
                None
            } else if confirmed {
                Some(now)
            } else {
                old.risk_confirmed_at
            };
            let mut audit = change_audit(run.gen, &new, widened);
            if limits != run.limits {
                if limits.coordination_minutes != run.limits.coordination_minutes {
                    let (coordination, execution) = limits.deadlines(run.created_at);
                    if coordination <= now {
                        return Err(OrchError::new("deadline-passed", "조율 시간은 이미 지난 시각으로 바꿀 수 없습니다"));
                    }
                    run.coordination_deadline_at = coordination;
                    run.execution_deadline_at = execution;
                    // 시간 차단만 해제한다. 재개와 조정자 깨움은 사람의 resume을 거친다.
                    if run.pause_reason.as_deref() == Some("coordination-limit") {
                        run.pause_reason = Some("human".into());
                    }
                }
                run.limits = limits;
                audit.limits = Some(super::store::audit_limits(&limits));
            }
            if verify_changed {
                // 글자는 싣지 않는다 — 길이 · 해시만(앨범 시작 감사와 같은 칸).
                audit.command_len = Some(verify.as_ref().map_or(0, |v| v.command.chars().count() as u32));
                audit.command_sha = verify.as_ref().map(|v| v.command_sha.clone());
                run.verify = verify;
            }
            run.album = Some(new);
            run.bump(now, Actor::Human, "album_changed", None, &format!("rev {rev}"));
            slot.inputs_seen = Some(RunInputs::Album(inputs));
            let result = json!({"runId": id, "rev": rev, "widened": widened, "latestSeq": slot.run.seq});
            self.after_change(&g, id);
            (result, audit)
        };
        self.audit("album_changed", id, audit);
        if next.limits.is_some() {
            self.drain_pending_mentions(id);
        }
        Ok(result)
    }

    fn rename_album(&self, id: &str, name: &str) -> Result<Value, OrchError> {
        if !super::album_start::name_ok(name) || name.trim().is_empty() {
            return Err(bad("앨범 이름은 제어 문자 없이 1~80자여야 합니다"));
        }
        let now = self.now();
        let mut g = self.lock();
        let slot = human_slot(&mut g, id)?;
        if !slot.run.state.active() {
            return Err(state_error(slot.run.state));
        }
        if slot.run.album.is_none() {
            return Err(bad("앨범 구성이 없습니다"));
        }
        slot.run.name = name.trim().into();
        slot.run.bump(now, Actor::Human, "album_renamed", None, "renamed");
        let result = json!({"runId": id, "name": slot.run.name, "latestSeq": slot.run.seq});
        self.after_change(&g, id);
        Ok(result)
    }
}

fn change_audit(gen: u32, album: &AlbumConfig, widened: bool) -> OrchestrationAudit {
    OrchestrationAudit {
        gen,
        actor: "human".into(),
        rev: Some(album.rev),
        widened: Some(widened),
        members: Some(
            album
                .members
                .iter()
                .map(|m| AuditAlbumMember {
                    artist: m.artist.clone(),
                    grade: match m.grade {
                        MemberGrade::Read => "read",
                        MemberGrade::Edit => "edit",
                        MemberGrade::Full => "full",
                    }
                    .into(),
                })
                .collect(),
        ),
        allowed_commands: Some(album.members.iter().map(|m| m.allowed_commands.len() as u32).sum()),
        verify_auto: Some(album.verify_auto),
        plan_tools: Some(album.plan_tools),
        auto_merge: Some(album.auto_merge),
        wake_max: Some(album.wake_max),
        ..Default::default()
    }
}
