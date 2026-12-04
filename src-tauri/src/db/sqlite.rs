//! **SQLite 엔진**(rusqlite 0.40, bundled) — 모든 함수가 **블로킹**이다(부르는 쪽 `table` 이 블로킹 풀에서 부른다).
//!
//! - **읽기 전용은 세 겹** — `SQLITE_OPEN_READ_ONLY` · `PRAGMA query_only=ON` · `Statement::readonly()` 가 거짓이면 실행하지 않음.
//!   쓰기를 켜면 `SQLITE_OPEN_READ_WRITE` 로 **다시 연다**. 만들기(`CREATE`) · URI 깃발은 쓰지 않는다 — 없는 파일을 만들지 않고 경로
//!   글자가 열기 방식을 바꾸지 못한다.
//! - **문장 하나**: 가드 다음에 prepare 꼬리(`Error::MultipleStatement`)로 한 번 더.
//! - **한 번에 하나**: 연결 잠금을 `try_lock` — 이미 돌고 있으면 [`EngineError::Busy`](기다리는 동안 시간 제한이 엉뚱하게 흐르지 않게).
//! - **트랜잭션 작업**의 진실은 문장마다 다시 읽는 `is_autocommit()` 이다 — `interrupt` 로 끊긴 쓰기 · `INSERT OR ROLLBACK` 충돌은
//!   SQLite 가 **트랜잭션 전체**를 되감는다. 정리에 실패하면 더 실행하지 않고 작업 전체를 되돌리고(사람 문장은 트랜잭션을 끝낼 수 없어
//!   되돌림이 증명된다), 되돌리기마저 실패하면 연결을 다시 연다(닫히는 연결의 트랜잭션은 되감긴다).
//! - `SQLITE_BUSY_SNAPSHOT`(WAL — 스냅숏이 낡아 쓰기를 못 함)은 "작업을 처음부터 다시" 를 붙인다(같은 문장만 다시 해서는 풀리지 않는다).

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, TryLockError};
use std::time::{Duration, Instant};

use rusqlite::{ffi::ErrorCode, Connection, InterruptHandle, OpenFlags};
use serde_json::{json, Value};

use super::definition::{self, DefKind, DefTarget, DefinitionOut};
use super::guard::{self, GuardError};
use super::value::{self, approx_len};
use super::detail::{self, ConstraintOut, ForeignKeyOut, IndexOut, TableDetail, TriggerOut};
use super::{cap_objects, objects_json, ColumnOut, Dialect, EngineError, ObjectOut, QueryOut, RunEnd, RESPONSE_MAX, RUN_SAVEPOINT};
use crate::i18n::tr;

/// 다른 프로세스가 쓰는 중일 때.
const BUSY_WAIT: Duration = Duration::from_secs(2);

