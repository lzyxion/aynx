//! 셸 글 → 토큰(낱말 · 연산자 · 리다이렉트 · 산술). 거절하지 않고 끝까지 나누고, 읽지 못한 꼴은 [`Note`] 로 "확인 필요"를 남긴다.
//!
//! - 자리는 모두 **원문의 코드 포인트** 색인이다. 백틱 안은 역슬래시를 한 겹 걷은 새 글이라 글자마다 원문 자리를 따로 든다([`Src`]).
//! - `$(…)` · 백틱 · `<(…)` · `>(…)` · 따옴표 없는 heredoc 본문의 치환은 안을 다시 토큰으로 나눠 낱말의 `subs` 에 싣는다 —
//!   판정은 [`super::shell_parse`] 가 바깥 명령과 똑같이 한다. 깊이가 [`MAX_DEPTH`] 를 넘거나 짝이 안 맞으면 확인 필요.
//! - 예약어는 모른다(명령 자리는 파서가 안다). 그래서 `$(case x in a) …)` 처럼 짝 없는 `)` 는 치환을 일찍 닫고, 파서가 짝 안 맞음으로 잡는다.

use std::collections::HashSet;

use super::types::{Computed, Verdict};

pub(super) const MAX_DEPTH: usize = 8;
/// 산술 꼴을 미리 훑는 길이 — 넘으면 산술로 보지 않는다(여는 괄호만 이어진 글에서 훑기가 제곱으로 늘지 않게).
const ARITH_SCAN: usize = 1024;
/// `<(…)` 가 바뀌는 낱말 — 경로라 옵션도 `/dev/null` 도 될 수 없다.
const PROC_SUBST: &str = "/dev/fd/63";

/// 구획 밖의 근거(`>` · `<<` · `?` …) 하나.
pub(super) struct Note {
    pub(super) v: Verdict,
    pub(super) pos: usize,
    /// 줄 안에서 칠할 자리 — 없으면 칠하지 않는다.
    pub(super) mark: Option<(usize, usize)>,
}

/// 치환 하나 — 효과는 `[start, end)` 안에 놓인 명령 · 근거 가운데 가장 센 것이다.
pub(super) struct SubSpan {
    pub(super) marks: Vec<(usize, usize)>,
    pub(super) start: usize,
    pub(super) end: usize,
}

#[derive(Clone)]
pub(super) enum Part {
    Lit { text: String, quoted: bool },
    Var {
        name: String,
        /// `$x` · `${x}` — 값이 그대로 들어온다. 아니면(`${x%.*}` · `$'\n'`) 풀지 않는다.
        exact: bool,
        quoted: bool,
        /// 따옴표가 있어도 여러 낱말이 될 수 있거나(`"$@"` · `"${a[@]}"`) 안에 공백을 품은 꼴(`${x:- -delete}`).
        multi: bool,
        raw: String,
    },
    Sub {
        quoted: bool,
        /// 안의 `echo` · `printf` 가 옵션 꼴이나 공백을 낸다 — 글자로 시작하는 낱말 뒤에서도 나뉘어 옵션이 될 수 있다.
        splits: bool,
    },
}

#[derive(Clone, Default)]
pub(super) struct Word {
    pub(super) parts: Vec<Part>,
    /// 낱말 안의 치환들 — 파서가 꺼내 간다.
    pub(super) subs: Vec<Vec<Token>>,
    pub(super) start: usize,
    pub(super) end: usize,
    /// 따옴표 · 이스케이프 · 치환 없이 적힌 그대로 — 예약어와 효과 낱말(`-delete` …)은 이런 낱말에서만 찾는다(`'-delete'` 는 글자일 수 있다).
    pub(super) plain: bool,
    /// 따옴표 밖의 중괄호 펼침(`{a,b}` · `{1..3}`)이나 글롭이 있다.
    pub(super) expands: bool,
}

impl Word {
    fn at(start: usize) -> Word {
        Word { start, end: start, plain: true, ..Word::default() }
    }

    fn lit(&mut self, s: &str, q: bool) {
        if let Some(Part::Lit { text, quoted }) = self.parts.last_mut() {
            if *quoted == q {
                text.push_str(s);
                return;
            }
        }
        self.parts.push(Part::Lit { text: s.to_string(), quoted: q });
    }

