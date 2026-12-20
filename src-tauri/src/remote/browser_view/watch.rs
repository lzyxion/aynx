//! 원격 연결마다 구독을 분리한다. 그림을 한 장 보낸 뒤 수신 확인을 기다린다.
//! WebRTC도 이 구독의 세션과 화면 번호에 묶인다. SDP 이외의 입력은 기존 관문만 통한다.
use super::*;
use std::{
    collections::HashMap,
    net::Ipv4Addr,
    sync::{LazyLock, Mutex},
    time::Duration,
};
use tauri::{
    ipc::{Channel, Response},
    Emitter,
};
use tokio::sync::{oneshot, Notify};
use tokio::time::{sleep, timeout};
static CHANGE: Notify = Notify::const_new();
static VERSION: AtomicU64 = AtomicU64::new(1);
pub(crate) fn changed() {
    VERSION.fetch_add(1, Ordering::Release);
    CHANGE.notify_waiters();
}

struct Feed {
    key: String,
    access: Access,
    tile: String,
    last: Instant,
    stream: u32,
    fps: u8,
    feedback: ReceiverFeedback,
    ready: bool,
    video: Option<Video>,
    ack: Arc<Notify>,
}
struct Video {
    id: String,
    answer: Option<oneshot::Sender<String>>,
    report: Option<VideoReport>,
    pace: SourcePace,
}

// 화면이 멎으면 같은 장을 재조회하는 대신 다음 CDP 프레임이나 입력을 기다린다.
// 마지막 조회 도중에 온 변경도 놓치지 않게 조회 직전의 버전을 보관한다.
#[derive(Default)]
struct SourcePace {
    observed: u64,
    unchanged: u8,
    reads: u32,
    work: Duration,
    capture: u8,
}
impl SourcePace {
    fn measurement(&mut self) -> Option<u16> {
        let work = std::mem::take(&mut self.work);
        work.checked_div(std::mem::take(&mut self.reads))
            .map(|avg| avg.as_millis().min(u16::MAX as u128) as u16)
    }

    fn record(&mut self, version: u64, image: bool) {
        self.observed = version;
        self.unchanged = if image {
            0
        } else {
            self.unchanged.saturating_add(1)
        };
    }

    fn wait_version(&self, seq: u32) -> Option<u64> {
        (seq != 0 && self.unchanged >= 8).then_some(self.observed)
    }
}

async fn wait_for_change(observed: u64) {
    let notified = CHANGE.notified();
    if VERSION.load(Ordering::Acquire) == observed {
        let _ = timeout(Duration::from_millis(230), notified).await;
    }
}

#[derive(Clone, Copy, Default, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Priority {
    #[default]
    Auto = 0,
    Detail = 1,
    Motion = 2,
}

// 수신 기기는 자기 구독의 우선순위와 처리 지연 여부만 알린다.
#[derive(Clone, Copy, Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ReceiverFeedback {
    priority: Priority,
    limited: bool,
}

impl ReceiverFeedback {
    fn reply(self, fps: u8) -> Vec<u8> {
        vec![fps, self.priority as u8, u8::from(self.limited)]
    }
}

// 메인 창의 영상 통계 중 정해진 숫자만 해당 구독에 돌려준다. ICE 주소와 장치 이름은 보내지 않는다.
#[derive(Clone, Copy, serde::Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoReport {
    #[serde(default)]
    capture_level: u8,
    #[serde(default)]
    width: u16,
    #[serde(default)]
    height: u16,
    #[serde(default)]
    read_ms: Option<u16>,
    source_ms: u16,
    source_fps: u16,
    prepare_ms: u16,
    encode_ms: Option<u16>,
    rtt_ms: Option<u16>,
    efficient: Option<bool>,
    level: u8,
    #[serde(default)]
    moving: bool,
}

fn target_fps(fps: Option<u8>) -> u8 {
    if fps == Some(60) {
        60
    } else {
        30
    }
}
static FEEDS: LazyLock<Mutex<HashMap<String, Feed>>> = LazyLock::new(Mutex::default);
fn feeds() -> std::sync::MutexGuard<'static, HashMap<String, Feed>> {
    FEEDS.lock().unwrap_or_else(|e| e.into_inner())
}
fn matches_owner(f: &Feed, w: &Webview) -> bool {
    f.access.label == w.label() && f.access.valid()
}
struct Cleanup(String);
impl Drop for Cleanup {
    fn drop(&mut self) {
        feeds().remove(&self.0);
    }
}

