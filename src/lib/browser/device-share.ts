/**
 * 기기 껍데기 앱이 받은 [공유]를 끌어오는 이음매(`remote/polyfill.js` 의 앱 껍데기 절이 `__AYNX_DEVICE__.share` 를 건다).
 * 프런트는 기기를 모른다 — 이음매가 없으면(브라우저로 연 원격 창 · 메인 PC 창) 모두 `null` · 아무 일 없음이다.
 * 받은 내용은 다른 앱이 보낸 믿을 수 없는 입력이다 — 여기서는 읽기만 하고 넣는 판단은 사람이 화면에서 한다(`app/device-share`).
 */

export interface DeviceShareFile {
  /** 앱이 이미 다듬은 이름 */
  name: string;
  mime: string;
  size: number;
}

export interface DeviceShare {
  sid: number;
  text: string | null;
  /** 글이 상한에서 잘렸다 */
  cut: boolean;
  files: DeviceShareFile[];
  /** 상한 · 읽기 실패로 앱이 뺀 파일 수 */
  skipped: number;
}

/** 앱이 새 공유를 쥐었다는 귀띔 — 내용은 없고 `peek` 하라는 뜻이다 */
export const DEVICE_SHARE_EVENT = "aynx-device-share";

interface ShareSeam {
  peek(): Promise<unknown>;
  file(sid: number, index: number, onProgress?: (loaded: number) => void): Promise<File>;
  done(sid: number): void;
}

function seam(): ShareSeam | null {
  const s = (globalThis as unknown as { __AYNX_DEVICE__?: { share?: Partial<ShareSeam> } }).__AYNX_DEVICE__?.share;
  if (!s || typeof s.peek !== "function" || typeof s.file !== "function" || typeof s.done !== "function") return null;
  return s as ShareSeam;
}

export function deviceShareAvailable(): boolean {
  return seam() !== null;
}

/** 모양이 어긋난 값은 버린다 — 이음매 너머는 이 페이지가 고칠 수 없다 */
export function parseDeviceShare(v: unknown): DeviceShare | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.sid !== "number" || !Number.isFinite(o.sid)) return null;
  const text = typeof o.text === "string" && o.text !== "" ? o.text : null;
  const files: DeviceShareFile[] = [];
  if (Array.isArray(o.files)) {
    for (const f of o.files) {
      if (!f || typeof f !== "object") return null;
      const x = f as Record<string, unknown>;
      if (typeof x.name !== "string" || typeof x.size !== "number") return null;
      files.push({ name: x.name, mime: typeof x.mime === "string" ? x.mime : "", size: Math.max(0, x.size) });
    }
  }
  const skipped = typeof o.skipped === "number" && o.skipped > 0 ? Math.floor(o.skipped) : 0;
  return { sid: o.sid, text, cut: o.cut === true, files, skipped };
}

/** 대기 공유가 없거나 이음매가 없거나 실패면 `null` */
export async function peekDeviceShare(): Promise<DeviceShare | null> {
  const s = seam();
  if (!s) return null;
  try {
    return parseDeviceShare(await s.peek());
  } catch (e) {
    console.warn("[aynx] 공유 받은 내용을 읽지 못했습니다:", e);
    return null;
  }
}

/** 실패면 던진다 — 부른 쪽이 그 이유를 한 줄로 보인다 */
export function readDeviceShareFile(sid: number, index: number, onProgress?: (loaded: number) => void): Promise<File> {
  const s = seam();
  if (!s) return Promise.reject(new Error("no-device-share"));
  return s.file(sid, index, onProgress);
}

export function doneDeviceShare(sid: number): void {
  try {
    seam()?.done(sid);
  } catch (e) {
    console.warn("[aynx] 공유 끝내기 실패:", e);
  }
}
