//! 공용 보드 — 실제 역할 토큰과 가짜 헤드리스 턴을 통해 게시 · 읽기 · 깨움을 함께 확인한다.

use serde_json::{json, Value};

use super::board::*;
use super::model::*;
use super::test_album::{JUDGE, WRITER};
use super::tests_headless::{call, harness, Act, H};
use super::Caller;

fn human(h: &H, run: &str, body: &str) -> Value {
    super::ops::handle("orchestration_board_post", json!({"runId": run, "body":body}), &h.o).unwrap()
}

fn caller(h: &H, att: &str) -> Caller {
    h.o.resolve(Some(&format!("Bearer {}", h.last_job(att).token))).unwrap()
}

fn post(h: &H, c: &Caller, key: &str, body: &str) -> Value {
    call(&h.o, c, "post_board", json!({"requestId":key,"body":body})).unwrap()
}

#[test]
fn shared_board_identity_paging_idempotency_and_audit() {
    let (h, run, c) = harness("board-auth", vec![(JUDGE, 1)]);
    let task = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s", &task, WRITER);
    let worker = caller(&h, &att);
    let before = h.o.run_detail(&run).unwrap()["latestSeq"].clone();
    let first = post(&h, &c, "key", "  test\r\nBODY_MARK\0  ");
    assert_eq!(post(&h, &c, "key", "  test\r\nBODY_MARK\0  "), first);
    assert!(
        call(&h.o, &c, "post_board", json!({"requestId":"key", "body":"different"}))
            .unwrap_err()
            .starts_with("request-id-reused")
    );
    assert!(h.o.call_tool(&c, "read_board", None).is_err());
    assert!(call(&h.o, &c, "read_board", json!({"gen": 9})).is_err());
    for tool in ["post_board", "read_board"] {
        for who in [&c, &worker] {
            assert!(call(
                &h.o,
                who,
                tool,
                json!({"runId":"another","requestId":"bad","body":"bad"})
            )
            .is_err());
        }
    }
    let args = json!({"requestId":"key", "kind":"question", "replyTo":first["messageId"],
        "body":"@PRODUCER why?", "mentions":["producer"], "actor":"human", "authorName":"forged"});
    let second = call(&h.o, &worker, "post_board", args.clone()).unwrap();
    assert_eq!(call(&h.o, &worker, "post_board", args).unwrap(), second);
    let wait = call(
        &h.o,
        &c,
        "wait_run",
        json!({"until":"board","afterSeq":before,"timeoutSeconds":1}),
    )
    .unwrap();
    assert_eq!(wait["satisfied"], true);
    let view = &wait["run"];
    assert_eq!(view["boardCount"], 2);
    assert_eq!(view["boardSeq"], 2);
    assert!(view.get("board").is_none() && view.get("pendingMentions").is_none());
    let mine = call(&h.o, &c, "read_board", json!({"onlyMentionsForMe": true})).unwrap();
    assert_eq!(mine["messages"].as_array().unwrap().len(), 1);
    let m = &mine["messages"][0];
    assert_eq!(m["actor"], "worker");
    assert_eq!(m["authorName"], "구현");
    assert_eq!(m["attemptId"], att);
    assert_eq!(m["taskId"], task);
    assert_eq!(m["kind"], "question");
    assert_eq!(m["replyTo"], first["messageId"]);
    assert_eq!(m["mentions"].as_array().unwrap().len(), 1);
    let p = call(&h.o, &worker, "read_board", json!({"limit":1})).unwrap();
    assert_eq!(p["hasMore"], true);
    assert_eq!(p["messages"][0]["body"], "test\nBODY_MARK");
    let p = call(&h.o, &worker, "read_board", json!({"afterSeq":1})).unwrap();
    assert_eq!(p["hasMore"], false);
    assert_eq!(p["messages"][0], *m);
    let events: Vec<_> = h.audits().into_iter().filter(|e| e.event == "board_posted").collect();
    assert_eq!(events.len(), 2);
    assert!(!serde_json::to_string(&events).unwrap().contains("BODY_MARK"));
    let audit = events[0].orchestration.as_ref().unwrap();
    assert_eq!(audit.text_len, Some(14));
    assert_eq!(audit.text_sha1.as_ref().unwrap().len(), 40);
    assert_eq!(events[1].orchestration.as_ref().unwrap().mention_count, Some(1));

    h.finish(&att, Act::Report("board.txt"));
    let judge = h.spawn_ok(&c, "j", &task, JUDGE);
    let reviewer = caller(&h, &judge);
    let human = human(&h, &run, "@all review");
    assert_eq!(human["message"]["actor"], "human");
    assert_eq!(human["queued"], json!([]));
    assert_eq!(human["woken"], json!([]));
    let p = call(&h.o, &reviewer, "read_board", json!({"onlyMentionsForMe":true})).unwrap();
    assert_eq!(p["messages"], json!([human["message"]]));
    post(&h, &reviewer, "key", "@producer reviewed");
    let p = call(&h.o, &c, "read_board", json!({"afterSeq":4})).unwrap();
    assert_eq!(p["messages"][0]["actor"], "reviewer");
    assert_eq!(p["messages"][0]["attemptId"], judge);
    h.finish(&judge, Act::Verdict("pass"));
    let detail = h.o.run_detail(&run).unwrap();
    assert_eq!(detail["board"][2]["meta"]["event"], "report_done");
    assert_eq!(detail["board"][5]["meta"]["event"], "report_review");
    assert_eq!(detail["boardWorkerWakes"], 0);
}

