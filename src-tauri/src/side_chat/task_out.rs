//! 채팅 타일 셸 작업의 출력 꼬리 — 출처 꼴 · 모으기 · 다듬기. 순수(파일은 세션 서버가 읽는다).
//!
//! - **셸 작업만** — 에이전트 작업의 출력은 출처를 쥐지 않는다(Claude 하위 에이전트의 출력 파일은 그 대화 기록이다).
//! - 출력은 사건 · 스냅숏 · 로그 · 영속 파일 · `Debug` 에 싣지 않는다 — 사람이 연 상세 카드의 당김 op(`chat_tile_task_output`)의 답으로만 나간다.
//! - Claude 출력 파일 경로는 CLI 가 알린 것을 **꼴로 다시 본다**([`claude_path`]) — 이름이 그 작업 id · 부모가 `tasks` · 그 위가 이 대화 id 가 아니면 버린다.

/// 답에 싣는 글 상한(바이트).
pub(crate) const SHOWN_MAX: usize = 16 * 1024;
/// 어댑터가 모으는 · 서버가 파일 끝에서 읽는 상한(바이트) — 이스케이프 · 덮어쓴 진행 줄을 걷으면 줄어드니 답보다 넉넉히.
pub(crate) const RING_MAX: usize = 64 * 1024;
const PATH_MAX: usize = 1024;
/// Claude 백그라운드 Bash 의 `tool_result` 글에서 경로 앞에 오는 말(2.1.346 실측).
const CLAUDE_MARK: &str = "Output is being written to: ";

/// 셸 작업 하나의 출력 출처 — 어댑터가 답한다. `Debug` 를 파생하지 않는다(경로 · 출력).
pub(crate) enum TaskOutput {
    /// CLI 가 쓰는 출력 파일([`claude_path`] 를 지난 것) — 원격 채팅 타일이면 그 호스트의 경로.
    File(String),
    /// 어댑터가 받아 모은 꼬리 — 다듬기 전 글 · 앞이 잘렸나.
    Text { text: String, more: bool },
    /// 셸 작업이지만 출처를 아직 모른다.
    NotYet,
    /// 그런 셸 작업이 없다(에이전트 작업 포함).
    NoSuch,
    Unsupported,
}

/// 출력 모으기 — 끝 [`RING_MAX`] 바이트만 쥔다(넘치면 앞을 덜어 낸다).
#[derive(Default)]
pub(crate) struct Ring {
    buf: String,
    cut: bool,
}

impl std::fmt::Debug for Ring {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "Ring(<{} bytes>)", self.buf.len())
    }
}

impl Ring {
    pub(crate) fn push(&mut self, s: &str) {
        self.buf.push_str(s);
        // 조각마다 덜면 앞당김이 잦다 — 상한의 1/4 을 넘겼을 때만
        if self.buf.len() > RING_MAX + RING_MAX / 4 {
            let at = boundary_after(&self.buf, self.buf.len() - RING_MAX);
            self.buf.drain(..at);
            self.cut = true;
        }
    }

    pub(crate) fn output(&self) -> TaskOutput {
        let at = boundary_after(&self.buf, self.buf.len().saturating_sub(RING_MAX));
        TaskOutput::Text { text: self.buf[at..].to_string(), more: self.cut || at > 0 }
    }
}

fn boundary_after(s: &str, mut at: usize) -> usize {
    while !s.is_char_boundary(at) {
        at += 1;
    }
    at
}

/// CLI 가 알린 Claude 출력 파일 경로를 꼴로 다시 본다 — 절대 경로 · `.` · `..` 없음 · `…/<session>/tasks/<task_id>.output`. 맞으면 그대로.
pub(crate) fn claude_path(path: &str, task_id: &str, session: &str) -> Option<String> {
    if path.is_empty() || path.len() > PATH_MAX || path.chars().any(char::is_control) || !super::event::task_id_ok(task_id) || !super::event::uuid_ok(session) {
        return None;
    }
    let b = path.as_bytes();
    let posix = b[0] == b'/';
    let drive = b.len() > 2 && b[0].is_ascii_alphabetic() && b[1] == b':' && matches!(b[2], b'\\' | b'/');
    if !posix && !drive {
        return None;
    }
    let parts: Vec<&str> = path.split(['/', '\\']).collect();
    // 맨 앞 빈 마디(`/…`)만 받는다 — `//` · UNC · 끝 `/` 는 버린다
    if parts.iter().skip(1).any(|p| p.is_empty() || *p == "." || *p == "..") {
        return None;
    }
    let n = parts.len();
    let ok = n >= 5 && parts[n - 1] == format!("{task_id}.output") && parts[n - 2] == "tasks" && parts[n - 3].eq_ignore_ascii_case(session);
    ok.then(|| path.to_string())
}