    /// 변수 · 치환이 없으면 그 글자.
    pub(super) fn literal(&self) -> Option<String> {
        self.parts.iter().map(|p| match p { Part::Lit { text, .. } => Some(text.as_str()), _ => None }).collect()
    }

    /// 적힌 그대로인 낱말의 글자 — 예약어 비교용.
    pub(super) fn bare(&self) -> &str {
        match (self.plain, self.parts.as_slice()) {
            (true, [Part::Lit { text, .. }]) => text,
            _ => "",
        }
    }

    fn mark_expansions(&mut self) {
        let shape: String = self.parts.iter().map(|p| match p { Part::Lit { text, quoted: false } => text.as_str(), _ => "x" }).collect();
        let brace = shape.find('{').is_some_and(|o| {
            let rest = &shape[o..];
            rest.rfind('}').is_some_and(|c| rest[..c].contains(',') || rest[..c].contains(".."))
        });
        self.expands = brace || shape.contains(['*', '?', '[']);
    }
}

#[derive(Clone)]
pub(super) enum Tok {
    Word(Word),
    /// `;` `\n` `&` `&&` `||` `|` `(` `)` `;;`
    Op(&'static str),
    /// 리다이렉트 · here-string · heredoc(대상 낱말은 본문의 치환만 든다). `write` 는 파일에 쓰는 꼴인가 — 대상은 파서가 본다.
    Redir { op: (usize, usize), write: bool, target: Option<Word> },
    /// `((…))` — `semi` 는 `for ((;;))` 의 `;` 가 있는 꼴.
    Arith { word: Word, semi: bool },
}

#[derive(Clone)]
pub(super) struct Token {
    pub(super) tok: Tok,
    pub(super) start: usize,
    pub(super) end: usize,
}

/// 읽을 글과 글자마다의 원문 자리.
struct Src {
    c: Vec<char>,
    p: Vec<usize>,
}

impl Src {
    fn at(&self, i: usize) -> Option<char> {
        self.c.get(i).copied()
    }
    /// i 번째 글자의 원문 자리(끝이면 마지막 글자 다음).
    fn s(&self, i: usize) -> usize {
        self.p.get(i).copied().unwrap_or_else(|| self.p.last().map_or(0, |p| p + 1))
    }
    /// i 번째 글자 **앞** 글자의 원문 끝.
    fn e(&self, i: usize) -> usize {
        match i.checked_sub(1) {
            Some(k) => self.p.get(k).map_or_else(|| self.s(self.c.len()), |p| p + 1),
            None => self.s(0),
        }
    }
}

struct Heredoc {
    delim: String,
    /// `<<-` — 구분 줄 앞의 탭을 허용한다
    dash: bool,
    /// 구분 낱말에 따옴표 · 이스케이프가 있었다 — 본문의 치환이 돌지 않는다
    quoted: bool,
    op: (usize, usize),
    /// 본문의 치환을 실을 토큰
    token: usize,
}

struct ArithSpan {
    end: usize,
    semi: bool,
    flat: String,
}

#[derive(Default)]
pub(super) struct Lexer {
    pub(super) notes: Vec<Note>,
    pub(super) subs: Vec<SubSpan>,
    /// heredoc 본문 — 안의 명령은 판정하되 칠하지 않는다(표시는 `<<` 에).
    pub(super) muted: Vec<(usize, usize)>,
    /// `${x:=…}` · `((x++))` 로 값이 바뀌는 이름.
    pub(super) tainted: HashSet<String>,
    mute: Option<(usize, usize)>,
}

pub(super) fn is_name(s: &str) -> bool {
    !s.is_empty() && !s.starts_with(|c: char| c.is_ascii_digit()) && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
}

/// 글 안의 모든 이름꼴.
pub(super) fn names_in(s: &str) -> impl Iterator<Item = &str> {
    s.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_')).filter(|w| is_name(w))
}

impl Lexer {
    pub(super) fn run(&mut self, cmd: &str) -> Vec<Token> {
        let c: Vec<char> = cmd.chars().collect();
        let p = (0..c.len()).collect();
        self.lex(&Src { c, p }, 0, 0, false).0
    }

    fn unknown(&mut self, cause: &str, pos: usize, mark: Option<(usize, usize)>) {
        self.notes.push(Note { v: Verdict::of(Computed::Unknown, cause), pos, mark });
    }

