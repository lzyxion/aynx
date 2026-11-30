//! 턴이 도는 중에 받은 사람 글 — 넘김(CLI 에 넘겼고 아직 읽지 않음) · 쥠(끼워 넣을 수 없는 턴 — 그 턴이 끝나면 보낸다).
//!
//! - **사람 글을 CLI 에 쓰는 곳은 [`deliver`] 하나**다(`encode_user` 를 부르는 유일한 곳) — 부르는 곳은 보내기 몸 `send_text` 와 쥔 글을 넘기는
//!   [`flush_held`] 둘. 쥔 글 · 튕긴 글(끊기에 버려짐 · 그 사이 턴이 끝남)을 보낼 때도 **사람이 보낸 그 몸 그대로**다(서버가 글을 짓거나 고치지 않는다).
//!   CLI 가 받은 글(읽힘 · Codex 가 대화에 적음)은 다시 보내지 않는다 — 다시 보내는 것은 어댑터가 "CLI 에 없다" 고 알린 글뿐이다.
//! - 넘긴 글은 취소할 수 없다(CLI 가 이미 가졌다) — 사람이 취소하는 것은 쥔 글뿐([`op_cancel_held`]).
//! - 사건 `userQueued` · `userDropped` 는 서버가 짓는 유일한 사건이다([`queue_ev`] — 그 밖의 사건은 어댑터가 낸다).
//! - CLI 가 끝나면 남은 글은 모두 빠진다(`exited` — 글과 첨부 이름을 함께 실어 창이 입력 칸에 되돌린다).
//! - 쥔 글을 넘기는 때: 턴이 끝난 뒤 · 글이 튕긴 뒤 — 사건 처리(`on_event`)는 stdin 에 쓰지 않으므로 다른 스레드가 그 항목을 다시 잡고
//!   [`flush_held`] 한다([`flush_soon`]). 새 보내기도 먼저 쥔 글을 넘긴다(보낸 순서).
//!
//! **로그**: 남기지 않는다(글 · 첨부 이름 · clientId 모두).

use serde::Deserialize;
use serde_json::{json, Value};

use super::super::ipc::WireError;
use super::{chat_proc, check_epoch, fail, find, lock, ChatTile, Sent, State, CLIENT_ID_MAX, SENT_MAX, TABLE};
use crate::side_chat::event::{Said, Steer, UserImage};
use crate::side_chat::Ev;

/// CLI 에 갈 몸 — 첨부 꼬리를 붙인 글 · 서버가 다시 본 그림 · 스킬 이름. `Debug` 를 파생하지 않는다(본문).
#[derive(Clone)]
pub(super) struct Outgoing {
    pub(super) text: String,
    pub(super) images: Vec<UserImage>,
    pub(super) skills: Vec<String>,
}

/// 받아 둔 글 하나. 몸은 읽히거나 빠질 때까지 쥔다(튕기면 같은 몸을 다시 보낸다). `Debug` 를 파생하지 않는다(본문).
pub(super) struct Waiting {
    pub(super) client_id: String,
    /// 사람이 친 글 그대로(첨부 꼬리 없음) — 창에 다시 그릴 글.
    pub(super) said: String,
    /// 첨부의 파일 이름만.
    pub(super) files: Vec<String>,
    pub(super) out: Outgoing,
    /// 아직 CLI 에 없다.
    pub(super) held: bool,
}

impl Waiting {
    fn state(&self) -> &'static str {
        if self.held {
            "held"
        } else {
            "passed"
        }
    }

    pub(super) fn queued_ev(&self) -> Ev {
        Ev::UserQueued { client_id: self.client_id.clone(), text: Said(self.said.clone()), files: self.files.clone(), state: self.state() }
    }

    fn dropped_ev(self, reason: &'static str) -> Ev {
        Ev::UserDropped { client_id: self.client_id, reason, text: Said(self.said), files: self.files }
    }
}

/// 스냅숏의 `queued` — 보낸 순서.
pub(super) fn view(st: &State) -> Value {
    json!(st
        .queue
        .iter()
        .map(|w| json!({ "clientId": w.client_id, "text": w.said, "files": w.files, "state": w.state() }))
        .collect::<Vec<_>>())
}

/// **서버가 짓는 사건의 유일한 길** — 받아 둔 글의 상태(`userQueued` · `userDropped`)만. 코어 번호를 이어 받아 창들이 순서대로 받는다.
pub(super) fn queue_ev(chat: &ChatTile, st: &mut State, ev: Ev) {
    debug_assert!(matches!(ev, Ev::UserQueued { .. } | Ev::UserDropped { .. }));
    chat_proc::push(chat, st, ev);
}

