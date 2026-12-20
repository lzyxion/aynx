// 목표와 실측을 분리한다. RTT는 영상 경로의 왕복 시간이며 관문 확인 시간과 다르다.
export type VideoRate = 30 | 60;
export type VideoPriority = "auto" | "detail" | "motion";
export function videoPriority(value: unknown): VideoPriority {
  return value === "detail" || value === "motion" ? value : "auto";
}

// CDP가 움직임 표시를 거둔 뒤 짧은 틈을 허용한다. 휠을 한 칸씩 굴릴 때
// 인코더의 해상도를 입력 사이마다 되돌리면 키 프레임이 반복된다.
export function motionWindow() {
  let until = 0;
  return (moving: boolean, now: number) => {
    if (moving) until = now + 300;
    return now < until;
  };
}
export interface FrameIntervals {mean:number;p95:number;max:number}

// 1초 통계 경계에 걸친 긴 간격도 다음 표본에 포함한다. 연결이 바뀌면 새로 만든다.
export function frameIntervals(){
  let last:number|undefined;
  const intervals:number[]=[];
  return {
    mark(now:number){
      if(last!==undefined && now>=last){
        if(intervals.length===240)intervals.shift();
        intervals.push(now-last);
      }
      last=now;
    },
    sample():FrameIntervals|null{
      if(!intervals.length)return null;
      const sorted=intervals.splice(0).sort((a,b)=>a-b);
      return {
        mean:Math.round(sorted.reduce((sum,n)=>sum+n,0)/sorted.length),
        p95:Math.round(sorted[Math.ceil(sorted.length*0.95)-1]),
        max:Math.round(sorted[sorted.length-1]),
      };
    },
  };
}

export interface PacketCounts {id:string;packetsReceived:number;packetsLost:number}

// 지연 도착으로 누적 손실이 감소할 수 있다. 새 스트림의 첫 표본은 기준으로만 쓴다.
export function lossPercent(current:PacketCounts,prev?:PacketCounts){
  if(!prev || current.id!==prev.id)return null;
  const received=current.packetsReceived-prev.packetsReceived;
  const lost=Math.max(0,current.packetsLost-prev.packetsLost);
  const total=received+lost;
  if(!Number.isFinite(total) || received<0 || total<=0)return null;
  return Math.round(1000*lost/total)/10;
}
export interface VideoReport {
  captureLevel:number;
  width:number;
  height:number;
  readMs?:number|null;
  sourceMs:number;
  sourceFps:number;
  prepareMs:number;
  encodeMs:number|null;
  rttMs:number|null;
  efficient:boolean|null;
  level:number;
  moving:boolean;
}

// 인코더 출력만 줄이면 원본을 옮기고 디코딩하는 비용은 그대로다.
// 바뀐 장의 요청·준비 비용만 본다. 정지 대기와 네트워크 혼잡은 별개다.
export function captureController(){
  let level=0, slow=0, fast=0, idle=0;
  return (reads:number, report:Pick<VideoReport,"sourceMs"|"prepareMs"|"sourceFps">, rate:VideoRate)=>{
    const cost=report.sourceMs+report.prepareMs;
    const budget=rate===60?32:42;
    // 1초에 한 장밖에 못 읽을 때도 원본 처리 자체가 오래 걸렸으면 부하로 센다.
    const active=reads>=2 || (reads===1 && cost>=500);
    idle=report.sourceFps===0 ? idle+1 : 0;
    slow=active && cost>=budget ? slow+1 : 0;
    fast=active && cost<=(rate===60?27:30) ? fast+1 : 0;
    if(slow>=2){
      level=Math.min(2,level+1);
      slow=0;
    } else if(fast>=5 || idle>=12){
      // 오래 멈춘 문서는 선명하게 돌아오되 짧은 스크롤 사이에는 재시작하지 않는다.
      level=Math.max(0,level-1);
      fast=idle=0;
    }
    return level;
  };
}

export type VideoFailure = "ports"|"offer"|"answer"|"connect"|"first"|"closed"|"draw"|"stalled"|"stats"|"sender";
export interface Recovery {
  reason:VideoFailure;
  failures:number;
  retrySeconds:number;
}

// 단계별 측정값 중 프레임 예산을 넘긴 가장 긴 구간을 표시한다.
export function bottleneck(sender:VideoReport,rate:VideoRate,decode:number|null,draw:number|null,loss:number|null) {
  if(!sender.sourceFps && !sender.moving)return "idle";
  if((sender.rttMs??0)>=180 || (loss??0)>=4)return "network";
  const stages=[
    ["source",sender.sourceMs],["prepare",sender.prepareMs],["encode",sender.encodeMs??0],
    ["decode",decode??0],["draw",draw??0],
  ] as const;
  const worst=stages.reduce((a,b)=>a[1]>=b[1]?a:b);
  return worst[1]>1000/rate ? worst[0] : "normal";
}

export function frameCost(seconds:number, frames:number, prevSeconds=0, prevFrames=0) {
  if(!Number.isFinite(seconds) || seconds<prevSeconds || !(frames>prevFrames))return null;
  return Math.round(1000*(seconds-prevSeconds)/(frames-prevFrames));
}

