//! 프로듀서 채팅 레지스트리 — 세션 서버에 한 벌(설계 docs/log/2026-10-30-orchestration-structured-producer.md). 사이드 채팅 표와 **따로** 산다(표를
//! 합치지 않는다) — 프로세스 몸은 공용 코어 `server::chat_proc` 이고 이 파일은 그 주인이다.
//!
//! - 열쇠는 `pc-` 로 시작한다 — 사이드 채팅 id 와 섞이지 않는다(`side_chat_*` 는 `pc-` 를 `[wrong-chat-kind]` 로 거절). 앨범 귀속은 여기 없다 —
//!   오케스트레이션 장부(Run 파일 `producers`)가 권위다.
//! - Run 을 여는 길은 사람 op 하나 — 채팅 타일 `/swarm` 의 `producer_tile_album`([`tile_album`] — 그 대화에서 갈라 와
//!   서고 출발 타일은 첫 말 뒤에 닫는다). `producer_chat_open` 은 이미 열린 앨범의 재개 · 이어받기만이고 **띄우지 않는다**.
//! - 산 프로듀서가 쥔 대화는 채팅 타일 · 사이드 채팅이 이어 가지 못한다(`[conversation-in-use]` — [`holds_conversation`]). 앨범이 끝나 프로세스가 닫히면
//!   그 자리가 저절로 채팅 타일이 되어 잇는다(프런트 `album-tile` — 프로세스는 다음 사람 글에 선다).
//! - 사건 `producer-chat-event` 는 본문이 있어 `client::RELAYED` 에 넣지 않는다 — 받을 구독을 몸에 싣는다.
//! - agy 프로듀서는 채팅마다 서버 자리([`agy::Folder`] — 앱 에이전트 · 프로세스마다 로그)에서 띄운다. **앱 에이전트가 잡혔다는 확인 없이는 세우지
//!   않는다** — 명령 목록은 어댑터(`side_chat::agy`)가, 로그의 떨어짐 줄은 [`ensure_ready`] 가 보낼 때마다 본다(`agy-agent-not-applied`).
//!
//! ## stdin — 사람의 입력과 앱이 깨움뿐
//!
//! 새 사용자 턴의 본문을 짓는 곳은 [`dispatch`] 하나(시험 `producer_stdin_only_human_or_wake`). 들어가는 것은 사람이 보낸 글 · 첨부와 **깨움 하나**
//! (오케스트레이션이 Run 장부에서 제한된 타입으로 지은 `orchestration::wake::wake_text`)뿐이다. 제어 프레임(끊기 · 모델 · 강도 · 결정)은 사람
//! op 에서만(예외 — 깨움 턴 시한의 끊기). MCP 결과 · 작업자 대화 · 보고 · 판정 본문이 여기로 오는 길은 없다(→ docs/invariants.md 전문 4).
//!
//! ## 잠금 순서
//!
//! L3 이 표 → L4 채팅 항목(코어 잠금 포함) → L2 토큰 표만. **L4 를 쥔 채 오케스트레이션(L1)을 부르지 않는다** — 늦은 일은 [`later`] 로
//! (시험 `producer_lock_order`).
//!
//! ## 종료 순서
//!
//! **토큰을 먼저** 거두고(그 순간부터 그 세대의 MCP 는 401) → 잠금 밖에서 그 자리의 묶음 해제 → 그 뒤에야 끝 사건을 구독에 낸다(시험 `producer_end_order`).
//!
//! 프로듀서 채팅은 고아 자진 종료의 바쁜 이유(`serve::Busy`)에 세지 않는다 — Run 은 `Busy.runs` 가 센다. 서버가 다시 뜨면 orphaned 앨범의 채팅은 `readOnly` 다.
//!
//! **로그**: 채팅 id · 세대 · pid · 끝 코드 · 버린 줄 수만. 글 · 답 · 도구 출력 · 경로 · 토큰은 남기지 않는다.

mod agy;
mod album;
mod input;
mod launch;
mod tile_album;
mod wake;

#[cfg(test)]
mod tests;

use std::collections::{HashMap, VecDeque};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Condvar, LazyLock, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::{json, Value};

use super::chat_proc::{self, Core, ProcExit, ProcId, Status};
use super::ipc::WireError;
use super::{hub, log};
use crate::errors::{with_reason, SESSION_GONE};
use crate::i18n::Lang;
use crate::orchestration::{Orchestration, Seat};
use crate::side_chat::event::{model_ok, uuid_ok, word_ok};
use crate::side_chat::event::Outcome;
use crate::side_chat::{Cli, Decision, Ev};
use crate::orchestration::wake::WakeEnd;
use input::{End, Input, Message, Next, Src, Submit};

pub(crate) const EVENT: &str = "producer-chat-event";
pub(crate) const PRODUCER: &str = "producer-chat";
pub(crate) const ID_PREFIX: &str = "pc-";
/// 어댑터가 프로세스를 끊으며 내는 거절 — 띄우기 실패의 이유 코드가 된다(agy 프로듀서).
const REFUSALS: [&str; 4] = [
    crate::side_chat::agy::AGENT_NOT_APPLIED,
    crate::side_chat::agy::PRODUCER_UNSUPPORTED,
    crate::side_chat::agy::UNTESTED_VERSION,
    crate::side_chat::agy::FORK_UNSUPPORTED,
];
/// 앨범이 끝난 뒤 쉬기를 기다리는 시간 — 그 뒤 끊고 닫는다.
pub(crate) const ALBUM_END_GRACE: Duration = Duration::from_secs(600);
/// ms — 턴 시작 신호는 실측 0.5초 안.
pub(crate) const DISPATCH_MS: u64 = 30_000;
/// 바이트.
const TEXT_MAX: usize = 256 * 1024;
const GONE_MAX: usize = 256;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

pub(super) fn fail(reason: &str, message: impl Into<String>) -> WireError {
    WireError::new(PRODUCER, with_reason(reason, message.into()))
}

fn now_ms() -> u64 {
    crate::operations::now_ms()
}

pub(crate) fn is_producer_op(op: &str) -> bool {
    matches!(
        op,
        "producer_chat_open"
            | "producer_tile_album"
            | "orchestration_artists_seed"
            | "orchestration_album_widen"
            | "orchestration_album_set"
            | "orchestration_rename_album"
            | "orchestration_worker_approval_decide"
            | "orchestration_album_allow_remove"
            | "orchestration_artist_remove"
            | "producer_chat_send"
            | "producer_chat_interrupt"
            | "producer_chat_set_model"
            | "producer_chat_set_effort"
            | "producer_chat_decide"
            | "producer_chat_queue_cancel"
            | "producer_chat_close"
            | "producer_chat_subscribe"
            | "producer_chat_unsubscribe"
            | "producer_chat_attach"
            | "producer_chat_status"
            | "producer_chat_list"
    )
}

/// `pc-` + 사이드 채팅 id 규칙(폴더 이름 하나 · 토큰 표가 같은 판정).
pub(crate) fn id_ok(id: &str) -> bool {
    id.starts_with(ID_PREFIX) && id.len() > ID_PREFIX.len() && crate::side_chat::store::id_ok(id)
}

// ---------------------------------------------------------------------------
// 표
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum EndWhy {
    Exited,
    Crashed,
    AlbumEnded,
    Closed,
    CloseAll,
    StartFailed,
    AlbumStartFailed,
}