#[tauri::command]
pub async fn remote_browser_watch(
    app: AppHandle,
    webview: Webview,
    state: State<'_, Gateway>,
    tile: String,
    key: String,
    on_frame: Channel<Response>,
) -> Result<(), &'static str> {
    let mut a = access_for(&webview, &state, 0, false)?;
    if tile.is_empty() || tile.len() > 256 || !(8..=64).contains(&key.len()) {
        return Err(OFF);
    }
    let ack = Arc::new(Notify::new());
    let id = crate::token::generate_token().ok_or(OFF)?;
    {
        let mut table = feeds();
        if table.len() >= 32
            || table
                .values()
                .any(|f| f.access.label == a.label && f.key == key)
        {
            return Err(OFF);
        }
        table.insert(
            id.clone(),
            Feed {
                key,
                access: a.clone(),
                tile: tile.clone(),
                last: Instant::now(),
                stream: 0,
                fps: 30,
                feedback: ReceiverFeedback::default(),
                ready: false,
                video: None,
                ack: ack.clone(),
            },
        );
    }
    let _cleanup = Cleanup(id.clone());
    let (mut stream, mut seq) = (0, 0);
    let mut prev = Vec::new();
    let mut sent = Instant::now();
    loop {
        let version = VERSION.load(Ordering::Acquire);
        if !a.valid() {
            break;
        }
        a.delivery = if feeds().get(&id).ok_or(OFF)?.ready {
            Delivery::Status
        } else {
            Delivery::Image
        };
        let began = Instant::now();
        let mut bytes = page(&app, &a, tile.clone(), stream, seq, None)
            .await
            .unwrap_or_default();
        if !a.valid() {
            break;
        }
        (stream, seq) = numbers(&bytes).unwrap_or_default();
        let ready = {
            let mut table = feeds();
            let f = table.get_mut(&id).ok_or(OFF)?;
            if f.stream != stream {
                f.ready = false;
                f.video = None;
                f.stream = stream;
            }
            f.ready
        };
        if ready {
            bytes.truncate(13);
        }
        if ready || a.delivery == Delivery::Status {
            // ACK와 다음 요청 사이에 영상이 멎어도 정지 화면 JPEG를 다시 보낸다.
            seq = 0;
        }
        let mut head = bytes[..bytes.len().min(13)].to_vec();
        if ready && head.len() == 13 {
            head[4..8].fill(0);
        }
        if bytes.len() > 13
            || prev != head
            || sent.elapsed() >= Duration::from_millis(480)
            || stream == 0
        {
            prev = head;
            sent = Instant::now();
            on_frame.send(Response::new(bytes)).map_err(|_| OFF)?;
            timeout(Duration::from_secs(3), ack.notified())
                .await
                .map_err(|_| OFF)?;
        }
        let min = if stream == 0 {
            90
        } else if ready {
            110
        } else {
            33
        };
        sleep(Duration::from_millis(min).saturating_sub(began.elapsed())).await;
        if stream != 0 {
            wait_for_change(version).await;
        }
    }
    Ok(())
}
fn numbers(bytes: &[u8]) -> Option<(u32, u32)> {
    Some((
        u32::from_le_bytes(bytes.get(..4)?.try_into().ok()?),
        u32::from_le_bytes(bytes.get(4..8)?.try_into().ok()?),
    ))
}

#[tauri::command]
pub async fn remote_browser_ack(
    webview: Webview,
    key: String,
    stop: bool,
    video: u32,
    want_video: bool,
    fps: Option<u8>,
    feedback: Option<ReceiverFeedback>,
) -> Result<Option<VideoReport>, &'static str> {
    let mut table = feeds();
    let id = table
        .iter()
        .find(|(_, f)| f.key == key && f.access.label == webview.label())
        .map(|(id, _)| id.clone())
        .ok_or(OFF)?;
    let f = table.get_mut(&id).ok_or(OFF)?;
    if !stop && !f.access.valid() {
        return Err(OFF);
    }
    f.fps = target_fps(fps);
    f.feedback = feedback.unwrap_or_default();
    f.last = Instant::now();
    if !want_video {
        f.video = None;
    }
    f.ready = video != 0 && f.stream == video && f.video.is_some();
    let report = f.video.as_ref().and_then(|v| {
        let mut report = v.report?;
        report.capture_level = v.pace.capture;
        Some(report)
    });
    f.ack.notify_one();
    if stop {
        table.remove(&id);
        changed();
    }
    Ok(report)
}

