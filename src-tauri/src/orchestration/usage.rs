//! CLI가 보고한 모델 사용량과 MCP 응답 통계. 서버 식별자 · 도구명 · 숫자만 메모리에 두고 장부와 조정자 응답에 넣지 않는다.
//! agy usage_update.used는 현재 맥락 점유량이므로 사용량으로 누적하지 않는다.

use std::collections::BTreeMap;

use serde::Serialize;
use serde_json::{json, Value};

use super::store::{Caller, Orchestration, EVT_PROGRESS};
use super::{AttemptKind, WorkerCli};
use crate::agent_usage::Tokens;

fn add(sum: &mut Tokens, n: Tokens) {
    sum.input = sum.input.saturating_add(n.input);
    sum.cache_read = sum.cache_read.saturating_add(n.cache_read);
    sum.cache_write = sum.cache_write.saturating_add(n.cache_write);
    sum.output = sum.output.saturating_add(n.output);
}

fn codex(u: &Value) -> Option<Tokens> {
    let cache_read = u["cachedInputTokens"].as_u64().unwrap_or(0);
    Some(Tokens {
        input: u["inputTokens"].as_u64()?.checked_sub(cache_read)?,
        cache_read,
        cache_write: 0,
        output: u["outputTokens"].as_u64()?,
    })
}

#[derive(Default, Debug, Clone, PartialEq, Eq)]
pub(crate) struct Meter {
    pub(crate) measured: Option<Tokens>,
    // 새 프로세스의 첫 total에는 fork/resume 이전 대화가 포함될 수 있다.
    previous: Option<Tokens>,
}

impl Meter {
    pub(crate) fn observe(&mut self, cli: WorkerCli, root: Option<&str>, line: &str) {
        if !line.contains("\"usage\"") && !line.contains("thread/tokenUsage/updated") {
            return;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else { return };
        let u = &v["usage"];
        match cli {
            WorkerCli::Claude if v["type"] == "result" => {
                if let (Some(input), Some(output)) = (u["input_tokens"].as_u64(), u["output_tokens"].as_u64()) {
                    self.measured = Some(Tokens {
                        input,
                        output,
                        cache_read: u["cache_read_input_tokens"].as_u64().unwrap_or(0),
                        cache_write: u["cache_creation_input_tokens"].as_u64().unwrap_or(0),
                    });
                }
            }
            WorkerCli::Codex if v["type"] == "turn.completed" => {
                let cache_read = u["cached_input_tokens"].as_u64().unwrap_or(0);
                if let (Some(input), Some(output)) = (u["input_tokens"].as_u64(), u["output_tokens"].as_u64()) {
                    self.measured = Some(Tokens {
                        input: input.saturating_sub(cache_read),
                        cache_read,
                        output,
                        cache_write: 0,
                    });
                }
            }
            WorkerCli::Codex if v["method"] == "thread/tokenUsage/updated" => {
                let p = &v["params"];
                if root.is_none() || p["threadId"].as_str() != root {
                    return;
                }
                let usage = &p["tokenUsage"];
                let Some(total) = codex(&usage["total"]) else { return };
                let delta = match self.previous.replace(total) {
                    Some(prev)
                        if total.input >= prev.input
                            && total.cache_read >= prev.cache_read
                            && total.output >= prev.output =>
                    {
                        Tokens {
                            input: total.input - prev.input,
                            cache_read: total.cache_read - prev.cache_read,
                            cache_write: 0,
                            output: total.output - prev.output,
                        }
                    }
                    _ => match codex(&usage["last"]) {
                        Some(n) => n,
                        None => return,
                    },
                };
                add(self.measured.get_or_insert_default(), delta);
            }
            WorkerCli::Agy if v["result"]["stopReason"].is_string() => {
                let u = &v["result"]["usage"];
                if let (Some(input), Some(output)) = (u["inputTokens"].as_u64(), u["outputTokens"].as_u64()) {
                    self.measured = Some(Tokens {
                        input,
                        output,
                        ..Default::default()
                    });
                }
            }
            _ => {}
        }
    }
}

#[derive(Default, Serialize)]
pub(super) struct RoleUsage {
    turns: u64,
    measured: u64,
    counts: Tokens,
}

impl RoleUsage {
    fn record(&mut self, usage: Option<Tokens>) {
        self.turns += 1;
        if let Some(n) = usage {
            self.measured += 1;
            add(&mut self.counts, n);
        }
    }
}

#[derive(Default, Serialize)]
pub(super) struct ToolUsage {
    calls: u64,
    errors: u64,
    bytes: u64,
}

#[derive(Default, Serialize)]
pub(super) struct Usage {
    coordinator: RoleUsage,
    worker: RoleUsage,
    reviewer: RoleUsage,
    #[serde(skip)]
    pub attempts: BTreeMap<String, RoleUsage>,
    #[serde(skip)]
    pub tools: BTreeMap<String, ToolUsage>,
}

impl Orchestration {
    pub(crate) fn worker_usage(&self, run: &str, attempt: &str, kind: AttemptKind, usage: Option<Tokens>) {
        if let Some(slot) = self.lock().runs.get_mut(run) {
            slot.usage.attempts.entry(attempt.into()).or_default().record(usage);
            match kind {
                AttemptKind::Write => slot.usage.worker.record(usage),
                AttemptKind::Judge => slot.usage.reviewer.record(usage),
            }
        }
    }

