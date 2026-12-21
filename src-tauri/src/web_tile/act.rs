//! 조작하는 동안만 대화 상자와 파일 선택을 가로챈다. CDP 메서드와 함수 본문은 앱이 정한다.
use super::*;
#[path = "hit.rs"]
mod hit;
pub(super) use hit::points;
use unicode_segmentation::UnicodeSegmentation;
use browser::actions::{Action, key_parts, node};
use tauri::Emitter;
use tokio::time::sleep;

const GONE: &str = "Page unavailable.";
const FAILED: &str = "Browser action failed or timed out.";
const STALE: &str = "Unknown or stale ref. Read the page again.";

pub(super) async fn permit(ticket: &Value, urls: Vec<String>, nav: u64) -> Result<(), &'static str> {
    let request = client::request_now(Grade::Write, "browser_answer", json!({"ticket":ticket,"check":urls,"nav":nav}));

    let local = tauri::async_runtime::spawn_blocking(move || {
        for url in urls { browser::check(&url, nav, |_| false)?; }
        Ok::<_, &'static str>(())
    });
    let (gui, server) = tokio::join!(local, request);
    gui.map_err(|_| GONE)??;
    match server.map_err(|_| GONE)? {
        Value::Bool(true) => Ok(()),
        Value::String(e) if e == browser::REFRESH => Err(browser::REFRESH),
        _ => Err(GONE),
    }
}

// 프런트는 지정한 id 로 빈 웹뷰만 만든다. URL 은 같은 표가 살아 있을 때 아래 navigate 에서 연다.
pub(super) async fn open(app: &AppHandle, body: &Value, expires: u64) -> Option<String> {
    let origin = &body["origin"];
    let window = origin["window"].as_str()?.to_owned();
    if crate::remote::is_remote_label(&window) || now_ms() >= expires { return None; }
    let key = crate::token::generate_token()?;
    // 조작 중인 타일에 빈 탭부터 끼워 넣지 않는다. 실제 탐색 전에도 reply가 다시 판정한다.
    let owner = window.clone();
    let driver = body["driver"].as_str().unwrap_or("legacy").to_owned();
    let busy = on_ui(app, move || read(|table| {
        table.of_window(&owner).filter_map(|(_,p)| {
            let d = &p.document;
            let held = d.remote_driving() || d.local_pause.borrow().is_some()
                || d.ai.borrow().as_ref().is_some_and(|a| a.blocks(&driver, Instant::now()));
            if held { d.tile.borrow().clone() } else { None }
        }).collect::<HashSet<_>>()
    })).await.ok()?.ok()?;
    let payload = json!({"window":window,"tile":origin["tile"],"id":key,"expires":expires,"busy":busy});
    app.emit_to(tauri::EventTarget::webview_window(&window), "browser-open", payload).ok()?;
    let until = Instant::now() + Duration::from_secs(10);
    while now_ms() < expires && Instant::now() < until {
        let (id, owner) = (key.clone(),window.clone());
        if let Some(page) = on_ui(app, move || read(|t| {
            let d = &t.get(&id,&owner).ok()?.document;
            (d.pending.get().is_none() && d.nav.get() != 0).then(|| d.id.clone())
        }).ok().flatten()).await.ok()? { return Some(page); }
        sleep(Duration::from_millis(40)).await;
    }
    None
}

impl Target {
    pub(super) fn user_busy(&self) -> bool {
        let s = popup::sense(&self.seat);
        s.foreground && s.focused && s.idle_ms < 1500
    }

