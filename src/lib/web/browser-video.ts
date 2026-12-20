// SDP는 관문이 교환한다. 수신 측이 열어 둔 UDP 포트만 메인 창에 알리고
// 메인 창은 관문에서 확인한 tailnet 주소로만 후보를 만든다. STUN/TURN 서버는 쓰지 않는다.
import { invoke } from "$lib/ipc";
import { frameData } from "./remote-view";
import { frameCost, motionWindow, playbackTarget, preferEfficient, qualityController, videoLimits, type VideoPriority, type VideoRate, type VideoReport } from "./browser-quality";
import { latestFrame, videoReader, videoSource } from "./browser-track";
import { captureController, type VideoFailure } from "./browser-quality";

export interface Offer {
  id:string; stream:number; peer:string; sdp:string; ports:number[]; fps?:VideoRate;
}

export function signalOnly(sdp:string) {
  return sdp.split(/\r?\n/).filter(line=>!/^a=(candidate:|end-of-candidates|remote-candidates:)/i.test(line))
    .map(line=>line.startsWith("c=")?"c=IN IP4 0.0.0.0":line).join("\r\n");
}

const wait = (ms:number) => new Promise<void>(resolve=>setTimeout(resolve,ms));
function selectedPair(stats:RTCStatsReport, peer:string) {
  let selected:{currentRoundTripTime?:number;availableOutgoingBitrate?:number}|undefined;
  stats.forEach(row=>{
    if(row.type!=="transport" || !row.selectedCandidatePairId)return;
    const pair=stats.get(row.selectedCandidatePairId);
    const other=pair && stats.get(pair.remoteCandidateId);
    if(other?.protocol==="udp" && other.address===peer)selected=pair;
  });
  return selected;
}