    pub(crate) fn tool_usage(&self, caller: &Caller, tool: &str, bytes: usize, error: bool) {
        // 완료 직후에도 귀속은 유지된다. 요청의 runId는 쓰지 않는다.
        let mut g = self.lock();
        let inner = &mut *g;
        let run = match caller {
            Caller::Producer { chat, .. } => inner.producer_ever.get(chat),
            Caller::Coordinator { run_id, .. } | Caller::Worker { run_id, .. } | Caller::Reviewer { run_id, .. } => Some(run_id),
            _ => None,
        };
        if let Some(slot) = run.and_then(|id| inner.runs.get_mut(id)) {
            let n = slot.usage.tools.entry(tool.into()).or_default();
            n.calls += 1;
            n.errors += u64::from(error);
            n.bytes = n.bytes.saturating_add(bytes as u64);
        }
    }

    pub(crate) fn coordinator_usage(&self, run: &str, usage: Option<Tokens>) {
        if let Some(slot) = self.lock().runs.get_mut(run) {
            slot.usage.coordinator.record(usage);
        }
        // 마지막 턴은 complete_run 뒤에 끝날 수 있다. 스웜을 깨우지 않고 진행 칸만 갱신한다.
        (self.emit)(EVT_PROGRESS, json!({"runId": run, "usage": true}));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usage_is_per_role_and_does_not_change_the_coordinator_view_or_sequence() {
        let (h, run, c) = crate::orchestration::tests_headless::harness("usage", vec![]);
        let seq = h.o.run_detail(&run).unwrap()["latestSeq"].clone();
        let n = Tokens {
            input: 12,
            output: 7,
            ..Default::default()
        };
        h.o.coordinator_usage(&run, Some(n));
        h.o.worker_usage(&run, "a1", AttemptKind::Write, Some(n));
        h.o.worker_usage(&run, "a1", AttemptKind::Write, None);
        h.o.worker_usage(&run, "a2", AttemptKind::Judge, None);
        let detail = h.o.run_detail(&run).unwrap();
        assert_eq!(detail["attemptUsage"]["a1"]["turns"], 2);
        assert_eq!(detail["attemptUsage"]["a1"]["measured"], 1);
        assert_eq!(detail["attemptUsage"]["a1"]["counts"]["output"], 7);
        assert_eq!(detail["attemptUsage"]["a2"]["measured"], 0);
        assert_eq!(detail["modelUsage"].as_object().unwrap().len(), 3);
        assert_eq!(detail["latestSeq"], seq);
        assert_eq!(detail["modelUsage"]["coordinator"]["counts"]["input"], 12);
        assert_eq!(detail["modelUsage"]["worker"]["counts"]["output"], 7);
        assert_eq!(detail["modelUsage"]["reviewer"]["turns"], 1);
        assert_eq!(detail["modelUsage"]["reviewer"]["measured"], 0);
        let view = crate::orchestration::tests_headless::call(&h.o, &c, "get_run", json!({})).unwrap();
        assert!(view.get("modelUsage").is_none());
        assert!(view.get("attemptUsage").is_none());
        assert!(view.get("toolUsage").is_none());
    }

    #[test]
    fn counts_only_root_codex_work_after_fork_and_deduplicates_updates() {
        let mut meter = Meter::default();
        let notify = |meter: &mut Meter, thread: &str, total: u64| {
            let line = json!({"method":"thread/tokenUsage/updated","params":{
                "threadId":thread,"tokenUsage":{
                    "total":{"inputTokens":total,"cachedInputTokens":400,"outputTokens":40},
                    "last":{"inputTokens":20,"cachedInputTokens":8,"outputTokens":3}
                }
            }});
            meter.observe(WorkerCli::Codex, Some("main"), &line.to_string());
        };
        notify(&mut meter, "main", 900);
        notify(&mut meter, "main", 900);
        notify(&mut meter, "other", 1000);
        notify(&mut meter, "main", 905);
        assert_eq!(
            meter.measured.take(),
            Some(Tokens {
                input: 17,
                output: 3,
                cache_read: 8,
                cache_write: 0
            })
        );
        notify(&mut meter, "main", 915);
        assert_eq!(meter.measured.unwrap().input, 10);
    }

    #[test]
    fn usage_is_numeric_only_and_context_size_is_not_billed_usage() {
        let mut meter = Meter::default();
        meter.observe(WorkerCli::Claude, None, r#"{"type":"result","usage":{"input_tokens":10,"output_tokens":3,"cache_read_input_tokens":9,"cache_creation_input_tokens":4},"result":"secret"}"#);
        let mut role = RoleUsage::default();
        role.record(meter.measured.take());
        meter.observe(
            WorkerCli::Agy,
            None,
            r#"{"params":{"update":{"sessionUpdate":"usage_update","used":2000}}}"#,
        );
        role.record(meter.measured.take());
        assert_eq!(
            json!(role),
            json!({"turns":2,"measured":1,"counts":{"input":10,"output":3,"cacheRead":9,"cacheWrite":4}})
        );
        meter.observe(
            WorkerCli::Codex,
            None,
            r#"{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":60,"output_tokens":8}}"#,
        );
        assert_eq!(meter.measured.unwrap().total(), 108);
    }
}
