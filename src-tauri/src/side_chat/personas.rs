//! 사이드 채팅 캐릭터 — 권한은 채팅에만 있다. 읽기는 기본 캐릭터를 만들지 않는다.
//! 창끼리의 읽기 → 수정 → 쓰기는 파일 잠금 하나로 묶고, 읽기 전용 조회는 원자 교체에 기댄다.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Emitter;

use crate::i18n::tr;
use crate::orchestration::config::{effort_ok, model_ok, new_role_id, RoleCli, NAME_MAX};

const FILE_NAME: &str = "assistant-personas.toml";
const CHANGED: &str = "side-chat-personas-changed";
const MAX_PERSONAS: usize = 32;
const ROLE_MAX: usize = 32;
const PERSONA_BYTES: usize = 8192;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Persona {
    pub id: String,
    pub name: String,
    pub icon: String,
    #[serde(default)]
    pub role_tag: String,
    pub cli: RoleCli,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub effort: String,
    #[serde(default)]
    pub persona: String,
    #[serde(default)]
    pub default_assistant: bool,
}

/// id가 없으면 새로 만들고, 있으면 그 캐릭터만 고친다.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct PersonaInput {
    id: Option<String>,
    name: String,
    icon: String,
    #[serde(default)]
    role_tag: String,
    cli: RoleCli,
    #[serde(default)]
    model: String,
    #[serde(default)]
    effort: String,
    #[serde(default)]
    persona: String,
    #[serde(default)]
    default_assistant: bool,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SeedPersonaInput {
    assistant: String,
    reviewer: String,
}

pub(super) fn id_ok(id: &str) -> bool {
    id.len() == 10
        && id.starts_with("p-")
        && id[2..]
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn icon_ok(icon: &str) -> bool {
    if let Some(id) = icon.strip_prefix("user:") {
        return crate::app_icon::user::is_user_id(&format!("user-{id}"));
    }
    icon == "codex" || (!icon.starts_with("user-") && crate::app_icon::normalize(Some(icon)) == icon)
}

fn validate(p: &mut Persona) -> Result<(), String> {
    if p.name.chars().any(char::is_control) || !(1..=NAME_MAX).contains(&p.name.trim().chars().count()) {
        return Err(
            tr!(ko: "캐릭터 이름은 제어 문자 없이 1~40자로 입력하세요.", en: "Enter a name of 1–40 characters without control characters."),
        );
    }
    if p.role_tag.chars().any(char::is_control) || p.role_tag.trim().chars().count() > ROLE_MAX {
        return Err(
            tr!(ko: "역할은 제어 문자 없이 32자 이내로 입력하세요.", en: "Use up to 32 characters for the role, without control characters."),
        );
    }
    p.name = p.name.trim().to_owned();
    p.role_tag = p.role_tag.trim().to_owned();
    p.icon = p.icon.trim().to_owned();
    p.model = p.model.trim().to_owned();
    p.effort = p.effort.trim().to_owned();
    if !icon_ok(&p.icon) {
        return Err(tr!(ko: "캐릭터 아이콘이 올바르지 않습니다.", en: "Invalid character icon."));
    }
    if !model_ok(&p.model) || !effort_ok(&p.effort) {
        return Err(
            tr!(ko: "모델 또는 CLI별 강도가 올바르지 않습니다.", en: "Invalid model or effort for this CLI."),
        );
    }
    if p.persona.len() > PERSONA_BYTES || p.persona.contains('\0') {
        return Err(
            tr!(ko: "캐릭터 지침은 8 KiB까지이며 NUL을 넣을 수 없습니다.", en: "Character instructions can contain up to 8 KiB and no NUL characters."),
        );
    }
    Ok(())
}

fn path() -> Result<PathBuf, String> {
    crate::instance::config_root()
        .map(|root| root.join(FILE_NAME))
        .ok_or_else(|| tr!(ko: "설정 폴더를 찾을 수 없습니다.", en: "Cannot find the settings folder."))
}

fn read(path: &Path) -> Result<Vec<Persona>, String> {
    #[derive(Deserialize)]
    struct FileRaw {
        #[serde(default)]
        persona: Vec<toml::Value>,
    }
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => {
            return Err(tr!(ko: "캐릭터 파일 읽기 실패: {e}", en: "Cannot read the character file: {e}"))
        }
    };
    let file: FileRaw = toml::from_str(&text)
        .map_err(|e| tr!(ko: "캐릭터 파일 해석 실패: {e}", en: "Cannot parse the character file: {e}"))?;
    let mut list = Vec::<Persona>::new();
    // 손으로 편집한 파일도 첫 유효한 id · 멘션 이름 · 기본 표시만 쓴다.
    for entry in file.persona {
        let Ok(mut p) = entry.try_into::<Persona>() else {
            continue;
        };
        if !id_ok(&p.id)
            || validate(&mut p).is_err()
            || list
                .iter()
                .any(|a| a.id == p.id || a.name.to_lowercase() == p.name.to_lowercase())
        {
            continue;
        }
        p.default_assistant &= !list.iter().any(|a| a.default_assistant);
        list.push(p);
        if list.len() == MAX_PERSONAS {
            break;
        }
    }
    Ok(list)
}

