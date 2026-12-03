//! SSH 프로젝트의 지침 파일 — 열린 대화형 타일의 연결만 빌린다. 새 접속 · 볼트 · 원격 홈의 전역 파일 · MCP 없음.

use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use russh_sftp::client::error::Error as SftpError;
use russh_sftp::client::SftpSession;
use russh_sftp::protocol::{FileAttributes, OpenFlags, StatusCode};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use super::*;
use crate::sftp::join_remote;
use crate::sftp_browser::common::{fail, home_of};
use crate::sftp_browser::pure::under_home;
use crate::sftp_browser::text::overwrite_remote;

const PROJECT_TIMEOUT: Duration = Duration::from_secs(20);
static REMOTE_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// 세션 서버의 op `ssh_find` 가 같은 판정을 쓴다.
pub(crate) fn tile_id<'a>(host: &str, sessions: impl Iterator<Item = (u32, &'a str, bool)>) -> Option<u32> {
    sessions.filter(|(_, alias, shell)| *shell && alias.eq_ignore_ascii_case(host))
        .map(|(id, _, _)| id).min()
}

async fn borrowed(host: &str) -> Option<u32> {
    crate::server::ssh_ops::find_tile(host).await
}

/// 첫 등록 순서를 보존한다.
pub(super) fn host_groups(projects: &[Project]) -> Vec<Vec<&Project>> {
    let mut groups: Vec<Vec<&Project>> = Vec::new();
    let mut indices = HashMap::new();
    for project in projects {
        let Some(host) = &project.host else { continue; };
        let index = *indices.entry(host.to_ascii_lowercase()).or_insert_with(|| {
            groups.push(Vec::new());
            groups.len() - 1
        });
        groups[index].push(project);
    }
    groups
}

fn no_connection_reason() -> String {
    tr!(ko: "이 호스트에 열린 SSH 연결이 없습니다 — 그 호스트의 타일을 열고 다시 확인하세요", en: "There is no open SSH connection to this host — open a tile for that host and refresh")
}

fn timed_out() -> String {
    tr!(ko: "원격 지침 작업이 20초 안에 끝나지 않았습니다 — 연결 상태를 확인하고 다시 시도하세요", en: "The remote instruction task did not finish within 20 seconds — check the connection and try again")
}

/// 프로젝트 하나를 대표하는 줄(루트 AGENTS.md) — 연결 · 폴더 문제로 파일을 볼 수 없을 때.
fn project_row(project: &Project, probe: Probe) -> InstructionFileEntry {
    entry(root_target(&project.id), project.path.clone(), project.host.clone(), probe)
}

pub(super) fn no_connection(project: &Project) -> InstructionFileEntry {
    project_row(project, Probe::Unavailable(no_connection_reason()))
}

/// 빌린 연결 — 잡고 있는 동안 원격 지침 작업은 하나씩만 돈다. 채널은 캐시 것이라 닫지 않는다.
struct Conn {
    _guard: tokio::sync::MutexGuard<'static, ()>,
    session: u32,
    sftp: Arc<SftpSession>,
    home: String,
}

async fn connect(app: &tauri::AppHandle, session: u32) -> Result<Conn, String> {
    tokio::time::timeout(PROJECT_TIMEOUT, async {
        let guard = REMOTE_LOCK.lock().await;
        let sftp = crate::sftp::sftp_of(app, session).await?;
        let home = home_of(session, &sftp).await?;
        Ok::<_, String>(Conn { _guard: guard, session, sftp, home })
    }).await.map_err(|_| timed_out())?
}

async fn connect_host(app: &tauri::AppHandle, project: &Project) -> Result<Conn, String> {
    let session = borrowed(project.host.as_deref().unwrap_or_default()).await.ok_or_else(no_connection_reason)?;
    connect(app, session).await
}

fn absent(error: &SftpError) -> bool {
    matches!(error, SftpError::Status(status) if status.status_code == StatusCode::NoSuchFile)
}

async fn metadata(conn: &Conn, path: &str) -> Result<Option<FileAttributes>, String> {
    match conn.sftp.metadata(path.to_owned()).await {
        Ok(meta) => Ok(Some(meta)),
        Err(e) if absent(&e) => Ok(None),
        Err(e) => Err(fail(conn.session, e, &tr!(ko: "{path} 을(를) 확인하지 못했습니다", en: "Could not inspect {path}")).await),
    }
}

