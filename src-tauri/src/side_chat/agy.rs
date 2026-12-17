//! Antigravity 어댑터 — `agy acp`(Agent Client Protocol 1 · stdio 줄 단위 JSON-RPC). 채팅 타일([`Agy::tile`])과 사이드 채팅([`Agy::side`])이 쓴다. 순수
//! (docs/log/2026-12-01-agy-chat-tile-contract.md · 2026-12-02-agy-side-chat-contract.md).
//!
//! - 사이드 갈래: 모드는 띄울 때 `default` 로 고정(실패하면 띄우기 실패) · 모드 칩 사건 · 모드 바꾸기 · 모델 되돌리기 없음 · 카드 `input` 없음 ·
//!   지침은 agy 가 `_meta.antigravity.systemPrompt.append` 능력을 알렸을 때만 세션 열기 줄의 `_meta` 로. 권한 답의 고정 규칙은 감싸는 층(`agy_side`)이 정한다.
//!
//! - 턴의 끝은 `session/prompt` 요청의 **답**이다(턴 시작 알림이 없다) — 보내는 순간 턴을 연다. 도는 중의 둘째 prompt 는 agy 가 첫 턴 **뒤에**
//!   돌리므로(끼워 넣기가 아니다) 턴이 도는 동안 [`Adapter::steer`] 는 `Hold` 다.
//! - 권한 선택지는 한 번 허용 · 한 번 거절 둘뿐(늘 허용 없음) · 요청 id 는 문자열이라 받은 값 그대로 돌려준다. 끊기는 대기 카드에 `cancelled` 로 답한다(ACP 규약).
//!   어댑터는 권한 요청에 스스로 허용으로 답하지 않는다.
//! - 채팅 타일은 `clientCapabilities.elicitation.form` 을 알려 `ask_question`(`elicitation/create`)을 질문 카드로 받는다(사이드 채팅은 싣지 않는다).
//!   답은 사람의 [`Adapter::encode_tile_answer`] 뿐(`action: "accept"`), 거절은 `decline`, 끊기는 `cancel` 이다.
//! - 채팅 타일은 `available_commands_update` 를 [`Ev::Commands`] 로 싣고, [`Adapter::encode_compact`] 로 지침 없는 `/compact` 턴을 보낸다(사이드 채팅은 싣지 않는다).
//! - 채팅 타일은 순수 ACP 신호만으로 백그라운드 셸 · 하위 에이전트를 [`Ev::Task`] · [`Ev::BackgroundTasks`] 로 옮긴다(사이드 채팅은 싣지 않는다 ·
//!   `agy 1.5.22 acp` 실측): `run_command` 가 `in_progress` 인 채로 다음 단계(`agent_message_chunk` · `usage_update`)가 진행되면 백그라운드 셸로 승격하고,
//!   `invoke_subagent` 는 호출 자체가 완료(스폰)된 뒤에도 턴이 끝날 때까지 실행 중 에이전트로 유지하며 `<하위-uuid>:<call_id>` 도구 줄은 해당 에이전트의 `activity` 로
//!   접는다(`Prompt` 는 읽지 않는다). 도구 수는 세지 않는다 — agy 가 하위 도구 호출을 일부만 알려 실제보다 적게 나온다(토큰도 주지 않는다).
//!   개별 작업 중지 RPC 가 없어 `encode_stop_task` 는 기본 `unsupported` 다. 셸 출력은 끝 줄(`completed` · `failed`)의 `rawOutput` 에만 온다
//!   (`agy 1.5.30 acp` 실측 — 도는 동안의 조각 없음) — 백그라운드 셸만 그 꼬리를 쥐어 당김 op 에 답한다([`Adapter::task_output`] · 사건에 싣지 않는다).
//!   agy 의 디스크 파일 · 내부 형식은 읽지 않는다(공식 ACP 로 온 것만).
//! - `trustedWorkspaces` 로 편집을 묻지 않던 동작(1.5.22 녹화)은 1.5.30 실측에서 재현되지 않는다 — 신뢰한 폴더여도 `default` 모드는 편집을 묻고,
//!   CLI `settings.json` 의 `permissions` 규칙도 싣지 않는다. 공유 `~/.gemini/config/config.json` 의 `userSettings.globalPermissionGrants` 허용은 ACP 에서도
//!   먹어 묻지 않고 돈다(docs/log/2026-12-13-orchestration-in-tile.md 11.1). 앱은 어느 쪽이든 덮지 않는다(묻는 것만 카드로 낸다). 판이 바뀌면 다시 잰다.
//! - `run_workflow`(파이썬 스크립트 · `kind: "other"`) 카드는 설명 글에 스크립트 원문을 싣는다(숨은 서식 문자는 드러냄 · 잘림) — 제목만으로는 무엇을 허용하는지 모른다.
//! - MCP 도구 호출의 권한 요청은 `call_mcp_tool` · `kind: "execute"` · `rawInput{ServerName, ToolName, Arguments}` 로 온다(1.5.30) — 명령 카드가 아니라 MCP 카드다.
//!   MCP 로 보는 것은 그 도구 이름 · kind 일 때뿐이다(인자 키만 붙은 명령 · 편집은 원래 종류) · 그 이름인데 꼴이 어긋나면 카드 없이 거절한다.
//!   실시간 도구 줄(`tool_call`)도 같은 인자로 `mcp__서버__도구` 를 푼다 — 제목은 `MCP Tool <도구>` 뿐이다(표시만).
//! - 모델 id 는 두 벌 — 칩 값은 `configOptions.model` 의 밑 이름이고, 강도 목록은 `availableModels` 의 `<밑>-<강도>` 에서 짓는다(`session/set_model` 은 쓰지 않는다).
//! - MCP 는 받은 것만 세션 열기 줄(`session/new` · `session/resume` 의 `mcpServers`)에 싣는다 — Aynx 세션 서버(HTTP · Bearer 토큰) 먼저, 그다음 사람이 고른
//!   외부 서버(서버가 준비한 실행 모양 그대로 — stdio 는 `mcp-run` 도우미 인자 · HTTP 는 헤더 프록시 URL, 티켓이 든다). HTTP 가 하나라도 있으면
//!   `--process-per-session` 을 단다 — agy 는 그때만 `mcpCapabilities.http` 를 알린다(1.5.21 실측). 능력이 없으면 HTTP 만 빼고 `mcp-unavailable` 알림(stdio 는 남는다).
//!   토큰 · 티켓 · 프록시 URL · 도우미 경로는 그 한 줄에만 — `Ev` · 알림 · 오류 글에 싣지 않고, 든 구조는 `Debug` 를 파생하지 않는다. 클라이언트 fs · terminal 능력은 알리지 않는다.
//! - 로그인이 없으면 오류 -32000 — 자격 증명은 agy 가 쥔다.

use std::collections::{BTreeMap, BTreeSet, VecDeque};

use serde_json::{json, Value};

use super::event::{
    cap, clip, commands_ev, effort_ok, model_ok, one_line, semver3, slash_desc, slash_name_ok, str_of, task_id_ok, task_label, task_text, tile_input, uuid_ok, word_ok,
    BgTask, Cli, CompactPhase, Decision, Dropped, Ev, Mode, Outcome, PermKind, ResolvedBy, SlashCommand, Step, Steer, TaskView, TileAnswer, UserImage,
    BG_TASKS_MAX, COMMANDS_MAX, DETAIL_MAX, FILE_REF_PREFIX, HINT_BYTES,
};
use super::task_out::{Ring, TaskOutput};
use super::{speed::SpeedMeter, Adapter};

/// 확인한 버전의 시작 — 같은 major · minor 의 이 patch 이상. 그 밖은 `notice{untested-version}` 만 낸다.
pub(crate) const TESTED_FROM: [u64; 3] = [1, 5, 21];

pub(crate) fn tested(version: Option<&str>) -> bool {
    version.and_then(semver3).is_some_and(|v| v[..2] == TESTED_FROM[..2] && v[2] >= TESTED_FROM[2])
}

/// 프로듀서 에이전트가 잡히지 않았다 — 알림 낱말이자 거절 이유 코드.
pub(crate) const AGENT_NOT_APPLIED: &str = "agy-agent-not-applied";
/// 프로듀서에 필요한 능력(지침 `_meta` · HTTP MCP · 갈라 오기)이 없다.
pub(crate) const PRODUCER_UNSUPPORTED: &str = "agy-producer-unsupported";
/// 확인한 판 밖 — 프로듀서는 띄우지 않는다(에이전트 파일 · 명령 목록의 뜻이 판에 묶여 있다).
pub(crate) const UNTESTED_VERSION: &str = "agy-untested-version";
/// 갈라 오기를 알리지 않는 판 — 채팅 타일 · 프로듀서 모두 끊는다.
pub(crate) const FORK_UNSUPPORTED: &str = "agy-fork-unsupported";

/// **기본 에이전트에만 있는 명령**(1.5.30 실측 — 기본 · 이름이 틀린 `--agent` · 그 에이전트를 잃은 resume 은 20개 중 이것들을 알리고,
/// `inheritCustomizations: false` 앱 에이전트는 `plan` · `learn` 둘만 알렸다). 하나라도 보이면 앱 에이전트가 잡히지 않은 것이다.
pub(crate) const DEFAULT_AGENT_COMMANDS: [&str; 11] =
    ["swarm", "run-workflow", "teamwork", "goal", "compact", "schedule", "browser", "grill-me", "boost", "agy-customizations", "antigravity-guide"];

/// 순수 — 명령 목록이 기본 에이전트의 것인가.
pub(crate) fn default_agent_commands(names: &[String]) -> bool {
    names.iter().any(|n| DEFAULT_AGENT_COMMANDS.contains(&n.as_str()))
}

/// 칩 값 — Claude 채팅 타일과 같은 낱말. `WIRE_MODES` 와 자리가 짝이다.
pub(crate) const TILE_MODES: [&str; 4] = ["default", "acceptEdits", "auto", "plan"];
const WIRE_MODES: [&str; 4] = ["default", "accept-edits", "auto", "plan"];
/// `availableModels` 에서 강도를 찾는 낱말 — 목록의 순서다.
const EFFORTS: [&str; 4] = ["low", "medium", "high", "xhigh"];

const UNSUPPORTED: i64 = -32601;
const AUTH_REQUIRED: i64 = -32000;
/// 기억하는 작업 상한 — Claude 어댑터 · 서버(`TASKS_KEEP`)와 같다. 끝난 백그라운드 셸의 출력 꼬리 상한.
const TASKS_MAX: usize = 64;
const SHELL_OUTS_MAX: usize = 16;

fn wire_mode(m: &str) -> Option<&'static str> {
    TILE_MODES.iter().position(|x| *x == m).map(|i| WIRE_MODES[i])
}

fn tile_mode(w: &str) -> Option<&'static str> {
    WIRE_MODES.iter().position(|x| *x == w).map(|i| TILE_MODES[i])
}

