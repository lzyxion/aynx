//! 로컬 타일의 브라우저 도구. GUI 는 각 동작 전에 같은 표로 호출자와 주소 권한을 다시 묻는다.
//! 사건과 답은 GUI Rust 와 세션 서버 사이에서만 오간다.

pub(crate) mod actions;
mod policy;
pub(crate) const NAMES: [&str; 5] = ["list_browser_pages","read_browser_page","act_browser_page","navigate_browser_page","open_browser_page"];
pub(crate) use policy::{check, listen, public_url, server_started, ListenerPeriod, REFRESH};

use std::collections::{HashMap, HashSet};
use std::sync::{mpsc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use crate::orchestration::Caller;
use crate::server::hub;

pub(crate) const EVENT: &str = "browser-page";
const GONE: &str = "Page unavailable.";
const OFFLINE: &str = "Aynx GUI unavailable or outdated. Open the latest desktop app.";
const BUSY: &str = "Browser busy. Try again shortly.";

pub(super) fn local(caller: &Caller) -> bool {
    match caller {
        Caller::Tile { stream } => crate::session_core::core().live_epoch(stream).is_some(),
        Caller::ChatTile { chat, proc } => crate::chat_token::local_tile(chat, *proc),
        _ => false,
    }
}

#[derive(Deserialize, Serialize, Clone)]
pub(crate) struct Page {
    pub page: String,
    pub url: String,
    pub title: String,
    pub visible: bool,
    pub nav: u64,
    pub document: u64,
    pub revision: u64,
}

impl Page {
    pub(crate) fn same(&self, other: &Self) -> bool {
        self.page == other.page && self.document == other.document && self.nav == other.nav && self.revision == other.revision && self.url == other.url
    }

    fn public(&self, write: bool) -> Result<Value, &'static str> {
        authorize(&self.url, self.nav, write)?;
        let url = public_url(&self.url).ok_or(GONE)?;
        Ok(json!({"page":self.page, "url":url, "title":self.title, "visible":self.visible}))
    }
}

fn authorize(url: &str, nav: u64, write: bool) -> Result<(), &'static str> {
    let d = crate::delegation::Delegation::load_default();
    check(url, nav, |alias| if write { d.propose_granted(alias) } else { d.read_granted(alias) })
}

#[derive(Clone)]
struct Ticket {
    payload: Option<Value>,
    caller: Caller,
    epoch: Option<u64>,
    request: Value,
    write: bool,
    deadline: Instant,
    tx: mpsc::Sender<Value>,
}

static WAITING: LazyLock<Mutex<HashMap<String, Ticket>>> = LazyLock::new(Default::default);
static ACTIVE: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);

struct Slot(String);

impl Slot {
    fn take(id: &str) -> Result<Self, &'static str> {
        let mut active = ACTIVE.lock().map_err(|_| BUSY)?;
        if active.len() >= 3 || !active.insert(id.to_owned()) {
            return Err(BUSY);
        }
        Ok(Self(id.to_owned()))
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        ACTIVE.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.0);
    }
}

fn epoch(caller: &Caller) -> Option<u64> {
    if let Caller::Tile { stream } = caller { crate::session_core::core().live_epoch(stream) } else { None }
}

pub(super) fn cancel(caller: &Caller, request: &Value) {
    if let Ok(mut waiting) = WAITING.lock() {
        waiting.retain(|_, t| &t.caller != caller || &t.request != request);
    }
}

