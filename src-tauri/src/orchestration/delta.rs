//! 조정자가 명시한 직전 보기와 현재 보기의 차이. 사건 장부에는 시계 · 승인 · 저장 상태 등
//! 모든 변경이 들어 있지 않아 seq만으로 생략하지 않는다. 기준이 다르면 항상 전체로 복구한다.

use serde_json::{json, Value};

use super::model::new_id;
use super::store::{view, Slot};

pub(super) struct Snapshot {
    id: String,
    run: Value,
}

pub(super) fn sequence(slot: &Slot, base: &str) -> Option<u64> {
    let prev = slot.snapshot.as_ref()?;
    if prev.id != base || prev.run["gen"] != slot.run.gen {
        return None;
    }
    prev.run["latestSeq"].as_u64()
}

fn compact(mut run: Value) -> Value {
    if let Some(checks) = run["lastVerify"].as_object_mut() {
        for row in checks.values_mut() {
            if row["outcome"] == "pass" && row["tail"].is_string() {
                row.as_object_mut().unwrap().remove("tail");
                row["tailOmitted"] = json!(true);
            }
        }
    }
    run
}

// 진행 조회도 같은 조정자 보기에서 출발한다. 이력 전체를 매 턴 다시 보내지 않고
// 마지막 턴의 종료 사유 · 거절 · 이상 징후는 남긴다. 진단에는 기존 compact 보기를 쓴다.
fn progress_view(mut run: Value) -> Value {
    run["progress"] = json!(true);
    if let Some(attempts) = run["attempts"].as_array_mut() {
        for a in attempts.iter_mut().filter_map(Value::as_object_mut) {
            for key in ["launchArgs", "conversationId", "pid", "stream"] {
                a.remove(key);
            }
            if let Some(target) = a.get_mut("reviewOf").and_then(Value::as_object_mut) {
                target.remove("cwd");
                target.remove("place");
            }
            if let Some(Value::Array(mut turns)) = a.remove("turns") {
                if let Some(Value::Object(mut last)) = turns.pop() {
                    last.remove("args");
                    a.insert("lastTurn".into(), Value::Object(last));
                }
            }
        }
    }
    // state_view와 reports_view는 같은 판정에서 만든다. pending이면 아직 reviewId가 없어 attemptId가 필요하다.
    if let Some(states) = run["reviewState"].as_object_mut() {
        for state in states.values_mut().filter_map(Value::as_object_mut) {
            state.remove("summary");
            state.remove("findings");
            if state.get("reviewId").is_some_and(Value::is_string) {
                state.remove("attemptId");
                state.remove("at");
            }
        }
    }
    omit_report_copies(&mut run);
    omit_job_copies(&mut run);
    run
}

// reportId로 복원되는 값만 생략한다. 검토자 시도나 통합 커밋은 작업자의 것과 다를 수 있다.
fn omit_report_copies(run: &mut Value) {
    let Some(reports) = run.get_mut("reports") else { return };
    let reports = reports.take();
    let index: std::collections::HashMap<_, _> = reports.as_array().into_iter().flatten()
        .filter_map(|r| Some((r["reportId"].as_str().filter(|id| !id.is_empty())?, r)))
        .collect();
    // 검토자의 고정 커밋은 남기고 같은 기준 커밋의 반복만 뺀다.
    for a in run.get_mut("attempts").and_then(Value::as_array_mut).into_iter().flatten() {
        let Some(report) = a["reviewOf"]["reportId"].as_str().and_then(|id| index.get(id)) else { continue };
        let base = &report["baseCommitOid"];
        if base.is_string() {
            if a["baseCommit"] == *base {
                a.as_object_mut().unwrap().remove("baseCommit");
            }
            if a["reviewOf"]["baseCommit"] == *base {
                a["reviewOf"].as_object_mut().unwrap().remove("baseCommit");
            }
        }
    }
    for key in ["accepted", "reviews", "reviewReports", "jobs"] {
        let Some(rows) = run.get_mut(key).and_then(Value::as_array_mut) else { continue };
        for row in rows.iter_mut().filter_map(Value::as_object_mut) {
            let Some(report) = row.get("reportId").and_then(Value::as_str).and_then(|id| index.get(id)) else { continue };
            for field in ["attemptId", "commitOid", "baseCommitOid", "reportCommit"] {
                let source = if field == "reportCommit" { "commitOid" } else { field };
                if row.get(field).is_some_and(|v| v.is_string() && report[source] == *v) {
                    row.remove(field);
                }
            }
        }
    }
    run["reports"] = reports;
}