#[cfg(test)]
pub(crate) static TEST_FILE: std::sync::Mutex<Option<PathBuf>> = std::sync::Mutex::new(None);

pub(crate) fn load_personas() -> Result<Vec<Persona>, String> {
    #[cfg(test)]
    if let Some(path) = TEST_FILE.lock().unwrap().as_ref() {
        return read(path);
    }
    read(&path()?)
}

/// 채팅에서 저장한 id를 풀 때 쓴다. 지워진 캐릭터는 다른 캐릭터로 대체하지 않는다.
pub(crate) fn find_persona(id: &str) -> Option<Persona> {
    load_personas().ok()?.into_iter().find(|p| p.id == id)
}

fn upsert(list: &mut Vec<Persona>, input: PersonaInput) -> Result<Persona, String> {
    let index = match &input.id {
        Some(id) => list.iter().position(|p| &p.id == id)
            .ok_or_else(|| tr!(ko: "캐릭터를 찾을 수 없습니다. 목록을 다시 읽으세요.", en: "Character not found. Reload the list."))?,
        None if list.len() >= MAX_PERSONAS => return Err(tr!(ko: "캐릭터는 32명까지 만들 수 있습니다.", en: "You can create up to 32 characters.")),
        None => list.len(),
    };
    let id = input.id.unwrap_or_else(|| loop {
        let id = format!("p-{}", &new_role_id(&[])[2..]);
        if !list.iter().any(|p| p.id == id) {
            break id;
        }
    });
    let mut p = Persona {
        id,
        name: input.name,
        icon: input.icon,
        role_tag: input.role_tag,
        cli: input.cli,
        model: input.model,
        effort: input.effort,
        persona: input.persona,
        default_assistant: input.default_assistant,
    };
    validate(&mut p)?;
    let key = p.name.to_lowercase();
    if list.iter().any(|a| a.id != p.id && a.name.to_lowercase() == key) {
        return Err(
            tr!(ko: "이미 사용 중인 캐릭터 이름입니다.", en: "This character name is already in use."),
        );
    }
    if p.default_assistant {
        for other in list.iter_mut() {
            other.default_assistant = false;
        }
    }
    if index == list.len() {
        list.push(p.clone());
    } else {
        list[index] = p.clone();
    }
    Ok(p)
}

fn update<T>(path: &Path, edit: impl FnOnce(&mut Vec<Persona>) -> Result<T, String>) -> Result<T, String> {
    #[derive(Serialize)]
    struct FileOut<'a> {
        persona: &'a [Persona],
    }
    crate::worktree::with_file_lock(path, || {
        let mut list = read(path)?;
        let result = edit(&mut list)?;
        let body = toml::to_string(&FileOut { persona: &list })
            .map_err(|e| tr!(ko: "캐릭터 파일 직렬화 실패: {e}", en: "Cannot serialize characters: {e}"))?;
        crate::fs_atomic::write_atomic(path, body.as_bytes())
            .map_err(|e| tr!(ko: "캐릭터 파일 저장 실패: {e}", en: "Cannot save the character file: {e}"))?;
        Ok(result)
    })
}