    /// `nested` 면 짝 없는 `)` 에서 멈춘다. (토큰 · 다음 자리 · 닫혔는가)
    fn lex(&mut self, s: &Src, mut i: usize, depth: usize, nested: bool) -> (Vec<Token>, usize, bool) {
        let n = s.c.len();
        let mut out: Vec<Token> = Vec::new();
        let mut pending: Vec<Heredoc> = Vec::new();
        let mut parens = 0usize;
        let mut closed = false;
        while i < n {
            let c = s.c[i];
            let next = s.at(i + 1);
            let op = |t: &'static str, len: usize| Token { tok: Tok::Op(t), start: s.s(i), end: s.e(i + len) };
            match c {
                ' ' | '\t' => i += 1,
                '\\' if next == Some('\n') => i += 2,
                '#' => {
                    // 줄 주석. `\r` 은 터미널에서 Enter 라 거기서도 끝낸다.
                    while i < n && !matches!(s.c[i], '\n' | '\r') {
                        i += 1;
                    }
                }
                '\n' => {
                    out.push(op("\n", 1));
                    i = if pending.is_empty() { i + 1 } else { self.bodies(s, i, std::mem::take(&mut pending), &mut out, depth) };
                }
                '\r' => {
                    out.push(op("\n", 1));
                    i += 1;
                }
                ';' => {
                    let len = match (next, s.at(i + 2)) {
                        (Some(';'), Some('&')) => 3,
                        (Some(';' | '&'), _) => 2,
                        _ => 1,
                    };
                    out.push(op(if len == 1 { ";" } else { ";;" }, len));
                    i += len;
                }
                '&' if next == Some('>') => {
                    let j = i + 2 + usize::from(s.at(i + 2) == Some('>'));
                    i = self.redirect(s, i, j, true, &mut out, depth);
                }
                '&' if next == Some('&') => {
                    out.push(op("&&", 2));
                    i += 2;
                }
                '&' => {
                    out.push(op("&", 1));
                    i += 1;
                }
                '|' if next == Some('|') => {
                    out.push(op("||", 2));
                    i += 2;
                }
                '|' => {
                    let len = 1 + usize::from(next == Some('&'));
                    out.push(op("|", len));
                    i += len;
                }
                '(' => {
                    let span = if next == Some('(') { arith_span(s, i + 2) } else { None };
                    match span.filter(|a| a.flat.contains(['+', '-', '*', '/', '%', '<', '>', '=', '!', '&', '|', '^', '~', '?', ':', ','])) {
                        Some(a) => {
                            let mut word = Word::at(s.s(i));
                            self.arith(s, i + 2, &a, depth, &mut word);
                            out.push(Token { tok: Tok::Arith { word, semi: a.semi }, start: s.s(i), end: s.e(a.end + 2) });
                            i = a.end + 2;
                        }
                        None => {
                            if next == Some('(') {
                                self.unknown("?", s.s(i), None);
                            }
                            out.push(op("(", 1));
                            parens += 1;
                            i += 1;
                        }
                    }
                }
                ')' if nested && parens == 0 => {
                    i += 1;
                    closed = true;
                    break;
                }
                ')' => {
                    out.push(op(")", 1));
                    parens = parens.saturating_sub(1);
                    i += 1;
                }
                '>' if next != Some('(') => {
                    let j = i + 1 + usize::from(matches!(next, Some('>' | '|' | '&')));
                    i = self.redirect(s, i, j, true, &mut out, depth);
                }
                '<' if next == Some('<') && s.at(i + 2) == Some('<') => i = self.redirect(s, i, i + 3, false, &mut out, depth),
                '<' if next == Some('<') => {
                    let dash = s.at(i + 2) == Some('-');
                    let j = i + 2 + usize::from(dash);
                    let (delim, quoted, after) = heredoc_delim(&s.c, j);
                    let mark = (s.s(i), s.e(j));
                    if delim.is_empty() {
                        self.unknown("<<", mark.0, Some(mark));
                    } else {
                        pending.push(Heredoc { delim, dash, quoted, op: mark, token: out.len() });
                    }
                    out.push(Token { tok: Tok::Redir { op: mark, write: false, target: None }, start: mark.0, end: s.e(after) });
                    i = after;
                }
                // `<>` 는 없으면 만든다.
                '<' if next == Some('>') => i = self.redirect(s, i, i + 2, true, &mut out, depth),
                '<' if next != Some('(') => i = self.redirect(s, i, i + 1 + usize::from(next == Some('&')), false, &mut out, depth),
                _ => {
                    let (w, after) = self.word(s, i, depth);
                    // `2>` 의 숫자는 낱말이 아니라 fd 번호다.
                    let fd = matches!(s.at(after), Some('<' | '>')) && !w.bare().is_empty() && w.bare().chars().all(|d| d.is_ascii_digit());
                    if !fd {
                        out.push(Token { start: w.start, end: w.end, tok: Tok::Word(w) });
                    }
                    i = after;
                }
            }
        }
        // 본문이 오지 않은 heredoc — 구분 줄이 없는 것과 같다.
        for h in pending {
            self.unknown("<<", h.op.0, Some(h.op));
        }
        (out, i, closed)
    }