    fn intercept(&self, accept: bool) -> windows::core::Result<()> {
        // Network 사건에서 요청 자체는 역직렬화하지 않는다.
        #[derive(serde::Deserialize)]
        struct Request {
            #[serde(rename="requestId")]
            id: String,
            #[serde(rename="type")]
            kind: Option<String>,
        }
        for event in ["Network.requestWillBeSent","Network.loadingFinished","Network.loadingFailed"] {
            let doc = Rc::downgrade(&self.doc);
            let mut token = 0;
            unsafe {
                let receiver = self.core.GetDevToolsProtocolEventReceiver(&HSTRING::from(event))?;
                let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_,args| {
                    let (Some(doc),Some(args)) = (doc.upgrade(),args) else { return Ok(()) };
                    let mut p = PWSTR::null();
                    args.ParameterObjectAsJson(&mut p)?;
                    if let Ok(req) = serde_json::from_str::<Request>(&take_pwstr(p)) {
                        let mut pending = doc.requests.borrow_mut();
                        if event == "Network.requestWillBeSent" &&
                            !matches!(req.kind.as_deref(),Some("WebSocket" | "EventSource" | "Ping")) {
                            pending.insert(req.id,Instant::now());
                        } else { pending.remove(&req.id); }
                    }
                    Ok(())
                }));
                receiver.add_DevToolsProtocolEventReceived(&handler,&mut token)?;
                self.doc.listeners.borrow_mut().push((receiver,token));
            }
        }
        self.doc.events.replace(Some(json!({"dialogs":[]})));
        for event in ["Page.javascriptDialogOpening","Page.fileChooserOpened"] {
            let doc = Rc::downgrade(&self.doc);
            let mut token = 0;
            unsafe {
                let receiver = self.core.GetDevToolsProtocolEventReceiver(&HSTRING::from(event))?;
                let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |core,args| {
                    let Some(doc) = doc.upgrade() else { return Ok(()) };
                    if event == "Page.fileChooserOpened" {
                        if let Some(out) = doc.events.borrow_mut().as_mut() {
                            out["fileChooser"] = json!("A person must choose the file.");
                        }
                        return Ok(());
                    }
                    let mut p = PWSTR::null();
                    let data: Value = args.and_then(|a| {
                        a.ParameterObjectAsJson(&mut p).ok()?;
                        serde_json::from_str(&take_pwstr(p)).ok()
                    }).unwrap_or_default();
                    if let Some(out) = doc.events.borrow_mut().as_mut() {
                        if let Some(list) = out["dialogs"].as_array_mut() {
                            list.push(json!({"type":data["type"],"message":data["message"]}));
                        }
                    } else { return Ok(()); }
                    if let Some(core) = core {
                        let done = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_,_| Ok(())));
                        core.CallDevToolsProtocolMethod(&HSTRING::from("Page.handleJavaScriptDialog"),
                            &HSTRING::from(json!({"accept":accept}).to_string()), &done)?;
                    }
                    Ok(())
                }));
                receiver.add_DevToolsProtocolEventReceived(&handler, &mut token)?;
                self.doc.listeners.borrow_mut().push((receiver,token));
            }
        }
        Ok(())
    }
}