/// 채팅 타일 인자 재료 — 인자는 `acp` 하나뿐이고 나머지는 악수 뒤의 줄로 싣는다.
pub(crate) struct TileOpts<'a> {
    pub exe: &'a str,
    /// Fork 는 악수 뒤 `session/fork`(능력을 알리지 않으면 `agy-fork-unsupported` 로 끊는다).
    pub mode: Mode<'a>,
    /// 절대 경로.
    pub cwd: &'a str,
    pub model: &'a str,
    /// 이어 가는 대화의 처음 모델 · 강도(서버가 기억한 것) — 고르지 않은 칸에 싣는다. 어댑터는 고르지 않은 것으로 다룬다.
    pub first_model: Option<&'a str>,
    pub first_effort: Option<&'a str>,
    pub effort: Option<&'a str>,
    /// 사람이 그 타일에서 고른 · 새 타일이 물려받은 모드([`TILE_MODES`]). `None` = agy 설정 그대로.
    pub perm_mode: Option<&'a str>,
    pub client_version: &'a str,
    /// Aynx 세션 서버(서버가 지은 값) — `None` 이고 외부도 없으면 `mcpServers: []`.
    pub mcp: Option<AynxMcp<'a>>,
    /// 사람이 고른 외부 서버 — 서버가 준비한 실행 모양(티켓 · 프록시 URL 이 든다 · 비밀 값 · 헤더 값은 없다).
    pub external: &'a [crate::agent_mcp::McpServer],
}

/// `Debug` 를 파생하지 않는다(토큰).
pub(crate) struct AynxMcp<'a> {
    pub name: &'a str,
    pub url: &'a str,
    pub token: &'a str,
}

/// 서버 하나를 세션 열기 줄에 — 실측 모양 그대로.
fn mcp_entry(name: &str, url: &str, token: &str) -> Value {
    json!({"type": "http", "name": name, "url": url, "headers": [{"name": "Authorization", "value": format!("Bearer {token}")}]})
}

/// 실을 외부 서버 — Aynx 이름 · 앞선 같은 이름 · 실행 모양이 아닌 것은 뺀다(Claude 처럼 Aynx 서버를 덮지 않는다).
fn carried<'b>(o: &TileOpts<'b>) -> Vec<&'b crate::agent_mcp::McpServer> {
    let ours = o.mcp.as_ref().map(|m| m.name);
    let mut seen = BTreeSet::new();
    o.external
        .iter()
        .filter(|s| Some(s.name.as_str()) != ours && crate::agent_mcp::launch_ok(s) && seen.insert(s.name.as_str()))
        .collect()
}

/// 외부 서버 하나 — 실측 모양(stdio 는 `type` 없음). 환경 · 머리글은 비운다 — 값은 브로커 · 프록시가 붙인다.
fn ext_entry(s: &crate::agent_mcp::McpServer) -> ExtEntry {
    let http = s.transport == "http";
    let entry = if http {
        json!({"type": "http", "name": s.name, "url": s.url.as_deref().unwrap_or_default(), "headers": []})
    } else {
        json!({"name": s.name, "command": s.command.as_deref().unwrap_or_default(), "args": s.args, "env": []})
    };
    ExtEntry { name: s.name.clone(), http, entry }
}

/// 작업자 턴(`orchestration::agy_acp`)의 세션 열기 줄도 같은 꼴 — `(HTTP 인가, 항목)`. 토큰이 든 값이라 로그 · 사건에 싣지 않는다.
pub(crate) fn aynx_entry(name: &str, url: &str, token: &str) -> Value {
    mcp_entry(name, url, token)
}

pub(crate) fn external_entry(s: &crate::agent_mcp::McpServer) -> (bool, Value) {
    let e = ext_entry(s);
    (e.http, e.entry)
}

/// `Debug` 를 파생하지 않는다(티켓 · 프록시 URL).
struct ExtEntry {
    name: String,
    http: bool,
    entry: Value,
}

