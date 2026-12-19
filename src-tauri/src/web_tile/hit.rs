//! 부분 AX 응답에는 형제와 자식도 섞인다. 맞은 노드에서 parentId 만 따라간다.
use super::*;
use page_text::{backend, role};

pub(in crate::web_tile) fn points(data: &Value) -> Vec<(f64,f64)> {
    let mut points = Vec::new();
    for q in data["quads"].as_array().into_iter().flatten() {
        let Some(coords) = q.as_array().filter(|a| a.len()==8) else { continue };
        let Some(c) = coords.iter().map(Value::as_f64).collect::<Option<Vec<_>>>() else { continue };
        let area = (c[4]-c[0])*(c[7]-c[3]) - (c[5]-c[1])*(c[6]-c[2]);
        if area.abs() < f64::EPSILON { continue; }
        let center = ((c[0]+c[2]+c[4]+c[6])/4.0, (c[1]+c[3]+c[5]+c[7])/4.0);
        points.push(center);
        for [x,y] in c.as_chunks::<2>().0 {
            points.push(((center.0+x)/2.0,(center.1+y)/2.0));
        }
    }
    points
}

fn chain(tree: &Value, id: i32) -> Vec<&Value> {
    let mut chain = Vec::new();
    let Some(nodes) = tree["nodes"].as_array() else { return chain };
    let index: HashMap<_,_> = nodes.iter().filter_map(|n| Some((n["nodeId"].as_str()?,n))).collect();
    let mut next = nodes.iter().find(|n| backend(n) == Some(id));
    while let Some(n) = next {
        chain.push(n);
        if chain.len() >= nodes.len() { break; }
        next = n["parentId"].as_str().and_then(|key| index.get(key).copied());
    }
    chain
}

/// 글이 이미 든 입력 칸인가. 날짜의 한 부분(spinbutton)은 커서가 없다.
pub(super) fn filled(tree: &Value, id: i32) -> bool {
    chain(tree,id).first().is_some_and(|n| matches!(role(n),"textbox" | "searchbox" | "combobox")
        && n["value"]["value"].as_str().is_some_and(|s| !s.is_empty()))
}

fn blocker(id: i32, target: &Value, hit: i32, actual: &Value) -> Option<(i32,String)> {
    let goal = chain(target,id);
    let node = *goal.first()?;
    if goal.iter().any(|n| backend(n)==Some(hit)) { return None; }
    let labels: HashSet<_> = node["name"]["sources"].as_array().into_iter().flatten()
        .filter(|s| s["superseded"] != true)
        .flat_map(|s| s["nativeSourceValue"]["relatedNodes"].as_array().into_iter().flatten())
        .filter_map(backend).collect();
    let path = chain(actual,hit);
    if path.iter().filter_map(|n| backend(n)).any(|i| i == id || labels.contains(&i)) { return None; }
    let cover = path.iter().copied().find(|n| n["ignored"] != true && backend(n).is_some()
        && role(n) != "RootWebArea" && (matches!(role(n),"dialog" | "alertdialog")
            || n["name"]["value"].as_str().is_some_and(|s| !s.trim().is_empty())))
        .unwrap_or(*path.first()?);
    let key = backend(cover)?;
    let name = page_text::redact(cover["name"]["value"].as_str().unwrap_or(""))
        .chars().take(60).collect::<String>();
    Some((key,format!("Covered by [e{key}] {} \"{name}\". Nothing was clicked.",role(cover))))
}

