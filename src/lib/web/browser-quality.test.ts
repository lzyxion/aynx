import { expect, it, vi } from "vitest";
import { bottleneck, captureController, type VideoReport } from "./browser-quality";
import { frameCost, frameIntervals, lossPercent, motionWindow, playbackTarget, qualityController, receiverLimited, videoLimits, preferEfficient } from "./browser-quality";
import { frameData } from "./remote-view";
import { latestFrame, videoReader, videoSource } from "./browser-track";

it("원본 처리가 지속적으로 느리면 두 단계 내리고 여유를 확인한 뒤 한 단계씩 복원한다", () => {
  const adapt = captureController();
  const sample = (ms: number) => adapt(4, { sourceFps: 4, sourceMs: ms, prepareMs: 4 }, 30);
  expect([sample(99), sample(4), sample(99), sample(99)]).toEqual([0, 0, 0, 1]);
  expect([sample(80), sample(80), sample(80), sample(80)]).toEqual([1, 2, 2, 2]);
  expect(Array.from({length:10}, () => sample(16))).toEqual([2,2,2,2,1,1,1,1,1,0]);
});

it("정지 대기나 느린 한 장은 무시하고 정지가 길어지면 선명도를 복구한다", () => {
  const adapt = captureController();
  const slow = {sourceFps: 1, sourceMs: 230, prepareMs: 4};
  for (let i=0; i<8; i++) expect(adapt(1, slow, 60)).toBe(0);
  adapt(3, slow, 60);
  expect(adapt(3, slow, 60)).toBe(1);
  const still = () => adapt(0, {sourceFps: 0, sourceMs: 0, prepareMs: 0}, 60);
  for (let i=0; i<11; i++) expect(still()).toBe(1);
  expect(still()).toBe(0);
  const blocked = {...slow,sourceMs:750};
  expect(adapt(1, blocked, 60)).toBe(0);
  expect(adapt(1, blocked, 60)).toBe(1);
});

it("진단은 원본 지연과 네트워크 손실, 수신기 처리 지연, 정지를 구분한다", () => {
  const base:VideoReport = {
    captureLevel:0,width:1887,height:1080,sourceFps:30,sourceMs:10,prepareMs:3,encodeMs:5,
    rttMs:1,efficient:null,level:0,moving:false,
  };
  expect(bottleneck(base,30,5,2,0)).toBe("normal");
  expect(bottleneck({...base,sourceFps:0},30,null,null,null)).toBe("idle");
  expect(bottleneck({...base,sourceMs:115},30,6,9,0)).toBe("source");
  expect(bottleneck({...base,prepareMs:55},30,6,9,0)).toBe("prepare");
  expect(bottleneck({...base,encodeMs:55},30,6,9,0)).toBe("encode");
  expect(bottleneck(base,30,4,2,5)).toBe("network");
  expect(bottleneck(base,60,21,5,0)).toBe("decode");
  expect(bottleneck(base,30,7,38,0)).toBe("draw");
});

it("송신 종료 시 영상 트랙과 캔버스 버퍼를 함께 해제한다", () => {
  const stop = vi.fn();
  const surface = {
    width: 1920, height: 1080,
    getContext: () => ({}),
    captureStream: () => ({ getVideoTracks: () => [{ stop }] }),
  };
  try {
    vi.stubGlobal("document", { createElement: () => surface });
    videoSource().stop();
    expect(stop).toHaveBeenCalledOnce();
    expect([surface.width, surface.height]).toEqual([0, 0]);
  } finally { vi.unstubAllGlobals(); }
});

it("표본 경계의 끊김도 그리기 간격에 포함하고 P95와 최댓값을 구분한다",()=>{
  const gaps=frameIntervals();
  gaps.mark(0);
  expect(gaps.sample()).toBeNull();
  for(let i=1;i<=19;i++)gaps.mark(i*30);
  gaps.mark(800);
  expect(gaps.sample()).toEqual({mean:40,p95:30,max:230});
  expect(gaps.sample()).toBeNull();
  gaps.mark(935);
  expect(gaps.sample()).toEqual({mean:135,p95:135,max:135});
});

it("패킷 손실은 같은 수신 스트림의 증분으로만 계산하고 늦은 도착은 음수로 표시하지 않는다",()=>{
  const prev={id:"a",packetsReceived:200,packetsLost:5};
  const next={id:"a",packetsReceived:298,packetsLost:7};
  expect(lossPercent(next)).toBeNull();
  expect(lossPercent(next,prev)).toBe(2);
  expect(lossPercent({...next,packetsLost:4},prev)).toBe(0);
  expect(lossPercent({...next,id:"b"},prev)).toBeNull();
  expect(lossPercent(prev,next)).toBeNull();
  expect(lossPercent(prev,prev)).toBeNull();
});