impl EndWhy {
    fn word(self) -> &'static str {
        match self {
            EndWhy::Exited => "exited",
            EndWhy::Crashed => "crashed",
            EndWhy::AlbumEnded => "album-ended",
            EndWhy::Closed => "closed",
            EndWhy::CloseAll => "close-all",
            EndWhy::StartFailed => "start-failed",
            EndWhy::AlbumStartFailed => "album-start-failed",
        }
    }

    /// 다음 사람 보내기가 resume 으로 다시 띄우나.
    fn restartable(self) -> bool {
        !matches!(self, EndWhy::Closed | EndWhy::CloseAll)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Life {
    /// 프로세스 없음(아직 안 띄움) · 산 프로세스.
    Live,
    /// 토큰은 거뒀고 묶음 해제를 기다린다 — 이 동안 다시 띄우지 않는다.
    Exiting,
    /// 끝났다(묶음 해제 끝 · 끝 사건 냄).
    Ended(EndWhy),
}

/// 같은 `subGen` 만 지운다.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Sub {
    conn: u64,
    window: String,
    gen: u64,
}

pub(super) struct State {
    pub(super) cli: Cli,
    pub(super) model: String,
    pub(super) effort: Option<String>,
    /// 앨범 저장소 경로 — 서버가 앨범에서 다시 읽은 값(몸의 경로를 믿지 않는다).
    pub(super) repo: String,
    /// 새 길의 앨범 id는 준비한 Run 또는 이어받기 대상에서만 온다.
    pub(super) album: Option<String>,
    /// ref · 프로세스만 준비된 틈에는 다른 사람 보내기가 먼저 들어가지 못한다.
    album_starting: bool,
    /// 이어 갈 대화(턴이 한 번 선 것만).
    pub(super) conversation: Option<String>,
    /// 갈라 올 원본 대화 — 이 채팅 자신의 대화가 서기 전의 띄우기만 갈라 오기다.
    pub(super) fork_from: Option<String>,
    conv_seen: Option<String>,
    usage: crate::orchestration::usage::Meter,
    /// 장부에 이미 적은 대화(`note_conv`)
    conv_noted: Option<String>,
    core: Core,
    input: Input,
    life: Life,
    closing: Option<EndWhy>,
    /// 코어가 잠금 안에서 낸 끝 사건 — 묶음 해제 뒤에 낸다(머리말 "종료 순서").
    held_exit: Option<(ProcId, u64, Ev)>,
    subs: Vec<Sub>,
    album_end_seen: Option<Instant>,
    read_only: bool,
    last_turn_end: Option<u64>,
    /// 화면 몸 — id · 낱말 · 수만(장부 본문을 싣지 않는다).
    wake_view: Option<Value>,
    /// agy 의 서버 자리 P — 채팅이 표에서 떠나 이 상태가 떨어질 때 지운다(`agy.rs`).
    agy: Option<agy::Folder>,
    /// 어댑터가 끊으며 낸 이유(`agy-agent-not-applied` 등) — 띄우기 실패의 이유 코드로 돌려준다.
    refused: Option<&'static str>,
    /// 고정 지침의 화면 이름 언어 — 사람 op(시작 · 열기 · 보내기)가 넘긴 화면 언어. 깨움으로 다시 띄울 때도 이 값.
    pub(super) lang: Lang,
}

pub(super) struct ProducerChat {
    id: String,
    st: Mutex<State>,
    cv: Condvar,
}

#[derive(Default)]
struct Table {
    chats: HashMap<String, Arc<ProducerChat>>,
    gone: VecDeque<(String, &'static str)>,
    next_sub: u64,
}

static TABLE: LazyLock<Mutex<Table>> = LazyLock::new(Default::default);

fn find(id: &str) -> Result<Arc<ProducerChat>, WireError> {
    if !id_ok(id) {
        return Err(fail("wrong-chat-kind", "that id is not a producer chat"));
    }
    lock(&TABLE)
        .chats
        .get(id)
        .cloned()
        .ok_or_else(|| WireError::new(PRODUCER, with_reason(SESSION_GONE, "this producer chat is not open on the session server".into())))
}

fn remember_gone(t: &mut Table, id: &str, why: &'static str) {
    t.gone.retain(|(c, _)| c != id);
    if t.gone.len() >= GONE_MAX {
        t.gone.pop_front();
    }
    t.gone.push_back((id.to_string(), why));
}

pub(super) fn orch() -> Option<Arc<Orchestration>> {
    #[cfg(test)]
    if let Some(o) = lock(&TEST_ORCH).clone() {
        return Some(o);
    }
    hub::ai().map(|p| p.orch.clone())
}

/// 채팅 잠금 안에서는 오케스트레이션을 부르지 않고 순서 보장 일꾼 하나에 넘긴다.
type Job = Box<dyn FnOnce() + Send>;

fn later(f: impl FnOnce() + Send + 'static) {
    static TX: LazyLock<Mutex<mpsc::Sender<Job>>> = LazyLock::new(|| {
        let (tx, rx) = mpsc::channel::<Job>();
        std::thread::spawn(move || {
            for job in rx {
                job();
            }
        });
        Mutex::new(tx)
    });
    let _ = lock(&TX).send(Box::new(f));
}

fn orch_later(f: impl FnOnce(&Orchestration) + Send + 'static) {
    later(move || {
        if let Some(o) = orch() {
            f(&o);
        }
    });
}

/// 턴이 선 대화를 장부에 적는다(지난 대화 목록 표시용) — 같은 대화는 다시 보내지 않는다. 잠금 밖 일꾼이 부른다.
fn note_conv(chat: &str, st: &mut State) {
    let Some(conv) = st.conversation.clone() else { return };
    if st.album.is_none() || st.conv_noted.as_deref() == Some(conv.as_str()) {
        return;
    }
    st.conv_noted = Some(conv.clone());
    let chat = chat.to_string();
    orch_later(move |o| o.note_producer_conv(&chat, &conv));
}

fn seat(id: &str, proc: ProcId) -> Seat {
    Seat { chat: id.to_string(), proc }
}

// ---------------------------------------------------------------------------
// 사건 내보내기
// ---------------------------------------------------------------------------

fn emit(chat: &ProducerChat, st: &State, proc: ProcId, seq: u64, ev: &Value) {
    let subs: Vec<Value> = st.subs.iter().map(|s| json!({ "conn": s.conn, "window": s.window, "subGen": s.gen })).collect();
    let body = json!({ "chat": chat.id, "epoch": proc, "seq": seq, "ev": ev, "subs": subs });
    #[cfg(test)]
    lock(&TEST_EVENTS).push(body.clone());
    hub::emit(EVENT, body);
}

/// 코어 `seq` 를 올리지 않는다(화면은 상태를 다시 묻는다).
fn notice(chat: &ProducerChat, st: &State, code: &'static str, detail: Option<String>) {
    let ev = serde_json::to_value(Ev::Notice { code, detail }).unwrap_or(Value::Null);
    emit(chat, st, st.core.id(), st.core.seq(), &ev);
}

// ---------------------------------------------------------------------------
// 코어의 주인
// ---------------------------------------------------------------------------

impl chat_proc::Host for ProducerChat {
    type St = State;

    fn state(&self) -> MutexGuard<'_, State> {
        lock(&self.st)
    }

    fn core(st: &mut State) -> &mut Core {
        &mut st.core
    }

