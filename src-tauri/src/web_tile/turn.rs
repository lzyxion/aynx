//! 주 창의 공유 여부와 무관하게 같은 창 · 타일의 살아 있는 페이지들을 한 조작 대상으로 본다.
//! 판정과 선점은 UI 스레드에서 한 번에 한다. 읽기와 화면 구독은 조작권을 얻지 않는다.
use super::*;

const AI_IDLE: Duration = Duration::from_secs(30);
const HANDOFF: Duration = Duration::from_millis(600);

#[derive(Clone, Copy)]
pub(super) enum Step {
    Wait { revision: u64, paused: bool },
    Run,
    Refresh,
    Interrupted,
}

// 사람이 조작하는 동안 화면은 같은 문서 안에서도 달라진다. 인계 전의 동작을
// 실행하지 않으며, 주소가 바뀌었더라도 인계 뒤에는 새 화면 읽기만 허용한다.
pub(super) fn step(
    held: Option<(u64, bool)>, revision: u64, paused: bool, refresh: bool, ready: bool,
) -> Step {
    if paused {
        Step::Wait { revision, paused }
    } else if refresh {
        if ready { Step::Refresh } else { Step::Wait { revision, paused: true } }
    } else if held.is_some_and(|(old, interrupted)| interrupted || old != revision) {
        Step::Interrupted
    } else if ready {
        Step::Run
    } else {
        Step::Wait { revision, paused }
    }
}

pub(super) struct Ai {
    driver: String,
    // 사람이 다른 탭으로 옮기거나 원래 탭을 닫아도 기존 요청과 인계를 연결한다.
    source: String,
    who: &'static str,
    active: bool,
    ended: bool,
    refresh: bool,
    last: Instant,
}

impl Ai {
    fn matches_source(&self, driver: &str, page: &str) -> bool {
        self.driver == driver && self.source == page && !page.is_empty()
    }

    pub(super) fn blocks(&self, driver: &str, now: Instant) -> bool {
        self.live(now) && (self.active || self.driver != driver)
    }

    pub(super) fn live(&self, now: Instant) -> bool {
        self.active || (!self.ended && now.duration_since(self.last) < AI_IDLE)
    }
}

pub(super) struct Group(pub(super) Vec<Rc<Document>>);

impl Target {
    pub(super) fn group(&self) -> Option<Group> {
        let popup::Seat::Page { top, .. } = self.seat else {
            return None;
        };
        let tile = self.doc.tile.borrow();
        let docs = read(|table| {
            table
                .all()
                .filter(|(_, p)| {
                    p.top == top
                        && (Rc::ptr_eq(&p.document, &self.doc)
                            || (tile.is_some() && *p.document.tile.borrow() == *tile))
                })
                .map(|(_, p)| p.document.clone())
                .collect::<Vec<_>>()
        })
        .ok()?;
        docs.iter()
            .any(|d| Rc::ptr_eq(d, &self.doc))
            .then_some(Group(docs))
    }
}