    /// `i` 는 연산자 처음, `j` 는 연산자 다음.
    fn redirect(&mut self, s: &Src, i: usize, mut j: usize, mut write: bool, out: &mut Vec<Token>, depth: usize) -> usize {
        let op = (s.s(i), s.e(j));
        let dup = s.at(j - 1) == Some('&');
        while matches!(s.at(j), Some(' ' | '\t')) || (s.at(j) == Some('\\') && s.at(j + 1) == Some('\n')) {
            j += if s.at(j) == Some('\\') { 2 } else { 1 };
        }
        let mut target = None;
        let ends = match s.at(j) {
            None => true,
            Some('<' | '>') => s.at(j + 1) != Some('('),
            Some(c) => is_meta(c),
        };
        if !ends {
            let (w, after) = self.word(s, j, depth);
            // fd 복제(`2>&1` · `>&-`)는 파일을 쓰지 않는다. `>&파일` 은 쓴다.
            if dup && w.bare().chars().all(|c| c.is_ascii_digit() || c == '-') && !w.bare().is_empty() {
                write = false;
            }
            target = Some(w);
            j = after;
        }
        out.push(Token { tok: Tok::Redir { op, write, target }, start: op.0, end: s.e(j) });
        j
    }

    /// 줄바꿈 `i` 뒤의 본문들 — 표준 입력으로 가는 데이터라 토큰이 아니다. 마지막 구분 줄의 끝을 돌려준다.
    fn bodies(&mut self, s: &Src, i: usize, pending: Vec<Heredoc>, out: &mut [Token], depth: usize) -> usize {
        let mut at = i + 1;
        let mut last = i;
        for h in pending {
            let Some((body_end, line_end)) = heredoc_end(&s.c, at, &h.delim, h.dash) else {
                // 구분 줄이 없다 — 어디까지가 본문인지 모른다.
                self.unknown("<<", h.op.0, Some(h.op));
                return s.c.len();
            };
            if !h.quoted {
                let body = Src { c: s.c[at..body_end].to_vec(), p: s.p[at..body_end].to_vec() };
                let before = self.mute.replace(h.op);
                self.muted.push((body.s(0), body.s(body.c.len())));
                let mut w = Word::at(h.op.0);
                let mut k = 0usize;
                while k < body.c.len() {
                    k = match body.c[k] {
                        '\\' => k + 2,
                        '`' => self.backtick(&body, k, depth, true, &mut w),
                        '$' => self.dollar(&body, k, depth, true, &mut w),
                        _ => k + 1,
                    };
                }
                self.mute = before;
                if let Some(Token { tok: Tok::Redir { target, .. }, .. }) = out.get_mut(h.token) {
                    *target = Some(w);
                }
            }
            last = line_end;
            at = line_end + 1;
        }
        last
    }

    fn word(&mut self, s: &Src, mut i: usize, depth: usize) -> (Word, usize) {
        let n = s.c.len();
        let mut w = Word::at(s.s(i));
        while i < n {
            let c = s.c[i];
            match c {
                '<' | '>' if s.at(i + 1) == Some('(') => {
                    w.plain = false;
                    i = self.sub(s, i, depth, true, true, &mut w);
                }
                _ if is_meta(c) => break,
                '\'' => {
                    w.plain = false;
                    let end = s.c[i + 1..].iter().position(|&d| d == '\'').map(|p| i + 1 + p);
                    let j = end.unwrap_or(n);
                    w.lit(&s.c[i + 1..j].iter().collect::<String>(), true);
                    if end.is_none() {
                        self.unknown("?", s.s(i), None);
                    }
                    i = j + 1;
                }
                '"' => {
                    w.plain = false;
                    i = self.dquote(s, i, depth, &mut w);
                }
                '\\' => {
                    // 다음 글자는 글자다(`\;` 는 나누지 않는다). 줄 이음은 지운다.
                    match s.at(i + 1) {
                        Some('\n') => {}
                        Some(d) => {
                            w.plain = false;
                            w.lit(d.encode_utf8(&mut [0; 4]), true);
                        }
                        None => self.unknown("?", s.s(i), None),
                    }
                    i += 2;
                }
                '`' => {
                    w.plain = false;
                    i = self.backtick(s, i, depth, false, &mut w);
                }
                '$' => i = self.dollar(s, i, depth, false, &mut w),
                _ => {
                    w.lit(c.encode_utf8(&mut [0; 4]), false);
                    i += 1;
                }
            }
        }
        let i = i.min(n);
        w.end = s.e(i);
        w.mark_expansions();
        (w, i)
    }

