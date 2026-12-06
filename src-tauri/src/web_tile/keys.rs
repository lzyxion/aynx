//! 페이지가 키보드를 쥔 동안의 앱 단축키 — 물리 키(스캔 코드)를 `KeyboardEvent.code` 이름으로 바꿔 조합 문자열을 만들고, 창마다
//! 프런트가 보낸 집합(`web_tile_keys`)에 있으면 페이지 대신 앱이 받는다(`hook.rs` 가 사건 `key` 로 넘긴다).
//!
//! 경고: 조합 꼴은 `src/lib/keybindings.ts` 의 `comboFromEvent` 와 글자 하나까지 같아야 한다 — 수식 순서 Ctrl → Alt → Shift, Meta 는
//! 보지 않음, 수식 키 단독은 조합이 아님. 어긋나면 그 키만 조용히 페이지로 간다.
//! 스캔 코드 표는 Chromium 의 `dom_code_data.inc`(Windows 열 — 확장 키는 `0xE0` 접두)를 따른다. 배열 · IME 와 상관없는 이름이다.

use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};

/// 창 하나가 보낼 수 있는 조합 수 — 앱 단축키는 백 개가 안 된다.
pub(crate) const MAX_COMBOS: usize = 512;
const MAX_LEN: usize = 64;

/// 스캔 코드(+확장 비트) → `KeyboardEvent.code`. 모르는 키는 `None`(페이지로 간다).
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn code_of(scan: u32, extended: bool) -> Option<&'static str> {
    if extended {
        return Some(match scan {
            0x1C => "NumpadEnter",
            0x1D => "ControlRight",
            0x35 => "NumpadDivide",
            0x37 => "PrintScreen",
            0x38 => "AltRight",
            0x45 => "NumLock",
            0x47 => "Home",
            0x48 => "ArrowUp",
            0x49 => "PageUp",
            0x4B => "ArrowLeft",
            0x4D => "ArrowRight",
            0x4F => "End",
            0x50 => "ArrowDown",
            0x51 => "PageDown",
            0x52 => "Insert",
            0x53 => "Delete",
            0x5B => "MetaLeft",
            0x5C => "MetaRight",
            0x5D => "ContextMenu",
            _ => return None,
        });
    }
    const DIGITS: [&str; 10] = ["Digit1", "Digit2", "Digit3", "Digit4", "Digit5", "Digit6", "Digit7", "Digit8", "Digit9", "Digit0"];
    const ROW_Q: [&str; 10] = ["KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP"];
    const ROW_A: [&str; 9] = ["KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK", "KeyL"];
    const ROW_Z: [&str; 7] = ["KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "KeyN", "KeyM"];
    const F1_10: [&str; 10] = ["F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10"];
    const F13_23: [&str; 11] = ["F13", "F14", "F15", "F16", "F17", "F18", "F19", "F20", "F21", "F22", "F23"];
    let at = |table: &[&'static str], first: u32| table.get((scan - first) as usize).copied();
    match scan {
        0x01 => Some("Escape"),
        0x02..=0x0B => at(&DIGITS, 0x02),
        0x0C => Some("Minus"),
        0x0D => Some("Equal"),
        0x0E => Some("Backspace"),
        0x0F => Some("Tab"),
        0x10..=0x19 => at(&ROW_Q, 0x10),
        0x1A => Some("BracketLeft"),
        0x1B => Some("BracketRight"),
        0x1C => Some("Enter"),
        0x1D => Some("ControlLeft"),
        0x1E..=0x26 => at(&ROW_A, 0x1E),
        0x27 => Some("Semicolon"),
        0x28 => Some("Quote"),
        0x29 => Some("Backquote"),
        0x2A => Some("ShiftLeft"),
        0x2B => Some("Backslash"),
        0x2C..=0x32 => at(&ROW_Z, 0x2C),
        0x33 => Some("Comma"),
        0x34 => Some("Period"),
        0x35 => Some("Slash"),
        0x36 => Some("ShiftRight"),
        0x37 => Some("NumpadMultiply"),
        0x38 => Some("AltLeft"),
        0x39 => Some("Space"),
        0x3A => Some("CapsLock"),
        0x3B..=0x44 => at(&F1_10, 0x3B),
        0x45 => Some("Pause"),
        0x46 => Some("ScrollLock"),
        0x47 => Some("Numpad7"),
        0x48 => Some("Numpad8"),
        0x49 => Some("Numpad9"),
        0x4A => Some("NumpadSubtract"),
        0x4B => Some("Numpad4"),
        0x4C => Some("Numpad5"),
        0x4D => Some("Numpad6"),
        0x4E => Some("NumpadAdd"),
        0x4F => Some("Numpad1"),
        0x50 => Some("Numpad2"),
        0x51 => Some("Numpad3"),
        0x52 => Some("Numpad0"),
        0x53 => Some("NumpadDecimal"),
        0x56 => Some("IntlBackslash"),
        0x57 => Some("F11"),
        0x58 => Some("F12"),
        0x59 => Some("NumpadEqual"),
        0x64..=0x6E => at(&F13_23, 0x64),
        0x76 => Some("F24"),
        _ => None,
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
fn is_modifier(code: &str) -> bool {
    matches!(code, "ControlLeft" | "ControlRight" | "ShiftLeft" | "ShiftRight" | "AltLeft" | "AltRight" | "MetaLeft" | "MetaRight")
}

#[derive(Debug, Clone, Copy, Default)]
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) struct Mods {
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
}

/// `comboFromEvent` 와 같은 꼴. 수식 키만 눌렸으면 `None`.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn combo(mods: Mods, code: &str) -> Option<String> {
    if is_modifier(code) {
        return None;
    }
    let mut s = String::with_capacity(code.len() + 15);
    for (on, name) in [(mods.ctrl, "Ctrl+"), (mods.alt, "Alt+"), (mods.shift, "Shift+")] {
        if on {
            s.push_str(name);
        }
    }
    s.push_str(code);
    Some(s)
}

fn well_formed(combo: &str) -> bool {
    !combo.is_empty() && combo.len() <= MAX_LEN && combo.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'+')
}

