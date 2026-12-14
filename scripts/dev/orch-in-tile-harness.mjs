// 헤드리스 검증 — **타일 안 앨범**(오케스트레이션 3단계: 채팅 타일 `/album` → 그 자리 프로듀서 · 오른쪽 진행 칸 · 승인 카드 · 모드 칩 ·
// 앨범이 끝나면 저절로 일반 채팅(Claude · Codex · agy) · 병합 뒤 정리 · [앨범 버리기] · AI 터미널 타일 메뉴 [앨범으로 맡기기]). 모델 호출 없음 · 개발 앱 없음.
// 채팅 타일 스텁은 `chat-tile-kit.mjs` 것을 그대로 쓰고, 오케스트레이션 · 프로듀서 op 만 앞에 끼운 감싸개(`ORCH_STUB`)가 답한다.
//
//   node scripts/dev/run-harness.mjs orch-in-tile-harness.mjs <outdir> --size 1400x900
//     → s1-album-compose.png(입력 칸 `/album` + 아티스트 멘션 칩) · s2-album-pane.png(프로듀서 + 진행 칸 + 승인 카드 — 목업 장면 2) ·
//       s2-album-allows.png([앨범 권한] 의 기억 허용 목록 · [지우기]) · s2-mode-menu.png · s3-track.png(칸 안 트랙 보기 · 승인 대기 — 장면 3) · s3-track-report.png(보고 뒤 [수락] 켜짐) ·
//       s4-done.png(완료 · [병합] 강조 · 프로듀서가 턴을 마치는 사이) · s4-after-album.png(저절로 일반 채팅 — 목업 `orch-no-library.html` 장면 4) ·
//       s4-merge-cleanup.png(병합 확인의 정리 줄 — 장면 2 왼쪽) · s9-discard-menu.png · s9-discard.png([앨범 버리기] — 장면 2 오른쪽) · s9-leftover-cleanup.png(팔레트 남은 작업 폴더 정리) · mock-s2.png · mock-s3.png · mock-s4.png(같은 Edge 로 찍은 목업 `output/mockups/orch-in-tile.html`) ·
//       s2-perm-verify.png · s2-perm-verify-risk.png · s2-perm-verify-locked.png([앨범 권한] 의 검증 칸 — 첫 검증 전 넣기 · 뒤 읽기 전용) ·
//       s4-merge-agent-config.png(병합 확인의 설정 파일 줄) · s5-back-to-chat.png · s5-agy-marks.png(시각 없는 agy 기록의 표지 차례) · s5-agy-back.png · s5-agy-after-turn.png(앨범 뒤 채팅 · 새 턴 뒤 사슬) · s5-codex-back.png ·
//       s6-handoff.png · s7-artists-seed.png(설정 › 아티스트 0명의 [기본 아티스트 만들기]) ·
//       s8-artist-agy.png(agy 가 깔린 기기의 CLI 고르기 — Antigravity) ·
//       s10-stopped-nothing.png · s10-stopped-merge-bar.png · s10-stopped-merge-dialog.png · s10-stopped-merged-bar.png(중단된 앨범의 ▶| — 수락 0 꺼짐 · 켜짐 · 창 첫 줄 · 내보내기와 함께 병합 · 병합 뒤 'main에 병합함') · s10-stopped-merged-leftover.png(병합에서 빠진 트랙의 작업 폴더 — ⋯ [남은 작업 폴더 정리…]) ·
//       s2-producer-tools.png · s2-producer-tools-done.png · s2-producer-tools-unfolded.png · s5-agy-tools.png(프로듀서 대화의 도구 줄 묶기 — 목업 `output/mockups/orch-producer-tools.html` 의 A칸) ·
//       s2-menu.png(프로듀서 ⋯ 메뉴) · mock-cont-B.png · mock-cont-C.png(같은 Edge 로 찍은 목업 `output/mockups/orch-chat-continuity.html` — s2-album-pane · s4-done 과 나란히)
import {
  errors, svelteWarnings, send, ev, evj, sleep, shot, waitFor, clickAt, rightClickAt, check, importApp, W, bootPage, callsOf, callCount, L, press, FIELD,
  setField, typeIn, slashMenu, openCT, CMODE, setLabel, setSubGen, done, emit, READY_A, SET,
} from "./chat-tile-kit.mjs";
import { waitBoot } from "./boot-wait.mjs";

const RUN = "run-tile-0001";
const PCHAT = "pc-0f1e2d3c-4b5a-4697-8877-aabbccddeeff";
const PCONV = "0199aabb-0000-4000-8000-0000000000aa";
// 출발 채팅 타일의 대화 — 프로듀서 기록(PCONV)에는 앞 대화가 없다(화면이 위에 잇는다)
const SRC_CONV = "0199aabb-0000-4000-8000-0000000000bb";
const SRC_SAY = "로그인 세션이 가끔 갱신 직후에 만료로 떨어지는데 원인 좀 봐 줘";
const REPO = "C:/src/proj";

// 오케스트레이션 · 프로듀서 op 스텁 — kit 의 `__TAURI_INTERNALS__` 를 대입 순간에 감싼다(스크립트 순서와 상관없이)
const ORCH_STUB = `
(() => {
  const NOW = Date.now();
  const S = window.__orch = { artists: [], details: {}, tileFail: null, seedFail: null, pc: { chats: {}, ch: {}, idx: {}, seq: {}, gen: {} }, tx: {} };
  const said = (role, text, at) => ({ role, text, truncated: false, images: 0, tool: null, at });
  const toolRow = (summary, at) => ({ role: 'tool', text: null, truncated: false, images: 0, at, tool: { name: 'Read', summary, input: null, inputTruncated: false, output: null, outputTruncated: false, error: false } });
  const bump = (d) => { d.latestSeq += 1; d.updatedAt = Date.now(); window.__emit?.('orchestration-changed', { runId: d.runId, seq: d.latestSeq }); };
  window.__orchBump = (runId) => bump(S.details[runId]);
  const verdict = (r) => r.state === 'running' ? 'running' : r.state === 'paused' ? 'has-coordinator' : 'ended';
  const summary = (d) => ({ ...d, taskCount: d.tasks.length, taskStates: {}, attemptCount: (d.attempts ?? []).length, running: { write: 1, judge: 0 }, hold: null,
    producers: [d.coordinatorChat], wake: null, adoptable: { restore: false, autoResume: false, why: verdict(d) } });
  const tsk = (id, title, state, cur) => ({ id, title, goal: title, dependsOn: [], version: 1, state, currentAttempt: cur, createdAt: NOW - 600000, updatedAt: NOW });
  const atp = (id, taskId, state, extra) => ({ id, taskId, cli: 'claude', gen: 1, state, kind: 'write', roleName: '구현', role: 'worker', artist: 'a-impl', roleId: 'a-impl', startedAt: NOW - 300000,
    worktree: 'C:/src/proj-wt/' + id, branch: 'orch-' + id, conversationId: null, turns: [{ n: 1, startedAt: NOW - 200000, outcome: 'running', tools: 4, denials: 0, lastTool: 'Edit src/log.rs', model: 'sonnet',
      args: { cli: 'claude', grade: 'edit', settingsControl: 'restricted', userDeny: 3 } }], ...(extra ?? {}) });
  const lg = (seq, ago, actor, action, target, outcome) => ({ seq, at: NOW - ago, actor, action, ...(target ? { target } : {}), outcome });
  const album = (input, chat) => ({
    runId: '${RUN}', name: input.text.slice(0, 40), state: 'running', gen: 1, createdAt: NOW - 1000, updatedAt: NOW, endedAt: null,
    repo: '${REPO}', worktreeDir: '${REPO}-wt', coordinatorAttached: true, coordinatorChat: chat,
    limits: { maxConcurrentWorkers: 3, maxTotalWorkers: 6, coordinationMinutes: 120, turnMinutes: 30, maxReviews: 4 },
    coordinationDeadlineAt: NOW + 7200000, executionDeadlineAt: NOW + 12000000,
    tasks: [tsk('t1', '로그 회전 설계 메모', 'accepted', 'a1'), tsk('t2', '로그 회전 추가', 'active', 'a2'), { ...tsk('t3', 'README 고치기', 'todo', null), dependsOn: ['t2'] }],
    attempts: [atp('a1', 't1', 'reported', { endedAt: NOW - 100000, turns: [] }), atp('a2', 't2', 'running')],
    reports: [], accepted: [{ taskId: 't1', attemptId: 'a1', reportId: 'p1', commitOid: 'c0ffee1234', reviewer: 'coordinator', verification: null, acceptedAt: NOW - 90000, integrationCommit: null }],
    reviews: [], commits: [], transcripts: {},
    remaining: { tasks: 17, callsThisMinute: 30, concurrentWorkers: 2, totalWorkers: 5, turns: 20, reviews: 4, coordinationSeconds: 7000, executionSeconds: 12000 },
    latestSeq: 8, origin: { by: 'human', producer: chat },
    log: [lg(1, 900000, 'human', 'run_started', null, 'running'), lg(2, 880000, 'coordinator', 'task_created', 't1', 'todo'), lg(3, 879000, 'coordinator', 'task_created', 't2', 'todo'),
      lg(4, 878000, 'coordinator', 'task_created', 't3', 'todo'), lg(5, 700000, 'server', 'worker_started', 'a1', 'running'), lg(6, 400000, 'worker', 'worker_reported', 'a1', 'success'),
      lg(7, 300000, 'server', 'worker_started', 'a2', 'running'), lg(8, 30000, 'server', 'worker_approval_requested', 'a2', 'Bash')],
    roles: [{ id: 'a-impl', name: '구현', kind: 'write', cli: 'claude', usable: true }, { id: 'a-rev', name: '리뷰', kind: 'judge', cli: 'codex', usable: true }], acceptRules: null,
    album: { rev: 1, members: [{ artist: 'a-impl', name: '구현', grade: 'edit', allowedCommands: [], joinedRev: 1 }, { artist: 'a-rev', name: '리뷰', grade: 'read', allowedCommands: [], joinedRev: 1 }],
      accept: { require: [], maxRework: 3 }, verifyAuto: false, planTools: false, wakeMax: 30, changedAt: NOW, riskConfirmedAt: null, mode: 'edits', externalMcp: [] },
    workerApprovals: [{ id: 'ap-1', attemptId: 'a2', turn: 1, requestId: 'r-1', artist: 'a-impl', artistName: '구현', tool: 'Bash', shown: 'npm test -- --run log-rotate',
      reason: '회전 크기 상한 시험을 돌려 확인하려고 합니다', at: NOW - 30000, state: 'pending', canRemember: true }],
    albumAllows: [],
  });
  const pcSnap = (chat) => { const c = S.pc.chats[chat]; return { chat, cli: c.cli, model: c.model, effort: c.effort, repo: c.repo, epoch: 1, seq: S.pc.seq[chat] ?? 0,
    status: c.life === 'ended' ? 'stopped' : 'ready', life: c.life ?? 'live', ended: null, conversationId: c.conv ?? null, forkFrom: c.from ?? null, wake: null, readOnly: false,
    queue: { items: [], held: false }, liveTurn: [], pending: [], album: null }; };
  window.__pcEmit = (chat, e) => { const cb = window.__cbs?.get(S.pc.ch[chat]); if (!cb) return 'no channel'; S.pc.seq[chat] = (S.pc.seq[chat] ?? 0) + 1;
    cb({ message: { chat, epoch: 1, seq: S.pc.seq[chat], ev: e, subs: [{ conn: 1, window: 'main', subGen: S.pc.gen[chat] }] }, index: S.pc.idx[chat]++ }); return 'ok'; };
  const pc = (cmd, a) => {
    const c = S.pc.chats[a.chat];
    if (!c) return Promise.reject(new Error('[session-gone] this producer chat is not open on the session server'));
    if (cmd === 'producer_chat_status') return Promise.resolve({ open: true, snapshot: pcSnap(a.chat) });
    if (cmd === 'producer_chat_subscribe') { S.pc.ch[a.chat] = a.channel?.id; S.pc.idx[a.chat] = 0; S.pc.gen[a.chat] = (S.pc.gen[a.chat] ?? 0) + 1; return Promise.resolve({ subGen: S.pc.gen[a.chat], snapshot: pcSnap(a.chat) }); }
    if (cmd === 'producer_chat_attach') return Promise.resolve(pcSnap(a.chat));
    if (cmd === 'producer_chat_unsubscribe') return Promise.resolve(true);
    if (cmd === 'producer_chat_send') return Promise.resolve({ state: 'dispatching', epoch: 1 });
    if (cmd === 'producer_chat_close') return Promise.resolve(true);
    return Promise.resolve(true);
  };
  const handle = (cmd, args) => {
    if (cmd === 'orchestration_artist_list') return Promise.resolve(S.artists);
    if (cmd === 'orchestration_artists_seed') {
      if (S.seedFail) return Promise.reject(new Error('[' + S.seedFail + '] seed failed'));
      const n = args.names;
      S.artists = [{ id: 'a-impl', name: n.implClaude, icon: 'claude', cli: 'claude', kind: 'write', model: '', effort: '', instructions: '' },
        { id: 'a-rev', name: n.reviewCodex, icon: 'codex', cli: 'codex', kind: 'judge', model: '', effort: '', instructions: '' }];
      window.__emit?.('orchestration-artists-changed', null);
      return Promise.resolve(S.artists);
    }
    if (cmd === 'producer_tile_album') {
      const input = args.input;
      if (S.tileFail) return Promise.reject(new Error('[' + S.tileFail + '] ' + (S.tileFailDetail ?? 'server detail')));
      const d = S.details['${RUN}'] = album(input, '${PCHAT}');
      S.pc.chats['${PCHAT}'] = { cli: 'claude', model: '', effort: null, repo: '${REPO}', conv: '${PCONV}', from: '${SRC_CONV}' };
      const T = Date.now();
      S.tx['${SRC_CONV}'] = [said('user', '${SRC_SAY}', T - 3600000), said('assistant', 'session.ts 와 refresh.ts 가 만료를 따로 판정합니다. 하나는 서버 시각, 하나는 클라이언트 시각을 씁니다.', T - 3590000),
        toolRow('src/auth/session.ts · refresh.ts', T - 3580000), said('assistant', '판정을 한 곳으로 모으고 경계 테스트를 붙이는 게 맞아 보입니다.', T - 3570000)];
      S.tx['${PCONV}'] = [said('user', input.text, T - 500), said('assistant', '앨범을 열었습니다. 트랙 셋으로 나눠 구현에게 맡겼습니다.', T - 200)];
      return Promise.resolve({ runId: d.runId, gen: 1, chat: '${PCHAT}', sent: true, state: 'dispatching', epoch: 1, repo: '${REPO}',
        members: [{ artist: 'a-impl', name: '구현', kind: 'write', cli: 'claude', grade: 'edit' }, { artist: 'a-rev', name: '리뷰', kind: 'judge', cli: 'codex', grade: 'read' }],
        mode: 'edits', fullNotCarried: true });
    }
    if (cmd === 'orchestration_run') return S.details[args.runId] ? Promise.resolve(S.details[args.runId]) : Promise.reject(new Error('[not-found] no run'));
    if (cmd === 'orchestration_snapshot') return Promise.resolve(Object.values(S.details).map(summary));
    if (cmd === 'orchestration_worker_approval_decide') {
      const d = S.details[args.runId]; const a = d?.workerApprovals.find((x) => x.id === args.approvalId);
      if (!a || a.state !== 'pending') return Promise.reject(new Error('[approval-gone] not pending'));
      a.state = args.decision === 'deny' ? 'denied' : 'allowed'; a.decision = args.decision; a.resolvedBy = 'human'; a.resolvedAt = Date.now();
      if (args.decision === 'album') d.albumAllows.push(a.mcpServer ? { kind: 'mcp', server: a.mcpServer, tool: a.tool.replace('mcp__' + a.mcpServer + '__', ''), approvalId: a.id, at: Date.now() } : { kind: 'bash', command: a.shown, approvalId: a.id, at: Date.now() });
      bump(d);
      return Promise.resolve(true);
    }
    if (cmd === 'orchestration_album_set' || cmd === 'orchestration_album_widen') {
      const d = S.details[args.runId]; const rank = { ask: 0, edits: 1, auto: 2 };
      if (args.expectRev !== d.album.rev) return Promise.reject(new Error('[album-changed]'));
      const old = d.album.mode ?? 'edits'; const next = args.next.mode ?? old;
      if (cmd === 'orchestration_album_set' && rank[next] > rank[old]) return Promise.reject(new Error('[widens]'));
      // 검증 칸 — 첫 검증 뒤(verifyLocked)면 [verify-locked] · 넣기는 넓힘(_widen + 위험 확인) · 빈 명령 = 검증 없음
      const v = args.next.verify;
      if (v && d.verifyLocked) return Promise.reject(new Error('[verify-locked]'));
      if (v && v.command && (cmd === 'orchestration_album_set' || !args.riskConfirmed)) return Promise.reject(new Error(cmd === 'orchestration_album_set' ? '[widens]' : '[risk-not-confirmed]'));
      if (v) d.verify = v.command ? { ...v, commandSha: 'sha-' + v.command.length, autoRun: false } : null;
      d.album = { ...d.album, mode: next, rev: d.album.rev + 1, changedAt: Date.now() };
      bump(d);
      return Promise.resolve({ runId: d.runId, rev: d.album.rev, widened: cmd.endsWith('widen'), latestSeq: d.latestSeq });
    }
    if (cmd === 'orchestration_notices') return Promise.resolve([]);
    if (cmd === 'orchestration_notices_ack') return Promise.resolve({ acked: 0 });
    if (cmd === 'orchestration_worker_activity') return Promise.resolve(S.activity ?? {});
    if (cmd === 'orchestration_report_drift') return Promise.resolve([]);
    if (cmd === 'orchestration_worker_transcript') return Promise.resolve({ items: (S.transcripts ?? {})[args.attemptId] ?? [], cursor: null });
    if (cmd === 'orchestration_report_files') return S.reportFiles?.[args.reportId] ? Promise.resolve(S.reportFiles[args.reportId]) : Promise.reject(new Error('[not-found] no report'));
    // 사람 수락 · 반려 — 판의 버전이 맞을 때만
    if (cmd === 'orchestration_review_task') {
      const d = S.details[args.runId]; const tk = d.tasks.find((x) => x.id === args.taskId);
      if (!tk || tk.version !== args.version) return Promise.reject(new Error('[conflict] version'));
      tk.state = args.decision === 'accept' ? 'accepted' : 'rejected'; tk.version += 1;
      if (args.decision === 'accept') d.accepted.push({ taskId: tk.id, attemptId: tk.currentAttempt, reportId: 'p2', commitOid: 'abc2222', reviewer: 'human', verification: null, acceptedAt: Date.now(), integrationCommit: null });
      bump(d);
      return Promise.resolve({ task: tk, accepted: null, flipped: false, latestSeq: d.latestSeq });
    }
    // 사람 트랙 취소 · 다시 열기 — 판의 버전이 맞을 때만 · 취소는 그 트랙의 아티스트를 멈춘다(서버 close_task_workers)
    if (cmd === 'orchestration_set_task_state') {
      const d = S.details[args.runId]; const tk = d.tasks.find((x) => x.id === args.taskId);
      if (!tk || tk.version !== args.version) return Promise.reject(new Error('[conflict] version'));
      tk.state = args.state; tk.version += 1; tk.updatedAt = Date.now();
      if (args.state === 'cancelled') d.attempts = d.attempts.map((x) => x.taskId === tk.id && (x.state === 'running' || x.state === 'idle') ? { ...x, state: 'stopped', endedAt: Date.now() } : x);
      bump(d);
      return Promise.resolve({ task: tk, latestSeq: d.latestSeq });
    }
    // 기억 허용 지우기 — 좁히기(서버: 다음 턴부터) · 없는 id 는 [allow-not-found]
    if (cmd === 'orchestration_album_allow_remove') {
      const d = S.details[args.runId]; const i = d?.albumAllows.findIndex((x) => x.approvalId === args.approvalId) ?? -1;
      if (i < 0) return Promise.reject(new Error('[allow-not-found] no such allowance'));
      d.albumAllows.splice(i, 1); bump(d);
      return Promise.resolve({ runId: d.runId, approvalId: args.approvalId, removed: true, latestSeq: d.latestSeq });
    }
    if (cmd === 'orchestration_merge_preview') return Promise.resolve({ runId: args.runId, branch: 'orch-tile-int', target: 'main', head: 'abc1234def', state: 'ready', reason: null, detail: null, checked: true,
      mergeBase: '1234567890', commits: 3, files: 4, additions: 40, deletions: 2, dirty: { count: 0, paths: [] }, inProgress: false, current: 'main', onTarget: true, conflicts: { count: 0, paths: [] },
      agentConfigFiles: S.agentConfig ?? [], ...(args.exportFirst && !S.details[args.runId]?.integration?.exportedHead ? { exportFirst: true } : {}) });
    if (cmd.startsWith('producer_chat_')) return pc(cmd, args);
    // 프로듀서가 아직 대화를 쥔다(턴을 마치는 중) — 앨범 뒤 채팅으로 바꾸기는 [conversation-in-use] 로 기다린다
    if (cmd === 'chat_tile_open' && S.holdConv) { return Promise.reject(new Error('[conversation-in-use] the conversation is open elsewhere')); }
    if (cmd === 'orchestration_note_chat_conv') { (S.noted ??= []).push([args.runId, args.conv]); return Promise.resolve({ noted: true }); }
    // 정리 창 그래프 — S.graph 를 두면 그 저장소 그래프(없으면 kit 기본)
    if (cmd === 'git_commit_graph' && S.graph) return Promise.resolve(S.graph);
    if (cmd === 'orchestration_cleanup_preview') return Promise.resolve((S.cleanPreview ?? {})[args.runId] ?? { runId: args.runId, state: 'done', worktrees: [], refs: [], tempPending: [] });
    // 병합 — 정리를 켜면 S.mergeKept 개는 잠겨 남는다(병합은 성공)
    // exportFirst — 내보내기 전이면 같은 op 안에서 내보낸 뒤 병합(서버 export_and_merge)
    if (cmd === 'orchestration_merge') { const d = S.details[args.runId]; d.merged = true;
      if (args.exportFirst && d.integration && !d.integration.exportedHead) d.integration.exportedHead = d.integration.expectedHead;
      d.merge = { merged: { commit: 'feed1234abcd', head: d.integration?.exportedHead ?? '', target: 'main', by: 'human', at: Date.now() }, stopped: null }; d.worktreesLeft = args.cleanup ? (S.mergeKept ?? 0) : 3; bump(d);
      return Promise.resolve({ merged: true, commit: 'feed1234', target: 'main', head: args.expectHead, ...(args.cleanup ? { cleanup: { removed: 3 - (S.mergeKept ?? 0), kept: S.mergeKept ?? 0 } } : {}) }); }
    if (cmd === 'orchestration_stop') { const d = S.details[args.runId]; d.state = 'stopped'; d.endedAt = Date.now();
      d.log = [...(d.log ?? []), { seq: (d.latestSeq ?? 0) + 1, at: d.endedAt, actor: 'human', action: 'human_stopped', outcome: 'stopping' }]; bump(d); return Promise.resolve(true); }
    // 재생 막대 · 띠 — 멈춤 · 재개 · 보류 풀기 · 조정 미리 보기 · 내보내기
    if (cmd === 'orchestration_pause') { const d = S.details[args.runId]; d.state = 'paused'; d.pauseReason = 'human'; bump(d); return Promise.resolve(); }
    if (cmd === 'orchestration_resume') { const d = S.details[args.runId]; d.state = 'running'; d.pauseReason = null; bump(d); return Promise.resolve(); }
    if (cmd === 'orchestration_release_hold') { const d = S.details[args.runId]; d.hold = null; bump(d); return Promise.resolve(true); }
    if (cmd === 'orchestration_reconcile_preview') return Promise.resolve({ runId: args.runId, workRef: 'refs/aynx/int', expectedHead: 'abc1234def', currentHead: 'bad5678abc', integrated: [] });
    if (cmd === 'orchestration_export') { const d = S.details[args.runId]; if (d.integration) d.integration.exportedHead = d.integration.expectedHead; bump(d); return Promise.resolve({ branch: 'aynx/x', head: 'abc1234def' }); }
    // 정리 · 버리기 — S.cleanFail 개는 사용 중이라 남는다
    if (cmd === 'orchestration_cleanup') { const d = S.details[args.runId]; const fail = S.cleanFail ?? 0; const wts = args.worktrees ?? [];
      d.worktreesLeft = Math.min(fail, wts.length); if (args.discard) d.discarded = true; bump(d);
      return Promise.resolve({ runId: args.runId, worktrees: wts.slice(fail).map((path) => ({ path, removed: true, branchDeleted: false, branchKept: 'unmerged' })), refs: args.refs ?? [],
        failed: wts.slice(0, fail).map((path) => ({ path, reason: 'in-use' })), temps: { removed: 0, kept: 0, busy: 0 } }); }
    // 느린 기록 읽기(S.txDelay ms) — 읽는 사이 잎이 사라지는 장면(derived_inert)
    if (cmd === 'agent_conversation_transcript' && S.tx[args.id]) { const page = { items: S.tx[args.id], cursor: null }; return S.txDelay ? new Promise((r) => setTimeout(() => r(page), S.txDelay)) : Promise.resolve(page); }
    // 프로젝트 독 판정(diff 를 여는 길과 같은 op) — 글자 그대로 같은 경로만
    if (cmd === 'orchestration_same_dir_index') { const i = (args.candidates ?? []).indexOf(args.path); return Promise.resolve(i < 0 ? null : i); }
    // Antigravity 가 깔린 기기(아티스트 편집의 CLI 고르기 — S.agyInstalled)
    if (cmd === 'list_ai_clis' && S.agyInstalled) return Promise.resolve([{ id: 'claude', name: 'Claude Code', command: 'claude', installed: true, mcp: true, remote: true },
      { id: 'codex', name: 'Codex', command: 'codex', installed: true, mcp: true, remote: true }, { id: 'agy', name: 'Antigravity', command: 'agy', installed: true, mcp: false, remote: false }]);
    return undefined;
  };
  const wrap = (inner) => {
    if (!inner || inner.__orchWrapped || typeof inner.invoke !== 'function') return;
    const base = inner.invoke; const tc = inner.transformCallback;
    inner.__orchWrapped = true;
    // 채널 콜백 표 — 프로듀서 사건을 미는 데 쓴다(kit 의 표는 스크립트 지역이다)
    window.__cbs = new Map();
    inner.transformCallback = (cb, once) => { const id = tc(cb, once); window.__cbs.set(id, cb); return id; };
    inner.invoke = (cmd, args, opts) => { const r = handle(cmd, args); if (r === undefined) return base(cmd, args, opts); window.__calls?.push([cmd, args]); return r; };
  };
  let cur = window.__TAURI_INTERNALS__;
  if (cur) wrap(cur);
  Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, get: () => cur, set: (v) => { cur = v; wrap(v); } });
})();
`;