impl Group {
    pub(super) fn name(&self) -> Option<&'static str> {
        self.0.iter().find_map(|d| {
            d.ai.borrow()
                .as_ref()
                .filter(|a| a.live(Instant::now()))
                .map(|a| a.who)
        })
    }

    pub(super) fn waiting(&self) -> bool {
        self.0.iter().any(|d| {
            d.remote_wait.get().is_some_and(|(revision, at)| {
                d.revision.get() == revision && at.elapsed() < Duration::from_millis(700)
            })
        })
    }

    fn handing_to(&self, now: Instant) -> Option<u64> {
        self.0.iter().find_map(|d| {
            d.handoff
                .get()
                .filter(|(_, at)| now.duration_since(*at) < HANDOFF)
                .map(|v| v.0)
        })
    }

    pub(super) fn ai_ready(&self, driver: &str, now: Instant) -> bool {
        self.handing_to(now).is_none()
            && self.0.iter().all(|d| {
                !d.remote_driving()
                    && !d.reading.get()
                    && d.ai
                        .borrow()
                        .as_ref()
                        .is_none_or(|a| !a.blocks(driver, now))
            })
    }

    pub(super) fn start(&self, doc: &Document, driver: String, who: &'static str) {
        for d in &self.0 {
            d.ai.take();
            d.paused_ai.take();
            // 오래된 구독이 다시 화면을 받아도 끝난 조작권이 살아나지 않게 한다.
            d.controller.set(None);
        }
        doc.remote_wait.set(None);
        doc.ai.replace(Some(Ai {
            driver,
            source: doc.id.clone(),
            who,
            active: true,
            ended: false,
            refresh: false,
            last: Instant::now(),
        }));
    }

    // 진행 중인 묶음은 선점하지 않는다. 명시적인 인계가 대기하면 다음 AI 쓰기부터 막는다.
    pub(super) fn acquire(
        &self,
        doc: &Document,
        connection: u64,
        takeover: bool,
        other: bool,
        now: Instant,
    ) -> Option<bool> {
        if self.handing_to(now).is_some_and(|id| id != connection) {
            return None;
        }
        let ai = self
            .0
            .iter()
            .any(|d| d.ai.borrow().as_ref().is_some_and(|a| a.live(now)));
        if !takeover && (ai || other) {
            return None;
        }
        if self
            .0
            .iter()
            .any(|d| d.reading.get() || d.ai.borrow().as_ref().is_some_and(|a| a.active))
        {
            if takeover {
                doc.handoff.set(Some((connection, now)));
            }
            return Some(false);
        }
        Some(true)
    }

    // 원격 연결이 유지되는 동안에만 원래 호출자를 기억한다. 탭 이동 시 한 곳으로 옮긴다.
    // 누구에게 돌려줄지는 원격 입력이나 표시 이름이 정하지 않는다.
    pub(super) fn pause(&self, doc: &Document, takeover: bool, carry: bool, now: Instant) {
        let mut paused = None;
        for d in &self.0 {
            let previous = d.paused_ai.take();
            let ai = d.ai.take();
            if carry && previous.is_some() {
                paused = previous;
            } else if takeover && ai.as_ref().is_some_and(|a| !a.active && a.live(now)) {
                paused = ai;
            }
            d.handoff.set(None);
        }
        doc.paused_ai.replace(paused);
    }

    pub(super) fn paused_for(&self, driver: &str) -> Option<bool> {
        self.0.iter().filter(|d| d.remote_driving()).find_map(|d| {
            d.paused_ai.borrow().as_ref().map(|a| a.driver == driver)
        })
    }

    pub(super) fn refresh_for(&self, driver: &str, now: Instant) -> Option<&Document> {
        self.0.iter().map(Rc::as_ref).find(|d| d.ai.borrow().as_ref()
            .is_some_and(|a| a.driver == driver && a.refresh && a.live(now)))
    }

    pub(super) fn resuming(&self) -> bool {
        self.0.iter().any(|d| d.ai.borrow().as_ref()
            .is_some_and(|a| a.refresh && a.live(Instant::now())))
    }

    pub(super) fn observed(&self, driver: &str, page: &str) {
        for d in &self.0 {
            if d.id != page { continue; }
            if let Some(a) = d.ai.borrow_mut().as_mut().filter(|a| a.driver == driver && a.refresh) {
                a.refresh = false;
                a.last = Instant::now();
            }
        }
    }
}

impl Document {
    // 현재 연결이 조작 중이거나 명시적으로 돌려준 직후에만 이전 페이지 ID를 받는다.
    pub(super) fn follows(&self, driver: &str, page: &str, now: Instant) -> bool {
        self.ai.borrow().as_ref().is_some_and(|a|
            a.refresh && a.live(now) && a.matches_source(driver, page))
            || (self.paused_ai.borrow().as_ref().is_some_and(|a| a.matches_source(driver, page))
                && self.remote_driving())
    }