export async function streamPage({id,stream,peer,sdp,ports,fps=30}:Offer) {
  const source=(seq:number,answer:string|null=null,stop=false,report?:VideoReport)=>
    invoke<ArrayBuffer>("remote_browser_source",{id,seq,answer,stop,report});
  const pc=new RTCPeerConnection({iceServers:[]});
  let output:ReturnType<typeof videoSource>|undefined;
  try {
    if(/candidate:/i.test(sdp) || signalOnly(sdp)!==sdp) return;
    await pc.setRemoteDescription({type:"offer",sdp});
    if(pc.getTransceivers().length!==1 || pc.getReceivers()[0].track.kind!=="video")return;
    output=videoSource();
    const {track}=output;
    track.contentHint="detail";
    const sender=pc.addTrack(track,new MediaStream([track]));
    await preferEfficient(pc.getTransceivers()[0],fps);
    await pc.setLocalDescription(await pc.createAnswer());
    await source(0,signalOnly(pc.localDescription!.sdp));
    for (const [i,port] of ports.entries()) {
      await pc.addIceCandidate({sdpMLineIndex:0,candidate:`candidate:${i+1} 1 udp 2130706431 ${peer} ${port} typ host`});
    }
    const deadline=performance.now()+5500;
    // 연결 상태가 먼저 바뀌고 선택 경로의 통계가 한 박자 늦을 수 있다.
    // 허용된 목적지를 확인할 때까지 원본 요청도 시작하지 않는다.
    while(pc.connectionState!=="connected" || !selectedPair(await pc.getStats(),peer)){
      if(performance.now()>deadline || pc.connectionState==="failed") return;
      await wait(75);
    }
    const adapt=qualityController();
    const capture=captureController();
    const inMotion=motionWindow();
    let level=0, rate:number=fps;
    let reporting=false, moving=false, receiverLimited=false, retune=false;
    let priority:VideoPriority="auto";
    function needsTune(nextMotion:boolean){
      return retune || (moving!==nextMotion && priority!=="detail");
    }
    async function tune(){
      const limits=videoLimits(fps,level,priority,moving);
      track.contentHint=priority==="motion" || (priority==="auto" && moving) ? "motion" : "detail";
      rate=limits.maxFramerate;
      try {
        const params=sender.getParameters();
        Object.assign(params.encodings[0],limits);
        await sender.setParameters(params);
      } catch { /* 송신 설정을 지원하지 않으면 캡처 주기만 바꾼다. */ }
    }
    await tune();
    async function publish(report:VideoReport,quality:number){
      reporting=true;
      try {
        const reply=await source(0,null,false,report);
        if(pc.connectionState!=="connected")return;
        const target=playbackTarget(reply);
        receiverLimited=target.receiverLimited;
        if(target.fps!==fps || target.priority!==priority || quality!==level){
          fps=target.fps;
          priority=target.priority;
          level=quality;
          retune=true;
        }
      } catch {
        // 영상 권한이 만료된 경우에도 보고 요청이 거절된다.
        pc.close();
      } finally {reporting=false;}
    }
    async function read(seq:number){
      const start=performance.now();
      const bytes=await source(seq);
      return {bytes,elapsed:performance.now()-start};
    }
    let seq=0,painted=0,since=performance.now(),next=since;
    const startup=since;
    let frames=0,reads=0,waitMs=0,prepareMs=0,encoded=0,seconds=0,unchanged=0;
    while(pc.connectionState==="connected"){
      // 정지 후 첫 장은 관문에서 변경을 기다린다. 대기 전에 읽은 경로 통계로 보내지 않는다.
      const idle=unchanged>=8;
      const [result,stats]=idle ? [await read(seq),await pc.getStats()] as const : await Promise.all([read(seq),pc.getStats()]);
      const pair=selectedPair(stats,peer);
      if(!pair || pc.connectionState!=="connected")return;
      const frame=frameData(result.bytes);
      if(frame.stream!==stream)return;
      const received=performance.now();
      unchanged=frame.data ? 0 : unchanged+1;
      // 움직임 전환과 비동기 통계 회신이 겹쳐도 송신 설정 변경은 한 번에 하나만 한다.
      const nextMotion=inMotion(frame.moving,received);
      const update=needsTune(nextMotion);
      moving=nextMotion;
      if(update){
        retune=false;
        await tune();
        if(pc.connectionState!=="connected")return;
      }
      // 정지 화면의 연결 유지용 반복은 원본 프레임 수에 넣지 않는다.
      // 처음부터 정지한 화면은 수신 트랙 준비 도중 첫 장을 놓칠 수 있다.
      // 연결과 원본 변경은 따로 감시하므로 정지 화면을 매초 다시 인코딩할 필요가 없다.
      const repeat=received-startup<1300 ? 200 : 5000;
      if(frame.data || (seq && (update || received-painted>repeat))){
        await output.draw(frame.data);
        painted=performance.now();
        if(frame.data){
          seq=frame.seq;
          frames++;
          if(!idle){reads++;waitMs+=result.elapsed;}
          prepareMs+=painted-received;
        }
      }
      const now=performance.now();
      if(now-since>=1000){
        const rttMs=pair.currentRoundTripTime==null?null:Math.round(pair.currentRoundTripTime*1000);
        const report:VideoReport={
          width:output.width,height:output.height,captureLevel:0,
          sourceMs:Math.round(waitMs/Math.max(1,reads)),sourceFps:Math.round(1000*frames/(now-since)),
          prepareMs:Math.round(prepareMs/Math.max(1,frames)),rttMs,level,moving,encodeMs:null,efficient:null,
        };
        let loss:number|undefined,limited:string|undefined;
        stats.forEach(row=>{
          if(row.kind!=="video")return;
          if(row.type==="remote-inbound-rtp")loss=row.fractionLost;
          if(row.type!=="outbound-rtp")return;
          limited=row.qualityLimitationReason;
          report.efficient=row.powerEfficientEncoder ?? null;
          report.encodeMs=frameCost(row.totalEncodeTime,row.framesEncoded,seconds,encoded);
          seconds=row.totalEncodeTime;
          encoded=row.framesEncoded;
        });
        report.captureLevel=capture(reads,report,fps);
        const quality=adapt({loss,limited,rttMs,available:pair.availableOutgoingBitrate,receiverLimited,
          idle:report.sourceFps<5 && !moving});
        // 관문 ACK나 통계 응답을 기다리며 프레임을 멈추지 않는다. 전송 중에는 보고를 쌓지 않는다.
        if(!reporting)void publish(report,quality);
        since=now;
        frames=reads=waitMs=prepareMs=0;
      }
      // 타이머 반올림을 누적하지 않고 밀린 프레임은 건너뛴다.
      const interval=unchanged>=8 && !moving ? 55 : 1000/rate;
      next=Math.max(next+interval,performance.now());
      if(next>performance.now())await wait(next-performance.now());
    }
  } finally {
    output?.stop();
    pc.close();
    void source(0,null,true).catch(()=>{});
  }
}