await send("Page.enable");
await send("Runtime.enable");
await send("Page.addScriptToEvaluateOnNewDocument", { source: ORCH_STUB });
setLabel("main");
setSubGen(1);
// 찬 vite 는 첫 변환만 30초를 넘긴다. 러너가 연 첫 적재가 서기를 먼저 기다려 bootPage 의 새로고침 시한 안에 들게 한다
await waitBoot(ev, { timeout: 120000 }).catch(() => {});
await bootPage({ remote: false, width: 1400, height: 900 });
errors.length = 0;

const TABS = W;
const ALBUM = importApp("app/album-tile.svelte.ts");
const tabState = () =>
  evj(`(async () => { const m = await ${TABS}; const t = m.activeTab(); const walk = (n) => n.type === 'leaf' ? [{ id: n.pane.id, kind: n.pane.kind, key: n.pane.tileKey ?? null, run: n.pane.run?.runId ?? n.pane.producer?.runId ?? null, conv: n.pane.producer?.conv ?? null }] : [...walk(n.a), ...walk(n.b)];
    return JSON.stringify({ id: t.id, split: t.root.type === 'split' ? t.root.dir : null, leaves: walk(t.root), focused: m.focusedPane()?.id ?? null }); })()`);
const toasts = () => evj(`JSON.stringify([...document.querySelectorAll('.toasts .toast')].map((x) => x.textContent.trim()))`);
const note = () => ev(`document.querySelector('${L} [data-chat-tile-slash-note]')?.textContent.trim() ?? null`);
const P = (id) => `[data-pane="${id}"]`;
// 머리줄 아이콘 · 탭 아이콘 · 탭 이름 — 프로듀서가 되어도 쓰던 채팅 타일 그대로인지 앞뒤를 맞춘다
const looks = (pane, tab) => evj(`(() => { const h = document.querySelector('${P("__ID__")} > [data-pane-head]'.replace('__ID__', ${JSON.stringify(pane)})); const tb = document.querySelector('[data-tab="' + ${JSON.stringify(tab)} + '"]');
  return JSON.stringify({ icon: h?.querySelector('.pane-ident')?.previousElementSibling?.outerHTML ?? null, tabIcon: tb?.querySelector('.kind')?.innerHTML ?? null, tabTitle: tb?.querySelector('.title')?.textContent.trim() ?? null,
    head: h?.innerText ?? '', chip: !!h?.querySelector('[data-producer-tile-chip]'), mark: (() => { const m = h?.querySelector('[data-producer-tile-mark]'); return m ? [m.title, m.getAttribute('aria-label'), m.innerHTML.includes('M7 21H5')] : null; })(),
    headphones: (h?.querySelector('.pane-ident')?.previousElementSibling?.outerHTML ?? '').includes('M7 21H5') || (tb?.querySelector('.kind')?.innerHTML ?? '').includes('M7 21H5') }); })()`);
// 머리줄 단추(⋯ · 최대화 · 닫기)는 호버에 선다 — 먼저 머리줄 위에 올려 자리가 가라앉은 뒤 누른다
const hoverHead = async (pane) => {
  const r = await evj(`(() => { const h = document.querySelector('${P("__ID__")} > [data-pane-head]'.replace('__ID__', ${JSON.stringify(pane)})); if (!h) return 'null'; const b = h.getBoundingClientRect(); return JSON.stringify({ x: Math.round(b.left + 40), y: Math.round(b.top + b.height / 2) }); })()`);
  if (r) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: r.x, y: r.y, button: "none", buttons: 0 });
  await sleep(400);
};

// ── 0. `/` 메뉴에 `/album` · 아티스트 0명이면 씨앗부터 · 실패는 이유 문구(타일 · 글 그대로) · 다시 보내면 같은 clientId ──
const spec = await openCT("claude", { permMode: null, cliMode: CMODE, cwd: REPO });
const CHAT_ID = spec.chat.chatId;
const SRC_PANE = spec.id;
await typeIn("/al");
const sm = await slashMenu();
check("0 `/` 메뉴에 album 줄(Aynx 동작)", sm?.rows?.includes("album"), true);
await setField("");
await press("Escape");

await ev(`(window.__orch.tileFail = 'not-a-repo', 1)`);
await setField("/album 로그 정리");
await press("Enter");
await waitFor(`window.__calls.some(([c]) => c === 'producer_tile_album')`, 6000);
await waitFor(`(document.querySelector('${L} [data-chat-tile-slash-note]')?.textContent ?? '').includes('Git')`, 4000);
const seeds = await callsOf("orchestration_artists_seed");
check("0 아티스트 0명 — 화면 언어 이름으로 씨앗 한 번", [seeds.length, Object.keys(seeds[0]?.names ?? {}).sort(), seeds[0]?.names?.implClaude], [1, ["implClaude", "implCodex", "reviewClaude", "reviewCodex"], "구현"]);
const fail1 = await callsOf("producer_tile_album");
check("0 op 몸 — 목표만 · 멘션 없음 · clientId", [fail1[0]?.input?.tile === CHAT_ID, fail1[0]?.input?.text, fail1[0]?.input?.mentions, typeof fail1[0]?.input?.clientId], [true, "로그 정리", [], "string"]);
check("0 실패 — 이유 문구 · 글은 입력 칸에 · 타일 그대로", [await note(), await ev(`${FIELD}.value`), (await tabState()).leaves.map((l) => l.kind)],
  ["이 타일의 폴더가 Git 저장소가 아닙니다. 저장소 폴더에서 연 채팅 타일에서 보내세요.", "/album 로그 정리", ["chat"]]);
await press("Enter");
await waitFor(`window.__calls.filter(([c]) => c === 'producer_tile_album').length >= 2`, 4000);
const fail2 = await callsOf("producer_tile_album");
check("0 같은 글 다시 보내기 = 같은 clientId · 씨앗은 다시 부르지 않음", [fail2[1]?.input?.clientId === fail1[0]?.input?.clientId, (await callsOf("orchestration_artists_seed")).length], [true, 1]);
await ev(`(window.__orch.tileFail = 'unknown-artist', window.__orch.tileFailDetail = '없는이', 1)`);
await setField("/album 로그 정리 @없는이");
await press("Enter");
await waitFor(`(document.querySelector('${L} [data-chat-tile-slash-note]')?.textContent ?? '').includes('없는이')`, 4000);
check("0 모르는 아티스트 — 이름을 문구에", await note(), "모르는 아티스트입니다: 없는이");
await ev(`(window.__orch.tileFail = null, window.__orch.tileFailDetail = null, 1)`);

// ── 장면 1 — 입력 칸 `/album <목표>` + 자동완성 줄의 아티스트 멘션 칩 ──
await setField("");
await typeIn("/album 로그 회전을 추가하고 README 를 고쳐 줘 ");
await waitFor(`document.querySelectorAll('[data-chat-tile-album-menu] [data-album-mention]').length === 2`, 4000);
check("1 멘션 칩 — 아티스트 둘 · 처음엔 고른 것 없음",
  await evj(`JSON.stringify([...document.querySelectorAll('[data-chat-tile-album-menu] [data-album-mention]')].map((b) => [b.dataset.albumMention, b.getAttribute('aria-pressed')]))`),
  [["구현", "false"], ["리뷰", "false"]]);
await clickAt(`document.querySelector('[data-chat-tile-album-menu] [data-album-mention="구현"]')`);
await sleep(200);
check("1 칩을 누르면 `/album` 바로 뒤에 `@이름 ` · 칩은 고른 색", [await ev(`${FIELD}.value`), await ev(`document.querySelector('[data-chat-tile-album-menu] [data-album-mention="구현"]')?.getAttribute('aria-pressed')`)],
  ["/album @구현 로그 회전을 추가하고 README 를 고쳐 줘 ", "true"]);
check("1 메뉴는 떠 있는 면(역할 dialog)", await ev(`document.querySelector('[data-chat-tile-album-menu]')?.getAttribute('role')`), "dialog");
await shot("s1-album-compose.png");

const parkMouse = () => send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 400, y: 450, button: "none", buttons: 0 });

// ── 장면 2 — 같은 자리 프로듀서 · 오른쪽 진행 칸 · 승인 카드 ──
const before = await tabState();
const looksBefore = await looks(before.leaves[0]?.id, before.id);
const closeBefore = (await callsOf("chat_tile_close")).length;
await ev(`${FIELD}.focus()`);
await press("Enter");
await waitFor(`!!document.querySelector('[data-producer-leaf="${PCHAT}"]') && !!document.querySelector('[data-run-board][data-run-id="${RUN}"] [data-worker-approval]')`, 10000);
await sleep(600);
const ok1 = (await callsOf("producer_tile_album")).pop();
check("2 op 몸 — 목표 · 멘션(@ 뗌)", [ok1?.input?.text, ok1?.input?.mentions], ["로그 회전을 추가하고 README 를 고쳐 줘", ["구현"]]);
let st = await tabState();
const prodPane = st.leaves[0]?.id;
const runPane = st.leaves[1]?.id;
check("2 같은 탭 · 같은 자리(타일 열쇠 유지) · 왼쪽 프로듀서 · 오른쪽 진행 칸 · 포커스는 프로듀서",
  [st.id === before.id, st.split, st.leaves.map((l) => [l.kind, l.run]), st.leaves[0]?.key === before.leaves[0]?.key, st.focused === prodPane],
  [true, "row", [["producer", RUN], ["run", RUN]], true, true]);
check("2 출발 채팅 타일은 서버가 닫았다 — 프런트는 chat_tile_close 를 보내지 않음", (await callsOf("chat_tile_close")).length - closeBefore, 0);
check("2 머리줄 — 표지는 헤드폰 아이콘 하나(모드 칩 · 진행 단추 없음)",
  await evj(`(() => { const h = document.querySelector('${P(prodPane)} > [data-pane-head]'); return JSON.stringify([!!h?.querySelector('[data-album-mode-chip]'), !!h?.querySelector('[data-album-pane-open]')]); })()`),
  [false, false]);
const looksAfter = await looks(prodPane, st.id);
check("2 머리줄 · 탭 — 아이콘은 쓰던 채팅 타일 그대로(CLI 로고) · 헤드폰 표지 하나(툴팁 '프로듀서') · [프로듀서] 글자 칩 없음 · 탭 이름은 원래 이름 그대로(진행 칸 이름을 잇지 않음)",
  [looksAfter.icon === looksBefore.icon && !!looksBefore.icon, looksAfter.tabIcon === looksBefore.tabIcon && !!looksBefore.tabIcon, looksAfter.headphones, looksAfter.mark, looksAfter.chip,
    looksAfter.head.includes("프로듀서"), looksAfter.tabTitle === looksBefore.tabTitle && !!looksBefore.tabTitle, (looksAfter.tabTitle ?? "").includes("프로듀서")],
  [true, true, false, ["프로듀서", "프로듀서", true], false, false, true, false]);
const COMPOSER = `document.querySelector('${P(prodPane)} [data-producer-face] [data-flip-composer]')`;
check("2 입력 칸 = 채팅 타일 모양 — 두 줄 상자 · [+] · 모드 칩(그 CLI 원어 · 툴팁에 다음 턴부터) · 모델 칩",
  await evj(`(() => { const c = ${COMPOSER}; const m = c?.querySelector('[data-album-mode-chip]'); return JSON.stringify([!!c?.querySelector('.wrap.two'), !!c?.querySelector('[data-flip-leading] [data-producer-plus]'),
    m?.dataset.albumModeChip, m?.textContent.trim(), (m?.title ?? '').includes('다음 턴부터'), !!c?.querySelector('[data-flip-in-field] [data-chat-model-chip]')]); })()`),
  [true, true, "edits", "Accept edits", true, true]);
check("2 걷은 것 — 둘째 머리줄 · 수명 안내 띠 · '턴 끝 · 프로듀서 쉼' · 대화 머리(아바타 줄) 없음",
  await evj(`(() => { const f = document.querySelector('${P(prodPane)} [data-producer-face]'); return JSON.stringify([!!f.querySelector('header.head, [data-producer-model], [data-producer-end], [data-producer-state]'),
    !!f.querySelector('[data-producer-lifetime]'), !!f.querySelector('[data-producer-turn-end]'), f.innerText.includes('턴 끝'), !!f.querySelector('[data-item="agent-head"]')]); })()`),
  [false, false, false, false, false]);
check("2 수명 안내 토스트 없음(사용자 12-14 — 걷음)", (await toasts()).some((x) => x.includes("앨범이 끝날 때까지 돕니다")), false);
check("2 대화 안 '앨범 시작' 알약", await ev(`document.querySelector('${P(prodPane)} [data-album-mark]')?.textContent.includes('앨범 시작') ?? false`), true);
await waitFor(`(document.querySelector('${P(prodPane)} [data-viewer-body]')?.innerText ?? '').includes(${JSON.stringify(SRC_SAY)})`, 5000);
check("2 앞 대화가 그대로 — 출발 대화 기록이 위 · '앨범 시작' · 프로듀서 대화 순 · '대화의 처음입니다' 는 맨 위 한 번",
  await evj(`(() => { const b = document.querySelector('${P(prodPane)} [data-viewer-body]'); const tx = b.innerText; const at = (s) => tx.indexOf(s);
    return JSON.stringify([at(${JSON.stringify(SRC_SAY)}) >= 0, at('판정을 한 곳으로') < at('앨범 시작'), at('앨범 시작') < at('앨범을 열었습니다'), (tx.match(/대화의 처음입니다/g) ?? []).length,
      at('대화의 처음입니다') < at(${JSON.stringify(SRC_SAY)}), b.querySelectorAll('[data-item="tool"], [data-item="tool-fold"], [data-item="pills"]').length > 0]); })()`),
  [true, true, true, 1, true, true]);
check("2 fullNotCarried — 토스트 한 줄", (await toasts()).some((x) => x.includes("전체 접근은 앨범에 넘기지 않습니다")), true);
check("2 진행 칸 — 이름 '앨범 진행' · [크게 보기] 없음 · 홈 · 새 앨범 · 경로 줄 없음",
  await evj(`(() => { const b = document.querySelector('${P(runPane)}'); return JSON.stringify([b?.querySelector(':scope > [data-pane-head]')?.textContent.includes('앨범 진행'), !!b?.querySelector('[data-album-pane-full], [data-pane-track-go="full"]'), !!b?.querySelector('[data-library-new-album]'), !!b?.querySelector('[data-orch-path]')]); })()`),
  [true, false, false, false]);
check("2 칩 줄(진행 중만) — 상속 모드 칩 · Deny 규칙 · 아티스트는 머리 줄로",
  await evj(`(() => { const b = document.querySelector('${P(runPane)} [data-album-inherit]'); return JSON.stringify([b?.dataset.albumInherit, b?.querySelector('[data-album-inherit-mode]')?.textContent.includes('Accept edits'), b?.querySelector('[data-album-deny]')?.dataset.albumDeny ?? null, b?.querySelectorAll('[data-album-inherit-member]').length]); })()`),
  ["edits", true, "3", 0]);
const cardOf = (id) =>
  evj(`(() => { const c = document.querySelector('${P(runPane)} [data-worker-approval="${id}"]'); if (!c) return 'null'; return JSON.stringify({ track: c.closest('[data-track]')?.dataset.track ?? null,
    shown: c.querySelector('[data-approval-shown]')?.textContent.trim(), mono: getComputedStyle(c.querySelector('[data-approval-shown] .cmd-text')).fontFamily.toLowerCase().includes('mono'),
    reason: !!c.querySelector('[data-approval-reason]'), buttons: [...c.querySelectorAll('[data-approval-decide]')].map((b) => b.dataset.approvalDecide) }); })()`);
check("2 승인 카드 — 막힌 트랙 줄 바로 아래 · 명령은 고정폭 한 덩어리 · 까닭 · 세 단추", await cardOf("ap-1"),
  { track: "t2", shown: "npm test -- --run log-rotate", mono: true, reason: true, buttons: ["once", "album", "deny"] });
check("2 승인 기다리는 트랙 = 사람만 풀 일(주황 · # 칸 !)", await evj(`(() => { const r = document.querySelector('${P(runPane)} [data-track="t2"]'); return JSON.stringify([r?.dataset.tone, r?.dataset.trackMark]); })()`), ["warn", "need"]);
// 목업 `pane-compact.html` 장면 1 — [크게 보기] 머리 꼴 · 표 열 넷 · 진행 = 시간 + 턴 · 최근 활동 · 남은 한도 · 타임라인 없음
check("2 진행 칸 머리(목업 장면 1) — 표지 · 'ALBUM · 진행 중 · 승인 대기 1' · 제목 · 폴더 · 트랙 · 수락 · 시간 · 아티스트 줄 · [앨범 권한] · ⋯",
  await evj(`(() => { const h = document.querySelector('${P(runPane)} [data-album-pane] [data-album-head]'); return JSON.stringify({ cover: !!h?.querySelector('.cover'),
    kicker: h?.querySelector('.kicker')?.textContent.replace(/\\s+/g, ' ').trim(), note: h?.querySelector('[data-album-note]')?.textContent.trim(), title: h?.querySelector('.name')?.textContent.trim(),
    meta: [!!h?.querySelector('.meta .repo'), h?.querySelector('[data-album-tracks]')?.dataset.albumTracks, h?.querySelector('[data-album-accepted]')?.dataset.albumAccepted, !!h?.querySelector('[data-album-elapsed]')],
    artists: [...(h?.querySelectorAll('[data-album-artists] [data-artist]') ?? [])].length > 0, perm: !!h?.querySelector('[data-album-permissions-open]'), more: !!h?.querySelector('[data-album-more]') }); })()`),
  { cover: true, kicker: "ALBUM · 진행 중 · 승인 대기 1", note: "· 승인 대기 1", title: "로그 회전을 추가하고 README 를 고쳐 줘", meta: [true, "3", "1", true], artists: true, perm: true, more: true });
check("2 트랙 표(목업 pane-v2 장면 1) — 열 셋(# · 트랙 · 진행) · 상태 칸 · 알약 없음 · 진행 칸의 턴 · 둘째 줄 = 아티스트 · ♪ 지금 줄 · 최근 활동 · 남은 한도 · 타임라인 · id · 서버 낱말 없음",
  await evj(`(() => { const b = document.querySelector('${P(runPane)}'); return JSON.stringify({ cols: [...b.querySelectorAll('[data-run-tracks] .cols > span')].map((x) => x.textContent.trim()),
    chips: b.querySelectorAll('[data-track] .status, [data-track] .pill, [data-track] [data-track-chip], [data-track] [data-track-gate]').length, turn: b.querySelector('[data-track="t2"] [data-track-turn]')?.dataset.trackTurn ?? null,
    sub: b.querySelector('[data-track="t2"] .sub-text')?.textContent.trim(), gone: !!b.querySelector('[data-album-feed], [data-run-limit-chips], [data-run-timeline], [data-remaining]'),
    raw: /att-|\\b(reported|running|todo|success|Bash)\\b/.test(b.innerText) }); })()`),
  { cols: ["#", "트랙 · 아티스트 · 지금 하는 일", "진행"], chips: 0, turn: "1", sub: "구현 · ♪ 승인 대기 · 명령 실행 npm test -- --run log-rotate", gone: false, raw: false });
check("2 # 칸 그림 — 수락 ✓ · 승인 대기 ! · 대기는 번호 · 둘째 줄 낱말",
  await evj(`JSON.stringify([...document.querySelectorAll('${P(runPane)} [data-track]')].map((r) => [r.dataset.trackMark, r.querySelector('.no')?.textContent.trim(), r.querySelector('[data-track-now]')?.textContent.trim()]))`),
  [["done", "", "수락"], ["need", "!", "♪ 승인 대기 · 명령 실행 npm test -- --run log-rotate"], ["number", "3", "아직 아티스트 없음 · 트랙 2 뒤"]]);
check("2 승인 카드 — 그 트랙 줄 바로 밑(줄 머리 다음 형제)",
  await ev(`document.querySelector('${P(runPane)} [data-worker-approval="ap-1"]')?.closest('.below')?.previousElementSibling?.classList.contains('head') ?? false`), true);
check("2 승인 기다리는 트랙 — 줄 바탕 주황",
  await ev(`getComputedStyle(document.querySelector('${P(runPane)} [data-track="t2"] > .head')).backgroundColor !== getComputedStyle(document.querySelector('${P(runPane)} [data-track="t3"] > .head')).backgroundColor`), true);
// 프로듀서 대화가 대화 id 를 알게 한다(앨범 뒤 채팅에 쓴다) — 턴 하나
const PE = (e) => `window.__pcEmit(${JSON.stringify(PCHAT)}, ${JSON.stringify(e)})`;
await ev(PE({ t: "ready", cli: "claude", version: "2.1.332", model: "opus", models: ["opus", "sonnet"], efforts: {}, conversationId: PCONV }));
await ev(PE({ t: "turnStarted", turn: "t1" }));
await ev(PE({ t: "text", item: "m1", text: "앨범을 열었습니다. 트랙 셋으로 나눠 구현에게 맡겼습니다." }));
await ev(PE({ t: "turnEnded", turn: "t1", outcome: "ok", message: null }));
await sleep(500);
await shot("s2-album-pane.png");
await ev(`document.querySelectorAll(".toast button.x").forEach((b) => b.click())`);
await sleep(400);
await shot("pane-s1-running.png");

// ── ⋯ 메뉴 — 진행 칸 열기만(조율만 멈추는 [프로듀서 끝내기]는 두지 않는다 · [크게 보기]는 걷었다) ──
const MENU = `document.querySelector('.tilemenu')`;
const openTileMenu = async (pane) => {
  await hoverHead(pane);
  await clickAt(`document.querySelector('${P("__ID__")} > [data-pane-head] [data-tile-menu-btn]'.replace('__ID__', ${JSON.stringify(pane)}))`);
  await waitFor(`!!(${MENU})?.querySelector('[data-action^="tool:"]')`, 3000);
};
const toolRows = () => evj(`JSON.stringify([...(${MENU})?.querySelectorAll('[data-action^="tool:"]') ?? []].map((b) => [b.dataset.action, b.textContent.trim()]))`);
await openTileMenu(prodPane);
check("⋯ 메뉴 — 진행 칸 열기만(앨범 크게 보기 · 끝내기 · 이어 가기 줄 없음)", await toolRows(),
  [["tool:album-pane", "진행 칸 열기"]]);
await sleep(200);
await shot("s2-menu.png");
await clickAt(`document.querySelector('${P(prodPane)} > [data-pane-head] [data-tile-menu-btn]')`);
await waitFor(`!(${MENU})?.querySelector('[data-action^="tool:"]')`, 3000);

// ── 승인 카드 세 단추 ──
await clickAt(`document.querySelector('${P(runPane)} [data-worker-approval="ap-1"] [data-approval-decide="once"]')`);
await waitFor(`!document.querySelector('${P(runPane)} [data-worker-approval="ap-1"]')`, 4000);
let dec = await callsOf("orchestration_worker_approval_decide");
check("승인 [한 번 허용] — 사람 op 하나 · 카드 사라짐 · 트랙 표지 돌아옴",
  [dec.map((a) => [a.runId, a.approvalId, a.decision]), await ev(`document.querySelector('${P(runPane)} [data-track="t2"]')?.dataset.trackMark`)], [[[RUN, "ap-1", "once"]], "play"]);
const pushAsk = (a) => ev(`(() => { const d = window.__orch.details['${RUN}']; d.workerApprovals.push({ attemptId: 'a2', turn: 1, requestId: 'r-' + Date.now(), artist: 'a-impl', artistName: '구현', at: Date.now(), state: 'pending', ...${JSON.stringify(a)} }); window.__orchBump('${RUN}'); return 1; })()`);
await pushAsk({ id: "ap-2", tool: "Bash", shown: "curl -I https://example.com/docs", reason: "문서 링크가 살아 있는지 봅니다", canRemember: false });
await waitFor(`!!document.querySelector('${P(runPane)} [data-worker-approval="ap-2"]')`, 4000);
check("승인 canRemember 없음 — [이 앨범 동안 허용] 없음", (await cardOf("ap-2"))?.buttons, ["once", "deny"]);
await clickAt(`document.querySelector('${P(runPane)} [data-worker-approval="ap-2"] [data-approval-decide="deny"]')`);
await waitFor(`!document.querySelector('${P(runPane)} [data-worker-approval="ap-2"]')`, 4000);
await pushAsk({ id: "ap-3", tool: "mcp__github__create_issue", mcpServer: "github", shown: "github · create_issue", canRemember: true });
await waitFor(`!!document.querySelector('${P(runPane)} [data-worker-approval="ap-3"]')`, 4000);
await clickAt(`document.querySelector('${P(runPane)} [data-worker-approval="ap-3"] [data-approval-decide="album"]')`);
await waitFor(`!document.querySelector('${P(runPane)} [data-worker-approval="ap-3"]')`, 4000);
dec = await callsOf("orchestration_worker_approval_decide");
check("승인 [거절] · [이 앨범 동안 허용] — 결정 셋 · 남은 카드 0", [dec.map((a) => [a.approvalId, a.decision]), await ev(`document.querySelectorAll('${P(runPane)} [data-worker-approval]').length`)],
  [[["ap-1", "once"], ["ap-2", "deny"], ["ap-3", "album"]], 0]);
