//! CDP 결과에서 모델에 보낼 구조와 오류만 남긴다.

use std::collections::{HashMap, HashSet};
use std::sync::LazyLock;
use serde_json::{json, Value};

pub(super) fn redact(text: &str) -> String {
    static USER: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"(?i)([a-z][a-z0-9+.-]*://)[^\s/?#]*@").unwrap()
    });
    USER.replace_all(text, "$1").into_owned()
}

fn scalar(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        Value::Bool(_) | Value::Number(_) => v.to_string(),
        _ => String::new(),
    }
}

pub(super) fn protected(node: &Value) -> bool {
    node["value"]["value"].as_str().is_some_and(|s| s.contains(['•', '●']))
        || node["properties"].as_array().into_iter().flatten().any(|p| {
        matches!(p["name"].as_str(), Some("password" | "protected")) && p["value"]["value"] == true
    })
}

pub(super) fn ordinary_input(node: &Value) -> bool {
    match node["nodeName"].as_str() {
        Some("INPUT") => node["attributes"].as_array().is_some_and(|attrs| {
            !attrs.as_chunks::<2>().0.iter().any(|attr| attr[0] == "type"
                && attr[1].as_str().is_some_and(|v| v.eq_ignore_ascii_case("password")))
        }),
        Some(_) => true,
        None => false,
    }
}

fn interactive(role: &str, n: &Value) -> bool {
    matches!(role, "button" | "link" | "textbox" | "searchbox" | "combobox" | "checkbox" | "radio" | "tab"
        | "menuitem" | "menuitemcheckbox" | "menuitemradio" | "option" | "switch" | "slider" | "spinbutton"
        | "togglebutton" | "treeitem" | "listbox" | "DisclosureTriangle" | "MenuListOption")
        || n["properties"].as_array().into_iter().flatten().any(|p|
            p["name"] == "focusable" && p["value"]["value"] != false)
}

/// 이름이 아래 글에서 만들어지는 역할. 같은 글을 두 번 싣지 않는다.
fn named_by_content(role: &str) -> bool {
    matches!(role, "button" | "link" | "heading" | "option" | "tab" | "menuitem" | "menuitemcheckbox" | "menuitemradio"
        | "treeitem" | "checkbox" | "radio" | "switch" | "cell" | "gridcell" | "columnheader" | "rowheader"
        | "textbox" | "searchbox" | "combobox")
}

fn states(n: &Value) -> String {
    n["properties"].as_array().into_iter().flatten().filter_map(|p| {
        let v = scalar(&p["value"]["value"]);
        Some(match (p["name"].as_str()?, v.as_str()) {
            ("focused", "true") if role(n) != "RootWebArea" => " [focused]",
            ("checked", "true") => " [checked]",
            ("checked" | "pressed", "mixed") => " [mixed]",
            ("pressed", "true") => " [pressed]",
            ("selected", "true") => " [selected]",
            ("disabled", "true") => " [disabled]",
            ("expanded", "true") => " [expanded]",
            ("expanded", "false") => " [collapsed]",
            _ => return None,
        })
    }).collect()
}

#[path = "page_output.rs"]
mod output;
pub(super) use output::{changes, find, layout, structure, too_long};

#[derive(Default)]
pub(super) struct Line {
    id: Option<i32>,
    reference: Option<i32>,
    text: String,
    path: String,
    searchable: Option<String>,
    parent: Option<usize>,
    depth: usize,
    heading: bool,
    y: f64,
}

impl Line {
    fn print(&self) -> String {
        format!("{}{}\n", " ".repeat(self.depth.min(8)), self.text)
    }
}

pub(super) fn backend(n: &Value) -> Option<i32> {
    i32::try_from(n["backendDOMNodeId"].as_i64()?).ok().filter(|id| *id > 0)
}

pub(super) fn role(n: &Value) -> &str {
    n["role"]["value"].as_str().unwrap_or("")
}

fn compact(s: &str) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn inline(r: &str) -> bool {
    matches!(r, "" | "generic" | "none" | "emphasis" | "strong" | "code" | "mark"
        | "superscript" | "subscript" | "insertion" | "deletion" | "LineBreak" | "InlineTextBox")
}

