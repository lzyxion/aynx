import { Channel, closeRemoteChannel, invoke } from "$lib/ipc";
import { receiveVideo, type DrawVideo } from "./browser-video";
import type { Recovery, VideoFailure } from "./browser-quality";
import { frameCost, frameIntervals, lossPercent, receiverLimited, type FrameIntervals, type PacketCounts, type VideoPriority, type VideoRate, type VideoReport } from "./browser-quality";

export type Activity = {who:string; at:number; kind:"click"|"type"|"hover"|"scroll"|"navigate"|"select"|"wait"|"key"};
// 줄은 메인 PC 의 탭 순서다. `wake` = 페이지가 없는 탭의 열쇠 — `blank` 면 빈 탭(주소를 넣어 연다 · `remote_browser_open`),
// 아니면 아직 열지 않은 탭(고르면 `remote_browser_wake` 로 열고 새 `page/…` 줄로 옮겨 간다).
// `follow` = 타일 열쇠로 볼 때(따라가기) 보는 줄 — 메인 PC 에서 고른 탭, 그 탭에 페이지가 없고 보이는 페이지도 없으면 가장 최근에 숨긴 페이지다.
export type SharedPage = {key:string;tile:string;title:string;url:string;visible:boolean;follow?:boolean;recent:boolean;actions:Activity[];wake?:string;blank?:boolean;
  controller?:string|null;mine?:boolean;waiting?:boolean;ai?:string|null;pausedAi?:string|null;resuming?:boolean;
  highlight?:{x:number;y:number;w:number;h:number}};

export interface Playback {
  sender:VideoReport|null;
  codec:string;
  decodeMs:number|null;
  drawMs:number|null;
  gaps:FrameIntervals|null;
  jitterMs:number|null;
  loss:number|null;
}
interface Sink {
  fps?:()=>VideoRate;
  priority?:()=>VideoPriority;
  packet:(b:ArrayBuffer)=>Promise<number>;
  draw:DrawVideo;
  fallback:()=>void;
  stats:(frames:number,bytes:number,latency:number,video:boolean,playback:Playback|null,recovery:Recovery|null)=>void;
}