// agy 는 명령 줄을 까닭 칸(title)에도 싣는다 — 같은 말이면 까닭 줄을 숨긴다
await pushAsk({ id: "ap-6", tool: "agyCommand", shown: "node -v", reason: "node -v", canRemember: false });
await waitFor(`!!document.querySelector('${P(runPane)} [data-worker-approval="ap-6"]')`, 4000);
check("승인 카드 — 까닭이 명령을 되풀이하면 까닭 줄 없음", [(await cardOf("ap-6"))?.shown, (await cardOf("ap-6"))?.reason], ["node -v", false]);
await clickAt(`document.querySelector('${P(runPane)} [data-worker-approval="ap-6"] [data-approval-decide="deny"]')`);
await waitFor(`!document.querySelector('${P(runPane)} [data-worker-approval="ap-6"]')`, 4000);

// ── [앨범 권한] 의 "이 앨범 동안 허용" 목록 — Bash 는 고정폭 명령 · MCP 는 서버 · 도구 · 줄마다 [지우기](사람 op 하나 · 좁히기) ──
await ev(`(() => { const d = window.__orch.details['${RUN}']; d.albumAllows.unshift({ kind: 'bash', command: 'npm test -- --run log-rotate', approvalId: 'ap-0', at: Date.now() - 60000 }); window.__orchBump('${RUN}'); return 1; })()`);
await clickAt(`document.querySelector('${P(runPane)} [data-album-permissions-open]')`);
await waitFor(`document.querySelectorAll('${P(runPane)} [data-perm-allows] [data-perm-allow]').length === 2`, 4000);
const allowRows = () => evj(`JSON.stringify([...document.querySelectorAll('${P(runPane)} [data-perm-allows] [data-perm-allow]')].map((li) => [li.dataset.permAllow, li.dataset.permAllowKind,
  (li.querySelector('code') ?? li.querySelector('.mcp'))?.textContent.trim(), !!li.querySelector('code') && getComputedStyle(li.querySelector('code')).fontFamily.toLowerCase().includes('mono'), li.querySelector('[data-perm-allow-remove]')?.textContent.trim()]))`);
check("허용 목록 — 머리 · Bash 고정폭 명령 · MCP 서버 · 도구 · 줄마다 [지우기]",
  [await ev(`document.querySelector('${P(runPane)} [data-perm-allows] .group')?.textContent.trim()`), await allowRows()],
  ["이 앨범 동안 허용", [["ap-0", "bash", "npm test -- --run log-rotate", true, "지우기"], ["ap-3", "mcp", "MCP github · create_issue", false, "지우기"]]]);
await ev(`document.querySelector('${P(runPane)} [data-perm-allows]')?.scrollIntoView({ block: 'center' })`);
await sleep(200);
await shot("s2-album-allows.png");
await clickAt(`document.querySelector('${P(runPane)} [data-perm-allow-remove="ap-0"]')`);
await waitFor(`document.querySelectorAll('${P(runPane)} [data-perm-allows] [data-perm-allow]').length === 1`, 4000);
const removed = await callsOf("orchestration_album_allow_remove");
check("허용 [지우기] — op 하나(runId · approvalId) · 그 줄만 걷힘 · 권한 편집 op 없음",
  [removed.map((a) => [a.runId, a.approvalId]), (await allowRows()).map((r) => r[0]), (await callsOf("orchestration_album_set")).length + (await callsOf("orchestration_album_widen")).length],
  [[[RUN, "ap-0"]], ["ap-3"], 0]);
await clickAt(`document.querySelector('${P(runPane)} [data-perm-allow-remove="ap-3"]')`);
await waitFor(`!!document.querySelector('${P(runPane)} [data-perm-allows-empty]')`, 4000);
check("허용 모두 지움 — 빈 줄 안내", await ev(`document.querySelector('${P(runPane)} [data-perm-allows-empty]')?.textContent.trim().startsWith('없습니다.')`), true);
await clickAt(`document.querySelector('${P(runPane)} [data-perm-cancel]')`);
await waitFor(`!document.querySelector('${P(runPane)} [data-album-permissions]')`, 3000);

// ── 모드 칩 — 넓힘은 _widen · 좁힘은 _set · 다음 턴부터 ──
const MODE = `document.querySelector('${P(prodPane)} [data-flip-composer] [data-album-mode-chip]')`;
await hoverHead(prodPane);
await clickAt(MODE);
await waitFor(`!!document.querySelector('[data-toolbar-menu] button[data-menu-key]')`, 3000);
check("모드 메뉴 — 채팅 타일 칩과 같은 낱말 셋 · 지금 것 고름",
  await evj(`JSON.stringify([...document.querySelectorAll('[data-toolbar-menu] button[data-menu-key]')].map((b) => [b.dataset.menuKey, b.textContent.trim(), b.getAttribute('aria-checked')]))`),
  [["ask", "Manual", "false"], ["edits", "Accept edits", "true"], ["auto", "Auto", "false"]]);
await shot("s2-mode-menu.png");
await clickAt(`document.querySelector('[data-toolbar-menu] button[data-menu-key="auto"]')`);
await waitFor(`${MODE}?.dataset.albumModeChip === 'auto'`, 4000);
const widen = await callsOf("orchestration_album_widen");
check("모드 auto — 넓힘 op(_widen) · next.mode · 칩 갱신", [widen.length, widen[0]?.next?.mode, widen[0]?.riskConfirmed, await ev(`${MODE}?.textContent.trim()`)], [1, "auto", false, "Auto"]);
await clickAt(MODE);
await waitFor(`!!document.querySelector('[data-toolbar-menu] button[data-menu-key="ask"]')`, 3000);
await clickAt(`document.querySelector('[data-toolbar-menu] button[data-menu-key="ask"]')`);
await waitFor(`${MODE}?.dataset.albumModeChip === 'ask'`, 4000);
const narrow = await callsOf("orchestration_album_set");
check("모드 default — 좁힘 op(_set) · 넓힘 op 는 그대로 하나", [narrow.length, narrow[0]?.next?.mode, (await callsOf("orchestration_album_widen")).length], [1, "ask", 1]);
check("모드 바꿈 — 진행 칸의 상속 칩도 따라감", await ev(`document.querySelector('${P(runPane)} [data-album-inherit]')?.dataset.albumInherit`), "ask");

// ── [앨범 권한] 의 검증 칸 — 첫 검증 전에는 사람이 넣고(넓힘 · 위험 확인) 첫 검증 뒤에는 읽기 전용 한 줄 ──
const PERM = `document.querySelector('${P(runPane)} [data-album-permissions]')`;
const VIN = `${PERM}?.querySelector('[data-perm-verify-input]')`;
const verifyView = () => evj(`(() => { const f = ${PERM}; const v = f?.querySelector('[data-perm-verify]'); if (!v) return 'null';
  const am = f.querySelector('[data-auto-merge]'); const inp = v.querySelector('[data-perm-verify-input]');
  return JSON.stringify({ state: v.dataset.permVerify, head: v.querySelector('.group')?.textContent.trim(), input: inp ? inp.value : null,
    mono: !!inp && getComputedStyle(inp).fontFamily.toLowerCase().includes('mono'), timeout: v.querySelector('[data-perm-verify-timeout]')?.value ?? null,
    code: v.querySelector('[data-perm-verify-command]')?.textContent.trim() ?? null, locked: v.querySelector('[data-perm-verify-locked]')?.textContent.trim() ?? null,
    autoMerge: [am?.hasAttribute('data-auto-merge-enabled'), am?.querySelector('.text span')?.textContent.trim()], mode: f.querySelector('[data-perm-mode]')?.dataset.permMode,
    risk: !!f.querySelector('[data-risk-verify-command]'), apply: f.querySelector('[data-perm-apply]')?.disabled, text: v.textContent }); })()`);
// 모드 장면의 토스트 둘이 오른쪽 위 [앨범 권한] 단추를 덮는다 — 사람이 하듯 ✕ 로 닫고 단추를 화면 안으로 먼저
const openPerm = async () => {
  await ev(`[...document.querySelectorAll('.toasts .toast button.x')].forEach((b) => b.click())`);
  await waitFor(`document.querySelectorAll('.toasts .toast').length === 0`, 3000);
  await ev(`document.querySelector('${P(runPane)} [data-album-permissions-open]')?.scrollIntoView({ block: 'center' })`);
  await sleep(200);
  await clickAt(`document.querySelector('${P(runPane)} [data-album-permissions-open]')`);
  return waitFor(`!!${PERM}?.querySelector('[data-perm-verify]')`, 4000);
};
check("검증 칸 — [앨범 권한] 이 열림", await openPerm(), true);
let vv = (await verifyView()) ?? {};
check("검증 칸 — 첫 검증 전 · 머리 '검증 명령' · 빈 고정폭 입력 · 자동 병합은 위 칸을 가리킴 · 낱말 겹침 없음",
  [vv.state, vv.head, vv.input, vv.mono, vv.timeout, vv.autoMerge, /검증\s*검증/.test(vv.text ?? "")],
  ["open", "검증 명령", "", true, null, [false, "위 검증 명령 칸에 명령을 넣어야 켤 수 있습니다."], false]);
await ev(`${VIN}.focus()`);
await send("Input.insertText", { text: "npm ci && npm test" });
await sleep(250);
vv = (await verifyView()) ?? {};
check("검증 명령 넣기 — 넓힘 표시 · 위험 확인 줄 · 확인 전 [적용] 막힘 · 시한 칸(기본 10) · 자동 병합 켤 수 있음",
  [vv.input, vv.mode, vv.risk, vv.apply, vv.timeout, vv.autoMerge?.[0]], ["npm ci && npm test", "widen", true, true, "10", true]);
await ev(`${PERM}?.querySelector('[data-perm-verify]')?.scrollIntoView({ block: 'center' })`);
await sleep(200);
await shot("s2-perm-verify.png");
// 위험 확인 줄은 칸 아래쪽 — 스크롤해 보이게 한 뒤 누른다
await ev(`${PERM}?.querySelector('[data-perm-risk]')?.scrollIntoView({ block: 'center' })`);
await sleep(200);
await shot("s2-perm-verify-risk.png");
await clickAt(`${PERM}?.querySelector('[data-perm-risk-confirm]')`);
await waitFor(`${PERM}?.querySelector('[data-perm-apply]')?.disabled === false`, 3000);
await clickAt(`${PERM}?.querySelector('[data-perm-apply]')`);
await waitFor(`!${PERM}`, 4000);
const vw = (await callsOf("orchestration_album_widen")).at(-1);
check("검증 명령 적용 — _widen 하나 · riskConfirmed · next.verify(해시 · 자동 실행 칸 없음)",
  [(await callsOf("orchestration_album_widen")).length, vw?.riskConfirmed, vw?.next?.verify, "commandSha" in (vw?.next?.verify ?? {})],
  [2, true, { command: "npm ci && npm test", timeoutMinutes: 10, keepDirs: [], cacheKeyFiles: [], extraEnvNames: [] }, false]);
// 첫 검증이 섰다 — 서버 보기의 verifyLocked
await ev(`(() => { const d = window.__orch.details['${RUN}']; d.verifyLocked = true; window.__orchBump('${RUN}'); return 1; })()`);
await openPerm();
await waitFor(`${PERM}?.querySelector('[data-perm-verify]')?.dataset.permVerify === 'locked'`, 4000);
vv = (await verifyView()) ?? {};
check("검증 칸 — 첫 검증 뒤 · 읽기 전용 명령 · 한 문장 · 입력 없음 · 자동 병합 켤 수 있음",
  [vv.state, vv.code, vv.locked, vv.input, vv.autoMerge?.[0], /검증\s*검증/.test(vv.text ?? "")], ["locked", "npm ci && npm test", "첫 검증 뒤에는 바꿀 수 없습니다.", null, true, false]);
await ev(`${PERM}?.querySelector('[data-perm-verify]')?.scrollIntoView({ block: 'center' })`);
await sleep(200);
await shot("s2-perm-verify-locked.png");
await clickAt(`${PERM}?.querySelector('[data-perm-cancel]')`);
await waitFor(`!${PERM}`, 3000);

// ── 재생 막대(목업 `pane-compact.html` 장면 5) — 도는 동안만 · 지금 도는 트랙 · ■ 확인 창 · ❚❚ → ▶ · ✕ · 아티스트 · 검토 · 종 → 그 트랙 ──
await waitFor(`document.querySelector('${P(runPane)} [data-track="t2"]')?.dataset.trackMark === 'play'`, 4000);
const BAR = `document.querySelector('${P(runPane)} [data-album-transport]')`;
const barView = () => evj(`(() => { const b = ${BAR}; if (!b) return 'null'; return JSON.stringify({ state: b.dataset.runState,
  now: b.querySelector('[data-orch-now] .name')?.textContent.trim() ?? null, sub: b.querySelector('[data-orch-now] .sub')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
  actions: [...b.querySelectorAll('[data-orch-bar-action]')].map((x) => [x.dataset.orchBarAction, x.disabled]),
  workers: b.querySelector('[data-orch-bar-workers]')?.textContent.trim() ?? null, reviews: b.querySelector('[data-orch-bar-reviews]')?.textContent.trim() ?? null,
  needs: b.querySelector('[data-orch-bar-needs]')?.dataset.orchBarNeeds ?? null, time: !!b.querySelector('[data-orch-bar-time] .fill'),
  bottom: Math.abs(b.getBoundingClientRect().bottom - b.closest('[data-album-pane]').getBoundingClientRect().bottom) < 2 }); })()`);
check("재생 막대 — 리듬바(# 칸) · 둘째 줄 지금 줄 = 턴 기록의 마지막 도구",
  await evj(`(() => { const r = document.querySelector('${P(runPane)} [data-track="t2"]'); return JSON.stringify([!!r?.querySelector('.no [data-eq="playing"]'), r?.dataset.trackMark, r?.querySelector('[data-track-now]')?.textContent.trim() ?? null]); })()`),
  [true, "play", "♪ 파일 편집"]);
check("재생 막대 — 칸 아래 고정 · 지금 도는 트랙 · ■ ❚❚ ✕(프로듀서 쉬면 꺼짐) · 아티스트 1/3 · 검토 0/4 · 종 0 · 시간 막대", await barView(),
  { state: "running", now: "#2 로그 회전 추가", sub: "Claude · 구현 · 파일 편집", actions: [["stop", false], ["pause", false], ["interrupt", true]],
    workers: "아티스트 1/3", reviews: "검토 0/4", needs: "0", time: true, bottom: true });
// (실기 9) 지금 줄에 MCP 도구 원어 — Aynx 도구는 표 · 가사와 같은 낱말 · 남의 MCP 는 'MCP 도구 <도구>' · 모르는 이름만 원어
{
  const nowSub = async (lastTool) => {
    await ev(`(() => { const d = window.__orch.details['${RUN}']; d.attempts.find((x) => x.id === 'a2').turns[0].lastTool = ${JSON.stringify(lastTool)}; window.__orchBump('${RUN}'); return 1; })()`);
    await waitFor(`(${BAR}?.querySelector('[data-orch-now] .sub')?.textContent ?? '').length > 0 && window.__orch.details['${RUN}'].attempts.find((x) => x.id === 'a2').turns[0].lastTool === ${JSON.stringify(lastTool)}`, 3000);
    await sleep(250);
    return evj(`(() => { const b = ${BAR}?.querySelector('[data-orch-now] .sub'); return JSON.stringify([b?.textContent.replace(/\\s+/g, ' ').trim() ?? null, !!b?.querySelector('[data-orch-now-raw]')]); })()`);
  };
  check("재생 막대 지금 줄 — Aynx MCP 원어는 '보고' · Codex 항목 · 남의 MCP · 모르는 이름",
    [await nowSub("mcp__aynx-sessions-dev__report_done"), await nowSub("command_execution"), await nowSub("mcp__github__create_issue"), await nowSub("Skill")],
    [["Claude · 구현 · 보고", false], ["Claude · 구현 · 명령 실행", false], ["Claude · 구현 · github · create_issue", false], ["Claude · 구현 · Skill", true]]);
  await nowSub("Edit src/log.rs");
}
await clickAt(`${BAR}?.querySelector('[data-orch-bar-action="pause"]')`);
await waitFor(`!!${BAR}?.querySelector('[data-orch-bar-action="resume"]')`, 4000);
check("재생 막대 ❚❚ — 사람 op 하나 · ▶ 로 바뀜 · 막대는 남음", [(await callsOf("orchestration_pause")).map((a) => a.runId), (await barView())?.state], [[RUN], "paused"]);
await clickAt(`${BAR}?.querySelector('[data-orch-bar-action="resume"]')`);
await waitFor(`!!${BAR}?.querySelector('[data-orch-bar-action="pause"]')`, 4000);
check("재생 막대 ▶ — 재개 op 하나 · ❚❚ 로 돌아옴", [(await callsOf("orchestration_resume")).map((a) => a.runId), (await barView())?.state], [[RUN], "running"]);
const stops0 = (await callsOf("orchestration_stop")).length;
await clickAt(`${BAR}?.querySelector('[data-orch-bar-action="stop"]')`);
await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000);
check("재생 막대 ■ — 확인 창이 먼저(아직 중지 op 없음)",
  [await ev(`document.querySelector('[data-confirm-dialog]')?.innerText.includes('앨범을 중단할까요?') ?? false`), (await callsOf("orchestration_stop")).length - stops0], [true, 0]);
await ev(`[...document.querySelectorAll('[data-confirm-dialog] .actions button')].find((b) => b.textContent.trim() === '취소')?.click()`);
await waitFor(`!document.querySelector('[data-confirm-dialog]')`, 3000);
check("재생 막대 ■ [취소] — 중지 op 없음 · 앨범 그대로", [(await callsOf("orchestration_stop")).length - stops0, (await barView())?.state], [0, "running"]);
// 사람이 할 일 — 트랙 3 이 권한에 막힘(목업 장면 5 의 ⚠ 앨범 권한 줄) → 종 1 → 누르면 그 트랙
await ev(`(() => { const d = window.__orch.details['${RUN}']; const a2 = d.attempts.find((x) => x.id === 'a2');
  d.attempts.push({ ...JSON.parse(JSON.stringify(a2)), id: 'a3', taskId: 't3', roleName: '고침', state: 'idle', blocked: { need: '네트워크 접근(curl) 필요', at: Date.now() },
    turns: [{ ...a2.turns[0], outcome: 'blocked', lastTool: null }] });
  const t3 = d.tasks.find((x) => x.id === 't3'); t3.state = 'active'; t3.currentAttempt = 'a3'; window.__orchBump('${RUN}'); return 1; })()`);
await waitFor(`${BAR}?.querySelector('[data-orch-bar-needs]')?.dataset.orchBarNeeds === '1'`, 4000);
check("종 1 — 막힌 트랙 줄은 # 칸 ! · 주황 지금 줄 '막힘 · 까닭'",
  await evj(`(() => { const r = document.querySelector('${P(runPane)} [data-track="t3"]'); return JSON.stringify([r?.dataset.trackMark, r?.dataset.tone, r?.querySelector('[data-track-now]')?.textContent.trim() ?? null]); })()`),
  ["need", "warn", "♪ 막힘 · 네트워크 접근(curl) 필요"]);
await parkMouse();
await sleep(300);
await shot("pane-s5-transport.png");
await clickAt(`${BAR}?.querySelector('[data-orch-bar-needs]')`);
await waitFor(`!!document.querySelector('${P(runPane)} [data-pane-track="t3"]')`, 4000);
check("종 누름 — 그 트랙 보기로 · 관문 칸 없음(막힘은 [앨범 권한])",
  [await ev(`!!document.querySelector('${P(runPane)} [data-pane-track="t3"]')`), await ev(`document.querySelector('${P(runPane)} [data-pane-track-go]')?.dataset.paneTrackGo ?? null`)], [true, "permissions"]);
await clickAt(`document.querySelector('${P(runPane)} [data-album-pane-back]')`);
await waitFor(`!!document.querySelector('${P(runPane)} [data-run-tracks]')`, 4000);
await ev(`(() => { const d = window.__orch.details['${RUN}']; d.attempts = d.attempts.filter((x) => x.id !== 'a3'); const t3 = d.tasks.find((x) => x.id === 't3'); t3.state = 'todo'; t3.currentAttempt = null; window.__orchBump('${RUN}'); return 1; })()`);
await waitFor(`${BAR}?.querySelector('[data-orch-bar-needs]')?.dataset.orchBarNeeds === '0'`, 4000);

// ── 한도 까닭(목업 장면 4) — 조율 시간 한도에 닿아 멈추면 머리 상태 줄에 이름과 값 · 평소에는 한도 숫자 없음 ──
check("한도 — 평소 머리에 한도 숫자 없음", await ev(`document.querySelector('${P(runPane)} [data-album-head] .kicker')?.textContent.includes('한도') ?? null`), false);
await ev(`(() => { const d = window.__orch.details['${RUN}']; d.state = 'paused'; d.pauseReason = 'coordination-limit'; window.__orchBump('${RUN}'); return 1; })()`);
await waitFor(`(document.querySelector('${P(runPane)} [data-album-note]')?.textContent ?? '').includes('한도')`, 4000);
check("한도 — 'ALBUM · 멈춤 · 조율 시간 한도(2:00:00)를 다 썼습니다' · 멈춤 띠",
  [await ev(`document.querySelector('${P(runPane)} [data-album-head] .kicker')?.textContent.replace(/\\s+/g, ' ').trim()`), await ev(`document.querySelector('${P(runPane)} [data-run-pause-band]')?.dataset.runPauseBand ?? null`)],
  ["ALBUM · 멈춤 · 조율 시간 한도(2:00:00)를 다 썼습니다", "limit"]);
await parkMouse();
await sleep(300);
await shot("pane-s4-limit.png");

// ── 보류 띠 — [조정](칸 안 조정 보기) · [보류 풀기](사람 op 하나). 걷은 [크게 보기] 대신 칸이 쥔다 ──
await ev(`(() => { const d = window.__orch.details['${RUN}']; d.pauseReason = 'hold'; d.hold = { reason: 'integration-diverged', at: Date.now() }; window.__orchBump('${RUN}'); return 1; })()`);
await waitFor(`!!document.querySelector('${P(runPane)} [data-run-hold="integration-diverged"] [data-run-action="reconcile"]')`, 4000);
await clickAt(`document.querySelector('${P(runPane)} [data-run-hold] [data-run-action="reconcile"]')`);
await waitFor(`!!document.querySelector('${P(runPane)} [data-run-reconcile]')`, 4000);
check("보류(통합 ref 어긋남) — [조정] → 칸 안 조정 보기 · 미리 보기 op 하나 · [보류 풀기] 없음",
  [(await callsOf("orchestration_reconcile_preview")).map((a) => a.runId), await ev(`!!document.querySelector('${P(runPane)} [data-reconcile-revert]')`)], [[RUN], true]);
await ev(`[...document.querySelectorAll('${P(runPane)} [data-run-reconcile] button')].find((b) => b.textContent.trim() === '닫기')?.click()`);
await waitFor(`!document.querySelector('${P(runPane)} [data-run-reconcile]') && !!document.querySelector('${P(runPane)} [data-run-tracks]')`, 4000);
await ev(`(() => { const d = window.__orch.details['${RUN}']; d.hold = { reason: 'persist-failed', at: Date.now() }; window.__orchBump('${RUN}'); return 1; })()`);
await waitFor(`!!document.querySelector('${P(runPane)} [data-run-hold="persist-failed"] [data-run-action="release-hold"]')`, 4000);
await clickAt(`document.querySelector('${P(runPane)} [data-run-action="release-hold"]')`);
await waitFor(`!document.querySelector('${P(runPane)} [data-run-hold]')`, 4000);
check("보류 [보류 풀기] — 사람 op 하나 · 띠 사라짐", (await callsOf("orchestration_release_hold")).map((a) => a.runId), [RUN]);
await ev(`(() => { const d = window.__orch.details['${RUN}']; d.state = 'running'; d.pauseReason = null; window.__orchBump('${RUN}'); return 1; })()`);
await waitFor(`!!${BAR}?.querySelector('[data-orch-bar-action="pause"]') && !document.querySelector('${P(runPane)} [data-album-note]')`, 4000);

// ── [크게 보기] 없음 · 옛 오케스트레이션 탭 저장본은 불러올 때 그 탭만 버린다 ──
check("[크게 보기] · 오케스트레이션 탭 흔적 없음",
  await ev(`!!document.querySelector('[data-album-pane-full], [data-pane-track-go="full"], [data-action="tool:album-board"], [data-orch-pane], [data-tab][data-orch]')`), false);
{
  const TF = importApp("tabs.ts");
  const old = await evj(`(async () => { const t = await ${TF}; const w = await ${TABS}; const tab = w.activeTab(); const one = t.serialize([tab], tab.id);
    const f = { ...one, activeIndex: 1, workspaces: [{ ...one.workspaces[0], orch: { view: 'album', runId: '${RUN}' } }, one.workspaces[0]] };
    const p = t.parseTabFile(JSON.stringify(f)); return JSON.stringify(p ? [p.workspaces.length, p.activeIndex, p.workspaces.some((x) => 'orch' in x)] : null); })()`);
  check("옛 오케스트레이션 탭 저장본 — 그 탭만 버리고 활성 위치를 맞춘다", old, [1, 0, false]);
}

// ── 장면 3 — 칸 안 트랙 보기(`PaneTrack` · 뒤로 → 앨범) · 승인 대기 → 보고 뒤 [수락] · Codex 명령 글은 이스케이프 없이 ──
// 가사는 a2 의 고정 대화(스텁) · 바뀐 파일은 작업 중 목록(worker_activity 의 wip) → 보고 뒤에는 보고 커밋 목록(report_files)
await ev(`(() => { const S = window.__orch; const d = S.details['${RUN}']; const now = Date.now(); const a2 = d.attempts.find((x) => x.id === 'a2');
  a2.conversationId = 'conv-a2'; a2.turns = [{ ...a2.turns[0], n: 2, startedAt: now - 260000 }];
  const it = (role, at, text, tool) => ({ role, text: text ?? null, truncated: false, images: 0, at: now - at, tool: tool ?? null });
  const tl = (name, summary, pending) => ({ name, summary, input: '{}', inputTruncated: false, output: pending ? null : 'ok', outputTruncated: false, error: false });
  S.transcripts = { a2: [it('user', 250000, '[aynx] 로그 회전을 크기 기준으로 넣고 시험을 더해 주세요'), it('tool', 200000, null, tl('Read', 'src/log.rs')),
    it('assistant', 160000, '회전 크기 상한을 설정 값으로 받겠습니다.'), it('tool', 90000, null, tl('Bash', 'cargo test -p log')), it('tool', 12000, null, tl('Edit', 'src/log.rs', true))] };
  S.activity = { a2: { status: 'running', lastGrowthAt: now, recent: { tools: [{ name: 'Edit', summary: 'src/log.rs', pending: true }], lastAt: now - 12000 }, wip: { files: [{ path: 'src/log.rs', status: 'modified', adds: 96, dels: 4, binary: false, uncommitted: true },
    { path: 'src/log/rotate.rs', status: 'added', adds: 58, dels: 0, binary: false, uncommitted: true }, { path: 'tests/rotate.rs', status: 'modified', adds: 11, dels: 2, binary: false, uncommitted: true }], fileCount: 3, truncated: false } } };
  window.__orchBump('${RUN}'); return 1; })()`);
