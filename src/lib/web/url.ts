// 브라우저 타일 주소 칸의 순수 규칙 — 손으로 친 글을 절대 주소나 검색 주소로 고친다. 마지막 문은 Rust `web_tile/url.rs` 다(여기는 바로 알려 주는 몫).

/** Rust `URL_MAX` 와 같다 — 넘으면 명령이 거절한다 */
export const WEB_URL_MAX = 16 * 1024;
/** 배치 파일에 남기는 제목의 상한 */
export const WEB_TITLE_MAX = 300;

/** 키는 `[web] search_engine` 에 저장되므로 바꾸지 않는다. 뒤에 `encodeURIComponent(글)` 을 붙인다 */
export const SEARCH_ENGINE_URLS = {
  google: "https://www.google.com/search?q=",
  naver: "https://search.naver.com/search.naver?query=",
  bing: "https://www.bing.com/search?q=",
  duckduckgo: "https://duckduckgo.com/?q=",
} as const;

export type SearchEngine = keyof typeof SEARCH_ENGINE_URLS;

/** Rust `APP_HOSTS` 와 같다 — 앱 프로토콜 주소는 페이지가 열지 못한다 */
const APP_HOSTS = ["tauri.localhost", "ipc.localhost", "asset.localhost"];

/** 콜론 바로 뒤가 빈칸이면 스킴이 아니다(`http: 뭐야` 는 글) */
const SCHEME = /^([a-z][a-z0-9+.-]*):(?=\S|$)/i;
/** `localhost:3000` · `10.0.0.5:8080/x` — 스킴처럼 읽히지만 호스트 + 포트다 */
const HOST_PORT = /^(\[[0-9a-f:.]+\]|[\w.-]+):\d{1,5}(?=[/?#]|$)/i;
const LOCAL_HOST = /^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])(?=[:/?#]|$)/i;
/** 경고: 막는 것을 검색으로 돌리면 로컬 경로 · 스크립트 글이 검색 엔진으로 나간다 */
const LOCAL_PATH = /^([a-z]:[\\/]|\\\\)/i;
/** 페이지가 못 여는 브라우저 스킴. 그 밖의 `낱말:` 은 글이다(`std::vector` · `re:invent`) */
const BLOCKED_SCHEMES = new Set([
  "blob",
  "chrome",
  "chrome-extension",
  "chrome-untrusted",
  "data",
  "devtools",
  "edge",
  "file",
  "filesystem",
  "ftp",
  "intent",
  "javascript",
  "magnet",
  "mailto",
  "microsoft-edge",
  "news",
  "sms",
  "tel",
  "vbscript",
  "view-source",
  "webcal",
  "ws",
  "wss",
]);
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
const IPV6 = /^\[[0-9a-f:.]+\]$/i;
const LABEL = /^[\p{L}\p{N}-]+$/u;
const TOP_LABEL = /^\p{L}{2,}$/u;

/** 페이지가 갈 수 있는 주소인가 — Rust `allowed` 와 같은 판정 */
export function webUrlAllowed(url: string): boolean {
  if (url.length > WEB_URL_MAX) return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol === "about:") return u.pathname === "blank" && u.search === "";
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  return host !== "" && !APP_HOSTS.includes(host);
}

/**
 * 이 PC 드라이브의 `.html` · `.htm` 파일 주소인가 — Rust `local_page` 와 같은 판정. 사람이 연 로컬 페이지만 이 주소를 쓴다.
 * 경고: 호스트가 있는 주소(`file://서버/…` · `file:////서버/…`)는 SMB 로 나가므로 거절한다. `file://localhost/…` 는 파서가 호스트를 지우므로 글자 머리로 거른다
 */
export function localPageUrl(url: string): boolean {
  if (url.length > WEB_URL_MAX || url.slice(0, 8).toLowerCase() !== "file:///") return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "file:" || u.host !== "") return false;
  const path = u.pathname.toLowerCase();
  return /^\/[a-z]:\/./.test(path) && (path.endsWith(".html") || path.endsWith(".htm"));
}