    // 코어가 liveTurn을 기록하기 전에 원문과 파일 이름만 얹는다. 지침 · 파일 경로 · 깨움 문장은 싣지 않는다.
    fn shape(&self, st: &mut State, ev: &mut Ev) {
        if let Ev::UserAccepted { client_id: Some(id), text, files } = ev {
            if let Some(message) = st.input.human_message(id) {
                *text = Some(crate::side_chat::event::Said(message.text.clone()));
                *files = message.names();
            }
        }
    }

    fn observe_usage(&self, st: &mut State, line: &str) {
        use crate::orchestration::WorkerCli;
        let cli = match st.cli {
            Cli::Claude => WorkerCli::Claude,
            Cli::Codex => WorkerCli::Codex,
            Cli::Agy => WorkerCli::Agy,
        };
        st.usage.observe(cli, st.conv_seen.as_deref(), line);
    }

    fn on_event(&self, st: &mut State, proc: ProcId, seq: u64, ev: &Ev) {
        let mut woke: Option<String> = None;
        match ev {
            Ev::Ready { conversation_id, .. } => {
                if conversation_id.is_some() {
                    st.conv_seen = conversation_id.clone();
                }
                self.cv.notify_all();
            }
            Ev::TurnStarted { .. } => {
                // resume 직후의 누적 알림은 다음 턴의 기준으로만 쓴다.
                st.usage.measured = None;
                if st.conv_seen.is_some() {
                    st.conversation = st.conv_seen.clone();
                    note_conv(&self.id, st);
                }
                woke = st.input.live_wake().map(|(w, _)| w);
                // 끊기 의도가 `Dispatching` 에 붙어 있었으면 턴이 선 즉시 끊는다.
                if st.input.turn_started() {
                    send_interrupt(self, st);
                }
            }
            Ev::Notice { code, .. } if REFUSALS.contains(code) => st.refused = Some(*code),
            Ev::Notice { code: "conversation-changed", detail: Some(id) } => {
                st.conv_seen = Some(id.clone());
                if st.core.status() == Status::Running {
                    st.conversation = Some(id.clone());
                    note_conv(&self.id, st);
                }
            }
            Ev::Exited { .. } => {
                // 끝 사건은 묶음 해제 뒤에(`on_exit`) — 지금은 쥔다.
                st.held_exit = Some((proc, seq, ev.clone()));
                self.cv.notify_all();
                return;
            }
            _ => {}
        }
        let v = serde_json::to_value(ev).unwrap_or(Value::Null);
        emit(self, st, proc, seq, &v);
        // 표지는 턴 시작 **뒤** — 화면의 접기가 턴 시작에 알림을 걷는다.
        if let Some(w) = woke {
            if let Some(view) = st.wake_view.clone() {
                let ev = json!({ "t": "woken", "wake": view });
                emit(self, st, proc, seq, &ev);
            }
            let s = seat(&self.id, proc);
            orch_later(move |o| o.wake_started(&s, &w));
        }
        if let Ev::TurnEnded { outcome, .. } = ev {
            let end = match outcome {
                Outcome::Ok => End::Natural,
                Outcome::Interrupted => End::Interrupted,
                Outcome::Error => End::Error,
            };
            let wake = st.input.live_wake();
            st.last_turn_end = Some(now_ms());
            if wake.is_some() {
                st.wake_view = None;
            }
            // 깨움의 끝 판정은 확정 커서를 본다 — 순서 그대로 일꾼에게.
            let s = seat(&self.id, proc);
            let run = st.album.clone();
            let usage = st.usage.measured.take();
            orch_later(move |o| {
                if let Some(run) = run {
                    o.coordinator_usage(&run, usage);
                }
                o.seat_turn_ended(&s, end == End::Natural);
                if let Some((w, stopped)) = wake {
                    let e = match end {
                        _ if stopped => WakeEnd::Interrupted,
                        End::Natural => WakeEnd::Natural,
                        End::Interrupted => WakeEnd::Interrupted,
                        End::Error => WakeEnd::Error,
                    };
                    o.wake_ended(&s, &w, e);
                }
            });
            if let Next::Dispatch { src, message } = st.input.turn_ended(end, now_ms()) {
                dispatch(self, st, src, message);
            }
        }
    }

    /// **그 세대의 토큰을 먼저** 거둔다(머리말 "종료 순서").
    fn on_ending(&self, st: &mut State, proc: ProcId) {
        crate::chat_token::revoke(&self.id, proc);
        st.life = Life::Exiting;
        st.input.proc_exited();
        let agent = match st.cli {
            Cli::Claude => "claude",
            Cli::Codex => "codex",
            Cli::Agy => "agy",
        };
        for conv in st.conversation.iter().chain(st.conv_seen.iter()) {
            crate::agent_state::note_released(agent, conv);
        }
    }

    /// 잠금 밖 — 묶음 해제 뒤에 쥐었던 끝 사건을 낸다.
    fn on_exit(&self, e: ProcExit) {
        log::line(format!(
            "producer chat {} — process {} ended ({}, code {:?}, dropped {} bad · {} unknown line(s))",
            self.id, e.proc, e.reason, e.code, e.dropped.bad, e.dropped.unknown
        ));
        if let Some(o) = orch() {
            o.coordinator_exited_seat(&seat(&self.id, e.proc));
        }
        // 오케스트레이션 잠금은 채팅 잠금 앞에서
        let over = album_over(&self.id);
        let mut st = lock(&self.st);
        let why = st.closing.take().unwrap_or(match e.reason {
            "exit" => EndWhy::Exited,
            "start-timeout" | "protocol" => EndWhy::StartFailed,
            _ => EndWhy::Crashed,
        });
        if st.core.id() == e.proc && !st.core.has_proc() {
            st.life = Life::Ended(why);
            // 앨범이 끝났으면 끝난 까닭(앱이 닫음 · 스스로 끝남 · 깨짐)과 관계없이 P 를 지운다 — 앨범 뒤 채팅의 fork 는 P 를 쓰지 않는다(`agy.rs` 의 `clear`)
            if why == EndWhy::AlbumEnded || over {
                if let Some(f) = st.agy.as_ref() {
                    f.clear();
                }
            }
        }
        if let Some((proc, seq, Ev::Exited { code, reason })) = st.held_exit.take().filter(|(p, ..)| *p == e.proc) {
            let v = json!({ "t": "exited", "code": code, "reason": reason, "why": why.word(), "restartable": why.restartable() });
            emit(self, &st, proc, seq, &v);
        }
        self.cv.notify_all();
        drop(st);
        wake_reaper();
    }
}

/// **토큰을 먼저** 거두고 잡째 끝낸다.
fn close_proc(chat: &ProducerChat, st: &mut State, why: EndWhy) {
    if let Some(p) = st.core.live() {
        crate::chat_token::revoke(&chat.id, p);
        st.closing = Some(why);
        st.life = Life::Exiting;
        st.core.kill(why.word());
    }
}

fn send_interrupt(chat: &ProducerChat, st: &mut State) -> bool {
    let Some(a) = st.core.adapter() else { return false };
    match a.encode_interrupt() {
        Ok(step) => chat_proc::apply(chat, st, step),
        Err(_) => false,
    }
}