await pushAsk({ id: "ap-5", tool: "commandExecution", shown: String.raw`"C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command "Set-Content -LiteralPath .codex/config.toml -Value 'approval_policy = \"never\"'"`,
  reason: "설정 파일 한 줄을 씁니다", canRemember: false });
await waitFor(`!!document.querySelector('${P(runPane)} [data-worker-approval="ap-5"]')`, 4000);
await waitFor(`(document.querySelector('${P(runPane)} [data-track="t2"] [data-track-now]')?.textContent ?? '').includes('승인 대기')`, 4000);
const rowNowT2 = (await ev(`document.querySelector('${P(runPane)} [data-track="t2"] [data-track-now]')?.textContent.trim()`)).replace(/^♪\s*/, "");
await clickAt(`document.querySelector('${P(runPane)} [data-track="t2"] > .head')`);
await waitFor(`!!document.querySelector('${P(runPane)} [data-pane-track]') && !!document.querySelector('${P(runPane)} [data-album-pane-crumb]')`, 5000);
check("3 트랙 보기 — 같은 칸 안 · 같은 탭(새 탭 없음) · 전용 탭 화면 아님", [await ev(`!!document.querySelector('${P(runPane)} [data-pane-track]')`), (await tabState()).leaves.length,
  await ev(`!!document.querySelector('${P(runPane)} [data-track-player], ${P(runPane)} [data-track-side]')`)], [true, 2, false]);
await waitFor(`document.querySelectorAll('${P(runPane)} [data-pane-track-lines] .ly').length >= 5 && !!document.querySelector('${P(runPane)} [data-pane-track-files]')`, 5000);
const diffBtn = () => evj(`(() => { const b = document.querySelector('${P(runPane)} [data-pane-track-diff]'); return JSON.stringify(b ? [b.disabled, b.title] : null); })()`);
check("3 [변경 보기] — 저장소가 프로젝트 독에 없으면 처음부터 꺼짐 · 까닭 툴팁", await diffBtn(), [true, "프로젝트로 등록한 저장소에서만 변경을 볼 수 있습니다."]);
await ev(`(async () => (await ${importApp("app/project-list.svelte.ts")}).putProjectLocal({ id: 'p-proj', name: 'proj', host: null, path: '${REPO}', shell: null, agent: null, setupScript: '', migration: null, tmux: false, worktreeDir: null }))()`);
await waitFor(`document.querySelector('${P(runPane)} [data-pane-track-diff]')?.disabled === false`, 4000);
check("3 [변경 보기] — 독에 넣으면 켜짐(같은 판정 op) · 툴팁 원래대로", [await diffBtn(), (await callsOf("orchestration_same_dir_index")).at(-1)?.path], [[false, "바뀐 내용을 diff 타일로 엽니다"], REPO]);
// 누른 줄 자리에 마우스가 남으면 툴팁이 제목을 덮는다 — 프로듀서 대화의 빈 자리로 뺀다(왼쪽 끝은 독이 열린다)
await parkMouse();
await sleep(400);
const paneTrack = () => evj(`(() => { const b = document.querySelector('${P(runPane)} [data-pane-track]'); if (!b) return 'null'; const q = (s) => b.querySelector(s);
  const c = q('[data-track-asks] [data-worker-approval]');
  return JSON.stringify({ crumb: q('[data-album-pane-crumb]')?.textContent.replace(/\\s+/g, ' ').trim(), state: q('[data-pane-track-state]')?.dataset.paneTrackState,
    kicker: q('[data-pane-track-state]')?.textContent.trim(), title: q('[data-pane-track-head] .tt')?.textContent.trim(), sub: q('[data-pane-track-sub]')?.textContent.replace(/\\s+/g, ' ').trim(),
    askBelowHead: !!c && !!(q('[data-pane-track-head]').compareDocumentPosition(c) & Node.DOCUMENT_POSITION_FOLLOWING), cmd: c?.querySelector('[data-approval-shown] .cmd-text')?.textContent ?? null,
    filters: !!b.querySelector('[data-pane-track-filters], [data-lyric-filter]'),
    lines: [...b.querySelectorAll('[data-pane-track-lines] .ly')].map((x) => x.querySelector('.tx').textContent.trim()), now: b.querySelector('[data-pane-track-lines] .ly[data-now] .tx')?.textContent.trim() ?? null,
    nowLast: b.querySelector('[data-pane-track-lines] .ly:last-child')?.dataset.now === '1', nowWarn: !!b.querySelector('[data-pane-track-lines] .ly[data-now].warn'),
    nowBold: (() => { const n = b.querySelector('.ly[data-now]'); return n ? Number(getComputedStyle(n).fontWeight) >= 700 : null; })(), nowEq: !!b.querySelector('.ly[data-now] [data-eq]'),
    tips: [...b.querySelectorAll('[data-pane-track-lines] .ly')].map((x) => x.title), json: [...b.querySelectorAll('[title]')].some((x) => /[{}]|"\\w+":/.test(x.title)),
    brief: q('[data-pane-track-brief]') ? { head: q('[data-pane-track-brief] .card-h')?.textContent.replace(/\\s+/g, ' ').trim().replace(/\\d\\d:\\d\\d$/, 'HH:MM'), text: q('[data-pane-track-brief-text]')?.textContent.trim(),
      above: !!(q('[data-pane-track-brief]').compareDocumentPosition(q('[data-pane-track-lines]')) & Node.DOCUMENT_POSITION_FOLLOWING) } : null,
    report: q('[data-pane-track-report]') ? { outcome: q('[data-pane-track-report]').dataset.paneTrackReport, head: q('[data-pane-track-report] .card-h')?.textContent.replace(/\\s+/g, ' ').trim().replace(/\\d\\d:\\d\\d/, 'HH:MM'),
      summary: q('[data-pane-track-report-summary]')?.textContent.trim(), filesIn: !!q('[data-pane-track-report] [data-pane-track-files]') } : null,
    review: q('[data-pane-track-review]') ? [q('[data-pane-track-review]').dataset.paneTrackReview, q('[data-pane-track-review]').textContent.replace(/\\s+/g, ' ').trim()] : null,
    decided: q('[data-pane-track-decided]') ? [q('[data-pane-track-decided]').dataset.paneTrackDecided, q('[data-pane-track-decided]').textContent.trim().replace(/\\d\\d:\\d\\d$/, 'HH:MM')] : null,
    nowPx: (() => { const n = b.querySelector('.ly[data-now]'); return n ? parseFloat(getComputedStyle(n).fontSize) : null; })(),
    files: [...b.querySelectorAll('[data-pane-track-file]')].map((x) => [...x.querySelectorAll('.p, .add, .del')].map((e) => e.textContent.trim()).join(' ')),
    bar: { diff: q('[data-pane-track-diff]')?.disabled, cap: q('[data-pane-track-cap]')?.textContent.trim() ?? null, reject: q('[data-pane-track-reject]')?.disabled, accept: q('[data-pane-track-accept]')?.disabled,
      atBottom: Math.abs(q('[data-pane-track-bar]').getBoundingClientRect().bottom - b.getBoundingClientRect().bottom) < 2 },
    oldCards: !!b.querySelector('[data-artist-stat], [data-track-card], [data-track-attempts]'), raw: /att-|conv-|\\b(reported|running|active|success|Bash|Edit|Read)\\b|—/.test(b.innerText) }); })()`);
const s3a = await paneTrack();
check("3 승인 대기 — 경로 줄 · 머리(TRACK 2 · 승인 대기 · 제목 · 아티스트 · CLI · 턴) · 카드는 머리 아래 · Codex 명령 원문",
  [s3a?.crumb, s3a?.state, s3a?.kicker, s3a?.title, s3a?.sub?.startsWith("구현 · Claude · 턴 2 · "), s3a?.askBelowHead, s3a?.cmd],
  ["로그 회전을 추가하고 README 를 고쳐 줘 트랙 2", "approval", "TRACK 2 · 승인 대기", "로그 회전 추가", true, true,
    String.raw`"C:\Program Files\PowerShell\7\pwsh.exe" -Command "Set-Content -LiteralPath .codex/config.toml -Value 'approval_policy = "never"'"`]);
check("3 가사(목업 pane-v2 장면 5) — 필터 없음 · 지시는 표지만 · 사람 말 줄(도구 원어 · 머리표 없음) · 끝 줄 = 지금 줄(주황 · 굵게)",
  [s3a?.filters, s3a?.lines?.slice(0, -1), s3a?.nowLast, s3a?.nowWarn, s3a?.nowBold],
  [false, ["턴 2 시작", "지시 받음", "파일 읽기 · src/log.rs", "“회전 크기 상한을 설정 값으로 받겠습니다.”", "명령 실행 · cargo test -p log", "파일 편집 · src/log.rs"], true, true, true]);
check("3 가사 끝 줄 = 트랙 표 둘째 줄(같은 낱말) · 승인 대기 · 명령", [s3a?.now, rowNowT2, s3a?.now?.startsWith("승인 대기 · 명령 실행 ")], [rowNowT2, s3a?.now, true]);
check("3 가사 툴팁 — 사람 글 한 줄 · JSON 원문 없음", [s3a?.tips?.slice(0, -1), s3a?.json],
  [["턴 2 시작", "지시 받음", "파일 읽기 · src/log.rs", "“회전 크기 상한을 설정 값으로 받겠습니다.”", "명령 실행 · cargo test -p log", "파일 편집 · src/log.rs"], false]);
check("3 지시 카드 — 머리 아래 · '지시 · 프로듀서 → 구현 · 시각' · 원문(머리표 없음) · 보고 전에는 보고 카드 없음",
  [s3a?.brief, s3a?.report], [{ head: "지시 프로듀서 → 구현 · HH:MM", text: "로그 회전을 크기 기준으로 넣고 시험을 더해 주세요", above: true }, null]);
check("3 바뀐 파일(작업 중) · 아래 단추 줄 — [변경 보기] 켜짐 · 보고 전 [반려] · [수락] 꺼짐 · 안내 글 · 칸 바닥 · 옛 카드 없음 · id · 원어 없음",
  [s3a?.files, s3a?.bar, s3a?.oldCards, s3a?.raw],
  [["src/log.rs +96 −4", "src/log/rotate.rs +58 −0", "tests/rotate.rs +11 −2"], { diff: false, cap: "보고가 오면 누를 수 있습니다", reject: true, accept: true, atBottom: true }, false, false]);
check("3 승인 대기의 지금 줄 — 리듬바 없음 · 글씨 17px(목업 장면 3 보다 크지 않게)", [s3a?.nowEq, s3a?.nowPx], [false, 17]);
await shot("s3-track.png");
await clickAt(`document.querySelector('${P(runPane)} [data-track-asks] [data-worker-approval="ap-5"] [data-approval-decide="deny"]')`);
await waitFor(`!document.querySelector('${P(runPane)} [data-worker-approval="ap-5"]')`, 4000);
check("3 트랙 화면 카드 [거절] — 사람 op 하나 · 상태가 승인 대기에서 풀림",
  [(await callsOf("orchestration_worker_approval_decide")).at(-1)?.decision, await ev(`document.querySelector('${P(runPane)} [data-pane-track-state]')?.dataset.paneTrackState`)], ["deny", "active"]);
await sleep(300);
const s3r = await paneTrack();
check("3 승인이 풀리면 — 끝 줄(진행 중 도구)이 곧 지금 줄 · 리듬바 · 덧붙인 줄 없음", [s3r?.now, s3r?.nowEq, s3r?.lines?.length], ["파일 편집 · src/log.rs", true, 6]);
await shot("s3-track-playing.png");
// 보고가 왔다 — [수락] · [반려] 가 켜지고 바뀐 파일은 보고 커밋 목록
await ev(`(() => { const S = window.__orch; const d = S.details['${RUN}']; const now = Date.now(); const a2 = d.attempts.find((x) => x.id === 'a2');
  a2.state = 'reported'; a2.endedAt = now; a2.turns = [{ ...a2.turns[0], outcome: 'ok', endedAt: now - 2000 }];
  S.transcripts.a2 = S.transcripts.a2.map((x) => x.tool ? { ...x, tool: { ...x.tool, output: 'ok' } } : x);
  d.tasks = d.tasks.map((x) => x.id === 't2' ? { ...x, state: 'reported', version: 2 } : x);
  d.reports = [{ reportId: 'p2', attemptId: 'a2', taskId: 't2', outcome: 'success', summary: '회전을 크기 기준으로 넣고 시험 넷을 더했습니다', commitOid: 'abc2222', baseCommitOid: 'base111',
    dirty: false, changedFiles: ['src/log.rs', 'src/log/rotate.rs', 'tests/rotate.rs', 'README.md'], at: now - 1000, late: false }];
  S.reportFiles = { p2: { taskId: 't2', reportId: 'p2', attemptId: 'a2', base: 'base111', commit: 'abc2222', fileCount: 4, truncated: false, files: [
    { path: 'src/log.rs', status: 'modified', adds: 98, dels: 4, binary: false }, { path: 'src/log/rotate.rs', status: 'added', adds: 58, dels: 0, binary: false },
    { path: 'tests/rotate.rs', status: 'modified', adds: 11, dels: 2, binary: false }, { path: 'README.md', status: 'modified', adds: 3, dels: 1, binary: false }] } };
  d.log.push({ seq: 50, at: now - 1000, actor: 'worker', action: 'worker_reported', target: 'a2', outcome: 'success' });
  d.reviewReports = [{ reviewId: 'rv-1', attemptId: 'a-gone', taskId: 't2', reportId: 'p2', commitOid: 'abc2222', verdict: 'pass', findings: [], summary: '요청한 파일만 바뀜, 시험 넷 통과\\n세부', at: now - 500, state: 'current' }];
  window.__orchBump('${RUN}'); return 1; })()`);
await waitFor(`document.querySelector('${P(runPane)} [data-pane-track-accept]')?.disabled === false && document.querySelectorAll('${P(runPane)} [data-pane-track-file]').length === 4`, 6000);
await parkMouse();
await sleep(400);
const s3b = await paneTrack();
check("3 보고 뒤 — 머리 '보고됨' · 가사는 표지 '보고 · 성공' 뒤 지금 줄(주황 아님) · [수락] · [반려] 켜짐 · 안내 글",
  [s3b?.kicker, s3b?.lines?.at(-2), s3b?.now, s3b?.nowLast, s3b?.nowWarn, s3b?.bar, s3b?.raw],
  ["TRACK 2 · 보고됨", "보고 · 성공", "보고 · 프로듀서가 판정하는 중", true, false, { diff: false, cap: "프로듀서가 판정합니다. 먼저 정해도 됩니다", reject: false, accept: false, atBottom: true }, false]);
check("3 보고 카드 — '보고 · 성공 · 시각 · 커밋' · 요약 전문 · 바뀐 파일 넷이 카드 안 · 검토 한 줄",
  [s3b?.report, s3b?.files?.length, s3b?.review, s3b?.decided],
  [{ outcome: "success", head: "보고 · 성공 HH:MM 커밋 abc2222", summary: "회전을 크기 기준으로 넣고 시험 넷을 더했습니다", filesIn: true }, 4, ["pass", "검토 통과 · 검토자 · 요청한 파일만 바뀜, 시험 넷 통과"], null]);
await shot("s3-track-report.png");
await clickAt(`document.querySelector('${P(runPane)} [data-pane-track-accept]')`);
await waitFor(`window.__calls.some(([c]) => c === 'orchestration_review_task')`, 4000);
check("3 [수락] — 사람 op 하나(그 트랙 · 판의 버전 · accept)", (await callsOf("orchestration_review_task")).map((a) => [a.runId, a.taskId, a.version, a.decision]), [[RUN, "t2", 2, "accept"]]);
await waitFor(`!!document.querySelector('${P(runPane)} [data-pane-track-decided]')`, 4000);
check("3 수락 뒤 — 머리 '수락됨' · 단추 대신 '사람이 수락함 · 시각' · [수락] 없음 · [반려로 뒤집기]", await evj(`(() => { const b = document.querySelector('${P(runPane)} [data-pane-track]');
  const d = b.querySelector('[data-pane-track-decided]');
  return JSON.stringify([b.querySelector('[data-pane-track-state]')?.textContent.trim(), d?.dataset.paneTrackDecided, d?.textContent.trim().replace(/\\d\\d:\\d\\d$/, 'HH:MM'), !!b.querySelector('[data-pane-track-accept]'), b.querySelector('[data-pane-track-reject]')?.textContent.trim()]); })()`),
  ["TRACK 2 · 수락됨", "accepted-human", "사람이 수락함 · HH:MM", false, "반려로 뒤집기"]);
await parkMouse();
await sleep(300);
await shot("s3-track-decided.png");
await clickAt(`document.querySelector('${P(runPane)} [data-album-pane-back]')`);
await waitFor(`!document.querySelector('${P(runPane)} [data-pane-track]') && !!document.querySelector('${P(runPane)} [data-run-tracks]')`, 4000);
check("3 뒤로 → 앨범 판", await ev(`!!document.querySelector('${P(runPane)} [data-run-tracks]')`), true);

// ── 트랙 보기 ⋯(트랙 취소… 확인 창 · 다시 열기) · 시도 고르기(둘 이상일 때만) · 작업 자원 접힌 줄 ──
{
  const TRK = `document.querySelector('${P(runPane)} [data-pane-track="t3"]')`;
  const trk = () => evj(`(() => { const b = ${TRK}; if (!b) return 'null'; return JSON.stringify({ state: b.querySelector('[data-pane-track-state]')?.dataset.paneTrackState ?? null,
    more: !!b.querySelector('[data-pane-track-more]'), attempts: b.querySelector('[data-pane-track-attempts]')?.dataset.paneTrackAttempts ?? null,
    picked: [...b.querySelectorAll('[data-pane-track-attempt][aria-pressed="true"]')].map((x) => x.dataset.paneTrackAttempt),
    res: b.querySelector('[data-pane-track-res]')?.dataset.paneTrackRes ?? null, resSum: b.querySelector('[data-pane-track-res] .res-sum')?.textContent.trim() ?? null,
    chev: (() => { const c = b.querySelector('[data-pane-track-res] .chev'); return c ? getComputedStyle(c).transform !== 'none' : null; })() }); })()`);
  const menuKeys = () => evj(`JSON.stringify([...document.querySelectorAll('button[data-menu-key]')].map((x) => [x.dataset.menuKey, x.textContent.trim()]))`);
  const openMore = async () => { await clickAt(`${TRK}?.querySelector('[data-pane-track-more]')`); await waitFor(`!!document.querySelector('button[data-menu-key]')`, 3000); };
  // 시도 없는 트랙 — ⋯(취소만) · 고르기 카드 · 작업 자원 줄 없음
  await clickAt(`document.querySelector('${P(runPane)} [data-track="t3"] > .head')`);
  await waitFor(`!!${TRK}`, 4000);
  check("트랙 보기 — 시도 없음: ⋯ 있음 · 시도 고르기 없음 · 작업 자원 줄 없음", await trk(),
    { state: "todo", more: true, attempts: null, picked: [], res: null, resSum: null, chev: null });
  // 시도 하나 — 고르기 카드는 여전히 없고 작업 자원은 접힌 줄 하나(브랜치 요약)
  await ev(`(() => { const d = window.__orch.details['${RUN}']; const a2 = d.attempts.find((x) => x.id === 'a2');
    d.attempts.push({ ...JSON.parse(JSON.stringify(a2)), id: 'a3', taskId: 't3', state: 'running', worktree: 'C:/src/proj-wt/a3', branch: 'orch-a3', baseCommit: 'base3333aaaa', endedAt: null,
      turns: [{ ...a2.turns[0], n: 1, outcome: 'running', startedAt: Date.now() - 60000 }] });
    const t3 = d.tasks.find((x) => x.id === 't3'); t3.state = 'active'; t3.currentAttempt = 'a3'; window.__orchBump('${RUN}'); return 1; })()`);
  await waitFor(`${TRK}?.querySelector('[data-pane-track-res]')?.dataset.paneTrackRes === 'closed'`, 4000);
  check("트랙 보기 — 시도 하나: 시도 고르기 없음 · 작업 자원 접힌 줄(브랜치 요약 · 꺾쇠 안 돌아감)", await trk(),
    { state: "active", more: true, attempts: null, picked: [], res: "closed", resSum: "orch-a3", chev: false });
  await clickAt(`${TRK}?.querySelector('[data-pane-track-res-toggle]')`);
  await waitFor(`${TRK}?.querySelector('[data-pane-track-res]')?.dataset.paneTrackRes === 'open'`, 3000);
  await sleep(250);
  check("작업 자원 펼침 — 꺾쇠 돌아감 · 작업 폴더 · 브랜치 · 기준 · 턴 탭 · 시도 정보 탭",
    await evj(`(() => { const b = ${TRK}; const r = b.querySelector('[data-pane-track-res]'); return JSON.stringify([getComputedStyle(r.querySelector('.chev')).transform !== 'none',
      r.querySelector('[data-pane-track-res-toggle]').getAttribute('aria-expanded'), [...r.querySelectorAll('[data-pane-track-res-kv] dt, [data-pane-track-res-kv] dd')].map((x) => x.textContent.trim()),
      [...r.querySelectorAll('[data-track-res-tab]')].map((x) => x.textContent.trim()), r.querySelector('[data-pane-track-turns]')?.dataset.paneTrackTurns ?? null]); })()`),
    [true, "true", ["작업 폴더", "proj-wt/a3", "브랜치", "orch-a3", "기준", "base333"], ["턴 1", "시도 정보"], "1"]);
  await clickAt(`${TRK}?.querySelector('[data-track-res-tab="info"]')`);
  await waitFor(`!!${TRK}?.querySelector('[data-pane-track-res-info]:not([hidden]) [data-attempt-id="a3"]')`, 3000);
  await ev(`${TRK}?.querySelector('[data-pane-track-res]')?.scrollIntoView({ block: 'end' })`);
  await parkMouse();
  await sleep(300);
  await shot("s3-track-res.png");
  // 시도 둘 — 고르기 카드가 서고 지금 시도가 골라져 있다 · 누르면 그 시도로
  await ev(`(() => { const d = window.__orch.details['${RUN}']; const a3 = d.attempts.find((x) => x.id === 'a3'); a3.state = 'stopped'; a3.endedAt = Date.now() - 5000;
    d.attempts.push({ ...JSON.parse(JSON.stringify(a3)), id: 'a4', state: 'running', endedAt: null, worktree: 'C:/src/proj-wt/a4', branch: 'orch-a4', startedAt: Date.now() - 20000,
      turns: [{ ...a3.turns[0], outcome: 'running', startedAt: Date.now() - 20000 }] });
    const t3 = d.tasks.find((x) => x.id === 't3'); t3.currentAttempt = 'a4'; window.__orchBump('${RUN}'); return 1; })()`);
  await waitFor(`${TRK}?.querySelector('[data-pane-track-attempts]')?.dataset.paneTrackAttempts === '2'`, 4000);
  check("시도 둘 — 시도 고르기 카드 · 지금 시도(a4) 골라짐", [(await trk())?.attempts, (await trk())?.picked], ["2", ["a4"]]);
  await clickAt(`${TRK}?.querySelector('[data-pane-track-attempt="a3"]')`);
  await waitFor(`${TRK}?.querySelector('[data-pane-track-attempt="a3"]')?.getAttribute('aria-pressed') === 'true'`, 3000);
  check("시도 고르기 — 누른 시도(a3)로 · 작업 자원 요약도 그 시도", [(await trk())?.picked,
    await ev(`[...(${TRK}?.querySelectorAll('[data-pane-track-res-kv] dd') ?? [])].map((x) => x.textContent.trim()).includes('orch-a3')`)], [["a3"], true]);
  await ev(`${TRK}?.querySelector('[data-pane-track-attempts]')?.scrollIntoView({ block: 'start' })`);
  await parkMouse();
  await sleep(300);
  await shot("s3-track-attempts.png");
  // ⋯ — 도는 트랙은 [트랙 취소…] 만 · 확인 창이 먼저 · [그대로 두기] 면 op 없음
  const sets0 = (await callsOf("orchestration_set_task_state")).length;
  await openMore();
  check("⋯ 메뉴 — 도는 트랙은 [트랙 취소…] 만", await menuKeys(), [["cancel", "트랙 취소…"]]);
  await shot("s3-track-menu.png");
  await clickAt(`document.querySelector('button[data-menu-key="cancel"]')`);
  await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000);
  check("[트랙 취소…] — 확인 창이 먼저(제목 · 트랙 이름 · 아직 op 없음)",
    [await ev(`document.querySelector('[data-confirm-dialog]')?.innerText.includes('이 트랙을 취소할까요?') ?? false`),
      await ev(`document.querySelector('[data-confirm-dialog]')?.innerText.includes('「README 고치기」') ?? false`), (await callsOf("orchestration_set_task_state")).length - sets0], [true, true, 0]);
  await shot("s3-track-cancel-confirm.png");
  await ev(`[...document.querySelectorAll('[data-confirm-dialog] .actions button')].find((b) => b.textContent.trim() === '그대로 두기')?.click()`);
  await waitFor(`!document.querySelector('[data-confirm-dialog]')`, 3000);
  check("[그대로 두기] — op 없음 · 트랙 그대로", [(await callsOf("orchestration_set_task_state")).length - sets0, (await trk())?.state], [0, "active"]);
  await openMore();
  await clickAt(`document.querySelector('button[data-menu-key="cancel"]')`);
  await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000);
  await ev(`[...document.querySelectorAll('[data-confirm-dialog] .actions button')].find((b) => b.textContent.trim() === '트랙 취소')?.click()`);
  await waitFor(`${TRK}?.querySelector('[data-pane-track-state]')?.dataset.paneTrackState === 'cancelled'`, 4000);
  check("[트랙 취소] 확인 — 사람 op 하나(그 트랙 · 판의 버전 · cancelled) · 상태 취소됨",
    [(await callsOf("orchestration_set_task_state")).slice(sets0).map((a) => [a.runId, a.taskId, a.version, a.state]), (await trk())?.state,
      await ev(`${TRK}?.querySelector('[data-pane-track-state]')?.textContent.trim()`)],
    [[[RUN, "t3", 1, "cancelled"]], "cancelled", "TRACK 3 · 취소됨"]);
  await openMore();
  check("⋯ 메뉴 — 취소된 트랙은 [트랙 다시 열기] 만", await menuKeys(), [["reopen", "트랙 다시 열기"]]);
  await clickAt(`document.querySelector('button[data-menu-key="reopen"]')`);
  await waitFor(`${TRK}?.querySelector('[data-pane-track-state]')?.dataset.paneTrackState === 'todo'`, 4000);
  check("[트랙 다시 열기] — 확인 창 없이 사람 op 하나(todo) · 상태 대기",
    [(await callsOf("orchestration_set_task_state")).slice(sets0).map((a) => [a.taskId, a.version, a.state]), await ev(`!!document.querySelector('[data-confirm-dialog]')`), (await trk())?.state],
    [[["t3", 1, "cancelled"], ["t3", 2, "todo"]], false, "todo"]);
  await clickAt(`document.querySelector('${P(runPane)} [data-album-pane-back]')`);
  await waitFor(`!!document.querySelector('${P(runPane)} [data-run-tracks]')`, 4000);
  await ev(`(() => { const d = window.__orch.details['${RUN}']; d.attempts = d.attempts.filter((x) => x.id !== 'a3' && x.id !== 'a4'); const t3 = d.tasks.find((x) => x.id === 't3');
    t3.state = 'todo'; t3.currentAttempt = null; t3.version = 1; window.__orchBump('${RUN}'); return 1; })()`);
  await sleep(300);
}