impl Reader<'_> {
    async fn send(&self, method: &'static str, params: Value) -> Result<Value,&'static str> {
        self.cdp(method,params).await.ok_or(FAILED)
    }

    pub(super) async fn guard(&self) -> Result<Vec<String>, &'static str> {
        let mut urls = HashSet::from([self.page.url.clone()]);
        let mut frames = Vec::new();
        let tree = self.send("Page.getFrameTree",json!({})).await?;
        let mut stack = vec![(tree.get("frameTree").ok_or(GONE)?,0)];

        while let Some((f,depth)) = stack.pop() {
            if (1..=4).contains(&depth) && frames.len() < 12 {
                if let Some(id) = f["frame"]["id"].as_str() { frames.push(id.to_owned()); }
            }
            let url = f["frame"]["url"].as_str().ok_or(GONE)?;

            if let Some(clean) = browser::public_url(url) {
                urls.insert(clean);
            } else if tauri::Url::parse(url).is_ok_and(|u| matches!(u.scheme(),"http"|"https")) {
                return Err(GONE);
            }
            stack.extend(f["childFrames"].as_array().into_iter().flatten().rev().map(|child| (child,depth+1)));
        }
        let urls = urls.into_iter().collect();
        if self.remote.is_some() {
            super::cast::permit(urls, self.page.nav).await.ok_or(GONE)?;
        } else {
            permit(self.ticket, urls, self.page.nav).await?;
        }
        Ok(frames)
    }

    async fn busy(&self) -> Result<bool, &'static str> {
        self.with(|t| Some(t.user_busy())).await.ok_or(GONE)
    }

    async fn settle(&mut self, cap_ms: u64) -> Result<bool, &'static str> {
        let start = Instant::now();
        let until = start + Duration::from_millis(cap_ms);
        let original = (self.page.document,self.page.revision);
        let mut since = start;
        let mut previous = None;
        loop {
            if now_ms() >= self.expires { return Err(GONE); }
            let id = self.page.page.clone();
            let late = Instant::now() >= until;
            let state = on_ui(self.app,move || {
                let target = targets(&id).pop()?;
                let after = target.snapshot_at(late)?;
                let mut pending = target.doc.requests.borrow_mut();
                pending.retain(|_,t| t.elapsed() < Duration::from_millis(1500));
                Some((after,pending.is_empty()))
            }).await.map_err(|_| GONE)?;
            if let Some((after,idle)) = state {
                self.page = after;
                let changed = self.page.document != original.0;
                if late { return Ok(changed); }
                let call = self.cdp("Performance.getMetrics",json!({}));
                let data = tokio::time::timeout(until.saturating_duration_since(Instant::now()),call)
                    .await.ok().flatten().unwrap_or_default();
                let metric = |name: &str| data["metrics"].as_array()?.iter()
                    .find(|m| m["name"] == name)?["value"].as_f64();
                let sample = (self.page.revision,metric("LayoutCount"),metric("Nodes"));
                if previous != Some(sample) || !idle {
                    previous = Some(sample);
                    since = Instant::now();
                }
                if idle && since.elapsed() >= Duration::from_millis(100)
                    && (cap_ms != 2500 || self.page.revision != original.1) {
                    return Ok(changed);
                }
            } else if late { return Err(GONE); }
            else { previous = None; }
            sleep(Duration::from_millis(40).min(until.saturating_duration_since(Instant::now()))).await;
        }
    }

    async fn navigate(&mut self, nav: &Value) -> Result<(), &'static str> {
        let mut method = "Page.navigate";
        let mut params = nav.clone();
        let mut dest = nav["url"].as_str().map(str::to_owned);
        if let Some(history) = nav["history"].as_str() {
            if history == "reload" {
                method = "Page.reload";
                params = json!({});
                dest = Some(self.page.url.clone());
            } else {
                let list = self.send("Page.getNavigationHistory",json!({})).await?;
                let at = list["currentIndex"].as_i64().ok_or("history")? + if history == "back" { -1 } else { 1 };
                let entry = &list["entries"][usize::try_from(at).map_err(|_| "history")?];
                dest = entry["url"].as_str().map(str::to_owned);
                method = "Page.navigateToHistoryEntry";
                params = json!({"entryId":entry["id"]});
            }
        }
        let url = dest.as_deref().and_then(crate::web_tile::browser_url).ok_or("history")?;
        permit(self.ticket,vec![url],now_ms()).await?;
        if self.busy().await? { return Err("busy"); }
        let response = self.send(method,params).await?;
        self.settle(2500).await?;
        if response.get("errorText").is_some() { return Err("navigation"); }
        Ok(())
    }

    async fn batch(&mut self, body: &Value, out: &mut Value, before: &mut Option<Vec<page_text::Line>>) -> Result<(), &'static str> {
        let accept = body["dialogs"] == true;
        self.with(move |t| t.intercept(accept).ok()).await.ok_or(GONE)?;
        self.send("Page.enable",json!({})).await?;
        self.send("Page.setInterceptFileChooserDialog",json!({"enabled":true})).await?;
        self.send("Performance.enable",json!({})).await?;
        self.send("Network.enable",json!({})).await?;
        if body["navigate"].is_object() {
            self.activity("navigate").await;
            return self.navigate(&body["navigate"]).await;
        }
        let actions: Vec<Action> = serde_json::from_value(body["actions"].clone()).map_err(|_| GONE)?;
        let mut results = Vec::new();
        let count = actions.len();
        for (i,action) in actions.into_iter().enumerate() {
            let frames = self.guard().await?;
            if i == 0 && body["include"].as_array().is_some_and(|v| v.iter().any(|part| part=="changes")) {
                *before = self.lines(frames,None,false).await;
                self.guard().await?;
            }
            let result = if self.busy().await? { Err("The user is interacting with this page.".into()) }
                else { self.perform(action).await };
            let mut row = json!({"action":body["actions"][i]["action"],"ok":result.is_ok()});
            if let Err(e) = &result { row["error"] = json!(page_text::redact(e).chars().take(600).collect::<String>()); }
            results.push(row);
            let last = result.is_err() || i+1 == count;
            if self.settle(if last { 1500 } else { 500 }).await? {
                out["documentChanged"] = json!(true);
                break;
            }
            if last { break; }
        }
        out["actions"] = json!(results);
        Ok(())
    }

    pub(super) async fn run(&mut self, body: &Value, out: &mut Value) -> Result<(), &'static str> {
        let mut frames = if body["origin"].is_null() {
            self.guard().await?
        } else if self.page.url != "about:blank" { return Err(GONE); } else { Vec::new() };
        let mut before = None;
        if body["actions"].is_array() || body["navigate"].is_object() {
            if self.busy().await? {
                if body["navigate"].is_object() { return Err("busy"); }
                out["actions"] = json!([{"action":body["actions"][0]["action"],"ok":false,
                    "error":"The user is interacting with this page."}]);
            } else {
                let result = self.batch(body,out,&mut before).await;
                let _ = self.cdp("Network.disable",json!({})).await;
                let _ = self.cdp("Performance.disable",json!({})).await;
                let _ = self.cdp("Page.setInterceptFileChooserDialog",json!({"enabled":false})).await;
                let _ = self.cdp("Page.disable",json!({})).await;
                let id = self.page.page.clone();
                let events = on_ui(self.app,move || {
                    let t = targets(&id).pop()?;
                    t.unlisten();
                    t.doc.events.take()
                }).await.map_err(|_| GONE)?;
                result?;
                if let Some(Value::Object(events)) = events {
                    for (key,value) in events { out[key] = value; }
                }
                frames = self.guard().await?;
            }
        }
        self.capture(body,frames,before.as_deref(),out).await;
        self.guard().await.map(|_| ())
    }

    async fn reference(&self, target: &str) -> Result<i32,&'static str> {
        let id = node(target).ok_or(STALE)?;
        self.with(move |t| t.doc.refs.borrow().contains(&id).then_some(id)).await.ok_or(STALE)
    }

    pub(super) async fn key(&self, input: &str, clear: bool) -> Result<(), &'static str> {
        let (mods,key) = key_parts(input).ok_or(FAILED)?;
        self.dispatch(key,mods,clear,false).await
    }

    async fn dispatch(&self, key: &str, mods: u8, clear: bool, literal: bool) -> Result<(), &'static str> {
        let (code,vk) = key_code(key);
        let text = if literal { key } else { match key {
            "Enter" => "\r", "Space" => " ", k if k.chars().count()==1 && mods & 7 == 0 => k, _ => "",
        }};
        for down in [true,false] {
            let mut data = json!({"type":if down {"keyDown"} else {"keyUp"},"key":if key=="Space" {" "} else {key},
                "code":code,"modifiers":mods,"windowsVirtualKeyCode":vk,"text":if down {text} else {""}});
            if down && (clear || (mods==2 && key.eq_ignore_ascii_case("a"))) { data["commands"] = json!(["SelectAll"]); }
            self.send("Input.dispatchKeyEvent", data).await?;
        }
        Ok(())
    }

    /// 커서를 페이지의 CSS 자리로 보낸다. 자리가 없으면 있던 곳에 머문다.
    async fn show(&self, at: Option<(f64,f64)>, hit: bool) {
        let who = self.who;
        let _ = self.with(move |t| {
            let popup::Seat::Page{host,..} = t.seat else { return None };
            let Some((x,y)) = at else { cursor::stay(host); return Some(()) };
            let (scale,zoom) = t.scales()?;
            if t.doc.shown.get() {
                t.mark_cursor(who,x,y,hit);
                let factor = scale * if t.doc.ai_view.get() { t.doc.display_scale() } else { zoom };
                cursor::go(host,who,scale,(x*factor,y*factor),hit);
                if hit {
                    if let Some(sink) = &t.doc.sink {
                        sink.send(crate::web_tile::What::AiHit);
                    }
                }
            }
            Some(())
        }).await;
    }

    async fn perform(&self, action: Action) -> Result<(),String> {
        self.activity(match &action {
            Action::Click{..}=>"click",Action::Hover{..}=>"hover",Action::Scroll{..}=>"scroll",
            Action::Type{..}=>"type",Action::Select{..}=>"select",Action::Key{..}=>"key",Action::Wait{..}=>"wait",
        }).await;
        if matches!(&action,Action::Key{..} | Action::Wait{..} | Action::Type{target:None,..}) {
            self.show(None,false).await;
        }
        match action {
            Action::Click{target,x,y,button,count} => {
                let (x,y) = self.point(target,x,y,true).await?;
                self.show(Some((x,y)),true).await;
                let button = button.as_deref().unwrap_or("left");
                self.send("Input.dispatchMouseEvent", json!({"type":"mouseMoved","x":x,"y":y})).await?;
                for n in 1..=count.unwrap_or(1) {
                    if n > 1 {
                        self.guard().await?;
                        if self.busy().await? { return Err("The user is interacting with this page.".into()); }
                    }
                    for kind in ["mousePressed","mouseReleased"] {
                        self.send("Input.dispatchMouseEvent",json!({"type":kind,"x":x,"y":y,"button":button,"clickCount":n})).await?;
                    }
                }
            }
            Action::Hover{target,x,y} => {
                let (x,y) = self.point(target,x,y,true).await?;
                self.show(Some((x,y)),false).await;
                self.send("Input.dispatchMouseEvent",json!({"type":"mouseMoved","x":x,"y":y})).await?;
            }
            Action::Scroll{target,x,y,dx,dy} => {
                let (x,y) = self.point(target,x,y,false).await?;
                self.show(Some((x,y)),false).await;
                self.send("Input.dispatchMouseEvent",json!({"type":"mouseWheel","x":x,"y":y,
                    "deltaX":dx.unwrap_or_default(),"deltaY":dy.unwrap_or_default()})).await?;
            }
            Action::Type{target,text,clear,submit} => {
                if let Some(r) = target {
                    let (id,tree) = self.target(&r,true).await?;
                    let param = json!({"backendNodeId":id});
                    self.visible_quads(id).await?;
                    self.send("DOM.focus",param).await?;
                    // 포커스를 주면 화면 밖의 칸이 안으로 스크롤된다.
                    let points=self.visible_quads(id).await?;
                    self.highlight(&points).await;
                    self.show(points.first().copied(),true).await;
                    // DOM.focus 는 커서를 맨 앞에 둔다. 이어 쓸 글은 끝에 붙어야 한다.
                    if !clear && hit::filled(&tree,id) { self.key("Ctrl+End",false).await?; }
                }
                if clear { self.key("Ctrl+A",true).await?; }
                if text.is_empty() && clear { self.key("Backspace",false).await?; }
                for (key,part) in typing(&text) {
                    if key { self.dispatch(part,0,false,true).await?; }
                    else { self.send("Input.insertText",json!({"text":part})).await?; }
                }
                if submit { self.key("Enter",false).await?; }
            }
            Action::Key{key} => self.key(&key,false).await?,
            Action::Select{target,value} => {
                let (id,_) = self.target(&target,false).await?;
                let points=self.visible_quads(id).await?;
                self.highlight(&points).await;
                self.show(points.first().copied(),true).await;
                let object = self.send("DOM.resolveNode",json!({"backendNodeId":id})).await?;
                let handle = object["object"]["objectId"].as_str().ok_or(STALE)?;
                let reply = self.send("Runtime.callFunctionOn",json!({"objectId":handle,"functionDeclaration":SELECT,
                    "arguments":[{"value":value}],"returnByValue":true})).await;
                let _ = self.cdp("Runtime.releaseObject",json!({"objectId":handle})).await;
                let reply = reply?;
                let result = &reply["result"]["value"];
                if result != true { return Err(result.as_str().unwrap_or("Cannot select this target.").to_owned()); }
            }
            Action::Wait{ms:Some(ms),..} => sleep(Duration::from_millis(ms)).await,
            Action::Wait{text:Some(text),..} => {
                let until = Instant::now()+Duration::from_secs(5);
                loop {
                    let tree = self.send("Accessibility.getFullAXTree",json!({})).await?;
                    if tree["nodes"].as_array().ok_or(FAILED)?.iter().any(|n| n["ignored"] != true
                        && n["name"]["value"].as_str().is_some_and(|s| s.contains(&text))) { break; }
                    if Instant::now() >= until { return Err("Text did not appear.".into()); }
                    sleep(Duration::from_millis(150)).await;
                }
            }
            _ => return Err(FAILED.into()),
        }
        Ok(())
    }
}

