//! **셀 편집 묶음 시험**(`db_edit_apply` → `table::edit_apply`) — 순수 · SQLite 는 늘 돌고, 실제 서버는 `#[ignore]` + 환경변수
//! (`script_tests` 와 같은 변수)일 때만. 문장은 화면(`src/lib/query/cell-edit.ts`)이 짓는 꼴 그대로다.
//!
//! ```text
//! AYNX_TEST_PG_URL=postgres://postgres:<pw>@127.0.0.1:55432/postgres
//! AYNX_TEST_MY_URL=mysql://root:<pw>@127.0.0.1:53306/
//! AYNX_TEST_MARIA_URL=mysql://root:<pw>@127.0.0.1:53307/
//! cargo test --lib db::edit_tests -- --ignored --nocapture --test-threads=1
//! ```

use std::str::FromStr;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use std::time::Duration;

use mysql_async::prelude::Queryable;
use serde_json::Value;

use super::conns::{self, DbEngine};
use super::guard::GuardError;
use super::mysql::rows_matched;
use super::script::{self, Ctl, PlanError, ScriptMode, ScriptOut, Stop};
use super::script_tests::{count, env, my_count, open_on, pg_admin, pg_count, row_out, sqlite_file, write_conns};
use super::sqlite::Sqlite;
use super::table::{self, Engine};
use super::Dialect;

fn v(list: &[&str]) -> Vec<String> {
    list.iter().map(|s| s.to_string()).collect()
}

/// 화면의 `sqlStringLiteral("mysql", …)` 과 같은 꼴(백슬래시가 든 값)
fn my_hex(s: &str) -> String {
    let hex: String = s.bytes().map(|b| format!("{b:02X}")).collect();
    format!("_utf8mb4 X'{hex}'")
}

// ── 순수 ──

#[test]
fn plan_edits_takes_exactly_one_update_per_line() {
    let ok = script::plan_edits(&v(&["UPDATE t SET v = 1 WHERE id = 1", "UPDATE t SET v = 'a;b' WHERE id = 2;"]), Dialect::Postgres, ScriptMode::Write).unwrap();
    assert_eq!(ok.len(), 2);
    assert_eq!((ok[1].keyword(), ok[1].text()), ("UPDATE", "UPDATE t SET v = 'a;b' WHERE id = 2"));
    for bad in [
        "DELETE FROM t WHERE id = 1",
        "UPDATE t SET v = 1 WHERE id = 1; UPDATE t SET v = 2 WHERE id = 2",
        "SELECT 1",
        "INSERT INTO t VALUES (1)",
        "UPDATE t SET v = 1 WHERE id = 1; COMMIT",
    ] {
        let e = script::plan_edits(&v(&["UPDATE t SET v = 1 WHERE id = 1", bad]), Dialect::Postgres, ScriptMode::Write).unwrap_err();
        assert!(matches!(e, PlanError::Statement { index: 1, start: 1, end: 2, total: 2, .. }), "{bad}: {e:?}");
    }
    let e = script::plan_edits(&v(&["DELETE FROM t"]), Dialect::Sqlite, ScriptMode::Write).unwrap_err();
    assert!(matches!(e, PlanError::Statement { err: GuardError::EditOnly, .. }), "{e:?}");
    assert_eq!(script::plan_edits(&[], Dialect::Sqlite, ScriptMode::Write).unwrap_err(), PlanError::Split(GuardError::Empty));
    // 읽기 전용 연결이면 UPDATE 도 거절(사람 연결은 쓰기 — 옛 서버의 읽기 전용 연결만)
    assert!(script::plan_edits(&v(&["UPDATE t SET v = 1 WHERE id = 1"]), Dialect::Sqlite, ScriptMode::ReadOnly).is_err());
    // 화면이 쓰는 백슬래시 꼴은 가드를 지난다 — 평 '…' 안의 백슬래시는 "설정에 따라 문장 경계가 달라진다" 로 거절
    assert!(script::plan_edits(&v(&[r"UPDATE t SET v = E'a\\b' WHERE id = 1"]), Dialect::Postgres, ScriptMode::Write).is_ok());
    assert!(script::plan_edits(&v(&[&format!("UPDATE `t` SET `v` = {} WHERE `id` = 1", my_hex(r"a\b"))]), Dialect::Mysql, ScriptMode::Write).is_ok());
    assert!(script::plan_edits(&v(&[r"UPDATE t SET v = 'a\';' WHERE id = 1"]), Dialect::Mysql, ScriptMode::Write).is_err());
    let many: Vec<String> = (0..=script::STATEMENTS_MAX).map(|i| format!("UPDATE t SET v = 1 WHERE id = {i}")).collect();
    assert!(matches!(script::plan_edits(&many, Dialect::Sqlite, ScriptMode::Write), Err(PlanError::TooMany(_))));
}