// ── 칸 닫기 · 다시 열기(프로듀서 머리줄의 진행 단추) ──
const stopsBefore = (await callsOf("orchestration_stop")).length;
await ev(`(async () => (await ${TABS}).closePaneIn(${JSON.stringify(st.id)}, ${JSON.stringify(runPane)}))()`);
await sleep(500);
st = await tabState();
check("칸 닫기 — 칸만 닫힘 · 앨범은 계속(중지 op 없음)", [st.leaves.map((l) => l.kind), (await callsOf("orchestration_stop")).length - stopsBefore], [["producer"], 0]);
await openTileMenu(prodPane);
await clickAt(`(${MENU})?.querySelector('[data-action="tool:album-pane"]')`);
await waitFor(`!!document.querySelector('[data-run-board][data-run-id="${RUN}"]')`, 4000);
st = await tabState();
let runPane2 = st.leaves[1]?.id;
check("⋯ [진행 칸 열기] — 오른쪽에 칸이 다시 선다", st.leaves.map((l) => [l.kind, l.run]), [["producer", RUN], ["run", RUN]]);
// 머리줄의 헤드폰 표지 — 누르면 진행 칸(닫혀 있으면 다시 연다)
await ev(`(async () => (await ${TABS}).closePaneIn(${JSON.stringify(st.id)}, ${JSON.stringify(runPane2)}))()`);
await sleep(400);
await clickAt(`document.querySelector('${P(prodPane)} > [data-pane-head] [data-producer-tile-mark]')`);
await waitFor(`!!document.querySelector('[data-run-board][data-run-id="${RUN}"]')`, 4000);
st = await tabState();
runPane2 = st.leaves[1]?.id;
check("헤드폰 표지 누름 — 진행 칸이 다시 선다 · 포커스는 진행 칸", [st.leaves.map((l) => [l.kind, l.run]), st.focused === runPane2], [[["producer", RUN], ["run", RUN]], true]);

// ── 지난 대화 줄(돌고 있는 앨범) 열기 — 표식 · 진행 칸이 닫혀 있어도 그 프로듀서에 그대로 붙고 진행 칸을 다시 세운다(새 채팅 없음) ──
{
  const CA = importApp("app/convo-albums.svelte.ts");
  await ev(`(() => { const d = window.__orch.details['${RUN}']; d.producerConvs = ['${PCONV}']; d.approvalsPending = 1; window.__orchBump('${RUN}'); return 1; })()`);
  await sleep(900);
  await ev(`(async () => (await ${TABS}).closePaneIn(${JSON.stringify(st.id)}, ${JSON.stringify(runPane2)}))()`);
  await sleep(400);
  const opens0 = (await callsOf("producer_chat_open")).length + (await callsOf("chat_tile_open")).length;
  const rowLive = await evj(`(async () => { const m = await ${CA}; const c = { agent: 'claude', id: '${PCONV}', cwd: '${REPO}', branch: null, title: 'p', titleSource: 'prompt', startedAt: null, updatedAt: Date.now(), model: null, forkedFrom: null, cwdExists: true };
    const a = m.albumConvosOf({ groups: [{ cwd: '${REPO}', exists: true, sessions: [c], more: false }], others: [], othersMore: false }); const row = a.rows.get('${PCONV}');
    if (row) await m.openAlbumRow(c, row); return JSON.stringify(row ?? null); })()`);
  await waitFor(`!!document.querySelector('[data-run-board][data-run-id="${RUN}"]')`, 4000);
  const stLive = await tabState();
  check("지난 대화 줄(돌고 있는 앨범) — 표식 승인 대기 1 · 같은 탭 프로듀서에 붙고 진행 칸이 다시 선다 · 새 채팅 없음",
    [rowLive?.mark, stLive.id === st.id, stLive.leaves.map((l) => [l.kind, l.run]), (await callsOf("producer_chat_open")).length + (await callsOf("chat_tile_open")).length - opens0],
    [{ kind: "approval", n: 1 }, true, [["producer", RUN], ["run", RUN]], 0]);
  runPane2 = stLive.leaves[1]?.id;
  await ev(`(() => { const d = window.__orch.details['${RUN}']; d.approvalsPending = 0; return 1; })()`);
}

// ── 알림 worker-needs-approval → 그 칸의 카드에 포커스 ──
await pushAsk({ id: "ap-4", tool: "Bash", shown: "cargo test -p log", reason: "시험을 돌립니다", canRemember: true });
await waitFor(`!!document.querySelector('${P(runPane2)} [data-worker-approval="ap-4"]')`, 4000);
await ev(`(async () => (await ${TABS}).focusTile(${JSON.stringify(st.id)}, ${JSON.stringify(prodPane)}))()`);
await sleep(300);
await ev(`(async () => (await ${ALBUM}).openApprovalNotice('${RUN}'))()`);
await sleep(300);
// 포커스는 카드 자체 — 첫 단추([한 번 허용])가 아니다(Enter 한 번이 허용이 되지 않게 · `openApprovalNotice`)
check("알림 — 진행 칸으로 · 카드에 포커스(단추 아님)",
  [(await tabState()).focused === runPane2, await ev(`document.activeElement?.closest('[data-worker-approval]')?.dataset.workerApproval ?? null`), await ev(`document.activeElement?.dataset.approvalDecide ?? null`)],
  [true, "ap-4", null]);

// ── 프로듀서 대화의 도구 줄(Claude) — 채팅 타일과 같은 줄 묶기 · 알약 없음 · Aynx 는 서버 한 줄 · 사람 말 · 실패 수 · 도는 동안 한 줄 ──
await ev(`(async () => (await ${SET}).setFoldTools(true))()`);
const TE = (e) => ev(`window.__pcEmit('${PCHAT}', ${JSON.stringify(e)})`);
const PB = `${P(prodPane)} [data-viewer-body]`;
// 묶음 줄 — [이름표, 개수, 무엇을, 실패 수 글]
const foldRows = () => evj(`JSON.stringify([...document.querySelectorAll('${PB} [data-tool-fold="mcp"]')].map((b) => [b.querySelector('.tname')?.textContent.trim(), b.querySelector('.cnt')?.textContent.trim(),
  b.querySelector('.srcs')?.textContent.trim() ?? null, b.querySelector('[data-tool-fold-failed]')?.textContent.trim() ?? null]))`);
// 묶이지 않은 도구 줄 — [도는가, 이름표, 글]
const loneRows = () => evj(`JSON.stringify([...document.querySelectorAll('${PB} [data-item="tool"] .tline')].filter((x) => !x.closest('[data-tool-fold-rows]')).map((x) => [!!x.querySelector('[data-tool-running]'), x.querySelector('.tname')?.textContent.trim() ?? null, x.querySelector('.tsum')?.textContent.trim() ?? null]))`);
const noPills = () => ev(`document.querySelectorAll('${PB} [data-tool-pill], ${PB} [data-item="pills"], ${PB} .pill').length`);
const TOOL_SAY = "앨범을 찾으려고 run ID 로 먼저 조회해 보겠습니다.";
await TE({ t: "turnStarted", turn: "pt1" });
await TE({ t: "text", item: "pm1", text: TOOL_SAY });
await TE({ t: "toolStarted", item: "pu1", name: "mcp__aynx-sessions-dev__get_run", summary: "", input: { runId: "nope" } });
await TE({ t: "toolFinished", item: "pu1", ok: false, output: "[not-found] no run" });
await TE({ t: "toolStarted", item: "pu2", name: "mcp__aynx-sessions-dev__get_run", summary: "", input: { runId: RUN } });
await TE({ t: "toolFinished", item: "pu2", ok: true, output: "{}" });
await TE({ t: "text", item: "pm2", text: "트랙 하나를 만들고 구현에게 맡기겠습니다." });
await TE({ t: "toolStarted", item: "pu3", name: "mcp__aynx-sessions-dev__create_task", summary: "", input: { title: "로그 회전" } });
await TE({ t: "toolFinished", item: "pu3", ok: true, output: "ok" });
await TE({ t: "toolStarted", item: "pu4", name: "mcp__aynx-sessions-dev__spawn_worker", summary: "", input: { role: "a-impl" } });
await TE({ t: "toolFinished", item: "pu4", ok: true, output: "ok" });
await TE({ t: "toolStarted", item: "pu5", name: "mcp__github__list_issues", summary: "", input: {} });
await TE({ t: "toolFinished", item: "pu5", ok: true, output: "[]" });
// 진행 중 트랙이 하나(트랙 3)면 attemptIds 가 없어도 그 번호(실기 4 — 갓 띄운 아티스트는 상세가 아직 모른다)
await ev(`(() => { const d = window.__orch.details['${RUN}']; d.tasks = d.tasks.map((x) => x.id === 't3' ? { ...x, state: 'active' } : x); window.__orchBump('${RUN}'); return 1; })()`);
await sleep(500);
await TE({ t: "toolStarted", item: "pu6", name: "mcp__aynx-sessions-dev__wait_run", summary: "", input: { runId: RUN, until: "reported" } });
await waitFor(`document.querySelectorAll('${PB} [data-tool-fold="mcp"]').length >= 3 && !!document.querySelector('${PB} [data-tool-running]')`, 5000);
await sleep(300);
check("도구 줄(Claude) — 알약 없음", await noPills(), 0);
check("도구 줄(Claude) — Aynx 서버 한 줄 · 사람 말 · 실패 수는 줄 끝 글 · 사용자 MCP 는 서버 이름 · 도구 이름 그대로",
  await foldRows(), [["Aynx", "2", "앨범 조회", "실패 1"], ["Aynx", "2", "트랙 만듦 · 아티스트 띄움", null], ["github", "1", "list_issues", null]]);
check("도구 줄(Claude) — 도는 동안 최근 도구 한 줄(attemptIds 없는 wait_run 도 진행 중 트랙 하나면 그 번호)", await loneRows(), [[true, "Aynx", "트랙 3 을 기다리는 중"]]);
await shot("s2-producer-tools.png");
await clickAt(`document.querySelectorAll('${PB} [data-tool-fold="mcp"]')[1]`);
await waitFor(`!!document.querySelector('${PB} [data-tool-fold-rows]')`, 3000);
check("도구 줄(Claude) — 묶음 줄을 누르면 하나씩 펼쳐진다(사람 말)",
  await evj(`JSON.stringify([...document.querySelectorAll('${PB} [data-tool-fold-rows] [data-item="tool"] .tline')].map((x) => [x.querySelector('.tname')?.textContent.trim(), x.querySelector('[data-tool-said]')?.textContent.trim() ?? null]))`),
  [["Aynx", "트랙 만듦"], ["Aynx", "아티스트 띄움"]]);
await clickAt(`document.querySelectorAll('${PB} [data-tool-fold="mcp"]')[1]`);
// 턴 끝 — 기록에 같은 줄이 실리면 꼬리를 걷고 기록 쪽으로 묶는다
await ev(`(() => { const S = window.__orch; const T = Date.now(); const tl = (name, input, output, error) => ({ role: 'tool', text: null, truncated: false, images: 0, at: T - 100,
    tool: { name, summary: '', input: JSON.stringify(input), inputTruncated: false, output, outputTruncated: false, error } });
  const said = (role, text) => ({ role, text, truncated: false, images: 0, tool: null, at: T - 100 });
  S.tx['${PCONV}'] = [...S.tx['${PCONV}'], said('assistant', ${JSON.stringify(TOOL_SAY)}), tl('mcp__aynx-sessions-dev__get_run', { runId: 'nope' }, '[not-found] no run', true),
    tl('mcp__aynx-sessions-dev__get_run', { runId: '${RUN}' }, '{}', false), said('assistant', '트랙 하나를 만들고 구현에게 맡기겠습니다.'), tl('mcp__aynx-sessions-dev__create_task', {}, 'ok', false),
    tl('mcp__aynx-sessions-dev__spawn_worker', {}, 'ok', false), tl('mcp__github__list_issues', {}, '[]', false), tl('mcp__aynx-sessions-dev__wait_run', { attemptIds: ['a2'] }, 'ready', false), said('assistant', '구현이 보고하면 알려 드리겠습니다.')];
  return 1; })()`);
await TE({ t: "toolFinished", item: "pu6", ok: true, output: "ready" });
await TE({ t: "text", item: "pm3", text: "구현이 보고하면 알려 드리겠습니다." });
await TE({ t: "turnEnded", turn: "pt1", outcome: "ok", message: null });
await waitFor(`!document.querySelector('${PB} [data-tool-running]') && [...document.querySelectorAll('${PB} [data-tool-fold="mcp"] .srcs')].some((x) => x.textContent.includes('기다림'))`, 6000);
await sleep(300);
check("도구 줄(Claude) — 턴 끝 · 기록 쪽도 같은 묶음(기다림은 Aynx 줄에)",
  await foldRows(), [["Aynx", "2", "앨범 조회", "실패 1"], ["Aynx", "3", "트랙 만듦 · 아티스트 띄움 · 기다림", null], ["github", "1", "list_issues", null]]);
// `[ai] fold_tools` 를 끄면 채팅 타일과 같이 묶지 않은 줄 — 알약으로 돌아가지 않는다
await ev(`(async () => (await ${SET}).setFoldTools(false))()`);
await sleep(400);
check("도구 줄(Claude) — 묶기 끔 = 묶지 않은 줄 · 알약 없음 · Aynx 사람 말은 그대로",
  [await ev(`document.querySelectorAll('${PB} [data-tool-fold="mcp"]').length`), await noPills(),
    await evj(`JSON.stringify([...document.querySelectorAll('${PB} [data-item="tool"] .tline')].filter((x) => x.dataset.tool.startsWith('aynx') || x.dataset.tool.startsWith('github')).map((x) => [x.querySelector('.tname')?.textContent.trim(), x.querySelector('.tsum')?.textContent.trim() ?? null]))`)],
  [0, 0, [["Aynx", "앨범 조회"], ["Aynx", "앨범 조회"], ["Aynx", "트랙 만듦"], ["Aynx", "아티스트 띄움"], ["github · list_issues", null], ["Aynx", "기다림"]]]);
await shot("s2-producer-tools-unfolded.png");
await ev(`(async () => (await ${SET}).setFoldTools(true))()`);
await sleep(300);
await shot("s2-producer-tools-done.png");

// ── 장면 4 — 완료 · [병합]. 프로듀서가 마지막 턴을 마치는 동안은 서버가 대화를 쥔다(holdConv) — 띠 · 단추 없이 기다린다 ──
await ev(`(window.__orch.holdConv = true, 1)`);
await ev(`(() => { const d = window.__orch.details['${RUN}']; const now = Date.now();
  d.workerApprovals.forEach((a) => { if (a.state === 'pending') { a.state = 'expired'; } });
  d.state = 'done'; d.endedAt = now; d.coordinatorAttached = false;
  d.tasks = d.tasks.map((x) => ({ ...x, state: 'accepted', currentAttempt: x.currentAttempt ?? 'a3' }));
  d.attempts = [...d.attempts.map((a) => ({ ...a, state: 'reported', endedAt: now - 1000, turns: [] })), { ...d.attempts[1], id: 'a3', taskId: 't3', state: 'reported', endedAt: now - 1000, turns: [] }];
  d.accepted = d.tasks.map((x) => ({ taskId: x.id, attemptId: x.currentAttempt, reportId: 'p-' + x.id, commitOid: 'c0ffee1234', reviewer: 'coordinator', verification: null, acceptedAt: now - 2000, integrationCommit: 'abc1234def' }));
  d.integration = { workRef: 'refs/aynx/orch/tile/int', exportBranch: 'orch-tile-int', baseCommit: '1234567890', baseBranch: 'main', expectedHead: 'abc1234def', exportedHead: 'abc1234def' };
  d.lastVerify = { t3: { jobId: 'j3', verifyId: 'v3', candidate: 'abc1234def', outcome: 'pass', durationMs: 161000, outBytes: 0, hermetic: true, approvedBy: 'human', at: now - 3000 } };
  const s = d.log.length; d.log.push({ seq: 100 + s, at: now - 9000, actor: 'human', action: 'task_accepted', target: 't3', outcome: 'human' },
    { seq: 101 + s, at: now - 3000, actor: 'server', action: 'verify_finished', target: 't3', outcome: 'pass' }, { seq: 102 + s, at: now - 1000, actor: 'server', action: 'run_done', outcome: 'done' });
  window.__orchBump('${RUN}'); return 1; })()`);
await waitFor(`!!document.querySelector('${P(runPane2)} [data-run-action="merge"]') && [...document.querySelectorAll('${P(prodPane)} [data-album-mark]')].some((x) => x.textContent.includes('앨범 완료'))`, 8000);
await sleep(1500);
check("4 완료 — 칸에 ▶| · 프로듀서에 '앨범 완료' 알약 · 대화를 쥔 동안은 자리 그대로(바꾸기를 다시 부른다)",
  [await ev(`!!document.querySelector('${P(runPane2)} [data-run-action="merge"]')`), await ev(`[...document.querySelectorAll('${P(prodPane)} [data-album-mark]')].some((x) => x.textContent.includes('앨범 완료'))`),
    (await tabState()).leaves.map((l) => l.kind), (await callsOf("chat_tile_open")).filter((a) => a.mode?.conv === PCONV).length > 0],
  [true, true, ["producer", "run"], true]);
check("4 끝난 앨범 — 모드 칩은 못 누름", await ev(`${MODE}?.disabled ?? null`), true);
check("4 끝 알림 없음 — [이어 가기] 띠 · 단추 · 끝남 카드 · 배너 · 수명 안내 · 알림 없음",
  await evj(`(() => { const b = document.querySelector('${P(prodPane)}'); return JSON.stringify([b.querySelectorAll('[data-producer-back], [data-producer-back-btn]').length,
    b.querySelectorAll('[data-producer-exited], [data-producer-gone]').length, b.innerText.includes('기록만 남습니다'), !!b.querySelector('[data-producer-closed-foot], [data-producer-readonly-foot]'),
    !!b.querySelector('[data-producer-lifetime]'), b.innerText.includes('이어 가기')]); })()`),
  [0, 0, false, false, false, false]);
check("4 턴을 마치는 사이 입력 칸 — 모양 그대로 · 잠시 꺼짐 · 기다림 자리 글(사람이 누를 것 없음)",
  await evj(`(() => { const c = ${COMPOSER}; const i = c?.querySelector('[data-flip-input]');
    return JSON.stringify([!!c?.querySelector('[data-album-mode-chip]'), !!c?.querySelector('[data-chat-model-chip]'), i?.disabled, i?.placeholder]); })()`),
  [true, true, true, "앨범이 끝났습니다. 프로듀서의 말이 끝나면 여기서 이어 씁니다"]);
check("4 대화를 쥔 동안 알림 없음", (await toasts()).filter((x) => x.includes("열지 못했습니다")), []);
await openTileMenu(prodPane);
check("4 ⋯ 메뉴 — 끝내기 · 이어 가기 · 크게 보기 줄 없음", await toolRows(), [["tool:album-pane", "진행 칸 열기"]]);
// ⋯ 단추를 다시 누르면 닫힌다(토글)
await clickAt(`document.querySelector('${P(prodPane)} > [data-pane-head] [data-tile-menu-btn]')`);
check("4 ⋯ 메뉴 닫힘", await waitFor(`!(${MENU})?.querySelector('[data-action^="tool:"]')`, 3000), true);
await parkMouse();
const doneBar = () => evj(`(() => { const b = document.querySelector('${P(runPane2)} [data-album-transport]'); if (!b) return 'null'; const m = b.querySelector('[data-run-action="merge"]');
  return JSON.stringify({ phase: b.dataset.barPhase, state: b.querySelector('[data-bar-done]')?.dataset.barDone ?? null, left: b.querySelector('[data-bar-done] .name')?.textContent.trim() ?? null,
    sub: b.querySelector('[data-bar-done] .sub')?.textContent.trim() ?? null, actions: [...b.querySelectorAll('[data-orch-bar-action]')].map((x) => [x.dataset.orchBarAction, x.disabled]),
    merge: m ? [m.getAttribute('aria-label'), m.title, m.classList.contains('glow'), !!m.querySelector('svg')] : null,
    rt: [...b.querySelectorAll('.rt > *')].map((x) => x.dataset.orchBarWorkers !== undefined ? 'workers' : x.dataset.orchBarReviews !== undefined ? 'reviews' : x.dataset.orchBarNeeds !== undefined ? 'bell' : '?'),
    bell: [b.querySelector('[data-orch-bar-needs]')?.dataset.orchBarNeeds, b.querySelector('[data-orch-bar-needs]')?.getAttribute('aria-disabled')], still: !!b.querySelector('[data-orch-bar-time].still') }); })()`);
check("4 진행 칸(목업 pane-v2 장면 4) — 머리 완료 · # 칸 모두 ✓ · 검증 줄 · 병합 카드 없음 · 칩 줄 걷힘 · 재생 막대 남음",
  await evj(`(() => { const b = document.querySelector('${P(runPane2)}'); return JSON.stringify([!!b.querySelector('[data-album-head] .kicker.ok'),
    [...b.querySelectorAll('[data-track]')].map((x) => x.dataset.trackMark), b.querySelector('[data-album-pane-verify]')?.dataset.albumPaneVerify ?? null,
    !!b.querySelector('[data-merge-row], [data-run-integration], div.merge, .btn-merge'), !b.querySelector('[data-album-inherit]'), !!b.querySelector('[data-album-transport]')]); })()`),
  [true, ["done", "done", "done"], "pass", false, true, true]);
check("4 완료 막대 — 왼쪽 '앨범 완료 · main에 병합할 차례' · ■ ✕ 꺼짐 · 가운데 ▶|(main에 병합 · 강조) · 아티스트 · 검토 · 종(흐림) · 시간 회색", await doneBar(),
  { phase: "done", state: "ready", left: "앨범 완료 · main에 병합할 차례", sub: "병합 커밋 하나 · push 안 함", actions: [["stop", true], ["merge", false], ["interrupt", true]],
    merge: ["main에 병합", "main에 병합", true, true], rt: ["workers", "reviews", "bell"], bell: ["0", "true"], still: true });
await shot("s4-done.png");
{
  // (실기 9) 517px 칸에서 "앨범 완료 · main에 병…" 로 잘렸다 — 막대를 그 폭으로 좁혀 둘째 줄로 내려가는지 본다
  const fit = await evj(`(() => { const b = document.querySelector('${P(runPane2)} [data-album-transport]'); b.dataset.harnessWidth = b.style.width; b.style.boxSizing = 'border-box'; b.style.width = '517px';
    const n = b.querySelector('[data-bar-done] .name'); const sub = b.querySelector('[data-bar-done] .sub'); const cut = (el) => { const box = el.getBoundingClientRect(); const rg = document.createRange(); rg.selectNodeContents(el); return el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1 || [...rg.getClientRects()].some((q) => q.right > box.right + 1 || q.bottom > box.bottom + 1); }; const ctl = b.querySelector('.ctl').getBoundingClientRect(); const r = n.getBoundingClientRect();
    return JSON.stringify({ w: Math.round(b.getBoundingClientRect().width), name: n.textContent.trim(), clipped: cut(n),
      subClipped: cut(sub), sub: sub.textContent.trim(), overlap: r.right > ctl.left - 1 || sub.getBoundingClientRect().right > ctl.left - 1, lines: Math.round(r.height / parseFloat(getComputedStyle(n).lineHeight)) }); })()`);
  await sleep(200);
  await shot("s4-done-517.png");
  check("4 완료 막대 517px — 제목 · 둘째 줄 안 잘림 · 가운데 단추와 안 겹침", fit,
    { w: 517, name: "앨범 완료 · main에 병합할 차례", clipped: false, subClipped: false, sub: "병합 커밋 하나 · push 안 함", overlap: false, lines: 2 });
  await ev(`(() => { const b = document.querySelector('${P(runPane2)} [data-album-transport]'); b.style.width = b.dataset.harnessWidth ?? ''; b.style.boxSizing = ''; delete b.dataset.harnessWidth; return 1; })()`);
}
// 머리 ⋯ — 변경 보기 · 브랜치로 내보내기 · (구분선) · 앨범 버리기…(칸 머리줄 ⋯ 와 같은 셋)
await clickAt(`document.querySelector('${P(runPane2)} [data-album-head] [data-album-more]')`);
await waitFor(`!!document.querySelector('button[data-menu-key="discard"]')`, 3000);
check("4 머리 ⋯ — 세 항목 · 저장소가 독에 있으면 [변경 보기] 켜짐 · 내보낸 머리 그대로면 [브랜치로 내보내기] 꺼짐",
  await evj(`JSON.stringify([...document.querySelectorAll('button[data-menu-key]')].map((b) => [b.dataset.menuKey, b.textContent.trim(), b.disabled]))`),
  [["diff", "변경 보기", false], ["export", "브랜치로 내보내기", true], ["discard", "앨범 버리기…", false]]);