pub(crate) fn answer_op(mut body: Value) -> Value {
    // 원격 사람의 화면 공유도 서버가 열었던 포트와 포워드를 제외한다. MCP 요청 표와는 독립이다.
    if let Some(urls) = body["remoteFrames"].as_array() {
        let nav = body["nav"].as_u64().unwrap_or_default();
        return json!(!urls.is_empty() && urls.iter().all(|v| check(v.as_str().unwrap_or_default(), nav, |_| false).is_ok()));
    }
    let Some(id) = body["ticket"].as_str() else { return json!(false) };
    if body["take"] == true {
        return WAITING.lock().ok().and_then(|mut w| {
            let t = w.get_mut(id)?;
            if Instant::now() >= t.deadline { return None; }
            t.payload.take()
        }).unwrap_or_default();
    }
    if let Some(urls) = body["check"].as_array() {
        let Some(t) = WAITING.lock().ok().and_then(|w| w.get(id).cloned()) else { return json!(false) };
        if Instant::now() >= t.deadline { return json!(false); }
        let nav = body["nav"].as_u64().unwrap_or_default();
        for url in urls {
            if let Err(e) = authorize(url.as_str().unwrap_or_default(), nav, t.write) { return json!(e); }
        }
        return json!(local(&t.caller) && epoch(&t.caller) == t.epoch && Instant::now() < t.deadline
            && WAITING.lock().is_ok_and(|w| w.contains_key(id)));
    }
    let ticket = WAITING.lock().ok().and_then(|mut w| w.remove(id));
    json!(ticket.is_some_and(|t| Instant::now() < t.deadline && t.tx.send(body["reply"].take()).is_ok()))
}

fn timeout(body: &Value, write: bool) -> Duration {
    // 장시간 대기는 읽기 전용이다. 시한이 짧은 기존 클라이언트에는 짧은 대기를 유지한다.
    Duration::from_secs(if write { 45 } else if body["waitForControl"] == true {
        if matches!(body["who"].as_str(), Some("codex" | "claude")) { 305 } else { 50 }
    } else { 20 })
}

fn ask(mut body: Value, caller: &Caller, request: &Value, write: bool, epoch: Option<u64>) -> Result<Value, &'static str> {
    let id = crate::token::generate_token().ok_or(OFFLINE)?;
    let (tx, rx) = mpsc::channel();
    let timeout = timeout(&body, write);
    let expires = crate::server::serve::now_ms() + timeout.as_millis() as u64;
    let deadline = Instant::now() + timeout;
    body["ticket"] = json!(id);
    body["expires"] = json!(expires);
    let ticket = Ticket { payload:Some(body), caller:caller.clone(), epoch, request:request.clone(), write, deadline, tx };
    WAITING.lock().map_err(|_| OFFLINE)?.insert(id.clone(), ticket);
    // 모든 GUI 연결이 받는 방송에는 입력문과 주소를 싣지 않는다. 요청은 한 번만 가져간다.
    hub::emit(EVENT, json!({"ticket":id}));
    let result = rx.recv_timeout(deadline.saturating_duration_since(Instant::now()));
    WAITING.lock().map_err(|_| OFFLINE)?.remove(&id);
    result.map_err(|_| "Browser request cancelled or timed out.")
}

fn origin(caller: &Caller) -> Option<Value> {
    let (window, tile) = match caller {
        Caller::Tile { stream } => {
            let core = crate::session_core::core();
            let (kind, id, _) = core.live_resource(stream)?;
            (core.homes(kind).into_iter().find(|(i,_)| *i == id)?.1, stream)
        }
        Caller::ChatTile { chat, .. } => (crate::server::hub::chat_window(chat)?, chat),
        _ => return None,
    };
    (!crate::remote::is_remote_label(&window)).then(|| json!({"window":window,"tile":tile}))
}

fn cli(caller: &Caller) -> Option<&'static str> {
    match caller {
        Caller::Tile { stream } => crate::agent_state::get(stream)?.cli,
        Caller::ChatTile { chat, .. } => hub::chat_cli(chat),
        _ => None,
    }
}

fn destination(args: &Value, open: bool) -> Result<Value, &'static str> {
    let choices = ["url","back","forward","reload"];
    let mut set = choices.iter().filter(|k| args.get(**k).is_some());
    let err = "Choose exactly one of url, back:true, forward:true or reload:true.";
    let key = *set.next().ok_or(err)?;
    if set.next().is_some() { return Err(err); }
    if key == "url" {
        let url = args[key].as_str().and_then(crate::web_tile::browser_url).ok_or("Use an HTTP or HTTPS URL.")?;
        return Ok(json!({"url":url}));
    }
    if open || args[key] != true { return Err(err); }
    Ok(json!({"history":key}))
}

