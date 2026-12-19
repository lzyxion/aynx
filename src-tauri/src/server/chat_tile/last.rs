//! 새 채팅 타일이 물려받는 사람의 마지막 고르기 — CLI 별 `{ model, effort, permMode, compactAt }` 한 줄씩. `<데이터 루트>/chat-tile/last.json` 한 장(낱말 · 수뿐).
//!
//! - **적는 곳은 사람 op 넷의 성공뿐** — `op_set_model` · `op_set_effort`(그 채팅의 고친 뒤 모델 · 강도 한 쌍) · `op_set_perm_mode` · `op_set_compact_at`. 어느 창이 불렀든 같다.
//! - `compactAt`(자동 압축 기준 · 5–95 %)만 새 타일의 물려받기가 아니다 — 그 CLI 의 **모든** 채팅 타일에 걸리는 값이고(서버가 띄우기 · 사람 보내기에서 읽는다)
//!   없으면 CLI 기본이다. agy 줄에는 없다.
//!   `shape`(CLI 가 옮긴 모드) · `op_decide`([늘 허용] 의 모드 제안) · open · 메신저 다리 · CLI 가 알린 기본은 적지 않는다(시험 `last_written_only_by_human_ops`).
//! - 채팅 잠금을 놓은 뒤 부른다 — 이 파일의 잠금 하나만 쥐고 디스크에 쓴다.
//! - 계획(Claude · agy `plan`) · 칩 밖 모드 · 틀린 낱말은 읽을 때도 쓸 때도 버린다. Codex 전체 접근은 칩 값이라 기억한다.
//!   Codex 협업 모드(계획)도 기억하지 않는다(`op_set_collab_mode` 는 여기를 부르지 않는다). 속도 등급은 없다. Default(모델 `""`)도 기억이다.
//! - 바뀌면 [`EVENT`] 로 표를 방송한다(GUI 가 그대로 창에 중계 — 다른 창의 사본을 맞춘다).

use std::path::PathBuf;
use std::sync::Mutex;

use serde_json::{json, Map, Value};

use super::{cli_name, hub, lock, open_mode_ok};
use crate::side_chat::event::{compact_at_ok, model_ok, word_ok};
use crate::side_chat::Cli;

pub(crate) const EVENT: &str = "chat-tile-last";

static FILE: Mutex<()> = Mutex::new(());

#[derive(Clone, Default, PartialEq, Debug)]
struct Pick {
    model: String,
    effort: String,
    perm_mode: Option<String>,
    compact_at: Option<u8>,
}

fn path() -> Option<PathBuf> {
    // 시험은 가짜 루트에만 — 사용자 데이터 폴더에 쓰지 않는다
    #[cfg(test)]
    if lock(&super::FAKE).is_none() {
        return None;
    }
    Some(super::launch::chat_tile_root()?.join("last.json"))
}

/// 계획은 한 작업의 모드라 새 타일에 잇지 않는다(Codex 계획은 권한 모드가 아니라 여기에 오지 않는다).
fn mode_ok(cli: Cli, m: &str) -> bool {
    m != "plan" && open_mode_ok(cli, m)
}

fn effort_ok(e: &str) -> bool {
    e.is_empty() || word_ok(e)
}

fn pick_of(cli: Cli, v: &Value) -> Option<Pick> {
    let o = v.as_object()?;
    let s = |k: &str| o.get(k).and_then(Value::as_str).unwrap_or("");
    let (model, effort) = (s("model"), s("effort"));
    if !model_ok(model) || !effort_ok(effort) {
        return None;
    }
    let perm_mode = o.get("permMode").and_then(Value::as_str).filter(|m| mode_ok(cli, m)).map(str::to_string);
    let compact_at = o.get("compactAt").and_then(Value::as_u64).and_then(|p| u8::try_from(p).ok()).filter(|p| cli != Cli::Agy && compact_at_ok(*p));
    Some(Pick { model: model.into(), effort: effort.into(), perm_mode, compact_at })
}

