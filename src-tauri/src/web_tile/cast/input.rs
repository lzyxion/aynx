//! 원격 입력도 현재 페이지 및 하위 프레임을 검사한 뒤에만 이곳에 도달한다.
//! CDP의 메서드와 인자는 앱이 조립한다. 기록의 주소와 식별자는 WebView2에서 직접 읽는다.
use super::*;
use crate::remote::browser_view::destination;

impl Reader<'_> {
    // 대상은 권한과 문서를 확인한 WebView2의 식별자다. 클라이언트가 다른
    // 탭을 지목하거나 브라우저 타일 자체를 닫을 수 있는 명령은 제공하지 않는다.
    pub(super) async fn tab_action(&self, action: &'static str, raw: Option<String>) -> Option<()> {
        let url = if let Some(raw) = raw {
            let url = destination(&raw)?;
            permit(vec![url.clone()], now_ms()).await?;
            Some(url)
        } else {
            None
        };
        let app = self.app.clone();
        let access = self.remote?.clone();
        let expires = self.expires;
        self.with(move |t| {
            if now_ms() >= expires || !access.valid() || !t.doc.controlled_by(&access) {
                return None;
            }
            let popup::Seat::Page { id, .. } = t.seat else {
                return None;
            };
            app.emit_to(
                "main",
                "browser-tab-action",
                json!({"id":id,"action":action,"url":url,"expires":expires}),
            )
            .ok()
        })
        .await
    }
}

fn entry(history: &Value, step: i64) -> Option<(String, i64)> {
    let at = history["currentIndex"].as_i64()?.checked_add(step)?;
    let row = &history["entries"][usize::try_from(at).ok()?];
    Some((destination(row["url"].as_str()?)?, row["id"].as_i64()?))
}