pub(crate) struct Sqlite {
    path: PathBuf,
    conn: Mutex<Connection>,
    interrupt: Mutex<InterruptHandle>,
    writable: AtomicBool,
    /// 연결 잠금을 쥔 일마다 `!is_autocommit()` 로 맞춘다.
    in_tx: AtomicBool,
    last_run: Mutex<Option<RunEnd>>,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn open_conn(path: &Path, writable: bool) -> Result<Connection, String> {
    if !path.is_absolute() {
        return Err(tr!(
            ko: "SQLite 파일 경로는 절대 경로여야 합니다",
            en: "The SQLite file path must be absolute"
        ));
    }
    let mode = if writable {
        OpenFlags::SQLITE_OPEN_READ_WRITE
    } else {
        OpenFlags::SQLITE_OPEN_READ_ONLY
    };
    let conn = Connection::open_with_flags(path, mode | OpenFlags::SQLITE_OPEN_NO_MUTEX).map_err(|e| {
        tr!(
            ko: "SQLite 파일을 열지 못했습니다 ({path}): {e}",
            en: "Could not open the SQLite file ({path}): {e}",
            path = path.display()
        )
    })?;
    let setup = conn.busy_timeout(BUSY_WAIT).and_then(|_| {
        if writable {
            Ok(())
        } else {
            conn.pragma_update(None, "query_only", true)
        }
    });
    setup.map_err(|e| tr!(ko: "SQLite 연결을 준비하지 못했습니다: {e}", en: "Could not prepare the SQLite connection: {e}"))?;
    Ok(conn)
}

fn engine_err(e: rusqlite::Error) -> EngineError {
    if e.sqlite_error_code() == Some(ErrorCode::OperationInterrupted) {
        return EngineError::Interrupted;
    }
    if matches!(e, rusqlite::Error::MultipleStatement) {
        return GuardError::Multiple.into();
    }
    if let rusqlite::Error::SqliteFailure(f, _) = &e {
        if f.extended_code == rusqlite::ffi::SQLITE_BUSY_SNAPSHOT {
            return EngineError::Message(format!(
                "{}\n{}",
                tr!(ko: "SQLite 오류: {e}", en: "SQLite error: {e}"),
                super::serialization_note()
            ));
        }
    }
    EngineError::Message(tr!(ko: "SQLite 오류: {e}", en: "SQLite error: {e}"))
}

/// `seq` 순.
fn database_names(conn: &Connection) -> Result<Vec<String>, EngineError> {
    let mut st = conn
        .prepare("SELECT name FROM pragma_database_list ORDER BY seq")
        .map_err(engine_err)?;
    let it = st.query_map([], |r| r.get::<_, String>(0)).map_err(engine_err)?;
    it.collect::<Result<_, _>>().map_err(engine_err)
}

/// 이름은 **바인드 인자**(식별자 자리에 넣기 전에 확인한다).
fn known_database(conn: &Connection, name: &str) -> Result<bool, EngineError> {
    conn.query_row("SELECT EXISTS (SELECT 1 FROM pragma_database_list WHERE name = ?1)", [name], |r| r.get(0))
        .map_err(engine_err)
}

fn query_rows<T>(
    conn: &Connection,
    sql: &str,
    params: impl rusqlite::Params,
    f: impl FnMut(&rusqlite::Row<'_>) -> rusqlite::Result<T>,
) -> Result<Vec<T>, EngineError> {
    let mut st = conn.prepare(sql).map_err(engine_err)?;
    let it = st.query_map(params, f).map_err(engine_err)?;
    it.collect::<Result<_, _>>().map_err(engine_err)
}

fn quote_ident(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}

impl Sqlite {
    /// 사람 타일(`db_open`)은 참으로 열고(못 열면 거짓으로 다시), AI 읽기 연결은 늘 거짓이다.
    pub(crate) fn open(path: &Path, writable: bool) -> Result<Sqlite, String> {
        let conn = open_conn(path, writable)?;
        let interrupt = conn.get_interrupt_handle();
        Ok(Sqlite {
            path: path.to_path_buf(),
            conn: Mutex::new(conn),
            interrupt: Mutex::new(interrupt),
            writable: AtomicBool::new(writable),
            in_tx: AtomicBool::new(false),
            last_run: Mutex::new(None),
        })
    }

    pub(crate) fn server_version() -> String {
        format!("SQLite {}", rusqlite::version())
    }

    pub(crate) fn writable(&self) -> bool {
        self.writable.load(Ordering::SeqCst)
    }

    /// **시험 전용** — 연결이 트랜잭션 밖(자동 커밋)인가.
    #[cfg(test)]
    pub(crate) fn is_autocommit(&self) -> bool {
        lock(&self.conn).is_autocommit()
    }

    /// 아무것도 안 돌면 아무 일도 없다 — 어느 스레드에서든.
    pub(crate) fn interrupt(&self) {
        lock(&self.interrupt).interrupt();
    }

    /// **시험 전용** — 연결 잠금을 쥔다(방치 되돌리기의 바쁨 재시도 시험).
    #[cfg(test)]
    pub(crate) fn hold_for_test(&self) -> std::sync::MutexGuard<'_, Connection> {
        lock(&self.conn)
    }

    fn try_conn(&self) -> Result<std::sync::MutexGuard<'_, Connection>, EngineError> {
        match self.conn.try_lock() {
            Ok(g) => Ok(g),
            Err(TryLockError::Poisoned(p)) => Ok(p.into_inner()),
            Err(TryLockError::WouldBlock) => Err(EngineError::Busy),
        }
    }