await sleep(200);
await shot("pane-s2-done-menu.png");
await clickAt(`document.querySelector('${P(runPane2)} [data-album-head] [data-album-more]')`);
await waitFor(`!document.querySelector('button[data-menu-key="discard"]')`, 3000);

// ── [병합] 확인 창 — 앨범이 AI 설정 파일을 바꿨으면 경고 줄 하나(파일 목록 · 병합은 막지 않음) ──
await ev(`(window.__orch.agentConfig = ['.claude/settings.json', 'AGENTS.md'], 1)`);
await clickAt(`document.querySelector('${P(runPane2)} [data-run-action="merge"]')`);
await waitFor(`document.querySelector('[data-merge-dialog]')?.dataset.mergeState === 'ready' && !!document.querySelector('[data-merge-check="agent-config"]')`, 5000);
check("병합 확인 — 설정 파일 줄(경고 표지 · 문장 · 파일 목록) · [병합] 은 그대로 누를 수 있음",
  await evj(`(() => { const r = document.querySelector('[data-merge-check="agent-config"]'); return JSON.stringify([r.classList.contains('warn'), r.querySelector('i')?.textContent, r.querySelector('span')?.firstChild?.textContent.trim(), r.querySelector('small')?.textContent.trim(),
    !!document.querySelector('[data-merge-dialog] [data-merge-ok]:not([disabled])')]); })()`),
  [true, "!", "AI 설정 파일 2개를 바꿨습니다. 병합하면 이 저장소에서 여는 AI 타일이 이 설정을 읽습니다.", ".claude/settings.json, AGENTS.md", true]);
await sleep(200);
await shot("s4-merge-agent-config.png");
await ev(`document.querySelector('[data-merge-dialog]').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))`);
await waitFor(`!document.querySelector('[data-merge-dialog]')`, 3000);
check("병합 확인 — Esc 로 닫힘 · 병합 op 없음", (await callsOf("orchestration_merge")).length, 0);

// ── 병합 확인의 정리 줄(목업 장면 2 왼쪽) — 기본 켬 · 통합된 작업 폴더 · 트랙 브랜치 수 · 잠긴 폴더는 남아도 병합은 성공 ──
await ev(`(() => { const S = window.__orch; S.agentConfig = [];
  const w = (id) => ({ path: 'C:/src/proj-wt/' + id, attemptId: id, taskId: 't', taskTitle: id, taskState: 'accepted', branch: 'orch-' + id, exists: true, inUse: false, dirty: false, integrated: true, eligible: true, defaultChecked: true });
  S.cleanPreview = { '${RUN}': { runId: '${RUN}', state: 'done', worktrees: [w('a1'), w('a2'), { ...w('a3'), inUse: true, eligible: false, defaultChecked: false, blocker: 'in-use' }], refs: [], tempPending: [] } };
  S.mergeKept = 1; return 1; })()`);
await clickAt(`document.querySelector('${P(runPane2)} [data-run-action="merge"]')`);
await waitFor(`document.querySelector('[data-merge-dialog]')?.dataset.mergeState === 'ready' && !!document.querySelector('[data-merge-cleanup]')`, 5000);
check("병합 확인 정리 줄 — 기본 켬 · 작업 폴더 3 · 트랙 브랜치 3 · 복구용 기록은 남긴다는 덧줄",
  await evj(`(() => { const r = document.querySelector('[data-merge-cleanup]'); return JSON.stringify([r.querySelector('[data-merge-cleanup-check]').checked, r.querySelector('b')?.textContent.trim(), r.querySelector('small')?.textContent.trim()]); })()`),
  [true, "병합한 뒤 작업 폴더 3 · 트랙 브랜치 3 지우기", "결과는 main에 남습니다. 복구용 기록은 남깁니다."]);
await sleep(200);
await shot("s4-merge-cleanup.png");
await clickAt(`document.querySelector('[data-merge-dialog] [data-merge-ok]')`);
await waitFor(`[...document.querySelectorAll('.toasts .toast')].some((x) => x.textContent.includes('사용 중이라 남았습니다'))`, 5000);
check("병합 + 정리 — 병합 op 하나(cleanup 켬) · 창 닫힘 · 남은 폴더 문구",
  [(await callsOf("orchestration_merge")).map((a) => a.cleanup), await ev(`!document.querySelector('[data-merge-dialog]')`), (await toasts()).some((x) => x.includes("병합했습니다. 작업 폴더 1개는 사용 중이라 남았습니다."))],
  [[true], true, true]);
await waitFor(`document.querySelector('${P(runPane2)} [data-bar-done]')?.dataset.barDone === 'merged'`, 4000);
const merged = await doneBar();
check("병합 뒤 막대 — 왼쪽 'main에 병합함' · 커밋 · ▶| 꺼짐", [merged?.state, merged?.left, merged?.sub, merged?.actions],
  ["merged", "main에 병합함", "커밋 feed123 · push는 직접 해 주세요", [["stop", true], ["merge", true], ["interrupt", true]]]);
await parkMouse();
await sleep(300);
await shot("s4-merged-bar.png");

// ── 앨범 뒤 채팅(Claude) — 프로듀서가 대화를 놓으면(프로세스 끝) 같은 자리가 저절로 채팅 타일(resume + 저장소 폴더) ──
check("앨범 뒤 — 프로듀서 대화 id 를 잎이 안다 · 아직 프로듀서 자리", [(await tabState()).leaves[0]?.conv, (await tabState()).leaves[0]?.kind], [PCONV, "producer"]);
// 그 CLI 의 마지막 고르기가 더 넓어도(Auto) 앨범 뒤 채팅은 프로듀서의 값을 잇는다
await ev(`(window.__ctLast = { claude: { model: 'claude-opus-9', effort: 'max', permMode: 'auto' } }, 1)`);
const prodSpec = await evj(`(async () => { const m = await ${TABS}; const t = m.activeTab(); const walk = (n) => n.type === 'leaf' ? [n.pane] : [...walk(n.a), ...walk(n.b)];
  const p = walk(t.root).find((x) => x.kind === 'producer')?.producer; return JSON.stringify(p ? { model: p.model, effort: p.effort, permMode: p.permMode ?? null } : null); })()`);
// 프로듀서 구간의 깨움(서버 문장 · seq · id 가 든 사람 말) · 수락 — 돌아온 채팅 타일도 프로듀서 꼴로 그려야 한다
const WAKE_RAW = `[Aynx app notice — not from the person] Album ${RUN} (gen 1) changed after seq 8: task t2 reported success.`;
await ev(`(() => { const S = window.__orch; const d = S.details['${RUN}']; const T = d.endedAt - 100;
  d.wakes = [{ wakeId: 'wake-c1', chat: '${PCHAT}', sha: 's-wake-c1', fromSeq: 8, toSeq: 9, at: T - 300, items: [{ what: 'reported-success', taskId: 't2', attemptId: 'a2' }] }];
  S.tx['${PCONV}'] = [...S.tx['${PCONV}'], { role: 'user', text: ${JSON.stringify(WAKE_RAW)}, truncated: false, images: 0, tool: null, at: T - 250, wake: { runId: '${RUN}', gen: 1, fromSeq: 8, sha: 's-wake-c1' } },
    { role: 'tool', text: null, truncated: false, images: 0, at: T - 200, tool: { name: 'mcp__aynx-sessions-dev__update_task', summary: '', input: JSON.stringify({ taskId: 't2', version: 2, state: 'accepted' }), inputTruncated: false, output: 'ok', outputTruncated: false, error: false } },
    { role: 'tool', text: null, truncated: false, images: 0, at: T - 190, tool: { name: 'mcp__aynx-sessions-dev__list_sessions', summary: '', input: '{}', inputTruncated: false, output: '[]', outputTruncated: false, error: false } },
    { role: 'assistant', text: '트랙 2 를 수락하고 앨범을 마쳤습니다.', truncated: false, images: 0, tool: null, at: T - 150 }];
  window.__orchBump('${RUN}'); return 1; })()`);
// 프로듀서 턴 끝의 기록 다시 읽기가 도는 사이 바뀐다 — 사라진 잎의 읽기가 돌아와도 Svelte 경고가 없어야 한다(실기 4 의 derived_inert)
await ev(`(window.__orch.txDelay = 1200, 1)`);
await TE({ t: "turnStarted", turn: "pt9" });
await TE({ t: "turnEnded", turn: "pt9", outcome: "ok", message: null });
await sleep(400);
const openN = (await callsOf("chat_tile_open")).length;
// 서버가 프로듀서 프로세스를 거둔다 — 대화를 놓고 끝남 사건(사람이 누르는 것 없음)
await ev(`(window.__orch.holdConv = false, 1)`);
await TE({ t: "exited", code: 0, reason: "exit", why: "album-ended" });
await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 6000);
await sleep(1500);
await ev(`(window.__orch.txDelay = 0, 1)`);
await sleep(500);
const reopen = (await callsOf("chat_tile_open")).slice(openN).pop();
st = await tabState();
check("앨범 뒤(Claude) — 저절로 chat_tile_open(cli = 프로듀서 CLI · resume · 저장소 폴더) · 같은 자리 · 같은 탭 · 진행 칸 그대로",
  [reopen?.cli, reopen?.mode?.kind, reopen?.mode?.conv, reopen?.mode?.cwd, st.leaves.map((l) => l.kind), st.leaves[0]?.key === before.leaves[0]?.key],
  ["claude", "resume", PCONV, REPO, ["chat", "run"], true]);
check("앨범 뒤(Claude) — 모델 · 강도 · 권한 모드는 프로듀서 명세 그대로(마지막 고르기 Auto 안 씀)",
  [reopen?.model ?? "", reopen?.effort ?? "", reopen?.permMode ?? null, await ev(`(async () => { const m = await ${TABS}; const t = m.activeTab(); const walk = (n) => n.type === 'leaf' ? [n.pane] : [...walk(n.a), ...walk(n.b)]; return walk(t.root).find((x) => x.kind === 'chat')?.chat?.permMode ?? null; })()`)],
  [prodSpec?.model ?? "", prodSpec?.effort ?? "", prodSpec?.permMode ?? null, prodSpec?.permMode ?? null]);
await ev(`(window.__ctLast = null, 1)`);
// 돌아온 채팅 타일 — 프로듀서 대화 위에 출발 대화를 잇는다(사슬은 명세 `history`)
const backPane = st.leaves[0]?.id;
const leafChat = (pane) => evj(`(async () => { const m = await ${TABS}; for (const t of m.residentWindowTabs()) { const stack = [t.root]; while (stack.length) { const x = stack.pop();
  if (x.type === 'leaf') { if (x.pane.id === ${JSON.stringify(pane)}) return JSON.stringify(x.pane.chat ?? null); } else stack.push(x.a, x.b); } } return 'null'; })()`);
// 화면 글의 차례 — 찾지 못한 글은 -1
const orderIn = (pane, texts) => evj(`(() => { const s = document.querySelector('${P("__ID__")}'.replace('__ID__', ${JSON.stringify(pane)}))?.innerText ?? ''; return JSON.stringify(${JSON.stringify(texts)}.map((x) => s.indexOf(x))); })()`);
const ascending = (xs) => xs.every((x, i) => x >= 0 && (i === 0 || x > xs[i - 1]));
await waitFor(`(document.querySelector('${P(backPane)}')?.innerText ?? '').includes(${JSON.stringify(SRC_SAY)})`, 5000);
check("앨범 뒤(Claude) — 사슬 [프로듀서 대화, 출발 대화] · 화면은 출발 대화 위 · 프로듀서 대화 아래",
  [(await leafChat(backPane))?.history, ascending(await orderIn(backPane, [SRC_SAY, "앨범을 열었습니다"]))], [[PCONV, SRC_CONV], true]);
// 돌아온 채팅 타일의 프로듀서 구간 — 깨움 알약 · Aynx 사람 말 줄 · 표지 둘(원어 · seq · id 없음)
const segView = (pane) => evj(`(() => { const b = document.querySelector('${P("__ID__")} [data-viewer-body]'.replace('__ID__', ${JSON.stringify(pane)})); const tx = b?.innerText ?? '';
  return JSON.stringify({ wake: [...b.querySelectorAll('[data-item="wake"]')].map((x) => x.textContent.trim()), marks: [...b.querySelectorAll('[data-album-mark]')].map((x) => x.dataset.albumMark),
    folds: [...b.querySelectorAll('[data-tool-fold="mcp"]')].map((x) => [x.querySelector('.tname')?.textContent.trim(), x.querySelector('.srcs')?.textContent.trim() ?? null]),
    raw: ['[Aynx app notice', 'aynx-sessions', 'call_mcp_tool', 'seq 8'].filter((w) => tx.includes(w)) }); })()`);
await waitFor(`!!document.querySelector('${P(backPane)} [data-album-mark="album-end"]') && !!document.querySelector('${P(backPane)} [data-item="wake"]')`, 6000);
await sleep(300);
check("앨범 뒤(Claude) — 프로듀서 구간: 깨움 알약(트랙 번호 사람 말) · Aynx 사람 말 줄(수락 · 세션 목록) · 표지 둘 · 원어 없음",
  await segView(backPane),
  { wake: ["Aynx 가 프로듀서를 깨움 · 트랙 2 보고"], marks: ["album-start", "album-end"],
    folds: [["Aynx", "앨범 조회"], ["Aynx", "트랙 만듦 · 아티스트 띄움 · 기다림"], ["github", "list_issues"], ["Aynx", "트랙 수락 · 세션 목록"]], raw: [] });
check("앨범 뒤(Claude) — 차례: 출발 대화 · 앨범 시작 · 프로듀서 대화 · 깨움 · 앨범 완료",
  ascending(await orderIn(backPane, [SRC_SAY, "앨범 시작", "앨범을 열었습니다", "Aynx 가 프로듀서를 깨움", "트랙 2 를 수락하고", "앨범 완료"])), true);
await shot("s5-back-to-chat.png");
// 끝 표지 — 완료 · 버림(버림은 맥박 요약을 따라 뒤늦게도 바뀐다). 앨범 뒤 채팅은 끝난 상세를 한 번만 읽으므로 중단 표지는 run-state.test 의 albumEndKind 가 고정한다
const endMark = () => evj(`(() => { const m = document.querySelector('${P("__ID__")} [data-album-mark="album-end"]'.replace('__ID__', ${JSON.stringify(backPane)})); return JSON.stringify([m?.dataset.albumEnd ?? null, m?.querySelector('b')?.textContent.trim() ?? null]); })()`);
const setEnd = (state, discarded) => ev(`(() => { const d = window.__orch.details['${RUN}']; d.state = '${state}'; d.discarded = ${discarded}; window.__orchBump('${RUN}'); return 1; })()`);
const endMarks = [await endMark()];
await setEnd("done", true);
await waitFor(`document.querySelector('${P(backPane)} [data-album-mark="album-end"]')?.dataset.albumEnd === 'discarded'`, 5000);
endMarks.push(await endMark());
await shot("s5-mark-discarded.png");
await setEnd("done", false);
await waitFor(`document.querySelector('${P(backPane)} [data-album-mark="album-end"]')?.dataset.albumEnd === 'done'`, 5000);
endMarks.push(await endMark());
check("끝 표지 — 완료 · 버림 · 되돌리면 완료", endMarks, [["done", "앨범 완료"], ["discarded", "앨범 버림"], ["done", "앨범 완료"]]);
check("앨범 뒤(Claude) — 끝난 진행 칸이 곁에 남아도 탭 이름은 채팅 타일 이름 그대로", [(await looks(backPane, st.id)).tabTitle, st.leaves.map((l) => l.kind)], [looksBefore.tabTitle, ["chat", "run"]]);
// 일반 채팅 그대로 — 헤드폰 표지 없음 · 입력 칸 켜짐 · 앨범 구간은 명세에 남음 · 진행 칸 그대로
const afterAlbumView = (pane) => evj(`(() => { const b = document.querySelector('${P("__ID__")}'.replace('__ID__', ${JSON.stringify(pane)})); const i = b?.querySelector('[data-flip-input]');
  return JSON.stringify([!!b?.querySelector('[data-producer-tile-mark]'), !!b?.querySelector('[data-producer-leaf]'), i?.disabled ?? null, b?.querySelectorAll('[data-producer-back], [data-producer-back-btn]').length ?? -1]); })()`);
check("앨범 뒤(Claude) — 헤드폰 없음 · 프로듀서 잎 아님 · 입력 칸 켜짐 · 띠 · 단추 없음", await afterAlbumView(backPane), [false, false, false, 0]);
check("앨범 뒤(Claude) — 앨범 구간(runId · 프로듀서 대화) 명세에 남음 · 진행 칸 곁에", [(await leafChat(backPane))?.albums?.map((a) => [a.runId, a.conv]), st.leaves.map((l) => [l.kind, l.run])],
  [[[RUN, PCONV]], [["chat", null], ["run", RUN]]]);
await shot("s4-after-album.png");
// 첫 말 — 새 열기 없이 그 항목에 보낸다(서버가 resume 으로 띄운다 · 채팅 타일의 지연 시작 길)
const backChatId = (await leafChat(backPane))?.chatId;
const sendN = (await callsOf("chat_tile_send")).length;
const openN2 = (await callsOf("chat_tile_open")).length;
await clickAt(`document.querySelector('${P(backPane)} [data-flip-input]')`);
await send("Input.insertText", { text: "이어서 README 도 고쳐 줘" });
await sleep(200);
await press("Enter");
await waitFor(`window.__calls.filter(([c]) => c === 'chat_tile_send').length > ${sendN}`, 4000);
check("앨범 뒤(Claude) 첫 말 — 그 항목(resume 으로 연)에 보냄 · 새 열기 없음",
  [(await callsOf("chat_tile_send")).slice(sendN).map((a) => [a.chat === backChatId, a.text]), (await callsOf("chat_tile_open")).length - openN2],
  [[[true, "이어서 README 도 고쳐 줘"]], 0]);

// ── agy 프로듀서 — 기록에 시각이 없다. 표지는 앞 대화 끝 뒤 · 마지막 줄 뒤 · 앨범 뒤 채팅은 갈라 오고 사슬을 잇는다 ──
// 끝난 앨범의 프로듀서 잎이다 — 서버가 대화를 쥔 동안(holdConv)은 프로듀서 자리로 남는다
await ev(`(window.__orch.holdConv = true, 1)`);
const AGY_PCHAT = "pc-agy00000-4b5a-4697-8877-aabbccddeeff";
const PCONV2 = "0a000000-0000-4000-8000-0000000000c2";
const SRC_AGY = "0a000000-0000-4000-8000-0000000000c1";
const NEWCONV = "0a000000-0000-4000-8000-0000000000c3";
const AGY_SRC_SAY = "agy 앞 대화의 첫 질문입니다";
const AGY_P_SAY = "agy 프로듀서가 트랙을 나눴습니다";
const AGY_NEW_SAY = "돌아온 뒤 새 턴의 답입니다";
await ev(`(() => { const S = window.__orch; const said = (role, text) => ({ role, text, truncated: false, images: 0, tool: null, at: null });
  S.pc.chats['${AGY_PCHAT}'] = { cli: 'agy', model: '', effort: null, repo: '${REPO}', conv: '${PCONV2}', from: '${SRC_AGY}' };
  S.tx['${SRC_AGY}'] = [said('user', '${AGY_SRC_SAY}'), said('assistant', '앞 대화의 답입니다')];
  const call = (tool, error) => ({ role: 'tool', text: null, truncated: false, images: 0, at: null, tool: { name: 'call_mcp_tool', summary: '',
    input: JSON.stringify({ ServerName: 'aynx-sessions-0123456789ab', ToolName: tool, Arguments: {} }), inputTruncated: false, output: error ? 'invalid arguments' : 'ok', outputTruncated: false, error } });
  S.tx['${PCONV2}'] = [said('user', '/album 로그 정리'), said('assistant', '${AGY_P_SAY}'), call('create_task', false), call('spawn_worker', true), call('spawn_worker', false), said('assistant', '구현을 띄웠습니다'),
    { ...said('user', '[Aynx app notice — not from the person] Album ${RUN} (gen 1) changed after seq 12: task t3 reported success.'), wake: { runId: '${RUN}', gen: 1, fromSeq: 12, sha: 's-wake-g1' } },
    call('update_task', false), said('assistant', '트랙 3 을 수락했습니다')];
  const d = S.details['${RUN}']; d.wakes = [...(d.wakes ?? []), { wakeId: 'wake-g1', chat: '${AGY_PCHAT}', sha: 's-wake-g1', fromSeq: 12, toSeq: 13, at: Date.now(), items: [{ what: 'reported-success', taskId: 't3', attemptId: null }] }];
  return 1; })()`);
const agyKey = st.leaves[0]?.key ?? null;
await ev(`(async () => { const m = await ${TABS}; const s = await ${importApp("lib/session.ts")}; const t = m.activeTab();
  const p = s.newProducerPane({ chatId: '${AGY_PCHAT}', cli: 'agy', model: '', effort: '', studio: '${REPO}', opened: true, runId: '${RUN}', conv: '${PCONV2}', forkFrom: { agent: 'agy', conv: '${SRC_AGY}' } });
  if (${JSON.stringify(agyKey)}) p.tileKey = ${JSON.stringify(agyKey)}; return m.replaceTile(t.id, ${JSON.stringify(backPane)}, p, undefined, { keepZoom: true }); })()`);
await sleep(600);
st = await tabState();
const agyPane = st.leaves[0]?.id;
await waitFor(`(() => { const s = document.querySelector('${P(agyPane)}')?.innerText ?? ''; return s.includes('${AGY_SRC_SAY}') && s.includes('${AGY_P_SAY}') && !!document.querySelector('${P(agyPane)} [data-album-mark="album-end"]'); })()`, 6000);
check("1 agy 표지 차례 — 대화의 처음 · 앞 대화 · 앨범 시작 · 프로듀서 대화 · 앨범 완료(기록에 시각 없음)",
  ascending(await orderIn(agyPane, ["대화의 처음입니다", AGY_SRC_SAY, "앨범 시작", AGY_P_SAY, "앨범 완료"])), true);
const agyLooks = await looks(agyPane, st.id);
check("3 agy 프로듀서 — 머리줄 · 탭은 Antigravity 그대로 · 헤드폰은 표지 하나 · [프로듀서] 글자 없음",
  [agyLooks.headphones, agyLooks.tabTitle === "Antigravity", agyLooks.mark, agyLooks.chip, agyLooks.head.includes("프로듀서")],
  [false, true, ["프로듀서", "프로듀서", true], false, false]);
await shot("s5-agy-marks.png");
// agy 프로듀서의 도구 줄 — `call_mcp_tool` 은 인자(기록) · `서버.도구` 제목(꼬리)으로 풀어 Aynx 한 줄 · 사람 말 · 실패(모델이 인자를 틀림)는 실패로 센다
const AB = `${P(agyPane)} [data-viewer-body]`;
const agyFolds = () => evj(`JSON.stringify([...document.querySelectorAll('${AB} [data-tool-fold]')].map((b) => [b.dataset.toolFold, b.querySelector('.tname')?.textContent.trim(), b.querySelector('.cnt')?.textContent.trim(),
  b.querySelector('.srcs')?.textContent.trim() ?? null, b.querySelector('[data-tool-fold-failed]')?.textContent.trim() ?? null]))`);
check("agy 도구 줄 — 알약 없음 · call_mcp_tool 을 풀어 Aynx 한 줄 · 사람 말 · 실패 수",
  [await ev(`document.querySelectorAll('${AB} [data-tool-pill], ${AB} [data-item="pills"], ${AB} .pill').length`), await agyFolds()],
  [0, [["mcp", "Aynx", "3", "트랙 만듦 · 아티스트 띄움", "실패 1"], ["mcp", "Aynx", "1", "트랙 고침", null]]]);
const AE = (e) => ev(`window.__pcEmit('${AGY_PCHAT}', ${JSON.stringify(e)})`);
await AE({ t: "turnStarted", turn: "ag1" });
await AE({ t: "text", item: "ag-m1", text: "트랙이 끝나기를 기다리겠습니다." });
// 실기 4 의 실제 꼴 — 이름 call_mcp_tool · 제목 `MCP Tool <도구>` · 입력 없음(서버 이름이 없다)
await AE({ t: "toolStarted", item: "ag-u1", name: "call_mcp_tool", summary: "MCP Tool get_run", input: null });
await AE({ t: "toolFinished", item: "ag-u1", ok: true, output: "{}" });
await AE({ t: "toolStarted", item: "ag-u1b", name: "call_mcp_tool", summary: "MCP Tool create_task", input: null });
await AE({ t: "toolFinished", item: "ag-u1b", ok: false, output: "invalid arguments" });
await AE({ t: "toolStarted", item: "ag-u2", name: "call_mcp_tool", summary: "MCP Tool wait_run", input: null });
await waitFor(`!!document.querySelector('${AB} [data-tool-running]')`, 5000);
await sleep(300);
check("agy 도구 줄 — 실시간 제목 `MCP Tool <도구>` 도 Aynx 한 줄 · 도는 동안 최근 도구 한 줄(기다리는 중) · 원어 없음",
  [await evj(`JSON.stringify([...document.querySelectorAll('${AB} [data-item="tool"] .tline')].filter((x) => !x.closest('[data-tool-fold-rows]')).map((x) => [!!x.querySelector('[data-tool-running]'), x.querySelector('.tname')?.textContent.trim() ?? null, x.querySelector('.tsum')?.textContent.trim() ?? null]))`),
    (await agyFolds()).at(-1)],
  [[[true, "Aynx", "아티스트를 기다리는 중"]], ["mcp", "Aynx", "2", "앨범 조회 · 트랙 만듦", "실패 1"]]);
