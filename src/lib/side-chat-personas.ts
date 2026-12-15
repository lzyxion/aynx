/** 권한 없는 사이드 채팅 캐릭터. 저장 형식과 검사는 side_chat/personas.rs와 맞춘다. */
import type { Key } from "$lib/i18n/keys";
import { invoke } from "$lib/ipc";
import { effortOk, modelOk, type RoleCli } from "$lib/orchestration/config";
import { ARTIST_ICONS, cliDefaultIcon } from "$lib/orchestration/artist-form";

export { iconAfterCliChange, profileIconChoices as personaIconChoices } from "$lib/orchestration/artist-form";

export interface PersonaProfile {
  id: string;
  name: string;
  icon: string;
  roleTag: string;
  cli: RoleCli;
  model: string;
  effort: string;
  persona: string;
  defaultAssistant: boolean;
}

export type PersonaInput = Omit<PersonaProfile, "id"> & { id?: string };
export const PERSONAS_MAX = 32;

export function blankPersona(): PersonaInput {
  return {
    name: "", icon: cliDefaultIcon("claude"), roleTag: "", cli: "claude",
    model: "", effort: "", persona: "", defaultAssistant: false,
  };
}

const CONTROL = /[\x00-\x1f\x7f-\x9f]/;

export function personaFormError(form: PersonaInput, list: readonly PersonaProfile[] = []): Key | null {
  const name = form.name.trim();
  if (!name || [...name].length > 40 || CONTROL.test(form.name)) return "settings.personas.error.name";
  if (list.some((p) => p.id !== form.id && p.name.toLowerCase() === name.toLowerCase())) return "settings.personas.error.duplicate";
  if ([...form.roleTag.trim()].length > 32 || CONTROL.test(form.roleTag)) return "settings.personas.error.role";
  const icon = form.icon.trim();
  if (!ARTIST_ICONS.some((id) => id === icon) && !/^user:[a-f0-9]{12}$/.test(icon)) return "settings.personas.error.icon";
  if (!modelOk(form.model.trim()) || !effortOk(form.cli, form.effort.trim())) return "settings.personas.error.model";
  if (form.persona.includes("\0") || new TextEncoder().encode(form.persona).length > 8192) return "settings.personas.error.persona";
  return null;
}

/** textarea는 CRLF를 LF로 읽는다. */
export function personaDirty(form: PersonaInput, original: PersonaProfile | null): boolean {
  if (!original) return true;
  const norm = (p: PersonaInput) => [
    p.name.trim(), p.icon.trim(), p.roleTag.trim(), p.cli, p.model.trim(), p.effort.trim(),
    p.persona.replace(/\r\n?/g, "\n"), p.defaultAssistant,
  ];
  const before = norm(original);
  return norm(form).some((v, i) => v !== before[i]);
}

export function seedPersonaPayload(tr: (key: Key) => string) {
  return { assistant: tr("settings.personas.seed.assistant"), reviewer: tr("settings.personas.seed.reviewer") };
}

export function listPersonas(): Promise<PersonaProfile[]> {
  return invoke("side_chat_personas_list");
}
export function savePersona(input: PersonaInput): Promise<PersonaProfile> {
  return invoke("side_chat_persona_set", { input });
}
export function removePersona(id: string): Promise<void> {
  return invoke("side_chat_persona_remove", { id });
}
export function seedPersonas(names: ReturnType<typeof seedPersonaPayload>): Promise<PersonaProfile[]> {
  return invoke("side_chat_personas_seed", { names });
}