export interface Pressure {
  rttMs:number|null;
  loss?:number;
  limited?:string;
  available?:number;
  receiverLimited?:boolean;
  idle?:boolean;
}

// 정지 화면과 표본이 적은 구간은 건너뛴다. 표시량이 낮아도 디코딩과 그리기가
// 프레임 예산을 거의 쓰지 않았다면 수신 기기의 처리 지연으로 판정하지 않는다.
export function receiverLimited(sourceFps:number, displayedFps:number, decodeMs:number|null, drawMs:number|null) {
  if (sourceFps < 12 || decodeMs === null || drawMs === null) return false;
  const used = (decodeMs + drawMs) * sourceFps / 1000;
  return used >= 0.9 || (used >= 0.55 && displayedFps < sourceFps * 0.7);
}

// 한 번의 지연으로 해상도를 바꾸지 않는다. 회복은 하향보다 천천히, 한 단계씩 한다.
export function qualityController(){
  let level=0, bad=0, good=0;
  return (p:Pressure)=>{
    // 정지 화면의 드문 패킷으로 추정한 대역폭은 혼잡 신호로 쓰지 않는다.
    if(p.idle){bad=good=0;return level;}
    const slow=p.receiverLimited || p.limited==="bandwidth" || p.limited==="cpu" ||
      (p.loss ?? 0)>=0.04 || (p.rttMs ?? 0)>=180 || (p.available ?? Infinity)<1_500_000;
    const stable=p.rttMs!==null && p.rttMs<100 && (p.loss ?? 0)<0.01 &&
      (p.available ?? Infinity)>=(level===2?2_500_000:5_000_000);
    bad=slow?bad+1:0;
    good=!slow && stable?good+1:0;
    if(bad>=2){level=Math.min(2,level+1);bad=0;}
    if(good>=6){level=Math.max(0,level-1);good=0;}
    return level;
  };
}

// 혼잡 단계의 전송량 상한은 모든 모드가 공유한다. 화질 우선은 프레임 수를 먼저
// 낮추고, 반응속도 우선은 화면 크기를 먼저 줄인다. 자동은 스크롤 · 드래그 동안만 전환한다.
export function videoLimits(fps:VideoRate, level:number, priority:VideoPriority="auto", moving=false){
  const high=fps===60;
  const motion=priority==="motion" || (priority==="auto" && moving);
  if(priority==="detail"){
    if(level===2)return {maxFramerate:12,maxBitrate:1_500_000,scaleResolutionDownBy:1.5};
    if(level===1)return {maxFramerate:20,maxBitrate:4_000_000,scaleResolutionDownBy:1.2};
  }
  if(motion){
    if(level===2)return {maxFramerate:24,maxBitrate:1_500_000,scaleResolutionDownBy:2.25};
    if(level===1)return {maxFramerate:Math.min(fps,45),maxBitrate:4_000_000,scaleResolutionDownBy:1.75};
    if(moving)return {maxFramerate:fps,maxBitrate:high?14_000_000:9_000_000,scaleResolutionDownBy:1.25};
  }
  if(level===2)return {maxFramerate:20,maxBitrate:1_500_000,scaleResolutionDownBy:2};
  if(level===1)return {maxFramerate:30,maxBitrate:4_000_000,scaleResolutionDownBy:1.5};
  return {maxFramerate:fps,maxBitrate:high?14_000_000:9_000_000,scaleResolutionDownBy:1};
}

// 관문 응답은 목표 FPS, 우선순위, 수신 기기 처리 지연의 세 바이트다.
export function playbackTarget(reply:ArrayBuffer) {
  const [rate, mode, limited] = new Uint8Array(reply);
  const fps:VideoRate = rate===60 ? 60 : 30;
  const priority:VideoPriority = mode===1 ? "detail" : mode===2 ? "motion" : "auto";
  return { fps, priority, receiverLimited:limited===1 };
}

// WebView2가 현재 기기에서 효율적인 것으로 보고한 코덱을 먼저 협상한다.
// 지원 여부를 알 수 없거나 API가 없으면 브라우저의 기본 순서와 대체 코덱을 보존한다.
export async function preferEfficient(tx:RTCRtpTransceiver, fps:VideoRate){
  try {
    const codecs=RTCRtpSender.getCapabilities("video")?.codecs;
    if(!codecs || !tx.setCodecPreferences || !navigator.mediaCapabilities?.encodingInfo)return;
    const types=[...new Set(codecs.map(c=>c.mimeType).filter(m=>/^video\/(H264|VP8|VP9|AV1)$/i.test(m)))];
    const choices=await Promise.all(types.map(async contentType=>{
      try {
        const info=await navigator.mediaCapabilities.encodingInfo({type:"webrtc",video:{
          contentType,width:1920,height:1080,bitrate:videoLimits(fps,0).maxBitrate,framerate:fps,
        }});
        return info.supported && info.smooth && info.powerEfficient ? contentType : undefined;
      } catch {return undefined;}
    }));
    const preferred=choices.find(m=>m?.toLowerCase()==="video/h264") ?? choices.find(Boolean);
    if(preferred)tx.setCodecPreferences([...codecs.filter(c=>c.mimeType===preferred),...codecs.filter(c=>c.mimeType!==preferred)]);
  } catch { /* 기본 협상 */ }
}