/// **전송기 — 새 사용자 턴의 본문을 stdin 에 쓰는 유일한 곳**(머리말 "stdin"). 쓰기 결과를 버리지 않는다.
fn dispatch(chat: &ProducerChat, st: &mut State, src: Src, message: Message) -> bool {
    let id = src.client_id().to_string();
    let wake = matches!(src, Src::Wake { .. });
    // 대기 중 파일 교체 · 삭제에 대비해 전송 직전에 다시 확인한다. Claude에만 그림 바이트가 필요하다.
    let prepared = super::side_chat::chat_images(&message.images, st.cli == Cli::Claude)
        .and_then(|images| super::side_chat::files_checked(&message.files).map(|files| (images, files)));
    let text = message.text;
    // 갈라 온 Codex 프로듀서의 첫 사람 글 — 앞에 앱 고정 지침 머리글(`launch::album_fork_brief` 하나 · 사람 · AI 글 없음)
    let text = if !wake && launch::needs_brief(st.cli, st.fork_from.is_some(), st.conversation.is_some()) {
        format!("{}{text}", launch::album_fork_brief(&st.repo, st.album.as_deref(), st.lang))
    } else {
        text
    };
    let ok = match (prepared, st.core.adapter()) {
        (Ok((images, files)), Some(a)) => {
            let text = super::side_chat::with_file_refs(&text, &files);
            match a.encode_user(&text, &images, Some(&id)) {
                Ok(step) => chat_proc::apply(chat, st, step),
                Err(_) => false,
            }
        }
        _ => false,
    };
    if !ok {
        st.input.write_failed();
        if !wake {
            notice(chat, st, "queue-failed", Some(id));
        }
    } else if !wake {
        // 사람 말 사이 깨움 셈을 처음으로.
        let c = chat.id.clone();
        orch_later(move |o| o.wake_human_spoke(&c));
    }
    ok
}

// ---------------------------------------------------------------------------
// 띄우기
// ---------------------------------------------------------------------------

fn producer_root() -> Option<PathBuf> {
    #[cfg(test)]
    if let Some(f) = fake().as_ref() {
        return Some(f.root.clone());
    }
    Some(crate::instance::data_root()?.join("producer"))
}

/// Codex 조정자의 기록 폴더는 launch::prepare 가 만든 `.run/<채팅>-<세대>`다.
pub(super) fn codex_producer(cli: Cli, cwd: &str) -> Option<String> {
    if cli != Cli::Codex {
        return None;
    }
    let path = crate::worktree::comparable(cwd);
    let (parent, leaf) = path.rsplit_once('/')?;
    let (chat, epoch) = leaf.rsplit_once('-')?;
    if !id_ok(chat) || epoch.parse::<u64>().is_err() {
        return None;
    }
    let run = producer_root()?.join(".run");
    (parent == crate::worktree::comparable(&run.to_string_lossy())).then(|| chat.to_string())
}

/// 임시 폴더가 지워져도 Run 장부의 채팅 귀속은 서버 재시작 뒤까지 남는다.
pub(super) fn producer_repo(chat: &str) -> Option<String> {
    orch()?.producer_scope(chat).map(|(_, repo)| repo)
}

/// 산 프로듀서가 쥔 대화인가 — 그 대화를 쥔 항목에 프로세스가 있거나(끝나는 중 포함) 귀속 앨범이 아직 산 동안. 채팅 타일 · 사이드 채팅의
/// resume 이 `[conversation-in-use]` 로 거절한다. 블로킹 — 부르는 쪽은 이 표의 잠금을 쥐지 않는다(오케스트레이션은 채팅 잠금 앞에서).
pub(crate) fn holds_conversation(cli: Cli, conv: &str) -> bool {
    let chats: Vec<Arc<ProducerChat>> = lock(&TABLE).chats.values().cloned().collect();
    let o = orch();
    chats.iter().any(|c| {
        let album_live = o.as_ref().and_then(|o| o.producer_album(&c.id)).is_some_and(|(_, state, _)| state.active());
        let st = lock(&c.st);
        st.cli == cli
            && [&st.conversation, &st.conv_seen].into_iter().flatten().any(|x| x.eq_ignore_ascii_case(conv))
            && (album_live || st.core.has_proc() || st.life == Life::Exiting)
    })
}

fn mcp_port() -> Option<u16> {
    #[cfg(test)]
    if let Some(f) = fake().as_ref() {
        return f.mcp_port;
    }
    hub::signal_port()
}

/// 잠금 밖 — 귀속 앨범의 지금 정책(저장소 · 작업안 칸)을 다시 읽는다.
struct PreSpawn {
    plan_tools: bool,
}

fn pre_spawn(chat: &ProducerChat) -> Result<Option<PreSpawn>, WireError> {
    let needs = { let st = lock(&chat.st); !st.core.has_proc() && st.life != Life::Exiting };
    if !needs { return Ok(None); }
    let policy = orch().and_then(|o| o.album_producer_policy(&chat.id))
        .ok_or_else(|| fail("repo-changed", "귀속된 앨범이 없습니다"))?;
    let (repo, plan_tools, _) = policy.map_err(|e| fail(e.code, e.message))?;
    let album = orch().and_then(|o| o.producer_run(&chat.id));
    let mut st = lock(&chat.st);
    st.repo = repo;
    st.album = album;
    Ok(Some(PreSpawn { plan_tools }))
}

/// **프로세스를 띄운다** — [`ensure_ready`] 에서만(사람 op 의 전송 길 — 시험 `producer_spawns_only_from_dispatch`). MCP 없이 띄우지 않는다.
fn spawn(chat: &Arc<ProducerChat>, st: &mut State, pre: &PreSpawn) -> Result<(), WireError> {
    let proc = ProcId::next();
    let root = producer_root().ok_or_else(|| fail("no-data-root", "the app data folder is unknown"))?;
    let port = mcp_port().ok_or_else(|| fail("producer-mcp-unavailable", "the session server has no MCP port"))?;
    let token = crate::chat_token::issue_producer(&chat.id, proc, &st.repo, st.album.as_deref(), pre.plan_tools)
        .ok_or_else(|| fail("producer-mcp-unavailable", "no producer token"))?;
    let revoke = |e: WireError| {
        crate::chat_token::revoke(&chat.id, proc);
        e
    };
    if st.cli == Cli::Agy {
        // 같은 P 를 다시 쓴다 — agy 의 resume 은 처음 cwd 를 잇는다
        if let Some(f) = st.agy.as_ref() {
            f.write().map_err(|e| revoke(fail("temp-dir", e.to_string())))?;
        } else {
            st.agy = Some(agy::Folder::create(&root, &chat.id).map_err(|e| revoke(fail("temp-dir", e)))?);
        }
    }
    st.refused = None;
    let server = crate::instance::mcp_name(crate::instance::DEV);
    let url = format!("{}/mcp", crate::tile_env::base_url(port));
    let l = launch::prepare(&chat.id, st, proc, &root, (server, &url, &token), pre.plan_tools).map_err(revoke)?;
    let pid = chat_proc::start(chat, st, proc, l).map_err(|(w, m)| revoke(fail(w, m)))?;
    log::line(format!("producer chat {} — started (process {proc}, pid {pid})", chat.id));
    st.conv_seen = None;
    st.usage = Default::default();
    st.life = Life::Live;
    st.closing = None;
    Ok(())
}

