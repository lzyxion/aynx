//! 토큰 → 명령 목록 — 예약어(`for` · `if` · `case` …)를 구조로 읽고 **실제로 도는 명령만** 자리와 함께 납작하게 모은다.
//!
//! - 예약어는 명령 자리에서, 적힌 그대로일 때만 예약어다(`echo for` · `'do'` 는 아니다).
//! - 제어 흐름은 따지지 않는다 — 도는지 모르는 가지도 모두 판정한다. 구조가 어긋나면 `?`(확인 필요)를 남기고 **계속 읽는다**(뒤의 삭제를 놓치지 않게).
//! - 치환 안의 명령도 같은 목록에 들어간다. 누가 누구 안인지는 자리로 안다.

use std::collections::{HashSet, VecDeque};

use super::shell_lex::{is_name, is_write_target, Lexer, Note, Part, SubSpan, Tok, Token, Word};
use super::types::{Computed, Verdict};

/// 단순 명령 하나 — 대입뿐이면 `words` 가 비어 있다.
pub(super) struct Cmd {
    pub(super) words: Vec<Word>,
    pub(super) pos: usize,
}

pub(super) struct Assign {
    pub(super) name: String,
    /// 배열 · 첨자 · `+=` 는 `None`(풀지 않는다).
    pub(super) value: Option<Word>,
    pub(super) pos: usize,
    /// 맨 위에서 조건 없이 이 셸에 남는 대입 — 이런 것만 값을 믿는다.
    pub(super) certain: bool,
    /// `IFS= read …` 처럼 명령 앞에 붙은 대입의 그 명령.
    pub(super) before: Option<String>,
}

/// `for` · `select` — 값은 `[start, end)`(몸통) 안에서만 믿는다.
pub(super) struct Loop {
    pub(super) var: String,
    /// `in` 이 없으면 위치 인자 — `None`.
    pub(super) words: Option<Vec<Word>>,
    pub(super) start: usize,
    pub(super) end: usize,
}

pub(super) struct Func {
    pub(super) name: String,
    pub(super) start: usize,
    pub(super) end: usize,
    /// 맨 위에서 조건 없이 정의된다.
    pub(super) certain: bool,
}

#[derive(Default)]
pub(super) struct Script {
    pub(super) cmds: Vec<Cmd>,
    pub(super) assigns: Vec<Assign>,
    pub(super) loops: Vec<Loop>,
    pub(super) funcs: Vec<Func>,
    pub(super) notes: Vec<Note>,
    pub(super) subs: Vec<SubSpan>,
    pub(super) muted: Vec<(usize, usize)>,
    /// 값을 믿을 수 없는 이름.
    pub(super) tainted: HashSet<String>,
    /// 주석 · 공백뿐이다.
    pub(super) empty: bool,
}

#[derive(PartialEq, Clone, Copy)]
enum Kind {
    If,
    /// `do` 를 만났는가
    Loop(bool),
    Case,
    Brace,
    Paren,
}

struct Block {
    kind: Kind,
    pos: usize,
    looped: Option<usize>,
    func: Option<usize>,
}

/// 값이 곧 코드인 변수 — 대입만으로 다음 명령에서 무언가가 돈다.
const CODE_VARS: &[&str] = &["PROMPT_COMMAND", "PS0", "PS1", "PS2", "PS4", "BASH_ENV", "ENV", "LD_PRELOAD"];

pub(super) fn parse(cmd: &str) -> Script {
    let mut lx = Lexer::default();
    let tokens = lx.run(cmd);
    let empty = !tokens.iter().any(|t| !matches!(t.tok, Tok::Op("\n")));
    let mut out = Script { notes: lx.notes, subs: lx.subs, muted: lx.muted, tainted: lx.tainted, empty, ..Script::default() };
    out.list(tokens, false);
    out.cmds.sort_by_key(|c| c.pos);
    out
}