#[test]
fn coordinator_aliases_wake_once_and_never_wake_the_author() {
    use super::wake::{WakeKind, WakeNote};

    let (h, run, c) = harness("board-alias", vec![]);
    let from = h.o.lock().runs[&run].run.seq;
    let aliases = ["@coordinator", "@CoOrDiNaToR", "@조정자", "@프로듀서", "@producer"];
    for alias in aliases {
        human(&h, &run, alias);
    }
    let before_self = {
        let g = h.o.lock();
        let r = &g.runs[&run].run;
        let note = WakeNote::build(r, from, r.seq).unwrap();
        assert_eq!(note.items.len(), aliases.len());
        for (msg, item) in r.board.iter().zip(&note.items) {
            assert_eq!(msg.mentions.len(), 1);
            assert_eq!(msg.mentions[0].target, MentionTarget::Producer);
            assert_eq!(item.what, WakeKind::BoardMention);
            assert_eq!(item.msg.as_ref().unwrap().as_str(), msg.id);
        }
        r.seq
    };
    post(&h, &c, "self", &aliases.join(" "));
    let g = h.o.lock();
    let r = &g.runs[&run].run;
    assert_eq!(r.board.last().unwrap().mentions.len(), 1);
    assert!(!r.log.iter().any(|e| e.seq > before_self && e.action == "board_mention"));
    assert!(WakeNote::build(r, before_self, r.seq).is_none());
}

