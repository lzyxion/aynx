//! `/album` 구성 짓기 — 사람 화면 없이 서버가 짓는다(설계 docs/log/2026-12-13-orchestration-in-tile.md 5.3 · 5.4). 사람 op `producer_tile_album` 만 부른다.
//!
//! - **위험 칸은 이어 가지 않는다** — verifyAuto · planTools · autoMerge 는 늘 꺼지고 멤버 Full 은 Edit 로 내린다. 켜는 길은 [앨범 권한](위험 확인) 하나다.
//! - 허용 명령은 빈 목록 — 사용자 Allow 규칙 + [이 앨범 동안 허용] 이 대신한다. 검증 명령 · 한도 · 깨움 상한은 같은 저장소 지난번 값이다.
//! - 모드는 출발 타일의 권한 모드 칩이 정한다([`chip_mode`]) — 계획 · 읽기 전용은 앨범을 열지 않는다.

use serde_json::{json, Value};

use super::album_start::{AlbumInput, AlbumLimits, LastAlbum, MemberInput};
use super::artists::Artists;
pub(crate) use super::model::AlbumMode;
use super::model::MemberGrade;
use super::store::{OrchError, Orchestration};
use super::verify::VerifyInput;
use crate::orchestration::config::{self as repo, AcceptRule, AcceptRules, RoleKind};

/// 칩 → 앨범 모드. `full_not_carried` = 칩의 전체 접근을 앨범에 잇지 않았다(그 자리는 Edit — [앨범 권한] 의 위험 확인으로만 Full).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct ChipMode {
    pub mode: AlbumMode,
    pub full_not_carried: bool,
}

/// 순수 — 칩 값(`perm` · Codex 협업 `collab`)을 앨범 모드로. 칩을 모르면(`None` · 모르는 낱말) 가장 좁은 Ask 다.
pub(crate) fn chip_mode(cli: &str, perm: Option<&str>, collab: Option<&str>) -> Result<ChipMode, OrchError> {
    let plan = || OrchError::new("plan-mode", "계획 모드에서는 앨범을 열 수 없습니다");
    let (mode, full) = match cli {
        "claude" => match perm.unwrap_or("default") {
            "plan" => return Err(plan()),
            "acceptEdits" => (AlbumMode::Edits, false),
            "auto" => (AlbumMode::Auto, false),
            // 사용자 설정의 bypass — 칩으로 고를 수 없는 값이라 잇지 않는다
            "bypassPermissions" => (AlbumMode::Edits, true),
            _ => (AlbumMode::Ask, false),
        },
        "codex" => {
            if collab == Some("plan") {
                return Err(plan());
            }
            match perm.unwrap_or("auto") {
                "readOnly" => return Err(OrchError::new("read-only-mode", "읽기 전용 모드에서는 앨범을 열 수 없습니다")),
                "autoReview" => (AlbumMode::Edits, false),
                "fullAccess" => (AlbumMode::Edits, true),
                _ => (AlbumMode::Ask, false),
            }
        }
        // 채팅 타일 칩 낱말(`acceptEdits`) · agy 낱말(`accept-edits`) 둘 다 — 작업자 쪽 대응은 agy 작업자 모드가 따로 정한다
        "agy" => match perm.unwrap_or("default") {
            "plan" => return Err(plan()),
            "acceptEdits" | "accept-edits" => (AlbumMode::Edits, false),
            "auto" => (AlbumMode::Auto, false),
            _ => (AlbumMode::Ask, false),
        },
        _ => return Err(OrchError::new("cli-not-supported", "이 CLI 는 앨범을 열 수 없습니다")),
    };
    Ok(ChipMode { mode, full_not_carried: full })
}

/// 지은 구성 — 시작 몸(`AlbumInput` — [`AlbumInput::validate`] 검사를 지난다)과 응답의 멤버 줄.
pub(crate) struct TileAlbum {
    pub input: AlbumInput,
    pub members: Vec<Value>,
}

/// 멘션 하나 → 아티스트 하나(이름 대소문자 무시). 없으면 `unknown-artist` · 둘 이상이면 `ambiguous-artist`(몸은 그 이름).
fn resolve<'a>(artists: &'a Artists, mention: &str) -> Result<&'a super::artists::Artist, OrchError> {
    let want = mention.trim().trim_start_matches('@').trim().to_lowercase();
    let mut hits = artists.iter().filter(|a| a.name.to_lowercase() == want);
    let first = hits.next().ok_or_else(|| OrchError::new("unknown-artist", mention.trim()))?;
    if hits.next().is_some() {
        return Err(OrchError::new("ambiguous-artist", mention.trim()));
    }
    Ok(first)
}

