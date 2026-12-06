// 쿼리 타일의 연결 · 실행 · 결과 · 커밋 방식 · 트랜잭션 작업 상태 — 진실은 서버의 답이고 화면은 저장하지 않는다(머리말은 `QueryView.svelte`).
// `$effect` · 리스너 · `onDestroy` 는 부모가 쥔다 — 언마운트는 `stopTimers()` → (탭 저장) → `release()` 순서다.
// `await` 뒤에는 게터(`h.disposed` · `h.editor` · `h.sc`)와 이 안의 상태를 그때그때 다시 읽는다.
import { openDbForTile } from "$lib/app/query.svelte.js";
import { t } from "$lib/i18n/i18n.svelte.js";
import { stripReason } from "$lib/error-reason";
import { isHandoff } from "$lib/tear";
import type { PaneSpec, QueryRowLimit, QuerySpec } from "$lib/session";
import type { RunShown } from "$lib/query/RunResults.svelte";
import { runTarget } from "$lib/query/statement-at";
import { editorRange, scriptTarget } from "$lib/query/script-run";
import { queryErrorPanel, queryPanel, runMarks, scriptPanel, type PanelList, type PanelRow, type RunMark } from "$lib/query/run-panel";
import { docKey, type ScriptTabsController } from "$lib/query/script-controller.svelte.js";
import {
  classifyDbError,
  dbCancel,
  dbClose,
  dbEditApply,
  dbQuery,
  dbScript,
  dbSetWrite,
  dbTx,
  errorMessage,
  type DbErrorKind,
  type DbOpened,
  type DbQueryResult,
  type DbScriptResult,
  type DbTxAction,
  type DbTxView,
} from "$lib/query/query-backend";
import {
  freshEnded,
  runBlocked,
  txAfterDisconnect,
  txButtons,
  txChip,
  txEndLost,
  txEndNote,
  txIdOf,
  txOpen,
  txSending,
  type TxEndNote,
  type TxSeen,
} from "$lib/query/tx-work";
import { autoCommitOff, autoCommitToggle, runRoute } from "$lib/query/auto-commit";
import { moveAction, openRefusal, pendingMoveWins, type MoveAction } from "$lib/query/takeover";
import { scriptTxWrap, txVerbOf, type TxVerb } from "$lib/query/tx-verb";

export interface QuerySessionEditor {
  getText(): string;
  selection(): { from: number; to: number };
  textOf(key: string): string | null;
  setMarks(key: string, marks: readonly RunMark[]): void;
  select(from: number, to: number): void;
}

/** **게터**라 그때그때의 값이다(생성 시점 사본이 아니다) */
export interface QuerySessionHost {
  readonly pane: PaneSpec;
  /** 영속 키(`tileKey`) — 서버 DB 연결 표의 열쇠 */
  readonly stream: string;
  readonly spec: QuerySpec | { connId: string };
  readonly editor: QuerySessionEditor | null;
  readonly disposed: boolean;
  readonly maxRows: QueryRowLimit;
  readonly sc: ScriptTabsController;
  /** 원격 창 — 열기가 늘 가져오기(`takeover`)이고 주인이 바뀌면 자리 표시로 돌아간다 */
  readonly remoteWindow: boolean;
  showResultTab(): void;
  /** 주인이 바뀌어 이 창이 할 일(원격 창은 자리 표시로) — 연결 상태를 바꾸기 전에 부른다 */
  onMove(action: Exclude<MoveAction, "ignore">): void;
  /** 가져오기 · 되찾기를 쥔 쪽이 거절했다(그쪽에서 쿼리가 도는 중) */
  onTakeoverBusy(): void;
}

/** `lent` = 메인 PC 가 원격 창에 빌려줬다(연결은 그 창이 쥔다) */
export type ConnState =
  | { state: "connecting" }
  | { state: "open"; o: DbOpened }
  | { state: "closed"; kind: DbErrorKind; message: string };