#[test]
fn mysql_rows_matched_is_the_first_number_of_the_info() {
    assert_eq!(rows_matched("Rows matched: 1  Changed: 0  Warnings: 0"), Some(1));
    assert_eq!(rows_matched("Rows matched: 12  Changed: 3  Warnings: 1"), Some(12));
    assert_eq!(rows_matched("Lignes correspondantes: 2  Changé: 1  Avertissements: 0"), Some(2));
    assert_eq!(rows_matched(""), None);
}

#[test]
fn ctl_each_one_stops_unless_exactly_one_row() {
    let out = |affected: Option<u64>, matched: Option<u64>| {
        let mut o = row_out(0, "");
        o.affected = affected;
        o.matched = matched;
        o
    };
    let ctl = Ctl::new(Arc::new(AtomicBool::new(false)), 1000, Duration::from_secs(60)).with_each_one();
    ctl.keep(out(Some(1), None));
    // MySQL — 값이 같아 바뀐 행은 0 이어도 짚은 행이 하나면 통과
    ctl.keep(out(Some(0), Some(1)));
    assert_eq!(ctl.stopped(), None);
    assert!(ctl.begin_stmt().is_some());
    ctl.end_stmt();
    ctl.keep(out(Some(0), None));
    assert_eq!(ctl.stopped(), Some(Stop::RowCount));
    assert_eq!(ctl.begin_stmt(), None, "다음 문장을 시작하지 않는다");
    for (a, m) in [(Some(2), None), (None, None), (Some(1), Some(2))] {
        let c = Ctl::new(Arc::new(AtomicBool::new(false)), 1000, Duration::from_secs(60)).with_each_one();
        c.keep(out(a, m));
        assert_eq!(c.stopped(), Some(Stop::RowCount), "{a:?} {m:?}");
    }
    // 스크립트(검사 없음)는 그대로
    let plain = Ctl::new(Arc::new(AtomicBool::new(false)), 1000, Duration::from_secs(60));
    plain.keep(out(Some(0), None));
    assert_eq!(plain.stopped(), None);
}

/// 화면은 잘린 칸을 편집하지 않는다 — 잘림은 칸마다 정확히(바이트 길이로 짐작하지 않는다 · 받은 행만).
#[test]
fn cut_cells_mark_exactly_the_cells_cut_at_cell_max() {
    let (dir, file) = sqlite_file("cut");
    let db = Sqlite::open(&file, false).unwrap();
    let max = super::value::CELL_MAX;
    let zeros = |n: usize| format!("substr(hex(zeroblob({n})), 1, {n})");
    // 1: 꼭 CELL_MAX 바이트(안 잘림) · 2: 하나 넘음 · 3: 한글 2730자(8190 B · 안 잘림) / 2731자(8193 B · 잘림) · 4번째 행은 상한 밖
    let sql = format!(
        "SELECT id, CASE id WHEN 1 THEN {a} WHEN 2 THEN {b} ELSE 'x' END, CASE id WHEN 1 THEN replace({c}, '0', '가') WHEN 2 THEN replace({d}, '0', '가') ELSE {b} END FROM t ORDER BY id",
        a = zeros(max),
        b = zeros(max + 1),
        c = zeros(2730),
        d = zeros(2731),
    );
    let r = db.query(&sql, 2).unwrap();
    assert_eq!(r.rows.len(), 2);
    assert_eq!(r.cut_cells, vec![[1, 1], [1, 2]], "{:?}", r.cut_cells);
    assert!(r.cell_truncated);
    let none = db.query("SELECT id FROM t", 10).unwrap();
    assert!(none.cut_cells.is_empty() && !none.cell_truncated);
    let json = serde_json::to_value(&r).unwrap();
    assert_eq!(json["cutCells"], serde_json::json!([[1, 1], [1, 2]]));
    assert!(serde_json::to_value(&none).unwrap().get("cutCells").is_none(), "없으면 싣지 않는다");
    drop(db);
    let _ = std::fs::remove_dir_all(dir);
}

// ── SQLite — 실행기를 엔진 연결에 바로 ──