fn typing(text: &str) -> Vec<(bool,&str)> {
    // 여러 글자로 된 이모지는 키 하나로 받지 않는다.
    fn part(s: &str) -> (bool,&str) { (s.chars().count() == 1 && !s.chars().any(char::is_control),s) }
    if text.len() <= 64 && text.is_ascii() {
        return text.graphemes(true).map(part).collect();
    }
    let mut parts = Vec::new();
    if let Some((i,last)) = text.grapheme_indices(true).next_back() {
        if i > 0 { parts.push((false,&text[..i])); }
        parts.push(part(last));
    }
    parts
}

const SELECT: &str = r#"function(value) {
    if (!(this instanceof HTMLSelectElement)) return false;
    const options = Array.from(this.options);
    const norm = s => s.replace(/\s+/g,'').toLowerCase();
    const wanted = norm(value);
    const option = options.find(o => o.value === value) || options.find(o => o.label === value)
        || options.find(o => norm(o.value) === wanted) || options.find(o => norm(o.label) === wanted);
    if (!option) return 'No matching option. Options: ' + options.slice(0,20).map(o => o.label).join(' | ');
    this.selectedIndex = option.index;
    for (const type of ['input','change']) this.dispatchEvent(new Event(type, {bubbles:true}));
    return true;
}"#;