    pub(crate) fn in_tx(&self) -> bool {
        self.in_tx.load(Ordering::SeqCst)
    }

    fn sync_tx(&self, conn: &Connection) {
        self.in_tx.store(!conn.is_autocommit(), Ordering::SeqCst);
    }

    /// 앱 고정 `BEGIN DEFERRED` — 첫 쓰기에서 잠금을 잡는다(조회만 하면 다른 연결을 막지 않는다).
    pub(crate) fn tx_begin(&self) -> Result<(), EngineError> {
        let conn = self.try_conn()?;
        if !conn.is_autocommit() {
            return Err(EngineError::Message(super::tx::Refusal::AlreadyOpen.message()));
        }
        let r = conn.execute_batch("BEGIN DEFERRED").map_err(engine_err);
        self.sync_tx(&conn);
        r
    }

    /// 실패하면(다른 연결의 읽기가 커밋을 막는 `SQLITE_BUSY` 등) 작업이 남았는지는 [`Sqlite::in_tx`] 가 말한다.
    pub(crate) fn tx_end(&self, commit: bool) -> Result<Option<String>, super::TxEndError> {
        let conn = self.try_conn().map_err(|_| super::TxEndError::Busy)?;
        let r = conn.execute_batch(if commit { "COMMIT" } else { "ROLLBACK" });
        self.sync_tx(&conn);
        r.map(|()| None).map_err(|e| super::TxEndError::Failed(match engine_err(e) {
            EngineError::Message(m) => m,
            other => format!("{other:?}"),
        }))
    }

    /// SQLite 는 표가 끝까지 기다리므로(`table::run_timed`) 버릴 일이 없다.
    pub(crate) fn abandon(&self) {}

    pub(crate) fn take_run_end(&self) -> Option<RunEnd> {
        lock(&self.last_run).take()
    }

    pub(crate) fn query(&self, sql: &str, max_rows: usize) -> Result<QueryOut, EngineError> {
        self.query_as(sql, max_rows, false)
    }

    /// `read` 면 쓰기 모드여도 읽기 전용 길로 돈다(작업 밖 조회). 작업 안이면 `read` 를 보지 않고 세이브포인트(`RUN_SAVEPOINT`)로 감싼다.
    pub(crate) fn query_as(&self, sql: &str, max_rows: usize, read: bool) -> Result<QueryOut, EngineError> {
        self.query_ctl(sql, max_rows, read, &AtomicBool::new(false))
    }

    /// 작업 안이면 세이브포인트를 풀기 직전에 `stop` 을 다시 본다(섰으면 성공한 실행도 되돌린다).
    pub(crate) fn query_ctl(&self, sql: &str, max_rows: usize, read: bool, stop: &AtomicBool) -> Result<QueryOut, EngineError> {
        let mut conn = self.try_conn()?;
        *lock(&self.last_run) = None;
        let in_work = self.writable() && self.in_tx() && !conn.is_autocommit();
        let r = if in_work {
            conn.execute_batch(&format!("SAVEPOINT {RUN_SAVEPOINT}")).map_err(engine_err)?;
            let mut r = self.query_on(&conn, sql, max_rows, false);
            if r.is_ok() && stop.load(Ordering::SeqCst) {
                r = Err(EngineError::Interrupted);
            }
            let end = self.savepoint_end(&mut conn, r.is_ok());
            *lock(&self.last_run) = Some(end);
            r
        } else {
            self.query_on(&conn, sql, max_rows, read)
        };
        self.sync_tx(&conn);
        r
    }

