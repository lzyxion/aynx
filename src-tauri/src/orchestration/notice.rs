//! **감독 사건** — 창이 하나도 없어도 사람이 개입해야 할 일을 놓치지 않게 서버가 사건 id 와 함께 만든다(창이 없으면 메신저로).
//! 주 창은 사건 id 로 한 번만 보인다 — 오케스트레이션 알림은 이 길 하나다(보드가 따로 알리지 않는다).
//!
//! 불변식: 사건에는 토큰 · 프롬프트 본문이 없다(Run 이름 · Task 제목 · 종류 낱말 · Attempt id 만). 제목은 사람이 쓴 것이라 메신저에는
//! 길이를 잘라 싣는다. 저장소 경로는 사건과 메신저 글에 싣지 않는다.

use std::collections::VecDeque;
use std::sync::Mutex;

use serde::Serialize;
use serde_json::{json, Value};

use super::store::{Orchestration, Slot};

/// GUI 가 같은 이름으로 창에 중계한다(`client::RELAYED`).
pub(crate) const EVT_NOTICE: &str = "orchestration-notice";

pub(crate) const NOTICES_MAX: usize = 100;

/// 비밀 · 본문을 싣지 않는다.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Notice {
    pub id: String,
    pub run_id: String,
    pub run_name: String,
    pub kind: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attempt_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_title: Option<String>,
    /// 고정 낱말(한도 이름 · 거절 사유 등) — 사람 글이 아니다.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    pub at: u64,
}

pub(crate) const RECENT_MAX: usize = 50;

/// 미확인 큐 + 확인된 최근 사건. 창의 알림 센터는 페이지 메모리라 F5 · 재부착이 지우므로, 확인된 것을 서버 메모리에 남겨
/// 다시 뜬 주 창이 알림 센터에만 다시 적는다. 디스크에는 쓰지 않는다.
#[derive(Default)]
pub(crate) struct Notices(Mutex<VecDeque<Notice>>, Mutex<VecDeque<Notice>>);

impl Notices {
    fn push(&self, n: Notice) -> bool {
        let mut q = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if q.iter().any(|x| x.id == n.id) {
            return false;
        }
        if q.len() >= NOTICES_MAX {
            q.pop_front();
        }
        q.push_back(n);
        true
    }

    pub(crate) fn list(&self) -> Vec<Notice> {
        self.0.lock().unwrap_or_else(|e| e.into_inner()).iter().cloned().collect()
    }

    pub(crate) fn ack(&self, ids: &[String]) -> usize {
        let mut q = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let (gone, keep): (VecDeque<Notice>, VecDeque<Notice>) = q.drain(..).partition(|n| ids.iter().any(|i| i == &n.id));
        *q = keep;
        drop(q);
        let n = gone.len();
        let mut r = self.1.lock().unwrap_or_else(|e| e.into_inner());
        for x in gone {
            if r.len() >= RECENT_MAX {
                r.pop_front();
            }
            r.push_back(x);
        }
        n
    }

    pub(crate) fn recent(&self) -> Vec<Notice> {
        self.1.lock().unwrap_or_else(|e| e.into_inner()).iter().cloned().collect()
    }
}

/// `None` 이면 메신저로 보내지 않는다(앱 안 알림만). 표는 프런트 `messenger-notify.ts` 의 `noticeGrade` 와 같아야 한다.
pub(crate) fn messenger_grade(kind: &str) -> Option<crate::messenger::Grade> {
    use crate::messenger::Grade;
    match kind {
        "verify-approval" | "verify-needs-human" | "worker-blocked" | "worker-needs-approval" | "auto-merge-stopped" | "repo-identity-changed"
        | "commit-rejected" | "limit" | "coordinator-exited" => Some(Grade::Action),
        "run-ended" => Some(Grade::Done),
        "verify-failed" | "spawn-failed" | "worker-exited" | "reviewer-exited" => Some(Grade::Failed),
        _ => None,
    }
}