const CLIS: [Cli; 3] = [Cli::Claude, Cli::Codex, Cli::Agy];

/// 틀린 줄은 버린다 — 파일이 없거나 깨졌으면 빈 표.
fn parse(text: &str) -> Vec<(Cli, Pick)> {
    let Ok(v) = serde_json::from_str::<Value>(text) else { return Vec::new() };
    CLIS.iter().filter_map(|&c| Some((c, pick_of(c, v.get(cli_name(c))?)?))).collect()
}

fn view(rows: &[(Cli, Pick)]) -> Value {
    let mut m = Map::new();
    for (c, p) in rows {
        let mut o = json!({ "model": p.model, "effort": p.effort });
        if let Some(mode) = &p.perm_mode {
            o["permMode"] = json!(mode);
        }
        if let Some(p) = p.compact_at {
            o["compactAt"] = json!(p);
        }
        m.insert(cli_name(*c).into(), o);
    }
    Value::Object(m)
}

fn read_rows() -> Vec<(Cli, Pick)> {
    path().and_then(|p| std::fs::read_to_string(p).ok()).map(|t| parse(&t)).unwrap_or_default()
}

/// 읽기 op 의 답 — `{ claude?: {model, effort, permMode?, compactAt?}, codex?: …, agy?: … }`.
pub(super) fn table() -> Value {
    let _g = lock(&FILE);
    view(&read_rows())
}

fn update(cli: Cli, f: impl FnOnce(&mut Pick)) {
    let Some(path) = path() else { return };
    let _g = lock(&FILE);
    let mut rows = read_rows();
    let at = match rows.iter().position(|(c, _)| *c == cli) {
        Some(i) => i,
        None => {
            rows.push((cli, Pick::default()));
            rows.len() - 1
        }
    };
    let before = rows[at].1.clone();
    f(&mut rows[at].1);
    if rows[at].1 == before && path.exists() {
        return;
    }
    let body = view(&rows);
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if crate::fs_atomic::write_atomic(&path, body.to_string().as_bytes()).is_ok() {
        hub::emit(EVENT, body);
    }
}

/// 칩 고르기 — 계획 모드 · 칩 밖 값은 적지 않는다(지난 값도 지우지 않는다).
pub(super) fn note_mode(cli: Cli, mode: &str) {
    if mode_ok(cli, mode) {
        update(cli, |p| p.perm_mode = Some(mode.to_string()));
    }
}

/// 모델 메뉴 — 고친 뒤 그 채팅의 한 쌍(강도 낱말은 모델 · CLI 마다 다르다).
pub(super) fn note_pick(cli: Cli, model: &str, effort: Option<&str>) {
    let effort = effort.unwrap_or("");
    if model_ok(model) && effort_ok(effort) {
        update(cli, |p| {
            p.model = model.to_string();
            p.effort = effort.to_string();
        });
    }
}

/// 자동 압축 기준 — `None` 은 키를 지운다(CLI 기본). agy · 범위 밖은 적지 않는다.
pub(super) fn note_compact_at(cli: Cli, pct: Option<u8>) {
    // 지울 값이 없으면 빈 줄(모델 Default)을 새로 세우지 않는다
    if pct.is_none() && compact_at(cli).is_none() {
        return;
    }
    if cli != Cli::Agy && pct.is_none_or(compact_at_ok) {
        update(cli, |p| p.compact_at = pct);
    }
}

/// 그 CLI 의 모든 채팅 타일에 걸리는 지금 값.
pub(super) fn compact_at(cli: Cli) -> Option<u8> {
    let _g = lock(&FILE);
    read_rows().into_iter().find(|(c, _)| *c == cli).and_then(|(_, p)| p.compact_at)
}

#[cfg(test)]
pub(super) fn parse_for_test(text: &str) -> Value {
    view(&parse(text))
}