/// 사람 op 의 전송 길에서만 부른다.
fn ensure_ready<'a>(chat: &'a Arc<ProducerChat>, mut st: MutexGuard<'a, State>, pre: Option<&PreSpawn>) -> Result<MutexGuard<'a, State>, WireError> {
    if st.life == Life::Exiting {
        // 끝을 알았지만 묶음 해제 전 — 다시 띄우지 않는다(그 글은 보류된 대기열로).
        st.input.write_failed();
        return Err(fail("exiting", "the producer process is ending — send again in a moment"));
    }
    if !st.core.has_proc() {
        let Some(pre) = pre else {
            st.input.write_failed();
            return Err(fail("not-ready", "the producer process is not running"));
        };
        if let Err(e) = spawn(chat, &mut st, pre) {
            st.input.write_failed();
            return Err(e);
        }
    }
    let deadline = Instant::now() + Duration::from_millis(crate::orchestration::turn::START_MS);
    while st.core.status() == Status::Starting && st.core.has_proc() {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            close_proc(chat, &mut st, EndWhy::StartFailed);
            st.input.write_failed();
            return Err(fail("start-timeout", "the producer CLI did not become ready in time"));
        }
        st = chat.cv.wait_timeout(st, left).unwrap_or_else(|e| e.into_inner()).0;
    }
    if !st.core.has_proc() {
        st.input.write_failed();
        return Err(match st.refused.take() {
            Some(code) => fail(code, "the producer CLI was refused before it was ready"),
            None => fail("exited", "the producer CLI exited before it was ready"),
        });
    }
    // agy — 앱 에이전트를 못 찾아 기본 에이전트로 떨어졌다는 로그 줄이 있으면 보내기 전에 끊는다(늦게 내려간 줄도 다음 보내기에서 잡는다)
    if let (Cli::Agy, Some(f)) = (st.cli, st.agy.as_ref()) {
        if let Err(code) = agy::log_verdict(&agy::read_log(&f.log_path(st.core.id()))) {
            close_proc(chat, &mut st, EndWhy::StartFailed);
            st.input.write_failed();
            return Err(fail(code, "the producer agent was not applied"));
        }
    }
    Ok(st)
}

/// 서버 시작 때 한 번 — 옛 서버가 남긴 agy 프로듀서 자리를 쓸어 낸다(산 프로듀서가 없을 때만 부른다).
pub(crate) fn sweep_leftovers() -> usize {
    producer_root().map_or(0, |r| agy::sweep(&r))
}