pub(crate) fn messenger_label(run_name: &str) -> String {
    use crate::i18n::tr;
    let name = clip(run_name, 60);
    if name.is_empty() {
        tr!(ko: "앨범", en: "Album")
    } else {
        tr!(ko: "앨범 «{name}»", en: "Album «{name}»")
    }
}

/// 이벤트 몸의 종류 낱말을 고정 글자로(모르는 것은 `other`).
pub(crate) fn kind_word(k: &str) -> &'static str {
    match k {
        "worker-exited" => "worker-exited",
        "reviewer-exited" => "reviewer-exited",
        "exit-unconfirmed" => "exit-unconfirmed",
        "spawn-failed" => "spawn-failed",
        "limit" => "limit",
        "coordinator-exited" => "coordinator-exited",
        "run-ended" => "run-ended",
        "commit-rejected" => "commit-rejected",
        "verify-approval" => "verify-approval",
        "verify-failed" => "verify-failed",
        "worker-blocked" => "worker-blocked",
        "worker-idle" => "worker-idle",
        "turn-timeout" => "turn-timeout",
        "verify-needs-human" => "verify-needs-human",
        "repo-identity-changed" => "repo-identity-changed",
        "run-adopted" => "run-adopted",
        "wake-limit" => "wake-limit",
        "wake-ignored" => "wake-ignored",
        "wake-failed" => "wake-failed",
        "wake-turn-timeout" => "wake-turn-timeout",
        "auto-merge-stopped" => "auto-merge-stopped",
        "worker-needs-approval" => "worker-needs-approval",
        _ => "other",
    }
}

