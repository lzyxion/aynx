// 페이지 전용 CDP 프레임만 송신 캔버스에 그린다.
// 창 전체를 찍으면 타일 위의 앱 알림이 섞일 수 있다. 화면 캡처 권한은 요청하지 않는다.
type Decoder = {
  decode():Promise<{image:VideoFrame}>;
  close():void;
};
const extensions = globalThis as typeof globalThis & {
  MediaStreamTrackProcessor?:new(options:{track:MediaStreamTrack;maxBufferSize:number})=>{readable:ReadableStream<VideoFrame>};
  ImageDecoder?:new(options:{type:string; data:Uint8Array})=>Decoder;
};

// 영상 요소의 표시 주기와 캔버스 갱신이 어긋나면 이미 디코딩한 장도 건너뛴다.
// 읽는 동안 밀린 장은 브라우저가 버리도록 한 장만 요청한다.
export function videoReader(track:MediaStreamTrack){
  const Processor=extensions.MediaStreamTrackProcessor;
  if(!Processor)return;
  try {return new Processor({track,maxBufferSize:1}).readable.getReader();}
  catch {return undefined;}
}

// 여러 장이 한꺼번에 도착하면 다음 화면 갱신에는 가장 최근 한 장만 그린다.
// 문서 변경이나 잠금 때는 그리기를 취소하고 보유한 프레임도 즉시 닫는다.
export function latestFrame(draw:(frame:VideoFrame)=>void){
  let pending:VideoFrame|undefined;
  let job:number|undefined;
  function paint(){
    job=undefined;
    const frame=pending;
    pending=undefined;
    if(!frame)return;
    try {draw(frame);}
    finally {frame.close();}
  }
  return {
    push(frame:VideoFrame){
      pending?.close();
      pending=frame;
      job??=requestAnimationFrame(paint);
    },
    clear(){
      if(job!==undefined)cancelAnimationFrame(job);
      job=undefined;
      pending?.close();
      pending=undefined;
    },
  };
}

// WebView2에서 직접 시각을 붙인 프레임을 트랙에 쓰면 수신 시각이 주기적으로 튄다.
// 캡처 시각은 브라우저에 맡기고, 새 화면이나 연결 유지용 프레임만 요청한다.
export function videoSource(){
  const surface=document.createElement("canvas");
  const ctx=surface.getContext("2d",{alpha:false})!;
  const manual=typeof CanvasCaptureMediaStreamTrack!=="undefined" &&
    typeof CanvasCaptureMediaStreamTrack.prototype.requestFrame==="function";
  const track=surface.captureStream(manual?0:60).getVideoTracks()[0] as CanvasCaptureMediaStreamTrack;
  let Decoder=extensions.ImageDecoder;
  async function decode(data:Uint8Array){
    if(Decoder){
      try {
        const decoder=new Decoder({type:"image/jpeg",data});
        try {return (await decoder.decode()).image;}
        finally {decoder.close();}
      } catch {Decoder=undefined;}
    }
    return createImageBitmap(new Blob([data],{type:"image/jpeg"}));
  }
  return {
    track,
    get width(){return surface.width;},
    get height(){return surface.height;},
    async draw(data:Uint8Array|null){
      if(data){
        const image=await decode(data);
        try {
          const width="displayWidth" in image?image.displayWidth:image.width;
          const height="displayHeight" in image?image.displayHeight:image.height;
          if(surface.width!==width || surface.height!==height){
            surface.width=width;
            surface.height=height;
          }
          ctx.drawImage(image,0,0);
        } finally {image.close();}
      } else ctx.drawImage(surface,0,0);
      if(manual)track.requestFrame();
    },
    stop(){
      track.stop();
      // 트랙의 참조가 남아 있어도 1080p 캔버스 버퍼는 즉시 반납한다.
      surface.width=surface.height=0;
    },
  };
}