    /// SQLite 가 트랜잭션 전체를 되감았으면 세이브포인트도 없다 — 건드리지 않는다(밖에서 `SAVEPOINT` 를 다시 걸면 새 트랜잭션이 열린다).
    fn savepoint_end(&self, conn: &mut Connection, keep: bool) -> RunEnd {
        if conn.is_autocommit() {
            return if keep {
                RunEnd::Unknown(super::tx_vanished_note())
            } else {
                RunEnd::RolledBack { note: None }
            };
        }
        let sql = if keep {
            format!("RELEASE {RUN_SAVEPOINT}")
        } else {
            format!("ROLLBACK TO {RUN_SAVEPOINT}; RELEASE {RUN_SAVEPOINT}")
        };
        let e = match conn.execute_batch(&sql) {
            Ok(()) if keep => return RunEnd::Kept,
            Ok(()) => return RunEnd::Undone { note: None },
            Err(e) => e,
        };
        let why = e.to_string();
        if conn.execute_batch("ROLLBACK").is_ok() && conn.is_autocommit() {
            return RunEnd::RolledBack { note: Some(super::recovery_failed_note(&why, true, false)) };
        }
        // 되돌리지 못했다 — 연결을 새로 열어 옛것을 닫는다(트랜잭션이 되감긴다).
        match open_conn(&self.path, self.writable()) {
            Ok(fresh) => {
                *lock(&self.interrupt) = fresh.get_interrupt_handle();
                *conn = fresh;
                RunEnd::RolledBack { note: Some(super::recovery_failed_note(&why, false, false)) }
            }
            Err(m) => RunEnd::Unknown(format!("{}\n{m}", super::recovery_failed_note(&why, false, false))),
        }
    }

    /// 쓰기 모드 연결이면 읽기 전용 거절은 `ReadOnlyRefused`.
    fn query_on(&self, conn: &Connection, sql: &str, max_rows: usize, read_only: bool) -> Result<QueryOut, EngineError> {
        let started = Instant::now();
        // 잠금을 쥔 뒤에 읽는다 — 쓰기 전환(`set_write`)도 같은 잠금 안에서 바뀐다.
        let writable = self.writable();
        let read_only = read_only || !writable;
        let mode = if read_only { guard::Mode::ReadOnly } else { guard::Mode::of(true, self.in_tx()) };
        let checked = guard::check_mode(sql, Dialect::Sqlite, mode)?;
        let mut stmt = conn.prepare(checked.sql).map_err(engine_err)?;
        if read_only && !stmt.readonly() {
            if writable {
                return Err(EngineError::ReadOnlyRefused(tr!(
                    ko: "SQLite: 데이터를 바꾸는 문장입니다",
                    en: "SQLite: this statement changes data"
                )));
            }
            return Err(EngineError::Message(tr!(
                ko: "이 연결은 읽기 전용이라 데이터를 바꾸는 문장을 실행하지 않습니다",
                en: "This connection is read-only, so statements that change data do not run"
            )));
        }
        let ncol = stmt.column_count();
        let mut columns: Vec<ColumnOut> = (0..ncol)
            .map(|i| ColumnOut {
                name: stmt.column_name(i).unwrap_or("?").to_string(),
                ty: String::new(),
            })
            .collect();
        let changes_data = !stmt.readonly();
        // 돌려준 행 수가 곧 바뀐 행 수인 문장 — 상한 너머의 줄도 세기만 한다.
        let count_rows = changes_data && ncol > 0 && super::counts_returned_rows(&checked.keyword);
        let mut counted: u64 = 0;
        let mut out_rows: Vec<Vec<Value>> = Vec::new();
        let mut truncated = false;
        let mut cut_cells: Vec<[usize; 2]> = Vec::new();
        if ncol == 0 {
            stmt.execute([]).map_err(engine_err)?;
        } else {
            let mut size = 0usize;
            let mut rows = stmt.query([]).map_err(engine_err)?;
            while let Some(row) = rows.next().map_err(engine_err)? {
                counted += 1;
                if truncated {
                    continue;
                }
                if out_rows.len() >= max_rows {
                    truncated = true;
                    if count_rows {
                        continue;
                    }
                    break;
                }
                let mut line = Vec::with_capacity(ncol);
                let mut line_size = 2usize;
                let mut line_cut: Vec<usize> = Vec::new();
                for (i, col) in columns.iter_mut().enumerate() {
                    let v = row.get_ref(i).map_err(engine_err)?;
                    if col.ty.is_empty() {
                        if let Some(ty) = value::sqlite_storage_class(v) {
                            col.ty = ty.to_string();
                        }
                    }
                    let (j, cut) = value::to_json(value::from_sqlite(v));
                    if cut {
                        line_cut.push(i);
                    }
                    line_size += approx_len(&j);
                    line.push(j);
                }
                if size + line_size > RESPONSE_MAX && !out_rows.is_empty() {
                    truncated = true;
                    if count_rows {
                        continue;
                    }
                    break;
                }
                size += line_size;
                cut_cells.extend(line_cut.into_iter().map(|c| [out_rows.len(), c]));
                out_rows.push(line);
            }
        }
        drop(stmt);
        let affected = if count_rows { Some(counted) } else { changes_data.then(|| conn.changes()) };
        Ok(QueryOut {
            columns,
            rows: out_rows,
            truncated,
            cell_truncated: !cut_cells.is_empty(),
            cut_cells,
            affected,
            matched: None,
            elapsed_ms: started.elapsed().as_millis() as u64,
            tx: None,
        })
    }