/// 창이 없을 때 Rust 가 보내는 메신저 글([`send_messenger`]).
pub(crate) fn message_text(n: &Notice) -> String {
    use crate::i18n::tr;
    let task = n.task_title.as_deref().map(|t| clip(t, 60));
    let who = match &task {
        Some(t) => format!(" · {t}"),
        None => String::new(),
    };
    let what = match n.kind {
        "worker-exited" => tr!(ko: "아티스트가 보고 없이 끝났습니다", en: "An artist exited without reporting"),
        "reviewer-exited" => tr!(ko: "검토자가 판정 없이 끝났습니다", en: "A reviewer exited without a verdict"),
        "exit-unconfirmed" => tr!(ko: "아티스트 프로세스 종료를 확인하지 못했습니다", en: "An artist's process exit is unconfirmed"),
        "spawn-failed" => tr!(ko: "아티스트를 띄우지 못했습니다", en: "An artist could not start"),
        "limit" => match n.detail.as_deref() {
            Some("coordination-time") => tr!(ko: "조율 시간 한도에 도달했습니다", en: "Coordination time limit reached"),
            Some("execution-time") => tr!(ko: "실행 시간 한도에 도달했습니다", en: "Execution time limit reached"),
            Some("maxTotalWorkers") => tr!(ko: "총 워커 한도에 도달했습니다", en: "Total worker limit reached"),
            Some("maxReviews") => tr!(ko: "검토 수 한도에 도달했습니다", en: "Review limit reached"),
            Some("maxTasks") => tr!(ko: "작업 수 한도에 도달했습니다", en: "Task limit reached"),
            Some("maxDeliveries") => tr!(ko: "이어지는 턴 수 한도에 도달했습니다", en: "Follow-up turn limit reached"),
            _ => tr!(ko: "스웜이 한도에 닿았습니다", en: "The swarm reached a limit"),
        },
        "coordinator-exited" if n.detail.as_deref() == Some("already-paused") => tr!(
            ko: "프로듀서가 끝났습니다(앨범은 이미 멈춰 있었습니다)",
            en: "The producer exited (the album was already paused)"
        ),
        "coordinator-exited" => tr!(ko: "프로듀서가 끝나 앨범이 멈췄습니다", en: "The producer exited — the album is paused"),
        // detail 은 끝 상태 — 중단(사람 ■ · 실행 한도)으로 끝났으면 "끝났습니다" 가 아니다(프런트 `noticeText` 와 같은 갈래)
        "run-ended" if n.detail.as_deref() == Some("stopped") => tr!(ko: "앨범이 중단됐습니다", en: "The album was stopped"),
        "run-ended" => tr!(ko: "앨범이 끝났습니다", en: "The album ended"),
        "commit-rejected" => tr!(
            ko: "앱이 아티스트 커밋을 거절했습니다 — 사람이 손써야 합니다",
            en: "The app refused an artist's commit — a person must fix it"
        ),
        "verify-approval" => tr!(
            ko: "통합 후보의 검증이 사람 확인을 기다립니다",
            en: "An integration candidate's verification is waiting for your approval"
        ),
        "verify-failed" => tr!(ko: "수락 전 검증이 통과하지 않았습니다", en: "The pre-acceptance verification did not pass"),
        "worker-blocked" => tr!(
            ko: "아티스트가 맡긴 범위 밖의 것이 필요해 멈췄습니다 — 프로듀서가 무엇이 필요한지 알려 줍니다",
            en: "An artist is blocked — it needs something outside the delegated scope (the producer will tell you what)"
        ),
        "worker-idle" => tr!(ko: "아티스트의 턴이 보고 없이 끝났습니다", en: "An artist's turn ended without a report"),
        "turn-timeout" => tr!(ko: "아티스트 턴이 시한을 넘겨 끝냈습니다", en: "An artist's turn ran past its time limit and was ended"),
        "verify-needs-human" => tr!(
            ko: "앨범 구성이 바뀌어 검증을 무인으로 돌리지 않았습니다 — 사람 확인을 기다립니다",
            en: "The album configuration changed, so the verification was not run unattended — it waits for your approval"
        ),
        "repo-identity-changed" => tr!(
            ko: "저장소가 앨범을 시작한 그 저장소가 아닙니다 — 통합을 멈추고 보류했습니다",
            en: "The repository is not the one the album started with — integration was put on hold"
        ),
        "run-adopted" => tr!(
            ko: "다른 AI 타일이 멈춘 앨범을 이어받았습니다",
            en: "Another AI tile took over the paused album"
        ),
        "wake-limit" => tr!(
            ko: "앱이 프로듀서를 더 깨우지 않습니다 — 프로듀서 채팅에 말하면 이어 갑니다",
            en: "Aynx stopped waking the producer — message the producer chat to continue"
        ),
        "wake-ignored" => tr!(
            ko: "프로듀서가 앱의 깨움에 반응하지 않았습니다 — 앨범을 확인하세요",
            en: "The producer did not respond to Aynx's wake-up — check the album"
        ),
        "wake-failed" => tr!(
            ko: "앱이 프로듀서를 깨우지 못했습니다 — 프로듀서 채팅에 말하면 이어 갑니다",
            en: "Aynx could not wake the producer — message the producer chat to continue"
        ),
        "wake-turn-timeout" => tr!(
            ko: "앱이 깨운 프로듀서 턴이 시한을 넘겨 끊었습니다",
            en: "A producer turn started by Aynx ran past its time limit and was interrupted"
        ),
        "auto-merge-stopped" => tr!(
            ko: "자동 병합을 멈췄습니다 — 앨범에서 까닭을 보고 [병합] 하세요",
            en: "Auto-merge stopped — see why in the album, then use [Merge]"
        ),
        "worker-needs-approval" => tr!(
            ko: "아티스트가 승인을 기다립니다 — Aynx 앨범에서 답하세요",
            en: "An artist is waiting for your approval — answer it in the album in Aynx"
        ),
        _ => tr!(ko: "앨범에 사건이 있습니다", en: "Something happened in the album"),
    };
    let why = match (n.kind, n.detail.as_deref()) {
        // detail 은 도구 원어 — 종류 낱말로(프런트 `approvalKindText` 와 같은 표)
        ("worker-needs-approval", Some(d)) => format!(" ({})", approval_kind(d)),
        ("commit-rejected" | "verify-failed" | "verify-needs-human" | "spawn-failed" | "auto-merge-stopped", Some(d)) => {
            format!(" ({})", clip(d, 40))
        }
        _ => String::new(),
    };
    format!("{what}{why}{who}")
}