export type DrawVideo = (frame:VideoFrame|HTMLVideoElement,width:number,height:number)=>void;

export function receiveVideo(key:string,stream:number,draw:DrawVideo,failed:(reason:VideoFailure)=>void) {
  const pc=new RTCPeerConnection({iceServers:[]});
  const video=document.createElement("video");
  video.muted=true;
  video.playsInline=true;
  let closed=false;
  let stage:VideoFailure="offer";
  let deadline=performance.now()+8000;
  let received=false;
  let callback=0;
  let reader:ReadableStreamDefaultReader<VideoFrame>|undefined;
  const pending=latestFrame(frame=>{
    try {draw(frame,frame.displayWidth,frame.displayHeight);}
    catch {fail("draw");}
  });
  const timer=setInterval(()=>{
    // 정지한 영상은 같은 프레임이 생략될 수 있다. 첫 장 이후에는 구독의 원본 번호로 멎음을 판정한다.
    if(["failed","closed","disconnected"].includes(pc.connectionState))fail(received?"closed":"connect");
    else if(!received && performance.now()>deadline)fail(pc.connectionState==="connected"?"first":stage);
  },400);
  function stop(){
    if(closed)return;
    closed=true;
    clearInterval(timer);
    pending.clear();
    if(callback) video.cancelVideoFrameCallback(callback);
    void reader?.cancel().catch(()=>{});
    video.srcObject=null;
    pc.ontrack=null;
    pc.onicecandidate=null;
    pc.close();
  }
  function fail(reason:VideoFailure){if(!closed){stop();failed(reason);}}
  function next(){
    if(closed)return;
    if(video.videoWidth && video.videoHeight){
      received=true;
      try {draw(video,video.videoWidth,video.videoHeight);}
      catch {fail("draw");return;}
    }
    callback=video.requestVideoFrameCallback(next);
  }
  async function consume(frames:ReadableStreamDefaultReader<VideoFrame>){
    try {
      while(!closed){
        const {value,done}=await frames.read();
        if(done){fail("closed");return;}
        if(closed){value.close();return;}
        received=true;
        pending.push(value);
      }
    } finally {frames.releaseLock();}
  }
  pc.ontrack=e=>{
    if(closed)return;
    reader=videoReader(e.track);
    if(reader){
      void consume(reader).catch(()=>fail("closed"));
      return;
    }
    video.srcObject=new MediaStream([e.track]);
    void video.play().then(()=>{ if(!closed)callback=video.requestVideoFrameCallback(next); }).catch(()=>fail("draw"));
  };
  async function connect(){
    pc.addTransceiver("video",{direction:"recvonly"});
    const ports=new Set<number>();
    pc.onicecandidate=({candidate:c})=>{
      if(c?.protocol==="udp" && c.type==="host" && c.port && c.port>=1024 && ports.size<16) ports.add(c.port);
    };
    await pc.setLocalDescription(await pc.createOffer());
    for(let n=0;n<20 && !closed && pc.iceGatheringState!=="complete";n++)await wait(60);
    if(closed)return;
    if(!ports.size){fail("ports");return;}
    const sdp=signalOnly(pc.localDescription!.sdp);
    stage="answer";
    const answer=await invoke<string>("remote_browser_video",{key,stream,sdp,ports:[...ports]});
    if(closed)return;
    // 협상 응답 대기 시간이 첫 프레임의 대기 예산을 소진하지 않게 한다.
    deadline=performance.now()+6500;
    await pc.setRemoteDescription({type:"answer",sdp:signalOnly(answer)});
    stage="connect";
  }
  void connect().catch(()=>fail(stage));
  return {stop,stats:()=>pc.getStats()};
}