impl Reader<'_> {
    pub(super) async fn history(&self, step: i64) -> Option<()> {
        let history = self.cdp("Page.getNavigationHistory", json!({})).await?;
        let (url, id) = entry(&history, step)?;
        permit(vec![url], now_ms()).await?;
        self.cdp("Page.navigateToHistoryEntry", json!({"entryId":id}))
            .await?;
        Some(())
    }

    pub(super) async fn visit(&self, raw: &str) -> Option<()> {
        let url = destination(raw)?;
        permit(vec![url.clone()], now_ms()).await?;
        let result = self.cdp("Page.navigate", json!({"url":url})).await?;
        result.get("errorText").is_none().then_some(())
    }

    async fn mouse(&self, kind: &str, x: f64, y: f64) -> Option<()> {
        let buttons = u8::from(kind != "mouseReleased");
        let count = u8::from(kind != "mouseMoved");
        self.cdp(
            "Input.dispatchMouseEvent",
            json!({
                "type":kind, "button":"left", "buttons":buttons, "clickCount":count, "x":x, "y":y
            }),
        )
        .await?;
        Some(())
    }

    pub(super) async fn click_link(
        &self,
        x: f64,
        y: f64,
        twice: bool,
        new_tab: bool,
    ) -> Option<()> {
        if new_tab {
            let href=self.fixed("function(x,y){return document.elementFromPoint(x,y)?.closest('a[href],area[href]')?.href}",json!([{"value":x},{"value":y}])).await?;
            let url = destination(href.as_str()?)?;
            permit(vec![url.clone()], now_ms()).await?;
            let app = self.app.clone();
            let a = self.remote?.clone();
            return self
                .with(move |t| {
                    if !a.valid() || !t.doc.controlled_by(&a) {
                        return None;
                    }
                    let popup::Seat::Page { id, .. } = t.seat else {
                        return None;
                    };
                    app.emit_to("main", "browser-open-link", json!({"id":id,"url":url}))
                        .ok()
                })
                .await;
        }
        if twice {
            for kind in ["mousePressed", "mouseReleased"] {
                self.cdp("Input.dispatchMouseEvent",json!({"type":kind,"x":x,"y":y,"button":"left","buttons":u8::from(kind=="mousePressed"),"clickCount":2})).await?;
            }
            return Some(());
        }
        let (tx, rx) = tokio::sync::oneshot::channel();
        self.with(move |t| {
            t.doc.remote_link.replace(Some(tx));
            Some(())
        })
        .await?;
        self.mouse("mousePressed", x, y).await?;
        self.mouse("mouseReleased", x, y).await?;
        // NewWindowRequested는 보통 mouseReleased 직전에 온다. 늦은 팝업은 가로채지 않는다.
        if let Ok(Ok(uri)) = tokio::time::timeout(Duration::from_millis(40), rx).await {
            self.visit(&uri).await?;
        }
        Some(())
    }

    // 페이지와 전역 객체를 공유하지 않는다. 함수 본문은 앱의 상수, 입력은 CDP 값 인자로만 넘긴다.
    async fn fixed(&self, function: &'static str, args: Value) -> Option<Value> {
        let tree = self.cdp("Page.getFrameTree", json!({})).await?;
        let frame = tree["frameTree"]["frame"]["id"].as_str()?;
        let ctx = self
            .cdp(
                "Page.createIsolatedWorld",
                json!({"frameId":frame,"worldName":"aynx-browser-selection"}),
            )
            .await?;
        let reply = self
            .cdp(
                "Runtime.callFunctionOn",
                json!({"executionContextId":ctx["executionContextId"].as_u64()?,
          "functionDeclaration":function,"arguments":args,"returnByValue":true}),
            )
            .await?;
        reply["result"].get("value").cloned()
    }

    pub(super) async fn edit_history(&self, redo: bool) -> Option<()> {
        let (key, code, vk, command) = if redo {
            ("y", "KeyY", 89, "Redo")
        } else {
            ("z", "KeyZ", 90, "Undo")
        };
        for down in [true, false] {
            let mut params = json!({
                "type": if down { "rawKeyDown" } else { "keyUp" },
                "key": key, "code":code, "windowsVirtualKeyCode":vk, "modifiers":2
            });
            if down {
                params["commands"] = json!([command]);
            }
            self.cdp("Input.dispatchKeyEvent", params).await?;
        }
        Some(())
    }

    pub(super) async fn selection(&self, cut: Option<String>) -> Option<Vec<u8>> {
        // 메인 PC 클립보드는 읽거나 쓰지 않는다. 원격 복사가 성공한 뒤 같은 선택만 지운다.
        const READ: &str = r#"function(expected){
          const el=document.activeElement;
          if(el?.matches("input[type=password],iframe,frame"))return null;
          const field=el?.matches("input,textarea") && el.selectionStart!=null;
          const s=field?el.value.slice(el.selectionStart,el.selectionEnd):String(document.getSelection());
          if(!s || s.length>16384)return null;
          if(expected===null)return s;
          if(s!==expected || !(field || el?.isContentEditable) || !document.execCommand('delete'))return null;
          return '';
        }"#;
        let result = self.fixed(READ, json!([{"value":cut}])).await?;
        Some(result.as_str()?.as_bytes().to_vec())
    }

    pub(super) async fn resize(&self, width: u32, height: u32) -> Option<()> {
        let a = self.remote?.clone();
        self.with(move |t| {
            if !background() || t.doc.shown.get() || !a.valid() || !t.doc.controlled_by(&a) {
                return None;
            }
            if width == 0 {
                t.doc.clear_remote_size(&t.core);
            } else {
                fire(
                    &t.core,
                    "Emulation.setDeviceMetricsOverride",
                    json!({"width":width,"height":height,"deviceScaleFactor":1,"mobile":false}),
                );
                t.doc.remote_size.set(Some((width, height)));
                t.doc.invalidate_frame();
            }
            Some(())
        })
        .await
    }

    pub(super) async fn pointer(&self, phase: Phase, x: f64, y: f64) -> Option<()> {
        let a = self.remote?.clone();
        let (x, y) = self
            .with(move |t| {
                if !a.valid() || !t.doc.controlled_by(&a) {
                    return None;
                }
                let (w, h) = page_size(&t)?;
                let (x, y) = (w * x, h * y);
                let held = t
                    .doc
                    .pressed
                    .get()
                    .is_some_and(|(c, s, _, _)| (c, s) == (a.connection, a.stream));
                match phase {
                    Phase::Down if !held => t.doc.pressed.set(Some((a.connection, a.stream, x, y))),
                    Phase::Move if held => t.doc.pressed.set(Some((a.connection, a.stream, x, y))),
                    Phase::Up | Phase::Cancel if held => (),
                    Phase::Hover | Phase::Right if !held => (),
                    _ => return None,
                }
                Some((x, y))
            })
            .await?;
        match phase {
            Phase::Hover => {
                self.cdp(
                    "Input.dispatchMouseEvent",
                    json!({"type":"mouseMoved","x":x,"y":y}),
                )
                .await?;
            }
            Phase::Down => self.mouse("mousePressed", x, y).await?,
            Phase::Move => self.mouse("mouseMoved", x, y).await?,
            Phase::Up | Phase::Cancel => {
                self.mouse("mouseReleased", x, y).await?;
                self.with(|t| {
                    t.doc.pressed.take();
                    Some(())
                })
                .await?;
            }
            Phase::Right => {
                for kind in ["mousePressed", "mouseReleased"] {
                    self.cdp("Input.dispatchMouseEvent",json!({"type":kind,"x":x,"y":y,"button":"right","buttons":if kind=="mousePressed"{2}else{0},"clickCount":1})).await?;
                }
            }
        }
        Some(())
    }

    pub(super) async fn drag(&self, from: (f64, f64), to: (f64, f64)) -> Option<()> {
        let (w, h) = self.with(|t| page_size(&t)).await?;
        let (x, y) = (from.0 * w, from.1 * h);
        let (dx, dy) = (to.0 * w - x, to.1 * h - y);
        self.cdp(
            "Input.dispatchMouseEvent",
            json!({"type":"mouseMoved","x":x,"y":y}),
        )
        .await?;
        self.mouse("mousePressed", x, y).await?;
        // 대역폭과 무관하게 WebView2 안에서 이동을 보간한다. 단계마다 문서와 제어권을 다시 확인한다.
        let steps = (dx.hypot(dy) / 12.).ceil().clamp(2., 24.) as usize;
        for i in 1..=steps {
            let t = i as f64 / steps as f64;
            if self
                .mouse("mouseMoved", x + dx * t, y + dy * t)
                .await
                .is_none()
            {
                let _ = self.mouse("mouseReleased", x + dx * t, y + dy * t).await;
                return None;
            }
        }
        self.mouse("mouseReleased", x + dx, y + dy).await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn browser_view_history_only_uses_an_existing_web_destination() {
        let mut history = json!({"currentIndex":1,"entries":[
            {"url":"https://example.org/a","id":2},{},{"url":"http://example.org/b","id":4}]});
        assert_eq!(
            entry(&history, -1),
            Some(("https://example.org/a".into(), 2))
        );
        assert_eq!(entry(&history, 1), Some(("http://example.org/b".into(), 4)));
        history["currentIndex"] = json!(0);
        assert_eq!(entry(&history, -1), None);
        history["entries"][1] = json!({"url":"file:///C:/local.html","id":1});
        assert_eq!(entry(&history, 1), None);
    }
}