/// [`Notice`] 의 직렬화 모양에서 메신저 글에 쓰는 칸만.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct NoticeWire {
    kind: String,
    run_name: String,
    #[serde(default)]
    task_title: Option<String>,
    #[serde(default)]
    detail: Option<String>,
}

/// 순수 — 사건 몸에서 메신저 한 통. `None` = 모르는 몸이거나 진단성 사건(앱 안 알림만).
pub(crate) fn messenger_notice(body: &Value) -> Option<crate::messenger::Message> {
    let n: NoticeWire = serde_json::from_value(body.clone()).ok()?;
    let kind = kind_word(&n.kind);
    let grade = messenger_grade(kind)?;
    let text = message_text(&Notice {
        id: String::new(),
        run_id: String::new(),
        run_name: n.run_name.clone(),
        kind,
        attempt_id: None,
        task_title: n.task_title,
        // 끝 상태와 한도 이름만 고정 문구를 고르는 데 쓴다.
        detail: n.detail.filter(|_| matches!(kind, "run-ended" | "limit")),
        at: 0,
    });
    Some(
        crate::messenger::Message::plain(crate::instance::window_title(crate::instance::DEV), messenger_label(&n.run_name), text)
            .graded(Some(grade)),
    )
}

/// 창이 없을 때 한 통 — 세션 서버(붙은 GUI 0개)와 GUI 트레이(메인 PC 창 0개)가 함께 쓴다.
/// 창이 없으면 자리 비움으로 본다(`operations::notify` 머리말과 같다) — `when` 을 따지지 않는다.
pub(crate) async fn send_messenger(body: Value, log: impl Fn(String)) {
    let Some(message) = messenger_notice(&body) else {
        return;
    };
    let Ok(prefs) = tokio::task::spawn_blocking(crate::settings::messenger_prefs).await else {
        return;
    };
    let channels = crate::operations::notify::channels(&prefs);
    if channels.is_empty() {
        return;
    }
    if let Err(e) = crate::messenger::send_plain(message, channels).await {
        log(format!("messenger — orchestration notice not sent: {e}"));
    }
}

/// 작업자 승인 요청 도구 → 종류 낱말(Codex `commandExecution` · `fileChange` · agy `agyCommand` · `agyEdit` · Claude 도구 이름 · `mcp__…`).
fn approval_kind(tool: &str) -> String {
    use crate::i18n::tr;
    match tool {
        "Bash" | super::codex_app::COMMAND_TOOL | super::agy_acp::COMMAND_TOOL => tr!(ko: "명령 실행", en: "run a command"),
        super::codex_app::FILE_TOOL | super::agy_acp::EDIT_TOOL | "Edit" | "Write" | "MultiEdit" | "NotebookEdit" => tr!(ko: "파일 편집", en: "edit files"),
        t if t.starts_with("mcp__") => tr!(ko: "MCP 도구", en: "MCP tool"),
        t => tr!(ko: "{t} 도구", en: "{t} tool", t = clip(t, 40)),
    }
}

fn clip(text: &str, max: usize) -> String {
    let flat: String = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= max {
        flat
    } else {
        let mut s: String = flat.chars().take(max.saturating_sub(1)).collect();
        s.push('…');
        s
    }
}