    /// 여는 `"` 에서 닫는 `"` 다음까지.
    fn dquote(&mut self, s: &Src, i: usize, depth: usize, w: &mut Word) -> usize {
        w.lit("", true);
        let mut k = i + 1;
        while let Some(c) = s.at(k) {
            match (c, s.at(k + 1)) {
                ('"', _) => return k + 1,
                ('\\', Some('\n')) => k += 2,
                ('\\', Some(d @ ('"' | '\\' | '$' | '`'))) => {
                    w.lit(d.encode_utf8(&mut [0; 4]), true);
                    k += 2;
                }
                ('`', _) => k = self.backtick(s, k, depth, true, w),
                ('$', _) => k = self.dollar(s, k, depth, true, w),
                _ => {
                    w.lit(c.encode_utf8(&mut [0; 4]), true);
                    k += 1;
                }
            }
        }
        self.unknown("?", s.s(i), None);
        s.c.len()
    }

    fn dollar(&mut self, s: &Src, i: usize, depth: usize, quoted: bool, w: &mut Word) -> usize {
        match s.at(i + 1) {
            Some('(') => {
                if s.at(i + 2) == Some('(') && depth < MAX_DEPTH {
                    if let Some(a) = arith_span(s, i + 3).filter(|a| !a.semi) {
                        self.arith(s, i + 3, &a, depth, w);
                        w.plain = false;
                        w.lit("0", quoted);
                        return a.end + 2;
                    }
                    self.unknown("?", s.s(i), None);
                }
                w.plain = false;
                self.sub(s, i, depth, quoted, false, w)
            }
            Some('{') => self.braces(s, i, depth, quoted, w),
            Some('\'') if !quoted => {
                w.plain = false;
                let mut k = i + 2;
                let mut escaped = false;
                while let Some(c) = s.at(k).filter(|&c| c != '\'') {
                    if c == '\\' {
                        escaped = true;
                        // `\'` — `$'…'` 를 모르는 셸은 여기서 따옴표를 닫는다. 어느 쪽인지 모른다.
                        if s.at(k + 1) == Some('\'') {
                            self.unknown("?", s.s(k), None);
                        }
                        k += 1;
                    }
                    k += 1;
                }
                if k >= s.c.len() {
                    self.unknown("?", s.s(i), None);
                    return s.c.len();
                }
                if escaped {
                    w.parts.push(Part::Var { name: String::new(), exact: false, quoted: true, multi: false, raw: "$'…'".into() });
                } else {
                    w.lit(&s.c[i + 2..k].iter().collect::<String>(), true);
                }
                k + 1
            }
            // `$"…"` 은 번역 표시일 뿐이다.
            Some('"') if !quoted => i + 1,
            Some(c) if c.is_ascii_alphabetic() || c == '_' => {
                let mut k = i + 2;
                while s.at(k).is_some_and(|c| c.is_ascii_alphanumeric() || c == '_') {
                    k += 1;
                }
                let name: String = s.c[i + 1..k].iter().collect();
                w.parts.push(Part::Var { raw: format!("${name}"), name, exact: true, quoted, multi: false });
                k
            }
            // 늘 숫자다.
            Some('?' | '#' | '$') => {
                w.lit("0", quoted);
                i + 2
            }
            Some(c) if c.is_ascii_digit() || matches!(c, '@' | '*' | '!' | '-') => {
                w.parts.push(Part::Var { name: c.to_string(), exact: true, quoted, multi: matches!(c, '@' | '*'), raw: format!("${c}") });
                i + 2
            }
            _ => {
                w.lit("$", quoted);
                i + 1
            }
        }
    }