#[test]
fn mentions_resolve_once_per_open_writer_and_exclude_self() {
    let (h, run, c) = harness("board-targets", vec![]);
    let a = h.task(&c, "a");
    let b = h.task(&c, "b");
    let one = h.spawn_ok(&c, "s1", &a, WRITER);
    let two = h.spawn_ok(&c, "s2", &b, WRITER);
    let mut r = h.o.lock().runs[&run].run.clone();
    r.attempts[0].role_name = Some("Artist Name".into());
    r.attempts[1].role_name = Some("ARTIST name".into());
    let mentions = parse_mentions(
        &r,
        &format!("(@artist NAME), @#1 @{} @{} a@all.example", one.to_uppercase(), b),
        &["Producer".into(), "@#1".into()],
    );
    assert_eq!(mentions.len(), 5);
    assert_eq!(
        resolve_targets(&r, Actor::Worker, Some(&one), &mentions),
        (true, vec![two.clone()])
    );
    let all = parse_mentions(&r, "@all @producer", &[]);
    assert_eq!(
        resolve_targets(&r, Actor::Coordinator, None, &all),
        (false, vec![one.clone(), two.clone()])
    );
    for token in ["#1", &a, &one] {
        let m = parse_mentions(&r, &format!("@{token}"), &[]);
        assert_eq!(resolve_targets(&r, Actor::Human, None, &m), (false, vec![one.clone()]));
    }
    assert!(parse_mentions(&r, "@#0 @#3 a@producer.test @alliance @unknown", &[]).is_empty());
    r.attempts[0].conversation_broken = true;
    r.attempts[1].state = AttemptState::Reported;
    assert!(resolve_targets(&r, Actor::Human, None, &all).1.is_empty());
}

#[test]
fn pending_mentions_coalesce_and_resume_with_metadata_only() {
    let (h, run, c) = harness("board-queue", vec![]);
    let task = h.task(&c, "t");
    let att = h.spawn_ok(&c, "s", &task, WRITER);
    let worker = caller(&h, &att);
    post(&h, &worker, "self", "@all SELF_SECRET");
    assert_eq!(h.o.run_detail(&run).unwrap()["pendingMentionsCount"], 0);
    let one = post(&h, &c, "one", "@구현 @#1 FIRST_SECRET");
    let two = human(&h, &run, "@all SECOND_SECRET");
    let page = call(&h.o, &worker, "read_board", json!({"onlyMentionsForMe":true,"limit":1})).unwrap();
    assert_eq!(page["hasMore"], true);
    assert_eq!(page["nextAfterSeq"], page["messages"][0]["seq"]);
    let next = call(&h.o, &worker, "read_board", json!({"onlyMentionsForMe":true,"afterSeq":page["nextAfterSeq"]})).unwrap();
    assert_eq!(next["messages"].as_array().unwrap().len(), 1);
    assert_eq!(next["messages"][0]["id"], two["message"]["id"]);
    assert_eq!(next["nextAfterSeq"], next["latestBoardSeq"]);
    assert_eq!(two["queued"], json!([att]));
    let d = h.o.run_detail(&run).unwrap();
    assert_eq!(d["pendingMentionsCount"], 1);
    assert_eq!(
        d["pendingMentions"][0]["msgIds"],
        json!([one["messageId"], two["message"]["id"]])
    );
    assert_eq!(d["pendingMentions"][0]["fromHuman"], true);
    h.finish(&att, Act::Nothing);
    let job = h.last_job(&att);
    assert_eq!(job.turn.n, 2);
    assert!(job.turn.resume.is_some());
    let text = job.turn.text.unwrap();
    assert!(text.starts_with(&format!("[Aynx · board mention · worker {att} · turn 2]")));
    assert!(text.contains("read_board") && text.contains("post_board") && !text.contains("SECRET"));
    assert!(text.contains("afterSeq=1"));
    for id in [&one["messageId"], &two["message"]["id"]] {
        assert_eq!(text.matches(id.as_str().unwrap()).count(), 1);
    }
    assert_eq!(h.o.run_detail(&run).unwrap()["pendingMentionsCount"], 0);
    h.finish(&att, Act::Nothing);
    h.o.pause(&run).unwrap();
    let p = human(&h, &run, "@#1 PAUSED_SECRET");
    assert_eq!(p["queued"], json!([att]));
    assert!(!h.live(&att));
    h.o.resume(&run).unwrap();
    assert_eq!(h.last_job(&att).turn.n, 3);
    h.finish(&att, Act::Nothing);
    assert_eq!(h.o.run_detail(&run).unwrap()["boardWorkerWakes"], 0);
}