impl Orchestration {
    /// 상태를 바꾼 그 잠금 안에서 부른다. 스웜 한도는 종류와 값마다 한 번만 알린다.
    /// 턴 시한은 같아도 워커마다 매 턴 따로 끝나므로 `turn_ended` 사건의 seq로 구분한다.
    pub(super) fn raise(&self, slot: &Slot, kind: &'static str, attempt_id: Option<&str>, detail: Option<&str>) {
        let r = &slot.run;
        let attempt = attempt_id.and_then(|a| r.attempts.iter().find(|x| x.id == a));
        let task_title = attempt
            .and_then(|a| r.task(&a.task_id))
            .map(|t| clip(&t.title, 120));
        let l = &r.limits;
        let limit = match (kind, detail) {
            ("limit", Some("maxTotalWorkers")) => Some(l.max_total_workers),
            ("limit", Some("maxReviews")) => Some(l.max_reviews),
            ("limit", Some("maxTasks")) => Some(l.max_tasks),
            ("limit", Some("maxDeliveries")) => Some(l.max_deliveries),
            ("limit", Some("coordination-time")) => Some(l.coordination_minutes),
            ("limit", Some("execution-time")) => Some(l.coordination_minutes + l.execution_grace_minutes),
            _ => None,
        };
        let id = if let Some(value) = limit {
            let id = format!("{}#{kind}:{}:{value}", r.id, detail.unwrap_or("-"));
            if !slot.notified_limits.borrow_mut().insert(id.clone()) {
                return;
            }
            id
        } else {
            format!("{}#{}:{kind}:{}", r.id, r.seq, attempt_id.unwrap_or("-"))
        };
        let n = Notice {
            id,
            run_id: r.id.clone(),
            run_name: clip(&r.name, 80),
            kind,
            attempt_id: attempt_id.map(str::to_string),
            task_title,
            detail: detail.map(str::to_string),
            at: self.now(),
        };
        let body = serde_json::to_value(&n).unwrap_or(Value::Null);
        if self.notices.push(n) {
            (self.emit)(EVT_NOTICE, body);
        }
    }

    pub(crate) fn notices_view(&self) -> Value {
        json!(self.notices.list())
    }

    pub(crate) fn notices_recent_view(&self) -> Value {
        json!(self.notices.recent())
    }