    /// `temp` 는 쓰였을 때만 보인다.
    pub(crate) fn schema(&self) -> Result<Value, EngineError> {
        let conn = self.try_conn()?;
        let names = database_names(&conn)?;
        let schemas: Vec<Value> = names.into_iter().map(|n| json!({ "name": n })).collect();
        Ok(json!({ "schemas": schemas }))
    }

    /// DB 이름은 식별자 자리라 바인드할 수 없다 — 먼저 `pragma_database_list` 에 있는 이름인지 **바인드 인자로** 확인하고, 있을 때만
    /// 인용해 넣는다. 없으면 빈 목록.
    pub(crate) fn objects(&self, schema: Option<&str>) -> Result<Value, EngineError> {
        let conn = self.try_conn()?;
        let schema = schema.unwrap_or("main");
        if !known_database(&conn, schema)? {
            return Ok(objects_json(Vec::new(), Vec::new()));
        }
        let sql = format!(
            "SELECT type, name FROM {}.sqlite_schema WHERE type IN ('table', 'view') \
             AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY name LIMIT ?1",
            quote_ident(schema)
        );
        let mut st = conn.prepare(&sql).map_err(engine_err)?;
        let it = st
            .query_map([(super::OBJECTS_MAX + 1) as i64], |r| {
                let (ty, name): (String, String) = (r.get(0)?, r.get(1)?);
                Ok(ObjectOut::new(if ty == "view" { "view" } else { "table" }, name))
            })
            .map_err(engine_err)?;
        let rows: Vec<ObjectOut> = it.collect::<Result<_, _>>().map_err(engine_err)?;
        let mut truncated = Vec::new();
        let out = cap_objects(rows, &["table", "view"], &mut truncated);
        Ok(objects_json(out, truncated))
    }