    /// `${…}` — 안의 치환은 돌고, 그대로 들어오는 꼴(`${x}`)만 이름으로 푼다.
    fn braces(&mut self, s: &Src, i: usize, depth: usize, quoted: bool, w: &mut Word) -> usize {
        let mark = (s.s(i), s.e(i + 2));
        if depth >= MAX_DEPTH {
            self.unknown("$()", mark.0, Some(mark));
            w.lit("$", quoted);
            return i + 2;
        }
        // `${ 명령; }` · `${|…}`(bash 5.3) · `${(e)x}`(zsh) — 안이 명령이거나 다시 풀린다.
        if matches!(s.at(i + 2), None | Some(' ' | '\t' | '\n' | '|' | '(')) {
            self.unknown("$()", mark.0, Some(mark));
        }
        let mut inner = Word::at(mark.0);
        let mut body = String::new();
        let mut k = i + 2;
        let mut closed = false;
        while let Some(c) = s.at(k) {
            match c {
                '}' => {
                    closed = true;
                    k += 1;
                    break;
                }
                '\\' => {
                    body.push(' ');
                    k += 2;
                }
                '\'' if !quoted => {
                    k += 1;
                    while let Some(d) = s.at(k).filter(|&d| d != '\'') {
                        body.push(d);
                        k += 1;
                    }
                    k += 1;
                }
                '\'' => {
                    // 큰따옴표 안의 `${x:-'}'}` — 연산자에 따라 따옴표이기도 글자이기도 하다.
                    self.unknown("?", s.s(k), None);
                    k += 1;
                }
                '"' => k = self.dquote(s, k, depth + 1, &mut inner),
                '`' => k = self.backtick(s, k, depth + 1, true, &mut inner),
                '$' => {
                    body.push('$');
                    k = self.dollar(s, k, depth + 1, true, &mut inner);
                }
                _ => {
                    body.push(c);
                    k += 1;
                }
            }
        }
        if !closed {
            self.unknown("?", mark.0, None);
        }
        // `@P` 는 값을 프롬프트처럼 풀어 안의 치환을 돌린다.
        if body.contains("@P") || body.contains("<(") || body.contains(">(") {
            self.unknown("$()", mark.0, Some(mark));
        }
        w.subs.append(&mut inner.subs);
        w.plain &= inner.parts.is_empty();
        if let Some(len) = body.strip_prefix('#') {
            if len.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '@' | '*' | '[' | ']')) {
                w.lit("0", quoted);
                return k.min(s.c.len());
            }
        }
        let cut = match body.chars().next() {
            Some(c) if c.is_ascii_digit() => body.find(|c: char| !c.is_ascii_digit()),
            Some(c) if c.is_ascii_alphabetic() || c == '_' => body.find(|c: char| !(c.is_ascii_alphanumeric() || c == '_')),
            Some(c) => Some(c.len_utf8()),
            None => None,
        };
        let (name, rest) = body.split_at(cut.unwrap_or(body.len()));
        if rest.contains('=') {
            self.tainted.insert(name.to_string());
        }
        let array = rest.contains("[@]") || rest.contains("[*]") || matches!(name, "@" | "*" | "!");
        let spaced = !quoted && (body.contains(char::is_whitespace) || !inner.parts.is_empty());
        let exact = rest.is_empty() && inner.parts.is_empty();
        let raw = if rest.is_empty() { format!("${{{name}}}") } else { format!("${{{name}…}}") };
        w.parts.push(Part::Var { name: name.to_string(), exact, quoted, multi: array || spaced, raw });
        k.min(s.c.len())
    }

    /// `$(…)` · `<(…)` · `>(…)` — `i` 는 여는 두 글자의 처음.
    fn sub(&mut self, s: &Src, i: usize, depth: usize, quoted: bool, path: bool, w: &mut Word) -> usize {
        let mark = (s.s(i), s.e(i + 2));
        if depth >= MAX_DEPTH {
            self.unknown("$()", mark.0, Some(mark));
            w.lit("$", quoted);
            return i + 2;
        }
        let (tokens, next, closed) = self.lex(s, i + 2, depth + 1, true);
        if !closed {
            self.unknown("?", mark.0, None);
        }
        let marks = self.mute.map_or_else(|| vec![mark], |m| vec![m]);
        self.push_sub(tokens, SubSpan { marks, start: mark.0, end: s.e(next) }, quoted, path, w);
        next
    }

    fn backtick(&mut self, s: &Src, i: usize, depth: usize, quoted: bool, w: &mut Word) -> usize {
        let mut inner = Src { c: Vec::new(), p: Vec::new() };
        let mut k = i + 1;
        loop {
            match (s.at(k), s.at(k + 1)) {
                (None, _) => {
                    self.unknown("?", s.s(i), Some((s.s(i), s.e(i + 1))));
                    return s.c.len();
                }
                (Some('`'), _) => break,
                (Some('\\'), Some(d)) => {
                    // 한 겹 걷는다 — 큰따옴표 안에서는 `\"` 도.
                    if !(matches!(d, '\\' | '$' | '`') || (quoted && d == '"')) {
                        inner.c.push('\\');
                        inner.p.push(s.s(k));
                    }
                    inner.c.push(d);
                    inner.p.push(s.s(k + 1));
                    k += 2;
                }
                (Some(c), _) => {
                    inner.c.push(c);
                    inner.p.push(s.s(k));
                    k += 1;
                }
            }
        }
        let marks = vec![(s.s(i), s.e(i + 1)), (s.s(k), s.e(k + 1))];
        if depth >= MAX_DEPTH {
            self.unknown("$()", marks[0].0, Some(marks[0]));
            w.lit("`", quoted);
            return k + 1;
        }
        let (tokens, _, _) = self.lex(&inner, 0, depth + 1, false);
        let marks = self.mute.map_or(marks, |m| vec![m]);
        self.push_sub(tokens, SubSpan { marks, start: s.s(i), end: s.e(k + 1) }, quoted, false, w);
        k + 1
    }

    fn push_sub(&mut self, tokens: Vec<Token>, span: SubSpan, quoted: bool, path: bool, w: &mut Word) {
        if path {
            w.lit(PROC_SUBST, true);
        } else {
            w.parts.push(Part::Sub { quoted, splits: echoes_options(&tokens) });
        }
        self.subs.push(span);
        w.subs.push(tokens);
    }

    /// 산술 안에서 도는 것은 치환뿐이다. 값을 바꾸는 꼴이면 나온 이름을 모두 불확실로 둔다.
    fn arith(&mut self, s: &Src, i: usize, a: &ArithSpan, depth: usize, w: &mut Word) {
        let mut tmp = Word::at(s.s(i));
        let mut k = i;
        while k < a.end {
            k = match s.c[k] {
                '`' => self.backtick(s, k, depth + 1, true, &mut tmp),
                '$' if matches!(s.at(k + 1), Some('(' | '{')) => self.dollar(s, k, depth + 1, true, &mut tmp),
                _ => k + 1,
            };
        }
        if k != a.end {
            self.unknown("?", s.s(i), None);
        }
        w.subs.append(&mut tmp.subs);
        if a.flat.contains('=') || a.flat.contains("++") || a.flat.contains("--") {
            self.tainted.extend(names_in(&a.flat).map(str::to_string));
        }
    }
}

