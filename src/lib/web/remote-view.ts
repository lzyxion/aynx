import { addressOrSearch, webUrlAllowed, type SearchEngine } from "./url";

// 입력한 주소와 검색 결과 URL 양쪽에 같은 제한을 적용한다. 목적지는 메인 PC에서 다시 검사한다.
export function remoteDestination(raw:string,engine:SearchEngine) {
  return remoteAddress(raw) ?? remoteAddress(addressOrSearch(raw,engine) ?? "");
}

export function remoteAddress(raw: string): string | null {
  const text = raw.trim();
  if (!text || /[\s\\]/.test(text)) return null;
  const local = /^(?:localhost|127(?:\.\d+){3}|\[::1\]|[\w.-]+:\d+)(?:[/?#:]|$)/i;
  const url = /^https?:\/\//i.test(text) ? text
    : local.test(text) ? `http://${text}`
    : /^[^:/?#]+\.[^:/?#]+(?:[/?#]|$)/.test(text) ? `https://${text}` : "";
  if (!webUrlAllowed(url)) return null;
  const u = new URL(url);
  return u.username || u.password ? null : u.href;
}

// 입력 직후에는 왕복 및 디코딩 시간까지 포함해 약 18 fps를 목표로 한다.
// 느린 연결에도 동시에 한 장만 청하고 정지 화면은 재요청 간격을 늘린다.
export function frameDelay(active: boolean, unchanged: number, elapsed: number) {
  const period = active ? 55 : unchanged >= 3 ? 500 : unchanged ? 230 : 135;
  return Math.max(0, period - elapsed);
}

// letterbox 클릭은 무시한다.
export function pagePoint(box: Pick<DOMRect,"width"|"height"|"left"|"top">, width: number, height: number, clientX: number, clientY: number) {
  if (width <= 0 || height <= 0) return null;
  const scale = Math.min(box.width / width, box.height / height);
  const x = (clientX - box.left - box.width / 2) / (width * scale) + 0.5;
  const y = (clientY - box.top - box.height / 2) / (height * scale) + 0.5;
  return x >= 0 && x < 1 && y >= 0 && y < 1 ? {x, y} : null;
}

// 정지 화면의 헤더만 온 응답도 정상이다. 화면이 실제로 비기 시작한 시점부터 연속 대기 시간을 잰다.
export function frameWait(since: number | null, hasImage: boolean, now: number) {
  const start = hasImage ? null : since ?? now;
  const elapsed = start === null ? 0 : now - start;
  const status = elapsed >= 8000 ? "delayed" : elapsed >= 600 ? "loading" : "silent";
  return { since: start, status } as const;
}

// 화면과 프레임 번호 뒤에 AI 커서가 온다. 바탕 그림이 같아도 커서는 움직인다.
const HEADER = 13;
const agents = ["", "Claude", "Codex", "Antigravity", "AI"];

export function frameData(bytes: ArrayBuffer) {
  const header = new DataView(bytes);
  const stream = header.getUint32(0, true);
  const seq = header.getUint32(4, true);
  const flags = header.getUint8(8);
  const who = agents[flags & 0x07];
  const moving = (flags & 0x08) !== 0;
  const controlled = (flags & 0x80) !== 0;
  const back = (flags & 0x40) !== 0;
  const forward = (flags & 0x20) !== 0;
  const hit = (flags & 0x10) !== 0;
  if (!stream || bytes.byteLength < HEADER || who === undefined ||
      (bytes.byteLength > HEADER && (!seq || header.getUint16(HEADER) !== 0xffd8))) throw new Error("Invalid browser frame");
  const cursor = who ? { who, hit, x: header.getUint16(9, true) / 65535, y: header.getUint16(11, true) / 65535 } : null;
  const data = bytes.byteLength > HEADER ? new Uint8Array(bytes, HEADER) : null;
  return { stream, seq, controlled, back, forward, cursor, moving, data };
}

export function frameOf(bytes: ArrayBuffer) {
  const {data, ...header} = frameData(bytes);
  const jpeg = data ? new Blob([data], {type:"image/jpeg"}) : null;
  return {...header, jpeg};
}
