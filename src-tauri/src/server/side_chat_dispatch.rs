//! 방의 전송 카드 전용. 대상 · 글은 서버가 확정한 카드에서만 온다.
use super::messenger_bridge::{logic, Env, RealEnv, ENTER_DELAY};
use crate::side_chat::room::LinkedTileKind;

pub(super) fn validate_prompt(kind: LinkedTileKind, text: &str) -> Result<(), String> {
    if text.trim().is_empty()
        || text.chars().count() > 8192
        || text.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\t'))
        || (kind == LinkedTileKind::Chat && logic::slash_text(text))
    {
        return Err("[invalid-prompt]".into());
    }
    Ok(())
}

pub(super) fn dispatch_ai_terminal(stream: &str, text: &str) -> Result<(), String> {
    validate_prompt(LinkedTileKind::Terminal, text)?;
    let (id, epoch) = RealEnv.local(stream).ok_or("[dispatch-unsupported-tile]")?;
    let agent = crate::agent_state::get(stream).ok_or("[dispatch-unsupported-tile]")?;
    // Finished 에는 사람이 끊은 턴도 있다. 메인의 실제 stop 이 있어야 한다.
    if agent.last_event != Some("stop") {
        return Err("[dispatch-not-ready]".into());
    }
    logic::gate(true, &RealEnv.tile(stream)).map_err(|_| "[dispatch-not-ready]")?;
    if !crate::agent_state::claim_dispatch(stream, agent.seq) {
        return Err("[dispatch-not-ready]".into());
    }
    let write = |bytes: &[u8]| -> Result<(), String> {
        if RealEnv.local(stream) != Some((id, epoch))
            || !crate::agent_state::get(stream).is_some_and(|a| a.seq == agent.seq && a.last_event == Some("stop"))
        {
            return Err("[dispatch-not-ready]".into());
        }
        crate::pty::write_blocking(id, bytes).map_err(|_| "[dispatch-failed]".into())
    };
    write(&logic::paste_bytes(text))?;
    std::thread::sleep(ENTER_DELAY);
    write(b"\r")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_bounded_prompts_reach_dispatch() {
        use LinkedTileKind::{Chat, Terminal};
        for kind in [Chat, Terminal] {
            for bad in ["", "  ", "\r", "a\0b", "a\u{9b}b", "a\x1b[201~", "x\ry", &"a".repeat(8193)] {
                assert!(validate_prompt(kind, bad).is_err());
            }
            assert!(validate_prompt(kind, &"한".repeat(8192)).is_ok());
        }
        assert!(validate_prompt(Chat, "  /goal").is_err());
        assert_eq!(
            dispatch_ai_terminal("no-such-terminal", "hello").unwrap_err(),
            "[dispatch-unsupported-tile]"
        );
        assert_eq!(logic::paste_bytes("a\nb"), b"\x1b[200~a\rb\x1b[201~");
    }
}