fn is_meta(c: char) -> bool {
    matches!(c, ' ' | '\t' | '\n' | '\r' | ';' | '|' | '&' | '(' | ')' | '<' | '>')
}

pub(super) fn is_write_target(w: Option<&Word>) -> bool {
    let Some(w) = w else { return true };
    let text = w.literal();
    // `> >(…)` 는 파일이 아니라 안의 명령으로 간다.
    let pipe = text.as_deref() == Some(PROC_SUBST) && w.parts.len() == 1 && w.subs.len() == 1;
    !pipe && text.as_deref() != Some("/dev/null")
}

fn echoes_options(tokens: &[Token]) -> bool {
    let mut on = false;
    for t in tokens {
        let Tok::Word(w) = &t.tok else {
            on &= !matches!(t.tok, Tok::Op(_));
            continue;
        };
        let text = w.literal().unwrap_or_default();
        if on && ((text.starts_with('-') && !matches!(text.as_str(), "-n" | "-e" | "-E")) || text.contains(|c: char| c.is_whitespace() || c == '\\')) {
            return true;
        }
        on |= matches!(text.as_str(), "echo" | "printf");
    }
    false
}

/// `((` 뒤에서 — 짝이 `))` 로 닫히고 산술에 나올 글자뿐이면 산술이다. 아니면(`$((ls); rm x)`) 명령으로 읽게 `None`.
/// 셸은 글자를 따지지 않고 짝만 보므로 어느 쪽으로 읽을지 장담할 수 없다 — 부르는 쪽이 확인 필요도 남긴다(따옴표로 막은 치환도 산술에서는 돈다).
/// 이웃한 두 낱말(`((rm x))`)도 산술이 아니다 — `((` 를 모르는 셸은 하위 셸로 돌린다.
fn arith_span(s: &Src, i: usize) -> Option<ArithSpan> {
    let mut open: Vec<bool> = Vec::new(); // `$(` 로 열린 괄호인가
    let mut subs = 0usize;
    let mut semi = false;
    let mut flat = String::new();
    let mut k = i;
    while k < s.c.len() && k < i + ARITH_SCAN {
        let c = s.c[k];
        let outer = subs == 0;
        match c {
            '(' => {
                let sub = s.c[k - 1] == '$';
                open.push(sub);
                subs += usize::from(sub);
                if outer && !sub {
                    flat.push(c);
                }
            }
            ')' => match open.pop() {
                Some(sub) => {
                    subs -= usize::from(sub);
                    if outer {
                        flat.push(c);
                    }
                }
                None if s.at(k + 1) == Some(')') => return (!two_words(&flat)).then_some(ArithSpan { end: k, semi, flat }),
                None => return None,
            },
            '\'' | '"' if outer => return None,
            '\'' | '"' | '`' => {
                k += 1;
                while s.at(k)? != c {
                    k += 1;
                }
                if outer {
                    flat.push('0');
                }
            }
            _ if !outer => {}
            ';' => {
                semi = true;
                flat.push(c);
            }
            '#' if !matches!(s.c[k - 1], '0'..='9' | '{' | '$') => return None,
            _ if c.is_ascii_alphanumeric() || " \t_$+-*/%<>=!&|^~?:,.[]{}@#".contains(c) => flat.push(c),
            _ => return None,
        }
        k += 1;
    }
    None
}