/** `base` = 편집기 시작 자리 · `text` = 보낸 때의 편집기 글(바뀌었으면 짚지 않는다 — 모르면 `null`) */
type Sent = { base: number; text: string | null };
/** `txHint` = 친 트랜잭션 문장에 할 일이 없었다(오류 아님 — `tx-verb`) */
export type Outcome =
  | { kind: "none" }
  | { kind: "cancelled" }
  | { kind: "nothing" }
  | { kind: "txHint"; key: "pane.query.tx.verb.none" | "pane.query.tx.verb.already" }
  | (RunShown & { sent: Sent });
const NONE: Outcome = { kind: "none" };
const NO_SENT: Sent = { base: 0, text: null };

export function createQuerySession(h: QuerySessionHost) {
  let conn = $state<ConnState>({ state: "connecting" });
  const opened = $derived(conn.state === "open" ? conn.o : null);
  /** 끊긴 연결의 마지막 손잡이 · 임대 — 닫을 때 서버 표 칸을 거두려고(`QueryView` 머리말 "수명"). 새로 열리면 비운다 */
  let lost: { handle: number; lease: number } | null = null;
  /** `lend` 로 내준 뒤 — 걷히는 중에 읽는 `$state` 는 바뀌기 전 값이라(Svelte teardown) `release` 는 `conn` 대신 이것으로 가른다 */
  let handedOver = false;

  function loseConn(kind: DbErrorKind, message: string) {
    const o = opened;
    if (o) lost = { handle: o.handle, lease: o.lease };
    conn = { state: "closed", kind, message };
  }

  // ── 결과 · 알림 — 탭마다(`QueryView` 머리말 "알림") ─────────────────────────────────

  // 얕은 상태 — 행 1만 개를 깊은 프록시로 감싸지 않게(바꿀 때는 새 객체로)
  let outcomes = $state.raw<Record<number, Outcome>>({});
  function setOutcome(tab: number, o: Outcome) {
    outcomes = { ...outcomes, [tab]: o };
  }
  let notes = $state<Record<number, TxEndNote | null>>({});
  const outcome = $derived<Outcome>(outcomes[h.sc.activeN] ?? NONE);
  const note = $derived(notes[h.sc.activeN] ?? null);

  function dropResults(n: number) {
    const { [n]: _gone, ...rest } = outcomes;
    outcomes = rest;
    delete notes[n];
  }

  function showError(message: string, tab = h.sc.activeN) {
    setOutcome(tab, { kind: "error", message, list: null, sent: NO_SENT });
  }

  function noteEnd(note: TxEndNote, tab: number) {
    if (h.sc.tabs.some((x) => x.n === tab)) notes[tab] = note;
  }

  function clearQuietNotes() {
    for (const k of Object.keys(notes)) {
      const n = Number(k);
      if (notes[n]?.level === "notice") notes[n] = null;
    }
  }

  let tx = $state<TxSeen | null>(null);
  let txBusy = $state(false);
  let switching = $state(false);
  /** 응답 · 이벤트 · 상태 조회가 같은 결과를 실어 와도 한 번만 알린다 */
  let announced: number | null = null;
  let txNow = $state(Date.now());
  let txTimer: ReturnType<typeof setInterval> | null = null;

  /** `takeover` = 다른 창이 쥔 연결을 가져온다(원격 창은 늘) */
  async function open(takeover = h.remoteWindow) {
    if (conn.state === "connecting" && opening) return;
    const wasLent = lent;
    conn = { state: "connecting" };
    opening = true;
    pendingMove = null;
    const ask = new AbortController();
    openAsk = ask;
    try {
      const r = await openDbForTile(h.stream, $state.snapshot(h.spec) as QuerySpec, ask.signal, takeover);
      if (r.ok) {
        if (h.disposed) {
          void dbClose(r.opened.handle, r.opened.lease).catch(() => {});
          return;
        }
        conn = { state: "open", o: r.opened };
        lost = null;
        handedOver = false;
        seeTx(r.opened.tx);
        if (!r.opened.writable) void makeWritable();
        // 떼어 둔 동안 끝난 스크립트 — 보낸 글을 모르니 편집기는 짚지 않는다
        if (r.opened.lastScript) {
          const s = r.opened.lastScript;
          setOutcome(h.sc.activeN, { kind: "script", r: s, list: scriptPanel(s, null, r.opened.dialect), sent: NO_SENT });
        }
        // `await` 사이에 이벤트가 채운다 — 위의 `null` 대입으로 좁혀진 타입을 푼다
        const p = pendingMove as { lease: number; remote: boolean } | null;
        pendingMove = null;
        if (p && pendingMoveWins(p, r.opened.lease)) seeMove(p.lease, p.remote);
      } else if (!h.disposed) {
        const v = openRefusal(r.kind, { remoteWindow: h.remoteWindow, wasLent });
        if (v.lend) lend();
        else conn = { state: "closed", kind: v.kind, message: r.message };
        if (v.busyNotice) h.onTakeoverBusy();
      }
    } finally {
      opening = false;
      if (openAsk === ask) openAsk = null;
    }
  }
  let opening = false;
  /** 여는 동안 온 `moved` — 연결이 서면 회차를 견준다(`takeover.ts`) */
  let pendingMove: { lease: number; remote: boolean } | null = null;
  const lent = $derived(conn.state === "closed" && conn.kind === "lent");

  /**
   * 연결은 남의 것이 됐다 — 들어오는 길(`moved` · 마운트 · `[db-lent]` 거절)이 모두 여기를 지난다. 미룬 탭 저장을 얼리기 전에 내보내고,
   * 닫기(`release`)가 그 연결을 건드리지 않게 손잡이를 잊고, 띄워 둔 물음을 거두고, 작업 표시를 비운다(닫기 전 물음 · 거울의 `dbtx`
   * 거절이 낡은 값으로 서지 않게). 얼림 · `queryTabs` 받기 · 셀 변경 버리기는 부모가 `lent` 를 읽어 건다.
   */
  function lend() {
    h.sc.flushPending();
    openAsk?.abort();
    lost = null;
    handedOver = true;
    tx = null;
    if (running) endRun();
    conn = { state: "closed", kind: "lent", message: t("pane.query.lent") };
  }

  /** 서버 이벤트 `moved` — 여는 중이면 미뤄 둔다 */
  function seeMove(lease: number, remote: boolean) {
    if (conn.state === "connecting") {
      if (!pendingMove || lease > pendingMove.lease) pendingMove = { lease, remote };
      return;
    }
    const action = moveAction({ remoteWindow: h.remoteWindow, lease: opened?.lease ?? null, move: { lease, remote } });
    if (action === "ignore") return;
    h.onMove(action);
    if (action === "reopen") {
      const o = opened;
      if (o) lost = { handle: o.handle, lease: o.lease };
      tx = null;
      conn = { state: "closed", kind: "reopen", message: t("pane.query.moved") };
    } else lend();
  }
  /** 여는 중 띄운 비밀번호 · 호스트 키 창 — 타일이 닫히면(`release`) 거둔다 */
  let openAsk: AbortController | null = null;

  /**
   * 사람 연결은 늘 쓰기다 — 지금 서버는 쓰기로 열지만, 앱보다 오래 산 옛 서버는 읽기 전용으로 열거나 그렇게 연 연결에 다시 붙인다.
   * 그때 한 번 조용히 바꾼다(판을 가르지 않는다 — `db_set_write` 는 옛 서버도 안다). 실패하면 읽기 전용으로 두고 쓰기 문장은 엔진의
   * 거절 그대로 보인다.
   */
  async function makeWritable() {
    // `conn` 은 $state 라 `opened` 는 프록시다 — 받은 원본이 아니라 이것과 견준다
    const o = opened;
    if (!o) return;
    switching = true;
    try {
      const r = await dbSetWrite(o.handle, o.lease, true);
      if (!h.disposed && opened === o) conn = { state: "open", o: { ...o, writable: r.writable, autoCommit: r.autoCommit ?? o.autoCommit } };
    } catch {
      // 위 머리말 — 읽기 전용으로 둔다
    } finally {
      switching = false;
    }
  }

  function stopTimers() {
    if (txTimer) clearInterval(txTimer);
    if (timer) clearInterval(timer);
  }

  /** 탭 저장 뒤에 부른다 */
  function release() {
    openAsk?.abort();
    const o = handedOver ? null : opened;
    if (o) {
      const handoff = isHandoff(h.pane.id);
      // 이관 중 열린 작업의 도는 문장은 끊지 않는다 — 끊으면 그 실행분이 되돌려진다(받는 창이 같은 작업에 다시 붙는다)
      if (running && !(handoff && txOpen(tx))) void dbCancel(o.handle, running.queryId).catch(() => {});
      // 이관이면 받는 창이 같은 열쇠로 다시 붙는다 — 닫지 않는다. 닫기는 열린 작업을 서버가 되돌린다(닫기 전 물음은 `app/db-tx`)
      if (!handoff) void dbClose(o.handle, o.lease).catch(() => {});
    } else if (lost && !isHandoff(h.pane.id)) {
      // 이관이면 받는 창의 `db_open` 이 끊긴 칸을 거둔다
      void dbClose(lost.handle, lost.lease).catch(() => {});
    }
  }

  function lostIfReopen(message: string): boolean {
    const kind = classifyDbError(message);
    if (kind !== "reopen" && kind !== "outdated" && kind !== "disconnected") return false;
    if (kind !== "outdated") lostTx();
    loseConn(kind, kind === "disconnected" ? t("pane.query.disconnected") : stripReason(message));
    return true;
  }

  // ── 실행 ─────────────────────────────────────────────────────────────────

  /** 연결에 하나 — `tab` = 보낸 탭(결과는 그 탭에 내린다) */
  let running = $state<{ queryId: string; startedAt: number; tab: number } | null>(null);
  let now = $state(Date.now());
  let timer: ReturnType<typeof setInterval> | null = null;

  /** 서버도 바쁨으로 거절한다 */
  const runOff = $derived(runBlocked({ connected: opened !== null, running: running !== null, txBusy, switching, tx }));

  function startRun(tab: number): string {
    const queryId = crypto.randomUUID();
    setOutcome(tab, NONE);
    h.editor?.setMarks(docKey(tab), []);
    h.showResultTab();
    clearQuietNotes();
    running = { queryId, startedAt: Date.now(), tab };
    now = Date.now();
    timer = setInterval(() => (now = Date.now()), 100);
    return queryId;
  }

  function endRun() {
    if (timer) clearInterval(timer);
    timer = null;
    running = null;
  }

  /** 보낸 뒤 그 탭의 글이 그대로일 때만 칠한다 */
  function paint(tab: number, list: PanelList, base: number, whole: string, single: boolean) {
    const editor = h.editor;
    if (!editor || editor.textOf(docKey(tab)) !== whole) return;
    editor.setMarks(docKey(tab), runMarks(list, base, single));
  }

  function showRunError(m: string, tab: number, target: { from: number; text: string } | null, whole: string): DbErrorKind {
    const kind = classifyDbError(m);
    if (kind === "cancelled") setOutcome(tab, { kind: "cancelled" });
    else if (!lostIfReopen(m)) {
      const tag = kind === "needsWork" || kind === "unconfirmed" ? kind : undefined;
      const message = stripReason(m);
      const list =
        target === null
          ? null
          : queryErrorPanel(kind === "error" || kind === "needsWork" || kind === "unconfirmed" ? kind : "other", message, target.text);
      setOutcome(tab, { kind: "error", message, tag, list, sent: target ? { base: target.from, text: whole } : NO_SENT });
      if (list && target) paint(tab, list, target.from, whole, true);
    }
    return kind;
  }

  async function run() {
    const o = opened;
    const editor = h.editor;
    if (!o || runOff || !editor) return;
    const tab = h.sc.activeN;
    const whole = editor.getText();
    const target = runTarget(whole, o.dialect, editor.selection());
    if (!target) {
      setOutcome(tab, { kind: "nothing" });
      return;
    }
    const verb = txSupported ? txVerbOf(target.text, o.dialect) : null;
    if (verb) return runTxVerb(verb, tab);
    if (runRoute({ text: target.text, dialect: o.dialect, scriptSupported }) === "script") return runScriptOn(target, whole);
    const queryId = startRun(tab);
    try {
      const txId = txSupported ? txIdOf(tx) : undefined;
      const r = await dbQuery({ handle: o.handle, lease: o.lease, sql: target.text, queryId, maxRows: h.maxRows, txId });
      if (!h.disposed && h.sc.tabs.some((x) => x.n === tab)) {
        const list = queryPanel(r, target.text);
        const inWork = r.tx?.state === "open" || r.tx?.state === "ending";
        setOutcome(tab, { kind: "result", r, list, inWork, writable: o.writable, sent: { base: target.from, text: whole } });
        paint(tab, list, target.from, whole, true);
      }
      if (!h.disposed) seeTx(r.tx, tab);
    } catch (e) {
      const m = errorMessage(e);
      if (h.disposed) return;
      const kind = showRunError(m, tab, target, whole);
      // PG 오류면 작업이 되돌려졌다 — 서버의 작업 상태를 다시 읽는다
      if (txSupported && (txOpen(tx) || kind === "txStale") && conn.state === "open") void refreshTx(tab);
    } finally {
      endRun();
    }
  }

  /** 친 `BEGIN` · `COMMIT` · `ROLLBACK` 한 문장 = [시작] · [커밋] · [되돌리기] — 할 일이 없으면 조용한 안내 한 줄 */
  async function runTxVerb(verb: TxVerb, tab: number) {
    if (verb === "begin" ? txOpen(tx) : !txOpen(tx)) {
      setOutcome(tab, { kind: "txHint", key: verb === "begin" ? "pane.query.tx.verb.already" : "pane.query.tx.verb.none" });
      return;
    }
    setOutcome(tab, NONE);
    h.editor?.setMarks(docKey(tab), []);
    await txCall(verb);
  }

  async function runScript() {
    const o = opened;
    const editor = h.editor;
    if (!o || runOff || !editor || !scriptSupported) return;
    const whole = editor.getText();
    const target = scriptTarget(whole, editor.selection());
    if (!target) {
      setOutcome(h.sc.activeN, { kind: "nothing" });
      return;
    }
    await runScriptOn(target, whole);
  }

  /**
   * `whole` = 보낸 때의 편집기 글(멈춘 문장 짚기 · 거터). 작업이 없으면 스크립트를 감싼 `BEGIN …; COMMIT` 을 떼고 보낸다(`tx-verb`) —
   * 수동 커밋이면 서버가 작업을 저절로 열고 커밋하지 않으므로, 끝까지 성공해 그 작업이 남았으면 떼어 낸 `COMMIT` 대로 커밋한다.
   */
  async function runScriptOn(sent: { from: number; to: number; text: string }, whole: string) {
    const o = opened;
    if (!o || runOff || !scriptSupported) return;
    const tab = h.sc.activeN;
    const verb = txSupported ? txVerbOf(sent.text, o.dialect) : null;
    if (verb) return runTxVerb(verb, tab);
    const wrap = txOpen(tx) ? null : scriptTxWrap(sent.text, o.dialect);
    const target = wrap ? { from: sent.from + wrap.from, to: sent.from + wrap.to, text: sent.text.slice(wrap.from, wrap.to) } : sent;
    if (target.text.trim() === "") {
      setOutcome(tab, { kind: "nothing" });
      return;
    }
    const queryId = startRun(tab);
    let commitAfter = false;
    try {
      const txId = txSupported ? txIdOf(tx) : undefined;
      const r = await dbScript({ handle: o.handle, lease: o.lease, sql: target.text, queryId, maxRows: h.maxRows, txId });
      if (h.disposed) return;
      if (h.sc.tabs.some((x) => x.n === tab)) {
        const list = scriptPanel(r, target.text, o.dialect);
        setOutcome(tab, { kind: "script", r, list, sent: { base: target.from, text: whole } });
        paint(tab, list, target.from, whole, false);
        const failed = list.rows.find((x) => x.status === "failed");
        if (failed && tab === h.sc.activeN) locate(failed);
      }
      seeTx(r.tx, tab);
      commitAfter = wrap !== null && r.outcome === "work" && !r.reason && !r.failed && txOpen(tx);
    } catch (e) {
      const m = errorMessage(e);
      if (h.disposed) return;
      const kind = showRunError(m, tab, null, whole);
      if (txSupported && (txOpen(tx) || kind === "txStale") && conn.state === "open") void refreshTx(tab);
    } finally {
      endRun();
    }
    if (!commitAfter || h.disposed || opened !== o) return;
    const shown = outcomes[tab];
    await txCall("commit");
    // 요약은 커밋 전 결과("작업 안")로 그려졌다 — 커밋이 섰고 그 사이 결과가 바뀌지 않았으면 "커밋됨" 으로 고치고, 같은 말인 끝 알림은 걷는다
    const cur = outcomes[tab];
    if (!h.disposed && cur === shown && cur?.kind === "script" && !txOpen(tx) && tx?.view.ended?.outcome === "committed") {
      setOutcome(tab, { ...cur, r: { ...cur.r, outcome: "committed" } });
      notes[tab] = null;
    }
  }

  /** 보낸 뒤 글이 바뀌었으면 하지 않는다 */
  function locate(row: PanelRow) {
    const o = outcome;
    const editor = h.editor;
    if ((o.kind !== "script" && o.kind !== "result" && o.kind !== "error") || !editor || row.start === null || row.end === null) return;
    const range = editorRange({ start: row.start, end: row.end }, o.sent.base, o.sent.text !== null && editor.getText() === o.sent.text);
    if (range) editor.select(range.from, range.to);
  }

  /**
   * 데이터 탭의 조회 — 도는 실행 칸을 함께 써서 연결당 하나 규칙이 쿼리 실행과 같다. 조회는 늘 **읽기 전용**이고 작업이 열려 있으면
   * 보내지도 않는다(셀 편집의 쓰기는 따로 — `applyEdits`). 결과는 탭 결과 칸에 내리지 않는다. `null` = 보내지 못함.
   */
  async function runData(tab: number, sql: string, maxRows: number): Promise<{ ok: true; r: DbQueryResult } | { ok: false; message: string; cancelled: boolean } | null> {
    const o = opened;
    if (!o || runOff || txOpen(tx)) return null;
    const queryId = startRun(tab);
    try {
      return { ok: true, r: await dbQuery({ handle: o.handle, lease: o.lease, sql, queryId, maxRows, readOnly: true }) };
    } catch (e) {
      const m = errorMessage(e);
      const kind = classifyDbError(m);
      // 판이 낮은 서버는 이 조회만 못 보낸다 — 연결은 그대로 둔다
      if (!h.disposed && kind !== "outdated") lostIfReopen(m);
      return { ok: false, message: stripReason(m), cancelled: kind === "cancelled" };
    } finally {
      endRun();
    }
  }

  /**
   * 데이터 탭의 [적용] — 줄마다 `UPDATE` 하나를 한 묶음으로(`db_edit_apply`). 커밋 방식과 상관없이 서버가 한 트랜잭션으로 커밋한다(수동 커밋은
   * 편집기 SQL 에만). 열린 작업이 있으면 보내지 않는다(서버도 거절). `null` = 보내지 못함.
   */
  async function applyEdits(tab: number, statements: string[]): Promise<{ ok: true; r: DbScriptResult } | { ok: false; message: string } | null> {
    const o = opened;
    if (!o || runOff || txOpen(tx)) return null;
    const queryId = startRun(tab);
    try {
      const r = await dbEditApply({ handle: o.handle, lease: o.lease, statements, queryId, txId: txSupported ? txIdOf(tx) : undefined });
      if (!h.disposed) seeTx(r.tx, tab);
      return { ok: true, r };
    } catch (e) {
      const m = errorMessage(e);
      if (!h.disposed) {
        if (classifyDbError(m) !== "outdated") lostIfReopen(m);
        if (txSupported && conn.state === "open") void refreshTx(tab);
      }
      return { ok: false, message: stripReason(m) };
    } finally {
      endRun();
    }
  }

  function cancel(): boolean {
    const o = opened;
    if (!o || !running) return false;
    void dbCancel(o.handle, running.queryId).catch(() => {});
    return true;
  }

  const elapsed = $derived(running ? Math.max(0, now - running.startedAt) : 0);

  // ── 커밋 방식 ───────────────────────

  const acOff = $derived(autoCommitOff({ autoCommit: opened?.autoCommit, writable: opened?.writable === true }));
  const acToggle = $derived(
    autoCommitToggle({
      autoCommit: opened?.autoCommit,
      writable: opened?.writable === true,
      txOpen: txOpen(tx),
      running: running !== null,
      busy: switching || txBusy,
      connected: opened !== null,
    }),
  );

  async function setAutoCommit(on: boolean) {
    const o = opened;
    if (!o || acToggle.disabled || acToggle.on === on) return;
    switching = true;
    try {
      const r = await dbSetWrite(o.handle, o.lease, true, on);
      if (!h.disposed && opened === o) conn = { state: "open", o: { ...o, writable: r.writable, autoCommit: r.autoCommit ?? o.autoCommit } };
    } catch (e) {
      const m = errorMessage(e);
      if (!h.disposed && !lostIfReopen(m)) showError(stripReason(m));
      // 작업이 열려 있어 거절됐을 수 있다(다른 창 · 이벤트가 늦게 닿음) — 작업 상태를 다시 읽는다
      if (txSupported && conn.state === "open") void refreshTx();
    } finally {
      switching = false;
    }
  }

  /** 값이 둘뿐이라 화살표 넷 모두 바꾸기 */
  function onModeKey(ev: KeyboardEvent) {
    if (ev.key !== "ArrowLeft" && ev.key !== "ArrowRight" && ev.key !== "ArrowUp" && ev.key !== "ArrowDown") return;
    ev.preventDefault();
    void setAutoCommit(!acToggle.on);
  }

  // ── 트랜잭션 작업 — 상태는 서버의 것 ─────────────────────

  const txSupported = $derived(opened?.tx !== undefined);
  const scriptSupported = $derived(opened?.scripts === true);
  const scriptTitle = $derived(
    txOpen(tx)
      ? t("pane.query.script.title.work")
      : acOff
        ? t("pane.query.script.title.manual")
        : opened?.writable === false
          ? t("pane.query.script.title.read")
          : t("pane.query.script.title.write"),
  );
  const chip = $derived(txChip(tx, txNow));
  const txb = $derived(
    txButtons({
      writable: opened?.writable === true,
      manual: acOff,
      tx,
      now: txNow,
      running: running !== null,
      busy: txBusy || switching,
      connected: opened !== null,
    }),
  );
  const txShown = $derived(txSupported && txb.shown);

  /** `tab` = 알림을 내릴 탭(`QueryView` 머리말 "알림") */
  function seeTx(view: DbTxView | undefined, tab = h.sc.activeN) {
    if (!view) return;
    tx = { view, at: Date.now() };
    txNow = Date.now();
    const e = freshEnded(view, announced);
    if (e) {
      announced = e.id;
      noteEnd(txEndNote(e), tab);
    }
  }

  /** 열린 작업은 서버가 되돌렸다 — 다시 연결 전에는 물을 수 없으니 스스로 적는다 */
  function lostTx() {
    const next = txAfterDisconnect(tx, Date.now());
    if (next && next !== tx) seeTx(next.view);
  }

  async function refreshTx(tab = h.sc.activeN) {
    const o = opened;
    if (!o) return;
    try {
      const r = await dbTx(o.handle, o.lease, "state");
      if (!h.disposed && opened === o) seeTx(r.tx, tab);
    } catch {
      // 상태 조회의 실패는 다음 일이 다시 알려 준다(끊김 · 낡은 임대는 그 일의 띠가 선다)
    }
  }

  /**
   * [커밋] · [되돌리기] 의 답은 연결이 그 사이 닫혔어도 받는다 — 끊김 이벤트가 먼저 와도 "끊김 = 되돌림" 으로 앞질러 적지 않고
   * 서버가 말한 결과 불명 · 커밋됨을 보인다.
   */
  async function txCall(action: DbTxAction) {
    const o = opened;
    if (!o || txBusy) return;
    const ending = action === "commit" || action === "rollback";
    if (ending && running) return;
    txBusy = true;
    const tab = h.sc.activeN;
    const id = action === "begin" ? 0 : txIdOf(tx);
    if (ending) tx = txSending(tx, Date.now());
    try {
      const r = await dbTx(o.handle, o.lease, action, id);
      if (h.disposed) return;
      if (opened !== o) {
        // 연결이 바뀌었다 — 끝내기의 답만 받는다(새 연결이 섰으면 결과 알림만)
        if (!ending) return;
        if (opened === null) seeTx(r.tx, tab);
        else {
          const e = freshEnded(r.tx, announced);
          if (e) {
            announced = e.id;
            noteEnd(txEndNote(e), tab);
          }
        }
        return;
      }
      if (action === "begin") notes = {};
      seeTx(r.tx, tab);
    } catch (e) {
      const m = errorMessage(e);
      if (h.disposed) return;
      if (!lostIfReopen(m)) showError(stripReason(m), tab);
      if (ending && (opened !== o || conn.state !== "open")) {
        // 답 없이 연결을 잃었다 — 서버에 물을 수 없다
        const next = txEndLost(tx, action === "commit", Date.now());
        if (next && next !== tx) seeTx(next.view, tab);
      } else if (ending) {
        // 서버가 받지 않았다(작업은 그대로) — 화면의 '끝내는 중' 을 걷고 서버의 진실을 읽는다
        if (tx?.view.state === "ending") tx = { view: { ...tx.view, state: "open" }, at: Date.now() };
        await refreshTx(tab);
      } else if (classifyDbError(m) === "txStale") await refreshTx(tab);
    } finally {
      txBusy = false;
    }
  }

  /** 표시만 — 경고 · 되돌림은 서버 이벤트. 부모 `$effect` 의 몸(`tx` 를 읽어 추적한다) */
  function syncTxClock() {
    const on = txOpen(tx);
    if (on && !txTimer) txTimer = setInterval(() => (txNow = Date.now()), 1000);
    else if (!on && txTimer) {
      clearInterval(txTimer);
      txTimer = null;
    }
  }

  return {
    get conn() {
      return conn;
    },
    get lent() {
      return lent;
    },
    get opened() {
      return opened;
    },
    get outcome() {
      return outcome;
    },
    get note() {
      return note;
    },
    /** 깊은 상태 — 부모의 [닫기] 가 지금 탭 칸을 비운다 */
    get notes() {
      return notes;
    },
    get tx() {
      return tx;
    },
    get txBusy() {
      return txBusy;
    },
    get switching() {
      return switching;
    },
    get running() {
      return running;
    },
    get runOff() {
      return runOff;
    },
    get elapsed() {
      return elapsed;
    },
    get acOff() {
      return acOff;
    },
    get acToggle() {
      return acToggle;
    },
    get txSupported() {
      return txSupported;
    },
    get scriptSupported() {
      return scriptSupported;
    },
    get scriptTitle() {
      return scriptTitle;
    },
    get chip() {
      return chip;
    },
    get txb() {
      return txb;
    },
    get txShown() {
      return txShown;
    },
    loseConn,
    dropResults,
    open,
    lend,
    seeMove,
    stopTimers,
    release,
    lostIfReopen,
    run,
    runScript,
    runData,
    applyEdits,
    locate,
    cancel,
    setAutoCommit,
    onModeKey,
    seeTx,
    lostTx,
    txCall,
    syncTxClock,
  };
}

export type QuerySession = ReturnType<typeof createQuerySession>;