it("화면 갱신마다 최신 프레임만 그리고 교체 · 취소 · 그리기 실패 시에도 정확히 한 번 해제한다",()=>{
  const draw=vi.fn();
  const queue=latestFrame(draw);
  const frame=()=>({close:vi.fn()} as unknown as VideoFrame);
  const a=frame(),b=frame(),c=frame(),d=frame();
  const jobs=new Map<number,FrameRequestCallback>();
  let id=0;
  try {
    vi.stubGlobal("requestAnimationFrame",(cb:FrameRequestCallback)=>{jobs.set(id,cb);return id++;});
    vi.stubGlobal("cancelAnimationFrame",(key:number)=>jobs.delete(key));
    queue.push(a);
    queue.push(b);
    expect(a.close).toHaveBeenCalledOnce();
    expect(id).toBe(1);
    expect(draw).not.toHaveBeenCalled();
    jobs.get(0)!(0);
    expect(draw).toHaveBeenCalledWith(b);
    expect(b.close).toHaveBeenCalledOnce();
    queue.push(c);
    queue.clear();
    queue.clear();
    expect(jobs.has(1)).toBe(false);
    expect(c.close).toHaveBeenCalledOnce();
    draw.mockImplementationOnce(()=>{throw new Error("draw");});
    queue.push(d);
    expect(()=>jobs.get(2)!(0)).toThrow("draw");
    expect(d.close).toHaveBeenCalledOnce();
  } finally {vi.unstubAllGlobals();}
});

it("수신기는 한 장만 대기시키고 트랙을 직접 읽을 수 없으면 영상 요소로 돌아간다",()=>{
  const track={} as MediaStreamTrack;
  const reader={};
  const created=vi.fn();
  try {
    vi.stubGlobal("MediaStreamTrackProcessor",class {
      constructor(options:unknown){created(options);}
      readable={getReader:()=>reader};
    });
    expect(videoReader(track)).toBe(reader);
    expect(created).toHaveBeenCalledWith({track,maxBufferSize:1});
    vi.stubGlobal("MediaStreamTrackProcessor",class {constructor(){throw new Error("unsupported");}});
    expect(videoReader(track)).toBeUndefined();
    vi.stubGlobal("MediaStreamTrackProcessor",undefined);
    expect(videoReader(track)).toBeUndefined();
  } finally {vi.unstubAllGlobals();}
});

it("누적 인코딩 통계에서 새 프레임만 계산하고 표본이 없으면 시간을 만들지 않는다",()=>{
  expect(frameCost(1.04,15,1,5)).toBe(4);
  expect(frameCost(1,5,1,5)).toBeNull();
  expect(frameCost(0.1,6,1,5)).toBeNull();
  expect(frameCost(NaN,1)).toBeNull();
});

it("혼잡이 이어질 때만 낮추고 안정된 구간을 여섯 번 본 뒤 한 단계씩 회복한다",()=>{
  const adapt=qualityController();
  const stable={rttMs:20,loss:0,available:8_000_000};
  expect(adapt({rttMs:201})).toBe(0);
  expect(adapt(stable)).toBe(0);
  expect(adapt({rttMs:20,loss:0.05})).toBe(0);
  expect(adapt({rttMs:20,limited:"bandwidth"})).toBe(1);
  expect(adapt({rttMs:null,limited:"cpu"})).toBe(1);
  expect(adapt({rttMs:5,available:600_000})).toBe(2);
  for(let i=0;i<8;i++)expect(adapt({rttMs:null})).toBe(2);
  for(let i=0;i<5;i++)expect(adapt(stable)).toBe(2);
  expect(adapt(stable)).toBe(1);
  for(let i=0;i<5;i++)expect(adapt(stable)).toBe(1);
  expect(adapt(stable)).toBe(0);
});

it("연속 스크롤 사이의 짧은 공백에서는 해상도를 복원하지 않는다",()=>{
  const moving=motionWindow();
  expect(moving(false,0)).toBe(false);
  expect(moving(true,100)).toBe(true);
  expect(moving(false,250)).toBe(true);
  expect(moving(true,300)).toBe(true);
  expect(moving(false,599)).toBe(true);
  expect(moving(false,600)).toBe(false);
});