async fn is_dir(conn: &Conn, path: &str) -> Result<bool, String> {
    Ok(metadata(conn, path).await?.is_some_and(|meta| meta.file_type().is_dir()))
}

async fn read_bytes(conn: &Conn, path: &str) -> Result<Option<Vec<u8>>, String> {
    let mut file = match conn.sftp.open(path.to_owned()).await {
        Ok(file) => file,
        Err(e) if absent(&e) => return Ok(None),
        Err(e) => return Err(fail(conn.session, e, &tr!(ko: "{path} 을(를) 읽지 못했습니다", en: "Could not read {path}")).await),
    };
    let mut bytes = Vec::new();
    let read = file.read_to_end(&mut bytes).await;
    let _ = file.close().await;
    read.map_err(io_error)?;
    Ok(Some(bytes))
}

/// 같은 폴더 임시 파일에 다 쓴 뒤 rename — 없는 파일을 처음 만들 때.
async fn create(conn: &Conn, target: &str, contents: &[u8]) -> Result<(), String> {
    let (dir, name) = target.rsplit_once('/').ok_or_else(folder_missing)?;
    let tmp = join_remote(if dir.is_empty() { "/" } else { dir }, &crate::text_file::save_temp_name(name));
    let what = tr!(ko: "{target} 을(를) 저장하지 못했습니다", en: "Could not save {target}");
    let mut file = match conn.sftp.open_with_flags(
        tmp.clone(), OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE,
    ).await {
        Ok(file) => file,
        Err(e) => return Err(fail(conn.session, e, &what).await),
    };
    let written = async {
        file.write_all(contents).await?;
        file.flush().await?;
        file.shutdown().await
    }.await;
    drop(file);
    if let Err(e) = written {
        let _ = conn.sftp.remove_file(tmp).await;
        return Err(format!("{what}: {e}"));
    }
    if let Err(e) = conn.sftp.rename(tmp.clone(), target.to_owned()).await {
        let _ = conn.sftp.remove_file(tmp).await;
        return Err(fail(conn.session, e, &what).await);
    }
    Ok(())
}

/// 프로젝트 루트 · 하위 폴더는 있어야 한다(만들지 않는다). 돌려주는 것은 (파일이 놓일 폴더, 파일 전체 경로).
async fn locate_remote(conn: &Conn, project: &Project, file: &str, subpath: Option<&str>) -> Result<(String, String), String> {
    let root = under_home(&conn.home, &project.path)?;
    if !is_dir(conn, &root).await? {
        return Err(folder_missing());
    }
    let base = match subpath {
        Some(subpath) => {
            let base = join_remote(&root, subpath);
            if !is_dir(conn, &base).await? {
                return Err(subfolder_missing());
            }
            base
        }
        None => root,
    };
    let path = join_remote(&base, file);
    Ok((base, path))
}

async fn list_project(conn: &Conn, project: &Project) -> Vec<InstructionFileEntry> {
    let root = match under_home(&conn.home, &project.path) {
        Ok(root) => root,
        Err(reason) => return vec![project_row(project, Probe::Unavailable(reason))],
    };
    match is_dir(conn, &root).await {
        Ok(true) => {}
        Ok(false) => return vec![project_row(project, Probe::Unavailable(folder_missing()))],
        Err(reason) => return vec![project_row(project, Probe::Error(reason))],
    }
    let mut out = Vec::new();
    for file in PROJECT_FILES {
        let path = join_remote(&root, file);
        let probe = match metadata(conn, &path).await {
            Ok(Some(meta)) if meta.file_type().is_file() => Probe::Ready(Some(meta.len())),
            Ok(Some(_)) => Probe::Error(not_a_file()),
            Ok(None) if file == PROJECT_FILES[0] => Probe::Missing,
            Ok(None) => continue,
            Err(reason) => Probe::Error(reason),
        };
        let shown = crate::git_repo::tilde_form(&path, Some(&conn.home));
        out.push(entry(file_target(&project.id, file), shown, project.host.clone(), probe));
    }
    out
}