impl Reader<'_> {
    async fn partial(&self, id: i32) -> Option<Value> {
        self.cdp("Accessibility.getPartialAXTree",json!({"backendNodeId":id,"fetchRelatives":true})).await
    }

    pub(super) async fn target(&self, reference: &str, typing: bool) -> Result<(i32,Value),String> {
        let id = self.reference(reference).await?;
        let tree = self.partial(id).await.unwrap_or_default();
        if let Some(n) = chain(&tree,id).first() {
            if n["properties"].as_array().into_iter().flatten().any(|p| p["name"]=="disabled" && p["value"]["value"]==true) {
                return Err("Target is disabled.".into());
            }
            if typing && matches!(role(n),"Date" | "DateTime" | "InputTime" | "Time" | "Month" | "Week") {
                return Err("Type each part by its own spinbutton ref.".into());
            }
        }
        Ok((id,tree))
    }

    async fn covered(&self, id: i32, target: &Value, x: f64, y: f64) -> Option<(i32,String)> {
        // 이 메서드만 화면이 아니라 문서 좌표를 받는다. 스크롤을 더하지 않으면 스크롤한 페이지에서 엉뚱한 곳을 본다.
        let view = self.cdp("Page.getLayoutMetrics",json!({})).await?;
        let page = |axis: &str| view["cssVisualViewport"][axis].as_f64();
        let (x,y) = (x+page("pageX")?,y+page("pageY")?);
        let location = self.cdp("DOM.getNodeForLocation",json!({"x":x.round() as i32,"y":y.round() as i32,
            "includeUserAgentShadowDOM":false,"ignorePointerEventsNone":false})).await?;
        let hit = i32::try_from(location["backendNodeId"].as_i64()?).ok()?;
        if hit == id { return None; }
        blocker(id,target,hit,&self.partial(hit).await?)
    }

    pub(super) async fn visible_quads(&self, id: i32) -> Result<Vec<(f64,f64)>,String> {
        let quads = self.cdp("DOM.getContentQuads",json!({"backendNodeId":id})).await.unwrap_or_default();
        let candidates = points(&quads);
        if candidates.is_empty() { return Err("Target is not visible.".into()); }
        Ok(candidates)
    }

    pub(super) async fn point(&self, target: Option<String>, x: Option<f64>, y: Option<f64>, check: bool)
        -> Result<(f64,f64),String> {
        let Some(target) = target else {
            let scale = self.with(|t| Some(t.doc.image_scale.get())).await.ok_or(GONE)?;
            return Ok((x.ok_or(FAILED)?*scale.0,y.ok_or(FAILED)?*scale.1));
        };
        let (id,tree) = self.target(&target,false).await?;
        let param = json!({"backendNodeId":id});
        let _ = self.cdp("DOM.scrollIntoViewIfNeeded",param).await;
        let mut blocked = None;
        for (x,y) in self.visible_quads(id).await? {
            if !check { return Ok((x,y)); }
            let (x,y) = (x.round(),y.round());
            let Some(cover) = self.covered(id,&tree,x,y).await else { return Ok((x,y)); };
            blocked.get_or_insert(cover);
        }
        let (key,error) = blocked.ok_or("Target is not visible.")?;
        self.with(move |t| { t.doc.refs.borrow_mut().insert(key); Some(()) }).await.ok_or(GONE)?;
        Err(error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn child_parent_label_and_dialog() {
        let goal = json!({"nodes":[
            {"nodeId":"1","backendDOMNodeId":1,"role":{"value":"checkbox"},"parentId":"2",
                "name":{"sources":[{"nativeSourceValue":{"relatedNodes":[{"backendDOMNodeId":27}]}}]}},
            {"nodeId":"2","backendDOMNodeId":2}
        ]});
        let hit = |parent| json!({"nodes":[
            {"nodeId":"child","backendDOMNodeId":10,"ignored":true,"parentId":"parent"},
            {"nodeId":"other","backendDOMNodeId":1},
            {"nodeId":"parent","backendDOMNodeId":parent,"role":{"value":"dialog"},"name":{"value":"Cookie consent"}}
        ]});
        assert!(blocker(1,&goal,10,&hit(1)).is_none());
        assert!(blocker(1,&goal,2,&goal).is_none());
        assert!(blocker(1,&goal,10,&hit(27)).is_none());
        assert!(blocker(1,&goal,10,&Value::Null).is_none());
        assert_eq!(blocker(1,&goal,10,&hit(11)),Some((11,
            "Covered by [e11] dialog \"Cookie consent\". Nothing was clicked.".into())));
    }

    #[test]
    fn center_then_interior_points() {
        let data = json!({"quads":[[0,0,0,0,0,0,0,0],[0,0,80,0,80,40,0,40]]});
        assert_eq!(points(&data),vec![(40.,20.),(20.,10.),(60.,10.),(60.,30.),(20.,30.)]);
    }
}