fn two_words(flat: &str) -> bool {
    let wordy = |c: char| c.is_ascii_alphanumeric() || matches!(c, '_' | '$');
    let mut prev: Option<char> = None;
    let mut gap = false;
    for c in flat.chars() {
        if c == ' ' || c == '\t' {
            gap = true;
            continue;
        }
        if gap && prev.is_some_and(|p| wordy(p) || matches!(p, '}' | ')' | ']')) && (wordy(c) || matches!(c, '(' | '{')) {
            return true;
        }
        gap = false;
        prev = Some(c);
    }
    false
}

/// `<<` · `<<-` 바로 뒤(공백을 건너)에서 읽는다. (구분 낱말 · 따옴표가 있었나 · 다음 자리)
pub(super) fn heredoc_delim(chars: &[char], mut j: usize) -> (String, bool, usize) {
    let n = chars.len();
    while j < n && matches!(chars[j], ' ' | '\t') {
        j += 1;
    }
    let mut out = String::new();
    let mut quoted = false;
    while j < n {
        let c = chars[j];
        if is_meta(c) {
            break;
        }
        if c == '\'' || c == '"' {
            quoted = true;
            let mut k = j + 1;
            while k < n && chars[k] != c {
                out.push(chars[k]);
                k += 1;
            }
            j = k + 1;
            continue;
        }
        if c == '\\' {
            quoted = true;
            if let Some(&d) = chars.get(j + 1) {
                out.push(d);
            }
            j += 2;
            continue;
        }
        out.push(c);
        j += 1;
    }
    (out, quoted, j.min(n))
}

/// 구분 줄 비교는 `<<-` 면 앞 탭 허용 · 끝 `\r` 무시. 못 찾으면 `None`.
pub(super) fn heredoc_end(chars: &[char], start: usize, delim: &str, dash: bool) -> Option<(usize, usize)> {
    let n = chars.len();
    let mut ls = start;
    while ls < n {
        let le = chars[ls..].iter().position(|&c| c == '\n').map_or(n, |p| ls + p);
        let mut a = ls;
        if dash {
            while a < le && chars[a] == '\t' {
                a += 1;
            }
        }
        let b = if le > a && chars[le - 1] == '\r' { le - 1 } else { le };
        if chars[a..b].iter().copied().eq(delim.chars()) {
            return Some((ls, le));
        }
        ls = le + 1;
    }
    None
}