async fn sq(db: &Arc<Sqlite>, list: &[&str], mode: ScriptMode) -> ScriptOut {
    let plan = match script::plan_edits(&v(list), Dialect::Sqlite, mode) {
        Ok(p) => p,
        Err(e) => return script::refused(&e),
    };
    let ctl = Arc::new(Ctl::new(Arc::new(AtomicBool::new(false)), 5_000, script::SCRIPT_TIMEOUT).with_each_one());
    let run = script::execute(Engine::Sqlite(Arc::clone(db)), plan.clone(), mode, 1, Arc::clone(&ctl)).await.expect("실행");
    script::report(&plan, run, mode, &ctl, 5_000, 0)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn sqlite_edit_batch_is_all_or_nothing_and_one_row_each() {
    let (dir, file) = sqlite_file("edit");
    let db = Arc::new(Sqlite::open(&file, false).unwrap());
    db.set_write(true).unwrap();
    // ── 성공 → 커밋 ──
    let r = sq(&db, &["UPDATE \"t\" SET \"v\" = '10' WHERE \"id\" = 1", "UPDATE \"t\" SET \"v\" = '20' WHERE \"id\" = 2"], ScriptMode::Write).await;
    assert_eq!((r.outcome, r.reason), ("committed", None), "{r:?}");
    assert_eq!(count(&file, "SELECT count(*) FROM t WHERE v IN (10, 20)"), 2);
    // ── 0 행 → 전부 되돌림 · 그 줄을 짚는다 ──
    let r = sq(&db, &["UPDATE t SET v = 11 WHERE id = 1", "UPDATE t SET v = 99 WHERE id = 99"], ScriptMode::Write).await;
    assert_eq!((r.outcome, r.reason, r.failed.as_ref().map(|f| f.index)), ("rolledBack", Some("rowCount"), Some(1)), "{r:?}");
    assert_eq!(count(&file, "SELECT count(*) FROM t WHERE v = 11"), 0);
    assert!(db.is_autocommit());
    // ── 둘 이상 → 되돌림 ──
    let r = sq(&db, &["UPDATE t SET v = 5 WHERE id >= 1"], ScriptMode::Write).await;
    assert_eq!((r.outcome, r.reason, r.failed.as_ref().map(|f| f.index)), ("rolledBack", Some("rowCount"), Some(0)), "{r:?}");
    assert_eq!(count(&file, "SELECT count(*) FROM t WHERE v = 5"), 0);
    // ── 엔진 오류 → 되돌림 ──
    let r = sq(&db, &["UPDATE t SET v = 12 WHERE id = 1", "UPDATE t SET id = 1 WHERE id = 2"], ScriptMode::Write).await;
    assert_eq!((r.outcome, r.reason), ("rolledBack", Some("error")), "{r:?}");
    assert_eq!(count(&file, "SELECT count(*) FROM t WHERE v = 12"), 0);
    // ── 작업 안 — 앞 묶음은 살고 이번 묶음만 되돌린다 ──
    db.tx_begin().unwrap();
    let r = sq(&db, &["UPDATE t SET v = 30 WHERE id = 3"], ScriptMode::InWork).await;
    assert_eq!(r.outcome, "work", "{r:?}");
    let r = sq(&db, &["UPDATE t SET v = 13 WHERE id = 1", "UPDATE t SET v = 0 WHERE id = 404"], ScriptMode::InWork).await;
    assert_eq!((r.outcome, r.reason), ("workUndone", Some("rowCount")), "{r:?}");
    assert!(db.in_tx(), "작업은 산다");
    db.tx_end(true).unwrap();
    assert_eq!(count(&file, "SELECT count(*) FROM t WHERE v = 30"), 1, "앞 묶음은 커밋됐다");
    assert_eq!(count(&file, "SELECT count(*) FROM t WHERE v = 13"), 0, "실패한 묶음은 없다");
    // ── 사전 거절 — 아무것도 돌지 않는다 ──
    let r = sq(&db, &["UPDATE t SET v = 14 WHERE id = 1", "DELETE FROM t WHERE id = 2"], ScriptMode::Write).await;
    assert_eq!((r.outcome, r.failed.as_ref().map(|f| f.index)), ("refused", Some(1)), "{r:?}");
    assert_eq!(count(&file, "SELECT count(*) FROM t WHERE v = 14"), 0);
    drop(db);
    let _ = std::fs::remove_dir_all(dir);
}

// ── 실제 서버 — 표(`table::edit_apply`)를 그대로 ──

const CONN: u64 = 7_700_201;
const CONN_SQ: u64 = 7_700_202;

/// 표를 거친 SQLite — 수동 커밋이어도 [적용] 은 바로 커밋하고, 열린 작업 안으로는 넣지 않는다.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn sqlite_edit_commits_even_when_auto_commit_is_off() {
    let (dir, file) = sqlite_file("edit-table");
    let list = dir.join("db-connections.json");
    let row = serde_json::json!([{ "id": "Edit_sqlite", "name": "Edit_sqlite", "engine": "sqlite", "path": file.to_string_lossy() }]);
    std::fs::write(&list, row.to_string()).unwrap();
    conns::set_path_override(Some(list));
    table::conn_opened(CONN_SQ);
    let secrets = super::net::OpenSecrets { password: None, ssh: Default::default(), vault: false, from_vault: false };
    let opened = table::open("edit-sq".into(), "edit-sq".into(), CONN_SQ, table::ConnRef { id: "Edit_sqlite".into() }, secrets).await;
    conns::set_path_override(None);
    let o = match opened {
        Ok(o) => o,
        Err(super::net::OpenError::Msg(m)) => panic!("열기 실패: {m}"),
        Err(super::net::OpenError::Ssh(e)) => panic!("ssh {e:?}"),
    };
    table::set_write(o.handle, o.lease, true).await.unwrap();
    table::set_auto_commit(o.handle, o.lease, false).unwrap();
    // 성공 → 커밋 · 작업 없음
    let r = ed(&o, &["UPDATE \"t\" SET \"v\" = '10' WHERE \"id\" = 1", "UPDATE \"t\" SET \"v\" = '20' WHERE \"id\" = 2"], 0).await;
    assert_eq!((r.outcome, state(&r)["state"].as_str()), ("committed", Some("none")), "{r:?}");
    assert_eq!(count(&file, "SELECT count(*) FROM t WHERE v IN (10, 20)"), 2, "밖에서 바로 보인다");
    // 실패 → 전부 되돌림 · 작업 없음
    let r = ed(&o, &["UPDATE t SET v = 11 WHERE id = 1", "UPDATE t SET v = 99 WHERE id = 404"], 0).await;
    assert_eq!(
        (r.outcome, r.reason, r.failed.as_ref().map(|f| f.index), r.work_closed, state(&r)["state"].as_str()),
        ("rolledBack", Some("rowCount"), Some(1), false, Some("none")),
        "{r:?}"
    );
    assert_eq!(count(&file, "SELECT count(*) FROM t WHERE v = 11"), 0);
    // 편집기에서 연 작업 — 거절(실행 0) · 작업은 그대로. 작업 id 를 모르는 화면(0)은 조정 장치에서 거절된다
    let tid = table::tx_begin(o.handle, o.lease).await.unwrap().id;
    let r = ed(&o, &["UPDATE t SET v = 12 WHERE id = 1"], tid).await;
    assert_eq!((r.outcome, r.results.len(), state(&r)["state"].as_str()), ("refused", 0, Some("open")), "{r:?}");
    assert!(table::edit_apply(o.handle, o.lease, v(&["UPDATE t SET v = 12 WHERE id = 1"]), "e".into(), 5_000, Some(0)).await.is_err());
    let r = table::edit_apply(o.handle, o.lease, v(&["UPDATE t SET v = 12 WHERE id = 1"]), "e".into(), 5_000, None).await.unwrap();
    assert_eq!(r.outcome, "refused", "{r:?}");
    table::tx_end(o.handle, o.lease, tid, false).await.unwrap();
    assert_eq!(count(&file, "SELECT count(*) FROM t WHERE v = 12"), 0);
    table::close(o.handle, None).unwrap();
    let _ = std::fs::remove_dir_all(dir);
}