    pub(crate) fn notices_ack(&self, ids: &[String]) -> usize {
        self.notices.ack(ids)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn notice(id: &str, kind: &'static str) -> Notice {
        Notice { id: id.into(), run_id: "run-x".into(), run_name: "앨범".into(), kind, attempt_id: None, task_title: None, detail: None, at: 1 }
    }

    #[test]
    fn messenger_grade_table() {
        use crate::messenger::Grade;
        assert_eq!(messenger_grade("verify-approval"), Some(Grade::Action));
        assert_eq!(messenger_grade("worker-blocked"), Some(Grade::Action));
        assert_eq!(messenger_grade("run-ended"), Some(Grade::Done));
        assert_eq!(messenger_grade("verify-failed"), Some(Grade::Failed));
        for quiet in ["exit-unconfirmed", "wake-limit", "wake-ignored", "wake-failed", "wake-turn-timeout", "worker-idle", "turn-timeout", "run-adopted", "other"] {
            assert_eq!(messenger_grade(quiet), None, "{quiet}");
        }
        crate::i18n::set_lang(crate::i18n::Lang::Ko);
        assert_eq!(messenger_label("결제 리팩터"), "앨범 «결제 리팩터»");
        assert_eq!(messenger_label(""), "앨범");
    }

    #[test]
    fn messenger_notice_follows_the_grade_table() {
        use crate::messenger::Grade;
        let body = |kind: &'static str| serde_json::to_value(notice("x", kind)).unwrap();
        let m = messenger_notice(&body("verify-approval")).expect("사람 확인은 보낸다");
        assert_eq!(m.grade(), Some(Grade::Action));
        assert_eq!(m.debug_lines()[1], message_text(&notice("x", "verify-approval")));
        assert_eq!(messenger_notice(&body("run-ended")).map(|m| m.grade()), Some(Some(Grade::Done)));
        assert_eq!(messenger_notice(&body("worker-exited")).map(|m| m.grade()), Some(Some(Grade::Failed)));
        assert!(messenger_notice(&body("wake-ignored")).is_none(), "진단성 사건은 앱 안 알림만");
        assert!(messenger_notice(&json!({ "kind": "run-ended" })).is_none(), "모양이 다르면 보내지 않는다");
    }

    /// 중단으로 끝난 앨범은 "끝났습니다" 가 아니다 — 창 없는 메신저 글도 끝 상태를 읽는다(한도 외에 다른 종류의 detail 은 싣지 않는다).
    #[test]
    fn run_ended_by_stop_says_stopped() {
        crate::i18n::set_lang(crate::i18n::Lang::Ko);
        let ended = |detail: Option<&str>| Notice { detail: detail.map(str::to_string), ..notice("x", "run-ended") };
        assert_eq!(message_text(&ended(Some("stopped"))), "앨범이 중단됐습니다");
        assert_eq!(message_text(&ended(Some("done"))), "앨범이 끝났습니다");
        assert_eq!(message_text(&ended(None)), "앨범이 끝났습니다");
        let wire = |n: Notice| messenger_notice(&serde_json::to_value(n).unwrap()).unwrap().debug_lines()[1].clone();
        assert_eq!(wire(ended(Some("stopped"))), "앨범이 중단됐습니다");
        let rejected = Notice { detail: Some("dirty".into()), ..notice("x", "commit-rejected") };
        assert_eq!(wire(rejected.clone()), message_text(&Notice { detail: None, ..rejected }));
    }

    /// 승인 요청 글에는 도구 원어(`commandExecution` 등) 대신 종류 낱말이 선다.
    #[test]
    fn approval_notice_names_the_kind() {
        crate::i18n::set_lang(crate::i18n::Lang::Ko);
        let text = |tool: &str| message_text(&Notice { detail: Some(tool.into()), ..notice("x", "worker-needs-approval") });
        assert!(text("commandExecution").contains("(명령 실행)"), "{}", text("commandExecution"));
        assert!(text("agyCommand").contains("(명령 실행)") && text("Bash").contains("(명령 실행)"));
        assert!(text("fileChange").contains("(파일 편집)") && text("agyEdit").contains("(파일 편집)") && text("Write").contains("(파일 편집)"));
        assert!(text("mcp__aynx-sessions__get_run").contains("(MCP 도구)"));
        assert!(text("WebFetch").contains("(WebFetch 도구)"));
        for raw in ["commandExecution", "agyCommand", "fileChange", "agyEdit", "mcp__"] {
            assert!(!text(if raw == "mcp__" { "mcp__s__t" } else { raw }).contains(raw), "{raw}");
        }
    }

    #[test]
    fn acked_notices_stay_recent() {
        let q = Notices::default();
        assert!(q.push(notice("a", "wake-limit")));
        assert!(q.push(notice("b", "worker-blocked")));
        assert!(q.recent().is_empty(), "확인 전에는 최근 목록에 없다");
        assert_eq!(q.ack(&["a".into(), "zz".into()]), 1);
        assert_eq!(q.list().iter().map(|n| n.id.as_str()).collect::<Vec<_>>(), ["b"]);
        assert_eq!(q.recent().iter().map(|n| n.kind).collect::<Vec<_>>(), ["wake-limit"]);
        for i in 0..RECENT_MAX + 5 {
            let id = format!("n{i}");
            q.push(notice(&id, "run-ended"));
            q.ack(&[id]);
        }
        let r = q.recent();
        assert_eq!(r.len(), RECENT_MAX);
        assert_eq!(r.last().unwrap().id, format!("n{}", RECENT_MAX + 4), "새것이 뒤 · 오래된 것부터 버린다");
    }
}
