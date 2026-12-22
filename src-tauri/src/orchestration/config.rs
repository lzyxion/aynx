//! 앨범 구성의 공통 자료형과 입력 검사. 저장소 위임 파일은 읽지 않는다.
use serde::{Deserialize, Serialize};

use super::model::{
    DEFAULT_MAX_CONCURRENT_WORKERS, DEFAULT_MAX_REVIEWS, DEFAULT_MAX_TOTAL_WORKERS, DEFAULT_TURN_MINUTES,
    MAX_CONCURRENT_WORKERS_CAP, MAX_REVIEWS_CAP, MAX_TOTAL_WORKERS_CAP,
};

pub(crate) const ROLES_MAX: usize = 8;
pub(crate) const NAME_MAX: usize = 40;
/// 바이트.
pub(crate) const INSTRUCTIONS_MAX: usize = 4 * 1024;
pub(crate) const MODEL_MAX: usize = 64;
pub(crate) const ALLOWED_MAX: usize = 32;
pub(crate) const ALLOWED_LEN_MAX: usize = 200;
pub(crate) const PASSES_MAX: u32 = 3;
pub(crate) const REWORK_MAX: u32 = 10;
pub(crate) const REWORK_DEFAULT: u32 = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum RoleKind {
    Write,
    Judge,
}

impl RoleKind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            RoleKind::Write => "write",
            RoleKind::Judge => "judge",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum RoleCli {
    Claude,
    Codex,
    /// Antigravity(`agy acp`) — 실험. 기본 아티스트 씨앗에는 넣지 않는다(`artists::seed_plan`) · Full 등급 없음(`album::pick_role`).
    Agy,
}

impl RoleCli {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            RoleCli::Claude => "claude",
            RoleCli::Codex => "codex",
            RoleCli::Agy => "agy",
        }
    }
}

/// 꼴만 본다(빈 값 = CLI 기본) — 목록 검증은 하지 않는다(CLI 가 거절하면 턴 실패).
pub(crate) fn model_ok(s: &str) -> bool {
    s.chars().count() <= MODEL_MAX
        && s.chars()
            .all(|c| c.is_ascii_alphanumeric() || "._:[]-".contains(c))
}

/// 빈 값 = CLI 기본 · Claude `--effort` · Codex `model_reasoning_effort` · agy `thought_level` 의 값.
/// 사람이 CLI 가 알린 목록에서 고른 값이라 모양만 본다 — 받는 강도는 모델마다 다르고 CLI 가 늘린다.
pub(crate) fn effort_ok(s: &str) -> bool {
    s.is_empty() || crate::codex_models::level_ok(s)
}

/// 조정자(AI)가 짓는 임시 역할의 강도 — 목록을 보지 않고 쓴 낱말이라 아는 것만 받는다(Claude 는 모르는 강도를 조용히 무시한다).
pub(crate) fn effort_known(cli: RoleCli, s: &str) -> bool {
    match cli {
        RoleCli::Claude => matches!(s, "" | "low" | "medium" | "high" | "xhigh" | "max"),
        RoleCli::Codex => matches!(s, "" | "low" | "medium" | "high" | "xhigh"),
        // agy `thought_level` — 채팅 타일이 고르는 낱말(`side_chat::agy` 의 강도 표)과 같다
        RoleCli::Agy => matches!(s, "" | "low" | "medium" | "high" | "xhigh"),
    }
}

/// (파일 키, 기본값, 상한) — 표 하나가 읽기 · 쓰기 · 자르기를 함께 맞춘다.
pub(crate) const LIMIT_TABLE: [(&str, u32, u32); 5] = [
    ("max_concurrent_workers", DEFAULT_MAX_CONCURRENT_WORKERS, MAX_CONCURRENT_WORKERS_CAP),
    ("max_total_workers", DEFAULT_MAX_TOTAL_WORKERS, MAX_TOTAL_WORKERS_CAP),
    ("coordination_minutes", 120, 480),
    ("turn_minutes", DEFAULT_TURN_MINUTES, 240),
    ("max_reviews", DEFAULT_MAX_REVIEWS, MAX_REVIEWS_CAP),
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AcceptRule {
    pub role: String,
    pub passes: u32,
}

/// 표가 없으면 필수 판정 없음 · 되돌림 기본 3.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AcceptRules {
    pub require: Vec<AcceptRule>,
    pub max_rework: u32,
}

impl Default for AcceptRules {
    fn default() -> Self {
        AcceptRules {
            require: Vec::new(),
            max_rework: REWORK_DEFAULT,
        }
    }
}

pub(crate) fn new_role_id(taken: &[String]) -> String {
    loop {
        let mut b = [0u8; 4];
        if getrandom::fill(&mut b).is_err() {
            let n = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map_or(0, |d| d.subsec_nanos() ^ (d.as_secs() as u32));
            b = n.to_le_bytes();
        }
        let id = format!("r-{:02x}{:02x}{:02x}{:02x}", b[0], b[1], b[2], b[3]);
        if !taken.contains(&id) {
            return id;
        }
    }
}
