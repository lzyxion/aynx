import { expect, it } from "vitest";
import { frameDelay, frameOf, frameWait, pagePoint, remoteAddress, remoteDestination } from "./remote-view";
import { signalOnly } from "./browser-video";

it("원격 검색도 기존 엔진을 쓰고 앱 주소 · 로컬 파일 · 스크립트는 검색하지 않는다",()=>{
  expect(remoteDestination("Aynx 설정","naver")).toContain("search.naver.com");
  expect(remoteDestination("localhost:1420/","google")).toBe("http://localhost:1420/");
  for(const input of ["file:///C:/web.html","javascript:alert(1)","tauri.localhost","https://user:pw@example.org/"]){
    expect(remoteDestination(input,"google")).toBeNull();
  }
});

it("WebRTC 협상에 로컬 네트워크 후보와 실제 주소를 싣지 않는다",()=>{
  const sdp=["v=0","m=video 9 UDP/TLS/RTP/SAVPF 96","c=IN IP4 192.168.1.42",
    "a=candidate:1 1 UDP 21100 192.168.1.42 54321 typ host","a=remote-candidates:1 10.0.0.1 4096",
    "a=end-of-candidates","a=recvonly",""].join("\r\n");
  expect(signalOnly(sdp)).toBe("v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\nc=IN IP4 0.0.0.0\r\na=recvonly\r\n");
});

it("입력 직후에는 왕복 시간을 빼고 정지한 화면은 천천히 청한다", () => {
  expect(frameDelay(true,0,15)).toBe(40);
  expect(frameDelay(true,4,80)).toBe(0);
  expect(frameDelay(false,0,5)).toBe(130);
  expect(frameDelay(false,4,5)).toBe(495);
});

it("검색이나 로컬 파일로 넘어가지 않고 HTTP(S) 주소만 연다", () => {
  expect(remoteAddress("localhost:5173/a")).toBe("http://localhost:5173/a");
  expect(remoteAddress("example.org")).toBe("https://example.org/");
  for (const text of ["file:///C:/x","javascript:alert(1)","https://x:y@example.org","tauri.localhost","검색할 말","about:blank"]) {
    expect(remoteAddress(text)).toBeNull();
  }
});

it("정지 화면이 오래 이어져도 이동 중 짧은 공백에는 안내를 띄우지 않는다", () => {
  const still = frameWait(null, true, 90_000);
  const first = frameWait(still.since, false, 90_300);
  expect(first).toEqual({ since: 90_300, status: "silent" });
  expect(frameWait(first.since, false, 90_899).status).toBe("silent");
  const recovered = frameWait(first.since, true, 90_900);
  expect(recovered).toEqual({ since: null, status: "silent" });
  expect(frameWait(recovered.since, false, 120_000).status).toBe("silent");
});

it("화면이 없는 동안의 재시도는 대기 시간을 초기화하지 않고 복구하면 안내를 지운다", () => {
  let wait = frameWait(null, false, 0);
  for (const now of [600, 1600, 3500, 7999]) {
    wait = frameWait(wait.since, false, now);
    expect(wait.status).toBe("loading");
  }
  expect(frameWait(wait.since, false, 8000).status).toBe("delayed");
  expect(frameWait(wait.since, true, 8100).status).toBe("silent");
});

it("메인 PC 화면의 빈 여백을 제외하고 좌표를 맞춘다", () => {
  const box = {left:20,top:10,width:400,height:400};
  expect(pagePoint(box,1600,800,120,210)).toEqual({x:0.25,y:0.5});
  expect(pagePoint(box,1600,800,120,100)).toBeNull();
  expect(pagePoint(box,800,1600,20,110)).toBeNull();
  expect(pagePoint(box,800,1600,320,110)).toBeNull();
  expect(pagePoint(box,0,0,30,100)).toBeNull();
});

it("새 문서와 변경 없는 화면을 구별하고 잘못된 바이트는 거절한다", () => {
  const data = Uint8Array.of(1,1,0,0,2,0,0,0,0,0,0,0,0,255,216);
  expect(frameOf(data.buffer).jpeg?.size).toBe(2);
  expect(frameOf(data.slice(0,13).buffer)).toEqual({stream:257,seq:2,controlled:false,back:false,forward:false,cursor:null,moving:false,jpeg:null});
  data.set([2,0,0,255,255],8);
  expect(frameOf(data.slice(0,13).buffer).cursor).toEqual({who:"Codex",x:0,y:1,hit:false});
  expect(() => frameOf(data.slice(0,6).buffer)).toThrow();
  data[13]=0;
  expect(() => frameOf(data.buffer)).toThrow();
});

it("페이지 이동 뒤에도 연결별 조작 표시와 AI 커서는 별도로 읽는다", () => {
  const data = Uint8Array.of(2,0,0,0,1,0,0,0,0x82,0,0,255,255,255,216);
  expect(frameOf(data.buffer)).toMatchObject({ stream:2, controlled:true, cursor:{who:"Codex",x:0,y:1} });
  data[8] = 0xf2;
  expect(frameOf(data.buffer)).toMatchObject({controlled:true,back:true,forward:true,cursor:{who:"Codex",hit:true}});
  data[8] = 0xfa;
  expect(frameOf(data.buffer)).toMatchObject({moving:true,controlled:true,cursor:{who:"Codex",hit:true}});
  data[8] = 0x80;
  expect(frameOf(data.buffer)).toMatchObject({ controlled:true, cursor:null });
  data[8] = 0x85;
  expect(() => frameOf(data.buffer)).toThrow();
});