check("agy 도구 줄 — 실시간 줄에 call_mcp_tool · MCP Tool 원어 없음", await ev(`['call_mcp_tool', 'MCP Tool'].filter((w) => (document.querySelector('${AB}')?.innerText ?? '').includes(w))`), []);
await shot("s5-agy-tools.png");
await AE({ t: "toolFinished", item: "ag-u2", ok: true, output: "ready" });
await AE({ t: "turnEnded", turn: "ag1", outcome: "ok", message: null });
await waitFor(`!document.querySelector('${AB} [data-tool-running]')`, 6000);
await sleep(600);

const agyOpenN = (await callsOf("chat_tile_open")).length;
await ev(`(window.__orch.holdConv = false, 1)`);
await AE({ t: "exited", code: 0, reason: "exit", why: "album-ended" });
await waitFor(`!!document.querySelector('${L} [data-chat-tile-face]')`, 6000);
await sleep(500);
const agyOpen = (await callsOf("chat_tile_open")).slice(agyOpenN).pop();
st = await tabState();
const agyBack = st.leaves[0]?.id;
const agyBackChat = await leafChat(agyBack);
await waitFor(`(() => { const s = document.querySelector('${P(agyBack)}')?.innerText ?? ''; return s.includes('${AGY_SRC_SAY}') && s.includes('${AGY_P_SAY}'); })()`, 5000);
check("2 agy 앨범 뒤 — fork(프로듀서 대화) · 사슬 [프로듀서 대화, 앞 대화] · 화면에 앞 대화 · 프로듀서 대화",
  [agyOpen?.cli, agyOpen?.mode?.kind, agyOpen?.mode?.from, agyBackChat?.history, ascending(await orderIn(agyBack, [AGY_SRC_SAY, AGY_P_SAY]))],
  ["agy", "fork", PCONV2, [PCONV2, SRC_AGY], true]);
await waitFor(`!!document.querySelector('${P(agyBack)} [data-album-mark="album-end"]') && !!document.querySelector('${P(agyBack)} [data-item="wake"]')`, 6000);
await sleep(300);
check("2 agy 앨범 뒤 — 프로듀서 구간: 깨움 알약 · Aynx 사람 말 줄 · 표지 둘 · 원어(call_mcp_tool · aynx-sessions · 서버 문장) 없음",
  await segView(agyBack),
  { wake: ["Aynx 가 프로듀서를 깨움 · 트랙 3 보고"], marks: ["album-start", "album-end"], folds: [["Aynx", "트랙 만듦 · 아티스트 띄움"], ["Aynx", "트랙 고침"]], raw: [] });
check("2 agy 앨범 뒤 — 차례: 앞 대화 · 앨범 시작 · 프로듀서 대화 · 깨움 · 앨범 완료",
  ascending(await orderIn(agyBack, [AGY_SRC_SAY, "앨범 시작", AGY_P_SAY, "Aynx 가 프로듀서를 깨움", "트랙 3 을 수락했습니다", "앨범 완료"])), true);
await shot("s5-agy-back.png");
check("agy 앨범 뒤 — 헤드폰 없음 · 프로듀서 잎 아님 · 입력 칸 켜짐 · 띠 · 단추 없음", await afterAlbumView(agyBack), [false, false, false, 0]);
check("agy 앨범 뒤 — 저장소 폴더로 갈라 옴 · 앨범 구간 남음", [agyOpen?.mode?.cwd, agyBackChat?.albums?.map((a) => a.runId)], [REPO, [RUN]]);
check("agy 앨범 뒤 — 끝난 진행 칸이 곁에 남아도 탭 이름은 Antigravity 그대로", [(await looks(agyBack, st.id)).tabTitle, st.leaves.map((l) => l.kind)], ["Antigravity", ["chat", "run"]]);

// 새 턴 — 대화 id 가 새 것으로 바뀌고 forkFrom 이 지워져도 사슬은 남는다
const agyChatId = agyBackChat?.chatId;
await ev(`(window.__orch.tx['${NEWCONV}'] = [{ role: 'user', text: '이어서 해 줘', truncated: false, images: 0, tool: null, at: null },
  { role: 'tool', text: null, truncated: false, images: 0, at: null, tool: { name: 'mcp__aynx-sessions-0123456789ab__list_sessions', summary: '', input: '{}', inputTruncated: false, output: '[]', outputTruncated: false, error: false } },
  { role: 'assistant', text: '${AGY_NEW_SAY}', truncated: false, images: 0, tool: null, at: null }], 1)`);
setSubGen(await ev(`(async () => (await ${importApp("app/chat-tile-live.svelte.ts")}).chatTileLiveOf(${JSON.stringify(agyChatId)})?.subGen ?? 1)()`));
await emit({ ...READY_A, conversationId: NEWCONV }, agyChatId);
await emit({ t: "turnStarted", turn: "n1" }, agyChatId);
await emit({ t: "turnEnded", turn: "n1", outcome: "ok", message: null }, agyChatId);
await waitFor(`(document.querySelector('${P(agyBack)}')?.innerText ?? '').includes('${AGY_NEW_SAY}')`, 6000);
await sleep(400);
const afterTurn = await leafChat(agyBack);
const starts = await ev(`(document.querySelector('${P(agyBack)}')?.innerText ?? '').split('대화의 처음입니다').length - 1`);
check("2 agy 새 턴 뒤 — 대화 id 새 것 · forkFrom 없음 · 사슬 그대로 · 화면은 앞 대화 · 프로듀서 대화 · 새 턴 차례 · 처음 표지 하나",
  [afterTurn?.conv, afterTurn?.forkFrom ?? null, afterTurn?.history, ascending(await orderIn(agyBack, ["대화의 처음입니다", AGY_SRC_SAY, AGY_P_SAY, AGY_NEW_SAY])), starts],
  [NEWCONV, null, [PCONV2, SRC_AGY], true, 1]);
check("2 agy 새 턴 뒤 — 갈라 온 새 대화 id 를 Run 장부에 적는다(사람 명령 하나 · MCP 아님)",
  [await evj(`JSON.stringify(window.__orch.noted ?? [])`), (await callsOf("orchestration_note_chat_conv")).length], [[[RUN, NEWCONV]], 1]);
check("2 agy 새 턴 뒤 — 프로듀서 구간은 그대로(알약 · 표지) · 새 턴의 Aynx 도구는 일반 채팅 꼴(서버 이름 그대로)",
  await evj(`(() => { const v = document.querySelector('${P(agyBack)} [data-viewer-body]'); const rows = [...v.querySelectorAll('[data-tool-fold], [data-item="tool"] .tline')].filter((x) => !x.closest('[data-tool-fold-rows]'));
    return JSON.stringify([v.querySelectorAll('[data-item="wake"]').length, [...v.querySelectorAll('[data-album-mark]')].map((x) => x.dataset.albumMark), rows.at(-1)?.querySelector('.tname')?.textContent.trim() ?? null]); })()`),
  [1, ["album-start", "album-end"], "aynx-sessions-0123456789ab"]);
await shot("s5-agy-after-turn.png");
setSubGen(1);

// ── Codex 프로듀서 — 앨범 뒤 채팅은 resume(저장소 폴더) · 권한은 묻는 읽기 전용(프로듀서 스레드의 never · 읽기 전용이 resume 에 남는다) ──
const CODEX_PCHAT = "pc-cdx00000-4b5a-4697-8877-aabbccddeeff";
const PCONV3 = "0b000000-0000-4000-8000-0000000000d1";
await ev(`(() => { const S = window.__orch; S.pc.chats['${CODEX_PCHAT}'] = { cli: 'codex', model: '', effort: null, repo: '${REPO}', conv: '${PCONV3}', from: null };
  S.tx['${PCONV3}'] = [{ role: 'user', text: '/album 문서 정리', truncated: false, images: 0, tool: null, at: Date.now() - 5000 },
    { role: 'assistant', text: 'Codex 프로듀서가 앨범을 마쳤습니다', truncated: false, images: 0, tool: null, at: Date.now() - 4000 }]; return 1; })()`);
const cdxOpenN = (await callsOf("chat_tile_open")).length;
await ev(`(async () => { const m = await ${TABS}; const s = await ${importApp("lib/session.ts")}; const t = m.activeTab();
  const p = s.newProducerPane({ chatId: '${CODEX_PCHAT}', cli: 'codex', model: '', effort: '', studio: '${REPO}', opened: true, runId: '${RUN}', conv: '${PCONV3}' });
  return m.replaceTile(t.id, ${JSON.stringify(agyBack)}, p, undefined, { keepZoom: true }); })()`);
await waitFor(`window.__calls.slice(${cdxOpenN}).some(([c, a]) => c === 'chat_tile_open' && a.cli === 'codex') && !document.querySelector('[data-producer-leaf="${CODEX_PCHAT}"]') && !!document.querySelector('${L} [data-chat-tile-face]')`, 8000);
await sleep(600);
const cdxOpen = (await callsOf("chat_tile_open")).slice(cdxOpenN).filter((a) => a.cli === "codex").pop();
st = await tabState();
const cdxBack = st.leaves[0]?.id;
check("Codex 앨범 뒤 — 저절로 resume(프로듀서 대화 · 저장소 폴더) · 권한 모드 묻는 읽기 전용",
  [cdxOpen?.mode?.kind, cdxOpen?.mode?.conv, cdxOpen?.mode?.cwd, cdxOpen?.permMode ?? null], ["resume", PCONV3, REPO, "readOnly"]);
check("Codex 앨범 뒤 — 헤드폰 없음 · 프로듀서 잎 아님 · 입력 칸 켜짐 · 띠 · 단추 없음", await afterAlbumView(cdxBack), [false, false, false, 0]);
check("Codex 앨범 뒤 — 앨범 구간 남음 · 진행 칸 곁에", [(await leafChat(cdxBack))?.albums?.map((a) => [a.runId, a.conv]), st.leaves.map((l) => l.kind)], [[[RUN, PCONV3]], ["chat", "run"]]);
// (12-14 실기 7) 머리줄 제목 — 서버 목록이 앨범 전 채팅의 제목을 주면 그것 · 모르면(대체 글) 앨범 이름 · 앱 지침 글은 제목이 아니다
{
  const ASV = importApp("app/agent-sessions.svelte.ts");
  const PUL = importApp("app/orch-pulse.svelte.ts");
  const cdxRow = (title, titleSource) => [{ agent: "codex", id: PCONV3, cwd: REPO, branch: "main", title, titleSource, startedAt: Date.now() - 60000, updatedAt: Date.now(), model: null, forkedFrom: SRC_CONV, cwdExists: true }];
  const headOf = async () => (await looks(cdxBack, st.id)).head;
  const albumName = await ev(`(async () => { const S = window.__orch; S.details['${RUN}'].producerConvs = ['${PCONV3}']; window.__orchBump('${RUN}');
    await new Promise((r) => setTimeout(r, 300)); return (await ${PUL}).runSummaryOf('${RUN}')?.name ?? ''; })()`);
  await ev(`(async () => { window.__convOthers = ${JSON.stringify(cdxRow("Codex · main", "fallback"))}; await (await ${ASV}).loadConversations(); return 1; })()`);
  await waitFor(`(document.querySelector('${P(cdxBack)} > [data-pane-head]')?.innerText ?? '').includes(${JSON.stringify(albumName)})`, 5000);
  const fbHead = await headOf();
  await ev(`(async () => { window.__convOthers = ${JSON.stringify(cdxRow("안녕. 한 줄로만 답해 줘", "prompt"))}; await (await ${ASV}).loadConversations(); return 1; })()`);
  await waitFor(`(document.querySelector('${P(cdxBack)} > [data-pane-head]')?.innerText ?? '').includes('안녕. 한 줄로만 답해 줘')`, 5000);
  const okHead = await headOf();
  check("Codex 앨범 뒤 머리줄 — 대체 글이면 앨범 이름 · 서버 제목이면 그것 · 지침 글 없음",
    [albumName.length > 0 && fbHead.includes(albumName), okHead.includes("안녕. 한 줄로만 답해 줘"), [fbHead, okHead].some((h) => h.includes("[Aynx"))], [true, true, false]);
  await ev(`(window.__convOthers = null, 1)`);
}
await shot("s5-codex-back.png");

// ── [앨범 버리기…](목업 장면 2 오른쪽) — 도는 앨범은 먼저 멈춘다 · 정리 창 그대로("통합되지 않았습니다" 묶음) · 장부에 버림 · 표식 사라짐 ──
const RUN2 = "run-tile-0002";
const CONVO = importApp("lib/orchestration/convo-albums.ts");
const PULSE = importApp("app/orch-pulse.svelte.ts");
await ev(`(() => { const S = window.__orch; const base = S.details['${RUN}'];
  S.details['${RUN2}'] = { ...structuredClone(base), runId: '${RUN2}', name: '버릴 앨범', state: 'running', endedAt: null, merged: false, discarded: false, worktreesLeft: 2, coordinatorChat: 'pc-run2', integration: null, workerApprovals: [], latestSeq: 1 };
  const w = (id, integrated) => ({ path: 'C:/src/proj-wt/' + id, attemptId: id, taskId: 't-' + id, taskTitle: '트랙 ' + id, taskState: integrated ? 'accepted' : 'reported', branch: 'orch-' + id,
    exists: true, inUse: false, dirty: false, integrated, branchDeletes: integrated, eligible: true, defaultChecked: integrated });
  S.cleanPreview['${RUN2}'] = { runId: '${RUN2}', state: 'stopped', worktrees: [w('b1', true), w('b2', false)], refs: [], tempPending: [] };
  // 그래프 — 두 트랙 브랜치(b1 통합 · b2 통합 안 됨)
  const N = Math.floor(Date.now() / 1000);
  const cm = (hash, subject, parents, ago) => ({ hash, parents, subject, time: N - ago, added: 1, deleted: 0 });
  const br = (name, commits) => ({ name, head: commits[0], base: 'm1', ahead: commits.length, behind: 0, commits, commits_truncated: false, merged: false, merged_kind: null, created_from: null, created_at: null });
  S.graph = { main: 'main', main_head: 'm1', main_more: false, truncated: false, main_line: [{ hash: 'm1', skipped_before: 0 }],
    commits: [cm('m1', 'init', [], 9000), cm('b1c', 'b1 작성', ['m1'], 600), cm('b2c', 'd7.txt 생성: bye', ['m1'], 300)],
    branches: [br('orch-b1', ['b1c']), br('orch-b2', ['b2c'])], folds: [],
    worktrees: [{ path: '${REPO}', branch: 'main', head: 'm1', primary: true, dirty: null },
      { path: 'C:/src/proj-wt/b1', branch: 'orch-b1', head: 'b1c', primary: false, dirty: null }, { path: 'C:/src/proj-wt/b2', branch: 'orch-b2', head: 'b2c', primary: false, dirty: null }] };
  S.cleanFail = 1; window.__orchBump('${RUN2}'); return 1; })()`);
await ev(`(async () => { const m = await ${TABS}; const s = await ${importApp("lib/session.ts")}; m.openInNewTab(s.newRunPane('${RUN2}')); return 1; })()`);
await sleep(600);
st = await tabState();
const dropPane = st.leaves[0]?.id;
await waitFor(`!!document.querySelector('${P(dropPane)} [data-album-pane][data-run-id="${RUN2}"] [data-track]')`, 6000);
const markOf = (runId) => evj(`(async () => { const c = await ${CONVO}; const p = await ${PULSE}; return JSON.stringify(c.albumMarkOf(p.runSummaryOf(${JSON.stringify(runId)}))); })()`);
await waitFor(`(async () => !!(await ${PULSE}).runSummaryOf('${RUN2}'))()`, 5000);
check("버리기 전 — 대화 줄 표식(진행 중)", await markOf(RUN2), { kind: "live", n: 0 });
await openTileMenu(dropPane);
check("진행 칸 ⋯ 메뉴 — 변경 보기 · 브랜치로 내보내기 · (구분선) · 앨범 버리기…", await toolRows(),
  [["tool:album-diff", "변경 보기"], ["tool:album-export", "브랜치로 내보내기"], ["tool:album-discard", "앨범 버리기…"]]);
await sleep(200);
await shot("s9-discard-menu.png");
await clickAt(`(${MENU})?.querySelector('[data-action="tool:album-discard"]')`);
await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000);
check("돌고 있는 앨범 — 먼저 멈춘다는 확인 창(메뉴는 닫힘) · 아직 멈춤 op 없음",
  [await ev(`!(${MENU})?.querySelector('[data-action^="tool:"]')`), await ev(`document.querySelector('[data-confirm-dialog]')?.innerText.includes('먼저 멈춘 뒤 버립니다')`), (await callsOf("orchestration_stop")).length], [true, true, 0]);
await ev(`[...document.querySelectorAll('[data-confirm-dialog] .actions button')].find((b) => b.textContent.trim() === '멈추고 버리기')?.click()`);
// 멈춤이 서며 오는 "앨범이 끝났습니다" — 버리기 흐름 안에서는 토스트로 띄우지 않는다(정리 창 위에 겹친다)
await ev(`(window.__emit?.('orchestration-notice', { id: 'n-drop-end', runId: '${RUN2}', runName: '버릴 앨범', kind: 'run-ended', at: Date.now() }), 1)`);
await waitFor(`!!document.querySelector('[data-run-cleanup][data-cleanup-discard] [data-cleanup-group="review"]')`, 6000);
await sleep(300);
check("버리기 흐름 — '앨범이 끝났습니다' 토스트가 정리 창 위에 뜨지 않는다", (await toasts()).some((x) => x.includes("앨범이 끝났습니다")), false);
const dropFoot = await evj(`(() => { const d = document.querySelector('[data-run-cleanup][data-cleanup-discard]'); return JSON.stringify([d.querySelector('[data-cleanup-foot]')?.textContent.trim(),
  d.querySelector('[data-cleanup-branches-note]')?.dataset.cleanupBranchesNote, d.querySelector('[data-cleanup-branches-note]')?.textContent.trim()]); })()`);
check("버리기 창 발 문구 — 실제로 지울 트랙 브랜치 수 · 통합 안 된 브랜치는 남는다는 줄(브랜치 줄의 설명 자리)",
  dropFoot, ["작업 폴더 2개를 지웁니다 · 트랙 브랜치 1개", "kept", "통합되지 않은 트랙 브랜치 1개는 되찾기용으로 남습니다."]);
const dropView = await evj(`(() => { const d = document.querySelector('[data-run-cleanup][data-cleanup-discard]'); return JSON.stringify([d.querySelector('h2')?.textContent.trim(),
  [...d.querySelectorAll('[data-cleanup-group]')].map((g) => g.dataset.cleanupGroup), d.querySelector('[data-cleanup-group="review"] .group-head small')?.textContent.trim(),
  [...d.querySelectorAll('[data-cleanup-wt] input')].map((i) => i.checked), d.querySelector('[data-cleanup-branches]')?.checked, d.querySelector('[data-cleanup-ok]')?.textContent.trim().startsWith('버리고')]); })()`);
check("버리기 창 — 지금 정리 창 그대로 · 제목 · 통합 안 됨 묶음과 그 경고 · 둘 다 고름 · 브랜치도 · 멈춤 op 하나",
  [...dropView, (await callsOf("orchestration_stop")).map((a) => a.runId)],
  ["앨범 버리기", ["safe", "review"], "결과가 통합되지 않았습니다. 지우면 이 작업은 되찾기 어렵습니다", [true, true], true, true, [RUN2]]);
// (12-14 실기 7) 그래프 — 취소선 · "지움" 은 실제로 지울 브랜치에만, 남는 브랜치는 칩 그대로 + "브랜치 남음"
await waitFor(`document.querySelector('[data-run-cleanup] [data-cleanup-graph]')?.dataset.cleanupGraph === 'ok' && !!document.querySelector('[data-run-cleanup] [data-cleanup-graph-fate]')`, 6000);
const graphFates = () => evj(`(() => JSON.stringify([...document.querySelectorAll('[data-run-cleanup] [data-cleanup-graph-row]')].filter((r) => r.querySelector('[data-cleanup-graph-fate]')).map((r) => {
  const f = r.querySelector('[data-cleanup-graph-fate]'); const bn = r.querySelector('.bn');
  return [bn?.textContent.trim(), f.dataset.cleanupGraphFate, f.textContent.trim(), getComputedStyle(bn).textDecorationLine.includes('line-through'), getComputedStyle(r.querySelector('.msg')).textDecorationLine.includes('line-through')]; })))()`);
check("버리기 창 그래프 — 지울 브랜치(b1)만 취소선 · 지움 · 남는 브랜치(b2)는 '브랜치 남음' · 취소선 없음",
  await graphFates(), [["orch-b2", "kept", "브랜치 남음", false, false], ["orch-b1", "gone", "지움", true, true]]);
const graphArgs = (await callsOf("git_commit_graph")).at(-1);
check("버리기 창 그래프 — 그 앨범의 브랜치 · 작업 폴더만 읽는다(범위 밖 판정 없음)",
  [graphArgs?.repo, graphArgs?.mainLimit, [...(graphArgs?.onlyBranches ?? [])].sort(), [...(graphArgs?.onlyWorktrees ?? [])].sort()],
  [REPO, 50, ["orch-b1", "orch-b2"], ["C:/src/proj-wt/b1", "C:/src/proj-wt/b2"]]);
await clickAt(`document.querySelector('[data-run-cleanup] [data-cleanup-branches]')`);
await sleep(150);
check("버리기 창 그래프 — '트랙 브랜치도 함께 지우기' 를 끄면 둘 다 '브랜치 남음'",
  (await graphFates()).map((x) => [x[0], x[1], x[3]]), [["orch-b2", "kept", false], ["orch-b1", "kept", false]]);
await clickAt(`document.querySelector('[data-run-cleanup] [data-cleanup-branches]')`);
await sleep(150);
await shot("s9-discard.png");
await clickAt(`document.querySelector('[data-run-cleanup][data-cleanup-discard] [data-cleanup-ok]')`);
await waitFor(`[...document.querySelectorAll('.toasts .toast')].some((x) => x.textContent.includes('앨범을 버렸습니다'))`, 5000);
const dropCall = (await callsOf("orchestration_cleanup")).pop();
check("버리기 — 사람 op 하나(discard · 브랜치 포함 · 고른 폴더 둘) · 못 지운 것은 팔레트 정리로 다시 지울 수 있다는 문구",
  [dropCall?.runId, dropCall?.discard, dropCall?.deleteBranches, dropCall?.worktrees?.length, (await toasts()).some((x) => x.includes("1개는 지우지 못했습니다") && x.includes("남은 앨범 작업 폴더 정리…"))],
  [RUN2, true, true, 2, true]);
await waitFor(`(async () => (await ${PULSE}).runSummaryOf('${RUN2}')?.discarded === true)()`, 5000);
check("버린 뒤 — 대화 줄 표식 사라짐(작업 폴더가 남아도)", await markOf(RUN2), null);
{
  const sb = await evj(`(() => { const b = document.querySelector('${P(dropPane)} [data-album-transport]'); if (!b) return 'null';
    return JSON.stringify({ phase: b.dataset.barPhase, left: b.querySelector('[data-bar-stopped] .name')?.textContent.trim() ?? null, sub: b.querySelector('[data-bar-stopped] .sub')?.textContent.trim() ?? null,
      actions: [...b.querySelectorAll('[data-orch-bar-action]')].map((x) => [x.dataset.orchBarAction, x.disabled]), bell: b.querySelector('[data-orch-bar-needs]')?.getAttribute('aria-disabled') ?? null,
      still: !!b.querySelector('[data-orch-bar-time].still') }); })()`);
  check("중단된 앨범(목업 pane-v2 장면 2) — 막대 남음 · '앨범 중단됨 · 시각에 사람이 멈춤' · ■ ▶| ✕ 꺼짐(통합 없음 — 병합할 것 없음) · 종 흐림 · 시간 회색",
    [sb?.phase, sb?.left, /^\d+:\d\d에 사람이 멈춤$/.test(sb?.sub ?? ""), sb?.actions, sb?.bell, sb?.still],
    ["stopped", "앨범 중단됨", true, [["stop", true], ["merge", true], ["interrupt", true]], "true", true]);
  await parkMouse();
  await sleep(300);
  await shot("s9-stopped-bar.png");
}
await openTileMenu(dropPane);
check("버린 뒤 — ⋯ 메뉴에 [앨범 버리기…] 없음", await toolRows(), [["tool:album-diff", "변경 보기"], ["tool:album-export", "브랜치로 내보내기"]]);
await clickAt(`document.querySelector('${P(dropPane)} > [data-pane-head] [data-tile-menu-btn]')`);
await waitFor(`!(${MENU})?.querySelector('[data-action^="tool:"]')`, 3000);

// ── 중단된 앨범의 ▶|(12-14 사용자 결정) — 수락돼 통합된 트랙이 없으면 꺼짐 + 까닭 · 있으면 켜짐 · 창 첫 줄에 들어갈 · 빠질 트랙 ·
//    내보내기 전이면 [병합]이 내보내기부터(op 하나의 exportFirst) · ⋯ 에 [main에 병합…] 없음 ──
const RUN4 = "run-tile-0004";
await ev(`(() => { const S = window.__orch; const now = Date.now();
  const tk = (id, title, state) => ({ id, title, goal: title, dependsOn: [], version: 1, state, currentAttempt: null, createdAt: now - 600000, updatedAt: now - 60000 });
  const ac = (taskId) => ({ taskId, attemptId: null, reportId: 'p-' + taskId, commitOid: 'c0ffee1234', reviewer: 'coordinator', verification: null, acceptedAt: now - 120000, integrationCommit: null });
  S.details['${RUN4}'] = { ...structuredClone(S.details['${RUN2}']), runId: '${RUN4}', name: '중단한 앨범', state: 'stopped', endedAt: now - 30000, merged: false, discarded: false, merge: null,
    coordinatorChat: 'pc-run4', coordinatorAttached: false, workerApprovals: [], attempts: [], reports: [], latestSeq: 1,
    tasks: [tk('t1', '로그 회전 설계 메모', 'accepted'), tk('t2', '로그 회전 추가', 'accepted'), tk('t3', 'README 고치기', 'active'), tk('t4', '설정 문서', 'todo')],
    accepted: [ac('t1'), ac('t2')],
    integration: { workRef: 'refs/aynx/orch/run4/int', exportBranch: 'orch-run4-int', baseCommit: '1234567890', baseBranch: 'main', expectedHead: '1234567890', exportedHead: null },
    log: [{ seq: 1, at: now - 30000, actor: 'human', action: 'human_stopped', outcome: 'stopping' }] };
  S.cleanPreview['${RUN4}'] = { runId: '${RUN4}', state: 'stopped', worktrees: [], refs: [], tempPending: [] };
  window.__orchBump('${RUN4}'); return 1; })()`);
