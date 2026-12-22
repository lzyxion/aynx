//! 줄 나누기 — 긴 셸 명령을 최상위 구획(줄)으로 나누고(글자를 잃지 않는다) 줄마다 효과 · 줄 안 효과 낱말 자리를 단다.
//! 줄을 따로 분석하지 않는다 — 전체를 읽은 [`Report`] 에서 그 줄의 자리에 놓인 것을 모은다.

use super::shell_effect::Report;
use super::shell_lex::{heredoc_delim, heredoc_end};
use super::types::{CmdLine, Computed, LineMark};

// ---------------------------------------------------------------------------
// 줄 나누기
// ---------------------------------------------------------------------------

/// 최상위 구획 훑개 — [`super::shell_lex`] 와 따로다(그쪽은 낱말을 뽑고, 이쪽은 원문 글자를 고치지 않고 경계만 찾는다).
/// 괄호(`$(…)`) 안에서 `<<` 를 만나면 `heredoc` 을 세운다 — 본문 글자가 짝 찾기를 흔들 수 있어 그때는 줄을 내지 않는다.
struct LineScan<'a> {
    c: &'a [char],
    heredoc: bool,
}

impl LineScan<'_> {
    /// `#` 주석 · `{` 묶음을 알아보는 데 쓴다.
    fn word_start(&self, i: usize) -> bool {
        i == 0 || matches!(self.c[i - 1], ' ' | '\t' | '\n' | '\r' | ';' | '&' | '|' | '(' | ')')
    }

    fn squote(&self, i: usize) -> usize {
        let mut k = i + 1;
        while k < self.c.len() && self.c[k] != '\'' {
            k += 1;
        }
        (k + 1).min(self.c.len())
    }

    /// 안의 `$(…)` · 백틱은 그 짝까지 건넌다(안에 `"` 가 또 있을 수 있다).
    fn dquote(&mut self, i: usize) -> usize {
        let n = self.c.len();
        let mut k = i + 1;
        while k < n {
            match self.c[k] {
                '\\' => k += 2,
                '"' => return k + 1,
                '$' if self.c.get(k + 1) == Some(&'(') => k = self.paren(k + 2),
                '`' => k = self.backtick(k),
                _ => k += 1,
            }
        }
        n
    }

    fn backtick(&self, i: usize) -> usize {
        let n = self.c.len();
        let mut k = i + 1;
        while k < n {
            match self.c[k] {
                '\\' => k += 2,
                '`' => return k + 1,
                _ => k += 1,
            }
        }
        n
    }

    fn paren(&mut self, i: usize) -> usize {
        let n = self.c.len();
        let mut depth = 1usize;
        let mut k = i;
        while k < n {
            match self.c[k] {
                '\'' => k = self.squote(k),
                '"' => k = self.dquote(k),
                '`' => k = self.backtick(k),
                '\\' => k += 2,
                '(' => {
                    depth += 1;
                    k += 1;
                }
                ')' => {
                    depth -= 1;
                    k += 1;
                    if depth == 0 {
                        return k;
                    }
                }
                '<' if self.c.get(k + 1) == Some(&'<') => {
                    self.heredoc = true;
                    k += 2;
                }
                '#' if self.word_start(k) => {
                    while k < n && self.c[k] != '\n' {
                        k += 1;
                    }
                }
                _ => k += 1,
            }
        }
        n
    }
}