    pub(super) fn paused_name(&self) -> Option<&'static str> {
        self.paused_ai.borrow().as_ref().map(|ai| ai.who)
    }

    // 조작권만 돌려준다. 대화 턴을 열거나 예전 입력을 재전송하지 않는다.
    pub(super) fn hand_back(&self, now: Instant) -> Option<&'static str> {
        let mut ai = self.paused_ai.take()?;
        let who = ai.who;
        ai.last = now;
        ai.refresh = true;
        self.controller.set(None);
        self.ai.replace(Some(ai));
        Some(who)
    }

    pub(super) fn finish_write(&self, keep: bool) {
        let mut state = self.ai.borrow_mut();
        if let Some(a) = state.as_mut() {
            a.active = false;
            a.last = Instant::now();
            if !keep || a.ended {
                *state = None;
            }
        }
    }

    fn completed(&self, driver: &str) {
        // 내부 호출자 키의 마지막 칸은 같은 타일을 다시 연 경우를 구분하는 실행 회차다.
        let matches = |a: &Ai| a.driver.rsplit_once('/').map_or(a.driver.as_str(), |(id, _)| id) == driver;
        if self.paused_ai.borrow().as_ref().is_some_and(matches) {
            self.paused_ai.take();
        }
        let mut state = self.ai.borrow_mut();
        if let Some(a) = state.as_mut().filter(|a| matches(a)) {
            if a.active {
                a.ended = true;
            } else {
                *state = None;
            }
        }
    }
}