type Index<'a> = HashMap<&'a str, &'a Value>;

fn children<'a>(n: &'a Value, index: &'a Index<'a>) -> impl DoubleEndedIterator<Item=&'a Value> {
    n["childIds"].as_array().into_iter().flatten()
        .filter_map(|v| index.get(v.as_str()?).copied())
}

fn options(popup: &Value, index: &Index) -> String {
    let mut stack = vec![popup];
    let mut seen = HashSet::new();
    let mut names = Vec::new();
    while let Some(n) = stack.pop() {
        if !seen.insert(n["nodeId"].as_str()) { continue; }
        if matches!(role(n), "option" | "MenuListOption") {
            names.push(compact(&scalar(&n["name"]["value"])));
        } else {
            stack.extend(children(n,index).rev());
        }
    }
    let more = names.len().saturating_sub(8);
    names.truncate(8);
    let suffix = if more > 0 { format!(" | … (+{more})") } else { String::new() };
    format!(" options: {}{suffix}", names.join(" | "))
}

// AX nodeId 는 프레임 안에서만 잇는다. 프레임 사이와 참조에는 backendDOMNodeId 를 쓴다.
pub(super) fn lines(tree: &Value, frames: &HashMap<i32, Value>, root: Option<i32>, expand: bool) -> Option<Vec<Line>> {
    let mut out = Vec::new();
    append(tree,frames,root,expand,None,0,&mut out)?;
    (root.is_none() || !out.is_empty()).then_some(out)
}

fn append(tree: &Value, frames: &HashMap<i32, Value>, root: Option<i32>, expand: bool,
          owner: Option<usize>, level: usize, out: &mut Vec<Line>) -> Option<()> {
    let nodes = tree["nodes"].as_array()?;
    let index: Index = nodes.iter().filter_map(|n| Some((n["nodeId"].as_str()?, n))).collect();
    let mut stack = vec![(nodes.first()?, owner, root.is_none(), None, None)];
    let mut seen = HashSet::new();
    let mut previous = None;
    let mut echoes: Vec<(String,usize)> = Vec::new();
    while let Some((n, mut parent, inside, mut block, mut echo)) = stack.pop() {
        let key = n["nodeId"].as_str()?;
        if !seen.insert(key) { continue; }
        let id = backend(n);
        let inside = inside || id == root;
        let r = role(n);
        let frame = matches!(r, "Iframe" | "IframePresentational");
        let subtree = id.and_then(|i| frames.get(&i));
        if frame && subtree.is_some_and(Value::is_null) { continue; }
        let hidden = protected(n) || n["masked"] == true;
        let name = compact(&scalar(&n["name"]["value"]));
        let value = if hidden { "(hidden)".to_owned() } else { compact(&scalar(&n["value"]["value"])) };
        let action = interactive(r,n);
        let depth = parent.map_or(0, |i| out[i].depth + 1);
        let popup = children(n,&index).find(|c| role(c) == "MenuListPopup");
        let closed = popup.filter(|_| inside && !expand && (root.is_none() || root != id) &&
            !n["properties"].as_array().into_iter().flatten().any(|p| p["name"] == "expanded" && p["value"]["value"] == true));
        if inside && n["ignored"] != true && r == "StaticText" {
            if name.is_empty() { continue; }
            // 같은 조상의 긴 이름을 자식마다 처음부터 다시 훑지 않는다.
            let repeated = echo.is_some_and(|i: usize| {
                let (said,offset) = &mut echoes[i];
                let found = said[*offset..].find(&name);
                *offset = found.map_or(said.len(),|at| *offset+at+name.len());
                found.is_some()
            });
            if !repeated {
                if previous == Some(block) {
                    if let Some(last) = out.last_mut() {
                        last.text.push(' ');
                        last.text.push_str(&redact(&name));
                    }
                } else {
                    out.push(Line { id, depth, parent, text:redact(&name), ..Line::default() });
                    previous = Some(block);
                }
            }
            continue;
        }
        if !inline(r) { block = Some(key); previous = None; }
        if inside && n["ignored"] != true && !matches!(r, "" | "none" | "InlineTextBox")
            && (action || !inline(r) && !matches!(r,"group" | "paragraph" | "LabelText" | "list" | "listitem" | "image" | "figure" | "Figcaption" | "Legend") || !name.is_empty() || !value.is_empty())
        {
            previous = None;
            block = Some(key);
            let reference = id.filter(|_| action || frame || children(n,&index).next().is_some());
            let mut text = reference.map(|i| format!("[e{i}] ")).unwrap_or_default();
            text.push_str(r);
            if !name.is_empty() { text.push(' '); text.push_str(&name); }
            let path = if !name.is_empty() || r == "main" {
                redact(&format!("{r} {name}")).trim_end().to_owned()
            } else { String::new() };
            if hidden {
                text.push_str(" = (hidden)");
            } else if !value.is_empty() {
                // 여러 줄 칸에서 줄이 나뉜 자리를 알린다. 안 보이면 AI 가 제대로 쳤는지 다시 확인한다.
                let raw = scalar(&n["value"]["value"]);
                let lines: Vec<_> = raw.lines().map(compact).filter(|l| !l.is_empty()).collect();
                text.push_str(&format!(" = {}", lines.join(" ⏎ ")));
            }
            text.push_str(&states(n));
            if let Some(p) = closed { text.push_str(&options(p,&index)); }
            let searchable = expand.then(|| if hidden { redact(&name) } else { redact(&format!("{name}\n{value}")) });
            out.push(Line { id, reference, depth, parent, text:redact(&text), path, searchable, heading:r=="heading", y:0.0 });
            parent = Some(out.len()-1);
            echo = named_by_content(r).then(|| {
                echoes.push((format!("{name}\n{value}"),0));
                echoes.len()-1
            });
        }
        if hidden { continue; }
        if frame {
            let child = if level < 4 { subtree } else { None };
            if child.and_then(|t| append(t,frames,if inside { None } else { root },expand,parent,level+1,out)).is_none() && inside {
                out.push(Line { depth:depth+1, parent, text:"(frame content is only in the screenshot)".into(), searchable:Some(String::new()), ..Line::default() });
            }
            previous = None;
        } else if closed.is_none() {
            for child in children(n,&index).rev() {
                stack.push((child,parent,inside,block,echo));
            }
        }
    }
    Some(())
}