// Tailscale Serve가 남긴 단일 IPv4만 ICE 목적지로 쓴다. 이 값 자체로 세션을 승인하지 않는다.
pub(crate) fn media_peer(s: &str) -> Option<Ipv4Addr> {
    let ip = s.trim().parse::<Ipv4Addr>().ok()?;
    let [a, b, ..] = ip.octets();
    (a == 100 && (64..128).contains(&b)).then_some(ip)
}
fn clean_offer(sdp: &str, ports: &[u16]) -> bool {
    sdp.len() <= 32768
        && sdp.starts_with("v=0\r\n")
        && !ports.is_empty()
        && ports.len() <= 16
        && ports.iter().all(|p| *p >= 1024)
        && sdp.lines().filter(|l| l.starts_with("m=")).count() == 1
        && sdp
            .lines()
            .any(|l| l.starts_with("m=video 9 UDP/TLS/RTP/SAVPF "))
        && sdp.lines().any(|l| l == "a=recvonly")
        && !sdp.to_ascii_lowercase().contains("candidate:")
        && !sdp.contains("a=ice-options:renomination")
}

#[tauri::command]
pub async fn remote_browser_video(
    app: AppHandle,
    webview: Webview,
    key: String,
    stream: u32,
    sdp: String,
    ports: Vec<u16>,
) -> Result<String, &'static str> {
    if !clean_offer(&sdp, &ports) || stream == 0 {
        return Err(OFF);
    }
    let peer = bridge::media_peer(webview.label()).ok_or(OFF)?;
    let id = crate::token::generate_token().ok_or(OFF)?;
    let (tx, rx) = oneshot::channel();
    let fps = {
        let mut table = feeds();
        let f = table
            .values_mut()
            .find(|f| f.key == key && matches_owner(f, &webview))
            .ok_or(OFF)?;
        if f.access.generation & 8 == 0 || f.stream != stream || f.video.is_some() {
            return Err(OFF);
        }
        f.video = Some(Video {
            id: id.clone(),
            answer: Some(tx),
            report: None,
            pace: SourcePace::default(),
        });
        f.fps
    };
    let result = async {
        let offer = serde_json::json!({
            "id":id,"stream":stream,"sdp":sdp,"peer":peer,"ports":ports,"fps":fps
        });
        app.emit_to("main", "browser-video", offer).map_err(|_| OFF)?;
        let answer = timeout(Duration::from_secs(6), rx)
            .await
            .map_err(|_| OFF)?
            .map_err(|_| OFF)?;
        if !answer.starts_with("v=0\r\n")
            || !answer.lines().any(|line| line.starts_with("m=video "))
        {
            return Err(OFF);
        }
        Ok(answer)
    }
    .await;
    // 협상 중 화면이 바뀌었으면 이전 응답을 버린다. 이전 시도의 실패가
    // 뒤늦게 도착해도 이미 재협상한 송신기를 해제하지 않는다.
    let mut table = feeds();
    let f = table
        .values_mut()
        .find(|f| f.video.as_ref().is_some_and(|v| v.id == id))
        .ok_or(OFF)?;
    if result.is_err() || f.stream != stream || !matches_owner(f, &webview) {
        f.video = None;
        f.ready = false;
        return Err(OFF);
    }
    result
}

