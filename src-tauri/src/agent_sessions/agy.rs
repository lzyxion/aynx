//! Antigravity(`agy`) 대화 — 채팅 타일의 기록 보기 · 잇기 · 제목만. 지난 대화 목록 · 사용량 · 이름 바꾸기 · 지우기 · 원격 목록에는 오르지 않는다
//! ([`super::TARGETS`] 밖 — [`super::target`] 만 찾는다).
//!
//! - 기록 = `<루트>/brain/<id>/.system_generated/logs/transcript_full.jsonl`(짧은 판 `transcript.jsonl` 은 읽지 않는다).
//! - 제목 = `annotations/<id>.pbtxt` 의 `title:"…"` → 없으면 메타 캐시. 폴더 = 메타 캐시 `<루트>/cache/conversation_metadata.json` 의
//!   `conversations[<id>].summary`(`WorkspaceURIs[0]` · `Title`) — **문서에 없는 형식**이고 agy 가 `session/list` 를 받을 때만 갱신돼 새 대화가 없다(실측).
//!   못 읽으면 조용히 못 찾음 — 채팅 타일 잇기는 서버 장부(`server::chat_tile::convs`)를 먼저 본다.

use std::path::{Path, PathBuf};

use serde_json::Value;

use super::{Chunk, Parsed};

/// 메타 파일 상한 — 넘으면 읽지 않는다(못 찾음).
const META_MAX_BYTES: u64 = 16 * 1024 * 1024;
const ANNOTATION_MAX_BYTES: u64 = 64 * 1024;

pub(super) fn roots() -> Vec<PathBuf> {
    match dirs::home_dir() {
        Some(h) => vec![h.join(".gemini").join("antigravity-cli")],
        None => Vec::new(),
    }
}

/// 목록에 오르지 않는다.
pub(super) fn parse(_: &Chunk) -> Option<Parsed> {
    None
}

/// 터미널 모양이 없다 — 빈 명령은 `join_argv` 가 거절한다.
pub(super) fn no_argv(_: &str) -> Vec<String> {
    Vec::new()
}

/// `id` 는 부르는 쪽이 모양을 확인했다(경로 글자 없음).
pub(super) fn transcript(root: &Path, id: &str) -> PathBuf {
    root.join("brain").join(id).join(".system_generated").join("logs").join("transcript_full.jsonl")
}

/// 기록 파일과 기록된 폴더 — 폴더를 모르면 `None`(잇기에는 폴더가 있어야 한다).
pub(super) fn locate(root: &Path, id: &str) -> Option<(PathBuf, String)> {
    let path = transcript(root, id);
    if !path.is_file() {
        return None;
    }
    let cwd = summary(root, id).and_then(|s| s["WorkspaceURIs"][0].as_str().and_then(file_uri_path))?;
    Some((path, cwd))
}

/// [`transcript`] 의 경로에서 id.
pub(super) fn id_of(root: &Path, path: &Path) -> Option<String> {
    let rest = path.strip_prefix(root.join("brain")).ok()?;
    let id = rest.components().next()?.as_os_str().to_str()?;
    (transcript(root, id) == path).then(|| id.to_string())
}

/// annotations 먼저 — 메타 캐시는 `session/list` 때만 갱신돼 낡는다(실측).
pub(super) fn title(root: &Path, id: &str) -> Option<String> {
    let note = read_capped(&root.join("annotations").join(format!("{id}.pbtxt")), ANNOTATION_MAX_BYTES).and_then(|t| pbtxt_title(&t));
    note.or_else(|| summary(root, id).and_then(|s| s["Title"].as_str().and_then(super::one_line)))
}

fn read_capped(path: &Path, max: u64) -> Option<String> {
    let md = std::fs::metadata(path).ok()?;
    if !md.is_file() || md.len() > max {
        return None;
    }
    std::fs::read_to_string(path).ok()
}

fn summary(root: &Path, id: &str) -> Option<Value> {
    let text = read_capped(&root.join("cache").join("conversation_metadata.json"), META_MAX_BYTES)?;
    let v: Value = serde_json::from_str(&text).ok()?;
    let convs = v["conversations"].as_object()?;
    let entry = convs.get(id).or_else(|| convs.iter().find(|(k, _)| k.eq_ignore_ascii_case(id)).map(|(_, e)| e))?;
    entry.get("summary").filter(|s| s.is_object()).cloned()
}