/// 백그라운드 Bash 의 `tool_result` 글에서 경로를 꺼낸다(구조 칸 `backgroundOutputPath` 가 없을 때) — [`claude_path`] 를 지난 것만.
pub(crate) fn claude_path_in(text: &str, task_id: &str, session: &str) -> Option<String> {
    let rest = &text[text.find(CLAUDE_MARK)? + CLAUDE_MARK.len()..];
    let name = format!("{task_id}.output");
    let end = rest.find(&name)? + name.len();
    claude_path(&rest[..end], task_id, session)
}

/// 출력 꼬리를 화면 글로 — UTF-8 lossy · 이스케이프 · 제어 문자 걷기 · CR 로 덮어쓴 줄은 마지막 상태만 · 끝 [`SHOWN_MAX`] 바이트(줄 경계).
/// `cut` = 앞이 이미 잘렸다(그 첫 줄은 반쪽이라 버린다). 답 = (글, 앞이 잘렸나).
pub(crate) fn shape(raw: &[u8], cut: bool) -> (String, bool) {
    let body = match raw.iter().position(|b| *b == b'\n') {
        Some(nl) if cut => &raw[nl + 1..],
        _ => raw,
    };
    let text = clean(&String::from_utf8_lossy(body));
    if text.len() <= SHOWN_MAX {
        return (text, cut);
    }
    let at = boundary_after(&text, text.len() - SHOWN_MAX);
    let at = text[at..].find('\n').map(|i| at + i + 1).filter(|i| *i < text.len()).unwrap_or(at);
    (text[at..].to_string(), true)
}

fn clean(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut line = String::new();
    let mut cr = false;
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '\x1b' => skip_escape(&mut it),
            '\u{9b}' => skip_csi(&mut it),
            '\n' => {
                out.push_str(&line);
                out.push('\n');
                line.clear();
                cr = false;
            }
            '\r' => cr = true,
            '\t' => push_char(&mut line, &mut cr, '\t'),
            c if c.is_control() => {}
            c => push_char(&mut line, &mut cr, c),
        }
    }
    out.push_str(&line);
    out
}

/// CR 뒤 첫 글자는 그 줄을 처음부터 다시 쓴다(진행 표시).
fn push_char(line: &mut String, cr: &mut bool, c: char) {
    if std::mem::take(cr) {
        line.clear();
    }
    line.push(c);
}

type Chars<'a> = std::iter::Peekable<std::str::Chars<'a>>;

fn skip_escape(it: &mut Chars<'_>) {
    match it.next() {
        Some('[') => skip_csi(it),
        // OSC · DCS · SOS · PM · APC — BEL 또는 ST(ESC \)까지
        Some(']' | 'P' | 'X' | '^' | '_') => {
            while let Some(c) = it.next() {
                if c == '\x07' || c == '\u{9c}' || (c == '\x1b' && it.next_if_eq(&'\\').is_some()) {
                    break;
                }
            }
        }
        // 글자 집합 지정 — 한 글자 더
        Some('(' | ')' | '*' | '+' | '-' | '.' | '/' | '#' | '%' | ' ') => {
            it.next();
        }
        _ => {}
    }
}