// 종료 신호가 없거나 유실돼도 마지막 묶음 이후 AI_IDLE까지만 유지한다.
pub(crate) fn browser_finished(app: &AppHandle, kind: &str, id: &Value) {
    let Some(id) = id.as_str() else {
        return;
    };
    let driver = format!("{kind}:{id}");
    let _ = app.run_on_main_thread(move || {
        let _ = read(|table| {
            for (_, p) in table.all() {
                p.document.completed(&driver);
            }
        });
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_view_handback_only_to_original_process_after_tab_switch() {
        let a = Rc::new(Document::default());
        let b = Rc::new(Document::default());
        let tile = Group(vec![a.clone(), b.clone()]);
        let driver = "chat:one/24";
        tile.start(&a, driver.into(), "Codex");
        a.finish_write(true);
        let now = Instant::now();
        tile.pause(&a, true, false, now);
        assert_eq!(a.paused_name(), Some("Codex"));
        assert!(tile.name().is_none());
        let later = now + Duration::from_secs(90);
        tile.pause(&b, false, true, later);
        assert!(a.hand_back(later).is_none());
        b.start(100, false);
        b.commit(100);
        b.finish(100);
        assert_eq!(b.hand_back(later), Some("Codex"));
        assert!(b.hand_back(later).is_none());
        assert!(!tile.ai_ready("chat:one/25", later));
        assert!(tile.ai_ready(driver, later));
        assert!(b.follows(driver, &a.id, later));
        assert!(!b.follows("chat:one/25", &a.id, later));
        assert!(!b.follows(driver, &b.id, later));
        assert!(!b.follows(driver, &a.id, later + AI_IDLE));
        tile.observed("chat:one/25", &b.id);
        tile.observed(driver, &a.id);
        assert_eq!(tile.refresh_for(driver, later).unwrap().id, b.id);
        tile.observed(driver, &b.id);
        assert!(tile.refresh_for(driver, later).is_none());
        assert!(!b.follows(driver, &a.id, later));
        assert!(tile.ai_ready("chat:two/31", later + AI_IDLE));
    }

    #[test]
    fn browser_view_closed_source_follows_only_the_explicit_handback() {
        let source = Rc::new(Document::default());
        let current = Rc::new(Document::default());
        let old = source.id.clone();
        let now = Instant::now();
        let driver = "terminal:one/17";
        {
            let tile = Group(vec![source.clone(), current.clone()]);
            tile.start(&source, driver.into(), "Claude");
            source.finish_write(true);
            tile.pause(&current, true, false, Instant::now());
        }
        drop(source);
        let tile = Group(vec![current.clone()]);
        assert!(tile.refresh_for(driver, now).is_none());
        assert!(current.hand_back(now).is_some());
        assert!(current.follows(driver, &old, now));
        assert!(!current.follows(driver, "unrelated", now));
        current.invalidate();
        assert!(tile.refresh_for(driver, now).is_none());
        assert!(!current.follows(driver, &old, now));
    }

    #[test]
    fn browser_view_ended_or_abandoned_task_cannot_be_revived() {
        let d = Rc::new(Document::default());
        let tile = Group(vec![d.clone()]);
        for reason in ["completed", "new connection", "invalidate", "cast stopped"] {
            tile.start(&d, "terminal:one/9".into(), "Claude");
            d.finish_write(true);
            tile.pause(&d, true, false, Instant::now());
            d.completed("terminal:other");
            assert_eq!(d.paused_name(), Some("Claude"));
            match reason {
                "completed" => d.completed("terminal:one"),
                "new connection" => tile.pause(&d, true, false, Instant::now()),
                "invalidate" => d.invalidate(),
                _ => d.stop_cast(),
            }
            assert!(d.hand_back(Instant::now()).is_none());
        }
    }

    #[test]
    fn browser_view_paused_actions_never_replay_even_after_navigation() {
        let held = Some((8, true));
        for revision in [8, 9] {
            assert!(matches!(step(held, revision, true, false, false), Step::Wait {paused:true,..}));
            assert!(matches!(step(held, revision, false, true, true), Step::Refresh));
            assert!(matches!(step(held, revision, false, false, true), Step::Interrupted));
        }
        assert!(matches!(step(None, 9, false, true, true), Step::Refresh));
        assert!(matches!(step(None, 9, false, false, true), Step::Run));
    }

    #[test]
    fn browser_view_ai_owns_siblings_until_done_or_idle_but_not_other_tiles() {
        let a = Rc::new(Document::default());
        let b = Rc::new(Document::default());
        let tile = Group(vec![a.clone(), b.clone()]);
        let other = Group(vec![Rc::new(Document::default())]);
        tile.start(&a, "terminal:a".into(), "Codex");
        let now = Instant::now();
        assert!(other.ai_ready("chat:b", now));
        assert!(!tile.ai_ready("terminal:a", now));
        assert!(tile.acquire(&b, 1, false, false, now).is_none());
        assert_eq!(tile.acquire(&b, 1, true, false, now), Some(false));
        assert!(tile.acquire(&b, 2, true, false, now).is_none());
        a.finish_write(true);
        assert!(!tile.ai_ready("terminal:a", now));
        let next = Instant::now() + HANDOFF;
        assert!(tile.ai_ready("terminal:a", next));
        assert!(!tile.ai_ready("terminal:b", next));
        assert!(tile.acquire(&b, 2, false, false, next).is_none());
        assert_eq!(tile.acquire(&b, 2, true, false, next), Some(true));
        assert!(tile.ai_ready("chat:b", next + AI_IDLE));
        a.completed("terminal:b");
        assert_eq!(tile.name(), Some("Codex"));
        a.completed("terminal:a");
        assert_eq!(tile.name(), None);
        assert!(tile.acquire(&b, 2, false, true, next).is_none());
    }

    #[test]
    fn browser_view_completion_during_batch_does_not_release_early() {
        let a = Rc::new(Document::default());
        let tile = Group(vec![a.clone()]);
        tile.start(&a, "chat:a".into(), "Claude");
        a.completed("chat:a");
        assert!(!tile.ai_ready("chat:b", Instant::now() + AI_IDLE));
        a.finish_write(true);
        assert_eq!(tile.name(), None);
        tile.start(&a, "chat:a".into(), "Claude");
        a.finish_write(false);
        assert!(tile.ai_ready("chat:b", Instant::now()));
    }
}