// 수락 결과와 같은 Job으로 확인된 경우에만 통합 전후 OID를 accepted 한 곳에 둔다.
fn omit_job_copies(run: &mut Value) {
    let Some(accepted) = run.get_mut("accepted") else { return };
    let accepted = accepted.take();
    let by_job: std::collections::HashMap<_, _> = accepted.as_array().into_iter().flatten()
        .filter_map(|a| Some((a["jobId"].as_str().filter(|s| !s.is_empty())?, a)))
        .collect();
    for job in run.get_mut("jobs").and_then(Value::as_array_mut).into_iter().flatten() {
        let Some(a) = job["jobId"].as_str().and_then(|id| by_job.get(id)) else { continue };
        if !a["reportId"].is_string() || job["reportId"] != a["reportId"] {
            continue;
        }
        for (key, source) in [("old", "integrationParent"), ("candidate", "integrationCommit")] {
            if job[key].is_string() && job[key] == a[source] {
                job.as_object_mut().unwrap().remove(key);
            }
        }
    }
    run["accepted"] = accepted;
}

fn remember(slot: &mut Slot, run: &Value) -> Option<String> {
    let next = new_id("view");
    slot.snapshot = next.as_ref().map(|id| Snapshot {
        id: id.clone(),
        run: run.clone(),
    });
    next
}

pub(super) fn initial(slot: &mut Slot, now: u64, progress: bool) -> Value {
    let mut run = compact(view(slot, now, false));
    if progress {
        run = progress_view(run);
    }
    if let Some(id) = remember(slot, &run) {
        run["snapshot"] = json!(id);
    }
    run
}

// 같은 위치 · 같은 id의 작업과 시도에만 쓴다. null은 값이므로 삭제와 구분한다.
fn row_fields(old: &Value, new: &Value) -> Option<Value> {
    let (before, after) = (old.as_object()?, new.as_object()?);
    let id = old.get("id")?.as_str()?;
    if id.is_empty() || new.get("id")?.as_str()? != id {
        return None;
    }
    let mut edit = json!({"id": id, "set": {}});
    for (name, value) in after {
        if before.get(name) != Some(value) {
            edit["set"][name] = value.clone();
        }
    }
    let unset: Vec<_> = before.keys().filter(|k| !after.contains_key(*k)).collect();
    if !unset.is_empty() {
        edit["unset"] = json!(unset);
    }
    // fields와 배열 이름을 감싸는 비용까지 절약할 수 있을 때만 행을 나눈다.
    (edit.to_string().len() + 28 < new.to_string().len()).then_some(edit)
}

// 같은 위치의 항목만 생략한다. 줄이 사라지거나 순서가 바뀌어도 새 보기를 복원할 수 있게
// 축소된 배열과 키가 사라진 객체는 필드 전체를 바꾼다. 최상위 삭제는 전체 재조회와 같다.
fn changes(old: &Value, new: &Value, fields: bool) -> Option<Value> {
    let (before, after) = (old.as_object()?, new.as_object()?);
    if before.keys().any(|k| !after.contains_key(k)) {
        return None;
    }
    let mut patch = json!({});
    for (key, value) in after {
        let prev = before.get(key);
        if prev == Some(value) {
            continue;
        }
        match (prev, value) {
            (Some(Value::Array(a)), Value::Array(b)) if b.len() >= a.len() => {
                for (i, item) in b.iter().enumerate() {
                    if a.get(i) == Some(item) {
                        continue;
                    }
                    if fields && matches!(key.as_str(), "tasks" | "attempts") {
                        if let Some(edit) = a.get(i).and_then(|old| row_fields(old, item)) {
                            patch["fields"][key][i.to_string()] = edit;
                            continue;
                        }
                    }
                    patch["rows"][key][i.to_string()] = item.clone();
                }
            }
            (Some(Value::Object(a)), Value::Object(b)) if a.keys().all(|k| b.contains_key(k)) => {
                for (k, item) in b {
                    if a.get(k) != Some(item) {
                        patch["rows"][key][k] = item.clone();
                    }
                }
            }
            _ => patch["set"][key] = value.clone(),
        }
    }
    Some(patch)
}