// ---------------------------------------------------------------------------
// op
// ---------------------------------------------------------------------------

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum ModeBody {
    Adopt { run: String },
    Resume { conv: String },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenBody {
    chat: String,
    cli: String,
    model: String,
    #[serde(default)]
    effort: Option<String>,
    mode: ModeBody,
    #[serde(default)]
    locale: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SendBody {
    chat: String,
    client_id: String,
    text: String,
    #[serde(default)]
    images: Vec<String>,
    #[serde(default)]
    files: Vec<String>,
    #[serde(default)]
    locale: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InterruptBody {
    chat: String,
    #[serde(default)]
    deliver_queued: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ModelBody {
    chat: String,
    model: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EffortBody {
    chat: String,
    #[serde(default)]
    effort: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DecideBody {
    chat: String,
    epoch: u64,
    request_id: String,
    decision: String,
    #[serde(default)]
    message: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClientBody {
    chat: String,
    client_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChatBody {
    chat: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SubBody {
    chat: String,
    window: String,
    #[serde(default)]
    sub_gen: Option<u64>,
}

fn body<T: for<'de> Deserialize<'de>>(v: Value) -> Result<T, WireError> {
    serde_json::from_value(v).map_err(|_| WireError::new(super::ipc::frame::code::BAD_BODY, "bad producer chat request body"))
}

/// 블로킹 — `serve` 가 블로킹 풀에서 부른다.
pub(crate) fn handle(op: &str, b: Value, conn: u64) -> Result<Value, WireError> {
    match op {
        "orchestration_album_widen"
        | "orchestration_album_set"
        | "orchestration_rename_album"
        | "orchestration_worker_approval_decide"
        | "orchestration_album_allow_remove" => {
            let o = orch().ok_or_else(|| fail("unavailable", "오케스트레이션이 없습니다"))?;
            crate::orchestration::album_change::handle(op, b, &o).map_err(|e| fail(e.code, e.message))
        }
        "producer_tile_album" => tile_album::start(b),
        "orchestration_artists_seed" => album::seed_artists(b),
        "orchestration_artist_remove" => album::remove_artist(b),
        "producer_chat_open" => album::open(body(b)?),
        "producer_chat_send" => op_send(body(b)?),
        "producer_chat_interrupt" => op_interrupt(body(b)?),
        "producer_chat_set_model" => op_set_model(body(b)?),
        "producer_chat_set_effort" => op_set_effort(body(b)?),
        "producer_chat_decide" => op_decide(body(b)?),
        "producer_chat_queue_cancel" => op_queue_cancel(body(b)?),
        "producer_chat_close" => {
            let c: ChatBody = body(b)?;
            Ok(json!(close(&c.chat, EndWhy::Closed)))
        }
        "producer_chat_subscribe" => op_subscribe(body(b)?, conn),
        "producer_chat_unsubscribe" => op_unsubscribe(body(b)?, conn),
        "producer_chat_attach" => {
            let c: ChatBody = body(b)?;
            let chat = find(&c.chat)?;
            Ok(snapshot_of(&chat))
        }
        "producer_chat_status" => op_status(body(b)?),
        "producer_chat_list" => Ok(list()),
        _ => Err(WireError::new(super::ipc::frame::code::UNKNOWN_OP, format!("unknown op: {op}"))),
    }
}

/// 잠금 밖에서.
fn album_view(id: &str) -> Value {
    match orch().and_then(|o| o.producer_album(id)) {
        Some((run, state, verdict)) => json!({ "runId": run, "state": state, "adoptable": verdict.view() }),
        None => Value::Null,
    }
}

fn life_word(l: Life) -> (&'static str, Option<&'static str>) {
    match l {
        Life::Live => ("live", None),
        Life::Exiting => ("exiting", None),
        Life::Ended(w) => ("ended", Some(w.word())),
    }
}

fn snapshot(chat: &ProducerChat, st: &State, album: Value) -> Value {
    let (life, ended) = life_word(st.life);
    json!({
        "chat": chat.id,
        "cli": st.cli,
        "model": st.model,
        "effort": st.effort,
        "repo": st.repo,
        "epoch": st.core.id(),
        "seq": st.core.seq(),
        "status": st.core.status(),
        "life": life,
        "ended": ended,
        "conversationId": st.conv_seen.as_ref().or(st.conversation.as_ref()),
        // 이 채팅 자신의 대화(턴이 한 번 선 것만) — 첫 턴 뒤에 붙은 화면도 앨범 뒤 채팅의 열쇠를 적는다(agy 프로듀서는 턴이 하나뿐일 수 있다)
        "turnConversation": st.conversation,
        "forkFrom": st.fork_from,
        "readOnly": st.read_only,
        "queue": st.input.queue_view(),
        "liveTurn": st.core.live_turn(),
        "pending": st.core.pending(),
        "album": album,
        // 꼬리에는 사람 말풍선이 없어 화면이 이것으로 표지를 다시 세운다.
        "wake": st.input.live_wake().and(st.wake_view.clone()),
    })
}

fn snapshot_of(chat: &ProducerChat) -> Value {
    let album = album_view(&chat.id);
    let st = lock(&chat.st);
    snapshot(chat, &st, album)
}

/// 몸에 화면 언어가 없으면(옛 화면) 서버가 마지막으로 받은 표시 언어.
pub(super) fn screen_lang(locale: Option<&str>) -> Lang {
    locale.and_then(crate::i18n::parse).unwrap_or_else(crate::i18n::lang)
}

/// 빈 강도는 칸 없음(CLI 기본)으로 — 프런트의 "기본" 이 `""` 로 온다.
pub(super) fn blank_none(e: Option<String>) -> Option<String> {
    e.filter(|e| !e.is_empty())
}

fn op_open(mut b: OpenBody) -> Result<Value, WireError> {
    b.effort = blank_none(b.effort);
    if !id_ok(&b.chat) {
        return Err(fail("wrong-chat-kind", "a producer chat id starts with pc-"));
    }
    let cli = match b.cli.as_str() {
        "claude" => Cli::Claude,
        "codex" => Cli::Codex,
        "agy" => Cli::Agy,
        _ => return Err(fail("bad-cli", "unknown producer CLI")),
    };
    if !model_ok(&b.model) || b.effort.as_deref().is_some_and(|e| !word_ok(e)) {
        return Err(fail("bad-model", "invalid model"));
    }
    let adopt = match &b.mode { ModeBody::Adopt { run } => Some(run.clone()), _ => None };
    let conversation = match b.mode {
        ModeBody::Adopt { .. } => None,
        ModeBody::Resume { conv } if uuid_ok(&conv) => Some(conv),
        ModeBody::Resume { .. } => return Err(fail("bad-conversation", "invalid conversation id")),
    };
    // 저장소는 몸의 경로가 아니라 서버가 정한다 — 이어받기는 그 Run, 재개는 귀속 앨범(몸의 `repo` 는 읽지 않는다).
    let scope = orch().and_then(|o| o.producer_scope(&b.chat));
    if adopt.is_some() && scope.is_none() && lock(&TABLE).chats.contains_key(&b.chat) {
        return Err(fail("chat-in-use", "이어받기는 새 프로듀서 채팅에서 열어야 합니다"));
    }
    let repo = if let Some(run) = adopt.as_deref() {
        orch().ok_or_else(|| fail("unavailable", "오케스트레이션이 없습니다"))?.open_adopt(&b.chat, run).map_err(|e| fail(e.code, e.message))?
    } else if let Some((_, repo)) = &scope {
        repo.clone()
    } else {
        return Err(fail("repo-changed", "사람이 연 앨범 또는 이어받기 대상이 필요합니다"));
    };
    // 귀속 앨범이 orphaned(서버 재시작)면 기록만 — 서버가 판정한다.
    let album = orch().and_then(|o| o.producer_album(&b.chat));
    let read_only = matches!(album, Some((_, crate::orchestration::RunState::Orphaned, _)));
    let (chat, old) = {
        let mut t = lock(&TABLE);
        let old = t.chats.get(&b.chat).cloned();
        let reuse = old.as_ref().filter(|c| {
            let st = lock(&c.st);
            st.cli == cli && crate::worktree::comparable(&st.repo) == crate::worktree::comparable(&repo)
        });
        let chat = match reuse {
            Some(c) => Arc::clone(c),
            None => {
                let c = Arc::new(ProducerChat {
                    id: b.chat.clone(),
                    st: Mutex::new(State {
                        cli,
                        model: b.model.clone(),
                        effort: b.effort.clone(),
                        repo: repo.clone(),
                        album: adopt.clone().or_else(|| scope.as_ref().map(|(id, _)| id.clone())),
                        album_starting: false,
                        conversation: conversation.clone(),
                        fork_from: None,
                        conv_seen: None,
                        usage: Default::default(),
                        conv_noted: None,
                        core: Core::new(),
                        input: Input::default(),
                        life: Life::Live,
                        closing: None,
                        held_exit: None,
                        subs: Vec::new(),
                        album_end_seen: None,
                        read_only,
                        last_turn_end: None,
                        wake_view: None,
                        agy: None,
                        refused: None,
                        lang: screen_lang(b.locale.as_deref()),
                    }),
                    cv: Condvar::new(),
                });
                t.chats.insert(b.chat.clone(), Arc::clone(&c));
                c
            }
        };
        let replaced = old.filter(|o| !Arc::ptr_eq(o, &chat));
        (chat, replaced)
    };
    if let Some(o) = old {
        let mut st = lock(&o.st);
        close_proc(&o, &mut st, EndWhy::Closed);
    }
    {
        let mut st = lock(&chat.st);
        st.read_only = read_only;
        st.album = adopt.clone().or_else(|| scope.as_ref().map(|(id, _)| id.clone()));
        st.repo.clone_from(&repo);
        st.lang = screen_lang(b.locale.as_deref());
        if !st.core.has_proc() {
            st.model = b.model;
            st.effort = b.effort;
            if conversation.is_some() {
                st.conversation = conversation;
                        }
        }
    }
    wake_reaper();
    Ok(snapshot_of(&chat))
}

fn conv_roots(t: &'static crate::agent_sessions::SessionTarget) -> Vec<PathBuf> {
    #[cfg(test)]
    if let Some(f) = fake().as_ref() {
        return f.conv_roots.iter().filter(|(a, _)| *a == t.id).map(|(_, p)| p.clone()).collect();
    }
    (t.roots)()
}

fn op_send(b: SendBody) -> Result<Value, WireError> {
    if (b.text.trim().is_empty() && b.images.is_empty() && b.files.is_empty()) || b.text.len() > TEXT_MAX {
        return Err(fail("bad-text", "the message is empty or too long"));
    }
    if b.client_id.is_empty() || b.client_id.len() > 128 || !word_ok(&b.client_id) {
        return Err(fail("bad-client-id", "clientId must be a short word"));
    }
    let chat = find(&b.chat)?;
    if lock(&chat.st).album_starting {
        return Err(fail("album-starting", "앨범을 여는 중입니다"));
    }
    if lock(&chat.st).read_only {
        return Err(fail("album-orphaned", "A server restart left this swarm read-only. Start a new swarm with /swarm in a local chat tile."));
    }
    // 대기열에는 검증된 경로만 둔다. 큰 그림 데이터는 보관하지 않는다.
    let as_producer = |e: WireError| WireError::new(PRODUCER, e.message);
    super::side_chat::check_attachment_count(&b.images, &b.files).map_err(as_producer)?;
    let images = super::side_chat::chat_images(&b.images, false).map_err(as_producer)?;
    let files = super::side_chat::files_checked(&b.files).map_err(as_producer)?;
    let message = Message {
        text: b.text,
        images: images.into_iter().map(|im| im.path).collect(),
        files: files.iter().map(|f| f.path().to_owned()).collect(),
    };
    let pre = pre_spawn(&chat)?;
    let mut st = lock(&chat.st);
    // 다음에 띄우는 프로세스의 지침부터 — 산 프로세스의 지침은 그대로다
    if let Some(l) = b.locale.as_deref().and_then(crate::i18n::parse) {
        st.lang = l;
    }
    let can = st.life != Life::Exiting;
    let sub = st.input.submit(&b.client_id, message, now_ms(), can).map_err(|w| fail(w, "the message was not accepted"))?;
    match sub {
        Submit::Duplicate(s) => Ok(json!({ "state": s.word(), "epoch": st.core.id() })),
        Submit::Queued { position } => {
            notice(&chat, &st, "queue-changed", None);
            Ok(json!({ "state": "queued", "position": position, "epoch": st.core.id() }))
        }
        Submit::Dispatch { src, message } => {
            // 이 요청을 거절하면 입력 칸이 복원한다. 이미 보류 중이던 앞 글은 대기열에 남긴다.
            let mut st = ensure_ready(&chat, st, pre.as_ref()).inspect_err(|_| {
                let mut st = lock(&chat.st);
                st.input.withdraw(&b.client_id);
                notice(&chat, &st, "queue-changed", None);
            })?;
            if !dispatch(&chat, &mut st, src, message) {
                st.input.withdraw(&b.client_id);
                notice(&chat, &st, "queue-changed", None);
                return Err(fail("not-sent", "the message could not be written to the producer CLI"));
            }
            // 보류를 푼 요청은 앞 글을 보냈다. 응답과 대기열 표시는 이번 요청의 위치를 따른다.
            if let Some(at) = st.input.queue.iter().position(|q| q.client_id == b.client_id) {
                notice(&chat, &st, "queue-changed", None);
                return Ok(json!({ "state": "queued", "position": at + 1, "epoch": st.core.id() }));
            }
            Ok(json!({ "state": "dispatching", "epoch": st.core.id() }))
        }
    }
}

/// 그 자리의 `wait_run` 을 **먼저**(채팅 잠금 밖에서) 취소한다.
fn op_interrupt(b: InterruptBody) -> Result<Value, WireError> {
    let chat = find(&b.chat)?;
    let live = lock(&chat.st).core.live();
    if let (Some(p), Some(o)) = (live, orch()) {
        o.cancel_seat_waits(&seat(&chat.id, p));
    }
    let pre = if b.deliver_queued { pre_spawn(&chat)? } else { None };
    let mut st = lock(&chat.st);
    let (send, next) = st.input.interrupt(b.deliver_queued, now_ms());
    let sent = send && send_interrupt(&chat, &mut st);
    if let Next::Dispatch { src, message } = next {
        let mut st = ensure_ready(&chat, st, pre.as_ref())?;
        dispatch(&chat, &mut st, src, message);
    }
    Ok(json!(sent))
}

fn op_set_model(b: ModelBody) -> Result<Value, WireError> {
    if !word_ok(&b.model) {
        return Err(fail("bad-model", "invalid model"));
    }
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    if st.album_starting { return Err(fail("album-starting", "앨범을 여는 중입니다")); }
    st.model = b.model.clone();
    let Some(a) = st.core.adapter() else { return Ok(json!(false)) };
    let step = a.encode_set_model(&b.model).map_err(|w| fail(w, "the model was not changed"))?;
    Ok(json!(chat_proc::apply(&*chat, &mut st, step)))
}

fn op_set_effort(mut b: EffortBody) -> Result<Value, WireError> {
    b.effort = blank_none(b.effort);
    if b.effort.as_deref().is_some_and(|e| !word_ok(e)) {
        return Err(fail("bad-effort", "invalid reasoning effort"));
    }
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    if st.album_starting { return Err(fail("album-starting", "앨범을 여는 중입니다")); }
    let Some(a) = st.core.adapter() else {
        st.effort = b.effort;
        return Ok(json!(false));
    };
    let step = a.encode_set_effort(b.effort.as_deref()).map_err(|w| fail(w, "the reasoning effort was not changed"))?;
    st.effort = b.effort;
    Ok(json!(chat_proc::apply(&*chat, &mut st, step)))
}

/// 사람의 권한 결정 — 카드로 선 요청만(정책으로 거절한 요청은 표에 없다).
fn op_decide(b: DecideBody) -> Result<Value, WireError> {
    let decision = match b.decision.as_str() {
        "allow" => Decision::Allow,
        "deny" => Decision::Deny,
        _ => return Err(fail("bad-decision", "unknown decision")),
    };
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    if st.core.id().get() != b.epoch {
        return Err(fail("stale-chat", format!("stale producer process (now {})", st.core.id())));
    }
    if !st.core.is_pending(&b.request_id) {
        return Err(fail("unknown-request", "no such permission request is waiting"));
    }
    let Some(a) = st.core.adapter() else { return Err(fail("unknown-request", "no such permission request is waiting")) };
    let step = a.encode_decision(&b.request_id, decision, b.message.as_deref()).map_err(|w| fail(w, "the decision was not sent"))?;
    chat_proc::apply(&*chat, &mut st, step);
    Ok(json!(true))
}

fn op_queue_cancel(b: ClientBody) -> Result<Value, WireError> {
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    let r = st.input.cancel(&b.client_id).map_err(|w| fail(w, "that message was already sent"))?;
    if r {
        notice(&chat, &st, "queue-changed", None);
    }
    Ok(json!(r))
}

fn op_subscribe(b: SubBody, conn: u64) -> Result<Value, WireError> {
    let chat = find(&b.chat)?;
    let gen = {
        let mut t = lock(&TABLE);
        t.next_sub += 1;
        t.next_sub
    };
    let album = album_view(&chat.id);
    let mut st = lock(&chat.st);
    st.subs.retain(|s| !(s.conn == conn && s.window == b.window));
    st.subs.push(Sub { conn, window: b.window, gen });
    chat_proc::flush(&*chat, &mut st);
    Ok(json!({ "subGen": gen, "snapshot": snapshot(&chat, &st, album) }))
}

fn op_unsubscribe(b: SubBody, conn: u64) -> Result<Value, WireError> {
    let chat = find(&b.chat)?;
    let mut st = lock(&chat.st);
    let before = st.subs.len();
    st.subs.retain(|s| !(s.conn == conn && s.window == b.window && Some(s.gen) == b.sub_gen));
    let removed = st.subs.len() != before;
    Ok(json!(removed))
}

/// 화면은 `session-gone` 에 스스로 열지 않고 이것을 묻는다.
fn op_status(b: ChatBody) -> Result<Value, WireError> {
    if !id_ok(&b.chat) {
        return Err(fail("wrong-chat-kind", "that id is not a producer chat"));
    }
    let open = lock(&TABLE).chats.get(&b.chat).cloned();
    match open {
        Some(chat) => {
            let snap = snapshot_of(&chat);
            Ok(json!({ "open": true, "snapshot": snap }))
        }
        None => {
            let why = lock(&TABLE).gone.iter().find(|(c, _)| *c == b.chat).map(|(_, w)| *w).unwrap_or("server-restarted");
            Ok(json!({ "open": false, "gone": why, "album": album_view(&b.chat) }))
        }
    }
}

fn close(id: &str, why: EndWhy) -> bool {
    let chat = {
        let mut t = lock(&TABLE);
        let Some(c) = t.chats.remove(id) else { return false };
        remember_gone(&mut t, id, why.word());
        c
    };
    let mut st = lock(&chat.st);
    st.input = Input::default();
    close_proc(&chat, &mut st, why);
    crate::chat_token::forget(id);
    true
}

fn list() -> Value {
    let chats: Vec<Arc<ProducerChat>> = lock(&TABLE).chats.values().cloned().collect();
    let mut rows: Vec<Value> = chats
        .iter()
        .map(|c| {
            let st = lock(&c.st);
            let (life, ended) = life_word(st.life);
            json!({
                "chat": c.id,
                "cli": st.cli,
                "model": st.model,
                "repo": st.repo,
                "epoch": st.core.id(),
                "status": st.core.status(),
                "life": life,
                "ended": ended,
                "subs": st.subs.len(),
            })
        })
        .collect();
    rows.sort_by(|a, b| a["chat"].as_str().cmp(&b["chat"].as_str()));
    json!(rows)
}

// ---------------------------------------------------------------------------
// 수명 — 구독 · TTL · 앨범 끝 · 모두 닫기
// ---------------------------------------------------------------------------

pub(crate) fn conn_gone(conn: u64) -> usize {
    drop_subs(|s| s.conn == conn)
}

/// `gens` 의 **그 세대만** 지운다 — 같은 라벨의 새 페이지가 그 사이 건 구독을 옛 페이지의 늦은 정리가 지우지 않게(라벨만으로 정리하지 않는다).
pub(crate) fn detach_window(window: &str, gens: &[u64]) -> usize {
    drop_subs(|s| s.window == window && gens.contains(&s.gen))
}

fn drop_subs(pick: impl Fn(&Sub) -> bool) -> usize {
    let chats: Vec<Arc<ProducerChat>> = lock(&TABLE).chats.values().cloned().collect();
    let mut n = 0;
    for c in chats {
        let mut st = lock(&c.st);
        let before = st.subs.len();
        st.subs.retain(|s| !pick(s));
        n += before - st.subs.len();
    }
    if n > 0 {
        wake_reaper();
    }
    n
}

pub(crate) fn close_all() -> usize {
    let ids: Vec<String> = lock(&TABLE).chats.keys().cloned().collect();
    ids.iter().filter(|id| close(id, EndWhy::CloseAll)).count()
}

pub(crate) fn live_count() -> usize {
    lock(&TABLE).chats.len()
}

static END_GRACE_OVERRIDE_MS: AtomicU64 = AtomicU64::new(0);

fn end_grace() -> Duration {
    match END_GRACE_OVERRIDE_MS.load(Ordering::SeqCst) {
        0 => ALBUM_END_GRACE,
        ms => Duration::from_millis(ms),
    }
}

#[cfg(test)]
pub(crate) fn set_end_grace_for_test(d: Option<Duration>) {
    END_GRACE_OVERRIDE_MS.store(d.map_or(0, |d| d.as_millis().max(1) as u64), Ordering::SeqCst);
    wake_reaper();
}

/// 귀속 앨범이 끝났나(완료 · 중단 · 보관으로 표에서 사라짐). 오케스트레이션 잠금 — 채팅 잠금 **앞**에서만.
fn album_over(chat: &str) -> bool {
    let Some(o) = orch() else { return false };
    match o.producer_album(chat) {
        Some((_, state, _)) => matches!(state, crate::orchestration::RunState::Done | crate::orchestration::RunState::Stopped),
        None => o.producer_album_gone(chat),
    }
}

pub(crate) fn sweep(now: Instant) -> usize {
    let grace = end_grace();
    let chats: Vec<Arc<ProducerChat>> = lock(&TABLE).chats.values().cloned().collect();
    let o = orch();
    let mut closed = 0;
    for c in chats {
        // 오케스트레이션 잠금은 채팅 잠금 **앞**에서.
        let album = o.as_ref().and_then(|o| o.producer_album(&c.id));
        let album_gone = album.is_none() && o.as_ref().is_some_and(|o| o.producer_album_gone(&c.id));
        let mut st = lock(&c.st);
        match st.input.dispatch_expired(now_ms(), DISPATCH_MS) {
            Some(Src::Wake { wake_id }) => {
                st.wake_view = None;
                if let Some(p) = st.core.live() {
                    let s = seat(&c.id, p);
                    orch_later(move |o| o.wake_ended(&s, &wake_id, WakeEnd::Unacked));
                }
            }
            Some(_) => notice(&c, &st, "queue-failed", None),
            None => {}
        }
        // 끝난 앨범 · 보관해 표에서 사라진 앨범(`album_gone`)은 같은 수명이다 — 쉬면 닫고 유예 뒤 끊고 닫는다.
        let ended = album_gone
            || matches!(album, Some((_, crate::orchestration::RunState::Done | crate::orchestration::RunState::Stopped, _)));
        if !st.core.has_proc() || st.life != Life::Live {
            // 앨범이 끝날 때 이미 프로세스가 없었다(스스로 끝남 · 깨짐) — 그래도 P 를 지운다
            if ended && !st.core.has_proc() && st.life != Life::Exiting {
                if let Some(f) = st.agy.as_ref().filter(|f| f.exists()) {
                    f.clear();
                }
            }
            continue;
        }
        let idle = st.core.status() != Status::Running && !st.input.busy() && st.input.queue.is_empty();
        let why = if ended {
            let seen = *st.album_end_seen.get_or_insert(now);
            (idle || now.saturating_duration_since(seen) >= grace).then_some(EndWhy::AlbumEnded)
        } else {
            None
        };
        if let Some(w) = why {
            close_proc(&c, &mut st, w);
            closed += 1;
        }
    }
    closed
}

static REAPER: LazyLock<(Mutex<bool>, Condvar)> = LazyLock::new(|| (Mutex::new(false), Condvar::new()));

fn wake_reaper() {
    static STARTED: std::sync::Once = std::sync::Once::new();
    STARTED.call_once(|| {
        std::thread::spawn(|| loop {
            let n = sweep(Instant::now());
            if n > 0 {
                log::line(format!("producer chat: closed {n} process(es) (ttl · album end)"));
            }
            agy::retry_pending();
            // 새 사건이 없어도 깨움 시한을 다시 판정한다.
            wake::tick();
            let (m, cv) = &*REAPER;
            let g = lock(m);
            let (mut g, _) = cv.wait_timeout(g, Duration::from_secs(1)).unwrap_or_else(|e| e.into_inner());
            *g = false;
        });
    });
    let (m, cv) = &*REAPER;
    *lock(m) = true;
    cv.notify_all();
}

// ---------------------------------------------------------------------------
// 시험 — 가짜 CLI · 끼운 오케스트레이션
// ---------------------------------------------------------------------------

#[cfg(test)]
pub(crate) struct FakeCli {
    pub exe: String,
    pub args: Vec<String>,
    pub env: Vec<(String, String)>,
    pub root: PathBuf,
    pub mcp_port: Option<u16>,
    /// 스튜디오가 맡겨졌다고 보나 · 그 작업안 칸.
    /// 가짜 대화 색인(갈라 오기 시험 — `(에이전트, 루트)`).
    pub conv_roots: Vec<(&'static str, PathBuf)>,
}

#[cfg(test)]
static FAKE: Mutex<Option<FakeCli>> = Mutex::new(None);
#[cfg(test)]
static TEST_ORCH: Mutex<Option<Arc<Orchestration>>> = Mutex::new(None);
#[cfg(test)]
static TEST_EVENTS: Mutex<Vec<Value>> = Mutex::new(Vec::new());
#[cfg(test)]
static TEST_ARGV: Mutex<Vec<String>> = Mutex::new(Vec::new());

#[cfg(test)]
fn fake() -> MutexGuard<'static, Option<FakeCli>> {
    lock(&FAKE)
}

#[cfg(test)]
fn note_argv_for_test(a: &[String]) {
    *lock(&TEST_ARGV) = a.to_vec();
}

#[cfg(test)]
pub(crate) fn album_brief_for_test(repo: &str) -> String {
    launch::album_fork_brief(repo, Some("run-test"), Lang::Ko)
}
