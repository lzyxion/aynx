//! 도구 인자는 한 번에 검증한다. 잘못된 뒷동작 때문에 앞동작만 실행되지 않게 한다.
use serde::Deserialize;
use serde_json::Value;

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "lowercase", deny_unknown_fields)]
pub(crate) enum Action {
    Click { #[serde(rename="ref")] target: Option<String>, x: Option<f64>, y: Option<f64>, button: Option<String>, count: Option<u32> },
    Type { #[serde(rename="ref")] target: Option<String>, text: String, #[serde(default)] clear: bool, #[serde(default)] submit: bool },
    Key { key: String },
    Scroll { #[serde(rename="ref")] target: Option<String>, x: Option<f64>, y: Option<f64>, dx: Option<f64>, dy: Option<f64> },
    Hover { #[serde(rename="ref")] target: Option<String>, x: Option<f64>, y: Option<f64> },
    Select { #[serde(rename="ref")] target: String, value: String },
    Wait { ms: Option<u64>, text: Option<String> },
}

pub(crate) fn node(s: &str) -> Option<i32> {
    let digits = s.strip_prefix('e')?;
    if digits.starts_with('0') || !digits.bytes().all(|c| c.is_ascii_digit()) { return None; }
    digits.parse().ok()
}

impl Action {
    fn valid(&self) -> bool {
        use Action::*;
        let point = |r: &Option<String>, x: &Option<f64>, y: &Option<f64>| match (r, x, y) {
            (Some(s), None, None) => node(s).is_some(),
            (None, Some(_), Some(_)) => true,
            _ => false,
        };
        match self {
            Click {target,x,y,button,count} => point(target,x,y) && count.unwrap_or(1) > 0
                && matches!(button.as_deref(), None | Some("left"|"middle"|"right"|"back"|"forward")),
            Type {target,..} => target.as_ref().is_none_or(|s| node(s).is_some()),
            Hover {target,x,y} => point(target,x,y),
            Scroll {target,x,y,dx,dy} => point(target,x,y) && (dx.is_some() || dy.is_some()),
            Key {key} => key_parts(key).is_some(),
            Select {target,..} => node(target).is_some(),
            Wait {ms,text} => matches!((ms,text), (Some(0..=5000), None)) ||
                (ms.is_none() && text.as_ref().is_some_and(|s| !s.is_empty())),
        }
    }
}

pub(crate) fn key_parts(input: &str) -> Option<(u8, &str)> {
    let mut key = input;
    let mut modifiers = 0;
    while key != "+" {
        let Some((prefix, rest)) = key.split_once('+') else { break };
        modifiers |= match prefix.to_ascii_lowercase().as_str() {
            "alt" => 1, "ctrl" | "control" => 2, "meta" | "win" => 4, "shift" => 8, _ => return None,
        };
        key = rest;
    }
    (!key.is_empty()).then_some((modifiers,key))
}

pub(crate) fn parse(args: &Value) -> Result<Vec<Action>, &'static str> {
    if !args["actions"].as_array().is_some_and(|a| (1..=20).contains(&a.len())) {
        return Err("Provide 1 to 20 actions.");
    }
    if args.get("dialogs").is_some_and(|v| v != "accept" && v != "cancel") {
        return Err("dialogs must be accept or cancel.");
    }
    let error = "Invalid action. Use e<number> or x and y for a target. Wait for text or 0 to 5000 ms.";
    let actions: Vec<Action> = serde_json::from_value(args["actions"].clone()).map_err(|_| error)?;
    if !actions.iter().all(Action::valid) { return Err(error); }
    Ok(actions)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn batches() {
        let click = json!({"action":"click","ref":"e2"});
        for n in [0,1,20,21] {
            assert_eq!(parse(&json!({"actions":vec![click.clone();n]})).is_ok(), (1..=20).contains(&n));
        }
        for bad in [json!({"action":"hover","x":1}),json!({"action":"click","ref":"e1","x":1,"y":2}),
            json!({"action":"wait","ms":5001}),json!({"action":"wait","text":"a","ms":1}),
            json!({"action":"type","text":"a","script":""}),json!({"action":"key","key":"Ctrl+"})] {
            assert!(parse(&json!({"actions":[click,bad]})).is_err());
        }
        for r in ["e0","E1","1","e-2","e+1","e01","e2147483648"] { assert!(node(r).is_none()); }
        assert!(parse(&json!({"actions":[click,{"action":"wait","ms":5000},{"action":"type","text":"한글"},
            {"action":"key","key":"Ctrl+A"},{"action":"select","ref":"e1","value":"A"},
            {"action":"hover","x":0,"y":20},{"action":"scroll","ref":"e1","dy":12}]})).is_ok());
    }
}