pub(super) fn wait(slot: &mut Slot, now: u64, base: &str, fields: bool, out: &mut Value) {
    let mut run = compact(view(slot, now, false));
    let previous = slot
        .snapshot
        .as_ref()
        .filter(|prev| prev.id == base && prev.run["gen"] == run["gen"]);
    // 유효한 기준만 보기 방식을 이어받는다. 기준을 잃으면 기존 compact 전체로 복구한다.
    if previous.is_some_and(|prev| prev.run["progress"] == true) {
        run = progress_view(run);
    }
    let patch = previous.and_then(|prev| changes(&prev.run, &run, fields));
    if let Some(id) = remember(slot, &run) {
        out["snapshot"] = json!(id);
    }
    if let Some(patch) = patch {
        out["changes"] = patch;
    } else {
        out["run"] = run;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_retains_pending_reviews_and_mismatched_integration_fields() {
        let run = json!({
            "reviewState":{"t":{"state":"pending","attemptId":"live"}},
            "reports":[{"reportId":"r","baseCommitOid":"b"}],
            "attempts":[{"baseCommit":"b","reviewOf":{"reportId":"r","commitOid":"c","baseCommit":"b"}}],
            "accepted":[{"jobId":"j","reportId":"r","integrationParent":"old","integrationCommit":"new"}],
            "jobs":[{"jobId":"j","reportId":"r","old":"old","candidate":"new","phase":"integrated"},
                    {"jobId":"k","reportId":"r","old":"old","candidate":"different"}]
        });
        let view = progress_view(run.clone());
        assert_eq!(view["reviewState"], run["reviewState"]);
        assert_eq!(view["attempts"][0], json!({"reviewOf":{"reportId":"r","commitOid":"c"}}));
        assert_eq!(view["jobs"][0], json!({"jobId":"j","reportId":"r","phase":"integrated"}));
        assert_eq!(view["jobs"][1], run["jobs"][1]);
        assert_eq!(view["accepted"], run["accepted"]);
    }

    #[test]
    fn progress_only_omits_exact_copies_of_the_referenced_report() {
        let original = json!({
            "attempts":[], "reviewState":{}, "lastVerify":{},
            "reports":[{"reportId":"r","attemptId":"a","commitOid":"c","baseCommitOid":"b"}],
            "accepted":[{"reportId":"r","attemptId":"a","commitOid":"c","baseCommitOid":"b","integrationCommit":"c"}],
            "reviews":[{"reportId":"missing","attemptId":"a"}],
            "reviewReports":[{"reportId":"r","attemptId":"judge","commitOid":"c","verdict":"pass"}],
            "jobs":[{"reportId":"r","attemptId":"a","reportCommit":"c","candidate":"d","phase":"integrated"}]
        });
        let view = progress_view(original.clone());
        assert_eq!(view["reports"], original["reports"]);
        assert_eq!(view["accepted"][0], json!({"reportId":"r","integrationCommit":"c"}));
        assert_eq!(view["reviews"], original["reviews"]);
        assert_eq!(view["reviewReports"][0], json!({"reportId":"r","attemptId":"judge","verdict":"pass"}));
        assert_eq!(view["jobs"][0], json!({"reportId":"r","candidate":"d","phase":"integrated"}));
        assert_eq!(compact(original.clone()), original);
        assert!(view.to_string().len() < original.to_string().len());
    }

    #[test]
    fn progress_sends_only_the_last_turn_without_losing_current_failures() {
        let mut turns = vec![json!({"n":1,"args":{"grade":"edit"},"reason":"earlier"})];
        let attempts = |turns: &[Value]| json!({
            "attempts":[{"id":"a","state":"idle","worktree":"x".repeat(180),"turns":turns,"attention":"blocked"}],
            "reviewState":{}, "awaitingApproval":["a"], "persist":{"ok":false},
            "lastVerify":{"a":{"outcome":"fail","tail":"fix this"}}
        });
        let first = progress_view(attempts(&turns));
        turns.push(json!({"n":2,"args":{},"reason":"denied","denials":1,"anomalies":{"badJson":1}}));
        let next = progress_view(compact(attempts(&turns)));
        let row = &next["attempts"][0];
        assert!(row.get("turns").is_none());
        assert_eq!(row["lastTurn"], json!({"n":2,"reason":"denied","denials":1,"anomalies":{"badJson":1}}));
        assert_eq!(row["attention"], "blocked");
        assert_eq!(next["awaitingApproval"], json!(["a"]));
        assert_eq!(next["persist"]["ok"], false);
        assert_eq!(next["lastVerify"]["a"]["tail"], "fix this");
        let patch = changes(&first, &next, true).unwrap();
        assert_eq!(patch["fields"]["attempts"]["0"]["set"], json!({"lastTurn":row["lastTurn"]}));
    }

    #[test]
    fn unchanged_seq_does_not_hide_approvals_failures_or_removed_fields() {
        let old = json!({
            "latestSeq":5,"awaitingApproval":["a"],"tasks":[{"version":1},{"version":2}],
            "persist":{"ok":true},"lastVerify":{"a":{"outcome":"pass","tail":"long log"}}
        });
        let mut current = old.clone();
        current["awaitingApproval"] = json!([]);
        current["tasks"][1]["version"] = json!(3);
        current["persist"]["ok"] = json!(false);
        current["lastVerify"]["b"] = json!({"outcome":"fail","tail":"fix this"});
        let full = compact(current.clone());
        assert_eq!(current["lastVerify"]["a"]["tail"], "long log");
        assert!(full["lastVerify"]["a"].get("tail").is_none());
        assert_eq!(full["lastVerify"]["a"]["tailOmitted"], true);
        let patch = changes(&compact(old), &full, true).unwrap();
        assert_eq!(
            patch,
            json!({
                "set":{"awaitingApproval":[]},
                "rows":{"tasks":{"1":{"version":3}},"persist":{"ok":false},
                        "lastVerify":{"b":{"outcome":"fail","tail":"fix this"}}}
            })
        );
        assert!(changes(&full, &json!({}), true).is_none());
        assert_eq!(changes(&full, &full, true), Some(json!({})));
    }

    #[test]
    fn fields_preserve_nulls_and_remove_only_missing_keys_on_the_same_row() {
        let long = "목표".repeat(100);
        let task = json!({"id":"t","goal":long,"state":"reported","acceptReadiness":{"ok":true}});
        let attempt = json!({"id":"a","worktree":long,"turns":[{"n":1}],"attention":"busy"});
        let old = json!({"tasks":[task],"attempts":[attempt],"reports":[task]});
        let mut new = old.clone();
        new["tasks"][0]["state"] = json!("accepted");
        new["tasks"][0].as_object_mut().unwrap().remove("acceptReadiness");
        new["attempts"][0]["attention"] = Value::Null;
        new["attempts"][0]["turns"] = json!([{"n":1},{"n":2}]);
        new["reports"][0]["note"] = json!(1);
        let legacy = changes(&old, &new, false).unwrap();
        assert!(legacy.get("fields").is_none());
        assert_eq!(legacy["rows"]["tasks"]["0"], new["tasks"][0]);
        let patch = changes(&old, &new, true).unwrap();
        assert_eq!(patch["fields"], json!({
            "tasks":{"0":{"id":"t","set":{"state":"accepted"},"unset":["acceptReadiness"]}},
            "attempts":{"0":{"id":"a","set":{"attention":null,"turns":[{"n":1},{"n":2}]}}}
        }));
        assert_eq!(patch["rows"], json!({"reports":{"0":new["reports"][0]}}));
        assert!(patch.to_string().len() < legacy.to_string().len());
    }

    #[test]
    fn fields_fall_back_for_small_new_reordered_and_removed_rows() {
        let a = json!({"id":"a","goal":"x".repeat(150)});
        let b = json!({"id":"b","goal":"x".repeat(150)});
        let old = json!({"tasks":[a,b,{"id":"c","n":0}]});
        let new = json!({"tasks":[b,a,{"id":"c","n":1},{"id":"d"}]});
        let patch = changes(&old, &new, true).unwrap();
        assert_eq!(patch, changes(&old, &new, false).unwrap());
        assert_eq!(patch["rows"]["tasks"]["0"], b);
        assert_eq!(patch["rows"]["tasks"]["3"]["id"], "d");
        assert_eq!(changes(&new, &old, true).unwrap(), json!({"set":old}));
    }
}
