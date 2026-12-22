//! Antigravity CLI(`agy`) 실행 파일 찾기 — 채팅 타일 · 사이드 채팅 띄우기(`server::chat_tile::launch` · `server::side_chat::prepare`)와 설치 감지
//! (`mcp::cli::list_ai_clis` 의 agy 행)가 같은 [`find`] 를 쓴다.
//! MCP 를 싣지 않아 MCP 어댑터 표(`mcp::cli::ADAPTERS` — 시작 때 등록 걷기)에는 넣지 않는다.

use std::path::PathBuf;

/// 오케스트레이션 agy 작업자(`orchestration::agy_acp`)가 채팅 타일 어댑터와 함께 쓰는 것 — 판 확인 · 경로 칸 표 · 세션 줄의 MCP 항목.
/// 오케스트레이션 코드는 사이드 채팅 · 채팅 타일 모듈을 이름으로 부르지 않는다(시험 `server::tests_side_chat::side_chat_stdin_only_human`) — 이 다리 하나로 지난다.
pub(crate) use crate::side_chat::agy::{aynx_entry, external_entry, tested, PATH_KEYS};

/// 스웜 판정형에서만 확인한 추가 범위. 공용 표는 작업자 · 조정자와 채팅에 그대로 쓴다.
pub(crate) fn reviewer_only(version: Option<&str>) -> bool {
    matches!(version.and_then(crate::side_chat::event::semver3), Some([1, 6, patch]) if patch >= 2)
}

/// PATH 의 `agy.exe` → 설치기 자리. 설치기가 PATH 에 더해도 이미 떠 있는 프로세스의 PATH 에는 없다.
pub(crate) fn find() -> Option<PathBuf> {
    find_in(std::env::var_os("PATH").as_deref(), installed_path())
}

fn find_in(path: Option<&std::ffi::OsStr>, installed: Option<PathBuf>) -> Option<PathBuf> {
    crate::orchestration::spawn::find_exe("agy", path).or_else(|| installed.filter(|p| p.is_file()))
}

/// 설치기가 두는 자리 — 아직 구현하지 않은 OS 는 `None`.
fn installed_path() -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let base = std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty())?;
        Some(PathBuf::from(base).join("agy").join("bin").join("agy.exe"))
    }
    #[cfg(not(windows))]
    {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::find_in;

    #[test]
    fn agy_reviewer_versions_do_not_change_the_shared_table() {
        for v in ["1.6.2", "1.6.12"] {
            assert!(super::reviewer_only(Some(v)));
            assert!(!super::tested(Some(v)));
        }
        for v in ["1.5.21", "1.5.30"] {
            assert!(super::tested(Some(v)));
        }
        for v in ["1.5.20", "1.6.0", "1.6.1", "1.6.2-rc", "1.7.0", "2.6.2", ""] {
            assert!(!super::reviewer_only(Some(v)) && !super::tested(Some(v)));
        }
        assert!(!super::reviewer_only(None));
    }

    #[test]
    fn agy_found_on_path_then_install_dir() {
        let tmp = std::env::temp_dir().join(format!("aynx-agy-cli-{}", std::process::id()));
        let on_path = tmp.join("path");
        let installed = tmp.join("bin");
        std::fs::create_dir_all(&on_path).unwrap();
        std::fs::create_dir_all(&installed).unwrap();
        let name = if cfg!(windows) { "agy.exe" } else { "agy" };
        let inst = installed.join(name);
        std::fs::write(&inst, b"").unwrap();
        // PATH 에 없으면 설치 자리 · 설치 자리 파일이 없으면 못 찾음
        assert_eq!(find_in(Some(on_path.as_os_str()), Some(inst.clone())), Some(inst.clone()));
        assert_eq!(find_in(None, Some(tmp.join("none.exe"))), None);
        let first = on_path.join(name);
        std::fs::write(&first, b"").unwrap();
        assert_eq!(find_in(Some(on_path.as_os_str()), Some(inst)), Some(first));
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