it("정지 · 표본 부족 · 단순 전송 지연은 디코딩 부하로 판정하지 않는다",()=>{
  expect(receiverLimited(2,1,500,10)).toBe(false);
  expect(receiverLimited(60,20,null,8)).toBe(false);
  expect(receiverLimited(60,15,2,1)).toBe(false);
  expect(receiverLimited(60,30,9,2)).toBe(true);
  expect(receiverLimited(60,57,13,3)).toBe(true);
  const adapt=qualityController();
  const slow={rttMs:5,receiverLimited:true};
  for(let i=0;i<6;i++)expect(adapt({...slow,idle:true,available:10_000})).toBe(0);
  expect(adapt(slow)).toBe(0);
  expect(adapt(slow)).toBe(1);
});

it("자동은 움직일 때만 크기를 줄이고 세 모드 모두 사용자의 FPS와 혼잡 상한을 지킨다",()=>{
  const still=videoLimits(60,0);
  expect(still.scaleResolutionDownBy).toBe(1);
  expect(videoLimits(60,0,"auto",true).scaleResolutionDownBy).toBeGreaterThan(1);
  expect(videoLimits(60,0,"detail",true)).toEqual(still);
  expect(videoLimits(60,1,"detail").maxFramerate).toBeLessThan(videoLimits(60,1,"motion").maxFramerate);
  for(const fps of [30,60] as const)for(const level of [0,1,2])for(const mode of ["auto","detail","motion"] as const){
    const limits=videoLimits(fps,level,mode,true);
    expect(limits.maxFramerate).toBeLessThanOrEqual(fps);
    expect(limits.maxBitrate).toBe(videoLimits(fps,level).maxBitrate);
  }
});

it("구형 응답도 목표 FPS를 유지하고 알 수 없는 우선순위는 자동으로 처리한다",()=>{
  expect(playbackTarget(Uint8Array.of(60).buffer)).toEqual({fps:60,priority:"auto",receiverLimited:false});
  expect(playbackTarget(Uint8Array.of(60,2,1).buffer)).toEqual({fps:60,priority:"motion",receiverLimited:true});
  expect(playbackTarget(Uint8Array.of(90,3,2).buffer)).toEqual({fps:30,priority:"auto",receiverLimited:false});
});

it("60 fps에서도 혼잡하면 해상도와 비트레이트, 송신 빈도를 함께 제한한다",()=>{
  expect(videoLimits(30,0).maxFramerate).toBe(30);
  expect(videoLimits(60,0).maxFramerate).toBe(60);
  for(const level of [1,2]){
    const prev=videoLimits(60,level-1);
    const next=videoLimits(60,level);
    expect(next.maxFramerate).toBeLessThan(prev.maxFramerate);
    expect(next.maxBitrate).toBeLessThan(prev.maxBitrate);
    expect(next.scaleResolutionDownBy).toBeGreaterThan(prev.scaleResolutionDownBy);
  }
});

it("지원하는 저전력 코덱을 앞에 두고 나머지 코덱과 재전송을 보존한다",async()=>{
  const codecs=["video/VP8","video/rtx","video/H264"].map(mimeType=>({mimeType}));
  const setCodecPreferences=vi.fn();
  const tx={setCodecPreferences} as unknown as RTCRtpTransceiver;
  try {
    vi.stubGlobal("RTCRtpSender",{getCapabilities:()=>({codecs})});
    vi.stubGlobal("navigator",{mediaCapabilities:{encodingInfo:async({video}:{video:{contentType:string}})=>({
      supported:true,smooth:true,powerEfficient:video.contentType==="video/H264",
    })}});
    await preferEfficient(tx,30);
    expect(setCodecPreferences).toHaveBeenCalledWith([codecs[2],codecs[0],codecs[1]]);
    vi.stubGlobal("navigator",{});
    await preferEfficient(tx,60);
    expect(setCodecPreferences).toHaveBeenCalledTimes(1);
  } finally {vi.unstubAllGlobals();}
});

it("영상 입력도 헤더와 JPEG를 검사하며 원본 버퍼를 그대로 참조한다",()=>{
  const bytes=new Uint8Array(15);
  bytes[0]=bytes[4]=1;
  expect(()=>frameData(bytes.buffer)).toThrow();
  bytes.set([255,216],13);
  const {data}=frameData(bytes.buffer);
  expect(data?.buffer).toBe(bytes.buffer);
  expect(data?.byteOffset).toBe(13);
  expect(frameData(bytes.slice(0,13).buffer).data).toBeNull();
});
