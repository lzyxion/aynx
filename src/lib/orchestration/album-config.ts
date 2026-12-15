// 스웜 구성의 화면 타입 — [스웜 권한] · 멤버 칸이 쓴다. 구성은 서버가 짓는다(`/swarm` 은 같은 저장소 지난번 값 · 위험 칸은 잇지 않음).
import { LIMITS } from "./config";

/** 허용 명령 칸은 없다 — 사용자 Allow 규칙과 앨범 기억 허용이 대신한다(서버 `allowedCommands` 는 보내지 않으면 비운다) */
export interface AlbumMemberInput { artist: string; grade: "read" | "edit" | "full" }
export interface AlbumAccept { require: { role: string; passes: number }[]; maxRework: number }
export type AlbumLimits = Record<"maxConcurrentWorkers" | "maxTotalWorkers" | "coordinationMinutes" | "turnMinutes" | "maxReviews", number>;
export const ALBUM_LIMITS = LIMITS as readonly { key: keyof AlbumLimits; default: number; max: number; label: (typeof LIMITS)[number]["label"] }[];
