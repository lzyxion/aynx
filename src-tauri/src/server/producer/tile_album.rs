//! 채팅 타일의 `/swarm` — 사람 op `producer_tile_album`(Tauri 전용 · 원격 창은 REAUTH)이 그 자리 대화를 프로듀서로 바꾼다
//! (설계 docs/log/2026-12-13-orchestration-in-tile.md 4.1 · 5.1). 서버는 `/swarm` 글을 보지 않는다 — 몸은 목표 · 멘션 이름뿐이다.
//!
//! - **산 채팅 타일의 인자 · 도구 · 토큰은 바꾸지 않는다**(→ docs/invariants.md 전문 9). 프로듀서는 그 대화에서 **갈라 와** 새로 서고(`pc-` 새 id ·
//!   `issue_producer` 새 신원), 첫 말까지 보낸 **뒤에** 출발 타일 항목을 닫는다(토큰 먼저 — 채팅 타일 닫기 길). 그 전의 실패는 타일을 그대로 두고 이유 코드.
//!   타일 토큰으로 조율 도구를 쓰는 길은 없다.
//! - 구성은 서버가 짓는다(`orchestration::album_tile`) — 멘션 · 같은 저장소 지난번 값 · 칩 모드. 위험 칸은 잇지 않는다.
//! - 같은 `(tile, clientId)` 재시도는 첫 결과(`album.rs` 의 `STARTS` 를 함께 쓴다 — 시작 op 끼리 직렬).

use super::album::{cli, fork_repo, open_prepared, worktree_dir, Opening, STARTS};
use super::*;
use crate::orchestration::album_start::{checkpoint, name_ok, repository, ProducerConfig, StartRun};
use crate::orchestration::album_tile::chip_mode;
use crate::server::chat_tile::album::{self as tile, Source};

const MENTIONS_MAX: usize = 16;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct TileBody {
    tile: String,
    client_id: String,
    /// 목표 — `/swarm` 과 멘션을 뗀 글.
    text: String,
    #[serde(default)]
    mentions: Vec<String>,
    #[serde(default)]
    name: Option<String>,
    /// 화면 언어 — 프로듀서 고정 지침의 화면 이름(앱 글)만 고른다.
    #[serde(default)]
    locale: Option<String>,
}

pub(super) fn start(value: Value) -> Result<Value, WireError> {
    let b: TileBody = serde_json::from_value(value).map_err(|_| fail("bad-args", "/swarm 요청 형식이 올바르지 않습니다"))?;
    // 멱등 조회가 먼저 — 성공 뒤의 재시도에는 출발 타일이 이미 없다.
    let mut starts = lock(&STARTS);
    let key = (b.tile.clone(), b.client_id.clone());
    if let Some(first) = starts.get(&key) {
        return Ok(first.clone());
    }
    let result = once(b);
    if let Ok(first) = &result {
        starts.insert(key, first.clone());
    }
    result
}

fn once(b: TileBody) -> Result<Value, WireError> {
    if b.text.trim().is_empty()
        || b.text.len() > TEXT_MAX
        || b.client_id.is_empty()
        || b.client_id.len() > 128
        || !word_ok(&b.client_id)
        || b.mentions.len() > MENTIONS_MAX
        || b.mentions.iter().any(|m| m.trim().is_empty() || m.chars().count() > 64 || m.chars().any(char::is_control))
        || b.name.as_ref().is_some_and(|n| !name_ok(n))
    {
        return Err(fail("bad-args", "/swarm 입력이 올바르지 않습니다"));
    }
    // 확인과 함께 그 타일의 새 턴을 막는다 — 닫기 전에 사람 글이 끼어 죽지 않게. 실패하면 푼다.
    let src = tile::source(&b.tile)?;
    let out = from_tile(&b, &src);
    match &out {
        // 프로듀서가 서고 첫 말까지 간 뒤에야 닫는다(토큰 먼저).
        Ok(_) => {
            tile::close(&b.tile);
        }
        Err(_) => tile::release(&b.tile),
    }
    out
}

fn from_tile(b: &TileBody, src: &Source) -> Result<Value, WireError> {
    let cli = cli(src.cli)?;
    // 빈 강도 = 칸 없음(CLI 기본) — Run · 띄우기 인자에 빈 값이 새지 않게
    let effort = blank_none(src.effort.clone());
    let chip = chip_mode(src.cli, src.perm.as_deref(), src.collab.as_deref()).map_err(|e| fail(e.code, e.message))?;
    // 대화의 기록 폴더(Codex 조정자 임시 자리면 Run 저장소) 또는 서버가 예약한 타일 폴더.
    // agy 는 타일 폴더 — agy 대화의 cwd 는 처음 세션 때 고정이고 타일은 그 폴더로 열린다(agy 메타 캐시는 늦게 오른다)
    let repo = match &src.conversation {
        Some(conv) if cli != Cli::Agy => fork_repo(cli, conv, &src.cwd)?,
        _ => repository(&src.cwd).map_err(|e| fail(e.code, e.message))?,
    };
    let o = orch().ok_or_else(|| fail("unavailable", "오케스트레이션이 없습니다"))?;
    let built = o.tile_album(&repo, &b.mentions, chip.mode, src.external_mcp.clone()).map_err(|e| fail(e.code, e.message))?;
    let (album, limits, verify) = built.input.validate(now_ms()).map_err(|e| fail(e.code, e.message))?;
    checkpoint("shape").map_err(|e| fail(e.code, e.message))?;
    let name = b
        .name
        .as_deref()
        .map(str::trim)
        .filter(|n| !n.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| b.text.trim().lines().next().unwrap_or("").chars().take(40).collect());
    let chat = format!("{ID_PREFIX}{}", crate::orchestration::spawn::new_uuid().ok_or_else(|| fail("uuid", "no randomness"))?);
    let mut prepared = o
        .prepare_album(
            StartRun { name, repo: repo.clone(), worktree_dir: worktree_dir(&repo)?, limits, verify },
            album,
            ProducerConfig { cli: src.cli.to_string(), model: src.model.clone(), effort: effort.clone() },
        )
        .map_err(|e| fail(e.code, e.message))?;
    let mut r = open_prepared(
        &mut prepared,
        Opening {
            chat,
            cli,
            model: src.model.clone(),
            effort,
            fork_from: src.conversation.clone(),
            client_id: b.client_id.clone(),
            text: b.text.clone(),
            lang: screen_lang(b.locale.as_deref()),
        },
    )?;
    r["repo"] = json!(repo);
    r["members"] = json!(built.members);
    r["mode"] = json!(chip.mode.as_str());
    if chip.full_not_carried {
        r["fullNotCarried"] = json!(true);
    }
    Ok(r)
}