/// 한 호스트의 프로젝트들 — 연결이 없거나 한 프로젝트가 실패해도 다른 줄을 가리지 않는다.
pub(super) async fn list_host_files(app: &tauri::AppHandle, projects: &[&Project]) -> Vec<InstructionFileEntry> {
    let Some(first) = projects.first() else { return Vec::new(); };
    let Some(session) = borrowed(first.host.as_deref().unwrap_or_default()).await else {
        return projects.iter().map(|project| no_connection(project)).collect();
    };
    let conn = match connect(app, session).await {
        Ok(conn) => conn,
        Err(reason) => return projects.iter().map(|project| project_row(project, Probe::Error(reason.clone()))).collect(),
    };
    let mut out = Vec::new();
    for project in projects {
        match tokio::time::timeout(PROJECT_TIMEOUT, list_project(&conn, project)).await {
            Ok(entries) => out.extend(entries),
            Err(_) => out.push(project_row(project, Probe::Error(timed_out()))),
        }
    }
    out
}

pub(super) async fn read_file(app: &tauri::AppHandle, target: InstructionTarget, project: &Project, file: &str, subpath: Option<&str>) -> Result<InstructionFileContent, String> {
    let conn = connect_host(app, project).await?;
    tokio::time::timeout(PROJECT_TIMEOUT, async {
        let (_, path) = locate_remote(&conn, project, file, subpath).await?;
        let bytes = read_bytes(&conn, &path).await?;
        let body = bytes.map(|bytes| String::from_utf8(bytes).map_err(|_| not_utf8())).transpose()?;
        Ok::<_, String>(InstructionFileContent {
            target, path: crate::git_repo::tilde_form(&path, Some(&conn.home)),
            exists: body.is_some(), body: body.unwrap_or_default(),
        })
    }).await.map_err(|_| timed_out())?
}

/// 읽고 → 새 본문을 계산하고 → 같은 자리에 쓴다. 저장 · 템플릿 넣기가 같은 문을 쓴다.
pub(super) async fn edit_file(app: &tauri::AppHandle, target: InstructionTarget, project: &Project, file: &'static str, subpath: Option<&str>,
    compose: impl FnOnce(Option<&[u8]>) -> Result<String, String> + Send) -> Result<InstructionFileContent, String> {
    let conn = connect_host(app, project).await?;
    tokio::time::timeout(PROJECT_TIMEOUT, async {
        let (base, path) = locate_remote(&conn, project, file, subpath).await?;
        let shown = crate::git_repo::tilde_form(&path, Some(&conn.home));
        let existing = read_bytes(&conn, &path).await?;
        let body = compose(existing.as_deref())?;
        if file == CLAUDE_DIR_FILE {
            let dir = join_remote(&base, ".claude");
            if metadata(&conn, &dir).await?.is_none() {
                if let Err(e) = conn.sftp.create_dir(dir.clone()).await {
                    return Err(fail(conn.session, e, &tr!(ko: "{dir} 을(를) 만들지 못했습니다", en: "Could not create {dir}")).await);
                }
            }
        }
        match metadata(&conn, &path).await? {
            Some(meta) if meta.file_type().is_dir() => return Err(not_a_file()),
            Some(meta) => overwrite_remote(Some(conn.session), &conn.sftp, &path, &meta, body.as_bytes(), &shown).await?,
            None => create(&conn, &path, body.as_bytes()).await?,
        }
        Ok::<_, String>(InstructionFileContent { target, path: shown, exists: true, body })
    }).await.map_err(|_| timed_out())?
}

pub(super) async fn delete_file(app: &tauri::AppHandle, project: &Project, file: &str, subpath: Option<&str>) -> Result<(), String> {
    let conn = connect_host(app, project).await?;
    tokio::time::timeout(PROJECT_TIMEOUT, async {
        let (_, path) = locate_remote(&conn, project, file, subpath).await?;
        match conn.sftp.remove_file(path.clone()).await {
            Err(e) if !absent(&e) => Err(fail(conn.session, e, &tr!(ko: "{path} 을(를) 지우지 못했습니다", en: "Could not delete {path}")).await),
            _ => Ok::<(), String>(()),
        }
    }).await.map_err(|_| timed_out())?
}

#[cfg(test)]
mod tests;