fn parts(name: &str, args: &Value) -> Result<Value, &'static str> {
    let act = name == "act_browser_page";
    match args.get("include") {
        None if act => Ok(json!(["changes"])),
        None if name == "read_browser_page" && args.get("find").is_none() =>
            Ok(json!(["structure","errors","screenshot"])),
        None => Ok(json!(["structure"])),
        Some(Value::Array(v)) if v.len() <= 3 + usize::from(act) && v.iter().all(|k|
            matches!(k.as_str(), Some("screenshot" | "structure" | "errors")) || act && k == "changes"
        ) => Ok(json!(v)),
        _ => Err("Use an array of structure, screenshot, errors or (for act only) changes."),
    }
}

pub(super) fn call(caller: &Caller, request: &Value, name: &str, args: Option<&Value>) -> Result<(Value, Option<String>), &'static str> {
    let session = epoch(caller);
    if !local(caller) { return Err("Only local AI tiles can use browser pages."); }
    let args = args.unwrap_or(&Value::Null);
    let list = name == "list_browser_pages";
    let open = name == "open_browser_page";
    let write = !list && name != "read_browser_page";
    let id = if list || open { "" } else {
        args["page"].as_str().filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            .ok_or("Use a page ID from list_browser_pages.")?
    };
    let mut body = json!({"page":id,"include":parts(name,args)?,"list":list});
    if let Some(wait) = args.get("waitForControl") {
        if name != "read_browser_page" || !wait.is_boolean() {
            return Err("Only read_browser_page accepts waitForControl (boolean).");
        }
        body["waitForControl"] = wait.clone();
    }
    if let Some(find) = args.get("find") {
        if name != "read_browser_page" || !find.as_str().is_some_and(|s| !s.trim().is_empty()) {
            return Err("Use nonempty find text with read_browser_page.");
        }
        body["find"] = find.clone();
    }
    match name {
        "act_browser_page" => {
            actions::parse(args)?;
            body["actions"] = args["actions"].clone();
            body["dialogs"] = json!(args["dialogs"] == "accept");
        }
        "navigate_browser_page" | "open_browser_page" => {
            body["navigate"] = destination(args, open)?;
            if open { body["origin"] = origin(caller).ok_or(GONE)?; }
        }
        "read_browser_page" if args.get("ref").is_some() => {
            body["ref"] = json!(args["ref"].as_str().and_then(actions::node).ok_or("Use e<number>.")?);
        }
        _ => {}
    }
    if !list {
        body["who"] = json!(cli(caller));
        // 인계 뒤의 새 읽기도 같은 타일의 같은 실행 회차여야 한다. GUI Rust에만 전달한다.
        body["driver"] = json!(match caller {
            Caller::Tile { stream } => format!("terminal:{stream}/{}",session.ok_or(GONE)?),
            Caller::ChatTile { chat, proc } => format!("chat:{chat}/{proc}"),
            _ => return Err(GONE),
        });
    }
    let _slot = Slot::take(if open { "open" } else { id })?;
    let mut reply = ask(body, caller, request, write, session)?;
    if !local(caller) || epoch(caller) != session { return Err(GONE); }
    if list {
        let pages: Vec<Page> = serde_json::from_value(reply).map_err(|_| GONE)?;
        let visible: Vec<_> = pages.iter().filter_map(|p| p.public(false).ok()).collect();
        return Ok((json!({"pages":visible}), None));
    }
    if reply["denied"] == REFRESH { return Err(REFRESH); }
    if reply["denied"] == "paused" {
        return Ok((json!({
            "page":id, "paused":true, "executed":false,
            "notice":"The user temporarily took control. Nothing ran. Keep this task active by calling read_browser_page now with this page, waitForControl:true and include:[\"structure\"]. Repeat only while paused. Use the returned page ID after handback and skip completed steps."
        }), None));
    }
    if reply["denied"] == "interrupted" {
        return Err("Browser handback ended or the tab closed. Nothing ran. Do not retry the pending action. Check list_browser_pages and ask the user if the intended page is unclear.");
    }
    if reply["denied"] == "busy" { return Err("This browser tile is being controlled. Try again after it is released."); }
    if reply["denied"] == "navigation" { return Err("Navigation failed."); }
    if reply["denied"] == "history" { return Err("No matching HTTP or HTTPS history entry."); }
    let after: Page = serde_json::from_value(reply["page"].take()).map_err(|_| GONE)?;
    if !open && after.page != id && (reply["resumed"] != true || reply["actions"].is_array()) { return Err(GONE); }
    let mut text = after.public(write)?;
    if reply["resumed"] == true {
        text["resumed"] = json!(true);
        text["executed"] = json!(false);
        text["pageChanged"] = json!(after.page != id);
        text["notice"] = json!("The user handed control back. No action ran. Continue this task on the returned page ID using fresh references. Skip steps the user completed. If the page is unrelated, ask before acting.");
    }
    for name in ["actions","dialogs","fileChooser","blockedWindow","documentChanged","structure","changes","scroll","errors","failures","imageScale"] {
        if !reply[name].is_null() { text[name] = reply[name].take(); }
    }
    Ok((text, reply["screenshot"].as_str().map(str::to_owned)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_explicit_handoff_reads_get_long_waits() {
        let wait = json!({"waitForControl":true,"who":"codex"});
        assert_eq!(timeout(&wait, false).as_secs(), 305);
        assert_eq!(timeout(&json!({"waitForControl":true,"who":"claude"}), false).as_secs(), 305);
        assert_eq!(timeout(&json!({"waitForControl":true}), false).as_secs(), 50);
        assert_eq!(timeout(&wait, true).as_secs(), 45);
        assert_eq!(timeout(&json!({"who":"codex"}), false).as_secs(), 20);
    }

    #[test]
    fn one_answer_before_deadline() {
        for (name, valid) in [("fresh", true), ("expired", false)] {
            let (tx, rx) = mpsc::channel();
            let deadline = Instant::now() + Duration::from_secs(if valid { 5 } else { 0 });
            WAITING.lock().unwrap().insert(name.into(), Ticket { payload:Some(json!("payload")), deadline, tx, caller:Caller::Global, epoch:None, request:json!(1), write:true });
            let take = json!({"ticket":name,"take":true});
            assert_eq!(answer_op(take.clone()).is_string(),valid);
            assert!(answer_op(take).is_null());
            let body = json!({"ticket":name,"reply":"ok"});
            assert_eq!(answer_op(body.clone()), valid);
            assert_eq!(answer_op(body), false);
            assert_eq!(rx.try_recv().is_ok(), valid);
        }
    }

    #[test]
    fn browser_parts() {
        assert_eq!(parts(NAMES[1], &json!({"find":"cart"})).unwrap(), json!(["structure"]));
        assert_eq!(parts(NAMES[2], &json!({})).unwrap(), json!(["changes"]));
        for name in &NAMES[3..] {
            assert_eq!(parts(name, &json!({})).unwrap(), json!(["structure"]));
        }
        for name in NAMES {
            assert_eq!(parts(name, &json!({"include":["changes"]})).is_ok(), name == NAMES[2]);
        }
    }

    #[test]
    fn navigation_arguments() {
        for bad in [json!({}), json!({"url":"file:///C:/a.htm"}),json!({"back":false}),
            json!({"reload":true,"forward":true}),json!({"url":"about:blank"})] {
            assert!(destination(&bad,false).is_err());
        }
        assert!(destination(&json!({"back":true}),true).is_err());
        assert!(destination(&json!({"back":true}),false).is_ok());
        assert!(destination(&json!({"url":"https://example.org"}),true).is_ok());
    }

    #[test]
    fn probes_stop_after_cancel_and_expiry() {
        let tile = crate::tile_token::FakeTile::open("browser-cancel");
        let caller = tile.caller();
        for valid in [true, false] {
            let (tx, _rx) = mpsc::channel();
            let deadline = Instant::now() + Duration::from_secs(if valid { 5 } else { 0 });
            WAITING.lock().unwrap().insert("probe".into(), Ticket {
                payload:None,caller:caller.clone(),epoch:epoch(&caller),write:true,request:json!(42),deadline,tx
            });
            let probe = json!({"ticket":"probe","check":[]});
            assert_eq!(answer_op(probe.clone()), valid);
            cancel(&caller,&json!(42));
            assert_eq!(answer_op(probe), false);
        }
    }

    #[test]
    fn local_only() {
        use crate::server::chat_proc::ProcId;
        let proc = ProcId::next();
        let chat = "ct-browser-test";
        crate::chat_token::issue_tile(chat, proc).unwrap();
        let ct = Caller::ChatTile { chat:chat.into(), proc };
        let verify = |c: &Caller, allowed| {
            let list = crate::mcp::schema::tools_list_for(c, true, true);
            for n in NAMES {
                let tool = list["tools"].as_array().unwrap().iter().find(|t| t["name"] == n);
                assert_eq!(tool.is_some(), allowed);
                if let Some(t) = tool {
                    let read = NAMES[..2].contains(&n);
                    assert_eq!(t["inputSchema"]["properties"]["waitForControl"].is_object(), n == "read_browser_page");
                    assert_eq!(t["annotations"]["readOnlyHint"], read);
                    if !read {
                        assert_eq!(t["annotations"]["openWorldHint"], true);
                        assert_eq!(t["annotations"]["destructiveHint"], n == "act_browser_page");
                    }
                } else {
                    assert!(crate::mcp::tests_chat::call(c, n, json!({})).0);
                }
            }
        };
        for c in [&Caller::Global, &ct, &Caller::Tile { stream:"missing".into() },
            &Caller::SideChat { chat:"sc-a".into() }, &Caller::Coordinator { run_id:"r".into(),gen:1 },
            &Caller::Producer { chat:"pc-a".into(),proc },
            &Caller::Reviewer { run_id:"r".into(),gen:1,attempt_id:"a".into() },
            &Caller::Worker { run_id:"r".into(),gen:1,attempt_id:"a".into() }] {
            verify(c, false);
        }
        crate::chat_token::mark_local_tile(chat, proc);
        verify(&ct, true);
        crate::chat_token::revoke(chat, proc);
        let tile = crate::tile_token::FakeTile::open("browser");
        verify(&tile.caller(), true);
        let stream = "browser-test-ssh";
        let id = 3_810_901_225;
        use crate::session_core::{core, Kind};
        core().commit(stream, Kind::Ssh, id, "browser-test", Instant::now());
        verify(&Caller::Tile { stream: stream.into() }, false);
        core().remove_id(Kind::Ssh, id);
    }

    #[test]
    fn read_slot_and_document_identity() {
        let slot = Slot::take("same-page").unwrap();
        assert!(Slot::take("same-page").is_err());
        drop(slot);
        assert!(Slot::take("same-page").is_ok());
        let p = Page {
            page:"p".into(), url:"http://localhost/a".into(), title:"".into(), visible:true, nav:10, revision:2, document:1,
        };
        assert!(!p.same(&Page { revision:3, ..p.clone() }));
        assert!(!p.same(&Page { url:"http://localhost/b".into(), ..p.clone() }));
        assert!(!p.same(&Page { nav:11, ..p.clone() }));
    }

    #[test]
    fn chat_hint_fits() {
        use crate::mcp::schema;
        let mut init = schema::initialize_result_for(schema::Instructions::ChatTileHint);
        schema::browser_hint(&mut init);
        assert!(init["instructions"].as_str().unwrap().chars().count() <= 4096);
    }
}