/// **사람 글 하나를 그 CLI 에** — 이 함수가 `encode_user` 를 부르는 유일한 곳이다. 부르는 곳은 보내기 몸 `send_text`(지금 보내는 글)와
/// [`flush_held`](쥐었던 글 · 튕긴 글 — 같은 몸 그대로). 글 · 그림 · 스킬은 보내기 몸이 다시 본 것이다.
pub(super) fn deliver(chat: &ChatTile, st: &mut State, client_id: &str, said: &str, files: &[String], out: &Outgoing) -> Result<(), WireError> {
    let Some(a) = st.core.adapter() else {
        return Err(fail("exited", "the CLI exited before it was ready"));
    };
    if !out.skills.is_empty() {
        a.encode_tile_skills(&out.skills).map_err(|w| fail(w, "the skill was not found"))?;
    }
    let step = a.encode_user(&out.text, &out.images, Some(client_id)).map_err(|w| fail(w, "the message was not sent"))?;
    if st.sent.len() >= SENT_MAX {
        st.sent.pop_front();
    }
    st.sent.push_back(Sent { client_id: client_id.to_string(), text: said.to_string(), files: files.to_vec() });
    chat_proc::apply(chat, st, step);
    Ok(())
}

/// 쥔 글을 보낸 순서대로 넘긴다 — 끼워 넣을 수 없는 턴이 아직 돌면(`Steer::Hold`) 그대로 둔다. 첫 글이 새 턴을 열면 뒤 글은 그 턴에 낀다.
/// 넘기지 못한 글은 빠진다(`failed`).
pub(super) fn flush_held(chat: &ChatTile, st: &mut State) {
    while let Some(i) = st.queue.iter().position(|w| w.held) {
        match st.core.adapter() {
            Some(a) if a.steer() != Steer::Hold => {}
            _ => return,
        }
        let w = &st.queue[i];
        let (id, said, files, out) = (w.client_id.clone(), w.said.clone(), w.files.clone(), w.out.clone());
        match deliver(chat, st, &id, &said, &files, &out) {
            Ok(()) => {
                st.queue[i].held = false;
                let ev = st.queue[i].queued_ev();
                queue_ev(chat, st, ev);
            }
            Err(_) => {
                let w = st.queue.remove(i);
                queue_ev(chat, st, w.dropped_ev("failed"));
            }
        }
    }
}

/// 사건 처리 안에서는 stdin 에 쓰지 않는다 — 다른 스레드가 그 항목을 다시 잡고 [`flush_held`] 한다(쥔 글이 있을 때만 부른다).
pub(super) fn flush_soon(id: String) {
    std::thread::spawn(move || {
        let Some(chat) = lock(&TABLE).chats.get(&id).cloned() else { return };
        let mut st = lock(&chat.st);
        flush_held(&chat, &mut st);
    });
}

/// CLI 가 끝났다 — 남은 글은 모두 빠진다. `Exited` 를 낸 뒤에 부른다(번호 순서).
pub(super) fn drop_all(chat: &ChatTile, st: &mut State) {
    for w in std::mem::take(&mut st.queue) {
        queue_ev(chat, st, w.dropped_ev("exited"));
    }
}

/// 어댑터가 "CLI 에 없다" 고 알린 넘긴 글(`UserBounced`) — 쥔 글로 되돌린 `userQueued{held}`. 모르는 글 · 이미 쥔 글이면 `None`.
pub(super) fn bounce(st: &mut State, client_id: &str) -> Option<Ev> {
    let w = st.queue.iter_mut().find(|w| w.client_id == client_id && !w.held)?;
    w.held = true;
    Some(w.queued_ev())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CancelBody {
    chat: String,
    epoch: u64,
    client_id: String,
}

/// **사람이 쥔 글을 취소한다** — 쥔 글만(넘긴 글 `[already-passed]` · 모르는 글 `[unknown-message]`). 답 `true` · 사건 `userDropped{canceled}`.
pub(super) fn op_cancel_held(b: CancelBody) -> Result<Value, WireError> {
    if b.client_id.is_empty() || b.client_id.len() > CLIENT_ID_MAX {
        return Err(fail("bad-text", "clientId must be 1 to 64 bytes"));
    }
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    check_epoch(&st, b.epoch)?;
    let Some(i) = st.queue.iter().position(|w| w.client_id == b.client_id) else {
        return Err(fail("unknown-message", "that message is not waiting"));
    };
    if !st.queue[i].held {
        return Err(fail("already-passed", "the CLI already has that message"));
    }
    let w = st.queue.remove(i);
    queue_ev(&chat, &mut st, w.dropped_ev("canceled"));
    Ok(json!(true))
}