/** 윈도우 드라이브 경로 → 로컬 페이지 주소. html 파일이 아니거나 드라이브 경로가 아니면(UNC 포함) `null` */
export function localPageUrlOf(path: string): string | null {
  const m = /^([a-z]):[\\/](.*)$/i.exec(path);
  if (!m) return null;
  const segs = (m[2] ?? "").split(/[\\/]+/);
  // `#` · `?` · `%` 도 파일 이름의 글자다 — 조각마다 인코딩한다
  const url = `file:///${m[1]}:/${segs.map(encodeURIComponent).join("/")}`;
  let href: string;
  try {
    href = new URL(url).href;
  } catch {
    return null;
  }
  return localPageUrl(href) ? href : null;
}

/** 로컬 페이지의 파일 이름 — 제목이 오기 전 타일 이름. 로컬 페이지가 아니면 빈 글자 */
export function localPageName(url: string): string {
  if (!localPageUrl(url)) return "";
  const last = new URL(url).pathname.split("/").pop() ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

function openable(url: string): string | null {
  if (!webUrlAllowed(url)) return null;
  try {
    return new URL(url).href;
  } catch {
    return null;
  }
}

function blockedScheme(v: string, scheme: string): boolean {
  return BLOCKED_SCHEMES.has(scheme) || scheme.startsWith("ms-") || v.startsWith("//", scheme.length + 1);
}

/** 앞 조각(경로 · 질의 앞)이 IP 이거나 점으로 나뉜 라벨이고 끝 라벨이 두 글자 이상의 글자 */
function hostLike(v: string): boolean {
  const host = v.split(/[/?#]/, 1)[0] ?? "";
  if (IPV4.test(host) || IPV6.test(host)) return true;
  const labels = host.split(".");
  return labels.length >= 2 && labels.every((l) => LABEL.test(l)) && TOP_LABEL.test(labels[labels.length - 1] ?? "");
}

/** 검색 주소. 너무 길면 `null` */
export function webSearchUrl(text: string, engine: SearchEngine): string | null {
  const base = Object.hasOwn(SEARCH_ENGINE_URLS, engine) ? SEARCH_ENGINE_URLS[engine] : SEARCH_ENGINE_URLS.google;
  const url = base + encodeURIComponent(text);
  return url.length > WEB_URL_MAX ? null : url;
}

/**
 * 주소 칸의 글 → 열 주소. 주소 모양이면 그 주소(스킴이 없으면 `https://` · 로컬 · 포트를 붙인 주소는 `http://`), 아니면 검색 주소.
 * 로컬 페이지 주소는 그대로. 막는 스킴 · 로컬 경로 · 열 수 없는 주소 모양은 검색으로도 보내지 않고 `null`
 */
export function addressOrSearch(input: string, engine: SearchEngine): string | null {
  const v = input.trim();
  if (v === "" || LOCAL_PATH.test(v)) return null;
  if (/^\/\/\S/.test(v)) return openable(`https:${v}`);
  const word = !/\s/.test(v);
  const scheme = SCHEME.exec(v)?.[1]?.toLowerCase();
  if (scheme === "about") return openable(v);
  // 로컬 페이지 주소가 주소 칸에 그대로 있을 때(새로 고치듯 Enter). 맨 경로를 치는 것은 받지 않는다
  if (scheme === "file") return localPageUrl(v) ? new URL(v).href : null;
  // 띄어쓰기 때문에 호스트가 깨진 것(`https://example.com 이 안 열림`)만 검색이다
  if (scheme === "http" || scheme === "https") return openable(v) ?? (word ? null : webSearchUrl(v, engine));
  if (word && (LOCAL_HOST.test(v) || HOST_PORT.test(v))) return openable(`http://${v}`);
  if (scheme !== undefined && blockedScheme(v, scheme)) return null;
  if (word && hostLike(v)) return openable(`https://${v}`);
  return webSearchUrl(v, engine);
}

/** 이름 · 머리줄에 쓰는 호스트 — http(s) 가 아니면 빈 글자 */
export function webHost(url: string): string {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return "";
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "";
  return u.hostname.replace(/^www\./i, "");
}

export interface AddressParts {
  /** 흐리게 */
  scheme: string;
  /** 밝게 */
  host: string;
  /** 흐리게 */
  rest: string;
}

/** 주소 칸의 세 조각 — 호스트만 밝게 쓴다. http(s) 가 아니면 통째로 `rest` */
export function addressParts(url: string): AddressParts {
  const m = /^(https?:\/\/)([^/?#]*)(.*)$/i.exec(url);
  if (!m) return { scheme: "", host: "", rest: url };
  return { scheme: m[1] ?? "", host: m[2] ?? "", rest: m[3] ?? "" };
}