pub(crate) fn tile_argv(o: &TileOpts<'_>) -> Result<Vec<String>, &'static str> {
    if !model_ok(o.model) || [o.effort, o.first_model, o.first_effort].into_iter().flatten().any(|w| !word_ok(w)) {
        return Err("bad-model");
    }
    match o.mode {
        Mode::Resume { conv: c } | Mode::Fork { from: c } if !uuid_ok(c) => return Err("bad-conversation"),
        _ => {}
    }
    if o.perm_mode.is_some_and(|m| !TILE_MODES.contains(&m)) {
        return Err("bad-mode");
    }
    let mut argv = vec![o.exe.to_string(), "acp".to_string()];
    // 이 인자 없이는 agy 가 HTTP MCP 능력을 알리지 않는다 — stdio 만이면 달지 않는다
    if o.mcp.is_some() || carried(o).iter().any(|s| s.transport == "http") {
        argv.push("--process-per-session".to_string());
    }
    Ok(argv)
}

/// `mcp_<서버>_<도구>` → `mcp__<서버>__<도구>` — 이름을 모르는 서버(사용자 agy 설정)는 첫 `_` 에서 자른다(서버 이름에 `_` 가 있으면 틀린다).
pub(crate) fn mcp_name(name: &str) -> Option<String> {
    let (server, tool) = name.strip_prefix("mcp_")?.split_once('_')?;
    (!server.is_empty() && !tool.is_empty()).then(|| format!("mcp__{server}__{tool}"))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Setup {
    Model,
    Effort,
    Mode,
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Req {
    Initialize,
    Session,
    /// 띄울 때의 고르기 — 모두 답을 받은 뒤에 준비다.
    Setup(Setup),
    Prompt,
    Compact { pre_tokens: Option<u64> },
    Model(String),
    ModelDefault(String),
    Effort(Option<String>),
    Mode(&'static str),
}

/// `elicitation/create` 질문 하나 — 선택지 `(const 값, 표시 이름)` 순서 유지.
struct ElicitQuestion {
    key: String,
    other_key: Option<String>,
    multi: bool,
    options: Vec<(String, String)>,
}

enum PendingKind {
    /// `read_path` = 읽기 · 검색 요청의 대상 경로(있을 때만 — 프로듀서 감싸개가 저장소 안인지 본다).
    Permission { allow: Option<String>, deny: Option<String>, read_tool: bool, read_path: Option<String> },
    Elicitation { input: Value, questions: Vec<ElicitQuestion> },
}

/// 답에는 받은 id 를 그대로 돌려준다. 선택지 id 는 요청이 준 것만 싣는다.
struct Pending {
    raw_id: Value,
    kind: PendingKind,
}

/// 아직 백그라운드로 승격되지 않은 본 대화 `run_command` 호출 — 권한 대기(`pending`) 중에는 승격하지 않는다.
struct OpenShell {
    description: String,
    command: Option<String>,
    pending: bool,
}

pub(crate) struct Agy {
    cwd: String,
    resume: Option<String>,
    client_version: String,
    /// 사람이 고른 모델(밑 이름) · 강도 — 빈 값 · `None` = 고르지 않음.
    model: String,
    effort: Option<String>,
    first_model: Option<String>,
    first_effort: Option<String>,
    perm_mode: Option<&'static str>,
    seq: u64,
    requests: BTreeMap<u64, Req>,
    setup: VecDeque<Setup>,
    session: Option<String>,
    version: Option<String>,
    models: Vec<String>,
    efforts: BTreeMap<String, Vec<String>>,
    /// agy 가 알린 지금 값(모드는 agy 낱말).
    cur_model: Option<String>,
    cur_effort: Option<String>,
    cur_mode: Option<String>,
    /// 세션이 열릴 때의 강도 — 강도 칩의 "CLI 기본" 으로 되돌릴 값.
    launch_effort: Option<String>,
    ready: bool,
    /// 답을 기다리는 `session/prompt` 의 id.
    prompt: Option<u64>,
    /// 사람이 부른 `/compact` 턴이 도는 중 — 압축 호출 자체의 `usage_update` 는 미터에 싣지 않는다.
    compacting: bool,
    text_item: u64,
    text_open: bool,
    tools: BTreeSet<String>,
    pending: BTreeMap<String, Pending>,
    mode_sent: Option<String>,
    ctx_sent: Option<(u64, Option<u64>)>,
    dropped: Dropped,
    speed: SpeedMeter,
    /// 실은 Aynx 서버의 이름.
    mcp_server: Option<String>,
    /// `(url, 토큰)` — 세션 열기 줄을 지을 때 꺼내 쓰고 비운다.
    mcp_secret: Option<(String, String)>,
    /// 외부 서버 항목 — 세션 열기 줄을 지을 때 꺼내 쓰고 비운다.
    mcp_ext: Vec<ExtEntry>,
    /// 실은 서버 이름 전부(긴 것 먼저) — 도구 이름을 이 이름으로 먼저 자른다.
    mcp_names: Vec<String>,
    /// 세션 열기 줄에 실제로 든 서버 — Aynx 서버(든 때만)와 이름 전부. 능력이 없어 뺀 서버는 들지 않는다.
    sent_aynx: Option<String>,
    sent_names: Vec<String>,
    /// 사이드 채팅 갈래.
    side: bool,
    /// 사이드 채팅 지침 — 능력이 있을 때만 세션 열기 줄의 `_meta` 로. 프로듀서는 능력이 없으면 띄우지 않는다.
    append: Option<String>,
    /// 갈라 올 대화 — 있으면 세션 열기 줄이 `session/fork{sessionId: 이것, cwd}` 다(agy 가 `sessionCapabilities.fork` 를 알렸을 때만).
    fork: Option<String>,
    /// 프로듀서 갈래([`Agy::producer`]) — 사이드 갈래 위에 에이전트 확인 · 능력 요구를 더한다.
    producer: bool,
    /// agy 가 알린 명령 이름(`available_commands_update` 의 마지막 것) — 프로듀서 에이전트 확인의 재료.
    commands: Option<Vec<String>>,
    /// 프로듀서 — 고르기는 끝났고 명령 목록을 기다리는 중(준비를 쥐고 있다).
    ready_held: bool,
    /// 채팅 타일 전용 — 추적 중인 작업(백그라운드 셸 · 하위 에이전트) · 시작 순서.
    tasks: BTreeMap<String, TaskView>,
    task_order: VecDeque<String>,
    /// 아직 백그라운드로 승격되지 않은 본 대화 `run_command` 호출.
    open_shells: BTreeMap<String, OpenShell>,
    /// `<하위-uuid>:<call_id>` 로 처음 본 하위 에이전트 uuid → 작업 id(`invoke_subagent` 호출 id).
    subagent_uuids: BTreeMap<String, String>,
    /// 진행 중인 `manage_subagents(Action: "kill_all")` 호출 id.
    kill_all_calls: BTreeSet<String>,
    /// 마지막으로 낸 `BackgroundTasks` 목록(변했을 때만 다시 낸다).
    bg_sent: Vec<BgTask>,
    /// 끝난 백그라운드 셸의 출력 꼬리(오래된 것부터 잊는다).
    shell_outs: VecDeque<(String, Ring)>,
}

impl Agy {
    pub(crate) fn tile(o: &TileOpts<'_>) -> Self {
        let word = |w: Option<&str>| w.filter(|w| word_ok(w)).map(str::to_string);
        Agy {
            cwd: o.cwd.to_string(),
            resume: match o.mode {
                Mode::Resume { conv } => Some(conv.to_string()),
                Mode::Fresh | Mode::Fork { .. } => None,
            },
            client_version: o.client_version.to_string(),
            model: o.model.to_string(),
            effort: word(o.effort),
            first_model: word(o.first_model),
            first_effort: word(o.first_effort),
            perm_mode: o.perm_mode.and_then(|m| TILE_MODES.into_iter().find(|x| *x == m)),
            seq: 0,
            requests: BTreeMap::new(),
            setup: VecDeque::new(),
            session: None,
            version: None,
            models: Vec::new(),
            efforts: BTreeMap::new(),
            cur_model: None,
            cur_effort: None,
            cur_mode: None,
            launch_effort: None,
            ready: false,
            prompt: None,
            compacting: false,
            text_item: 0,
            text_open: false,
            tools: BTreeSet::new(),
            pending: BTreeMap::new(),
            mode_sent: None,
            ctx_sent: None,
            dropped: Dropped::default(),
            speed: SpeedMeter::default(),
            mcp_server: o.mcp.as_ref().map(|m| m.name.to_string()),
            mcp_secret: o.mcp.as_ref().map(|m| (m.url.to_string(), m.token.to_string())),
            mcp_ext: carried(o).into_iter().map(ext_entry).collect(),
            mcp_names: {
                let mut n: Vec<String> = o.mcp.as_ref().map(|m| m.name.to_string()).into_iter().chain(carried(o).iter().map(|s| s.name.clone())).collect();
                n.sort_by_key(|x| std::cmp::Reverse(x.len()));
                n
            },
            sent_aynx: None,
            sent_names: Vec::new(),
            side: false,
            append: None,
            fork: match o.mode {
                Mode::Fork { from } => Some(from.to_string()),
                Mode::Fresh | Mode::Resume { .. } => None,
            },
            producer: false,
            commands: None,
            ready_held: false,
            tasks: BTreeMap::new(),
            task_order: VecDeque::new(),
            open_shells: BTreeMap::new(),
            subagent_uuids: BTreeMap::new(),
            kill_all_calls: BTreeSet::new(),
            bg_sent: Vec::new(),
            shell_outs: VecDeque::new(),
        }
    }

    /// 사이드 채팅 갈래 — 모드는 `o.perm_mode` 와 상관없이 `default` 로 고정한다.
    pub(crate) fn side(o: &TileOpts<'_>, instructions: String) -> Self {
        let mut a = Self::tile(o);
        a.side = true;
        a.perm_mode = Some(TILE_MODES[0]);
        a.append = Some(instructions);
        a
    }

    /// 프로듀서 갈래(`server::producer` 의 agy — docs/log/2026-12-13-orchestration-in-tile.md 11.1) — 사이드 갈래 위에:
    /// - 지침 `_meta` 능력 · Aynx HTTP MCP 능력 · 확인한 판이 없으면 세션을 열기 **전에** 끊는다(`agy-producer-unsupported` · `agy-untested-version`).
    /// - 프로세스는 `--agent <앱 에이전트>` 로 뜬다. agy 는 이름을 못 찾으면 **오류 없이 기본 에이전트로 떨어지므로**, 고르기가 끝나도 준비를 쥐고
    ///   `available_commands_update` 를 기다린다 — 기본 에이전트에만 있는 명령([`DEFAULT_AGENT_COMMANDS`])이 보이면 끊는다([`AGENT_NOT_APPLIED`]).
    ///   준비 뒤에 온 목록도 같이 본다. 로그 파일의 떨어짐 줄은 서버 쪽이 따로 본다(`server::producer::agy`).
    pub(crate) fn producer(o: &TileOpts<'_>, instructions: String) -> Self {
        let mut a = Self::side(o, instructions);
        a.producer = true;
        a
    }

    /// 대기 중인 읽기 · 검색 요청의 대상 경로.
    pub(crate) fn read_path(&self, request_id: &str) -> Option<&str> {
        match self.pending.get(request_id).map(|p| &p.kind) {
            Some(PendingKind::Permission { read_tool: true, read_path, .. }) => read_path.as_deref(),
            _ => None,
        }
    }

    /// 세션 열기 줄에 실제로 든 `(Aynx 서버, 서버 이름 전부)` — 세션 열기 전에는 빈 것.
    pub(crate) fn sent_servers(&self) -> (Option<&str>, &[String]) {
        (self.sent_aynx.as_deref(), &self.sent_names)
    }

    /// 대기 중인 권한 요청이 MCP 밖 파일 읽기 · 검색(`kind: "read" | "search"`)인지 — `agy_side` 의 고정 규칙이 본다.
    pub(crate) fn is_read_perm(&self, request_id: &str) -> bool {
        matches!(self.pending.get(request_id).map(|p| &p.kind), Some(PendingKind::Permission { read_tool: true, .. }))
    }

    fn tool_name(&self, name: &str) -> Option<String> {
        let rest = name.strip_prefix("mcp_")?;
        let known = self.mcp_names.iter().find_map(|s| Some((s, rest.strip_prefix(s.as_str())?.strip_prefix('_').filter(|t| !t.is_empty())?)));
        match known {
            Some((server, tool)) => Some(format!("mcp__{server}__{tool}")),
            None => mcp_name(name),
        }
    }

    /// 세션 열기 줄의 `mcpServers` — Aynx 서버 먼저 · 외부 서버. 능력이 없으면 HTTP 만 빼고 알림 하나.
    fn session_servers(&mut self, http: bool) -> (Value, Option<Ev>) {
        let mut out = Vec::new();
        let mut dropped = false;
        if let Some((url, token)) = self.mcp_secret.take() {
            let aynx = self.mcp_server.clone();
            match (http, aynx.as_deref()) {
                (true, Some(name)) => {
                    out.push(mcp_entry(name, &url, &token));
                    self.sent_names.push(name.to_string());
                    self.sent_aynx = Some(name.to_string());
                }
                _ => dropped = true,
            }
        }
        for e in std::mem::take(&mut self.mcp_ext) {
            if e.http && !http {
                dropped = true;
            } else {
                self.sent_names.push(e.name);
                out.push(e.entry);
            }
        }
        (Value::Array(out), dropped.then_some(Ev::Notice { code: "mcp-unavailable", detail: None }))
    }

    fn request(&mut self, req: Req, method: &str, params: Value) -> String {
        self.seq += 1;
        self.requests.insert(self.seq, req);
        json!({"jsonrpc": "2.0", "id": self.seq, "method": method, "params": params}).to_string()
    }

    fn config_line(&mut self, req: Req, config: &str, value: &str) -> String {
        let params = json!({"sessionId": self.session, "configId": config, "value": value});
        self.request(req, "session/set_config_option", params)
    }

    fn mode_line(&mut self, req: Req, wire: &str) -> String {
        let params = json!({"sessionId": self.session, "modeId": wire});
        self.request(req, "session/set_mode", params)
    }

    fn handshake_failed(code: Option<i64>, message: Option<String>) -> Step {
        let notice = if code == Some(AUTH_REQUIRED) {
            Ev::Notice { code: "login-required", detail: None }
        } else {
            Ev::Notice { code: "handshake-failed", detail: message }
        };
        Step { evs: vec![notice, Ev::Exited { code: None, reason: "protocol" }], stdin: Vec::new() }
    }

    /// `configOptions` — 온 칸만 고친다. 모델 목록은 처음 한 번(세션 답)만 받는다.
    fn merge(&mut self, opts: &Value) {
        for o in opts.as_array().into_iter().flatten() {
            let now = o["currentValue"].as_str().filter(|v| word_ok(v)).map(str::to_string);
            match o["id"].as_str() {
                Some("model") => {
                    if self.models.is_empty() {
                        self.models = o["options"].as_array().into_iter().flatten().filter_map(|x| x["value"].as_str()).filter(|v| word_ok(v)).map(str::to_string).collect();
                    }
                    self.cur_model = now.or(self.cur_model.take());
                }
                Some("thought_level") => self.cur_effort = now.or(self.cur_effort.take()),
                Some("mode") => self.cur_mode = now.or(self.cur_mode.take()),
                _ => {}
            }
        }
    }

    /// 밑 이름마다 `availableModels` 에 `<밑>-<강도>` 가 있는 강도들 — 강도 없는 모델은 빈 목록.
    fn efforts_of(&self, available: &Value) -> BTreeMap<String, Vec<String>> {
        let ids: BTreeSet<&str> = available.as_array().into_iter().flatten().filter_map(|m| m["modelId"].as_str()).collect();
        self.models.iter().map(|m| (m.clone(), EFFORTS.iter().filter(|e| ids.contains(format!("{m}-{e}").as_str())).map(|e| e.to_string()).collect())).collect()
    }

    /// 띄울 때의 고르기 다음 줄 — 이미 그 값이면 건너뛴다. 남은 것이 없으면 준비.
    fn next_setup(&mut self) -> Step {
        while let Some(s) = self.setup.pop_front() {
            let line = match s {
                Setup::Model => {
                    let want = if self.model.is_empty() { self.first_model.clone() } else { Some(self.model.clone()) };
                    match want.filter(|m| self.cur_model.as_ref() != Some(m)) {
                        Some(m) => self.config_line(Req::Setup(s), "model", &m),
                        None => continue,
                    }
                }
                Setup::Effort => match self.effort.clone().or(self.first_effort.clone()).filter(|e| self.cur_effort.as_ref() != Some(e)) {
                    Some(e) => self.config_line(Req::Setup(s), "thought_level", &e),
                    None => continue,
                },
                Setup::Mode => match self.perm_mode.and_then(wire_mode).filter(|w| self.cur_mode.as_deref() != Some(*w)) {
                    Some(w) => self.mode_line(Req::Setup(s), w),
                    None => continue,
                },
            };
            return Step::line(line);
        }
        // 프로듀서 — 명령 목록으로 앱 에이전트가 잡혔는지 보기 전에는 준비를 내지 않는다(목록이 늦으면 띄우기 시한이 끊는다)
        if self.producer {
            match self.commands.as_deref() {
                None => {
                    self.ready_held = true;
                    return Step::default();
                }
                Some(c) if default_agent_commands(c) => return Self::agent_not_applied(),
                Some(_) => {}
            }
        }
        self.ready_step()
    }

    fn agent_not_applied() -> Step {
        Step { evs: vec![Ev::Notice { code: AGENT_NOT_APPLIED, detail: None }, Ev::Exited { code: None, reason: "protocol" }], stdin: Vec::new() }
    }

    /// 준비 사건 — 고르기가 모두 끝난 뒤(프로듀서는 에이전트 확인까지).
    fn ready_step(&mut self) -> Step {
        self.ready_held = false;
        self.ready = true;
        let mut efforts = self.efforts.clone();
        if let Some(l) = self.cur_model.as_ref().and_then(|m| self.efforts.get(m)) {
            efforts.insert(String::new(), l.clone());
        }
        let mut evs = vec![Ev::Ready {
            cli: Cli::Agy,
            version: self.version.clone(),
            model: self.cur_model.clone(),
            models: self.models.clone(),
            efforts,
            conversation_id: self.session.clone(),
        }];
        evs.extend(self.mode_ev());
        if let Some(model) = self.cur_model.clone().filter(|_| self.model.is_empty()) {
            evs.push(Ev::CliDefault { model, effort: self.cur_effort.clone() });
        }
        if !tested(self.version.as_deref()) {
            evs.push(Ev::Notice { code: "untested-version", detail: self.version.clone() });
        }
        Step { evs, stdin: Vec::new() }
    }

    /// 준비된 뒤 · 바뀌었을 때만. agy 가 알린 모르는 모드는 `custom`(보이기만).
    fn mode_ev(&mut self) -> Option<Ev> {
        if !self.ready || self.side {
            return None;
        }
        let mode = tile_mode(self.cur_mode.as_deref()?).unwrap_or("custom").to_string();
        if self.mode_sent.as_ref() == Some(&mode) {
            return None;
        }
        self.mode_sent = Some(mode.clone());
        Some(Ev::CliMode { mode, choices: TILE_MODES.iter().map(|s| s.to_string()).collect(), chosen: None })
    }

    fn resolve_all(&mut self, by: ResolvedBy) -> Vec<Ev> {
        std::mem::take(&mut self.pending).into_keys().map(|request_id| Ev::PermissionResolved { request_id, decision: None, by }).collect()
    }

    fn remember_task(&mut self, view: TaskView) {
        let id = view.id.clone();
        if self.tasks.insert(id.clone(), view).is_none() {
            self.task_order.push_back(id);
        }
        // 끝난 것부터 잊는다 — 도는 작업은 진행 · 끝을 받아야 한다
        while self.task_order.len() > TASKS_MAX {
            let at = self.task_order.iter().position(|i| self.tasks.get(i).is_none_or(|t| t.status != "running")).unwrap_or(0);
            if let Some(old) = self.task_order.remove(at) {
                self.tasks.remove(&old);
            }
        }
    }

    /// 지금 살아 있는 백그라운드 작업 전체 — 직전 스냅숏과 다를 때만 낸다.
    fn bg_ev(&mut self) -> Option<Ev> {
        if self.side {
            return None;
        }
        let mut tasks = Vec::new();
        for id in &self.task_order {
            if tasks.len() >= BG_TASKS_MAX {
                break;
            }
            if let Some(t) = self.tasks.get(id).filter(|t| t.background && t.status == "running") {
                tasks.push(BgTask { id: t.id.clone(), kind: t.kind, description: t.description.clone(), command: t.command.clone(), started_at: None });
            }
        }
        if tasks == self.bg_sent {
            return None;
        }
        self.bg_sent = tasks.clone();
        Some(Ev::BackgroundTasks { tasks })
    }

    /// `run_command` 가 끝 줄 없이 열려 있는 채로 다음 단계(`agent_message_chunk` · `usage_update`)가 진행되면 백그라운드 셸로 승격한다.
    fn promote_shells(&mut self) -> Vec<Ev> {
        if self.side || self.open_shells.is_empty() {
            return Vec::new();
        }
        let ready_ids: Vec<String> = self.open_shells.iter().filter(|(_, s)| !s.pending).map(|(id, _)| id.clone()).collect();
        if ready_ids.is_empty() {
            return Vec::new();
        }
        let mut evs = Vec::new();
        for id in ready_ids {
            let Some(sh) = self.open_shells.remove(&id) else { continue };
            let mut view = TaskView::running(id.clone(), Some(id), "shell", true, sh.description);
            view.command = sh.command;
            self.remember_task(view.clone());
            evs.push(Ev::Task { task: view });
        }
        evs.extend(self.bg_ev());
        evs
    }

    /// `<하위-uuid>:<call_id>` 를 살아 있는 하위 에이전트 작업 하나에 묶는다.
    fn bind_subagent(&mut self, sub_uuid: &str) -> Option<String> {
        if let Some(id) = self.subagent_uuids.get(sub_uuid) {
            if self.tasks.get(id).is_some_and(|t| t.kind == "agent" && t.status == "running") {
                return Some(id.clone());
            }
        }
        let bound: BTreeSet<&str> = self.subagent_uuids.values().map(String::as_str).collect();
        if let Some(id) = self
            .task_order
            .iter()
            .find(|id| !bound.contains(id.as_str()) && self.tasks.get(*id).is_some_and(|t| t.kind == "agent" && t.status == "running"))
            .cloned()
        {
            self.subagent_uuids.insert(sub_uuid.to_string(), id.clone());
            return Some(id);
        }
        let running: Vec<&String> =
            self.task_order.iter().filter(|id| self.tasks.get(*id).is_some_and(|t| t.kind == "agent" && t.status == "running")).collect();
        (running.len() == 1).then(|| running[0].clone())
    }

    /// 하위 에이전트 소속 도구(`<하위-uuid>:<call_id>`) — 묶인 에이전트가 있으면 본 대화 도구 줄 대신 그 에이전트의 `activity` 만 갱신한다.
    /// 권한 요청(`session/request_permission`)은 별도 경로라 영향을 받지 않는다.
    fn on_subagent_tool(&mut self, sub_uuid: &str, u: &Value) -> Option<Step> {
        if self.side {
            return None;
        }
        let task_id = self.bind_subagent(sub_uuid)?;
        let status = u["status"].as_str().unwrap_or("");
        let next = if matches!(status, "completed" | "failed") { None } else { Some(subagent_activity(u)) };
        let rec = self.tasks.get_mut(&task_id)?;
        if rec.activity == next {
            return Some(Step::default());
        }
        rec.activity = next;
        Some(Step::ev(Ev::Task { task: rec.clone() }))
    }

    fn stop_running_agents(&mut self) -> Vec<Ev> {
        let mut evs = Vec::new();
        for id in self.task_order.clone() {
            if let Some(rec) = self.tasks.get_mut(&id).filter(|t| t.kind == "agent" && t.status == "running") {
                rec.status = "stopped";
                rec.activity = None;
                evs.push(Ev::Task { task: rec.clone() });
            }
        }
        self.subagent_uuids.clear();
        evs.extend(self.bg_ev());
        evs
    }

    /// `session/prompt` 답 — agy 는 백그라운드 셸 · 하위 에이전트가 모두 끝난 뒤에 턴을 닫으므로, 남은 실행 중 작업을 함께 마감한다.
    fn finish_turn_tasks(&mut self, status: &'static str) -> Vec<Ev> {
        self.open_shells.clear();
        self.kill_all_calls.clear();
        self.subagent_uuids.clear();
        let mut evs = Vec::new();
        for id in self.task_order.clone() {
            if let Some(rec) = self.tasks.get_mut(&id).filter(|t| t.status == "running") {
                rec.status = status;
                rec.activity = None;
                evs.push(Ev::Task { task: rec.clone() });
            }
        }
        evs.extend(self.bg_ev());
        evs
    }

    fn on_response(&mut self, v: &Value) -> Step {
        let Some(req) = v["id"].as_u64().and_then(|id| self.requests.remove(&id)) else {
            self.dropped.unknown += 1;
            return Step::default();
        };
        let code = v["error"]["code"].as_i64();
        let error = v.get("error").map(|e| one_line(e["message"].as_str().unwrap_or("error")));
        let r = &v["result"];
        match (req, error) {
            (Req::Initialize | Req::Session, Some(e)) => Self::handshake_failed(code, Some(e)),
            (Req::Initialize, None) => {
                if r["protocolVersion"] != 1 {
                    return Self::handshake_failed(None, Some(format!("protocol {}", r["protocolVersion"])));
                }
                self.version = str_of(&r["agentInfo"]["version"]);
                let caps = &r["agentCapabilities"];
                let refuse = |code: &'static str| Step { evs: vec![Ev::Notice { code, detail: None }, Ev::Exited { code: None, reason: "protocol" }], stdin: Vec::new() };
                if self.resume.is_none() && self.fork.is_some() && !caps["sessionCapabilities"]["fork"].is_object() {
                    return refuse(FORK_UNSUPPORTED);
                }
                if self.producer {
                    // 프로듀서 지침 · Aynx 도구가 없는 프로듀서는 세우지 않는다 — 세션을 열기 전에(대화가 agy 목록에 남지 않게)
                    if caps["_meta"]["antigravity"]["systemPrompt"]["append"] != true || caps["mcpCapabilities"]["http"] != true {
                        return refuse(PRODUCER_UNSUPPORTED);
                    }
                    if !tested(self.version.as_deref()) {
                        return refuse(UNTESTED_VERSION);
                    }
                }
                let (servers, notice) = self.session_servers(caps["mcpCapabilities"]["http"] == true);
                let (method, mut params) = match (self.resume.clone(), self.fork.clone()) {
                    (Some(id), _) => ("session/resume", json!({"sessionId": id, "cwd": self.cwd, "mcpServers": servers})),
                    // 갈라 오기는 새 cwd 를 받는다(1.5.30 실측 — resume 과 다르다) · 원래 대화는 그대로
                    (None, Some(from)) => ("session/fork", json!({"sessionId": from, "cwd": self.cwd, "mcpServers": servers})),
                    (None, None) => ("session/new", json!({"cwd": self.cwd, "mcpServers": servers})),
                };
                // 잇기에도 다시 싣는다(실을 필요가 있는지는 미실측) · 능력이 없으면 알림 없이 싣지 않는다
                if let Some(text) = self.append.clone().filter(|_| caps["_meta"]["antigravity"]["systemPrompt"]["append"] == true) {
                    params["_meta"] = json!({"antigravity": {"systemPrompt": {"append": text}}});
                }
                let line = self.request(Req::Session, method, params);
                Step { evs: notice.into_iter().collect(), stdin: vec![line] }
            }
            (Req::Session, None) => {
                let Some(id) = str_of(&r["sessionId"]).or(self.resume.clone()) else {
                    return Self::handshake_failed(None, None);
                };
                self.session = Some(id);
                self.merge(&r["configOptions"]);
                self.efforts = self.efforts_of(&r["models"]["availableModels"]);
                if self.cur_mode.is_none() {
                    self.cur_mode = str_of(&r["modes"]["currentModeId"]);
                }
                self.launch_effort = self.cur_effort.clone();
                self.setup = [Setup::Model, Setup::Effort, Setup::Mode].into();
                self.next_setup()
            }
            // 사이드 채팅은 `default` 를 세우지 못하면 띄우지 않는다 — agy 자신의 모드가 묻지 않는 모드일 수 있다
            (Req::Setup(Setup::Mode), Some(e)) if self.side => Step {
                evs: vec![Ev::Notice { code: "set-mode-failed", detail: Some(e) }, Ev::Exited { code: None, reason: "protocol" }],
                stdin: Vec::new(),
            },
            (Req::Setup(s), e) => {
                let mut evs = Vec::new();
                match e {
                    None => {
                        self.merge(&r["configOptions"]);
                        if let (Setup::Mode, Some(w)) = (s, self.perm_mode.and_then(wire_mode)) {
                            self.cur_mode = Some(w.to_string());
                        }
                    }
                    Some(e) => evs.push(Ev::Notice {
                        code: match s {
                            Setup::Model => "set-model-failed",
                            Setup::Effort => "set-effort-failed",
                            Setup::Mode => "set-mode-failed",
                        },
                        detail: Some(e),
                    }),
                }
                let mut next = self.next_setup();
                evs.append(&mut next.evs);
                Step { evs, stdin: next.stdin }
            }
            (Req::Prompt, e) => {
                self.prompt = None;
                self.text_open = false;
                self.tools.clear();
                let mut evs = self.resolve_all(ResolvedBy::Cli);
                let (outcome, message, task_status) = match e {
                    Some(m) => {
                        if code == Some(AUTH_REQUIRED) {
                            evs.push(Ev::Notice { code: "login-required", detail: None });
                        }
                        (Outcome::Error, Some(m), "failed")
                    }
                    None if r["stopReason"] == "cancelled" => (Outcome::Interrupted, None, "stopped"),
                    None => (Outcome::Ok, None, "completed"),
                };
                evs.extend(self.finish_turn_tasks(task_status));
                evs.extend(self.speed.on_turn_end_now());
                evs.push(Ev::TurnEnded { usage: None, turn: None, outcome, message });
                Step { evs, stdin: Vec::new() }
            }
            (Req::Compact { pre_tokens }, e) => {
                self.prompt = None;
                self.compacting = false;
                self.text_open = false;
                self.tools.clear();
                let mut evs = self.resolve_all(ResolvedBy::Cli);
                let (outcome, message, task_status) = match e {
                    Some(m) => {
                        if code == Some(AUTH_REQUIRED) {
                            evs.push(Ev::Notice { code: "login-required", detail: None });
                        }
                        evs.push(Ev::Notice { code: "compact-failed", detail: Some(m.clone()) });
                        (Outcome::Error, Some(m), "failed")
                    }
                    None if r["stopReason"] == "cancelled" => {
                        evs.push(Ev::Notice { code: "compact-canceled", detail: None });
                        (Outcome::Interrupted, None, "stopped")
                    }
                    None => {
                        evs.push(Ev::Compaction { phase: CompactPhase::Done, trigger: Some("manual".into()), pre_tokens, post_tokens: None });
                        if let Some((used, window)) = self.ctx_sent.take().filter(|(u, _)| *u > 0) {
                            evs.push(Ev::ContextUsage { used, window, source: "preCompact" });
                        }
                        (Outcome::Ok, None, "completed")
                    }
                };
                evs.extend(self.finish_turn_tasks(task_status));
                evs.push(Ev::TurnEnded { usage: None, turn: None, outcome, message });
                Step { evs, stdin: Vec::new() }
            }
            (Req::Model(m), None) => {
                self.model = m.clone();
                self.merge(&r["configOptions"]);
                Step::ev(Ev::ModelChanged { model: m })
            }
            (Req::ModelDefault(m), None) => {
                self.model.clear();
                self.merge(&r["configOptions"]);
                Step::ev(Ev::CliDefault { model: m, effort: self.cur_effort.clone() })
            }
            (Req::Model(_) | Req::ModelDefault(_), Some(e)) => Step::ev(Ev::Notice { code: "set-model-failed", detail: Some(e) }),
            (Req::Effort(effort), None) => {
                self.effort = effort.clone();
                self.merge(&r["configOptions"]);
                Step::ev(Ev::EffortChanged { effort })
            }
            (Req::Effort(_), Some(e)) => Step::ev(Ev::Notice { code: "set-effort-failed", detail: Some(e) }),
            (Req::Mode(w), None) => {
                self.cur_mode = Some(w.to_string());
                Step { evs: self.mode_ev().into_iter().collect(), stdin: Vec::new() }
            }
            (Req::Mode(_), Some(e)) => Step::ev(Ev::Notice { code: "set-mode-failed", detail: Some(e) }),
        }
    }

    fn on_server_request(&mut self, v: &Value, method: &str) -> Step {
        let raw_id = v["id"].clone();
        if method == "elicitation/create" {
            return self.on_elicitation(raw_id, &v["params"]);
        }
        if method != "session/request_permission" {
            let line = json!({"jsonrpc": "2.0", "id": raw_id, "error": {"code": UNSUPPORTED, "message": "Aynx chat tile does not handle this request"}}).to_string();
            return Step { evs: vec![Ev::Notice { code: "unsupported-request", detail: Some(one_line(method)) }], stdin: vec![line] };
        }
        let key = raw_id.as_str().map(str::to_string).unwrap_or_else(|| raw_id.to_string());
        let p = &v["params"];
        let tc = &p["toolCall"];
        let name = tc["name"].as_str().unwrap_or("");
        let raw = if tc["rawInput"].is_null() { &tc["args"] } else { &tc["rawInput"] };
        // MCP 호출은 `call_mcp_tool` · `kind: "execute"` 로 온다(1.5.30 실측) — 명령보다 먼저 가른다. `ServerName` · `ToolName` 은 모델이 쓰는
        // 인자라 다른 요청에 붙어 와도 보지 않는다(명령 · 편집이 MCP 카드 · 고정 허용을 타지 않게). 그 이름인데 꼴이 어긋나면 곧바로 거절한다
        let acp_kind = tc["kind"].as_str();
        let call = if name == MCP_CALL { mcp_call(raw).filter(|_| acp_kind == Some("execute")) } else { None };
        if name == MCP_CALL && call.is_none() {
            // 거절 답도 결정 몸 하나(`encode_decision`)로 짓는다 — 카드는 서지 않고 정책 알림 하나
            let deny = p["options"].as_array().into_iter().flatten().find(|o| o["kind"] == "reject_once").and_then(|o| str_of(&o["optionId"]));
            self.pending.insert(key.clone(), Pending { raw_id, kind: PendingKind::Permission { allow: None, deny, read_tool: false, read_path: None } });
            let mut step = Adapter::encode_decision(self, &key, Decision::Deny, None).unwrap_or_default();
            step.evs = vec![Ev::Notice { code: super::guard::NOTICE, detail: Some("mcpTool".into()) }];
            return step;
        }
        let mcp = call.as_ref().map(|(s, t)| format!("mcp__{s}__{t}")).or_else(|| self.tool_name(name));
        let kind = match acp_kind {
            _ if call.is_some() => PermKind::McpTool,
            Some("execute") => PermKind::Command,
            Some("edit") => PermKind::FileChange,
            _ if mcp.is_some() => PermKind::McpTool,
            _ => PermKind::Tool,
        };
        let read_tool = kind == PermKind::Tool && matches!(acp_kind, Some("read" | "search"));
        let pretty = || serde_json::to_string_pretty(raw).unwrap_or_default();
        let (detail, input) = match kind {
            PermKind::Command => (raw["CommandLine"].as_str().map(str::to_string).unwrap_or_else(pretty), tile_input(raw.clone())),
            PermKind::FileChange => edit_card(tc).unwrap_or_else(|| (pretty(), tile_input(raw.clone()))),
            PermKind::McpTool => {
                let tool_name = mcp.as_deref().unwrap_or("");
                let (server, tool) = tool_name.strip_prefix("mcp__").and_then(|r| r.split_once("__")).unwrap_or(("", ""));
                let args = if call.is_some() { &raw["Arguments"] } else { raw };
                let input = tile_input(json!({"server": server, "tool": tool, "arguments": args})).or_else(|| Some(json!({"server": server, "tool": tool})));
                (serde_json::to_string_pretty(args).unwrap_or_default(), input)
            }
            PermKind::Tool if name == RUN_WORKFLOW => (workflow_detail(raw).unwrap_or_else(pretty), tile_input(raw.clone())),
            PermKind::Tool if read_tool => (read_target(tc, raw).unwrap_or_else(pretty), tile_input(raw.clone())),
            PermKind::Tool => (pretty(), tile_input(raw.clone())),
        };
        let option = |k: &str| p["options"].as_array().into_iter().flatten().find(|o| o["kind"] == k).and_then(|o| str_of(&o["optionId"]));
        let (allow, deny) = (option("allow_once"), option("reject_once"));
        let read_path = if read_tool { read_target(tc, raw) } else { None };
        self.pending.insert(key.clone(), Pending { raw_id, kind: PendingKind::Permission { allow, deny, read_tool, read_path } });
        Step::ev(Ev::Permission {
            request_id: key,
            kind,
            title: one_line(tc["title"].as_str().unwrap_or(name)),
            detail: cap(&detail),
            tool_name: mcp.unwrap_or_else(|| name.to_string()),
            input: input.filter(|_| !self.side),
            session_allow: None,
        })
    }

    /// `ask_question` (`elicitation/create` · `mode: "form"`) — 채팅 타일 질문 카드로 낸다. 사이드 채팅 · 모르는 꼴은 곧바로 거절.
    fn on_elicitation(&mut self, raw_id: Value, p: &Value) -> Step {
        if self.side || p["mode"].as_str() != Some("form") {
            let line = json!({"jsonrpc": "2.0", "id": raw_id, "result": {"action": "decline"}}).to_string();
            return Step { evs: vec![Ev::Notice { code: "unsupported-request", detail: Some("elicitation/create".into()) }], stdin: vec![line] };
        }
        let Some((input, questions, texts)) = parse_elicitation(&p["requestedSchema"]) else {
            let line = json!({"jsonrpc": "2.0", "id": raw_id, "result": {"action": "decline"}}).to_string();
            return Step { evs: vec![Ev::Notice { code: "unsupported-request", detail: Some("elicitation/create".into()) }], stdin: vec![line] };
        };
        let key = raw_id.as_str().map(str::to_string).unwrap_or_else(|| raw_id.to_string());
        let title = texts.first().map(|s| one_line(s)).unwrap_or_else(|| "ask_question".into());
        let detail = cap(&texts.join("\n"));
        self.pending.insert(key.clone(), Pending { raw_id, kind: PendingKind::Elicitation { input: input.clone(), questions } });
        Step::ev(Ev::Permission {
            request_id: key,
            kind: PermKind::Tool,
            title,
            detail,
            tool_name: "ask_question".into(),
            input: Some(input),
            session_allow: None,
        })
    }

    fn on_update(&mut self, u: &Value) -> Step {
        match u["sessionUpdate"].as_str().unwrap_or("") {
            "agent_message_chunk" => {
                let Some(text) = u["content"]["text"].as_str().filter(|t| !t.is_empty() && u["content"]["type"] == "text") else { return Step::default() };
                let mut evs = self.promote_shells();
                if !self.text_open {
                    self.text_item += 1;
                    self.text_open = true;
                }
                evs.push(Ev::TextDelta { item: Some(format!("agy-text-{}", self.text_item)), text: text.to_string() });
                evs.extend(self.speed.on_chunk_now(text));
                Step { evs, stdin: Vec::new() }
            }
            // 생각은 생성량에만 쓰고 제목과 마찬가지로 글을 싣지 않는다.
            "agent_thought_chunk" => Step {
                evs: u["content"]["text"].as_str().and_then(|text| self.speed.on_chunk_now(text)).into_iter().collect(),
                stdin: Vec::new(),
            },
            "session_info_update" => Step::default(),
            "available_commands_update" => {
                let all = u["availableCommands"].as_array().into_iter().flatten().filter_map(|c| c["name"].as_str());
                let marked = all.clone().any(|n| DEFAULT_AGENT_COMMANDS.contains(&n));
                let names: Vec<String> = all.map(str::to_string).take(COMMANDS_MAX).collect();
                if self.producer {
                    // 준비 뒤에 온 목록도 본다 — 기본 에이전트의 명령이 보이면 그 자리에서 끊는다(목록 전체를 본다 · 자른 것이 아니라)
                    if marked {
                        self.commands = Some(names);
                        return Self::agent_not_applied();
                    }
                    self.commands = Some(names);
                    return if self.ready_held { self.ready_step() } else { Step::default() };
                }
                self.commands = Some(names);
                if self.side {
                    return Step::default();
                }
                Step::ev(parse_commands(&u["availableCommands"]))
            }
            "tool_call" => {
                self.text_open = false;
                let Some(id) = str_of(&u["toolCallId"]) else {
                    self.dropped.unknown += 1;
                    return Step::default();
                };
                if let Some((sub_uuid, _)) = split_subagent_call(&id) {
                    if let Some(step) = self.on_subagent_tool(sub_uuid, u) {
                        return step;
                    }
                }
                if !self.tools.insert(id.clone()) {
                    return self.on_tool_update(&id, u);
                }
                let name = u["name"].as_str().unwrap_or("");
                let status = u["status"].as_str().unwrap_or("");
                // `call_mcp_tool` 의 제목은 `MCP Tool <도구>` 뿐이라 서버를 모른다 — 인자(`ServerName` · `ToolName`)가 이름 꼴이면 그것으로 푼다(표시만)
                let call = if name == MCP_CALL { mcp_call(raw_input(u)) } else { None };
                let input = call.as_ref().and_then(|(s, t)| tile_input(json!({"server": s, "tool": t, "arguments": raw_input(u)["Arguments"]})));
                let mut evs = vec![Ev::ToolStarted {
                    item: id.clone(),
                    name: call.map(|(s, t)| format!("mcp__{s}__{t}")).or_else(|| self.tool_name(name)).unwrap_or_else(|| name.to_string()),
                    summary: tool_summary(name, u),
                    input,
                }];
                if !self.side && task_id_ok(&id) {
                    match name {
                        "run_command" if !matches!(status, "completed" | "failed") => {
                            let command = raw_input(u)["CommandLine"].as_str().map(task_text).filter(|c| !c.is_empty());
                            self.open_shells.insert(id.clone(), OpenShell { description: shell_desc(u), command, pending: status == "pending" });
                        }
                        "invoke_subagent" if status != "failed" => {
                            let mut view = TaskView::running(id.clone(), Some(id.clone()), "agent", true, subagent_desc(u));
                            view.agent_type = task_label(&raw_input(u)["TypeName"]);
                            view.model = task_label(&raw_input(u)["Model"]);
                            self.remember_task(view.clone());
                            evs.push(Ev::Task { task: view });
                            evs.extend(self.bg_ev());
                        }
                        "manage_subagents" if raw_input(u)["Action"].as_str() == Some("kill_all") => {
                            self.kill_all_calls.insert(id.clone());
                        }
                        _ => {}
                    }
                }
                let mut done = self.tool_done(&id, u);
                evs.append(&mut done.evs);
                Step { evs, stdin: done.stdin }
            }
            "tool_call_update" => {
                let Some(id) = str_of(&u["toolCallId"]) else { return Step::default() };
                if let Some((sub_uuid, _)) = split_subagent_call(&id) {
                    if let Some(step) = self.on_subagent_tool(sub_uuid, u) {
                        return step;
                    }
                }
                self.on_tool_update(&id, u)
            }
            "usage_update" => {
                if self.compacting {
                    return Step::default();
                }
                let mut evs = self.promote_shells();
                if let Some(used) = u["used"].as_u64() {
                    let now = (used, u["size"].as_u64());
                    if self.ctx_sent != Some(now) {
                        self.ctx_sent = Some(now);
                        evs.push(Ev::ContextUsage { used, window: now.1, source: "tokenUsage" });
                    }
                }
                Step { evs, stdin: Vec::new() }
            }
            "current_mode_update" => {
                if let Some(m) = str_of(&u["currentModeId"]).filter(|m| word_ok(m)) {
                    self.cur_mode = Some(m);
                }
                Step { evs: self.mode_ev().into_iter().collect(), stdin: Vec::new() }
            }
            "config_option_update" => {
                self.merge(&u["configOptions"]);
                Step { evs: self.mode_ev().into_iter().collect(), stdin: Vec::new() }
            }
            _ => {
                self.dropped.unknown += 1;
                Step::default()
            }
        }
    }

    fn on_tool_update(&mut self, id: &str, u: &Value) -> Step {
        if let Some(sh) = self.open_shells.get_mut(id) {
            sh.pending = u["status"].as_str() == Some("pending");
        }
        self.tool_done(id, u)
    }

    /// 끝 상태(`completed` · `failed`)일 때만 · 시작을 본 도구만.
    fn tool_done(&mut self, id: &str, u: &Value) -> Step {
        let status = u["status"].as_str().unwrap_or("");
        if !matches!(status, "completed" | "failed") || !self.tools.remove(id) {
            return Step::default();
        }
        self.open_shells.remove(id);
        let mut evs = vec![Ev::ToolFinished { item: id.to_string(), ok: status == "completed", output: tool_output(u) }];
        if !self.side {
            let mut changed = false;
            if self.tasks.get(id).is_some_and(|t| t.kind == "shell" && t.status == "running") {
                let mut out = Ring::default();
                out.push(&tool_text(u).unwrap_or_default());
                self.shell_outs.push_back((id.to_string(), out));
                if self.shell_outs.len() > SHELL_OUTS_MAX {
                    self.shell_outs.pop_front();
                }
            }
            if let Some(rec) = self.tasks.get_mut(id).filter(|t| t.status == "running") {
                match (rec.kind, status) {
                    ("shell", "completed") => {
                        rec.status = "completed";
                        evs.push(Ev::Task { task: rec.clone() });
                        changed = true;
                    }
                    ("shell" | "agent", "failed") => {
                        rec.status = "failed";
                        rec.activity = None;
                        evs.push(Ev::Task { task: rec.clone() });
                        changed = true;
                    }
                    // `invoke_subagent` 의 `completed` 는 스폰 완료 — 하위 에이전트는 계속 돈다
                    _ => {}
                }
            }
            if changed {
                evs.extend(self.bg_ev());
            }
            if self.kill_all_calls.remove(id) && status == "completed" {
                evs.extend(self.stop_running_agents());
            }
        }
        Step { evs, stdin: Vec::new() }
    }
}

fn raw_input(u: &Value) -> &Value {
    if u["rawInput"].is_null() { &u["args"] } else { &u["rawInput"] }
}

/// 하위 에이전트 소속 도구 id — `<uuid>:<call_id>` 꼴일 때만 나눈다.
fn split_subagent_call(id: &str) -> Option<(&str, &str)> {
    let (prefix, rest) = id.split_once(':')?;
    (uuid_ok(prefix) && !rest.is_empty()).then_some((prefix, rest))
}

/// 셸 작업 설명 — `toolSummary` 우선 · 없으면 `title` · `CommandLine`.
fn shell_desc(u: &Value) -> String {
    let raw = raw_input(u);
    let picked = raw["toolSummary"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| u["title"].as_str().map(str::trim).filter(|s| !s.is_empty()))
        .or_else(|| raw["CommandLine"].as_str().map(str::trim).filter(|s| !s.is_empty()))
        .unwrap_or("run_command");
    task_text(picked)
}

/// 하위 에이전트 설명 — `Role` · `TypeName` 만 읽는다(`Prompt` 는 절대 읽지 않는다).
fn subagent_desc(u: &Value) -> String {
    let raw = raw_input(u);
    let role = raw["Role"].as_str().map(str::trim).filter(|s| !s.is_empty());
    let kind = raw["TypeName"].as_str().map(str::trim).filter(|s| !s.is_empty());
    let text = match (role, kind) {
        (Some(r), Some(k)) if !r.eq_ignore_ascii_case(k) => format!("{r} ({k})"),
        (Some(r), _) => r.to_string(),
        (None, Some(k)) => k.to_string(),
        (None, None) => "subagent".to_string(),
    };
    task_text(&text)
}

/// 하위 에이전트 줄은 `Role`(없으면 `TypeName`)만 — 종류는 칩으로 따로 보인다. 기록 보기(`agent_transcript::shown_tool`)와 같은 칸.
fn tool_summary(name: &str, u: &Value) -> String {
    if name == "invoke_subagent" {
        let raw = raw_input(u);
        let picked = ["Role", "TypeName"].into_iter().find_map(|k| raw[k].as_str().map(str::trim).filter(|s| !s.is_empty()));
        return picked.map(one_line).unwrap_or_default();
    }
    one_line(u["title"].as_str().unwrap_or(""))
}

fn subagent_activity(u: &Value) -> String {
    let name = u["name"].as_str().unwrap_or("");
    if name == "run_command" {
        return shell_desc(u);
    }
    let picked = u["title"]
        .as_str()
        .map(str::trim)
        .filter(|s| !s.is_empty() && !s.starts_with("Run "))
        .or_else(|| (!name.is_empty()).then_some(name))
        .unwrap_or("tool");
    task_text(picked)
}

fn tool_output(u: &Value) -> Option<String> {
    tool_text(u).map(|s| cap(&s))
}

fn tool_text(u: &Value) -> Option<String> {
    match &u["rawOutput"] {
        Value::String(s) if !s.is_empty() => return Some(s.clone()),
        Value::Object(o) => {
            if let Some(s) = o.get("output").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                return Some(s.to_string());
            }
        }
        _ => {}
    }
    let texts: Vec<&str> = u["content"].as_array().into_iter().flatten().filter_map(|c| c["content"]["text"].as_str()).collect();
    (!texts.is_empty()).then(|| texts.join("\n"))
}

/// MCP 호출의 ACP 도구 이름(1.5.30 실측 · `kind: "execute"`). MCP 로 보는 것은 이 이름뿐이다(작업자 쪽 `orchestration::agy_acp::MCP_CALL` 과 같다).
const MCP_CALL: &str = "call_mcp_tool";

/// `call_mcp_tool` 권한 요청의 `(서버, 도구)` — `rawInput` 에 `ServerName` · `ToolName` 이 이름 꼴로 있을 때만. 부르는 쪽이 도구 이름 · kind 를 먼저 본다.
fn mcp_call(raw: &Value) -> Option<(String, String)> {
    let ok = |x: &str| (1..=128).contains(&x.len()) && x.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b));
    let (s, t) = (raw["ServerName"].as_str().filter(|x| ok(x))?, raw["ToolName"].as_str().filter(|x| ok(x))?);
    Some((s.to_string(), t.to_string()))
}

/// 파이썬 스크립트를 돌리는 도구(1.5.30 실측 · `kind: "other"` · rawInput `{Description, Script, WaitMsBeforeAsync}`). 작업자 쪽은 늘 거절한다(`orchestration::agy_acp::RUN_WORKFLOW`).
const RUN_WORKFLOW: &str = "run_workflow";

/// `run_workflow` 카드의 설명 — 설명 한 줄 + 빈 줄 + 스크립트 원문. 사람이 무엇을 허용하는지 보이게 스크립트를 싣고, 숨은 서식 문자는 `⟨U+…⟩` 로
/// 드러낸다(길이는 부르는 쪽의 `cap`). 이 카드에는 늘 허용이 없다(agy 선택지가 한 번 허용 · 거절뿐).
fn workflow_detail(raw: &Value) -> Option<String> {
    let reveal = crate::operations::analysis::reveal_hidden;
    let script = raw["Script"].as_str().filter(|s| !s.trim().is_empty())?;
    Some(match raw["Description"].as_str().map(one_line).filter(|d| !d.is_empty()) {
        Some(d) => format!("{}\n\n{}", reveal(&d), reveal(script)),
        None => reveal(script),
    })
}

/// 읽기 · 검색 권한 카드의 대상 경로 한 줄 — `locations[0].path` 또는 인자의 경로 칸.
fn read_target(tc: &Value, raw: &Value) -> Option<String> {
    let loc = tc["locations"].as_array().and_then(|a| a.first()).and_then(|x| str_of(&x["path"]));
    loc.or_else(|| PATH_KEYS.into_iter().find_map(|k| str_of(&raw[k])))
}

/// 도구 인자의 경로 칸 — 기록 보기(`agent_transcript::shown_tool`)도 이 차례로 읽는다.
pub(crate) const PATH_KEYS: [&str; 6] = ["Path", "AbsolutePath", "DirectoryPath", "SearchDirectory", "SearchPath", "path"];

/// 파일 편집 카드 — `content` 의 `diff` 항목(`oldText` 없음 = 새 파일)을 줄 단위 unified 로(옛 줄 전부 `-` · 새 줄 전부 `+` — 최소 diff 가 아니다).
/// 상한을 넘으면 패치를 줄여 `patchTruncated`. diff 항목이 없으면 `None`.
fn edit_card(tc: &Value) -> Option<(String, Option<Value>)> {
    let diffs: Vec<&Value> = tc["content"].as_array().into_iter().flatten().filter(|c| c["type"] == "diff" && c["path"].is_string()).collect();
    if diffs.is_empty() {
        return None;
    }
    let lines = |s: &str| s.split_terminator('\n').map(|l| l.strip_suffix('\r').unwrap_or(l).to_string()).collect::<Vec<_>>();
    let mut files = Vec::new();
    let mut patch = String::new();
    for d in &diffs {
        let path = d["path"].as_str().unwrap_or("");
        files.push(path.to_string());
        if diffs.len() > 1 {
            patch.push_str(&format!("diff --git a/{path} b/{path}\n"));
        }
        let old = lines(d["oldText"].as_str().unwrap_or(""));
        let new = lines(d["newText"].as_str().unwrap_or(""));
        let range = |n: usize| if n == 0 { "0,0".to_string() } else { format!("1,{n}") };
        patch.push_str(&format!("@@ -{} +{} @@\n", range(old.len()), range(new.len())));
        for l in &old {
            patch.push_str(&format!("-{l}\n"));
        }
        for l in &new {
            patch.push_str(&format!("+{l}\n"));
        }
    }
    let detail = format!("{}\n{}", files.join("\n"), patch);
    let mut max = patch.len();
    loop {
        let (body, cut) = clip(&patch, max);
        let mut o = json!({"files": files, "patchKind": "unified", "patch": body});
        if cut {
            o["patchTruncated"] = json!(true);
        }
        if o.to_string().len() <= DETAIL_MAX || max == 0 {
            return Some((detail, tile_input(o)));
        }
        max /= 2;
    }
}

/// 그림은 바이트가 아니라 경로 꼬리로 — `server::side_chat::with_file_refs` 와 같은 꼴(기록 보기가 같은 판독으로 칩을 짓는다).
fn with_image_refs(text: &str, images: &[UserImage]) -> String {
    if images.is_empty() {
        return text.to_string();
    }
    let refs: Vec<String> = images.iter().map(|im| format!("{FILE_REF_PREFIX}{}", im.path)).collect();
    if text.trim().is_empty() {
        return refs.join("\n");
    }
    let body = text.trim_end_matches(['\n', '\r']);
    let tail = body.rsplit('\n').next().is_some_and(|l| l.starts_with(FILE_REF_PREFIX));
    format!("{body}{}{}", if tail { "\n" } else { "\n\n" }, refs.join("\n"))
}

/// `available_commands_update` 의 명령 · 스킬 목록 → [`Ev::Commands`] (채팅 타일 `/` 메뉴).
fn parse_commands(raw: &Value) -> Ev {
    let mut out = Vec::new();
    let mut seen = BTreeSet::new();
    for c in raw.as_array().into_iter().flatten() {
        if out.len() >= COMMANDS_MAX {
            break;
        }
        let Some(name) = c["name"].as_str().filter(|n| slash_name_ok(n)) else { continue };
        if !seen.insert(name.to_ascii_lowercase()) {
            continue;
        }
        let description = slash_desc(c["description"].as_str().unwrap_or(""));
        let hint = c["input"]["hint"].as_str().map(|h| clip(&one_line(h), HINT_BYTES).0).unwrap_or_default();
        out.push(SlashCommand { name: name.to_string(), description, hint, kind: "builtin", aliases: Vec::new() });
    }
    commands_ev(out, Vec::new())
}

/// `elicitation/create` 의 `requestedSchema` → 질문 카드 `input` · 질문 메타 · 원문 목록.
/// `q1`, `q2`, … 순서로 읽는다(최대 8개 · 질문 글 중복 불가).
fn parse_elicitation(schema: &Value) -> Option<(Value, Vec<ElicitQuestion>, Vec<String>)> {
    let props = schema["properties"].as_object()?;
    let mut keys: Vec<(usize, &String, &Value)> = props
        .iter()
        .filter_map(|(k, v)| Some((k.strip_prefix('q')?.parse::<usize>().ok().filter(|n| *n >= 1)?, k, v)))
        .collect();
    keys.sort_by_key(|(n, _, _)| *n);
    if keys.is_empty() || keys.len() > 8 {
        return None;
    }
    let mut card_qs = Vec::with_capacity(keys.len());
    let mut meta = Vec::with_capacity(keys.len());
    let mut texts = Vec::with_capacity(keys.len());
    let mut seen = BTreeSet::new();
    for (_, key, prop) in keys {
        let title = prop["title"].as_str().map(str::trim).filter(|s| !s.is_empty())?;
        if !seen.insert(title.to_string()) {
            return None;
        }
        let multi = prop["type"].as_str() == Some("array");
        let raw_opts = if multi {
            prop["items"]["anyOf"].as_array().or_else(|| prop["items"]["oneOf"].as_array())
        } else {
            prop["oneOf"].as_array()
        };
        let mut options = Vec::new();
        let mut card_opts = Vec::new();
        for o in raw_opts.into_iter().flatten() {
            let Some(c) = o["const"].as_str().filter(|s| !s.is_empty()) else { continue };
            let Some(label) = o["title"].as_str().map(str::trim).filter(|s| !s.is_empty()) else { continue };
            options.push((c.to_string(), label.to_string()));
            card_opts.push(json!({"label": label}));
        }
        let other_name = format!("{key}_other");
        let other_key = props.contains_key(&other_name).then_some(other_name);
        let is_other = other_key.is_some() || options.is_empty();
        card_qs.push(json!({
            "question": title,
            "multiSelect": multi,
            "isOther": is_other,
            "options": card_opts,
        }));
        meta.push(ElicitQuestion { key: key.clone(), other_key, multi, options });
        texts.push(title.to_string());
    }
    let input = tile_input(json!({"questions": card_qs}))?;
    Some((input, meta, texts))
}

/// 여러 개 고르기의 답 글자(`선택지1, 선택지2, 직접 쓴 글`)를 선택지 순서대로 떼어 `(고른 const 목록, 남은 직접 글)` 로 나눈다.
/// 선택지 글자 안에 `, ` 가 있어도 순서대로 앞을 맞추므로 깨지지 않는다.
fn split_multi_answer(ans: &str, options: &[(String, String)]) -> (Vec<String>, Option<String>) {
    let mut rest = ans.trim();
    let mut picked = Vec::new();
    for (c, label) in options {
        if rest == label {
            picked.push(c.clone());
            rest = "";
            break;
        }
        if let Some(after) = rest.strip_prefix(label.as_str()).and_then(|r| r.strip_prefix(", ")) {
            picked.push(c.clone());
            rest = after;
        }
    }
    let other = (!rest.trim().is_empty()).then(|| rest.trim().to_string());
    (picked, other)
}

fn build_elicit_content(questions: &[ElicitQuestion], checked: &[(String, String, String)]) -> Value {
    let mut content = serde_json::Map::new();
    for (q, (_, ans, _)) in questions.iter().zip(checked.iter()) {
        if q.multi {
            let (picked, other) = split_multi_answer(ans, &q.options);
            if !picked.is_empty() {
                content.insert(q.key.clone(), json!(picked));
            }
            if let Some(text) = other {
                if let Some(ok) = &q.other_key {
                    content.insert(ok.clone(), Value::String(text));
                } else if picked.is_empty() {
                    content.insert(q.key.clone(), json!([text]));
                }
            }
        } else if let Some((c, _)) = q.options.iter().find(|(_, label)| label == ans) {
            content.insert(q.key.clone(), Value::String(c.clone()));
        } else if let Some(ok) = &q.other_key {
            content.insert(ok.clone(), Value::String(ans.clone()));
        } else {
            content.insert(q.key.clone(), Value::String(ans.clone()));
        }
    }
    Value::Object(content)
}

impl Adapter for Agy {
    fn cli(&self) -> Cli {
        Cli::Agy
    }

    fn handshake(&mut self) -> Vec<String> {
        let caps = if self.side {
            json!({"fs": {"readTextFile": false, "writeTextFile": false}, "terminal": false})
        } else {
            json!({"fs": {"readTextFile": false, "writeTextFile": false}, "terminal": false, "elicitation": {"form": {}}})
        };
        let params = json!({"protocolVersion": 1,
            "clientCapabilities": caps,
            "clientInfo": {"name": "aynx", "title": "Aynx", "version": self.client_version}});
        vec![self.request(Req::Initialize, "initialize", params)]
    }

    fn on_line(&mut self, line: &str) -> Step {
        let v: Value = match serde_json::from_str(line) {
            Ok(v @ Value::Object(_)) => v,
            _ => {
                self.dropped.bad += 1;
                return Step::default();
            }
        };
        let mut step = match (v["method"].as_str().map(str::to_string), v.get("id").is_some()) {
            (Some(m), true) => self.on_server_request(&v, &m),
            (Some(m), false) if m == "session/update" => self.on_update(&v["params"]["update"]),
            (None, true) => self.on_response(&v),
            _ => {
                self.dropped.unknown += 1;
                Step::default()
            }
        };
        self.speed.pause_for(&mut step.evs);
        step
    }

    fn speed_idle(&mut self) -> Option<Ev> {
        self.speed.idle_now()
    }

    /// 보내는 순간 턴을 연다 — agy 는 턴 시작을 알리지 않는다.
    fn encode_user(&mut self, text: &str, images: &[UserImage], client_id: Option<&str>) -> Result<Step, &'static str> {
        let session = self.session.clone().filter(|_| self.ready).ok_or("not-ready")?;
        if self.prompt.is_some() {
            return Err("turn-held");
        }
        let prompt = json!([{"type": "text", "text": with_image_refs(text, images)}]);
        let line = self.request(Req::Prompt, "session/prompt", json!({"sessionId": session, "prompt": prompt}));
        self.prompt = Some(self.seq);
        self.text_open = false;
        self.speed.on_turn_start_now();
        Ok(Step {
            evs: vec![Ev::TurnStarted { turn: None }, Ev::UserAccepted { client_id: client_id.map(str::to_string), text: None, files: Vec::new() }],
            stdin: vec![line],
        })
    }

    /// 대기 카드는 `cancelled` 로 답하고 닫는다 — 턴의 끝은 prompt 답(`stopReason: cancelled`)이 알린다.
    fn encode_interrupt(&mut self) -> Result<Step, &'static str> {
        let (Some(session), Some(_)) = (self.session.clone(), self.prompt) else {
            return Err("no-turn");
        };
        let mut stdin = vec![json!({"jsonrpc": "2.0", "method": "session/cancel", "params": {"sessionId": session}}).to_string()];
        let pending = std::mem::take(&mut self.pending);
        let mut evs = Vec::new();
        for (request_id, p) in pending {
            let result = match p.kind {
                PendingKind::Permission { .. } => json!({"outcome": {"outcome": "cancelled"}}),
                PendingKind::Elicitation { .. } => json!({"action": "cancel"}),
            };
            stdin.push(json!({"jsonrpc": "2.0", "id": p.raw_id, "result": result}).to_string());
            evs.push(Ev::PermissionResolved { request_id, decision: None, by: ResolvedBy::Cli });
        }
        Ok(Step { evs, stdin })
    }

    fn encode_set_model(&mut self, model: &str) -> Result<Step, &'static str> {
        if !word_ok(model) || (!self.models.is_empty() && !self.models.iter().any(|m| m == model)) {
            return Err("bad-model");
        }
        if self.session.is_none() {
            return Err("not-ready");
        }
        Ok(Step::line(self.config_line(Req::Model(model.to_string()), "model", model)))
    }

    /// 답이 오면 고르지 않은 상태 + `CliDefault`.
    fn encode_model_default(&mut self, model: &str) -> Result<Step, &'static str> {
        if self.side {
            return Err("unsupported");
        }
        if !word_ok(model) || (!self.models.is_empty() && !self.models.iter().any(|m| m == model)) {
            return Err("bad-model");
        }
        if self.session.is_none() {
            return Err("not-ready");
        }
        Ok(Step::line(self.config_line(Req::ModelDefault(model.to_string()), "model", model)))
    }

    /// `None` = 세션이 열릴 때의 강도로 — agy 에는 "기본" 낱말이 없다.
    fn encode_set_effort(&mut self, effort: Option<&str>) -> Result<Step, &'static str> {
        if effort.is_some_and(|e| !effort_ok(&self.efforts, e)) {
            return Err("bad-effort");
        }
        if self.session.is_none() {
            return Err("not-ready");
        }
        let value = effort.map(str::to_string).or(self.launch_effort.clone()).ok_or("bad-effort")?;
        Ok(Step::line(self.config_line(Req::Effort(effort.map(str::to_string)), "thought_level", &value)))
    }

    fn encode_decision(&mut self, request_id: &str, decision: Decision, _message: Option<&str>) -> Result<Step, &'static str> {
        // 질문의 허용은 답(`encode_tile_answer`)으로만 — 답 없는 허용은 거절한다
        if decision == Decision::Allow && matches!(self.pending.get(request_id).map(|p| &p.kind), Some(PendingKind::Elicitation { .. })) {
            return Err("bad-answer");
        }
        let p = self.pending.remove(request_id).ok_or("unknown-request")?;
        let result = match p.kind {
            PendingKind::Permission { allow, deny, .. } => {
                let chosen = match decision {
                    Decision::Allow => allow,
                    Decision::Deny => deny,
                };
                let outcome = match chosen {
                    Some(id) => json!({"outcome": "selected", "optionId": id}),
                    None => json!({"outcome": "cancelled"}),
                };
                json!({"outcome": outcome})
            }
            PendingKind::Elicitation { .. } => json!({"action": "decline"}),
        };
        Ok(Step {
            evs: vec![Ev::PermissionResolved { request_id: request_id.to_string(), decision: Some(decision), by: ResolvedBy::Human }],
            stdin: vec![json!({"jsonrpc": "2.0", "id": p.raw_id, "result": result}).to_string()],
        })
    }

    fn encode_tile_answer(&mut self, request_id: &str, answer: TileAnswer<'_>) -> Result<Step, &'static str> {
        if self.side {
            return Err("unsupported");
        }
        let TileAnswer::Answers(given) = answer else {
            return Err("unsupported");
        };
        let p = self.pending.get(request_id).ok_or("unknown-request")?;
        let PendingKind::Elicitation { input, questions } = &p.kind else {
            return Err("bad-answer");
        };
        let checked = crate::tile_permission::checked_answers(input, given).ok_or("bad-answer")?;
        let content = build_elicit_content(questions, &checked);
        let p = self.pending.remove(request_id).ok_or("unknown-request")?;
        Ok(Step {
            evs: vec![Ev::PermissionResolved { request_id: request_id.to_string(), decision: Some(Decision::Allow), by: ResolvedBy::Human }],
            stdin: vec![json!({"jsonrpc": "2.0", "id": p.raw_id, "result": {"action": "accept", "content": content}}).to_string()],
        })
    }

    /// `/compact` 압축 턴 — 지침은 받지 않는다(Antigravity `/compact <글>` 은 압축 뒤 그 글을 모델 턴으로 이어서 보낸다).
    fn encode_compact(&mut self, instructions: Option<&str>) -> Result<Step, &'static str> {
        if self.side || instructions.is_some() {
            return Err("unsupported");
        }
        let session = self.session.clone().filter(|_| self.ready).ok_or("not-ready")?;
        if self.prompt.is_some() {
            return Err("turn-running");
        }
        let pre_tokens = self.ctx_sent.map(|(u, _)| u).filter(|&u| u > 0);
        let prompt = json!([{"type": "text", "text": "/compact"}]);
        let line = self.request(Req::Compact { pre_tokens }, "session/prompt", json!({"sessionId": session, "prompt": prompt}));
        self.prompt = Some(self.seq);
        self.compacting = true;
        self.text_open = false;
        Ok(Step {
            evs: vec![
                Ev::TurnStarted { turn: None },
                Ev::Compaction { phase: CompactPhase::Started, trigger: Some("manual".into()), pre_tokens: None, post_tokens: None },
            ],
            stdin: vec![line],
        })
    }

    /// 사건은 답(`{}`)과 `current_mode_update` 가 낸다.
    fn encode_set_perm_mode(&mut self, mode: &str) -> Result<Step, &'static str> {
        if self.side {
            return Err("unsupported");
        }
        let w = wire_mode(mode).ok_or("bad-mode")?;
        if !self.ready {
            return Err("not-ready");
        }
        let req = Req::Mode(w);
        Ok(Step::line(self.mode_line(req, w)))
    }

    fn steer(&self) -> Steer {
        if self.prompt.is_some() {
            Steer::Hold
        } else {
            Steer::Idle
        }
    }

    /// 백그라운드 셸의 출력 — 끝 줄 전에는 모른다(agy 는 도는 동안 조각을 보내지 않는다).
    fn task_output(&self, task_id: &str) -> TaskOutput {
        if self.side {
            return TaskOutput::Unsupported;
        }
        if !self.tasks.get(task_id).is_some_and(|t| t.kind == "shell") {
            return TaskOutput::NoSuch;
        }
        match self.shell_outs.iter().find(|(id, _)| id == task_id) {
            Some((_, r)) => r.output(),
            None => TaskOutput::NotYet,
        }
    }

    fn close_pending(&mut self) -> Vec<Ev> {
        self.prompt = None;
        self.compacting = false;
        self.text_open = false;
        self.tools.clear();
        self.setup.clear();
        self.open_shells.clear();
        self.subagent_uuids.clear();
        self.kill_all_calls.clear();
        self.bg_sent.clear();
        self.tasks.retain(|_, t| t.status != "running");
        self.task_order.retain(|id| self.tasks.contains_key(id));
        self.resolve_all(ResolvedBy::Closed)
    }

    fn dropped(&self) -> Dropped {
        self.dropped
    }
}