    /// 테이블 · DB 이름은 테이블값 pragma 함수의 **바인드 인자**이고, `sqlite_schema` 앞의 DB 이름만 [`Sqlite::objects`] 처럼 존재를
    /// 확인한 뒤 인용해 넣는다.
    pub(crate) fn table_detail(&self, schema: Option<&str>, table: &str) -> Result<Value, EngineError> {
        let conn = self.try_conn()?;
        let schema = schema.unwrap_or("main");
        let not_found = || {
            EngineError::Message(tr!(
                ko: "테이블 {table} 을(를) 찾지 못했습니다",
                en: "Could not find the table {table}"
            ))
        };
        if !known_database(&conn, schema)? {
            return Err(not_found());
        }
        let q = quote_ident(schema);
        let mut d = TableDetail::default();
        // `pk` 는 기본 키 안의 순번(0 = 아님).
        let mut pk_cols: Vec<(i64, String)> = Vec::new();
        {
            let mut st = conn
                .prepare("SELECT name, type, \"notnull\", dflt_value, pk FROM pragma_table_info(?1, ?2) ORDER BY cid")
                .map_err(engine_err)?;
            let mut rows = st.query(rusqlite::params![table, schema]).map_err(engine_err)?;
            while let Some(r) = rows.next().map_err(engine_err)? {
                let (name, pk): (String, i64) = (r.get(0).map_err(engine_err)?, r.get(4).map_err(engine_err)?);
                if pk > 0 {
                    pk_cols.push((pk, name.clone()));
                }
                d.columns.push(json!({
                    "name": name,
                    "type": r.get::<_, String>(1).map_err(engine_err)?,
                    "notNull": r.get::<_, i64>(2).map_err(engine_err)? != 0,
                    "default": r.get::<_, Option<String>>(3).map_err(engine_err)?,
                    "pk": pk,
                }));
            }
        }
        if d.columns.is_empty() {
            return Err(not_found());
        }
        pk_cols.sort();
        let defs: Vec<(String, Option<String>)> = query_rows(
            &conn,
            &format!("SELECT name, sql FROM {q}.sqlite_schema WHERE type = 'index' AND tbl_name = ?1 COLLATE NOCASE"),
            rusqlite::params![table],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        type IdxRow = (String, bool, String, Option<String>);
        let idx: Vec<IdxRow> = query_rows(
            &conn,
            "SELECT il.name, il.\"unique\", il.origin, ix.name FROM pragma_index_list(?1, ?2) AS il \
             JOIN pragma_index_xinfo(il.name, ?2) AS ix WHERE ix.key = 1 ORDER BY il.origin <> 'pk', il.name, ix.seqno",
            rusqlite::params![table, schema],
            |r| Ok((r.get(0)?, r.get::<_, i64>(1)? != 0, r.get(2)?, r.get(3)?)),
        )?;
        let mut unique_cons = Vec::new();
        for g in detail::group_runs(idx, |r| r.0.clone()) {
            let (name, unique, origin) = (g[0].0.clone(), g[0].1, g[0].2.clone());
            let columns: Vec<Option<String>> = g.into_iter().map(|r| r.3).collect();
            if origin == "u" {
                unique_cons.push(ConstraintOut {
                    name: None,
                    ty: "unique",
                    columns: columns.iter().flatten().cloned().collect(),
                    definition: None,
                });
            }
            d.indexes.push(IndexOut {
                definition: defs.iter().find(|(n, _)| *n == name).and_then(|(_, s)| s.clone()),
                name,
                columns,
                unique,
                primary: origin == "pk",
                method: None,
                predicate: None,
            });
        }
        if !pk_cols.is_empty() {
            d.constraints.push(ConstraintOut {
                name: None,
                ty: "primary",
                columns: pk_cols.into_iter().map(|(_, n)| n).collect(),
                definition: None,
            });
        }
        d.constraints.extend(unique_cons);
        let create: Option<String> = query_rows(
            &conn,
            &format!("SELECT sql FROM {q}.sqlite_schema WHERE type = 'table' AND name = ?1 COLLATE NOCASE"),
            rusqlite::params![table],
            |r| r.get::<_, Option<String>>(0),
        )?
        .into_iter()
        .flatten()
        .next();
        for c in create.as_deref().map(detail::sqlite_checks).unwrap_or_default() {
            d.constraints.push(ConstraintOut {
                name: c.name,
                ty: "check",
                columns: c.column.into_iter().collect(),
                definition: Some(format!("CHECK ({})", c.expr)),
            });
        }
        // `id` 가 외래 키를 가른다.
        type FkRow = (String, i64, String, Option<String>, String, String, String);
        let to_fk = |rows: Vec<FkRow>, this_is_target: bool| -> Result<Vec<ForeignKeyOut>, EngineError> {
            let mut out = Vec::new();
            for g in detail::group_runs(rows, |r| (r.0.clone(), r.1)) {
                let (other, target) = (g[0].0.clone(), g[0].4.clone());
                let (src_table, ref_table) = if this_is_target { (other, table.to_string()) } else { (table.to_string(), target) };
                let mut ref_columns: Vec<String> = g.iter().filter_map(|r| r.3.clone()).collect();
                if ref_columns.len() < g.len() {
                    ref_columns = query_rows(
                        &conn,
                        "SELECT name FROM pragma_table_info(?1, ?2) WHERE pk > 0 ORDER BY pk",
                        rusqlite::params![ref_table, schema],
                        |r| r.get(0),
                    )?;
                }
                out.push(ForeignKeyOut {
                    name: None,
                    schema: schema.to_string(),
                    table: src_table,
                    columns: g.iter().map(|r| r.2.clone()).collect(),
                    ref_schema: schema.to_string(),
                    ref_table,
                    ref_columns,
                    on_update: Some(g[0].5.clone()),
                    on_delete: Some(g[0].6.clone()),
                });
            }
            Ok(out)
        };
        let fks: Vec<FkRow> = query_rows(
            &conn,
            "SELECT '', id, \"from\", \"to\", \"table\", on_update, on_delete FROM pragma_foreign_key_list(?1, ?2) ORDER BY id, seq",
            rusqlite::params![table, schema],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
        )?;
        d.foreign_keys = to_fk(fks, false)?;
        let refs: Vec<FkRow> = query_rows(
            &conn,
            &format!(
                "SELECT m.name, f.id, f.\"from\", f.\"to\", f.\"table\", f.on_update, f.on_delete FROM {q}.sqlite_schema AS m \
                 JOIN pragma_foreign_key_list(m.name, ?2) AS f WHERE m.type = 'table' AND f.\"table\" = ?1 COLLATE NOCASE \
                 ORDER BY m.name, f.id, f.seq"
            ),
            rusqlite::params![table, schema],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
        )?;
        d.referenced_by = to_fk(refs, true)?;
        d.triggers = query_rows(
            &conn,
            &format!("SELECT name, sql FROM {q}.sqlite_schema WHERE type = 'trigger' AND tbl_name = ?1 COLLATE NOCASE ORDER BY name"),
            rusqlite::params![table],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)),
        )?
        .into_iter()
        .map(|(name, sql)| TriggerOut {
            name,
            detail: sql.as_deref().map(detail::sqlite_trigger_detail).unwrap_or_default(),
            definition: sql,
        })
        .collect();
        Ok(d.json())
    }

    /// 종류 · 이름은 **바인드 인자**, DB 이름은 [`Sqlite::objects`] 처럼 존재를 확인한 뒤 인용해 넣는다.
    pub(crate) fn definition(&self, t: &DefTarget) -> Result<Value, EngineError> {
        let kind = definition::check(t)?;
        let ty = match kind {
            DefKind::Table => "table",
            DefKind::View => "view",
            DefKind::Index => "index",
            DefKind::Trigger => "trigger",
            _ => return Err(definition::unsupported(&t.kind)),
        };
        let conn = self.try_conn()?;
        let schema = t.schema.as_deref().unwrap_or("main");
        if !known_database(&conn, schema)? {
            return Err(definition::not_found(t));
        }
        let rows: Vec<Option<String>> = query_rows(
            &conn,
            &format!(
                "SELECT sql FROM {}.sqlite_schema WHERE type = ?1 AND name = ?2 COLLATE NOCASE ORDER BY name = ?2 DESC LIMIT 1",
                quote_ident(schema)
            ),
            rusqlite::params![ty, t.name],
            |r| r.get(0),
        )?;
        match rows.into_iter().next() {
            None => Err(definition::not_found(t)),
            Some(None) => Err(EngineError::Message(tr!(
                ko: "{name} 은(는) SQLite 가 기본 키 · 유니크 제약으로 자동으로 만든 인덱스라 DDL 원문이 없습니다 — 테이블의 DDL 을 보세요",
                en: "{name} is an index SQLite created automatically for a primary key or unique constraint, so it has no DDL text — see the table's DDL",
                name = t.name
            ))),
            Some(Some(sql)) => Ok(DefinitionOut::new(definition::with_semicolon(&sql), false).json()),
        }
    }

    /// 시한은 부르는 쪽의 시계가 `interrupt` 로 지킨다.
    pub(crate) fn script(
        &self,
        plan: &[super::script::Planned],
        mode: super::script::ScriptMode,
        max_rows: usize,
        ctl: &super::script::Ctl,
    ) -> Result<super::script::EngineRun, EngineError> {
        use super::script::{state_changed, End, EngineRun, ScriptMode};
        let mut conn = self.try_conn()?;
        let in_work = mode == ScriptMode::InWork;
        let state_ok = match mode {
            ScriptMode::InWork => self.in_tx() && !conn.is_autocommit(),
            ScriptMode::Write => self.writable() && conn.is_autocommit(),
            // 쓰기 모드에서도 받는다 — 자동 커밋을 끈 타일의 조회만 든 스크립트.
            ScriptMode::ReadOnly => conn.is_autocommit(),
        };
        if !state_ok {
            return Err(state_changed());
        }
        let read_only = mode == ScriptMode::ReadOnly;
        if in_work {
            conn.execute_batch(&format!("SAVEPOINT {RUN_SAVEPOINT}")).map_err(engine_err)?;
        } else {
            conn.execute_batch("BEGIN DEFERRED").map_err(engine_err)?;
        }
        let mut run = EngineRun::new();
        let mut ended: Option<End> = None;
        for p in plan {
            let Some(_ms) = ctl.begin_stmt() else {
                run.stopped = ctl.stopped();
                break;
            };
            let r = self.query_on(&conn, p.text(), max_rows, read_only);
            ctl.end_stmt();
            let gone = conn.is_autocommit();
            match r {
                Ok(out) => {
                    run.done.push(ctl.keep(out));
                    if gone {
                        ended = Some(if in_work { End::WorkEnded } else { End::EndedByStatement });
                        break;
                    }
                }
                Err(e) => {
                    run.failed = Some(e);
                    if gone {
                        ended = Some(if in_work { End::WorkEnded } else { End::RolledBack });
                    }
                    break;
                }
            }
        }
        if in_work {
            // 세이브포인트를 풀기 직전에 취소 · 전체 시한을 다시 본다.
            if run.failed.is_none() && run.stopped.is_none() {
                run.stopped = ctl.stopped();
            }
            run.end = match ended {
                Some(End::WorkEnded) if run.failed.is_none() => End::WorkUnknown(super::tx_vanished_note()),
                Some(e) => e,
                None => {
                    let end = self.savepoint_end(&mut conn, run.failed.is_none() && run.stopped.is_none());
                    End::in_work(end, &mut run)
                }
            };
            self.sync_tx(&conn);
            return Ok(run);
        }
        if let Some(e) = ended {
            run.end = e;
            return Ok(run);
        }
        if read_only || run.must_roll_back(ctl) {
            if run.stopped.is_none() && !read_only {
                run.stopped = ctl.stopped();
            }
            let r = conn.execute_batch("ROLLBACK");
            run.end = match r {
                Ok(()) if read_only => End::ReadOnlyDone,
                Ok(()) => End::RolledBack,
                Err(e) => End::CommitLost(tr!(ko: "SQLite 오류: {e}", en: "SQLite error: {e}")),
            };
            return Ok(run);
        }
        run.end = match conn.execute_batch("COMMIT") {
            Ok(()) => End::Committed,
            Err(e) => {
                let m = tr!(ko: "SQLite 오류: {e}", en: "SQLite error: {e}");
                // 커밋이 막혔다(`SQLITE_BUSY`) — 트랜잭션이 남았으면 되돌린다.
                if !conn.is_autocommit() {
                    let _ = conn.execute_batch("ROLLBACK");
                }
                End::CommitFailed(m)
            }
        };
        Ok(run)
    }

    /// 같은 파일을 그 모드로 **다시 연다**(돌고 있는 문장이 있으면 `Busy`).
    pub(crate) fn set_write(&self, on: bool) -> Result<(), EngineError> {
        let mut conn = self.try_conn()?;
        if self.writable() == on {
            return Ok(());
        }
        let fresh = open_conn(&self.path, on).map_err(EngineError::Message)?;
        *lock(&self.interrupt) = fresh.get_interrupt_handle();
        // 옛 연결이 떨어지며 열린 트랜잭션은 되감긴다(`sqlite3_close`).
        *conn = fresh;
        self.writable.store(on, Ordering::SeqCst);
        self.sync_tx(&conn);
        Ok(())
    }
}