pub(super) fn error(event: &str, data: &Value, nav: u64) -> Option<Value> {
    // enable 이 앞 문서의 기록까지 다시 보낼 수 있다.
    let entry = if event == "Log.entryAdded" { &data["entry"] } else { data };
    if entry["timestamp"].as_f64()? < nav as f64 {
        return None;
    }
    let short = |s: &str| redact(s).chars().take(512).collect::<String>();
    match event {
        "Runtime.consoleAPICalled" if matches!(data["type"].as_str(), Some("error" | "assert")) => {
            let text = data["args"].as_array()?.iter().take(12).map(|a| {
                scalar(a.get("value").unwrap_or(&a["description"]))
            }).collect::<Vec<_>>().join(" ");
            Some(json!({"kind":"console", "text":short(&text)}))
        }
        "Runtime.exceptionThrown" => {
            let d = &data["exceptionDetails"];
            let msg = d["exception"]["description"].as_str().or_else(|| d["text"].as_str())?;
            Some(json!({"kind":"exception", "text":short(msg)}))
        }
        "Log.entryAdded" if entry["level"] == "error" && entry["source"] == "network" => {
            let url = entry["url"].as_str()?;
            let status = entry["text"].as_str()?;
            Some(json!({"kind":"network","url":short(url),"status":short(status)}))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn render(tree: &Value, root: Option<i32>, refs: &mut HashSet<i32>) -> Option<String> {
        Some(structure(&lines(tree,&HashMap::new(),root,false)?, 800.0, refs))
    }

    #[test]
    fn password_and_ignored_nodes() {
        assert!(!ordinary_input(&json!({"nodeName":"INPUT","attributes":["type","Password"]})));
        assert!(!ordinary_input(&Value::Null));
        assert!(ordinary_input(&json!({"nodeName":"INPUT","attributes":["type","email"]})));
        let nodes = json!({"nodes":[
            {"nodeId":"1","ignored":true,"childIds":["2","3","4"]},
            {"nodeId":"3","backendDOMNodeId":42,"role":{"value":"textbox"},"value":{"value":"orders\n\n two  words"}},
            {"nodeId":"2","role":{"value":"textbox"},"value":{"value":"••••"},"childIds":["5"]},
            {"nodeId":"5","role":{"value":"StaticText"},"name":{"value":"secret"}},
            {"nodeId":"4","role":{"value":"textbox"},"value":{"value":"secret"},
             "properties":[{"name":"protected","value":{"value":true}}]}
        ]});
        assert_eq!(render(&nodes,None,&mut HashSet::new()).unwrap(), "textbox = (hidden)\n[e42] textbox = orders ⏎ two words\ntextbox = (hidden)\n");
    }

    #[test]
    fn subtree() {
        let tree = json!({"nodes":[
            {"nodeId":"1","role":{"value":"main"},"childIds":["2","3"]},
            {"nodeId":"2","backendDOMNodeId":7,"role":{"value":"button"},"name":{"value":"Go"}},
            {"nodeId":"3","role":{"value":"link"},"name":{"value":"Back"}}
        ]});
        let mut refs = HashSet::new();
        assert_eq!(render(&tree, Some(7), &mut refs).unwrap(), "[e7] button Go\n");
        assert!(refs.contains(&7));
        assert!(render(&tree, Some(8), &mut refs).is_none());
    }

    #[test]
    fn repeated_text_is_dropped_and_states_are_kept() {
        let tree = json!({"nodes":[
            {"nodeId":"1","role":{"value":"main"},"childIds":["2","4","6"]},
            {"nodeId":"2","backendDOMNodeId":2,"role":{"value":"button"},"name":{"value":"Save all"},"childIds":["3"],
                "properties":[{"name":"disabled","value":{"value":true}},{"name":"expanded","value":{"value":false}}]},
            {"nodeId":"3","backendDOMNodeId":3,"role":{"value":"StaticText"},"name":{"value":"Save"},"childIds":["9"]},
            {"nodeId":"4","backendDOMNodeId":4,"role":{"value":"region"},"name":{"value":"Cart 10"},"childIds":["5"]},
            {"nodeId":"5","backendDOMNodeId":5,"role":{"value":"StaticText"},"name":{"value":"1"},"childIds":["9"]},
            {"nodeId":"6","backendDOMNodeId":6,"role":{"value":"checkbox"},"name":{"value":"OK"},
                "properties":[{"name":"checked","value":{"value":"true"}}]}
        ]});
        let text = render(&tree, None, &mut HashSet::new()).unwrap();
        assert_eq!(text, "main\n [e2] button Save all [disabled] [collapsed]\n [e4] region Cart 10\n  1\n [e6] checkbox OK [checked]\n");
    }

    #[test]
    fn long_structure_is_marked() {
        let tree = json!({"nodes":[{"nodeId":"1","backendDOMNodeId":3,"role":{"value":"link"},
            "name":{"value":"가".repeat(24001)}}]});
        let text = render(&tree,None,&mut HashSet::new()).unwrap();
        assert!(text.starts_with("[e3] link "));
        assert!(text.ends_with("[truncated]"));
        assert_eq!(text.chars().count(),16000);
    }


    #[test]
    fn inline_text_and_focus() {
        let tree = json!({"nodes":[
            {"nodeId":"0","role":{"value":"RootWebArea"},"childIds":["1","2","5","6","7"],
                "properties":[{"name":"focused","value":{"value":true}}]},
            {"nodeId":"1","role":{"value":"StaticText"},"name":{"value":"One"}},
            {"nodeId":"2","role":{"value":"generic"},"childIds":["3"]},
            {"nodeId":"3","role":{"value":"strong"},"childIds":["4"]},
            {"nodeId":"4","role":{"value":"StaticText"},"name":{"value":"two"}},
            {"nodeId":"5","role":{"value":"link"},"name":{"value":"Go"},
                "properties":[{"name":"focused","value":{"value":true}}]},
            {"nodeId":"6","role":{"value":"StaticText"},"name":{"value":"Three"}},
            {"nodeId":"7","role":{"value":"paragraph"},"childIds":["8"]},
            {"nodeId":"8","role":{"value":"StaticText"},"name":{"value":"Four"}}
        ]});
        assert_eq!(render(&tree,None,&mut HashSet::new()).unwrap(),
            "RootWebArea\n One two\n link Go [focused]\n Three\n Four\n");
    }

    #[test]
    fn frame_password_is_hidden_before_search_and_diff() {
        let tree = json!({"nodes":[
            {"nodeId":"1","role":{"value":"main"},"childIds":["2","3","4"]},
            {"nodeId":"2","role":{"value":"Iframe"},"backendDOMNodeId":20},
            {"nodeId":"3","role":{"value":"Iframe"},"backendDOMNodeId":30},
            {"nodeId":"4","role":{"value":"Iframe"},"backendDOMNodeId":40}
        ]});
        let mut frames = HashMap::from([(30,Value::Null),(20,json!({"nodes":[
            {"nodeId":"1","role":{"value":"region"},"name":{"value":"Cart"},"childIds":["2","3"]},
            {"nodeId":"2","role":{"value":"textbox"},"backendDOMNodeId":21,"masked":true,
                "value":{"value":"secret"},"childIds":["4"]},
            {"nodeId":"3","role":{"value":"button"},"backendDOMNodeId":22,"name":{"value":"Add   item"}},
            {"nodeId":"4","role":{"value":"StaticText"},"name":{"value":"secret"}}
        ]}))]);
        let mut refs = HashSet::new();
        let rows = lines(&tree,&frames,None,true).unwrap();
        let text = structure(&rows,500.0,&mut refs);
        assert!(text.contains("[e20] Iframe\n  region Cart\n   [e21] textbox = (hidden)"));
        assert!(!text.contains("secret") && !refs.contains(&30));
        assert_eq!(text.matches("only in the screenshot").count(),1);
        assert_eq!(find(&rows,"secret",&mut refs),"No matches.");
        assert!(find(&rows,"ADD \t item",&mut refs).starts_with("main > region Cart >"));
        assert!(lines(&tree,&frames,Some(22),false).is_some());
        assert!(lines(&tree,&frames,Some(21),false).unwrap()[0].text.ends_with("(hidden)"));
        frames.get_mut(&20).unwrap()["nodes"][1]["value"]["value"] = json!("new-secret");
        let after = lines(&tree,&frames,None,false).unwrap();
        assert_eq!(changes(&rows,&after,&mut refs).unwrap(),"No visible change.");
    }

    #[test]
    fn collapsed_options_expand_for_ref_and_find() {
        let mut nodes = vec![
            json!({"nodeId":"a","role":{"value":"combobox"},"backendDOMNodeId":10,"childIds":["b"]}),
            json!({"nodeId":"b","role":{"value":"MenuListPopup"},"childIds":(0..10).map(|i| i.to_string()).collect::<Vec<_>>()})
        ];
        for i in 0..10 {
            nodes.push(json!({"nodeId":i.to_string(),"role":{"value":"option"},"name":{"value":format!("Item {i}")}}));
        }
        let tree = json!({"nodes":nodes});
        let mut refs = HashSet::new();
        let brief = render(&tree,None,&mut refs).unwrap();
        assert!(brief.contains("Item 7 | … (+2)") && !brief.contains("Item 8"));
        assert!(render(&tree,Some(10),&mut refs).unwrap().contains("Item 9"));
        let all = lines(&tree,&HashMap::new(),None,true).unwrap();
        assert!(find(&all,"item 9",&mut refs).contains("Item 9"));
    }

    #[test]
    fn errors_only() {
        let mut e = json!({"timestamp":12,"type":"warning","args":[{"value":"oops"}]});
        for kind in ["warning","log","info"] {
            e["type"] = json!(kind);
            assert!(error("Runtime.consoleAPICalled", &e, 10).is_none());
        }
        e["type"] = json!("error");
        assert!(error("Runtime.consoleAPICalled", &e, 13).is_none());
        assert_eq!(error("Runtime.consoleAPICalled", &e, 10).unwrap()["text"], "oops");
        let net = json!({"entry":{"timestamp":12,"level":"error","source":"network","url":"http://u:pw@localhost/a","text":"404"}});
        assert_eq!(error("Log.entryAdded", &net, 10).unwrap()["url"], "http://localhost/a");
    }
}