async fn ed(o: &table::Opened, list: &[&str], tx: u64) -> ScriptOut {
    table::edit_apply(o.handle, o.lease, v(list), "e".into(), 5_000, Some(tx)).await.expect("편집")
}

fn state(r: &ScriptOut) -> Value {
    serde_json::to_value(r.tx.as_ref().expect("tx")).unwrap()
}

/// 값의 `'` · `\` · 한글 · 이모지
const TRICKY: &str = "it's a\\b 한글 😀";

async fn pg_text(a: &tokio_postgres::Client, sql: &str) -> Option<String> {
    a.query_one(sql, &[]).await.unwrap().get(0)
}

async fn pg_edit_suite(a: &tokio_postgres::Client, id: &str, pw: &str) {
    a.batch_execute(
        "DROP TABLE IF EXISTS edit_t; CREATE TABLE edit_t(id bigint PRIMARY KEY, name text, n int, d date, b boolean, memo text NOT NULL DEFAULT ''); \
         INSERT INTO edit_t VALUES (9007199254740993, 'big', 1, NULL, NULL, 'x'), (9007199254740992, 'near', 1, NULL, NULL, 'x'), (2, 'two', 2, NULL, NULL, 'y'), (3, 'three', 3, NULL, NULL, 'z')",
    )
    .await
    .unwrap();
    let o = open_on(CONN, "edit-pg", id, pw).await;
    let max = super::value::CELL_MAX;
    let q = table::query(o.handle, o.lease, format!("SELECT repeat('a', {max}), repeat('a', {})", max + 1), "c".into(), 10, 5_000, Some(0)).await.unwrap();
    assert_eq!(q.cut_cells, vec![[0, 1]], "잘린 칸만");
    let pg_lit = |s: &str| format!("E'{}'", s.replace('\\', "\\\\").replace('\'', "''"));
    // ── ① 자동 커밋 — 한 묶음 · 큰 정수 키(따옴표 없이) · 글자를 수 · 날짜 · 참거짓 칸에 · 빈 글 · NULL ──
    let first = format!(
        "UPDATE \"public\".\"edit_t\" SET \"name\" = {}, \"n\" = '42', \"d\" = '2026-12-04', \"b\" = 'true' WHERE \"id\" = 9007199254740993",
        pg_lit(TRICKY)
    );
    let r = ed(&o, &[&first, "UPDATE \"public\".\"edit_t\" SET \"memo\" = '' WHERE \"id\" = 2", "UPDATE \"public\".\"edit_t\" SET \"name\" = NULL WHERE \"id\" = 3"], 0).await;
    assert_eq!((r.outcome, r.reason), ("committed", None), "{r:?}");
    assert_eq!(pg_text(a, "SELECT name FROM edit_t WHERE id = 9007199254740993").await.as_deref(), Some(TRICKY));
    assert_eq!(pg_text(a, "SELECT name FROM edit_t WHERE id = 9007199254740992").await.as_deref(), Some("near"), "이웃 키는 그대로");
    assert_eq!(pg_count(a, "SELECT count(*) FROM edit_t WHERE id = 9007199254740993 AND n = 42 AND d = DATE '2026-12-04' AND b").await, 1);
    assert_eq!(pg_count(a, "SELECT count(*) FROM edit_t WHERE id = 2 AND memo = ''").await, 1, "빈 글 = 빈 문자열");
    assert_eq!(pg_count(a, "SELECT count(*) FROM edit_t WHERE id = 3 AND name IS NULL").await, 1);
    // ── ② 0 행 문장 → 전부 되돌림 ──
    let r = ed(&o, &["UPDATE \"public\".\"edit_t\" SET \"n\" = '7' WHERE \"id\" = 2", "UPDATE \"public\".\"edit_t\" SET \"n\" = '7' WHERE \"id\" = 12345"], 0).await;
    assert_eq!((r.outcome, r.reason, r.failed.as_ref().map(|f| f.index)), ("rolledBack", Some("rowCount"), Some(1)), "{r:?}");
    assert_eq!(pg_count(a, "SELECT count(*) FROM edit_t WHERE n = 7").await, 0);
    // ── ③ 형이 맞지 않는 글 → 엔진 오류 · 되돌림 ──
    let r = ed(&o, &["UPDATE \"public\".\"edit_t\" SET \"n\" = 'abc' WHERE \"id\" = 2"], 0).await;
    assert_eq!((r.outcome, r.reason), ("rolledBack", Some("error")), "{r:?}");
    assert!(r.failed.as_ref().unwrap().message.contains("22P02"), "{:?}", r.failed);
    // ── ④ 수동 커밋이어도 [적용] 은 바로 커밋 · 작업이 남지 않는다 · 실패하면 전부 되돌림 ──
    table::set_auto_commit(o.handle, o.lease, false).unwrap();
    let r = ed(&o, &["UPDATE \"public\".\"edit_t\" SET \"n\" = '8' WHERE \"id\" = 2"], 0).await;
    assert_eq!((r.outcome, state(&r)["state"].as_str()), ("committed", Some("none")), "{r:?}");
    assert_eq!(pg_count(a, "SELECT count(*) FROM edit_t WHERE id = 2 AND n = 8").await, 1, "밖에서 바로 보인다");
    let r = ed(&o, &["UPDATE \"public\".\"edit_t\" SET \"n\" = '9' WHERE \"id\" = 3", "UPDATE \"public\".\"edit_t\" SET \"n\" = '9' WHERE \"id\" = 404"], 0).await;
    assert_eq!(
        (r.outcome, r.reason, r.failed.as_ref().map(|f| f.index), r.work_closed, state(&r)["state"].as_str()),
        ("rolledBack", Some("rowCount"), Some(1), false, Some("none")),
        "{r:?}"
    );
    assert_eq!(pg_count(a, "SELECT count(*) FROM edit_t WHERE n = 9").await, 0, "실패한 묶음은 없다");
    assert_eq!(pg_count(a, "SELECT count(*) FROM pg_stat_activity WHERE state LIKE 'idle in transaction%'").await, 0, "열린 트랜잭션 없음");
    // ── ⑤ 편집기에서 연 작업이 있으면 거절 — 아무것도 돌지 않고 작업은 그대로 ──
    let tid = table::tx_begin(o.handle, o.lease).await.unwrap().id;
    let r = ed(&o, &["UPDATE \"public\".\"edit_t\" SET \"n\" = '11' WHERE \"id\" = 3"], tid).await;
    assert_eq!((r.outcome, r.results.len(), state(&r)["state"].as_str()), ("refused", 0, Some("open")), "{r:?}");
    table::tx_end(o.handle, o.lease, tid, true).await.unwrap();
    assert_eq!(pg_count(a, "SELECT count(*) FROM edit_t WHERE n = 11").await, 0);
    table::set_auto_commit(o.handle, o.lease, true).unwrap();
    table::close(o.handle, None).unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "AYNX_TEST_PG_URL 이 있을 때만 — 실제 PostgreSQL"]