/// 프런트가 보낸 목록 → 집합. 꼴이 이상한 조합은 버린다(만든 조합과 맞을 수 없다) · 너무 많으면 거절.
pub(crate) fn checked(combos: Vec<String>) -> Result<HashSet<String>, ()> {
    if combos.len() > MAX_COMBOS {
        return Err(());
    }
    Ok(combos.into_iter().filter(|c| well_formed(c)).collect())
}

/// 창 라벨 → 가로챌 조합. 명령(tokio 일꾼)과 처리기(UI 스레드)가 함께 본다.
static SETS: LazyLock<Mutex<HashMap<String, HashSet<String>>>> = LazyLock::new(Default::default);

pub(crate) fn set_window(label: &str, set: HashSet<String>) {
    if let Ok(mut m) = SETS.lock() {
        if set.is_empty() {
            m.remove(label);
        } else {
            m.insert(label.to_string(), set);
        }
    }
}

#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn takes(label: &str, combo: &str) -> bool {
    SETS.lock().is_ok_and(|m| m.get(label).is_some_and(|s| s.contains(combo)))
}

pub(crate) fn forget(label: &str) {
    if let Ok(mut m) = SETS.lock() {
        m.remove(label);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scan_codes_name_the_physical_keys() {
        for (scan, ext, code) in [
            (0x01, false, "Escape"),
            (0x02, false, "Digit1"),
            (0x0B, false, "Digit0"),
            (0x0F, false, "Tab"),
            (0x10, false, "KeyQ"),
            (0x19, false, "KeyP"),
            (0x1E, false, "KeyA"),
            (0x26, false, "KeyL"),
            (0x2C, false, "KeyZ"),
            (0x32, false, "KeyM"),
            (0x1A, false, "BracketLeft"),
            (0x1B, false, "BracketRight"),
            (0x27, false, "Semicolon"),
            (0x29, false, "Backquote"),
            (0x2B, false, "Backslash"),
            (0x33, false, "Comma"),
            (0x34, false, "Period"),
            (0x35, false, "Slash"),
            (0x3B, false, "F1"),
            (0x44, false, "F10"),
            (0x57, false, "F11"),
            (0x58, false, "F12"),
            (0x64, false, "F13"),
            (0x6E, false, "F23"),
            (0x76, false, "F24"),
            (0x1C, false, "Enter"),
            (0x1C, true, "NumpadEnter"),
            (0x35, true, "NumpadDivide"),
            (0x4B, false, "Numpad4"),
            (0x4B, true, "ArrowLeft"),
            (0x4D, true, "ArrowRight"),
            (0x48, true, "ArrowUp"),
            (0x50, true, "ArrowDown"),
            (0x49, true, "PageUp"),
            (0x51, true, "PageDown"),
            (0x53, true, "Delete"),
            (0x53, false, "NumpadDecimal"),
            (0x45, false, "Pause"),
            (0x45, true, "NumLock"),
            (0x1D, false, "ControlLeft"),
            (0x1D, true, "ControlRight"),
            (0x38, true, "AltRight"),
        ] {
            assert_eq!(code_of(scan, ext), Some(code), "{scan:#x} ext={ext}");
        }
        assert_eq!(code_of(0x00, false), None);
        assert_eq!(code_of(0x7F, false), None);
        assert_eq!(code_of(0x10, true), None, "확장 비트가 붙은 글자 키는 없다");
    }

    #[test]
    fn every_letter_and_digit_has_exactly_one_scan_code() {
        let names: Vec<&str> = (0..0x80).filter_map(|s| code_of(s, false)).collect();
        for c in 'A'..='Z' {
            let want = format!("Key{c}");
            assert_eq!(names.iter().filter(|n| **n == want).count(), 1, "{want}");
        }
        for d in 0..=9 {
            let want = format!("Digit{d}");
            assert_eq!(names.iter().filter(|n| **n == want).count(), 1, "{want}");
        }
    }

    #[test]
    fn combo_orders_modifiers_like_the_frontend() {
        let m = |ctrl, alt, shift| Mods { ctrl, alt, shift };
        assert_eq!(combo(m(true, true, true), "ArrowLeft").as_deref(), Some("Ctrl+Alt+Shift+ArrowLeft"));
        assert_eq!(combo(m(true, false, true), "KeyP").as_deref(), Some("Ctrl+Shift+KeyP"));
        assert_eq!(combo(m(false, true, true), "ArrowUp").as_deref(), Some("Alt+Shift+ArrowUp"));
        assert_eq!(combo(m(false, true, false), "Digit1").as_deref(), Some("Alt+Digit1"));
        assert_eq!(combo(m(false, false, false), "F12").as_deref(), Some("F12"));
        assert_eq!(combo(m(false, false, true), "F3").as_deref(), Some("Shift+F3"));
        for modifier in ["ControlLeft", "ControlRight", "ShiftLeft", "ShiftRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight"] {
            assert_eq!(combo(m(true, true, true), modifier), None, "{modifier}");
        }
    }

    #[test]
    fn checked_drops_malformed_combos_and_caps_the_count() {
        let set = checked(vec!["Ctrl+KeyL".into(), "F12".into(), "Ctrl+Shift+ö".into(), String::new(), "a b".into()]).unwrap();
        assert_eq!(set, HashSet::from(["Ctrl+KeyL".to_string(), "F12".to_string()]));
        assert!(checked(vec!["x".repeat(MAX_LEN + 1)]).unwrap().is_empty());
        assert!(checked(vec!["F1".into(); MAX_COMBOS]).is_ok());
        assert!(checked(vec!["F1".into(); MAX_COMBOS + 1]).is_err());
    }

    #[test]
    fn sets_are_per_window_and_forgotten() {
        let (a, b) = ("keys-test-a", "keys-test-b");
        set_window(a, HashSet::from(["Ctrl+KeyL".to_string()]));
        set_window(b, HashSet::from(["F12".to_string()]));
        assert!(takes(a, "Ctrl+KeyL"));
        assert!(!takes(a, "F12"));
        assert!(takes(b, "F12"));
        assert!(!takes("keys-test-none", "Ctrl+KeyL"));
        set_window(b, HashSet::new());
        assert!(!takes(b, "F12"), "빈 집합 = 가로채지 않음");
        forget(a);
        assert!(!takes(a, "Ctrl+KeyL"));
    }
}