/// 순수 — 아티스트 목록 · 지난 구성 · 멘션으로 시작 몸을 짓는다. 검사(한도 · 위험)는 부르는 쪽이 [`AlbumInput::validate`] 로.
pub(crate) fn build(artists: &Artists, last: &LastAlbum, mentions: &[String], mode: AlbumMode, external_mcp: Vec<String>) -> Result<TileAlbum, OrchError> {
    let kind_of = |id: &str| artists.iter().find(|a| a.id == id).map(|a| a.kind);
    let (members, require): (Vec<(String, RoleKind)>, Vec<AcceptRule>) = if mentions.is_empty() {
        let members = last.album.members.iter().filter_map(|m| Some((m.artist.clone(), kind_of(&m.artist)?))).collect();
        (members, last.album.accept.require.clone())
    } else {
        let mut members: Vec<(String, RoleKind)> = Vec::new();
        for m in mentions {
            let a = resolve(artists, m)?;
            if !members.iter().any(|(id, _)| *id == a.id) {
                members.push((a.id.clone(), a.kind));
            }
        }
        // 멘션이 판정형을 고르지 않았으면 판정 횟수 0 — 고른 판정형은 지난 횟수(없으면 1)
        let require = members
            .iter()
            .filter(|(_, k)| *k == RoleKind::Judge)
            .map(|(id, _)| AcceptRule {
                role: id.clone(),
                passes: last.album.accept.require.iter().find(|q| q.role == *id).map_or(1, |q| q.passes),
            })
            .collect();
        (members, require)
    };
    if !members.iter().any(|(_, k)| *k == RoleKind::Write) {
        return Err(OrchError::new("no-usable-artist", "작업형 아티스트가 하나 필요합니다"));
    }
    // 판정형은 늘 Read · 작업형은 Edit(Full 은 잇지 않는다)
    let grade = |k: RoleKind| if k == RoleKind::Write { MemberGrade::Edit } else { MemberGrade::Read };
    let view = members
        .iter()
        .filter_map(|(id, k)| {
            let a = artists.iter().find(|a| a.id == *id)?;
            Some(json!({"artist": a.id, "name": a.name, "kind": k.as_str(), "cli": a.cli.as_str(), "grade": grade(*k)}))
        })
        .collect();
    let v = last.verify.as_ref();
    let l = &last.limits;
    let clamp = |n: u32, i: usize| n.clamp(1, repo::LIMIT_TABLE[i].2);
    let input = AlbumInput {
        members: members.iter().map(|(id, k)| MemberInput { artist: id.clone(), grade: grade(*k), allowed_commands: Vec::new() }).collect(),
        accept: AcceptRules { require, max_rework: last.album.accept.max_rework },
        verify: VerifyInput {
            command: v.map(|v| v.command.clone()).unwrap_or_default(),
            timeout_minutes: v.map(|v| v.timeout_minutes),
            auto_run: false,
            keep_dirs: v.map(|v| v.keep_dirs.clone()).unwrap_or_default(),
            cache_key_files: v.map(|v| v.cache_key_files.clone()).unwrap_or_default(),
            extra_env_names: v.map(|v| v.extra_env_names.clone()).unwrap_or_default(),
        },
        limits: AlbumLimits {
            max_concurrent_workers: clamp(l.max_concurrent_workers, 0),
            max_total_workers: clamp(l.max_total_workers, 1),
            coordination_minutes: clamp(l.coordination_minutes, 2),
            turn_minutes: clamp(l.turn_minutes, 3),
            max_reviews: clamp(l.max_reviews, 4),
        },
        plan_tools: false,
        wake_max: last.album.wake_max.min(200),
        risk_confirmed: false,
        auto_merge: false,
        mode,
        external_mcp,
    };
    Ok(TileAlbum { input, members: view })
}