fn key_code(key: &str) -> (String,u32) {
    let vk = match key {
        "Backspace"=>8, "Tab"=>9, "Enter"=>13, "Escape"=>27, "Space"|" "=>32,
        "PageUp"=>33, "PageDown"=>34, "End"=>35, "Home"=>36, "ArrowLeft"=>37,
        "ArrowUp"=>38, "ArrowRight"=>39, "ArrowDown"=>40, "Insert"=>45, "Delete"=>46,
        s if s.len()==1 && s.as_bytes()[0].is_ascii_alphanumeric() => {
            let c = s.to_ascii_uppercase();
            let vk = c.as_bytes()[0];
            let prefix = if vk.is_ascii_digit() { "Digit" } else { "Key" };
            return (format!("{prefix}{c}"),vk.into());
        }
        _ => key.strip_prefix('F').and_then(|s| s.parse::<u32>().ok()).filter(|n| (1..=24).contains(n)).map_or(0,|n|111+n),
    };
    (key.to_owned(),vk)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn literal_keys_keep_clusters_and_do_not_submit() {
        assert_eq!(typing("123"),vec![(true,"1"),(true,"2"),(true,"3")]);
        assert_eq!(typing("한글"),vec![(false,"한"),(true,"글")]);
        assert_eq!(typing("a👨‍👧"),vec![(false,"a"),(false,"👨‍👧")]);
        assert_eq!(typing("ae\u{301}"),vec![(false,"a"),(false,"e\u{301}")]);
        assert_eq!(typing("a\nb"),vec![(true,"a"),(false,"\n"),(true,"b")]);
        assert_eq!(typing("한\r\n"),vec![(false,"한"),(false,"\r\n")]);
        assert_eq!(typing(&"x".repeat(65)).len(),2);
        assert_eq!(key_code("3"),("Digit3".into(),51));
    }
}