await ev(`(async () => { const m = await ${TABS}; const s = await ${importApp("lib/session.ts")}; m.openInNewTab(s.newRunPane('${RUN4}')); return 1; })()`);
await sleep(600);
st = await tabState();
const stopPane = st.leaves[0]?.id;
const SB = `${P(stopPane)} [data-album-transport]`;
await waitFor(`!!document.querySelector('${SB}[data-bar-phase="stopped"]')`, 6000);
const stopMerge = () => evj(`(() => { const b = document.querySelector('${SB}'); const m = b?.querySelector('[data-orch-bar-action="merge"]'); if (!m) return 'null';
  return JSON.stringify({ actions: [...b.querySelectorAll('[data-orch-bar-action]')].map((x) => [x.dataset.orchBarAction, x.disabled]), aria: m.getAttribute('aria-label'), title: m.title, glow: m.classList.contains('glow') }); })()`);
check("중단 + 수락은 있으나 통합 전 — ▶| 꺼짐 · 까닭 툴팁 · ■ ✕ 꺼짐", await stopMerge(),
  { actions: [["stop", true], ["merge", true], ["interrupt", true]], aria: "수락된 트랙이 없어 병합할 것이 없습니다", title: "수락된 트랙이 없어 병합할 것이 없습니다", glow: false });
await parkMouse();
await sleep(200);
await shot("s10-stopped-nothing.png");
{
  // (실기 9) 중단된 앨범의 보고된 트랙이 "보고 · 프로듀서가 판정하는 중" 이었다 — 프로듀서 조율 권한이 풀렸다
  const t3now = () => ev(`document.querySelector('${P(stopPane)} [data-track="t3"] [data-track-now]')?.textContent.trim() ?? null`);
  const setT3 = (state) => ev(`(() => { const d = window.__orch.details['${RUN4}']; d.tasks.find((x) => x.id === 't3').state = '${state}'; window.__orchBump('${RUN4}'); return 1; })()`);
  await setT3("reported");
  await waitFor(`(document.querySelector('${P(stopPane)} [data-track="t3"] [data-track-now]')?.textContent ?? '').includes('보고')`, 4000);
  check("중단된 앨범의 보고된 트랙 — '보고 · 중단으로 멈춤'(판정하는 중 아님) · 파랑 아님",
    [await t3now(), await ev(`document.querySelector('${P(stopPane)} [data-track="t3"]')?.dataset.tone ?? null`)],
    ["보고 · 중단으로 멈춤", "mute"]);
  await sleep(200);
  await shot("s10-stopped-reported.png");
  await setT3("active");
  await waitFor(`!(document.querySelector('${P(stopPane)} [data-track="t3"] [data-track-now]')?.textContent ?? '').includes('보고')`, 4000);
}
await openTileMenu(stopPane);
check("중단된 앨범 ⋯ — [main에 병합…] 없음 · [브랜치로 내보내기] 남음", (await toolRows()).map((r) => r[0]), ["tool:album-diff", "tool:album-export", "tool:album-discard"]);
await clickAt(`document.querySelector('${P(stopPane)} > [data-pane-head] [data-tile-menu-btn]')`);
await waitFor(`!(${MENU})?.querySelector('[data-action^="tool:"]')`, 3000);
// 두 트랙이 통합됐다(t1 · t2) — t3 · t4 는 빠진다
await ev(`(() => { const d = window.__orch.details['${RUN4}']; d.accepted = d.accepted.map((a) => ({ ...a, integrationCommit: 'abc1234def' })); d.integration.expectedHead = 'abc1234def';
  window.__orchBump('${RUN4}'); return 1; })()`);
await waitFor(`document.querySelector('${SB} [data-orch-bar-action="merge"]')?.disabled === false`, 4000);
check("중단 + 수락 통합 둘 — ▶| 켜짐(main에 병합 · 강조)", await stopMerge(),
  { actions: [["stop", true], ["merge", false], ["interrupt", true]], aria: "main에 병합", title: "main에 병합", glow: true });
await parkMouse();
await sleep(200);
await shot("s10-stopped-merge-bar.png");
await clickAt(`document.querySelector('${SB} [data-orch-bar-action="merge"]')`);
await waitFor(`document.querySelector('[data-merge-dialog]')?.dataset.mergeState === 'ready'`, 5000);
const previewCall = (await callsOf("orchestration_merge_preview")).filter((a) => a.runId === RUN4).pop();
check("중단된 앨범 병합 창 — 미리 보기는 내보낼 셈(exportFirst) · 첫 줄 '수락된 트랙 2개만 · 트랙 3, 트랙 4는 빠짐' · 발 문구는 내보낸 뒤 병합",
  [previewCall?.exportFirst, await ev(`document.querySelector('[data-merge-dialog] [data-merge-partial]')?.textContent.trim()`),
    await ev(`document.querySelector('[data-merge-dialog] [data-merge-foot]')?.textContent.trim()`), await ev(`!!document.querySelector('[data-merge-dialog] [data-merge-ok]:not([disabled])')`)],
  [true, "수락된 트랙 2개만 들어갑니다. 트랙 3, 트랙 4는 빠집니다.", "orch-run4-int 브랜치로 내보낸 뒤 병합 커밋을 하나 만듭니다(git merge --no-ff). push는 하지 않습니다.", true]);
await sleep(200);
await shot("s10-stopped-merge-dialog.png");
const mergeN = (await callsOf("orchestration_merge")).length;
const exportN = (await callsOf("orchestration_export")).length;
await clickAt(`document.querySelector('[data-merge-dialog] [data-merge-ok]')`);
await waitFor(`!document.querySelector('[data-merge-dialog]')`, 5000);
const mergeCall = (await callsOf("orchestration_merge")).slice(mergeN);
check("[병합] — 병합 op 하나가 내보내기부터(exportFirst) · 따로 내보내기 op 없음 · 창 닫힘",
  [mergeCall.length, mergeCall[0]?.runId, mergeCall[0]?.exportFirst, mergeCall[0]?.expectTarget, (await callsOf("orchestration_export")).length - exportN,
    await ev(`window.__orch.details['${RUN4}'].integration.exportedHead`)],
  [1, RUN4, true, "main", 0, "abc1234def"]);
await waitFor(`document.querySelector('${SB} [data-orch-bar-action="merge"]')?.title === 'main에 병합함'`, 4000);
check("병합 뒤 중단 막대 — ▶| 꺼짐 · 'main에 병합함'", await stopMerge(),
  { actions: [["stop", true], ["merge", true], ["interrupt", true]], aria: "main에 병합함", title: "main에 병합함", glow: false });
// (실기 10) 병합한 뒤에도 "앨범 중단됨 / 사람이 멈춤" 이었다 — 완료 앨범의 병합 뒤와 같은 모양 · 같은 낱말
check("병합 뒤 중단 앨범 — 막대 왼쪽 · 머리 상태가 완료와 같은 'main에 병합함'(초록 · 커밋)",
  await evj(`(() => { const b = document.querySelector('${SB}'); const h = document.querySelector('${P(stopPane)} [data-album-head]');
    return JSON.stringify([b.querySelector('[data-bar-done]')?.dataset.barDone ?? null, b.querySelector('[data-bar-done] .name')?.textContent.trim() ?? null,
      b.querySelector('[data-bar-done] .sub')?.textContent.trim() ?? null, !!b.querySelector('[data-bar-stopped]'),
      h.querySelector('.kicker')?.textContent.replace(/\\s+/g, ' ').trim(), !!h.querySelector('.kicker.ok'), h.dataset.albumMerged ?? null]); })()`),
  ["merged", "main에 병합함", "커밋 feed123 · push는 직접 해 주세요", false, "ALBUM · main에 병합함", true, "1"]);
await parkMouse();
await sleep(200);
await shot("s10-stopped-merged-bar.png");
// 부분 병합에서 빠진 트랙의 작업 폴더(통합 안 됨) — 진행 칸 ⋯ 의 [남은 작업 폴더 정리…] 가 이 앨범만으로 같은 정리 창 · 기본 꺼짐 · [취소]
await ev(`(() => { const S = window.__orch; const d = S.details['${RUN4}']; d.worktreesLeft = 1;
  S.cleanPreview['${RUN4}'] = { runId: '${RUN4}', state: 'stopped', refs: [], tempPending: [], worktrees: [
    { path: 'C:/src/proj-wt/t1', attemptId: 'x1', taskId: 't1', taskTitle: '로그 회전 설계 메모', taskState: 'accepted', branch: 'orch-t1', exists: false, inUse: false, dirty: null, integrated: true, eligible: false, blocker: 'missing', defaultChecked: false },
    { path: 'C:/src/proj-wt/t3', attemptId: 'x3', taskId: 't3', taskTitle: 'README 고치기', taskState: 'active', branch: 'orch-t3', exists: true, inUse: false, dirty: false, integrated: false, eligible: true, defaultChecked: false }] };
  window.__orchBump('${RUN4}'); return 1; })()`);
await sleep(300);
await openTileMenu(stopPane);
check("병합한 중단 앨범 ⋯ — [앨범 버리기…] 없음 · [남은 작업 폴더 정리…] 있음", (await toolRows()).map((r) => r[0]), ["tool:album-diff", "tool:album-export", "tool:album-leftover"]);
const leftPreviewN = (await callsOf("orchestration_cleanup_preview")).length;
await clickAt(`(${MENU})?.querySelector('[data-action="tool:album-leftover"]')`);
await waitFor(`!!document.querySelector('[data-run-cleanup]:not([data-cleanup-discard]) [data-cleanup-group="review"]')`, 5000);
check("[남은 작업 폴더 정리…] — 이 앨범 미리 보기만 · 통합 안 된 폴더 한 줄(기본 꺼짐 · 지운 폴더 줄 없음) · [0개 지우기] 꺼짐 · 왼쪽 단추 [취소]",
  [[...new Set((await callsOf("orchestration_cleanup_preview")).slice(leftPreviewN).map((a) => a.runId))],
    ...(await evj(`(() => { const d = document.querySelector('[data-run-cleanup]'); return JSON.stringify([[...d.querySelectorAll('[data-cleanup-wt]')].map((r) => [r.dataset.cleanupWt, r.querySelector('input').checked]),
      d.querySelector('[data-cleanup-ok]').disabled, [...d.querySelectorAll('.foot button')].find((b) => !b.hasAttribute('data-cleanup-ok'))?.textContent.trim()]); })()`))],
  [[RUN4], [["C:/src/proj-wt/t3", false]], true, "취소"]);
await sleep(200);
await shot("s10-stopped-merged-leftover.png");
const leftCleanN = (await callsOf("orchestration_cleanup")).length;
await clickAt(`[...document.querySelectorAll('[data-run-cleanup] .foot button')].find((b) => b.textContent.trim() === '취소')`);
await waitFor(`!document.querySelector('[data-run-cleanup]')`, 3000);
check("[취소] — 창 닫힘 · 정리 op 없음", (await callsOf("orchestration_cleanup")).length - leftCleanN, 0);
// (실기 10) 사람이 ■ 로 멈췄는데 "앨범이 끝났습니다" 토스트가 진행 칸 머리를 가렸다 — 이 창에서 누른 ■ 의 끝 사건은 토스트 없음 · 다른 앨범의 중단 끝은 "중단됐습니다"
{
  const RUN5 = "run-tile-0005";
  await ev(`(() => { const S = window.__orch; S.details['${RUN5}'] = { ...structuredClone(S.details['${RUN4}']), runId: '${RUN5}', name: '멈출 앨범', state: 'running', endedAt: null, merged: false, merge: null,
    coordinatorAttached: true, worktreesLeft: 0, log: [] }; window.__orchBump('${RUN5}'); return 1; })()`);
  await ev(`(async () => { const m = await ${TABS}; const s = await ${importApp("lib/session.ts")}; m.openInNewTab(s.newRunPane('${RUN5}')); return 1; })()`);
  await sleep(600);
  st = await tabState();
  const B5 = `${P(st.leaves[0]?.id)} [data-album-transport]`;
  await waitFor(`document.querySelector('${B5} [data-orch-bar-action="stop"]')?.disabled === false`, 6000);
  await clickAt(`document.querySelector('${B5} [data-orch-bar-action="stop"]')`);
  await waitFor(`!!document.querySelector('[data-confirm-dialog]')`, 3000);
  await ev(`[...document.querySelectorAll('[data-confirm-dialog] .actions button')].find((b) => b.textContent.trim() === '중단')?.click()`);
  await waitFor(`!!document.querySelector('${B5}[data-bar-phase="stopped"]')`, 4000);
  await ev(`(window.__emit?.('orchestration-notice', { id: 'n-stop-5', runId: '${RUN5}', runName: '멈출 앨범', kind: 'run-ended', detail: 'stopped', at: Date.now() }), 1)`);
  await ev(`(window.__emit?.('orchestration-notice', { id: 'n-stop-4', runId: '${RUN4}', runName: '중단한 앨범', kind: 'run-ended', detail: 'stopped', at: Date.now() }), 1)`);
  await waitFor(`[...document.querySelectorAll('.toasts .toast')].some((x) => x.textContent.includes('중단한 앨범'))`, 4000);
  const ts = await toasts();
  check("■ 로 멈춘 앨범 — 끝 사건 토스트 없음 · 다른 앨범의 중단 끝은 '앨범이 중단됐습니다'(끝났습니다 아님)",
    [(await callsOf("orchestration_stop")).filter((a) => a.runId === RUN5).length, ts.some((x) => x.includes("멈출 앨범")), ts.some((x) => x.includes("중단한 앨범") && x.includes("앨범이 중단됐습니다")),
      ts.some((x) => x.includes("앨범이 끝났습니다"))],
    [1, false, true, false]);
}

// ── 타일 메뉴 [앨범으로 맡기기] — AI 터미널 → 채팅 모양 · 입력 칸 `/album ` 에서 멈춤 ──
const AI_CONV = "1b4e28ba-2fa1-11d2-883f-0016d3cca4ff";
await ev(`(async () => { const m = await ${TABS}; const s = await ${importApp("lib/session.ts")}; m.openInNewTab(s.newAiPane('claude', '${REPO}')); })()`);
await sleep(900);
st = await tabState();
const aiPane = st.leaves[0]?.id;
await ev(`(async () => (await ${importApp("app/agent-sessions.svelte.ts")}).linkAgentSession(${JSON.stringify(aiPane)}, 'claude', '${AI_CONV}'))()`);
await sleep(200);
await rightClickAt(`document.querySelector('${P(aiPane)} > [data-pane-head]')`);
await waitFor(`!!document.querySelector('.tilemenu [data-flyout="convo"]')`, 3000);
await clickAt(`document.querySelector('.tilemenu [data-flyout="convo"]')`);
await waitFor(`!!document.querySelector('.flyout [data-action="album-handoff"]')`, 3000);
const rows = await evj(`JSON.stringify([...document.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]')].map((b) => b.dataset.action ?? b.dataset.flyout ?? ''))`);
check("메뉴 — [앨범으로 맡기기] 있음 · 옛 [오케스트레이션으로 이어 가기] 없음", [rows.includes("album-handoff"), rows.includes("continue-orchestration"),
  await ev(`document.querySelector('.flyout [data-action="album-handoff"]')?.textContent.trim()`)], [true, false, "앨범으로 맡기기"]);
const tileAlbumN = (await callsOf("producer_tile_album")).length;
await clickAt(`document.querySelector('.flyout [data-action="album-handoff"]')`);
await waitFor(`(() => { const f = document.querySelector('${P(aiPane)}') ? null : [...document.querySelectorAll('${L} [data-flip-input]')].find((x) => x.value === '/album '); return !!f; })()`, 8000);
await sleep(400);
st = await tabState();
check("메뉴 누름 — 같은 자리가 채팅 모양 · 입력 칸 '/album ' · 보내지 않음",
  [st.leaves.map((l) => l.kind), await ev(`[...document.querySelectorAll('${L} [data-flip-input]')].some((x) => x.value === '/album ')`), (await callsOf("producer_tile_album")).length - tileAlbumN],
  [["chat"], true, 0]);
await shot("s6-handoff.png");

// ── 설정 › 아티스트 — 0명이면 [기본 아티스트 만들기](`/album` 과 같은 씨앗 op · 화면 언어 이름) ──
const OA = ".settings-modal [data-settings-artists]";
const OVL = importApp("app/overlays.svelte.ts");
await ev(`(window.__orch.artists = [], window.__emit?.('orchestration-artists-changed', null), 1)`);
await ev(`(async () => (await ${OVL}).openSettingsAt('artists'))()`);
await waitFor(`!!document.querySelector('${OA} [data-artists-seed]')`, 5000);
check("아티스트 0명 — 빈 목록 안내 · [기본 아티스트 만들기]", [await ev(`document.querySelector('${OA} .slist-empty')?.textContent.trim().startsWith('아티스트가 없습니다.')`),
  await ev(`document.querySelector('${OA} [data-artists-seed]')?.textContent.trim()`)], [true, "기본 아티스트 만들기"]);
await shot("s7-artists-seed.png");
const seedN = (await callsOf("orchestration_artists_seed")).length;
await clickAt(`document.querySelector('${OA} [data-artists-seed]')`);
await waitFor(`document.querySelectorAll('${OA} [data-artist-card]').length === 2`, 4000);
const seeded = (await callsOf("orchestration_artists_seed")).slice(seedN);
check("[기본 아티스트 만들기] — 씨앗 op 하나(화면 언어 이름) · 줄 둘 · 단추 걷힘",
  [seeded.length, seeded[0]?.names?.implClaude, await ev(`!!document.querySelector('${OA} [data-artists-seed]')`)], [1, "구현", false]);

// 6단계 — agy 는 깔렸을 때만 CLI 고르기에 나온다(씨앗에는 없다). 깔리지 않은 기기는 둘.
const cliChoices = () => evj(`JSON.stringify([...document.querySelectorAll('${OA} [data-artist-cli]')].map((b) => b.dataset.artistCli))`);
await clickAt(`document.querySelector('${OA} [data-artists-create]')`);
await waitFor(`document.querySelectorAll('${OA} [data-artist-cli]').length >= 2`, 4000);
check("agy 가 없는 기기 — CLI 둘", await cliChoices(), ["claude", "codex"]);
check("씨앗에는 agy 가 없다", seeded.length === 1 && (await ev(`JSON.stringify(window.__orch.artists.map((a) => a.cli))`)), JSON.stringify(["claude", "codex"]));
// 다른 분류를 거쳐 다시 들어오면 CLI 목록을 새로 읽는다
// 남은 앨범 작업 폴더 정리 — 설정 › 아티스트에는 줄이 없고 명령 팔레트 항목으로. 병합한 앨범(RUN) · 버린 앨범(RUN2)만 · 병합도 버림도 아닌 끝난 앨범(RUN3)은 폴더가 남아도 절대 넣지 않는다
const RUN3 = "run-tile-0003";
await ev(`(() => { const S = window.__orch; S.details['${RUN3}'] = { ...structuredClone(S.details['${RUN2}']), runId: '${RUN3}', name: '병합 안 한 앨범', state: 'done', merged: false, discarded: false, worktreesLeft: 2 };
  S.cleanPreview['${RUN3}'] = S.cleanPreview['${RUN2}']; window.__orchBump('${RUN3}'); return 1; })()`);
const previewN = (await callsOf("orchestration_cleanup_preview")).length;
await ev(`(window.__orch.agyInstalled = true, 1)`);
await ev(`(async () => (await ${OVL}).openSettingsAt('ai'))()`);
await sleep(300);
await ev(`(async () => (await ${OVL}).openSettingsAt('artists'))()`);
// 새 아티스트 편집은 펼친 그대로 남아 있다(다시 누르면 접힌다)
await waitFor(`document.querySelectorAll('${OA} [data-artist-cli]').length === 3`, 5000);
check("agy 가 깔린 기기 — CLI 셋", await cliChoices(), ["claude", "codex", "agy"]);
check("설정 › 아티스트 — 정리 줄 없음 · 미리 보기를 읽지 않는다",
  [await ev(`!!document.querySelector('${OA} [data-artists-cleanup]')`), (await callsOf("orchestration_cleanup_preview")).length - previewN], [false, 0]);
const KEYS = importApp("app/keys.svelte.ts");
await ev(`(async () => (await ${KEYS}).runAction('album-leftover-cleanup'))()`);
await waitFor(`!!document.querySelector('[data-run-cleanup]')`, 5000);
check("팔레트 '남은 앨범 작업 폴더 정리…' — 병합한 앨범(완료 · 중단) · 버린 앨범만 · 병합 안 한 앨범은 미리 보기조차 읽지 않는다 · 같은 정리 창",
  [[...new Set((await callsOf("orchestration_cleanup_preview")).slice(previewN).map((a) => a.runId))].sort(), await ev(`!!document.querySelector('[data-run-cleanup] [data-cleanup-album]')`)],
  [[RUN, RUN2, RUN4].sort(), true]);
await sleep(200);
await shot("s9-leftover-cleanup.png");
await clickAt(`[...document.querySelectorAll('[data-run-cleanup] .foot button')].find((b) => !b.hasAttribute('data-cleanup-ok'))`);
await waitFor(`!document.querySelector('[data-run-cleanup]')`, 3000);
await clickAt(`document.querySelector('${OA} [data-artist-cli="agy"]')`);
await waitFor(`document.querySelector('${OA} [data-artist-cli="agy"]')?.getAttribute('aria-pressed') === 'true'`, 3000);
check("agy 고름 — 이름 Antigravity · 모델 비움(기본)", [await ev(`document.querySelector('${OA} [data-artist-cli="agy"]')?.textContent.trim()`),
  await ev(`document.querySelector('${OA} [data-artist-model] input, ${OA} input[data-artist-model]')?.value ?? ''`)], ["Antigravity", ""]);
await shot("s8-artist-agy.png");

check("콘솔 오류 0", errors, []);
check("Svelte 경고 없음(state_unsafe_mutation · assignment_value_stale · derived_inert 등)", svelteWarnings, []);

// 목업 장면 2 · 3 · 4 — 같은 Edge 에서 목업 파일을 열어 창 그림만 찍는다(비교용 · 판정 없음). 글꼴은 CDN 이라 없으면 기본 글꼴로 선다.
{
  const fs = await import("node:fs");
  const path = await import("node:path");
  const outdir = process.argv[2] ?? "out";
  const shotScenes = async (file, nos, prefix) => {
    const m = path.resolve(file);
    if (!fs.existsSync(m)) return;
    await send("Page.navigate", { url: "file:///" + m.replace(/\\/g, "/") });
    await sleep(2500);
    for (const no of nos) {
      const r = await evj(`(() => { const s = [...document.querySelectorAll('.scene')].find((x) => x.querySelector('h2 .no')?.textContent === '${no}'); const w = s?.querySelector('.win');
        if (!w) return 'null'; const b = w.getBoundingClientRect(); return JSON.stringify({ x: b.left + scrollX, y: b.top + scrollY, width: b.width, height: b.height }); })()`);
      if (!r) continue;
      const cap = await send("Page.captureScreenshot", { format: "png", clip: { ...r, scale: 1 }, captureBeyondViewport: true });
      if (cap.result?.data) {
        const p = path.join(outdir, `${prefix}${no}.png`);
        fs.writeFileSync(p, Buffer.from(cap.result.data, "base64"));
        console.log("PNG " + path.resolve(p));
      }
    }
  };
  await shotScenes("output/mockups/orch-chat-continuity.html", ["B", "C"], "mock-cont-");
  // 도구 줄 목업 A칸(s2-producer-tools 와 나란히)
  const tools = path.resolve("output/mockups/orch-producer-tools.html");
  if (fs.existsSync(tools)) {
    await send("Page.navigate", { url: "file:///" + tools.replace(/\\/g, "/") });
    await sleep(2500);
    const r = await evj(`(() => { const w = document.querySelector('.tag.rec')?.closest('h2')?.parentElement?.querySelector('.tile'); if (!w) return 'null';
      const b = w.getBoundingClientRect(); return JSON.stringify({ x: b.left + scrollX, y: b.top + scrollY, width: b.width, height: b.height }); })()`);
    const cap = r ? await send("Page.captureScreenshot", { format: "png", clip: { ...r, scale: 1 }, captureBeyondViewport: true }) : null;
    if (cap?.result?.data) {
      const p = path.join(outdir, "mock-tools-A.png");
      fs.writeFileSync(p, Buffer.from(cap.result.data, "base64"));
      console.log("PNG " + path.resolve(p));
    }
  }
  const mock = path.resolve("output/mockups/orch-in-tile.html");
  if (fs.existsSync(mock)) {
    await send("Page.navigate", { url: "file:///" + mock.replace(/\\/g, "/") });
    await sleep(2500);
    for (const no of ["2", "3", "4"]) {
      const r = await evj(`(() => { const s = [...document.querySelectorAll('.scene')].find((x) => x.querySelector('h2 .no')?.textContent === '${no}'); const w = s?.querySelector('.win');
        if (!w) return 'null'; const b = w.getBoundingClientRect(); return JSON.stringify({ x: b.left + scrollX, y: b.top + scrollY, width: b.width, height: b.height }); })()`);
      if (!r) continue;
      const cap = await send("Page.captureScreenshot", { format: "png", clip: { ...r, scale: 1 }, captureBeyondViewport: true });
      if (cap.result?.data) {
        const p = path.join(outdir, `mock-s${no}.png`);
        fs.writeFileSync(p, Buffer.from(cap.result.data, "base64"));
        console.log("PNG " + path.resolve(p));
      }
    }
  }
}
done();