fn skip_csi(it: &mut Chars<'_>) {
    for c in it.by_ref() {
        if ('@'..='~').contains(&c) {
            break;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SID: &str = "77e36506-7eec-491f-aef1-e4c346ecbceb";

    #[test]
    fn claude_path_takes_only_its_own_task_file() {
        let win = format!(r"C:\Users\u\AppData\Local\Temp\claude\b5409bb71046426e\{SID}\tasks\bj9ys309e.output");
        assert_eq!(claude_path(&win, "bj9ys309e", SID).as_deref(), Some(win.as_str()));
        let posix = format!("/tmp/claude-1000/-home-u-proj/{SID}/tasks/bj9ys309e.output");
        assert!(claude_path(&posix, "bj9ys309e", SID).is_some());
        // 다른 대화 · 다른 작업 · `..` · 상대 경로 · UNC · 부모가 tasks 아님 · 다른 확장자
        let other = "11111111-2222-4333-8444-000000000001";
        for bad in [
            format!(r"C:\T\claude\x\{other}\tasks\bj9ys309e.output"),
            format!(r"C:\T\claude\x\{SID}\tasks\bzzzzzzzz.output"),
            format!(r"C:\T\claude\x\{SID}\tasks\..\tasks\bj9ys309e.output"),
            format!(r"C:\T\..\{SID}\tasks\bj9ys309e.output"),
            format!(r"T\claude\x\{SID}\tasks\bj9ys309e.output"),
            format!(r"\\host\share\x\{SID}\tasks\bj9ys309e.output"),
            format!(r"C:\T\claude\x\{SID}\agents\bj9ys309e.output"),
            format!(r"C:\T\claude\x\{SID}\tasks\bj9ys309e.jsonl"),
            format!("/tmp//{SID}/tasks/bj9ys309e.output"),
            format!("/tmp/x/{SID}/tasks/bj9ys309e.output\n"),
        ] {
            assert!(claude_path(&bad, "bj9ys309e", SID).is_none(), "{bad}");
        }
        assert!(claude_path(&win, "../x", SID).is_none());
    }

    #[test]
    fn claude_path_from_the_tool_result_text() {
        let text = format!(
            r"Command running in background with ID: bj9ys309e. Output is being written to: C:\Users\A B\Temp\claude\h\{SID}\tasks\bj9ys309e.output. You will be notified when it completes."
        );
        assert_eq!(claude_path_in(&text, "bj9ys309e", SID).as_deref(), Some(format!(r"C:\Users\A B\Temp\claude\h\{SID}\tasks\bj9ys309e.output").as_str()));
        assert!(claude_path_in(&text, "b00000002", SID).is_none());
        assert!(claude_path_in("tool output", "bj9ys309e", SID).is_none());
    }

    #[test]
    fn shape_strips_escapes_and_keeps_last_progress_state() {
        let raw = "\x1b[?25l\x1b[2J\x1b[m\x1b[Htick 1\r\n\x1b]0;C:\\pwsh.exe\x07tick 2\r\n 10%\r 50%\r100%\r\n\x1b[32mok\x1b[0m\tdone\x08\n";
        let (t, more) = shape(raw.as_bytes(), false);
        assert_eq!(t, "tick 1\ntick 2\n100%\nok\tdone\n");
        assert!(!more);
    }

    #[test]
    fn shape_cuts_at_a_line_boundary() {
        let line = "0123456789abcdef".repeat(4) + "\n";
        let raw = line.repeat(2000);
        let (t, more) = shape(raw.as_bytes(), false);
        assert!(more && t.len() <= SHOWN_MAX && t.starts_with("0123") && t.ends_with('\n'));
        // 앞이 잘린 꼬리는 반쪽 첫 줄을 버린다
        let (t, more) = shape("half line\nwhole\n".as_bytes(), true);
        assert_eq!((t.as_str(), more), ("whole\n", true));
        // 잘린 UTF-8 은 lossy
        let (t, _) = shape(&[0xff, b'a', b'\n'], false);
        assert_eq!(t, "\u{fffd}a\n");
    }

    #[test]
    fn ring_keeps_the_tail() {
        let mut r = Ring::default();
        r.push("한");
        for _ in 0..(RING_MAX / 8) {
            r.push("abcdefg\n");
        }
        r.push("끝\n");
        let TaskOutput::Text { text, more } = r.output() else { panic!() };
        assert!(more && text.len() <= RING_MAX && text.ends_with("끝\n"));
        assert!(format!("{r:?}").starts_with("Ring(<"));
    }
}