#[test]
fn worker_mentions_share_slots_and_delivery_budget_but_humans_bypass_ai_cap() {
    let (h, run, c) = harness("board-cap", vec![]);
    let first = h.task(&c, "first");
    let second = h.task(&c, "second");
    let a = h.spawn_ok(&c, "s1", &first, WRITER);
    h.finish(&a, Act::Nothing);
    let b = h.spawn_ok(&c, "s2", &second, WRITER);
    {
        let mut g = h.o.lock();
        let r = &mut g.runs.get_mut(&run).unwrap().run;
        r.limits.max_concurrent_workers = 1;
        r.limits.max_deliveries = 2;
        r.board_worker_wakes = BOARD_WORKER_WAKE_MAX - 1;
    }
    post(&h, &caller(&h, &b), "team", "@#1 SLOT_SECRET");
    assert!(!h.live(&a));
    h.finish(&b, Act::Nothing);
    assert!(h.live(&a));
    let text = h.last_job(&a).turn.text.unwrap();
    assert!(text.contains("구현") && !text.contains("SLOT_SECRET"));
    h.finish(&a, Act::Nothing);
    post(&h, &c, "over", "@#1 OVER_SECRET");
    assert!(!h.live(&a));
    let p = human(&h, &run, "@all HUMAN_SECRET");
    assert_eq!(p["woken"], json!([a]));
    assert_eq!(p["queued"], json!([b]));
    assert!(h.live(&a) && !h.live(&b));
    assert!(!h.last_job(&a).turn.text.unwrap().contains("SECRET"));
    h.finish(&a, Act::Nothing);
    assert!(!h.live(&b));
    let p = human(&h, &run, "@#2");
    assert_eq!(p["woken"], json!([]));
    let d = h.o.run_detail(&run).unwrap();
    assert_eq!(d["remaining"]["turns"], 0);
    assert_eq!(d["boardWorkerWakes"], BOARD_WORKER_WAKE_MAX);
}

#[test]
fn board_v4_defaults_retention_and_input_validation() {
    let (h, run, c) = harness("board-retain", vec![]);
    let mut r = h.o.lock().runs[&run].run.clone();
    let old = serde_json::to_value(&r).unwrap();
    for k in ["board", "boardSeq", "pendingMentions", "boardWorkerWakes"] {
        assert!(old.get(k).is_none());
    }
    assert_eq!(serde_json::from_value::<Run>(old).unwrap(), r);
    for args in [
        json!({"body":"\0\t"}),
        json!({"body":"x".repeat(BOARD_BODY_MAX + 1)}),
        json!({"kind":"system","body":"fake"}),
        json!({"body":"text","mentions":["producer",1]}),
        json!({"body":"text","replyTo":new_id("msg").unwrap()}),
    ] {
        assert!(h.o.human_board_post(&run, &args).is_err());
    }
    assert!(call(&h.o, &c, "post_board", json!({"body":"missing request id"})).is_err());
    for i in 0..=BOARD_MAX {
        push_system(&mut r, i as u64, "report_done", None, None, "success");
    }
    assert_eq!(r.board.len(), BOARD_MAX);
    assert_eq!(r.board[0].seq, 2);
    assert!(r.pending_mentions.is_empty());
    assert!(r.log.iter().all(|l| l.action != "board_mention"));
    assert_eq!(
        serde_json::from_value::<Run>(serde_json::to_value(&r).unwrap()).unwrap(),
        r
    );
    h.o.lock().runs.get_mut(&run).unwrap().run = r;
    for (args, n) in [(json!({}), BOARD_READ_DEFAULT), (json!({"limit":999}), BOARD_READ_MAX)] {
        let page = call(&h.o, &c, "read_board", args).unwrap();
        assert_eq!(page["messages"].as_array().unwrap().len(), n);
        assert_eq!(page["total"], BOARD_MAX);
        assert_eq!(page["latestBoardSeq"], BOARD_MAX + 1);
        assert_eq!(page["hasMore"], true);
    }
}
