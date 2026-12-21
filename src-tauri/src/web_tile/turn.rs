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
    Busy,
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
    // 같은 타일의 다른 탭으로 AI가 옮겨 가면 이전 페이지의 고정 크기도 풀어 준다.
    pub(super) fn sync_controls(&self) {
        for d in &self.0 {
            if d.control.get() == "idle" && !d.ai_driving() { continue; }
            if let Some(t) = targets(&d.id).pop() {
                t.sync_control();
            }
        }
    }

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
                    && d.local_pause.borrow().is_none()
                    && !d.take_requested.get()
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
        if self.handing_to(now).is_some_and(|id| id != connection)
            || self.0.iter().any(|d| d.local_pause.borrow().is_some() || d.take_requested.get()) {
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
        self.0.iter().find_map(|d| {
            d.local_pause.borrow().as_ref().map(|a| a.driver == driver).or_else(||
                d.paused_ai.borrow().as_ref().filter(|_| d.remote_driving()).map(|a| a.driver == driver))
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
    pub(super) fn ai_driving(&self) -> bool {
        self.ai.borrow().as_ref().is_some_and(|a| a.live(Instant::now()))
    }

    // 한 묶음의 누름과 떼기 사이에는 제어권을 옮기지 않는다.
    fn control_state(&self) -> &'static str {
        if !self.reading.get() && self.take_requested.replace(false) && self.ai_driving() {
            self.local_pause.replace(self.ai.take());
        }
        if self.ai_driving() {
            if self.take_requested.get() { "pending" } else { "ai" }
        } else if self.local_pause.borrow().is_some() {
            "local"
        } else {
            "idle"
        }
    }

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
        let ai = self.paused_ai.take()?;
        Some(self.resume(ai, now))
    }

    fn resume(&self, mut ai: Ai, now: Instant) -> &'static str {
        let who = ai.who;
        ai.last = now;
        ai.refresh = true;
        self.controller.set(None);
        self.ai.replace(Some(ai));
        who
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
        if self.local_pause.borrow().as_ref().is_some_and(matches) {
            self.local_pause.take();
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

impl Target {
    pub(super) fn sync_control(&self) {
        let d = &self.doc;
        let state = d.control_state();
        if d.control.replace(state) == state { return; }
        let fixed = matches!(state, "ai" | "pending");
        if fixed { d.clear_remote_size(&self.core); }
        d.set_ai_view(&self.core, &self.ctl, fixed);
        if let popup::Seat::Page { host, .. } = self.seat {
            // 관찰 중 실제 마우스·키보드가 페이지에 들어가지 않게 한다. CDP 입력은 그대로다.
            unsafe {
                let _ = windows::Win32::UI::Input::KeyboardAndMouse::EnableWindow(
                    super::super::hwnd(host), !fixed);
            }
        }
        let Some(sink) = &d.sink else { return };
        sink.send(crate::web_tile::What::Control { state });
        if fixed && !d.watching.replace(true) {
            watch_idle(sink.app.clone(), d.id.clone());
        }
    }
}

// 완료 신호가 유실돼도 다음 도구 호출 없이 타일 크기로 돌아간다.
fn watch_idle(app: AppHandle, id: String) {
    tauri::async_runtime::spawn(async move {
        let mut delay = AI_IDLE;
        loop {
            tokio::time::sleep(delay).await;
            let key = id.clone();
            let Ok(Some(next)) = on_ui(&app, move || {
                let t = targets(&key).pop()?;
                if t.doc.reading.get() { return Some(Duration::from_secs(1)); }
                t.sync_control();
                if !t.doc.ai_driving() {
                    t.doc.watching.set(false);
                    return None;
                }
                let remaining = t.doc.ai.borrow().as_ref().map(|a| AI_IDLE.saturating_sub(a.last.elapsed()));
                remaining
            }).await else { break };
            delay = next;
        }
    });
}

pub(in crate::web_tile) fn local_control(owner: &str, id: &str, take: bool) -> Result<(), String> {
    let key = super::super::page(owner, id, |p| Ok(p.document.id.clone()))?;
    if let Some(t) = targets(&key).pop().filter(|t| t.doc.shown.get()) {
        let d = &t.doc;
        if take && d.ai_driving() {
            d.take_requested.set(true);
        } else if !take {
            if d.reading.get() || t.snapshot().is_none() { return Err(crate::web_tile::busy_message()); }
            if let Some(ai) = d.local_pause.take() {
                d.resume(ai, Instant::now());
            }
        }
        t.sync_control();
    }
    Ok(())
}

pub(crate) fn browser_finished(app: &AppHandle, kind: &str, id: &Value) {
    let Some(id) = id.as_str() else {
        return;
    };
    let driver = format!("{kind}:{id}");
    let _ = app.run_on_main_thread(move || {
        for t in targets("") {
            t.doc.completed(&driver);
            if !t.doc.reading.get() { t.sync_control(); }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_takeover_waits_for_batch_and_requires_fresh_observation() {
        let d = Rc::new(Document::default());
        let tile = Group(vec![d.clone()]);
        let driver = "chat:a/42";
        tile.start(&d, driver.into(), "Codex");
        d.reading.set(true);
        for shown in [true, false, true] {
            d.shown.set(shown);
            assert_eq!(d.control_state(), "ai");
        }
        d.take_requested.set(true);
        assert_eq!(d.control_state(), "pending");
        assert_eq!(tile.name(), Some("Codex"));
        d.finish_write(true);
        d.reading.set(false);
        assert_eq!(d.control_state(), "local");
        d.stop_cast();
        let now = Instant::now();
        assert_eq!(tile.paused_for(driver), Some(true));
        assert_eq!(tile.paused_for("chat:a/43"), Some(false));
        assert!(!tile.ai_ready(driver, now));
        assert!(tile.acquire(&d, 1, true, false, now).is_none());
        assert!(d.hand_back(now).is_none());
        d.resume(d.local_pause.take().unwrap(), now);
        assert_eq!(d.control_state(), "ai");
        assert!(tile.refresh_for(driver, now).is_some());
        tile.observed(driver, &d.id);
        assert!(tile.refresh_for(driver, now).is_none());
        d.completed("chat:a");
        assert_eq!(d.control_state(), "idle");
    }

    #[test]
    fn idle_or_completed_driver_does_not_keep_the_tile_locked() {
        let d = Rc::new(Document::default());
        let tile = Group(vec![d.clone()]);
        tile.start(&d, "terminal:a/1".into(), "Claude");
        d.finish_write(true);
        d.ai.borrow_mut().as_mut().unwrap().last -= AI_IDLE;
        assert_eq!(d.control_state(), "idle");
        tile.start(&d, "terminal:a/2".into(), "Claude");
        d.finish_write(true);
        d.take_requested.set(true);
        assert_eq!(d.control_state(), "local");
        d.completed("terminal:a");
        assert_eq!(d.control_state(), "idle");
        assert!(tile.ai_ready("chat:b", Instant::now()));
    }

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