fn seed(
    list: &mut Vec<Persona>,
    names: SeedPersonaInput,
    installed: impl Fn(RoleCli) -> bool,
) -> Result<Vec<Persona>, String> {
    if !list.is_empty() {
        return Err(crate::errors::with_reason(
            crate::errors::ALREADY_HAS_PERSONAS,
            tr!(ko: "캐릭터가 이미 있습니다.", en: "Characters already exist."),
        ));
    }
    let clis = [RoleCli::Claude, RoleCli::Codex, RoleCli::Agy]
        .into_iter()
        .filter(|cli| installed(*cli));
    for (cli, name) in clis.zip([names.assistant, names.reviewer]) {
        let input = PersonaInput {
            id: None,
            name,
            icon: if cli == RoleCli::Agy {
                "gemini"
            } else {
                cli.as_str()
            }
            .into(),
            role_tag: String::new(),
            cli,
            model: String::new(),
            effort: String::new(),
            persona: String::new(),
            default_assistant: list.is_empty(),
        };
        upsert(list, input)?;
    }
    if list.is_empty() {
        return Err(
            tr!(ko: "PATH에서 claude, codex, agy를 찾을 수 없습니다.", en: "No supported CLI (claude, codex or agy) was found on PATH."),
        );
    }
    Ok(list.clone())
}

fn task_error(e: tauri::Error) -> String {
    tr!(ko: "캐릭터 작업 실패: {e}", en: "Character operation failed: {e}")
}

#[tauri::command]
pub async fn side_chat_personas_list() -> Result<Vec<Persona>, String> {
    tauri::async_runtime::spawn_blocking(load_personas)
        .await
        .map_err(task_error)?
}

#[tauri::command]
pub async fn side_chat_persona_set(app: tauri::AppHandle, input: PersonaInput) -> Result<Persona, String> {
    let saved = tauri::async_runtime::spawn_blocking(move || update(&path()?, |list| upsert(list, input)))
        .await
        .map_err(task_error)??;
    let _ = app.emit(CHANGED, ());
    Ok(saved)
}

#[tauri::command]
pub async fn side_chat_persona_remove(app: tauri::AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        update(&path()?, |list| {
            list.retain(|p| p.id != id);
            Ok(())
        })
    })
    .await
    .map_err(task_error)??;
    let _ = app.emit(CHANGED, ());
    Ok(())
}