/// 최상위 구획(원문 조각의 코드 포인트 자리 · 그 뒤 구분자). 괄호 안 heredoc 이 있으면 `None`. 맨 위 heredoc 의 본문은 연 줄의 조각에 붙는다.
/// 나누지 않는 곳: 파이프 · 리다이렉트(`&>` · `>&` · `2>&1` · `<&`) · 따옴표 · `$(…)` · 백틱 · `(…)` · `{ … }` · `[[ … ]]` 안 · `#` 주석 · 줄 이음.
fn scan_pieces(chars: &[char]) -> Option<Vec<(usize, usize, Option<&'static str>)>> {
    let n = chars.len();
    let mut sc = LineScan { c: chars, heredoc: false };
    let mut pieces = Vec::new();
    // 이 줄에서 연 heredoc 의 (구분 낱말 · `<<-`) — 본문은 그 줄 몫이다.
    let mut pending: Vec<(String, bool)> = Vec::new();
    let mut start = 0usize;
    let mut brace = 0usize;
    let mut test = false;
    let mut i = 0usize;
    while i < n {
        let c = chars[i];
        let next = chars.get(i + 1).copied();
        let mut sep: Option<(&'static str, usize)> = None;
        match c {
            '\'' => i = sc.squote(i),
            '"' => i = sc.dquote(i),
            '`' => i = sc.backtick(i),
            '\\' => i += 2,
            '$' if next == Some('(') => i = sc.paren(i + 2),
            '(' => i = sc.paren(i + 1),
            '#' if sc.word_start(i) => {
                while i < n && chars[i] != '\n' {
                    i += 1;
                }
            }
            '{' if sc.word_start(i) && next.is_none_or(char::is_whitespace) => {
                brace += 1;
                i += 1;
            }
            '}' if brace > 0
                && i > 0
                && matches!(chars[i - 1], ' ' | '\t' | '\n' | ';' | '&')
                && next.is_none_or(|d| d.is_whitespace() || matches!(d, ';' | '&' | '|' | ')')) =>
            {
                brace -= 1;
                i += 1;
            }
            '[' if next == Some('[') && sc.word_start(i) => {
                test = true;
                i += 2;
            }
            ']' if test && next == Some(']') && sc.word_start(i) => {
                test = false;
                i += 2;
            }
            '<' if next == Some('<') && chars.get(i + 2) == Some(&'<') => i += 3,
            '<' if next == Some('<') => {
                let dash = chars.get(i + 2) == Some(&'-');
                let (delim, _, nx) = heredoc_delim(chars, i + 2 + usize::from(dash));
                if !delim.is_empty() {
                    pending.push((delim, dash));
                }
                i = nx;
            }
            // fd 복제 · 파일(`2>&1` · `<&3` · `&>` · `|&`) — 구분자가 아니다.
            '<' | '>' if next == Some('&') => i += 2,
            '&' if next == Some('>') => i += 2,
            '|' if next == Some('&') => i += 2,
            '|' if next == Some('|') => sep = Some(("||", 2)),
            '&' if next == Some('&') => sep = Some(("&&", 2)),
            '&' => sep = Some(("&", 1)),
            ';' => sep = Some((";", 1)),
            '\n' => sep = Some(("\n", 1)),
            _ => i += 1,
        }
        if let Some((s, len)) = sep {
            if !pending.is_empty() {
                if s == "\n" {
                    // 마지막 구분 줄의 끝으로 — 못 찾으면 글 끝까지 본문.
                    let mut at = i + 1;
                    let mut last = n;
                    for (d, dash) in pending.drain(..) {
                        let Some((_, le)) = heredoc_end(chars, at, &d, dash) else {
                            last = n;
                            break;
                        };
                        last = le;
                        at = le + 1;
                    }
                    i = last;
                } else {
                    // 본문이 아직 오지 않았다 — 같은 줄의 `;` · `&&` 에서 나누면 본문이 뒤 조각으로 넘어간다.
                    i += len;
                }
                continue;
            }
            if brace == 0 && !test {
                pieces.push((start, i, Some(s)));
                start = i + len;
            }
            i += len;
        }
    }
    if sc.heredoc {
        return None;
    }
    pieces.push((start.min(n), n, None));
    Some(pieces)
}

/// 긴 명령의 줄들 — 2줄 이상이거나, 한 줄이라도 읽기가 아니거나 `sudo` 표시가 있을 때. 치환 안 heredoc 이면 비움.
/// **글자를 잃지 않는다**: 공백을 빼면 원문 = 줄마다 `text + sep` 를 이은 것(시험 `lines_are_lossless`).
pub(super) fn command_lines(cmd: &str, report: &Report) -> Vec<CmdLine> {
    let chars: Vec<char> = cmd.chars().collect();
    let Some(pieces) = scan_pieces(&chars) else {
        return Vec::new();
    };
    // (글 · 구분자 · 원문 시작 · 원문 끝 · 앞에 덧붙인 글자 수)
    let mut out: Vec<(String, Option<String>, usize, usize, usize)> = Vec::new();
    // 첫 줄 앞의 구분자(문법 오류지만 글자는 지킨다).
    let mut carry = String::new();
    for (from, to, sep) in pieces {
        let lead = chars[from..to].iter().take_while(|c| c.is_whitespace()).count();
        let text = chars[from + lead..to].iter().collect::<String>().trim_end().to_string();
        if text.is_empty() {
            let Some(s) = sep.filter(|s| *s != "\n") else { continue };
            match out.last_mut() {
                Some((_, Some(p), ..)) if p.as_str() != "\n" => p.push_str(s),
                Some((_, prev, ..)) => *prev = Some(s.to_string()),
                None => carry.push_str(s),
            }
            continue;
        }
        let start = from + lead;
        let end = start + text.chars().count();
        let (text, shift) = if carry.is_empty() {
            (text, 0)
        } else {
            let pre = std::mem::take(&mut carry);
            (format!("{pre} {text}"), pre.chars().count() + 1)
        };
        out.push((text, sep.map(str::to_string), start, end, shift));
    }
    // 마지막 줄 뒤 줄바꿈은 걷는다(`;` · `&` 는 남긴다 — 백그라운드 `&` 는 말해 줄 것이 있다).
    if let Some((_, sep, ..)) = out.last_mut() {
        if sep.as_deref() == Some("\n") {
            *sep = None;
        }
    }
    let starts: Vec<usize> = out.iter().map(|l| l.2).collect();
    let lines: Vec<CmdLine> = out
        .into_iter()
        .enumerate()
        .map(|(k, (text, sep, start, end, shift))| {
            // 줄 사이에 떨어진 것도 앞 줄이 받는다 — 어느 줄에도 없는 효과가 생기지 않게.
            let from = if k == 0 { 0 } else { start };
            let a = report.part(from, starts.get(k + 1).copied().unwrap_or(usize::MAX));
            // 주석뿐인 줄도 흐리게.
            let quiet = a.effect == Computed::Read
                && a.programs.iter().all(|p| matches!(p.as_str(), "echo" | "printf" | "true" | ":"))
                && (!a.programs.is_empty() || text.starts_with('#'))
                && !a.tokens.iter().any(|t| t.special);
            let marks = report.marks.iter().filter(|m| m.start >= start && m.end <= end);
            let marks = marks.map(|m| LineMark { start: m.start - start + shift, end: m.end - start + shift, ..m.clone() }).collect();
            CmdLine { text, sep, effect: a.effect, cause: a.cause, quiet, over: false, marks, danger: false }
        })
        .collect();
    if lines.len() == 1 && lines[0].effect == Computed::Read && lines[0].marks.is_empty() {
        return Vec::new();
    }
    lines
}
