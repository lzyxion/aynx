//! 앨범 시작의 공용 걸음 — Run 을 여는 사람 op 는 채팅 타일 `/album` 의 `producer_tile_album`(`tile_album.rs`) 하나다(→ docs/invariants.md 전문 2 · 9).
//! 준비(`prepare_album`) 뒤 [`open_prepared`] 를 지난다. 이어받기(`producer_chat_open` 의 adopt)는 Run 을 열지 않는다.

use super::*;
use crate::orchestration::album_start::{checkpoint, repository, PreparedAlbum};

/// 시작 요청만 직렬화한다. 같은 (tile, clientId)는 처음 확정 결과(글 본문은 기억하지 않는다).
pub(super) type StartResults = HashMap<(String, String), Value>;
pub(super) static STARTS: LazyLock<Mutex<StartResults>> = LazyLock::new(Default::default);

/// 같은 채팅의 재개 · 이어받기도 시작 확정과 엇갈려 항목을 바꾸지 못하게 한다.
pub(super) fn open(b: OpenBody) -> Result<Value, WireError> {
    let _starts = lock(&STARTS);
    op_open(b)
}

pub(super) fn cli(name: &str) -> Result<Cli, WireError> {
    match name {
        "claude" => Ok(Cli::Claude),
        "codex" => Ok(Cli::Codex),
        "agy" => Ok(Cli::Agy),
        _ => Err(fail("bad-args", "프로듀서 CLI가 올바르지 않습니다")),
    }
}

/// 준비한 앨범에 세울 프로듀서 채팅 — 몸은 사람 op 가 다시 본 값이다.
pub(super) struct Opening {
    pub chat: String,
    pub cli: Cli,
    pub model: String,
    pub effort: Option<String>,
    pub fork_from: Option<String>,
    pub client_id: String,
    pub text: String,
    pub lang: Lang,
}

/// 준비 뒤의 걸음 — 프로세스 → Run 확정 → 첫 글. 확정 전 실패는 토큰 · 프로세스 · 표 · ref 를 거두고 오류,
/// 확정 뒤에는 늘 `Ok`(첫 글 쓰기 실패만 `sent:false`). 부르는 쪽은 `STARTS` 를 쥔다.
pub(super) fn open_prepared(prepared: &mut PreparedAlbum, b: Opening) -> Result<Value, WireError> {
    let chat = Arc::new(ProducerChat {
        id: b.chat.clone(),
        st: Mutex::new(State {
            cli: b.cli,
            model: b.model,
            effort: b.effort,
            repo: prepared.start.repo.clone(),
            album: Some(prepared.id.clone()),
            album_starting: true,
            conversation: None,
            fork_from: b.fork_from,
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
            read_only: false,
            last_turn_end: None,
            wake_view: None,
            agy: None,
            refused: None,
            lang: b.lang,
        }),
        cv: Condvar::new(),
    });
    {
        let mut t = lock(&TABLE);
        if t.chats.contains_key(&b.chat) {
            return Err(fail("chat-in-use", "채팅 id가 이미 사용 중입니다"));
        }
        t.chats.insert(b.chat.clone(), Arc::clone(&chat));
    }
    // ⑥ 준비 신호까지 기다린 뒤 L4를 놓는다. 실패는 토큰 · 프로세스 · 표 · ref 순으로 거둔다.
    let ready = ensure_ready(
        &chat,
        lock(&chat.st),
        Some(&PreSpawn {
            plan_tools: prepared.album.plan_tools,
        }),
    );
    let proc = match ready {
        Ok(st) => st.core.live().ok_or_else(|| fail("spawn-failed", "프로듀서가 끝났습니다")),
        Err(e) => Err(e),
    };
    let commit = proc.and_then(|proc| {
        checkpoint("ready").map_err(|e| fail(e.code, e.message))?;
        prepared.commit(&seat(&b.chat, proc)).map_err(|e| fail(e.code, e.message))
    });
    if let Err(e) = commit {
        close(&b.chat, EndWhy::AlbumStartFailed);
        // 잡 종료 뒤 감시 스레드가 임시 자리까지 거둔 다음 ref 소유자를 놓는다.
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut st = lock(&chat.st);
        while st.core.has_proc() {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            st = chat.cv.wait_timeout(st, left).unwrap_or_else(|e| e.into_inner()).0;
        }
        return Err(e);
    }
    // ⑨ Run 확정 뒤 첫 글. stdin 실패만 Run을 남기고 sent:false로 돌려준다.
    let mut st = lock(&chat.st);
    st.album_starting = false;
    let sent = match st.input.submit(&b.client_id, b.text.as_str(), now_ms(), true) {
        Ok(Submit::Dispatch { src, message }) => {
            if checkpoint("stdin").is_err() {
                st.input.write_failed();
                false
            } else {
                dispatch(&chat, &mut st, src, message)
            }
        }
        _ => false,
    };
    // 첫 글은 화면 입력 칸으로 돌려준다. 서버 대기열에도 남기면 사람이 다시 보낼 때 두 번 간다.
    if !sent {
        st.input = Input::default();
    }
    let result = json!({"runId": prepared.id, "gen": 1, "chat": b.chat, "sent": sent,
        "state": if sent { "dispatching" } else { "not-sent" }, "epoch": st.core.id()});
    drop(st);
    wake_reaper();
    Ok(result)
}