// 메인 창은 검사한 화면만 인코딩한다. 상대 기기가 이 명령으로 타일을 지정할 수 없다.
#[tauri::command]
pub async fn remote_browser_source(
    app: AppHandle,
    webview: Webview,
    id: String,
    seq: u32,
    answer: Option<String>,
    stop: bool,
    report: Option<VideoReport>,
) -> Result<Response, &'static str> {
    if webview.label() != "main" {
        return Err(OFF);
    }
    let (mut a, tile, stream, wait_version) = {
        let mut table = feeds();
        let f = table
            .values_mut()
            .find(|f| f.video.as_ref().is_some_and(|v| v.id == id))
            .ok_or(OFF)?;
        if stop {
            f.video = None;
            f.ready = false;
            changed();
            return Ok(Response::new(Vec::new()));
        }
        if !f.access.valid() || f.last.elapsed() >= Duration::from_secs(3) {
            return Err(OFF);
        }
        if let Some(sdp) = answer {
            f.video
                .as_mut()
                .and_then(|v| v.answer.take())
                .ok_or(OFF)?
                .send(sdp)
                .map_err(|_| OFF)?;
            return Ok(Response::new(Vec::new()));
        }
        let video = f.video.as_mut().ok_or(OFF)?;
        if let Some(mut report) = report {
            report.capture_level = report.capture_level.min(2);
            report.read_ms = video.pace.measurement();
            video.report = Some(report);
            return Ok(Response::new(f.feedback.reply(f.fps)));
        }
        (
            f.access.clone(),
            f.tile.clone(),
            f.stream,
            video.pace.wait_version(seq),
        )
    };
    if let Some(version) = wait_version {
        wait_for_change(version).await;
    }
    let version = VERSION.load(Ordering::Acquire);
    // CDP는 화면별로 한 개다. 같은 화면의 활성 송신기 중 가장 낮은 상한을
    // 적용하되 요청 단계와 실제 적용 단계를 구분해 서로의 하향 요청을 되먹이지 않는다.
    let capture = feeds()
        .values()
        .filter(|f| {
            f.stream == stream
                && f.access.generation == a.generation
                && f.last.elapsed() < Duration::from_secs(3)
        })
        .filter_map(|f| f.video.as_ref()?.report.map(|r| r.capture_level))
        .max()
        .unwrap_or(0);
    a.delivery = Delivery::Video(capture);
    let began = Instant::now();
    let bytes = page(&app, &a, tile, stream, seq, None).await.ok_or(OFF)?;
    let elapsed = began.elapsed();
    if numbers(&bytes).ok_or(OFF)?.0 != stream || !a.valid() {
        return Err(OFF);
    }
    let mut table = feeds();
    let video = table
        .values_mut()
        .filter(|f| f.stream == stream && f.last.elapsed() < Duration::from_secs(3))
        .find_map(|f| f.video.as_mut().filter(|v| v.id == id))
        .ok_or(OFF)?;
    video.pace.record(version, bytes.len() > 13);
    video.pace.capture = capture;
    if bytes.len() > 13 && wait_version.is_none() {
        video.pace.reads = video.pace.reads.saturating_add(1);
        video.pace.work += elapsed;
    }
    Ok(Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn browser_view_read_time_ignores_empty_windows_and_resets() {
        let mut pace = SourcePace::default();
        assert_eq!(pace.measurement(), None);
        pace.reads = 2;
        pace.work = Duration::from_millis(36);
        assert_eq!(pace.measurement(), Some(18));
        assert_eq!(pace.measurement(), None);
        assert!(pace.work.is_zero());
    }

    #[test]
    fn browser_view_video_waits_only_after_repeated_unchanged_frames() {
        let mut pace = SourcePace::default();
        for _ in 0..8 {
            assert_eq!(pace.wait_version(1), None);
            pace.record(42, false);
        }
        assert_eq!(pace.wait_version(1), Some(42));
        assert_eq!(pace.wait_version(0), None);
        pace.record(43, true);
        assert_eq!(pace.wait_version(1), None);
    }

    #[test]
    fn browser_view_feedback_is_bounded_and_defaults_to_auto() {
        assert_eq!(ReceiverFeedback::default().reply(30), [30, 0, 0]);
        let parse = serde_json::from_str::<ReceiverFeedback>;
        assert_eq!(
            parse(r#"{"priority":"motion","limited":true}"#)
                .unwrap()
                .reply(60),
            [60, 2, 1]
        );
        assert!(parse(r#"{"priority":"other","limited":false}"#).is_err());
        assert!(parse(r#"{"priority":"auto","limited":false,"fps":90}"#).is_err());
    }

    #[test]
    fn browser_view_only_allows_explicit_sixty() {
        for fps in [None, Some(0), Some(30), Some(59), Some(61), Some(255)] {
            assert_eq!(target_fps(fps), 30);
        }
        assert_eq!(target_fps(Some(60)), 60);
    }
    #[test]
    fn browser_view_media_only_accepts_tailscale_and_single_video() {
        for ip in [
            "127.0.0.1",
            "100.128.0.0",
            "100.63.255.255",
            "100.64.0.1, 100.64.0.2",
            "example.org",
        ] {
            assert!(media_peer(ip).is_none());
        }
        assert!(media_peer("100.64.0.1").is_some());
        let offer = "v=0\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=recvonly\r\n";
        assert!(clean_offer(offer, &[52130]));
        for extra in [
            "m=audio 9 RTP/AVP 0",
            "a=candidate:1",
            "a=Candidate:1",
            "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
        ] {
            assert!(!clean_offer(&format!("{offer}{extra}"), &[52130]));
        }
        assert!(!clean_offer(offer, &[443]));
    }
}
