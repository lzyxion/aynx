//! 에이전트 autorun 한 문 — aynx 이 띄우는 에이전트 명령(AI 타일 · 셸 메뉴 · 프로젝트 시작 화면 · 재개/포크)이 전부 지나는 곳.

/// 타일이 자동 실행할 명령. 추가 인자를 먼저 놓아야 뒤따르는 장식이 사용자가 정한 `--remote` 등을 본다.
/// 붙일 수 없는 장식은 그것만 빠진다(띄우기를 막지 않는다). SSH 의 에이전트 줄은 이 문을 지나지 않는다.
#[tauri::command]
pub async fn agent_autorun_command(
    command: String,
    shell: Option<String>,
    cwd: Option<String>,
    inject_mcp_token: Option<bool>,
    stream_id: Option<String>,
) -> Result<String, String> {
    // 감싸개가 있는 로컬 셸 타일이면 셸 통합의 감싸개가 같은 장식을 붙인다 — 여기서 또 붙이면 두 번이 된다.
    let probe = (command.clone(), shell.clone(), stream_id.clone());
    let wrapped = tauri::async_runtime::spawn_blocking(move || {
        crate::agent_tile::wrapper_decorates(&probe.0, probe.1.as_deref(), probe.2.as_deref())
    })
    .await
    .unwrap_or(false);
    if wrapped {
        return Ok(command);
    }
    // 터미널 모양에 MCP 를 싣지 않는 에이전트(agy)는 요청이 토큰을 달라 해도 타일 토큰을 뽑지 않는다.
    let inject_mcp_token = inject_mcp_token.unwrap_or(false) && mcp_line(&command);
    // 토큰은 Rust 안에서만 복제한다. 타일은 조정자 자리가 되지 못하므로 오케스트레이션 도구의 미리 허용은 없다.
    let sessions = if inject_mcp_token {
        crate::server::ai_proxy::sessions_server_for(stream_id.as_deref()).await
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let command = crate::agent_args::apply_configured(&command, shell.as_deref());
        let command = crate::agent_mcp::apply_configured(
            &command,
            shell.as_deref(),
            cwd.as_deref(),
            inject_mcp_token,
            sessions.as_ref(),
            stream_id.as_deref(),
        );
        if shell.as_deref().is_some_and(|s| s.starts_with("wsl:")) {
            return command;
        }
        let command = crate::codex_launch::codex_line(&command, crate::settings::codex_no_daemon()).unwrap_or(command);
        crate::codex_launch::codex_line_with_env(&command, shell.as_deref(), crate::codex_launch::codex_launch_env().as_ref())
            .unwrap_or(command)
    })
    .await
    .map_err(|e| e.to_string())
}

/// 에이전트가 아닌 줄은 예전대로 둔다 — 아는 에이전트 가운데 MCP 를 싣지 않는 것만 `false`.
fn mcp_line(command: &str) -> bool {
    crate::agent_args::agent_of_line(command).is_none_or(|(id, _)| crate::agent_args::mcp_agent(id))
}

#[cfg(test)]
mod tests {
    use super::mcp_line;

    const U: &str = "11111111-2222-4333-8444-555555555555";

    /// agy 줄은 감싸개 · MCP · 권한 훅 · codex 장식이 모두 빈 걸음이고 `[ai.args].agy` 만 끝에 붙는다 — 설정 파일 대신 같은 함수에 값을 준다.
    #[test]
    fn agy_lines_get_only_their_extra_args() {
        let sessions = crate::agent_mcp::SessionsServer::running(true, 41234, "tok-secret", true);
        for line in ["agy".to_string(), format!("agy --conversation {U}")] {
            assert!(!mcp_line(&line), "{line}");
            assert!(!crate::agent_tile::wrapper_decorates(&line, Some("pwsh"), Some("s-1")));
            for extra in [None, Some("--model gemini-3-pro --mode plan")] {
                let words = extra.map(|e| crate::agent_args::parse_args(e).unwrap()).unwrap_or_default();
                let with_args = crate::agent_args::with_tokens(&line, Some("pwsh"), &words);
                for inject in [false, true] {
                    let out = crate::agent_mcp::apply_configured(
                        &with_args,
                        Some("pwsh"),
                        Some("C:/w"),
                        inject,
                        sessions.as_ref(),
                        Some("s-1"),
                    );
                    assert!(crate::codex_launch::codex_line(&out, true).is_none());
                    let want = match extra {
                        Some(e) => format!("{line} {e}"),
                        None => line.clone(),
                    };
                    assert_eq!(out, want, "inject {inject}");
                    for bad in ["--mcp", "--settings", "tok-secret", "mcp_servers", "aynx"] {
                        assert!(!out.contains(bad), "{bad}: {out}");
                    }
                }
            }
        }
        assert!(mcp_line("claude") && mcp_line("codex resume x") && mcp_line("pwsh"));
    }
}