#[cfg(test)]
mod speed_tests {
    use super::*;
    use crate::side_chat::tests_agy::ready_tile;

    #[test]
    fn agy_counts_hidden_thought_and_finishes_with_estimated_usage() {
        let mut a = ready_tile();
        let step = a.encode_user("hello", &[], None).unwrap();
        let prompt: Value = serde_json::from_str(&step.stdin[0]).unwrap();
        let chunk = |kind: &str| json!({
            "method": "session/update",
            "params": {"update": {"sessionUpdate": kind, "content": {"type": "text", "text": "abcdefghijklmnop"}}}
        }).to_string();
        a.speed.set_test_ms(850);
        assert!(a.on_line(&chunk("agent_thought_chunk")).evs.is_empty());
        a.speed.set_test_ms(1_250);
        let text = a.on_line(&chunk("agent_message_chunk"));
        assert!(matches!(&text.evs[..], [Ev::TextDelta { .. }, Ev::TurnSpeed { tokens: 8, ttft_ms: Some(850), .. }]));
        let end = a.on_line(&json!({"id": prompt["id"], "result": {"stopReason": "end_turn"}}).to_string());
        assert!(matches!(&end.evs[..], [.., Ev::TurnSpeed { tok_s: 20, tokens: 8, exact: false, live: false, .. }, Ev::TurnEnded { .. }]));
    }
}
