/** 창마다 목록 하나를 공유한다. 편집 중인 초안은 각 화면이 따로 쥔다. */
import { listen, type UnlistenFn } from "$lib/ipc";
import { listPersonas, type PersonaProfile } from "$lib/side-chat-personas";

let list = $state.raw<PersonaProfile[]>([]);
let loaded = $state(false);
let error = $state<string | null>(null);
let version = 0;

export function personasList(): readonly PersonaProfile[] { return list; }
export function personasLoaded(): boolean { return loaded; }
export function personasError(): string | null { return error; }
export function defaultPersona(): PersonaProfile | null { return list.find((p) => p.defaultAssistant) ?? null; }
export function personaById(id: string): PersonaProfile | null { return list.find((p) => p.id === id) ?? null; }

export async function loadPersonas(): Promise<void> {
  const seq = ++version;
  try {
    const next = await listPersonas();
    if (seq !== version) return;
    list = next;
    loaded = true;
    error = null;
  } catch (e) {
    if (seq === version) error = String(e);
  }
}

let subscribers = 0;
let subscription: Promise<UnlistenFn> | null = null;

export function subscribePersonas(): () => void {
  if (++subscribers === 1) {
    const pending = listen("side-chat-personas-changed", () => void loadPersonas());
    subscription = pending;
    void pending.then(() => {
      if (subscription === pending) void loadPersonas();
    }, (e) => {
      if (subscription === pending) error = String(e);
    });
  }
  return () => {
    if (--subscribers !== 0) return;
    const pending = subscription;
    subscription = null;
    void pending?.then((off) => off(), () => {});
  };
}