/// 산술 문맥에서 첨자로 풀릴 때 치환이 도는 글자(`a[$(rm x)]`) — 따옴표로 막아도 `$((i))` · `[[ -eq ]]` · `unset` 이 다시 푼다.
pub(super) fn subscript_code(text: &str) -> bool {
    text.find('[').is_some_and(|o| text[o..].contains("$(") || text[o..].contains('`'))
}

/// 낱말이 대입이면 (이름 · 값).
fn assignment(w: &Word) -> Option<(String, Option<Word>)> {
    let Some(Part::Lit { text, quoted: false }) = w.parts.first() else { return None };
    let cut = text.find(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))?;
    let (name, rest) = text.split_at(cut);
    if !is_name(name) {
        return None;
    }
    if rest.starts_with("+=") {
        return Some((name.to_string(), None));
    }
    if rest.starts_with('[') {
        let closes = |p: &Part| matches!(p, Part::Lit { text, quoted: false } if text.contains("]=") || text.contains("]+="));
        return w.parts.iter().any(closes).then(|| (name.to_string(), None));
    }
    let value = rest.strip_prefix('=')?;
    let mut v = w.clone();
    v.parts[0] = Part::Lit { text: value.to_string(), quoted: false };
    Some((name.to_string(), Some(v)))
}

impl Script {
    fn odd(&mut self, pos: usize) {
        self.notes.push(Note { v: Verdict::of(Computed::Unknown, "?"), pos, mark: None });
    }

    /// 낱말 안의 치환을 읽는다.
    fn visit(&mut self, w: &mut Word) {
        for tokens in std::mem::take(&mut w.subs) {
            self.list(tokens, true);
        }
    }

    fn redir(&mut self, op: (usize, usize), write: bool, target: Option<Word>) {
        if write && is_write_target(target.as_ref()) {
            self.notes.push(Note { v: Verdict::of(Computed::Write, ">"), pos: op.0, mark: Some(op) });
        }
        if let Some(mut w) = target {
            self.visit(&mut w);
        }
    }

