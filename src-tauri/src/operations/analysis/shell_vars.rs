//! 변수 풀이 — **같은 명령 안에 글자 그대로 적혀 하나로 정해지는 값**만 풀고, 낱말을 인자([`Arg`])로 펼친다.
//!
//! 믿는 값은 둘뿐이다: 맨 위에서 조건 없이 딱 한 번 한 대입, 그리고 `for` 목록(그 몸통 안에서만). 다시 대입하거나 `read` · `declare` ·
//! `unset` 이 만진 이름, 반복문 · 조건 · 파이프 안의 대입은 풀지 않는다. 풀지 못한 자리는 [`Open`] 으로 남아 프로그램이 뜻을 정한다.

use std::collections::{HashMap, HashSet};

use super::shell_lex::{names_in, Part, Word};
use super::shell_parse::{Loop, Script};

/// 한 명령을 값마다 나눠 보는 상한 — 넘으면 풀지 않은 것으로 본다.
const MAX_COMBOS: usize = 256;

/// 옵션 꼴일 수 없는 환경 변수 — 스크립트가 만지지 않았을 때만.
const WELL_KNOWN: &[&str] = &["HOME", "PWD", "OLDPWD", "USER", "LOGNAME", "HOSTNAME", "UID", "EUID"];

/// 인자로 받은 이름의 값 · 성질을 바꾸는 빌트인.
const SETTERS: &[&str] = &["read", "declare", "typeset", "local", "export", "readonly", "unset", "let", "getopts", "mapfile", "readarray", "wait", "printf"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Open {
    /// 글자가 다 정해졌다.
    No,
    /// 앞이 글자다 — 옵션도 하위 명령도 될 수 없는 데이터.
    Data,
    /// 무엇이든 될 수 있다(`$x` · `-$x`).
    Lead,
}

#[derive(Debug, Clone)]
pub(super) struct Arg {
    pub(super) text: String,
    pub(super) open: Open,
    /// 따옴표 없이 풀지 못한 것이 있다 — 여러 낱말로 나뉘거나 사라질 수 있다.
    pub(super) loose: bool,
    /// 나온 낱말의 색인 — 표시 자리를 찾는다.
    pub(super) word: usize,
}

/// 변수 하나하나의 값 — `None` 은 "풀지 말 것".
type Bind = HashMap<String, Option<String>>;

struct LoopVals {
    var: String,
    values: Option<Vec<String>>,
    start: usize,
    end: usize,
}

#[derive(Default)]
pub(super) struct Env {
    tainted: HashSet<String>,
    all_tainted: bool,
    /// 값에 공백이 있다고 아는 이름 — 풀지 못해도 나뉠 수 있다.
    spaced: HashSet<String>,
    values: HashMap<String, (usize, String)>,
    loops: Vec<LoopVals>,
    /// `IFS` 를 바꿨다 — 어디서 나뉘는지 모른다.
    ifs: bool,
}

impl Env {
    pub(super) fn of(sc: &Script) -> Env {
        let mut env = Env { tainted: sc.tainted.clone(), ..Env::default() };
        env.collect_setters(sc);
        env.ifs = env.tainted.contains("IFS") || sc.loops.iter().any(|l| l.var == "IFS");
        let mut seen: HashSet<&str> = HashSet::new();
        for a in &sc.assigns {
            env.ifs |= a.name == "IFS" && a.before.as_deref() != Some("read");
            if !seen.insert(&a.name) || !a.certain || a.value.is_none() {
                env.tainted.insert(a.name.clone());
            }
        }
        for (k, l) in sc.loops.iter().enumerate() {
            let within = |o: &Loop| o.start < l.start && l.start < o.end;
            let clash = sc.loops.iter().enumerate().any(|(m, o)| m != k && o.var == l.var && (within(o) || sc.funcs.iter().any(|f| f.start < l.start && l.start < f.end)));
            if clash || seen.contains(l.var.as_str()) {
                env.tainted.insert(l.var.clone());
            }
        }
        env.collect_spaced(sc);
        for a in &sc.assigns {
            let value = a.value.as_ref().filter(|_| !env.tainted.contains(&a.name)).and_then(|w| env.value_of(w, a.pos));
            match value {
                Some(v) => drop(env.values.insert(a.name.clone(), (a.pos, v))),
                // 잘 알려진 이름(`HOME=$x`)도 더는 믿지 않는다.
                None => drop(env.tainted.insert(a.name.clone())),
            }
        }
        for l in &sc.loops {
            let values = l.words.as_ref().and_then(|ws| env.list_values(ws, l.start.min(ws.first().map_or(0, |w| w.start))));
            env.loops.push(LoopVals { var: l.var.clone(), values, start: l.start, end: l.end });
        }
        env
    }

    fn collect_setters(&mut self, sc: &Script) {
        for c in &sc.cmds {
            let texts: Vec<Option<String>> = c.words.iter().map(Word::literal).collect();
            let at = texts.iter().take_while(|t| matches!(t.as_deref(), Some("builtin" | "command"))).count();
            let Some(name) = texts.get(at).and_then(|t| t.as_deref()).filter(|n| SETTERS.contains(n)) else { continue };
            let args = &c.words[at + 1..];
            let flag = |ch: char| texts[at + 1..].iter().flatten().any(|t| t.starts_with('-') && t.contains(ch));
            if (name == "printf" && !flag('v')) || (name == "wait" && !flag('p')) {
                continue;
            }
            // `declare -n b=a` 뒤의 `b=…` 는 a 를 바꾼다.
            self.all_tainted |= matches!(name, "declare" | "typeset" | "local") && flag('n');
            for w in args {
                match w.parts.first() {
                    Some(Part::Lit { .. }) => {
                        for p in &w.parts {
                            if let Part::Lit { text, .. } = p {
                                self.tainted.extend(names_in(text).map(str::to_string));
                            }
                        }
                    }
                    Some(_) => self.all_tainted = true,
                    None => {}
                }
            }
        }
    }

    /// 공백이 든 값은 이름을 건너 옮겨 간다(`b=$a`) — 더 늘지 않을 때까지.
    fn collect_spaced(&mut self, sc: &Script) {
        let mut from: Vec<(&str, &Word)> = sc.assigns.iter().filter_map(|a| Some((a.name.as_str(), a.value.as_ref()?))).collect();
        for l in &sc.loops {
            from.extend(l.words.iter().flatten().map(|w| (l.var.as_str(), w)));
        }
        // 위치 인자는 `set` 과 함수 호출이 준다 — 어느 호출인지 가리지 않는다.
        for c in &sc.cmds {
            let head = c.words.first().and_then(Word::literal).unwrap_or_default();
            if SETTERS.contains(&head.as_str()) {
                from.extend(c.words[1..].iter().filter_map(|w| match w.parts.first() {
                    Some(Part::Lit { text, .. }) => names_in(text).next().map(|n| (n, w)),
                    _ => None,
                }));
            }
            if head == "set" || sc.funcs.iter().any(|f| f.name == head) {
                from.extend(c.words[1..].iter().map(|w| ("1", w)));
            }
        }
        loop {
            let before = self.spaced.len();
            for (name, w) in &from {
                if self.word_spaced(w) {
                    self.spaced.insert(name.to_string());
                }
            }
            if self.spaced.len() == before {
                return;
            }
        }
    }

    fn word_spaced(&self, w: &Word) -> bool {
        w.parts.iter().any(|p| match p {
            Part::Lit { text, .. } => text.contains(char::is_whitespace),
            Part::Var { name, multi, .. } => *multi || self.is_spaced(name),
            Part::Sub { splits, .. } => *splits,
        })
    }

    fn is_spaced(&self, name: &str) -> bool {
        self.spaced.contains(if name.starts_with(|c: char| c.is_ascii_digit()) { "1" } else { name })
    }

    /// 빌트인이 그 이름을 만졌는가 — `unset -f` 는 함수도 지운다.
    pub(super) fn touched(&self, name: &str) -> bool {
        self.all_tainted || self.tainted.contains(name)
    }

    /// `pos` 에서 그 이름이 가질 수 있는 값 전부.
    fn lookup(&self, name: &str, pos: usize) -> Option<Vec<String>> {
        if self.all_tainted || self.tainted.contains(name) {
            return None;
        }
        if let Some(l) = self.loops.iter().find(|l| l.var == name && l.start <= pos && pos < l.end) {
            return l.values.clone();
        }
        if self.loops.iter().any(|l| l.var == name) {
            return None;
        }
        match self.values.get(name) {
            Some((at, v)) => (*at < pos).then(|| vec![v.clone()]),
            None => WELL_KNOWN.contains(&name).then(|| vec![format!("${name}")]),
        }
    }

    /// 대입의 값 — 나뉘지 않는다.
    fn value_of(&self, w: &Word, pos: usize) -> Option<String> {
        let mut out = String::new();
        for p in &w.parts {
            match p {
                Part::Lit { text, .. } => out.push_str(text),
                Part::Var { name, exact: true, multi: false, .. } => match self.lookup(name, pos)?.as_slice() {
                    [one] => out.push_str(one),
                    _ => return None,
                },
                _ => return None,
            }
        }
        Some(out)
    }

    /// `for` 목록 — 하나라도 풀지 못하면 `None`.
    fn list_values(&self, words: &[Word], pos: usize) -> Option<Vec<String>> {
        let mut out: Vec<String> = Vec::new();
        for w in words {
            if let Some(v) = brace_values(w) {
                out.extend(v);
                continue;
            }
            for bind in self.combos(std::slice::from_ref(w), pos) {
                for a in self.expand(w, 0, pos, &bind) {
                    // 글롭으로 시작하면 파일 이름이 무엇이든 될 수 있다.
                    if a.open != Open::No || (w.expands && a.text.starts_with(['*', '?', '['])) {
                        return None;
                    }
                    out.push(a.text);
                }
            }
        }
        out.sort();
        out.dedup();
        (!out.is_empty()).then_some(out)
    }

    /// 값이 여럿인 변수(`for`)마다 하나씩 고른 짝 전부.
    pub(super) fn combos(&self, words: &[Word], pos: usize) -> Vec<Bind> {
        let mut out: Vec<Bind> = vec![Bind::new()];
        let mut seen: HashSet<&str> = HashSet::new();
        for p in words.iter().flat_map(|w| &w.parts) {
            let Part::Var { name, exact: true, .. } = p else { continue };
            if !seen.insert(name) {
                continue;
            }
            let Some(values) = self.lookup(name, pos).filter(|v| v.len() > 1) else { continue };
            if out.len() * values.len() > MAX_COMBOS {
                out.iter_mut().for_each(|b| drop(b.insert(name.clone(), None)));
                continue;
            }
            out = out
                .iter()
                .flat_map(|b| {
                    values.iter().map(move |v| {
                        let mut b = b.clone();
                        b.insert(name.clone(), Some(v.clone()));
                        b
                    })
                })
                .collect();
        }
        out
    }

    /// 셸이 하듯 변수를 바꿔 넣고 공백에서 나눈다.
    pub(super) fn expand(&self, w: &Word, word: usize, pos: usize, bind: &Bind) -> Vec<Arg> {
        let blank = || Arg { text: String::new(), open: Open::No, loose: false, word };
        let mut out: Vec<Arg> = Vec::new();
        let mut cur = blank();
        // 빈 글자라도 낱말이 되는가(`""`).
        let mut live = false;
        for p in &w.parts {
            let (raw, quoted, splits) = match p {
                Part::Lit { text, quoted } => {
                    cur.text.push_str(text);
                    live |= *quoted || !text.is_empty();
                    continue;
                }
                Part::Sub { quoted, splits } => ("$()", *quoted, *splits),
                Part::Var { name, exact, quoted, multi, raw } => {
                    let value = match bind.get(name) {
                        _ if !exact || *multi => None,
                        Some(v) => v.clone(),
                        None => self.lookup(name, pos).and_then(|v| v.into_iter().next()),
                    };
                    match value {
                        Some(v) if *quoted => {
                            cur.text.push_str(&v);
                            live = true;
                            continue;
                        }
                        Some(v) if !self.ifs => {
                            for c in v.chars() {
                                if !c.is_whitespace() {
                                    if !live && matches!(c, '*' | '?' | '[') {
                                        cur.open = Open::Lead;
                                    }
                                    cur.text.push(c);
                                    live = true;
                                } else if live {
                                    out.push(std::mem::replace(&mut cur, blank()));
                                    live = false;
                                }
                            }
                            continue;
                        }
                        _ => (raw.as_str(), *quoted, *multi || self.ifs || self.is_spaced(name)),
                    }
                }
            };
            // 풀지 못했다 — 따옴표 안이면 나뉘지 않지만 `"$@"` 는 나뉜다.
            let array = matches!(p, Part::Var { multi: true, .. });
            let dash = cur.text.starts_with('-') && !(cur.text.starts_with("--") && cur.text.contains('='));
            let lead = cur.text.is_empty() || dash || array || (splits && !quoted);
            cur.open = if lead || cur.open == Open::Lead { Open::Lead } else { Open::Data };
            cur.loose |= !quoted || array;
            cur.text.push_str(raw);
            live = true;
        }
        if live {
            out.push(cur);
        }
        if w.expands {
            for a in out.iter_mut().filter(|a| a.text.starts_with(['-', '{'])) {
                (a.open, a.loose) = (Open::Lead, true);
            }
        }
        out
    }
}

/// 낱말 전체가 `{a,b}` · `{1..9}` 일 때의 값들. 숫자 범위는 어느 숫자든 데이터라 양 끝만 낸다.
fn brace_values(w: &Word) -> Option<Vec<String>> {
    let body = w.bare().strip_prefix('{')?.strip_suffix('}')?;
    if body.contains(['{', '}', '*', '?', '[']) {
        return None;
    }
    if let Some((a, b)) = body.split_once("..") {
        let number = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_digit());
        let b = b.split_once("..").filter(|(_, step)| number(step)).map_or(b, |(b, _)| b);
        return (number(a) && number(b)).then(|| vec![a.to_string(), b.to_string()]);
    }
    body.contains(',').then(|| body.split(',').map(str::to_string).collect())
}