/// `file:///C:/a%20b` → `C:/a b` · `file:///home/x` → `/home/x`. 다른 꼴(호스트 있는 URI · 상대)은 `None`.
pub(super) fn file_uri_path(uri: &str) -> Option<String> {
    let rest = uri.strip_prefix("file://")?;
    if !rest.starts_with('/') {
        return None;
    }
    let decoded = percent_decode(rest)?;
    let b = decoded.as_bytes();
    let path = if b.len() >= 3 && b[0] == b'/' && b[1].is_ascii_alphabetic() && b[2] == b':' { &decoded[1..] } else { &decoded[..] };
    (!path.is_empty() && !path.chars().any(char::is_control)).then(|| path.to_string())
}

fn percent_decode(s: &str) -> Option<String> {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = s.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `title:"…"` 한 줄 — `\"` · `\\` 만 푼다(그 밖의 이스케이프가 있으면 읽지 않는다).
pub(super) fn pbtxt_title(text: &str) -> Option<String> {
    let line = text.lines().map(str::trim).find(|l| l.starts_with("title:"))?;
    let body = line["title:".len()..].trim().strip_prefix('"')?.strip_suffix('"')?;
    let mut out = String::with_capacity(body.len());
    let mut it = body.chars();
    while let Some(c) = it.next() {
        match c {
            '\\' => match it.next()? {
                c @ ('"' | '\\') => out.push(c),
                _ => return None,
            },
            c => out.push(c),
        }
    }
    super::one_line(&out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0a000000-0000-4000-8000-000000000001";

    #[test]
    fn agy_file_uri_and_title_readers() {
        assert_eq!(file_uri_path("file:///C:/proj").as_deref(), Some("C:/proj"));
        assert_eq!(file_uri_path("file:///C:/a%20b/%ED%95%9C").as_deref(), Some("C:/a b/한"));
        assert_eq!(file_uri_path("file:///home/x").as_deref(), Some("/home/x"));
        for bad in ["C:/proj", "file://server/share", "file:///C:/a%2", "file:///C:/a%0Ab", "http://x/"] {
            assert_eq!(file_uri_path(bad), None, "{bad}");
        }
        assert_eq!(pbtxt_title("title:\"Creating Notes.txt File\"\n").as_deref(), Some("Creating Notes.txt File"));
        assert_eq!(pbtxt_title("x: 1\ntitle: \"a \\\"b\\\" \\\\ c\"").as_deref(), Some("a \"b\" \\ c"));
        assert_eq!(pbtxt_title("title:\"a\\nb\""), None);
        assert_eq!(pbtxt_title("name:\"x\""), None);
    }

    #[test]
    fn agy_locate_reads_folder_and_title_from_the_cache() {
        let root = std::env::temp_dir().join(format!("aynx-agy-sessions-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let path = transcript(&root, ID);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, include_str!("../side_chat/fixtures/agy-1.5.21-transcript.jsonl")).unwrap();
        assert_eq!(locate(&root, ID), None, "메타가 없으면 폴더를 모른다");
        assert_eq!(id_of(&root, &path).as_deref(), Some(ID));
        assert_eq!(id_of(&root, &root.join("brain").join(ID).join("x.jsonl")), None);
        std::fs::create_dir_all(root.join("annotations")).unwrap();
        std::fs::write(root.join("annotations").join(format!("{ID}.pbtxt")), "title:\"From Annotation\"").unwrap();
        assert_eq!(title(&root, ID).as_deref(), Some("From Annotation"), "메타가 없으면 annotations");
        std::fs::create_dir_all(root.join("cache")).unwrap();
        let meta = serde_json::json!({"conversations": {ID: {"summary": {"Title": "Command to Reply PONG-7341", "WorkspaceURIs": ["file:///C:/proj"]}}}});
        std::fs::write(root.join("cache").join("conversation_metadata.json"), meta.to_string()).unwrap();
        assert_eq!(locate(&root, ID), Some((path.clone(), "C:/proj".to_string())));
        assert_eq!(title(&root, ID).as_deref(), Some("From Annotation"), "annotations 가 먼저");
        std::fs::remove_file(root.join("annotations").join(format!("{ID}.pbtxt"))).unwrap();
        assert_eq!(title(&root, ID).as_deref(), Some("Command to Reply PONG-7341"), "없으면 메타 캐시");
        std::fs::write(root.join("cache").join("conversation_metadata.json"), "{not json").unwrap();
        assert_eq!(locate(&root, ID), None, "모르는 꼴은 조용히 못 찾음");
        let _ = std::fs::remove_dir_all(&root);
    }
}