    fn list(&mut self, tokens: Vec<Token>, nested: bool) {
        let mut q: VecDeque<Token> = tokens.into();
        let mut st: Vec<Block> = Vec::new();
        // 앞 명령의 성패 · 파이프와 무관하게 도는 자리인가.
        let mut seq = true;
        // 이음 뒤에 아직 아무 명령도 없다 — `a &&` 다음 줄바꿈은 이음을 끊지 않는다.
        let mut fresh = true;
        // 복합 명령이 방금 닫혔다 — 다음은 리다이렉트 · 연산자 · 닫는 예약어뿐이다.
        let mut ended = false;
        let mut last_end = 0usize;
        // `이름()` 뒤 — 다음 묶음이 그 몸통이다.
        let mut func: Option<usize> = None;
        while let Some(t) = q.pop_front() {
            let pos = t.start;
            let mut w = match t.tok {
                Tok::Redir { op, write, target } => {
                    self.redir(op, write, target);
                    fresh = false;
                    continue;
                }
                Tok::Arith { mut word, semi } => {
                    self.visit(&mut word);
                    if semi || ended {
                        self.odd(pos);
                    }
                    if let Some(f) = func.take() {
                        self.funcs[f].end = t.end;
                    }
                    (ended, fresh, last_end) = (true, false, t.end);
                    continue;
                }
                Tok::Op(op) => {
                    if ended && matches!(op, "|" | "&") {
                        // 하위 셸에서 정의한 함수는 이 셸에 남지 않는다.
                        self.funcs.iter_mut().filter(|f| f.end == last_end).for_each(|f| f.certain = false);
                    }
                    match op {
                        "(" => {
                            if ended {
                                self.odd(pos);
                            }
                            st.push(Block { kind: Kind::Paren, pos, looped: None, func: func.take() });
                        }
                        ")" => self.close(&mut st, Kind::Paren, pos, t.end),
                        ";;" => {
                            if st.last().is_some_and(|b| b.kind == Kind::Case) {
                                self.patterns(&mut q, pos);
                            } else {
                                self.odd(pos);
                            }
                        }
                        "\n" => seq |= !fresh,
                        ";" | "&" => seq = true,
                        _ => seq = false,
                    }
                    ended = op == ")";
                    last_end = t.end;
                    fresh = op != ")";
                    continue;
                }
                Tok::Word(w) => w,
            };
            fresh = false;
            let kw = w.bare().to_string();
            let ends = matches!(kw.as_str(), "then" | "elif" | "else" | "fi" | "do" | "done" | "esac" | "}");
            if (ended && !ends) || (ends && func.is_some()) {
                self.odd(pos);
            }
            ended = false;
            let mut open = |kind, looped| st.push(Block { kind, pos, looped, func: func.take() });
            match kw.as_str() {
                "!" => {}
                "if" => open(Kind::If, None),
                "while" | "until" => open(Kind::Loop(false), None),
                "{" => open(Kind::Brace, None),
                "for" | "select" => {
                    let looped = self.for_head(&mut q, pos, kw == "select");
                    st.push(Block { kind: Kind::Loop(false), pos, looped, func: func.take() });
                }
                "case" => {
                    st.push(Block { kind: Kind::Case, pos, looped: None, func: func.take() });
                    self.case_head(&mut q, pos);
                }
                "then" | "elif" | "else" => {
                    if st.last().is_none_or(|b| b.kind != Kind::If) {
                        self.odd(pos);
                    }
                }
                "do" => match st.last_mut() {
                    Some(b) if b.kind == Kind::Loop(false) => {
                        b.kind = Kind::Loop(true);
                        if let Some(l) = b.looped {
                            self.loops[l].start = pos;
                        }
                    }
                    _ => self.odd(pos),
                },
                "fi" | "done" | "esac" | "}" => {
                    let kind = match kw.as_str() {
                        "fi" => Kind::If,
                        "done" => Kind::Loop(true),
                        "esac" => Kind::Case,
                        _ => Kind::Brace,
                    };
                    self.close(&mut st, kind, pos, t.end);
                    (ended, last_end) = (true, t.end);
                }
                "[[" => {
                    self.condition(&mut q, pos);
                    if let Some(f) = func.take() {
                        self.funcs[f].end = pos;
                    }
                    (ended, last_end) = (true, pos);
                }
                "function" => {
                    let name = match q.front().map(|t| &t.tok) {
                        Some(Tok::Word(w)) => w.bare().to_string(),
                        _ => String::new(),
                    };
                    if name.is_empty() {
                        self.odd(pos);
                    } else {
                        q.pop_front();
                        if is_op(q.front(), "(") && is_op(q.get(1), ")") {
                            q.drain(..2);
                        }
                        func = Some(self.define(name, pos, seq && st.is_empty() && !nested));
                    }
                }
                // 안의 명령은 다음 낱말부터 평소처럼 읽는다.
                "coproc" => self.odd(pos),
                "time" if times_compound(&q) => {
                    if front_word(&q) == "-p" {
                        q.pop_front();
                    }
                }
                _ if !kw.is_empty() && is_op(q.front(), "(") && is_op(q.get(1), ")") => {
                    q.drain(..2);
                    func = Some(self.define(kw, pos, seq && st.is_empty() && !nested));
                }
                _ => {
                    if func.take().is_some() {
                        // 몸통이 묶음이 아니다.
                        self.odd(pos);
                    }
                    self.visit(&mut w);
                    self.simple(w, &mut q, seq && st.is_empty() && !nested);
                }
            }
        }
        for b in &st {
            self.odd(b.pos);
        }
        if let Some(f) = func {
            self.odd(self.funcs[f].start);
        }
    }

    fn define(&mut self, name: String, start: usize, certain: bool) -> usize {
        self.funcs.push(Func { name, start, end: usize::MAX, certain });
        self.funcs.len() - 1
    }

    fn close(&mut self, st: &mut Vec<Block>, kind: Kind, pos: usize, end: usize) {
        match st.last() {
            Some(b) if b.kind == kind => {
                if let Some(l) = b.looped {
                    self.loops[l].end = pos;
                }
                if let Some(f) = b.func {
                    self.funcs[f].end = end;
                }
                st.pop();
            }
            _ => self.odd(pos),
        }
    }

