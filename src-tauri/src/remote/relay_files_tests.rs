//! 중계의 폴더 대상 — 경로 판정(순수) · 표를 낼 파일 · 내줄 파일(임시 폴더). 소켓을 지나는 시험은 `relay_tests.rs`.

use std::path::{Path, PathBuf};

use hyper::StatusCode;

use super::relay_files::*;
use super::relay_rules::Folder;

fn temp(tag: &str) -> PathBuf {
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let dir = std::env::temp_dir().join(format!("aynx-relay-files-{tag}-{}-{nanos}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// `tmp/site/{index.html, x.json, x.txt, .env, sub/a.css, .git/config.css}` · `tmp/secret.html`.
fn site(tag: &str) -> (PathBuf, PathBuf) {
    let tmp = temp(tag);
    let site = tmp.join("site");
    std::fs::create_dir_all(site.join("sub")).unwrap();
    std::fs::create_dir_all(site.join(".git")).unwrap();
    for (f, body) in [
        ("index.html", "<h1>hi</h1>"),
        ("x.json", "{}"),
        ("x.txt", "t"),
        (".env", "SECRET=1"),
        ("sub/a.css", "body{}"),
        (".git/config.css", "x"),
    ] {
        std::fs::write(site.join(f), body).unwrap();
    }
    std::fs::write(tmp.join("secret.html"), "secret").unwrap();
    (tmp, site)
}

fn file_url(p: &Path) -> String {
    tauri::Url::from_file_path(p).unwrap().to_string()
}

#[test]
fn segments_refuse_traversal_dot_files_streams_and_devices() {
    for bad in [
        "", ".", "..", ".env", ".git", "...", "a.", "a ", "a\\b", "a/b", "a:b", "x.html:$DATA", "C:", "a\u{0}b", "a\u{1}", "a\u{7f}", "a*b",
        "a?b", "a\"b", "a<b", "a>b", "a|b", "CON", "con", "con.txt", "Nul.html", "aux.css", "PRN", "COM1", "com9.js", "LPT1", "lpt0.png",
        "COM¹", "lpt³.txt", "conin$", "CONOUT$.js", "con .txt",
    ] {
        assert!(!segment_ok(bad), "{bad:?}");
    }
    for ok in ["index.html", "a b.css", "한글.png", "com10.js", "console.js", "nullable.js", "x..y.js", "auxiliary.css", "-x_y~.map"] {
        assert!(segment_ok(ok), "{ok:?}");
    }
}

#[test]
fn request_paths_decode_once_then_check_each_segment() {
    let e = "index.html";
    assert_eq!(request_segments("/", e), Some(vec![e.to_string()]));
    assert_eq!(request_segments("/sub/a.css", e), Some(vec!["sub".into(), "a.css".into()]));
    assert_eq!(request_segments("/%ED%95%9C.png", e), Some(vec!["한.png".into()]));
    assert_eq!(request_segments("/a%20b.css", e), Some(vec!["a b.css".into()]));
    // 두 번 인코딩한 것은 한 번만 풀려 글자 그대로의 이름이 된다(`..` 가 되지 않는다).
    assert_eq!(request_segments("/%252e%252e/x.css", e), Some(vec!["%2e%2e".into(), "x.css".into()]));
    for bad in [
        "", "x", "/..", "/../secret.html", "/%2e%2e/secret.html", "/%2E%2E/secret.html", "/sub/../index.html", "/./index.html", "/sub/",
        "/sub//a.css", "//a.css", "/%2Fetc/x.css", "/a%5Cb.css", "/..%5Cx.html", "/%00.html", "/a%01.css", "/%FF.css", "/x.html%3A%24DATA",
        "/C%3A/x.html", "/.env", "/.git/config", "/sub/.htaccess", "/CON", "/nul.txt", "/com1.js", "/x.html.", "/x.html%20",
    ] {
        assert_eq!(request_segments(bad, e), None, "{bad}");
    }
}

#[test]
fn only_listed_extensions_are_served_case_insensitively() {
    for (name, mime) in [
        ("a.html", "text/html"),
        ("A.HTM", "text/html"),
        ("x.CSS", "text/css"),
        ("m.mjs", "text/javascript"),
        ("i.JPEG", "image/jpeg"),
        ("v.svg", "image/svg+xml"),
        ("f.Woff2", "font/woff2"),
        ("s.mp3", "audio/mpeg"),
        ("b.js.map", "application/json"),
    ] {
        assert_eq!(mime_of(name), Some(mime), "{name}");
    }
    for name in ["x.txt", "x.json", "x.md", "x.toml", "README", "x.", "x.exe", "x.bat", "x.ps1", "x.xml", "x.pdf", "x.html.bak", "x.env", "vault.bin"] {
        assert_eq!(mime_of(name), None, "{name}");
    }
}

#[test]
fn contained_paths_stay_under_the_root_and_outside_app_folders() {
    let root = Path::new(r"C:\r\site");
    let none: [PathBuf; 0] = [];
    assert_eq!(contained(Path::new(r"C:\r\site\sub\a.css"), root, &none), Some("text/css"));
    assert_eq!(contained(Path::new(r"C:\r\site\index.html"), root, &none), Some("text/html"));
    // 링크 · 정션 · 짧은 이름이 정규화되어 밖 · 점 파일 · 허용 밖으로 풀린 경우.
    assert_eq!(contained(Path::new(r"C:\r\secret.html"), root, &none), None);
    assert_eq!(contained(Path::new(r"C:\r\sitex\a.css"), root, &none), None);
    assert_eq!(contained(Path::new(r"C:\r\site\.git\config.css"), root, &none), None);
    assert_eq!(contained(Path::new(r"C:\r\site\sub\x.json"), root, &none), None);
    assert_eq!(contained(Path::new(r"C:\r\site\sub"), root, &none), None);
    assert_eq!(contained(root, root, &none), None);
    let app = [PathBuf::from(r"C:\r\site\sub")];
    assert_eq!(contained(Path::new(r"C:\r\site\sub\a.css"), root, &app), None);
    assert_eq!(contained(Path::new(r"C:\r\site\index.html"), root, &app), Some("text/html"));
    assert!(under_app(Path::new(r"C:\r\site\sub\deep\x.png"), &app));
    assert!(!under_app(Path::new(r"C:\r\site\subx\x.png"), &app));
}

#[test]
fn tickets_are_only_for_existing_local_html_outside_app_folders() {
    let (tmp, site) = site("ticket");
    let none: [PathBuf; 0] = [];
    let (folder, path) = folder_target(&file_url(&site.join("index.html")), &none).expect("로컬 html");
    assert_eq!(folder.root, std::fs::canonicalize(&site).unwrap());
    assert_eq!(folder.entry, "index.html");
    assert_eq!(path, "/index.html");
    // 쿼리는 처음 경로에 싣고 조각은 버린다.
    let (_, path) = folder_target(&format!("{}?a=1#top", file_url(&site.join("index.html"))), &none).unwrap();
    assert_eq!(path, "/index.html?a=1");
    // 비 ASCII · 공백 이름은 인코딩한다.
    std::fs::write(site.join("한 글.html"), "x").unwrap();
    let (folder, path) = folder_target(&file_url(&site.join("한 글.html")), &none).unwrap();
    assert_eq!(folder.entry, "한 글.html");
    assert_eq!(path, "/%ED%95%9C%20%EA%B8%80.html");

    assert_eq!(folder_target(&file_url(&site.join("x.txt")), &none), Err(FolderError::Shape));
    assert_eq!(folder_target(&file_url(&site.join("nope.html")), &none), Err(FolderError::Missing));
    assert_eq!(folder_target("file://server/share/x.html", &none), Err(FolderError::Shape));
    assert_eq!(folder_target("file:////server/share/x.html", &none), Err(FolderError::Shape));
    assert_eq!(folder_target("http://localhost:5173/x.html", &none), Err(FolderError::Shape));
    assert_eq!(folder_target(r"C:\x.html", &none), Err(FolderError::Shape));
    // 폴더 이름이 .html 이어도 파일이 아니다.
    std::fs::create_dir_all(site.join("dir.html")).unwrap();
    assert_eq!(folder_target(&file_url(&site.join("dir.html")), &none), Err(FolderError::Missing));
    // 점 파일 html 은 내주지 못하니 표도 내지 않는다.
    std::fs::write(site.join(".hidden.html"), "x").unwrap();
    assert_eq!(folder_target(&file_url(&site.join(".hidden.html")), &none), Err(FolderError::Shape));
    // 앱 폴더 안(뿌리 자체 · 그 아래).
    let app = [std::fs::canonicalize(&tmp).unwrap()];
    assert_eq!(folder_target(&file_url(&site.join("index.html")), &app), Err(FolderError::AppFolder));
    let app = [std::fs::canonicalize(&site).unwrap()];
    assert_eq!(folder_target(&file_url(&site.join("index.html")), &app), Err(FolderError::AppFolder));
    for e in [FolderError::Shape, FolderError::Missing, FolderError::Network, FolderError::AppFolder] {
        assert!(!e.message().is_empty());
    }
    let _ = std::fs::remove_dir_all(&tmp);
}

fn folder_of(site: &Path) -> Folder {
    folder_target(&file_url(&site.join("index.html")), &[]).unwrap().0
}

#[test]
fn resolve_serves_listed_files_under_the_root_only() {
    let (tmp, site) = site("resolve");
    let folder = folder_of(&site);
    let none: [PathBuf; 0] = [];
    let ok = |p: &str| resolve(&folder, p, &none).map(|f| (f.mime, f.len));
    assert_eq!(ok("/"), Ok(("text/html", 11)));
    assert_eq!(ok("/index.html"), Ok(("text/html", 11)));
    assert_eq!(ok("/INDEX.HTML").map(|f| f.0), Ok("text/html"), "Windows 는 대소문자를 가리지 않는다");
    assert_eq!(ok("/sub/a.css"), Ok(("text/css", 6)));
    for missing in [
        "/x.json", "/x.txt", "/.env", "/.git/config.css", "/sub", "/sub/", "/nope.css", "/../secret.html", "/%2e%2e/secret.html", "/sub/..%2Fsecret.html",
        "/index.html:$DATA", "/con.html",
    ] {
        assert_eq!(ok(missing), Err(StatusCode::NOT_FOUND), "{missing}");
    }
    // 앱 폴더 아래로 풀리는 경로.
    let app = [std::fs::canonicalize(site.join("sub")).unwrap()];
    assert_eq!(resolve(&folder, "/sub/a.css", &app).map(|f| f.len), Err(StatusCode::NOT_FOUND));
    // 크기 상한.
    let big = std::fs::File::create(site.join("big.mp4")).unwrap();
    big.set_len(MAX_FILE_BYTES + 1).unwrap();
    drop(big);
    assert_eq!(ok("/big.mp4").map(|f| f.1), Err(StatusCode::PAYLOAD_TOO_LARGE));
    let _ = std::fs::remove_dir_all(&tmp);
}

/// 폴더 안의 링크가 밖을 가리키면 따라가지 않는다(링크를 못 만드는 계정이면 건너뜀).
#[cfg(windows)]
#[test]
fn links_out_of_the_root_are_not_followed() {
    let (tmp, site) = site("link");
    let folder = folder_of(&site);
    let none: [PathBuf; 0] = [];
    let out = tmp.join("out");
    std::fs::create_dir_all(&out).unwrap();
    std::fs::write(out.join("leak.css"), "x").unwrap();
    if std::os::windows::fs::symlink_dir(&out, site.join("ln")).is_err() || std::os::windows::fs::symlink_file(tmp.join("secret.html"), site.join("s.html")).is_err() {
        eprintln!("심볼릭 링크를 만들 수 없어 건너뜀");
        let _ = std::fs::remove_dir_all(&tmp);
        return;
    }
    assert_eq!(resolve(&folder, "/ln/leak.css", &none).map(|f| f.len), Err(StatusCode::NOT_FOUND));
    assert_eq!(resolve(&folder, "/s.html", &none).map(|f| f.len), Err(StatusCode::NOT_FOUND));
    // 링크로 연 html 은 닿는 파일의 폴더가 대상이 된다.
    let (linked, _) = folder_target(&file_url(&site.join("s.html")), &none).unwrap();
    assert_eq!(linked.root, std::fs::canonicalize(&tmp).unwrap());
    assert_eq!(linked.entry, "secret.html");
    let _ = std::fs::remove_dir_all(&tmp);
}