async fn pg_edit() {
    let Some(url) = env("AYNX_TEST_PG_URL") else {
        eprintln!("AYNX_TEST_PG_URL 없음 — 건너뜀");
        return;
    };
    let cfg = tokio_postgres::Config::from_str(&url).unwrap();
    let pw = String::from_utf8(cfg.get_password().unwrap().to_vec()).unwrap();
    let port = cfg.get_ports()[0];
    let file = write_conns("edit-pg", &[("Edit_pg-direct", DbEngine::Postgres, "127.0.0.1", port, Some("postgres"), "postgres")]);
    let a = pg_admin(&url).await;
    pg_edit_suite(&a, "Edit_pg-direct", &pw).await;
    a.batch_execute("DROP TABLE IF EXISTS edit_t").await.unwrap();
    conns::set_path_override(None);
    let _ = std::fs::remove_dir_all(file.parent().unwrap());
}

async fn my_hex_of(a: &mut mysql_async::Conn, sql: &str) -> String {
    a.query_first::<String, _>(sql).await.unwrap().unwrap()
}

async fn my_edit_suite(url: &str, id: &str, label: &str) {
    let opts = mysql_async::Opts::from_url(url).unwrap();
    let pw = opts.pass().unwrap_or_default().to_string();
    let port = opts.tcp_port();
    let file = write_conns(label, &[(id, DbEngine::Mysql, "127.0.0.1", port, Some("edit"), "root")]);
    let mut a = mysql_async::Conn::new(opts.clone()).await.expect("관리 연결");
    a.query_drop(
        "DROP DATABASE IF EXISTS edit; CREATE DATABASE edit; \
         CREATE TABLE edit.edit_t(id BIGINT UNSIGNED PRIMARY KEY, name VARCHAR(100) CHARACTER SET utf8mb4, n INT, d DATE, b BOOLEAN, memo VARCHAR(50) NOT NULL DEFAULT '') ENGINE=InnoDB; \
         INSERT INTO edit.edit_t VALUES (18446744073709551615, 'max', 1, NULL, NULL, 'x'), (18446744073709551614, 'near', 1, NULL, NULL, 'x'), (2, 'two', 2, NULL, NULL, 'y'), (3, 'three', 3, NULL, NULL, 'z')",
    )
    .await
    .unwrap();
    let original_mode = a.query_first::<String, _>("SELECT @@GLOBAL.sql_mode").await.unwrap().unwrap();
    let hex_tricky: String = TRICKY.bytes().map(|b| format!("{b:02X}")).collect();
    let set_name = |key: &str, mode_tag: &str| {
        format!("UPDATE `edit`.`edit_t` SET `name` = {}, `memo` = '{mode_tag}' WHERE `id` = {key}", my_hex(TRICKY))
    };
    // ── ① 백슬래시 — NO_BACKSLASH_ESCAPES 가 꺼졌든 켜졌든 같은 바이트 ──
    for (n, extra) in [(0, ""), (1, "NO_BACKSLASH_ESCAPES")] {
        let mode = if extra.is_empty() { original_mode.clone() } else { format!("{original_mode},{extra}").trim_start_matches(',').to_string() };
        a.query_drop(format!("SET GLOBAL sql_mode = '{mode}'")).await.unwrap();
        // 전역 값은 새 연결부터 — 열 때마다 새 흐름
        let o = open_on(CONN, &format!("edit-{label}-{n}"), id, &pw).await;
        let q = table::query(o.handle, o.lease, "SELECT @@SESSION.sql_mode".into(), "m".into(), 1, 5_000, Some(0)).await.unwrap();
        let session_mode = q.rows[0][0].as_str().unwrap_or_default().to_string();
        assert_eq!(session_mode.contains("NO_BACKSLASH_ESCAPES"), n == 1, "이 연결의 모드: {session_mode}");
        let seen = ed(&o, &["UPDATE `edit`.`edit_t` SET `n` = '1' WHERE `id` = 2"], 0).await;
        assert_eq!(seen.outcome, "committed", "{seen:?}");
        let r = ed(&o, &[&set_name("18446744073709551615", &format!("m{n}"))], 0).await;
        assert_eq!((r.outcome, r.reason), ("committed", None), "{extra}: {r:?}");
        let got = my_hex_of(&mut a, "SELECT HEX(name) FROM edit.edit_t WHERE id = 18446744073709551615").await;
        assert_eq!(got, hex_tricky, "{extra}: 바이트 그대로");
        // 평 '…' 의 ' 겹치기도 두 모드 같다
        let r = ed(&o, &["UPDATE `edit`.`edit_t` SET `name` = 'it''s 한글 😀' WHERE `id` = 3"], 0).await;
        assert_eq!(r.outcome, "committed", "{r:?}");
        assert_eq!(my_hex_of(&mut a, "SELECT HEX(name) FROM edit.edit_t WHERE id = 3").await, "it's 한글 😀".bytes().map(|b| format!("{b:02X}")).collect::<String>());
        table::close(o.handle, None).unwrap();
    }
    a.query_drop(format!("SET GLOBAL sql_mode = '{original_mode}'")).await.unwrap();
    assert_eq!(my_count(&mut a, "SELECT COUNT(*) FROM edit.edit_t WHERE id = 18446744073709551614 AND name = 'near'").await, 1, "이웃 큰 키는 그대로");
    let o = open_on(CONN, &format!("edit-{label}"), id, &pw).await;
    let max = super::value::CELL_MAX;
    let q = table::query(o.handle, o.lease, format!("SELECT REPEAT('a', {max}), REPEAT('a', {})", max + 1), "c".into(), 10, 5_000, Some(0)).await.unwrap();
    assert_eq!(q.cut_cells, vec![[0, 1]], "잘린 칸만");
    // ── ② 자동 커밋 — 글자를 수 · 날짜 · 참거짓 칸에 · 빈 글 · NULL · 값이 같은 칸(바뀐 행 0 · 짚은 행 1) ──
    let r = ed(
        &o,
        &[
            "UPDATE `edit`.`edit_t` SET `n` = '42', `d` = '2026-12-04', `b` = '1' WHERE `id` = 18446744073709551615",
            "UPDATE `edit`.`edit_t` SET `memo` = '' WHERE `id` = 2",
            "UPDATE `edit`.`edit_t` SET `name` = NULL WHERE `id` = 3",
            "UPDATE `edit`.`edit_t` SET `n` = '1' WHERE `id` = 18446744073709551614",
        ],
        0,
    )
    .await;
    assert_eq!((r.outcome, r.reason), ("committed", None), "{r:?}");
    assert_eq!(r.results[3].out.affected, Some(0), "값이 같아 바뀐 행은 0");
    assert_eq!(my_count(&mut a, "SELECT COUNT(*) FROM edit.edit_t WHERE id = 18446744073709551615 AND n = 42 AND d = '2026-12-04' AND b = 1").await, 1);
    assert_eq!(my_count(&mut a, "SELECT COUNT(*) FROM edit.edit_t WHERE id = 2 AND memo = ''").await, 1, "빈 글 = 빈 문자열");
    assert_eq!(my_count(&mut a, "SELECT COUNT(*) FROM edit.edit_t WHERE id = 3 AND name IS NULL").await, 1);
    // ── ③ 0 행 문장 → 전부 되돌림 ──
    let r = ed(&o, &["UPDATE `edit`.`edit_t` SET `n` = '7' WHERE `id` = 2", "UPDATE `edit`.`edit_t` SET `n` = '7' WHERE `id` = 12345"], 0).await;
    assert_eq!((r.outcome, r.reason, r.failed.as_ref().map(|f| f.index)), ("rolledBack", Some("rowCount"), Some(1)), "{r:?}");
    assert_eq!(my_count(&mut a, "SELECT COUNT(*) FROM edit.edit_t WHERE n = 7").await, 0);
    // ── ④ 형이 맞지 않는 글 → 엄격 모드의 엔진 오류 · 되돌림 ──
    let r = ed(&o, &["UPDATE `edit`.`edit_t` SET `n` = '8' WHERE `id` = 3", "UPDATE `edit`.`edit_t` SET `n` = 'abc' WHERE `id` = 2"], 0).await;
    assert_eq!((r.outcome, r.reason), ("rolledBack", Some("error")), "{r:?}");
    assert_eq!(my_count(&mut a, "SELECT COUNT(*) FROM edit.edit_t WHERE n = 8").await, 0);
    // ── ⑤ 수동 커밋이어도 [적용] 은 바로 커밋 · 작업이 남지 않는다 · 실패하면 전부 되돌림 ──
    table::set_auto_commit(o.handle, o.lease, false).unwrap();
    let r = ed(&o, &["UPDATE `edit`.`edit_t` SET `n` = '8' WHERE `id` = 2"], 0).await;
    assert_eq!((r.outcome, state(&r)["state"].as_str()), ("committed", Some("none")), "{r:?}");
    assert_eq!(my_count(&mut a, "SELECT COUNT(*) FROM edit.edit_t WHERE id = 2 AND n = 8").await, 1, "밖에서 바로 보인다");
    let r = ed(&o, &["UPDATE `edit`.`edit_t` SET `n` = '9' WHERE `id` = 3", "UPDATE `edit`.`edit_t` SET `n` = '9' WHERE `id` = 404"], 0).await;
    assert_eq!(
        (r.outcome, r.reason, r.failed.as_ref().map(|f| f.index), r.work_closed, state(&r)["state"].as_str()),
        ("rolledBack", Some("rowCount"), Some(1), false, Some("none")),
        "{r:?}"
    );
    assert_eq!(my_count(&mut a, "SELECT COUNT(*) FROM edit.edit_t WHERE n = 9").await, 0, "실패한 묶음은 없다");
    assert_eq!(my_count(&mut a, "SELECT COUNT(*) FROM information_schema.innodb_trx").await, 0, "열린 트랜잭션 없음");
    // ── ⑥ 편집기에서 연 작업이 있으면 거절 — 아무것도 돌지 않고 작업은 그대로 ──
    let tid = table::tx_begin(o.handle, o.lease).await.unwrap().id;
    let r = ed(&o, &["UPDATE `edit`.`edit_t` SET `n` = '11' WHERE `id` = 3"], tid).await;
    assert_eq!((r.outcome, r.results.len(), state(&r)["state"].as_str()), ("refused", 0, Some("open")), "{r:?}");
    table::tx_end(o.handle, o.lease, tid, true).await.unwrap();
    assert_eq!(my_count(&mut a, "SELECT COUNT(*) FROM edit.edit_t WHERE n = 11").await, 0);
    table::set_auto_commit(o.handle, o.lease, true).unwrap();
    table::close(o.handle, None).unwrap();
    a.query_drop("DROP DATABASE IF EXISTS edit").await.unwrap();
    let _ = a.disconnect().await;
    conns::set_path_override(None);
    let _ = std::fs::remove_dir_all(file.parent().unwrap());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "AYNX_TEST_MY_URL 이 있을 때만 — 실제 MySQL 8.4"]
async fn mysql_edit() {
    let Some(url) = env("AYNX_TEST_MY_URL") else {
        eprintln!("AYNX_TEST_MY_URL 없음 — 건너뜀");
        return;
    };
    my_edit_suite(&url, "Edit_my-direct", "edit-mysql").await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
#[ignore = "AYNX_TEST_MARIA_URL 이 있을 때만 — 실제 MariaDB 11"]
async fn mariadb_edit() {
    let Some(url) = env("AYNX_TEST_MARIA_URL") else {
        eprintln!("AYNX_TEST_MARIA_URL 없음 — 건너뜀");
        return;
    };
    my_edit_suite(&url, "Edit_maria-dir", "edit-maria").await;
}