    /// `for` 뒤 — 목록의 낱말은 프로그램이 아니다.
    fn for_head(&mut self, q: &mut VecDeque<Token>, pos: usize, select: bool) -> Option<usize> {
        match q.pop_front() {
            Some(Token { tok: Tok::Arith { mut word, .. }, .. }) => {
                self.visit(&mut word);
                if is_op(q.front(), ";") {
                    q.pop_front();
                }
                None
            }
            Some(Token { tok: Tok::Word(name), .. }) if is_name(name.bare()) => {
                let var = name.bare().to_string();
                while is_op(q.front(), "\n") {
                    q.pop_front();
                }
                let mut words = None;
                if front_word(q) == "in" {
                    q.pop_front();
                    let mut list = Vec::new();
                    while matches!(q.front(), Some(Token { tok: Tok::Word(_), .. })) {
                        if let Some(Token { tok: Tok::Word(mut w), .. }) = q.pop_front() {
                            self.visit(&mut w);
                            self.guard(&w);
                            list.push(w);
                        }
                    }
                    words = Some(list);
                }
                if is_op(q.front(), ";") {
                    q.pop_front();
                }
                if select {
                    self.tainted.insert(var.clone());
                    self.tainted.insert("REPLY".into());
                }
                if CODE_VARS.contains(&var.as_str()) {
                    self.odd(pos);
                }
                self.loops.push(Loop { var, words, start: usize::MAX, end: usize::MAX });
                Some(self.loops.len() - 1)
            }
            other => {
                self.odd(pos);
                if let Some(t) = other {
                    q.push_front(t);
                }
                None
            }
        }
    }

    fn case_head(&mut self, q: &mut VecDeque<Token>, pos: usize) {
        match q.pop_front() {
            Some(Token { tok: Tok::Word(mut w), .. }) => self.visit(&mut w),
            other => {
                if let Some(t) = other {
                    q.push_front(t);
                }
                return self.odd(pos);
            }
        }
        while is_op(q.front(), "\n") {
            q.pop_front();
        }
        if front_word(q) != "in" {
            return self.odd(pos);
        }
        q.pop_front();
        self.patterns(q, pos);
    }

    /// `a | b)` — `)` 까지. `esac` 이면 그대로 둔다.
    fn patterns(&mut self, q: &mut VecDeque<Token>, pos: usize) {
        while is_op(q.front(), "\n") {
            q.pop_front();
        }
        if front_word(q) == "esac" {
            return;
        }
        if is_op(q.front(), "(") {
            q.pop_front();
        }
        while let Some(t) = q.pop_front() {
            match t.tok {
                Tok::Word(mut w) => self.visit(&mut w),
                Tok::Op("|") => {}
                Tok::Op(")") => return,
                _ => {
                    q.push_front(t);
                    break;
                }
            }
        }
        self.odd(pos);
    }

    /// `[[ … ]]` — 안의 `>` · `&&` 는 비교 · 논리 연산이다.
    fn condition(&mut self, q: &mut VecDeque<Token>, pos: usize) {
        while let Some(t) = q.pop_front() {
            match t.tok {
                Tok::Word(w) if w.bare() == "]]" => return,
                Tok::Word(mut w) | Tok::Arith { word: mut w, .. } => {
                    self.visit(&mut w);
                    self.guard(&w);
                }
                Tok::Redir { target: Some(mut w), .. } => self.visit(&mut w),
                Tok::Op("&&" | "||" | "|" | "(" | ")" | "\n") => {}
                _ => {
                    q.push_front(t);
                    break;
                }
            }
        }
        self.odd(pos);
    }

    fn guard(&mut self, w: &Word) {
        if w.parts.iter().any(|p| matches!(p, Part::Lit { text, .. } if subscript_code(text))) {
            self.odd(w.start);
        }
    }