/// 작업자 worktree 를 둘 형제 폴더 `<저장소>-wt`.
pub(super) fn worktree_dir(repo: &str) -> Result<String, WireError> {
    let path = std::path::Path::new(repo);
    path.parent()
        .zip(path.file_name())
        .map(|(p, n)| p.join(format!("{}-wt", n.to_string_lossy())).display().to_string())
        .ok_or_else(|| fail("not-a-repo", "작업 폴더를 정할 수 없습니다"))
}

/// 대화 색인의 시작 cwd → git toplevel → 주 저장소 신원.
/// Codex 조정자의 임시 폴더면 재개와 같이 Run 저장소를 우선하고, 장부에 없으면 서버 타일 폴더를 검증한다.
pub(super) fn fork_repo(cli: Cli, conv: &str, tile_cwd: &str) -> Result<String, WireError> {
    use crate::agent_sessions::{recorded_cwd_in, target, CwdMiss};
    let t = target(match cli {
        Cli::Claude => "claude",
        Cli::Codex => "codex",
        Cli::Agy => "agy",
    })
    .map_err(|_| fail("bad-args", "CLI가 올바르지 않습니다"))?;
    let (mut cwd, missing) = match recorded_cwd_in(t, &conv_roots(t), conv) {
        Ok(cwd) => (cwd, false),
        Err(CwdMiss::NoFolder(cwd)) => (cwd, true),
        Err(CwdMiss::BadId) => return Err(fail("bad-conversation", "대화 id가 올바르지 않습니다")),
        Err(CwdMiss::NotFound) => return Err(fail("conversation-not-found", "대화가 없습니다")),
    };
    // 정리 전에도 빈 임시 폴더는 저장소가 아니다. 보관 등으로 Run 이 없으면 예약한 타일의 폴더를 다시 검사한다.
    if let Some(chat) = codex_producer(cli, &cwd) {
        cwd = producer_repo(&chat).unwrap_or_else(|| tile_cwd.to_string());
    } else if missing {
        return Err(fail("conversation-folder-missing", "대화의 폴더가 없습니다"));
    }
    repository(&cwd).map_err(|e| fail(e.code, e.message))
}

pub(super) fn remove_artist(value: Value) -> Result<Value, WireError> {
    let _starts = lock(&STARTS);
    let id = value["id"].as_str().ok_or_else(|| fail("bad-args", "아티스트 id가 없습니다"))?;
    let o = orch().ok_or_else(|| fail("unavailable", "오케스트레이션이 없습니다"))?;
    let ids = o.artist_in_use(id);
    if !ids.is_empty() {
        return Err(fail("artist-in-use", json!({"runIds": ids}).to_string()));
    }
    crate::orchestration::artists::remove_on_server(id, |id| {
        let ids = o.artist_in_use(id);
        if ids.is_empty() {
            Ok(())
        } else {
            Err(crate::errors::with_reason("artist-in-use", json!({"runIds": ids}).to_string()))
        }
    })
    .map(|v| json!(v))
    .map_err(|e| fail("artist-remove", e))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SeedBody {
    names: crate::orchestration::artists::SeedNames,
}

/// 기본 아티스트 씨앗 — 아티스트가 0명일 때만 · 이 서버의 PATH 에 있는 CLI 로만(`find_exe` — 띄우기와 같은 찾기). 시작 op 와 직렬.
pub(super) fn seed_artists(value: Value) -> Result<Value, WireError> {
    let _starts = lock(&STARTS);
    let b: SeedBody = serde_json::from_value(value).map_err(|_| fail("bad-args", "아티스트 씨앗 몸이 올바르지 않습니다"))?;
    let path = std::env::var_os("PATH");
    let installed = |c: crate::orchestration::config::RoleCli| crate::orchestration::spawn::find_exe(c.as_str(), path.as_deref()).is_some();
    crate::orchestration::artists::seed_on_server(&b.names, installed).map(|v| json!(v)).map_err(|e| {
        // 낱말이 붙은 거절은 그대로 · 파일 오류만 감싼다
        if e.starts_with('[') {
            WireError::new(PRODUCER, e)
        } else {
            fail("artist-seed", e)
        }
    })
}