impl Orchestration {
    /// 같은 저장소 지난번 값 + 멘션 + 칩 모드로 `/album` 구성을 짓는다. 파일 읽기(아티스트 · 보관함)는 잠금 밖.
    pub(crate) fn tile_album(&self, repo: &str, mentions: &[String], mode: AlbumMode, external_mcp: Vec<String>) -> Result<TileAlbum, OrchError> {
        let artists = self
            .album_start_inputs(repo)
            .artists
            .map_err(|_| OrchError::new("bad-args", "아티스트 목록을 읽을 수 없습니다"))?;
        let last = self.last_album(repo, &artists);
        build(&artists, &last, mentions, mode, external_mcp)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::orchestration::artists::Artist;
    use crate::orchestration::config::RoleCli;

    fn artist(id: &str, name: &str, kind: RoleKind) -> Artist {
        Artist { id: id.into(), name: name.into(), icon: "claude".into(), cli: RoleCli::Claude, kind, model: String::new(), effort: String::new(), instructions: String::new() }
    }

    fn roster() -> Artists {
        vec![
            artist("a-00000001", "Builder", RoleKind::Write),
            artist("a-00000002", "Reviewer", RoleKind::Judge),
            artist("a-00000003", "Fixer", RoleKind::Write),
        ]
    }

    fn last(artists: &Artists) -> LastAlbum {
        let o = Orchestration::new(None, std::sync::Arc::new(|_: &str, _: Value| {}), None);
        o.last_album("C:/none", artists)
    }

    /// 칩 대응표 전부 — 거절 둘(계획 · 읽기 전용) · 칩을 모르면 Ask · 전체 접근은 Edit + 표지.
    #[test]
    fn chip_mode_table() {
        let m = |cli: &str, perm: Option<&str>, collab: Option<&str>| chip_mode(cli, perm, collab).map(|c| (c.mode, c.full_not_carried)).map_err(|e| e.code);
        assert_eq!(m("claude", Some("default"), None), Ok((AlbumMode::Ask, false)));
        assert_eq!(m("claude", Some("acceptEdits"), None), Ok((AlbumMode::Edits, false)));
        assert_eq!(m("claude", Some("auto"), None), Ok((AlbumMode::Auto, false)));
        assert_eq!(m("claude", Some("plan"), None), Err("plan-mode"));
        assert_eq!(m("claude", Some("bypassPermissions"), None), Ok((AlbumMode::Edits, true)));
        assert_eq!(m("claude", Some("dontAsk"), None), Ok((AlbumMode::Ask, false)));
        assert_eq!(m("claude", None, None), Ok((AlbumMode::Ask, false)));
        assert_eq!(m("codex", Some("auto"), None), Ok((AlbumMode::Ask, false)));
        assert_eq!(m("codex", Some("autoReview"), None), Ok((AlbumMode::Edits, false)));
        assert_eq!(m("codex", Some("fullAccess"), None), Ok((AlbumMode::Edits, true)));
        assert_eq!(m("codex", Some("readOnly"), None), Err("read-only-mode"));
        assert_eq!(m("codex", Some("auto"), Some("plan")), Err("plan-mode"), "Codex 계획은 협업 모드");
        assert_eq!(m("codex", Some("custom"), Some("default")), Ok((AlbumMode::Ask, false)));
        assert_eq!(m("codex", None, None), Ok((AlbumMode::Ask, false)));
        assert_eq!(m("agy", Some("default"), None), Ok((AlbumMode::Ask, false)));
        assert_eq!(m("agy", None, None), Ok((AlbumMode::Ask, false)));
        assert_eq!(m("agy", Some("acceptEdits"), None), Ok((AlbumMode::Edits, false)));
        assert_eq!(m("agy", Some("accept-edits"), None), Ok((AlbumMode::Edits, false)));
        assert_eq!(m("agy", Some("auto"), None), Ok((AlbumMode::Auto, false)));
        assert_eq!(m("agy", Some("plan"), None), Err("plan-mode"));
        assert_eq!(m("agy", Some("custom"), None), Ok((AlbumMode::Ask, false)), "모르는 모드는 가장 좁게");
        assert_eq!(m("gemini", None, None), Err("cli-not-supported"));
    }

    /// 멘션 — 대소문자 무시 일치 · `@` 떼기 · 같은 아티스트 두 번은 하나 · 없는 이름 · 겹치는 이름 · 판정형 없으면 판정 0 · 작업형 없으면 거절.
    #[test]
    fn mentions_pick_members() {
        let a = roster();
        let l = last(&a);
        let names = |t: &TileAlbum| t.input.members.iter().map(|m| (m.artist.clone(), m.grade)).collect::<Vec<_>>();
        let t = build(&a, &l, &["builder".into(), "@REVIEWER".into(), "Builder".into()], AlbumMode::Ask, Vec::new()).unwrap();
        assert_eq!(names(&t), vec![("a-00000001".to_string(), MemberGrade::Edit), ("a-00000002".to_string(), MemberGrade::Read)]);
        assert_eq!(t.input.accept.require, vec![AcceptRule { role: "a-00000002".into(), passes: 1 }]);
        assert_eq!(t.members[1]["kind"], "judge");
        let t = build(&a, &l, &["fixer".into()], AlbumMode::Ask, Vec::new()).unwrap();
        assert_eq!(names(&t), vec![("a-00000003".to_string(), MemberGrade::Edit)]);
        assert!(t.input.accept.require.is_empty(), "판정형을 고르지 않으면 판정 0");
        let e = build(&a, &l, &["nobody".into()], AlbumMode::Ask, Vec::new()).err().unwrap();
        assert_eq!((e.code, e.message.as_str()), ("unknown-artist", "nobody"));
        assert_eq!(build(&a, &l, &["reviewer".into()], AlbumMode::Ask, Vec::new()).err().unwrap().code, "no-usable-artist");
        let mut dup = roster();
        dup.push(artist("a-00000004", "BUILDER", RoleKind::Write));
        let e = build(&dup, &last(&dup), &["Builder".into()], AlbumMode::Ask, Vec::new()).err().unwrap();
        assert_eq!((e.code, e.message.as_str()), ("ambiguous-artist", "Builder"));
        // 멘션이 없으면 지난(없으면 기본) 멤버 — 첫 작업형 Edit + 첫 판정형 Read · 판정 1
        let t = build(&a, &l, &[], AlbumMode::Edits, Vec::new()).unwrap();
        assert_eq!(names(&t), vec![("a-00000001".to_string(), MemberGrade::Edit), ("a-00000002".to_string(), MemberGrade::Read)]);
        assert_eq!(t.input.accept.require.len(), 1);
        assert_eq!(build(&vec![artist("a-00000002", "Reviewer", RoleKind::Judge)], &l, &[], AlbumMode::Ask, Vec::new()).err().unwrap().code, "no-usable-artist");
        assert_eq!(build(&Vec::new(), &last(&Vec::new()), &[], AlbumMode::Ask, Vec::new()).err().unwrap().code, "no-usable-artist");
    }

    /// 위험 칸은 지난번이 켰어도 꺼진 채 · Full 은 Edit · 허용 명령은 비움 · 검증 명령 · 한도 · 깨움 상한 · 판정 횟수는 지난번 값.
    #[test]
    fn risky_fields_are_not_carried() {
        let a = roster();
        let mut l = last(&a);
        l.album.members[0].grade = MemberGrade::Full;
        l.album.members[0].allowed_commands = vec!["cargo test".into()];
        l.album.verify_auto = true;
        l.album.plan_tools = true;
        l.album.auto_merge = true;
        l.album.wake_max = 7;
        l.album.accept.require[0].passes = 2;
        l.album.accept.max_rework = 1;
        l.limits.max_concurrent_workers = 2;
        l.limits.turn_minutes = 45;
        l.verify = Some(crate::orchestration::model::VerifyConfig {
            command: "npm test".into(),
            command_sha: String::new(),
            timeout_minutes: 9,
            auto_run: true,
            keep_dirs: vec!["node_modules".into()],
            cache_key_files: Vec::new(),
            extra_env_names: Vec::new(),
        });
        let t = build(&a, &l, &[], AlbumMode::Auto, vec!["github".into()]).unwrap();
        let i = &t.input;
        assert_eq!(i.members[0].grade, MemberGrade::Edit);
        assert!(i.members.iter().all(|m| m.allowed_commands.is_empty()));
        assert!(!i.plan_tools && !i.auto_merge && !i.risk_confirmed && !i.verify.auto_run);
        assert_eq!((i.verify.command.as_str(), i.verify.timeout_minutes, i.verify.keep_dirs.len()), ("npm test", Some(9), 1));
        assert_eq!((i.wake_max, i.accept.max_rework, i.accept.require[0].passes), (7, 1, 2));
        assert_eq!((i.limits.max_concurrent_workers, i.limits.turn_minutes), (2, 45));
        assert_eq!((i.mode, i.external_mcp.clone()), (AlbumMode::Auto, vec!["github".to_string()]));
        // 멘션으로 고른 판정형도 지난 횟수를 잇는다
        let t = build(&a, &l, &["builder".into(), "reviewer".into()], AlbumMode::Ask, Vec::new()).unwrap();
        assert_eq!(t.input.accept.require[0].passes, 2);
        // 시작 검사를 위험 확인 없이 지난다
        let (album, limits, verify) = t.input.validate(1).unwrap();
        assert!(!album.verify_auto && album.risk_confirmed_at.is_none());
        assert_eq!(limits.turn_minutes, 45);
        assert!(!verify.unwrap().auto_run);
    }
}