    fn simple(&mut self, first: Word, q: &mut VecDeque<Token>, certain: bool) {
        let pos = first.start;
        let from = self.assigns.len();
        let mut words: Vec<Word> = Vec::new();
        let mut cur = Some(first);
        loop {
            if let Some(w) = cur.take() {
                let array = is_op(q.front(), "(") && q.front().is_some_and(|t| t.start == w.end);
                let found = assignment(&w);
                if array && found.is_some() {
                    // `a=(…)` — `declare a=(…)` 도.
                    let name = found.map(|f| f.0).unwrap_or_default();
                    let list = self.array(q, w.start);
                    self.assigns.extend(list.into_iter().map(|v| Assign { name: name.clone(), value: Some(v), pos: w.start, certain: false, before: None }));
                    self.tainted.insert(name);
                    if !words.is_empty() {
                        words.push(w);
                    }
                } else if let (true, Some((name, value))) = (words.is_empty(), found) {
                    self.guard(&w);
                    if CODE_VARS.contains(&name.as_str()) {
                        self.notes.push(Note { v: Verdict::of(Computed::Unknown, name.clone()), pos: w.start, mark: Some((w.start, w.end)) });
                    }
                    self.assigns.push(Assign { name, value, pos: w.start, certain, before: None });
                } else {
                    words.push(w);
                }
            }
            match q.front().map(|t| &t.tok) {
                Some(Tok::Word(_) | Tok::Redir { .. } | Tok::Arith { .. }) => {}
                Some(Tok::Op("(")) => {
                    // 인자 자리의 괄호(확장 글롭 · 문법 오류) — 바깥이 하위 셸로 읽는다.
                    self.odd(pos);
                    break;
                }
                _ => break,
            }
            let Some(t) = q.pop_front() else { break };
            match t.tok {
                Tok::Word(mut w) => {
                    self.visit(&mut w);
                    cur = Some(w);
                }
                Tok::Redir { op, write, target } => self.redir(op, write, target),
                Tok::Arith { mut word, .. } => {
                    self.visit(&mut word);
                    self.odd(pos);
                }
                Tok::Op(_) => {}
            }
        }
        // 파이프 · 백그라운드의 대입은 하위 셸에 남는다.
        let apart = is_op(q.front(), "|") || is_op(q.front(), "&");
        let head = words.first().map(|w| w.literal().unwrap_or_default());
        for a in &mut self.assigns[from..] {
            a.certain &= !apart && head.is_none();
            a.before.clone_from(&head);
        }
        self.cmds.push(Cmd { words, pos });
    }

    /// `(` 부터 `)` 까지의 낱말.
    fn array(&mut self, q: &mut VecDeque<Token>, pos: usize) -> Vec<Word> {
        q.pop_front();
        let mut out = Vec::new();
        while let Some(t) = q.pop_front() {
            match t.tok {
                Tok::Word(mut w) => {
                    self.visit(&mut w);
                    self.guard(&w);
                    out.push(w);
                }
                Tok::Op("\n") => {}
                Tok::Op(")") => return out,
                _ => {
                    q.push_front(t);
                    break;
                }
            }
        }
        self.odd(pos);
        out
    }
}

fn is_op(t: Option<&Token>, op: &str) -> bool {
    matches!(t, Some(Token { tok: Tok::Op(o), .. }) if *o == op)
}

fn front_word(q: &VecDeque<Token>) -> &str {
    match q.front().map(|t| &t.tok) {
        Some(Tok::Word(w)) => w.bare(),
        _ => "",
    }
}

/// `time { … }` · `time -p if …` — 예약어로 쓴 `time`. 단순 명령 앞이면 감싸개로 본다.
fn times_compound(q: &VecDeque<Token>) -> bool {
    let at = usize::from(front_word(q) == "-p");
    match q.get(at).map(|t| &t.tok) {
        Some(Tok::Op("(") | Tok::Arith { .. }) => true,
        Some(Tok::Word(w)) => matches!(w.bare(), "{" | "if" | "for" | "while" | "until" | "case" | "select" | "[[" | "!" | "time"),
        _ => false,
    }
}