#[tauri::command]
pub async fn side_chat_personas_seed(
    app: tauri::AppHandle,
    names: SeedPersonaInput,
) -> Result<Vec<Persona>, String> {
    let seeded = tauri::async_runtime::spawn_blocking(move || {
        let env_path = std::env::var_os("PATH");
        update(&path()?, |list| {
            seed(list, names, |cli| {
                crate::orchestration::spawn::find_exe(cli.as_str(), env_path.as_deref()).is_some()
            })
        })
    })
    .await
    .map_err(task_error)??;
    let _ = app.emit(CHANGED, ());
    Ok(seeded)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn input(name: &str) -> PersonaInput {
        serde_json::from_value(json!({"name":name, "cli":"claude", "icon":"claude"})).unwrap()
    }

    #[test]
    fn validation() {
        let mut list = Vec::new();
        let mut valid = input(&format!(" {} ", "한".repeat(40)));
        valid.role_tag = format!(" {} ", "🧑".repeat(32));
        valid.persona = "한".repeat(2730) + "ab";
        valid.model = " opus ".into();
        valid.effort = "max".into();
        let p = upsert(&mut list, valid).unwrap();
        assert_eq!(p.name.chars().count(), 40);
        assert_eq!(p.role_tag.chars().count(), 32);
        assert_eq!(p.model, "opus");
        assert!(id_ok(&p.id));
        for id in ["p-123ABCde", "a-12345678", "p-1234567", "p-1234567g"] {
            assert!(!id_ok(id));
        }
        for name in [" ", "a\n", "x\u{0085}y", &"a".repeat(41)] {
            assert!(upsert(&mut list, input(name)).is_err());
        }
        for bad in [
            PersonaInput {
                role_tag: "x".repeat(33),
                ..input("a")
            },
            PersonaInput {
                role_tag: "\t".into(),
                ..input("a")
            },
            PersonaInput {
                model: "bad model".into(),
                ..input("a")
            },
            PersonaInput {
                effort: "high --flag".into(),
                ..input("a")
            },
            PersonaInput {
                persona: "한".repeat(2731),
                ..input("a")
            },
            PersonaInput {
                persona: "a\0".into(),
                ..input("a")
            },
            PersonaInput {
                id: Some("p-12345678".into()),
                ..input("a")
            },
        ] {
            assert!(upsert(&mut list, bad).is_err());
        }
        assert_eq!(list, [p]);
        let codex = PersonaInput { cli: RoleCli::Codex, effort: "ultra".into(), ..input("b") };
        assert_eq!(upsert(&mut list, codex).unwrap().effort, "ultra");
    }

    #[test]
    fn icons() {
        for icon in ["gpt", "claude", "gemini", "grok", "codex", "user:0123456789ab"] {
            assert!(icon_ok(icon));
        }
        for icon in [
            "agy",
            "",
            "user-0123456789ab",
            "user:0123456789AB",
            "user:abc",
            "../gpt",
        ] {
            assert!(!icon_ok(icon));
        }
    }

    #[test]
    fn unique_mentions_and_single_default() {
        let mut list = Vec::new();
        let make_default = |name| PersonaInput {
            default_assistant: true,
            ..input(name)
        };
        let first = upsert(&mut list, make_default("Alpha")).unwrap();
        assert!(upsert(&mut list, make_default(" ALPHA ")).is_err());
        assert!(list[0].default_assistant);
        upsert(&mut list, make_default("Beta")).unwrap();
        assert!(!list[0].default_assistant && list[1].default_assistant);
        for n in 2..MAX_PERSONAS {
            upsert(&mut list, input(&n.to_string())).unwrap();
        }
        assert!(upsert(&mut list, input("extra")).is_err());
        upsert(
            &mut list,
            PersonaInput {
                id: Some(first.id),
                ..make_default("alpha")
            },
        )
        .unwrap();
        assert!(list[0].default_assistant && !list[1].default_assistant);
        assert_eq!(list.len(), MAX_PERSONAS);
    }

    #[test]
    fn persona_has_no_permission() {
        let mut value = json!({"id":"p-12345678","name":"A","icon":"codex","cli":"codex",
            "permission":"full","delegation":true,"allowedCommands":["foo"]});
        let p: Persona = serde_json::from_value(value.clone()).unwrap();
        assert_eq!(
            serde_json::to_value(p).unwrap(),
            json!({
                "id":"p-12345678","name":"A","icon":"codex","cli":"codex","roleTag":"",
                "model":"","effort":"","persona":"","defaultAssistant":false
            })
        );
        value.as_object_mut().unwrap().remove("id");
        assert!(serde_json::from_value::<PersonaInput>(value).is_err());
    }

    #[test]
    fn seed_uses_only_installed_clis() {
        let names = || SeedPersonaInput {
            assistant: "총괄".into(),
            reviewer: "리뷰어".into(),
        };
        let mut list = Vec::new();
        assert!(seed(&mut list, names(), |_| false).is_err());
        let one = seed(&mut list, names(), |cli| cli == RoleCli::Agy).unwrap();
        assert_eq!(one.len(), 1);
        assert_eq!(one[0].icon, "gemini");
        assert!(one[0].default_assistant);
        assert!(seed(&mut list, names(), |_| true)
            .unwrap_err()
            .starts_with("[already-has-personas]"));
        let two = seed(&mut Vec::new(), names(), |_| true).unwrap();
        assert_eq!(two.len(), 2);
        assert_eq!((two[0].cli, two[1].cli), (RoleCli::Claude, RoleCli::Codex));
        assert!(two[0].default_assistant && !two[1].default_assistant);
    }

    #[test]
    fn roundtrip_and_hand_edits() {
        let root = std::env::temp_dir().join(format!("aynx-personas-{}", new_role_id(&[])));
        let path = root.join(FILE_NAME);
        assert!(read(&path).unwrap().is_empty());
        let saved = update(&path, |list| {
            upsert(
                list,
                PersonaInput {
                    role_tag: "총괄".into(),
                    persona: "one\ntwo".into(),
                    default_assistant: true,
                    ..input("A")
                },
            )
        })
        .unwrap();
        assert_eq!(read(&path).unwrap(), std::slice::from_ref(&saved));
        let body = std::fs::read_to_string(&path).unwrap();
        std::fs::write(
            &path,
            format!("{body}\n{body}\n{}", body.replace(&saved.id, "invalid")),
        )
        .unwrap();
        assert_eq!(read(&path).unwrap(), [saved]);
        update(&path, |list| {
            list.clear();
            Ok(())
        })
        .unwrap();
        assert!(read(&path).unwrap().is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }
}