// 한 장을 디코딩하고 그린 뒤에만 다음 한 장을 허용한다. 영상 모드에도 권한과 문서 번호는 관문에서 온다.
export function watchBrowser(tile:string,wantVideo:()=>boolean,sink:Sink){
  const key=crypto.randomUUID();
  let live=true, stream=0, playing=0;
  let retryAt=0, retryDelay=1000, releaseVideo=false, playingSince=0;
  let failure:VideoFailure|undefined, failures=0;
  let last=performance.now(), bytes=0, count=0, latency=0;
  let previous=0, busy=false;
  let sampleAt=last,drawMs=0,draws=0,decoded=0,decodeTime=0,hasImage=false;
  let sender:VideoReport|null=null;
  let limited=false;
  let sourceSeq=0, painted=false;
  let missingSince:number|null=null;
  let intervals=frameIntervals();
  let packets:PacketCounts|undefined;
  let rtc:ReturnType<typeof receiveVideo>|undefined;
  function reset(){
    rtc?.stop();
    rtc=undefined;
    previous=playing=playingSince=0;
    sender=null;
    limited=false;
    sourceSeq=0;
    painted=false;
    missingSince=null;
    intervals=frameIntervals();
    packets=undefined;
    draws=drawMs=decoded=decodeTime=0;
  }
  function videoFailed(reason:VideoFailure){
    failure=reason;
    failures++;
    reset();
    // 구독은 유지하되 다음 ACK로 이전 송신기를 해제해야 같은 화면에서 재협상할 수 있다.
    releaseVideo=true;
    retryAt=performance.now()+retryDelay;
    retryDelay=Math.min(30000,retryDelay*2);
  }
  const ack=(stop:boolean)=>{
    const requested=!stop && !releaseVideo && wantVideo();
    releaseVideo=false;
    return invoke<VideoReport|null>("remote_browser_ack",{
      key,stop,video:requested?playing:0,wantVideo:requested,fps:sink.fps?.() ?? 30,
      feedback:{priority:sink.priority?.() ?? "auto",limited:requested && limited},
    });
  };
  function close(){
    if(!live)return;
    live=false;
    clearInterval(watchdog);
    closeRemoteChannel(channel.id);
    reset();
    void ack(true).catch(()=>{});
  }
  function fallback(){
    if(!live)return;
    close();
    sink.fallback();
  }
  const channel=new Channel<ArrayBuffer>();
  channel.onmessage=async data=>{
    if(!live)return;
    last=performance.now();
    const header=data.byteLength>=13?new DataView(data):null;
    const current=header?.getUint32(0,true) ?? 0;
    if(current!==stream)hasImage=false;
    if(current!==stream || (!wantVideo() && (rtc || retryAt))){
      reset();
      stream=current;
      retryAt=0;
      retryDelay=1000;
      releaseVideo=false;
      failure=undefined;
      failures=0;
    }
    try {
      const received=await sink.packet(data);
      if(!live)return;
      if(received!==stream || (!received && data.byteLength)){fallback();return;}
      if(stream && header){
        // 영상은 관문 상태보다 먼저 올 수 있다. 지난 상태 뒤 한 장이라도 그렸으면
        // 그 변화를 이미 본 것으로 친다. 정지 화면에서는 영상이 없어도 연결을 유지한다.
        const seq=header.getUint32(4,true);
        if(playing && seq!==sourceSeq && !painted)missingSince??=performance.now();
        sourceSeq=seq;
        painted=false;
        if(missingSince!==null && performance.now()-missingSince>2000)videoFailed("stalled");
      }
      bytes+=data.byteLength;
      if(data.byteLength>13 && !playing){hasImage=true;count++;}
      // 첫 JPEG가 없으면 캔버스와 입력 좌표가 아직 준비되지 않았다.
      if(hasImage && stream && wantVideo() && !rtc && !releaseVideo && performance.now()>=retryAt &&
        typeof RTCPeerConnection!=="undefined"){
        try {
          const active=receiveVideo(key,stream,(v,width,height)=>{
            if(!live || rtc!==active || stream!==current || !wantVideo())return;
            const before=performance.now();
            if(!playing)playingSince=before;
            playing=current;
            // 첫 장 직후 계속 끊기는 연결에서 매초 새 송신기를 만들지 않는다.
            if(before-playingSince>=5000)retryDelay=1000;
            sink.draw(v,width,height);
            painted=true;
            missingSince=null;
            drawMs+=performance.now()-before;
            intervals.mark(before);
            draws++;
            count++;
          },reason=>{if(live && rtc===active)videoFailed(reason);});
          rtc=active;
        } catch {videoFailed("offer");}
      }
      const start=performance.now();
      const report=await ack(false);
      // 정지 화면은 번호가 바뀌지 않는다. 송신기 종료로 통계도 사라지면
      // 이전 영상 위에 JPEG만 계속 그리는 상태에서 빠져나온다.
      if(playing && playing===current){
        if(!report && (sender || performance.now()-playingSince>5000))videoFailed("sender");
        else sender=report ?? null;
      }
      latency=Math.round(performance.now()-start);
    } catch {fallback();}
  };
  async function sample(){
    if(!live)return;
    if(performance.now()-last>2600){fallback();return;}
    if(busy)return;
    busy=true;
    const active=rtc;
    try {
      let playback:Playback|null=null;
      if(playing && active){
        const report=await active.stats();
        if(!live || active!==rtc)return;
        const sample:Playback={sender,codec:"",decodeMs:null,drawMs:null,gaps:intervals.sample(),jitterMs:null,loss:null};
        report.forEach(row=>{
          if(row.type==="inbound-rtp" && row.kind==="video"){
            if(Number.isFinite(row.jitter))sample.jitterMs=Math.round(row.jitter*1000);
            sample.loss=lossPercent(row,packets);
            packets={id:row.id,packetsReceived:row.packetsReceived,packetsLost:row.packetsLost};
            sample.codec=report.get(row.codecId)?.mimeType?.split("/")[1] ?? "";
            sample.decodeMs=frameCost(row.totalDecodeTime,row.framesDecoded,decodeTime,decoded);
            decoded=row.framesDecoded;
            decodeTime=row.totalDecodeTime;
            bytes+=Math.max(0,row.bytesReceived-previous);
            previous=row.bytesReceived;
          }
        });
        sample.drawMs=draws?Math.round(drawMs/draws*10)/10:null;
        playback=sample;
      }
      const now=performance.now(),seconds=(now-sampleAt)/1000;
      limited=!!playback?.sender && receiverLimited(playback.sender.sourceFps,draws/seconds,playback.decodeMs,playback.drawMs);
      const recovery=failure ? {reason:failure,failures,retrySeconds:Math.max(0,Math.ceil((retryAt-now)/1000))} : null;
      sink.stats(Math.round(count/seconds),bytes/seconds,latency,!!playing,playback,recovery);
      sampleAt=now;
      count=bytes=draws=drawMs=0;
    } catch {if(live && active===rtc && active)videoFailed("stats");}
    finally {busy=false;}
  }
  const watchdog=setInterval(()=>void sample(),1000);
  void invoke("remote_browser_watch",{tile,key,onFrame:channel}).then(fallback,fallback);
  return close;
}
