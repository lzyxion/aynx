# 아키텍처

[`AGENTS.md`](../AGENTS.md) 의 "아키텍처 한눈에" 의 전문이다. 요약과 어긋나면 여기 문장이 기준이다.
보안 제약의 전문은 [invariants.md](invariants.md) 에 있다.

**고칠 파일은 지도에서 먼저 찾는다** — 백엔드 [docs/modules.md](modules.md) ·
프런트 [docs/modules-frontend.md](modules-frontend.md) (층별 표 · 현재 층 위반 · "어디를 고치나").
불변식은 각 파일 머리말에 있다. 아래는 방향만 잡는 몇 줄이다.

<a id="arch-frontend"></a>
## 프런트

**프런트 (`src/lib/`)**
- 큰 모듈은 폴더로 나누고 **옛 경로를 배럴로 남긴다** — 자식은 배럴을 부르지 않는다
  (규칙: [docs/modules-frontend.md](modules-frontend.md) 의 "배럴 규칙").
- 타일 배치는 **이진 분할 트리**: 순수 트리·스펙은 `session/`(`spec.ts` · `tree.ts` · `tree-edit.ts` …,
  `session.ts` 는 배럴), 순수 기하는 `layout.ts`, 둘 다 필요한 조작은 `tree-ops.ts`. 키바인딩은 `keybindings.ts`.
- `app/` 은 도메인 상태 모듈(tabs · panes · sessions · hosts · prompts …), 큰 화면의 조각은
  `pane/`(PaneHost) · `term/`(Terminal) · `console/`(대시보드) · `dialogs/`(`+page` 모달) · `settings/model/`(설정 모델).
- 호스트 · 프로젝트 · 설정은 타일 트리 밖에 **떠 있는 독**이다(`Dock.svelte` + `app/dock.svelte.ts`) →
  [docs/log/2026-09-25-unified-dock.md](log/2026-09-25-unified-dock.md).

<a id="arch-backend"></a>
## 백엔드 — 세션

**백엔드 (`src-tauri/src/`)**
- 세션: `server/`(세션 서버 — serve·sessions·ssh_ops·tunnel·hub·credit·proxy·client·launch) · `pty.rs`(로컬 자원) · `ssh.rs` + `ssh/`(원격) ·
  `headless.rs` · `ssh_pool.rs` · `port_forward.rs` · `db/`(쿼리 타일) — **로컬·SSH·풀·포워드·헤드리스·DB 는 모두 세션 서버 프로세스에 산다.**
  GUI 가 원격에 닿는 길은 서버 op `ssh_exec`(명령은 GUI Rust 고정 조립 함수만)와 SFTP 채널 터널뿐이다. `reap.rs`(누수 그물) · `handoff.rs`(창 간 이관).
  원격 채팅 타일은 세션 서버가 공유 운반 임대(`acquire_shared`) 하나만 열고 그 위에 SFTP 와 중계 exec 만 싣는다(PTY 없음 · 포워드는 Aynx MCP 가 쓰는
  신호와 같은 `-R` 하나).
  운반이 끊겨도 원격 채팅 항목은 살아 있고(원격 CLI 는 돈다) 중계 `status` 와 읽은 바이트 자리의 `attach` 로 다시 붙으며, 자동 다시 붙기는 사람의 열기가
  묻지 않고 쓰는 자격(키 · ssh-agent · 볼트가 열려 있을 때의 값)만 쓴다.

<a id="arch-mcp"></a>
## MCP 와 오케스트레이션

- `mcp.rs` + `mcp/` 는 **읽기·계획 + 오케스트레이션 조율**(역할별 토큰 — 프로듀서 채팅: 귀속 앨범 이어받기, 조정자: 작업 정의·작업자 띄우기·이어지는 지시(resume 턴)·완료, 작업자: 자기 보고, 검토자: 판정).
  프로듀서 · 쓰기형 작업자 · 검토자는 **자기 Run 의 [공용 보드](#arch-orch-screen)** 에만 `post_board` · `read_board` 를 쓴다(타일 토큰에는 없다).
  `/mcp` 인증 순서(`mcp/http.rs`): 전역 토큰 → **타일 토큰**(`Caller::Tile{stream}` · 요청마다 회차 확인) → **채팅(사이드 · 프로듀서 · 채팅 타일 — 종류 · 세대는 표에서 ·
  `Caller::Producer{chat, proc}` · `Caller::ChatTile{chat, proc}`)** → 작업자 · 검토자 턴 토큰. **프로듀서 채팅**의 목록 = 13(작업안 여섯은 앨범 구성 칸 "프로듀서 작업안 도구"를 켰을 때만 —
  기본 꺼짐 · 띄울 때 고정 · 호출마다 지금 값으로 재판정 `producer-plan-tools-off`) + DB(늘 일곱 · 권한은 호출마다 서버 판정) + `adopt_run` + 조율 도구 전부(처음부터 고정 —
  조율은 그 채팅 세대가 서버 표에서 산 Run 의 조정자로 묶였을 때만 `orchestration/tile.rs` · 요청마다 **필수 `runId` · `gen`**, `get_run` 만 생략 가능해 둘을 돌려준다 ·
  아니면 `not-coordinator`). **로컬 AI 타일(터미널 · 채팅 모양) · 감싸개 셸 타일은 13 + DB + 등록 요청 `request_mcp_server`**(읽기 · DB · 작업안 도구는 전역과 같은 판정 · 조율 도구 없음 — 불러도 모르는 도구 ·
  채팅 타일의 `initialize` 안내는 첫 부분에 도구 선택법을 두고 승인 · DB · 스웜 안내까지 4,096자 이내로 유지한다. 채팅 타일의 `tools/list`는 세션 · DB 읽기 도구 13개의 설명을 줄이고 `list_sessions`에만 찾기용 선택 인자 `brief`를 더한다. 생략하면 전체 목록이고 권한 판정과 승인 힌트는 같다.
  여러 워커에게 맡기는 일은 사람이 로컬 채팅 타일에서만 시작할 수 있다고 안내한다. 화면에서 쓰는 명령은 `/swarm`이고 타일 메뉴에는 [스웜으로 맡기기]가 있다 — 시험
  `tile_token_cannot_open_or_coordinate`). 사이드 채팅은 세션 읽기 일곱과 자기 방의 `read_room` · `list_linked_tiles` · `read_chat_tile_summary` · `propose_tile_dispatch`. **목록은 조정자가 돼도 바뀌지 않는다**(Codex 는 대화 중 목록 갱신을 받지 않는다 — `list_changed` 에
  기대지 않음). CLI 미리 허용(타일 도구 · 조율 도구 — Claude `--allowedTools` · Codex `approval_mode`)은 프로듀서 실행 재료(`server/producer/launch.rs` `preallowed`)에만 있다 —
  타일 autorun · 감싸개 셸 타일의 장식 파일 · 채팅 타일 실행 인자에는 없다(시험 `tile_autorun_has_no_coordination_preallow`).
  도구 노출 · 미리 허용 · 서버 판정은 **세 겹 별개**다(판정은 늘 서버 — `orchestration/start.rs` · `tile.rs`). 전역 토큰(`mcp.json`)의 목록은 바뀌지 않는다.
  조율 도구 스키마 합은 7.5 KB 이하(시험 `coordination_schemas_fit_budget`) — 긴 계약은 INSTRUCTIONS 의 오케스트레이션 절(프로듀서 채팅만 받는다).
  명령 실행·승인·키 전송 도구는 없다. 지금 선 것은 프로듀서 채팅의 `adopt_run` ·
  조정자 `get_run`·`create_task`·`update_task`·`wait_run`·`spawn_worker`·`stop_worker`·
  `send_prompt`(이어지는 지시 = resume 턴 — `orchestration/resume.rs`) · `read_worker` · `get_diff`(고정 보고 커밋의 파일 목록과 패치 — 읽기 전용) ·
  `complete_run`(서버 `completable` 판정 · 남은 idle 은 닫음 · 결과 `export{ok, branch | reason}` — 내보내기 실패도 Done · `serverTemp` 는 서버 임시 자리만 센다 — 작업자 worktree · 브랜치는 사람 [정리]) · 작업자 `get_task`·`commit_changes`·`report_done` · 검토자 `get_task`(검토 지시서)·`get_diff`(고정 대상만)·`report_review`(pass · changes-requested · 찾은 것 ≤20) 이다(`src-tauri/src/orchestration.rs` · [docs/log/2026-10-14-orchestration-design.md](log/2026-10-14-orchestration-design.md)).
  작업자 worktree 는 서버가 만들고 정리는 사람 — 남은 것은 사람의 [worktree 지우기] op ·
  공통 구현 `orchestration/worktree.rs`.

조정자와 검토자는 각자 `get_diff(inline=true)`로 보고의 파일 목록과 전체 패치를 한 번에 요청할 수 있다. 검토자는 자신의 고정 대상만 읽는다.
목록이 온전하고 전체 패치가 32 KiB 이내일 때만 `patch`를 붙인다. 목록 응답의 `truncated`는 목록의 잘림을 나타낸다.
`patch`가 없으면 같은 보고의 파일별 `path`와 `page`로 1부터 `pages`까지 읽는다. 목록이나 파일별 패치가 잘렸다면 전체를 확인한 것으로 보지 않는다.
`path`를 주면 파일별 조회가 우선한다. 기본 목록과 진행 칸은 패치를 요청하지 않는다.

조정자가 `get_run(compact=true)`로 읽으면 통과한 검증 출력만 생략하고 `snapshot`을 돌려준다. 다음 `wait_run`에 그 값을 `base`로 보내면
서버가 직전 보기 하나와 현재 보기를 비교한다(`orchestration/delta.rs`). `changes.set`은 필드를 통째로 바꾸고 `changes.rows`는 배열의 0부터 센 위치 또는
객체 키로 항목을 바꾸거나 추가한다. 빠진 필드는 유지한다. 기준이 어긋나면 `run`으로 전체를 다시 준다. 이후에는 응답의 새 `snapshot`을 쓴다.
`wait_run`에 `base`와 `fields=true`를 함께 주면 `tasks`와 `attempts`의 같은 위치·같은 id인 행을 더 작게 보낼 수 있다.
`changes.fields`에서 배열 이름과 0부터 센 위치로 행을 찾고 id를 확인한 뒤, `set`에 있는 필드를 통째로 교체하고 `unset`에 적힌 키를 지운다.
`null`도 값이다. 새 행이나 순서가 달라진 행, 쪼개도 작아지지 않는 행은 `changes.rows`로 받는다. id가 맞지 않으면 `get_run`으로 다시 읽는다.
`fields`를 생략하면 이전의 행 단위 계약을 유지한다.
중단·실패·조정자 교체 시 기준을 버린다. `latestSeq`는 대기와 깨움 확인용이며 차이를 계산하는 기준이 아니다. 이전과 같이 옵션 없이 호출하면
통과한 검증의 출력 꼬리까지 포함한 전체 보기를 읽는다. 사람의 진행 칸도 전체 보기다.

조정자는 처음에 `get_run(progress=true)`로 진행 보기를 받고, 작업자를 띄운 뒤에도 그 기준으로 `wait_run`을 이어 간다.
진행 보기는 `compact`에서 시도별 실행 인자·대화 id·프로세스 id·스트림·검토 임시 경로를 빼고 턴 이력 대신 인자를 제외한
마지막 턴(`lastTurn`)만 보낸다. 판정 본문은 `reviewState`의 `reviewId`로 `reviewReports`에서 찾는다. 유효한 기준을 쓸 때만
이 방식을 이어받는다. 기준이 맞지 않으면 기존 `compact` 전체를 받는다. 턴 이력이 필요하면 `compact=true`만 지정해 다시 읽는다.
진행 보기의 `accepted`·`reviews`·`reviewReports`·`jobs`에서 `reportId`로 찾은 보고와 같은 `attemptId`·`commitOid`·`baseCommitOid`는
생략한다. `jobs.reportCommit`도 보고의 `commitOid`와 같을 때만 생략한다. 판정이나 통합 결과는 별도로 확인한다.
검토자 시도와 `reviewOf`의 `baseCommit`이 보고의 `baseCommitOid`와 같으면 생략한다. 판정이 나온 `reviewState`의 시도와 시각은
`reviewId`로 `reviewReports`에서 읽는다. `jobs`의 `old`·`candidate`는 같은 `jobId`와 `reportId`의 `accepted`에 있는
`integrationParent`·`integrationCommit`과 각각 같을 때만 생략한다. 실패·보류·승인과 검증 결과는 남긴다.
서버가 직전 스냅샷 하나만 유지하므로 조정자는 대기를 병렬로 보내지 않는다. 작업자 대화는 보고와 변경 내역으로 풀리지 않는 문제나 실패를 진단할 때만 조회한다.

검토자 `spawn_worker`와 마지막 수락 `update_task(state=accepted)`에 선택 인자 `waitBase`로 최신 `snapshot`을 보내면 쓰기가 성공한 뒤
각각 `reviewer_idle`·`settled_idle` 조건으로 최대 60초 기다린다. 한 호출에 한도는 한 번만 세고 대기 자리 제한은 그대로다.
조정자가 요청한 검토나 수락만 실행한다. `wait`는 `fields=true`인 `wait_run` 응답이며 다음 기준은 `wait.snapshot`이다.
쓰기 결과의 `latestSeq`는 쓰기 시점이고 읽음 확인은 `wait.latestSeq`까지만 한다. 판정 누락·반려·대상 교체·승인 대기 등은
`needsAttention`을 확인한다. `satisfied`는 대기 조건만 뜻하므로 판정, 통합 결과, `completable.ok`를 따로 본다.
만료 시 기존 `wait_run`으로 이어 간다. 동시 대기·기준 소실·취소 등으로 `waitSkipped`가 오더라도 쓰기는 이미 성공했다.
다시 쓸 필요 없이 다음 유효한 조회에서 `get_run`으로 기준을 복구한다. 같은 요청의 재시도는 기존 쓰기 결과만 재사용하고 대기 응답은 영속화하지 않는다.

조정자의 세션·DB 읽기 도구는 설명만 줄이고 인자·권한 힌트와 호출 시점의 판정은 공통이다. 작업안 안내는 해당 프로세스의 도구 목록에
작업안 도구가 있을 때만 싣는다. 공용 보드 멘션과 커서 사용법은 역할별 지시에 둔다.

최신 기준으로 `wait_run`의 일반 대기(`any`)가 사건 없이 만료되면 서버가 `canYield`를 안내할 수 있다. 남은 작업이 모두 쓰기형 워커의
실행 중인 시도이고, 승인 대기나 보류가 없고, 깨움 루프가 현재 상한을 확인해 여유가 있을 때만 안내한다. 조정자는 다른 할 일이 없으면
턴을 끝내고 기존 자동 깨움을 이용한다. 특정 조건이나 보드 글을 기다리는 경우에는 계속 대기한다. 안내 자체는 깨움을 예약하거나 커서를 옮기지 않는다.
`wait_run(until=quiet)`은 워커 기동 직후에 쓴다. 기본 2초이며 `base`가 필요하고 작업·시도 필터는 받지 않는다.
기준부터 이어지는 장부에 조정자의 작업 생성·쓰기형 기동만 있으면 기다렸다가 변경을 함께 돌려준다. `afterSeq`로 중간 사건을 건너뛰지 않는다.
다른 사건이 생기거나 기준·장부가 끊기면 바로 반환한다. 조용히 만료된 경우에만 일반 대기와 같은 깨움 가능 여부를 확인한다.

진행 칸의 **측정 토큰**은 세션 서버가 실행된 동안 끝난 턴에서 CLI가 보고한 수치다(`orchestration/usage.rs`). 조정자·워커·검토자별 합계와
시도별 상세에 캐시 외 입력·캐시 읽기·캐시 쓰기·출력과 측정한 턴 수를 둔다. 같은 시도를 이어가면 합산하고 재시도는 구분한다.
화면의 신규 입력은 캐시 외 입력과 캐시 쓰기의 합이다. 전체 토큰은 신규 입력·캐시 읽기·출력을 더한다. 스웜 전체는 역할별 합계에서만 계산한다.
분기·재개 전의 누적량과 맥락 점유량은 더하지 않는다. **MCP 호출 통계**는 해당 Run에 귀속된 Aynx 세션 서버 도구별 호출 수·오류 수와
응답 텍스트의 UTF-8 바이트 합계다. 오류 응답도 포함하며 JSON-RPC 봉투는 제외한다. 목록에 없는 도구명은 `(unknown)`으로 묶는다.
두 통계는 서버 메모리에만 두고 조정자 응답, Run 영속 파일, 감사에는 넣지 않는다. 집계로 Run 순번을 올리거나 조정자를 깨우지 않는다.

<a id="arch-orch-screen"></a>
### 오케스트레이션 화면 구성

**화면은 한 자리 — 타일 안이다**(2026-12-13 — 오케스트레이션 탭 · [크게 보기]는 걷었다): 원격 창에서도 로컬 채팅 타일의 `/swarm` 은 재확인(REAUTH) 뒤 메인 PC 주 창이 받아 시작한다. SSH 채팅 타일에서는 시작할 수 없다.
로컬 Claude · Codex · agy 채팅 타일에서 사람이 `/swarm <목표> [@워커…]` 를 보내면(`/` 메뉴의 `swarm` 줄 · 멘션 칩 — `chat-tile/ChatTileAlbumMenu.svelte`) 그 자리 잎이 그 스웜의 **조정자 채팅 잎**(`kind:"producer"` ·
`ProducerSpec.runId` — 머리줄 · 탭은 그 CLI 아이콘과 이름 그대로 · 머리줄 오른쪽 헤드폰 표지 · 스웜 모드 칩)으로 바뀌고 같은 탭 오른쪽에 **진행 칸**(`kind:"run"` 잎 · `player/AlbumPane.svelte` — 스웜의 유일한 화면)이 열린다(`app/album-tile.svelte.ts`).
진행 칸 머리에 중단 · 일시정지/재개 · 조정자 응답 끊기 · 병합 · 권한 · ⋯ 메뉴가 있다. 그 아래에 권한과 한도, 공유 워크트리 표시, 워커별 활동(`SwarmRosterStrip`)을 둔다.
**공용 보드**(`player/AlbumBoard.svelte`)가 첫 탭이다. 대화와 시스템 기록을 필터로 나누고, 빠른 호출과 `@` 자동 완성으로 멘션을 넣는다. 입력 칸 위의 워커 승인 카드는 한 장씩 넘기거나 접을 수 있다.
**작업 · 병합** 탭에서는 작업 줄 아래에 해당 요청을 모두 표시한다. 어느 탭에서든 사람이 같은 `WorkerApprovalCard`로 [한 번 허용] · [이 스웜 동안 허용] · [거절] 중 하나를 결정한다.
로컬 Claude · Codex 터미널 AI 타일은 타일 메뉴 [스웜으로 맡기기] = 채팅 모양 전환 + 입력 칸에 `/swarm ` 채움(보내기는 사람). 스웜이 끝나면
(완료 · 중지 · 버림) 조정자 프로세스가 닫히는 대로 같은 자리가 **저절로 일반 채팅 타일**이 된다(`ProducerLeaf` → `continueAsChat` — Claude · Codex 는 조정자 대화 resume,
agy 는 저장소 폴더로 `session/fork` · 모델 · 강도 · 권한 모드는 조정자 것을 잇고 Codex 는 모드가 없으면 묻는 읽기 전용 · 프로세스는 다음 말에 뜬다 · 스웜 구간 · 진행 칸은 남는다). 스웜을 모아 보는 곳은 없다 — **지난 대화 목록**(채팅 타일 ⋯ › 지난 대화 · 프로젝트 시작 화면 ·
폰)의 그 대화 줄에 표식(진행 중 · 승인 대기 n · 멈춤 · 병합 대기)이 붙고(스웜 하나에 줄 하나 · Codex · agy 조정자 대화는 Run 의 저장소 폴더 줄로 — 재료는 Run 요약의
`producerConvs` · `chatConvs` · `merged` · `discarded` · `approvalsPending`, 사람 목록에만 · 버린 앨범은 표식 없음), 그 줄을 열면 돌고 있는 앨범은 프로듀서에 다시 붙고 끝난 앨범은 그 대화를 채팅 타일로 열며 오른쪽 진행 칸이
함께 선다(`app/convo-albums.svelte.ts`). 옛 오케스트레이션 탭(`orch` 표지)은 배치 파일을 읽을 때 그 탭째 버린다. 사람 필요 알림은 진행 칸의 그 작업 보기로 간다(`openAlbum`).
**워커 편집은 설정 › 에이전트**(`settings/ArtistsSection.svelte` — 목록 · 줄을 누르면 그 자리 편집), 스웜 구성은 [스웜 권한] ·
조정자 타일의 모드 칩뿐이다. 워커가 0명이면 `/swarm` 보내기와 설정의 [기본 에이전트 만들기]가 설치된 CLI 로 기본 둘(작업형 · 판정형)을 만든다
(`orchestration_artists_seed`). 화면 용어는 스웜(Run) · 작업(Task) · 워커(Worker) · 조정자(Coordinator)다. **조정자 수명은 스웜** — 탭 닫기 · 조정자 타일 · 진행 칸 닫기 · 화면 이동 · 창 이관은 구독만 풀고, 같은 스웜을 다시 열면
같은 chat · conv 에 재부착한다(새 open · 첫 말 없음). 사람이 조정자 채팅만 끝내는 입구는 없다(조율을 막으려면 진행 칸 머리의 ❚❚ · 끊기는 ✕) · 스웜 끝은 쉬는 순간 닫거나
10분 뒤 끊고 닫는다 → [docs/log/2026-10-30-orchestration-album-first.md](log/2026-10-30-orchestration-album-first.md) 4절 · 5절 ·
[docs/log/2026-12-13-orchestration-in-tile.md](log/2026-12-13-orchestration-in-tile.md) 5.1 · 5.2.

**공용 보드**(2026-12-15 사용자 결정)는 스웜마다 하나다(`Run.board` — `run-<id>.json` 에 본문까지 함께 저장). 사람은 진행 칸에서 같은 보드에 쓴다(Tauri `orchestration_board_post` · 원격 ALLOW).
입력 칸에서 `@worker`(이름이 worker 인 작업자) · `@coordinator` · `@all` 로 직접 부를 수 있다.
서버는 작업자 승인 대기(`worker-needs-approval`)와 그 결과 · `blocked` · 완료 보고(`report_done`) · 판정(`report_review`) · 통합 결과를 `system` 글로 남긴다.
승인 대기는 프로듀서도 깨우지만 **카드에 답하는 길은 사람의 `orchestration_worker_approval_decide` 뿐**이다(원격 REAUTH — [전문 4](invariants.md#inv-4) · [전문 13](invariants.md#inv-13)).
보드 글의 감사에는 글쓴이 · 종류 · 길이 · `sha1` · 멘션 수만 남긴다(본문 · 비밀 값 · 토큰 없음). `read_board` 가 읽는 것은 보드 글뿐이다 — 작업자 대화 기록의 MCP 출구는 여전히 조정자의 `read_worker` 하나다([전문 9](invariants.md#inv-9) · [전문 10](invariants.md#inv-10)).

사람 · 조정자 · 쓰기형 작업자 · 검토자 모두 `@coordinator` · `@all` · `@<워커 이름>` · `@<임시 역할 이름>` · `@#<작업 번호>` · `@<attemptId>` · `@<taskId>` 로 부른다(자기 멘션은 무시).
`@coordinator` · `@조정자` · `@producer` · `@프로듀서` 는 모두 `MentionTarget::Producer` 하나로 묶는다(영문 대소문자 무시).
**서버는 보드 본문을 다른 에이전트의 stdin · 프롬프트에 넣지 않는다.** 멘션으로 [프로듀서](#arch-orch-spawn) · [쓰기형 작업자](#arch-orch-workers)를 깨울 때는
글 id(`msg-…`) · 보드 순번 · 글쓴이(역할 · 이름표) · 글 종류만 앱의 고정 문장에 넣어 `read_board` 로 읽고 답하라고 알린다.
서버는 id · 순번 · 이름표를 그 Run 의 장부와 맞춰 보고 역할 · 종류는 허용된 열거 값만 쓴다.
`read_board`가 준 `nextAfterSeq`는 같은 필터의 다음 `afterSeq`로 쓴다. 전체 글과 내 멘션의 읽은 위치는 따로 유지한다.
이 둘은 보드 순번이며 `wait_run(until=board)`의 `afterSeq`는 Run 사건 순번이다.

<a id="arch-orch-roles"></a>
### 역할

조정자는 `spawn_worker` 에서 **역할**(`orchestration/roles.rs`)을 두 가지로 고른다(2026-12-15 사용자 결정). 작업자 · 판정형은 **Run 의 저장소 신원이 그대로일 때만** 뜬다(`repo-changed`).

- **앨범 멤버** — `spawn_worker{role:<아티스트 id>}` 로 그 앨범에 들인 아티스트의 id 만 고른다. 등급 · 허용 명령은 앨범 구성, CLI · 종류(쓰기형 · 판정형) · 모델 · 강도 · 지침은 아티스트 목록에서 서버가 붙인다(옛 최상위 `cli` 인자 · `role:"reviewer"` 는
  `bad-args` · 앨범에 없으면 `unknown-role` · 읽기 등급 작업형은 `role-read-only`). CLI · 종류는 Attempt 사본에 고정(바뀌면 다음 턴 `role-changed` · 지우면 `role-removed`), 나머지는 턴마다 지금 값.
- **임시 역할** — `spawn_worker{adhoc: {name, kind?, cli?, model?, effort?, instructions?}}` 로 정한다. 그 Run 의 Attempt 에만 두고 `orchestration-artists.toml` 에 쓰지 않는다.
  CLI 는 설치된 지원 CLI 만(생략하면 프로듀서의 CLI · agy 제약 그대로). **Full 은 없고 쓰기형은 최대 `Grade::Edit` · 판정형은 `Grade::ReadOnly`**다.
  사람이 정한 앨범 모드(`AlbumConfig.mode`) · 외부 MCP(`external_mcp`) · 앨범 기억 허용(`Run.album_allows`)을 그대로 따른다([전문 2](invariants.md#inv-2) · [전문 4](invariants.md#inv-4)).

**수락 규칙**(판정형 역할 R 의 pass N — 수락 순간의 지금 앨범 구성)을 못 채우면 조정자 수락은 `accept-rule-unmet{unmet[], reviewsLeft, hint}`, 사람 수락은 넘고 산출물에 면제
(`waived[]`)를 적는다. 반려 수가 되돌림 한도를 넘으면 다시 띄우기가 `rework-limit`.

<a id="arch-orch-review"></a>
### 판정형(검토자)

**판정형(검토자)**(`orchestration/review.rs`)은 Task 의 현재 보고 커밋을 읽기만 하는 **역할 기반 보조 검토 — 독립 보증이 아니다**(같은 계정 ·
이름표 토큰). 작업자 수명과 따로(Task 상태 · `current_attempt` 안 바꿈 · 작업자 한도 밖 · 보고당 · Run 당 동시 하나 · 총 `maxReviews`), 대상 report/OID 고정,
보고 교체 · 반려 · 취소 · 수락이 무효화(늦은 판정은 `stale`). 실행은 작업자 권한 모드와 **무관한 고정 인자 · 헤드리스 턴**(`orchestration/turn.rs` 의 판정형 줄:
Claude `-p --output-format stream-json --verbose --setting-sources "" --tools Read,Grep,Glob --settings {disableAllHooks} --permission-prompts none --strict-mcp-config`
+ 지침 턴 파일 `--append-system-prompt-file`(고정 문장 + 전역 CLAUDE.md 를 읽기만) · Codex `-a never exec --json -s read-only --ignore-user-config --ignore-rules
--disable plugins --disable hooks --skip-git-repo-check` — 세션 · PTY · 타일 · 붙이기 없음 · 턴(= 프로세스)이 끝나면 끝 · 판정 없이 끝나면 종결) · cwd = 서버 빈 폴더 ·
보고 커밋은 Run 자리의 분리 HEAD 읽기 자리(추적 symlink 가 밖이면 거절 `symlink-outside`). 조정자 수락은 지금 앨범 구성의 수락 규칙이 정한다.
`wait_run(until=reviewed)`는 지정한 작업의 활성 검토가 해제되면 돌아온다. 판정 뒤에도 검토자 턴이 끝나기까지 시간이 걸릴 수 있다.
다음 검토를 시작하려면 `wait_run(until=reviewer_idle)`로 Run 전체의 검토자 종료를 기다린다. 이 조건은 작업·시도 필터와 무관하고,
종료 미확인 상태도 기다린다. 종료 자체가 통과를 뜻하지 않으므로 조정자는 판정 결과를 따로 확인한다.
마지막 수락 뒤에는 `wait_run(until=settled_idle)` 한 번으로 지정한 작업의 통합 대기 해제와 Run 전체의 검토자 종료를 함께 확인한다.
두 조건이 충족돼도 통합 성공이 보장되지는 않는다. 완료 전 판정과 `completable.ok`를 확인한다. 새 대기 두 종류는 승인·보류 등으로
조치가 필요하면 만료 전에 `needsAttention`으로 알려 준다. 기존 `settled`와 `reviewer_idle`은 각각 따로 쓸 수 있다.
**실행 중이거나 일시정지한 스웜의 다섯 한도는 사람이 [스웜 권한]에서 바꾼다.** 같은 저장소의 다음 `/swarm`은 바뀐 값을 잇는다.
판 71부터 `orchestration_album_set` · `orchestration_album_widen`의 선택 칸 `next.limits`로 다섯 값을 함께 받는다. 구버전 서버로 보내지 않는다.
서버가 같은 잠금에서 구성 판과 현재 한도를 비교한다. 하나라도 늘면 넓힘이며 변경은 감사와 Run 파일에 남긴다. 작업 수와 후속 턴 수 등 나머지 한도는 고정이다.
조율 시간(기본 120분 · 상한 480분)을 바꾸면 시작 시각부터 조율 마감과 실행 마감(조율 마감 + 기존 유예 시간)을 다시 계산한다.
새 조율 마감이 이미 지났거나 실행 시한이 끝났으면 거절한다. 조율 한도로 멈춘 뒤 시간을 늘려도 사람이 재개할 때까지 멈춰 있다.
조정자가 연결돼 있으면 재개 시 같은 세대에서 깨움을 다시 처리한다. 턴 시한(기본 60분 · 상한 240분)은 다음 턴부터 적용한다.
횟수를 사용량 아래로 줄여도 도는 워커는 유지한다. 새로 띄울 때만 해당 한도를 검사한다. 동시 작업자(`max_concurrent_workers`)는 기본 6 · 상한 8, 누적 작업자(`max_total_workers`)는 기본 20 · 상한 32,
검토(`max_reviews`)는 기본 12 · 상한 30이다(2026-12-15 사용자 결정). 검증 글자는 그 앨범의 첫 검증 작업 전까지만 사람이 [앨범 권한]에서 바꾸고 그 뒤 잠긴다(`verify-locked`). 영속 Run 은 판 4만 읽고 미지원 판은 건너뛴다(로그 한 줄) · 앨범 없는 Run 은 실행 · 수락 · 검증을 못 한다(`run_without_album_is_inert`).
GUI `write` op 는 입력 출처(`keyboard`·`paste`·`mouse`·`protocol` — 프런트 `src/lib/term/input-source.ts`)를 싣는다(원격 웹의 크기 주인 판정 — 키 · 붙여넣기만 주인을 바꾼다. 마우스 보고 · 휠은 셸에 보내되 주인을 바꾸지 않고, 터미널 응답은 사람 입력이 아니다). 작업자 타일이 없으므로 개입 잠금도 없다.

<a id="arch-orch-spawn"></a>
### 서버가 띄우는 것 ①~⑤

**작업자 생성 주체는 AI(조정자의 `spawn_worker`)** 이고, 세션 서버가 **GUI 요청 없이 띄우는 것은 둘뿐**이다 — ① **헤드리스 턴**(작업자 · 해결자 · 판정형 모두 —
셸 없는 CLI 하나 · 파이프 · 창 없음 · **생성과 동시에 Job** · 세션 · PTY · 타일 아님 — `server/workers.rs` 의 `run_turn_blocking` · 턴 = 프로세스 하나 ·
이어지는 지시 · [작업자 멘션 깨움](#arch-orch-workers)은 같은 대화의 resume 턴 · 실행 시한 = 턴을 띄우기 직전의 `Run.limits.turn_minutes` · 판정형은 표준 입력 즉시 EOF, 쓰기형은 stdin 파이프(2026-12-13 — 앱이 지은 줄만:
Claude 는 `turn.rs` 의 `initialize` · 지시 user 줄 · 제어 답, Codex 는 턴마다 새 `codex app-server` 에 `codex_app.rs` 의 `AppLine` — 지시는 argv 가 아니다 · 승인 요청의 답은
`orchestration/worker_ask.rs` 의 서버 판정 또는 사람 결정 op 뿐 — 아래 작업자 절))
② **수락 전 검증 명령**: 사람이 정한 한 줄(`/swarm` 이 같은 저장소 지난번 값을 잇고, 그 스웜의 첫 검증 작업 전까지 사람이 [스웜 권한](Tauri — 넣기 · 바꾸기는 넓힘)에서 정한다 ·
첫 검증 뒤 `verify-locked`)을, 통합 후보마다 **사람이 [검증 실행] 으로 확인했거나 사람이 켠
'검증 자동 실행' 범위 안에서** Run 전용 검증 worktree(분리 HEAD)에서 `cmd /d /s /v:off /c` 하나로(PTY · 세션 아님 · 실행 전 Job 귀속 ·
시한 · 최소 환경 허용 목록 — `orchestration/verify.rs` · `server/os.rs` 의 `verify_spawn`). 헤드리스 턴과 검증의 OS 몸은 `server/os.rs` 의 `spawn_in_job`
하나 — **`SPAWN_LOCK` 아래**, 헤드리스 턴의 환경은 PTY 와 같은 공용 정화(`pty::scrub_env_names`)(시험 `server_spawns_only_turns_and_verify` ·
`headless_spawn_holds_spawn_lock` · `headless_env_uses_tile_scrub` · `verify_command_only_from_the_human_start` · `verify_locked_after_first_verification`).
③ **사이드 채팅 프로세스는 사람 창의 글(`side_chat_send`) 또는 방 대화 · 요약을 켠 로컬 타일 완료의 고정 깨움에서만 선다.**
데스크톱과 원격 창의 사이드 채팅은 대화방만 연다. 사람이 보낸 글과 첨부는 `side_chat_room_send`로 방에 전달한다. 첨부만 보내면 방 목록에는 파일 이름을 표시한다.
터미널 질문과 기기에서 공유한 글 · 파일은 입력 칸에만 채운다. 부팅과 화면 전환에서 예전 `chats.json`이나 일반 채팅 기록을 읽거나 삭제하지 않는다.
방을 만들 때는 CLI 를 띄우지 않는다. 방의 각 멤버는 자기 채팅 프로세스를 쓰며, `side_chat_room` 은 한 방에서 한 번에 한 턴씩 예약한다.
사람이 `@all` 로 부르면 모든 멤버의 턴을 함께 시작한다. 이 동안 `read_room` 은 시작할 때까지의 글만 주고, 서로의 답은 다음 턴부터 읽는다. 이름을 하나씩 부른 글과 캐릭터가 쓴 `@all` 은 차례로 답한다. 사람이 직접 부른 멤버는 최대 라운드를 넘겨도 답하고, 이어지는 자동 대화만 그 수에서 멈춘다.
`send_room_wake` 는 방 id · 순번 · 사유로 재구성한 안내와 일치하는 글만 넘긴다. 멤버는 `read_room` 으로 자기 방의 보드만 읽는다.
[새 대화 시작](`side_chat_room_new_talk`)은 보드에 구분선(`Notice` · `new-talk`)을 남기고 모든 멤버의 프로세스와 토큰을 거둔다. 다음 깨움은 새 CLI 대화로 서고 `read_room` 은 마지막 구분선 뒤만 준다. 보드의 앞 글과 방 설정은 남는다.
판 65부터 사람이 첨부한 그림과 파일을 합쳐 8개, 하나 10 MB까지 받는다. 옛 서버에는 첨부 전송을 거절하고 글만 보내기는 유지한다.
서버는 앱 `attachments/` 안의 실제 파일 경로만 보드에 저장한다. `read_room`은 이 목록도 반환한다. 첨부가 없는 옛 보드에는 새 칸이 필요 없다.
서버는 그 순번의 사람 첨부를 `WakeReason::User`에 묶고 전송 직전에 다시 검증한다. 그림과 멤버 채팅 폴더에 복사한 파일의 고정 경로 줄만 안내에 더한다. 멘션 답 · 자동 토론 · 완료 요약에는 첨부를 이어 싣지 않는다.
타일 완료 안내는 검증한 타일 id · 종류 · 결과와 고정 지시만 더한다. 열린 로컬 채팅 타일의 마지막 완료 답은 메모리에서만 읽는다.
전송 제안은 방 장부에서 승인 · 위임을 확인한 뒤 로컬 타일 전용 함수로 보낸다([전문 4](invariants.md#inv-4)).
셸 없는 CLI 하나 · 고정 인자 ·
같은 `spawn_in_job` · 공용 정화. 방 깨움 외에 stdin 에 닿는 것은 **사람이 보낸 글(+앱 고정 연결 머리글 · 사람이 첨부한 그림 · 파일 — 서버가 앱 첨부 폴더 안의 실제 파일인지 · 하나 10 MB · 합쳐 8개로 다시 확인 · 그림 밖 파일은 서버가 **늘 그 채팅 자기 폴더**(`sidechat/<id>/attachments/` — 갈라 온 채팅도 사용자 저장소에는 쓰지 않는다 · 채팅을 지우면 함께 지워진다)에 사본을 두고 글 끝에 그 경로 줄(`Attached file: …` — 서버가 지은 고정 꼬리)을 붙인다 — 판 32. 갈라 온 Claude 채팅은 cwd 가 다른 폴더라 띄울 때 **그 첨부 폴더 하나의 읽기만** 더한다(`--add-dir` + `Read(//…/**)` — 쓰기 · 실행 · 다른 폴더 허용 없음))과 권한 결정 — 사람의 그 자리 결정, 또는 사람이 그 채팅에 정한 모드 · 허용 목록에 따라 서버가 대신 낸 허용**뿐 — MCP · 오케스트레이션 · AI 문자열에서
stdin 으로 가는 길은 없다(`server/side_chat.rs` — 첫 보내기 때만 띄움 · 프로세스 몸은 공용 코어 `server/chat_proc/` · `Stdin::Pipe` 는 이 코어와 ① 의 쓰기형 작업자 턴뿐 · 시험 `side_chat_stdin_only_human` · `side_chat_env_uses_tile_scrub`). 그 MCP 는 프로세스 세대마다의 **채팅 토큰**(`chat_token.rs` — 자기 방 도구 넷과 세션 읽기 도구 일곱 ·
일반 채팅은 연결한 터미널만, 방은 열린 로컬 타일 전체와 연결한 SSH 터미널만(방별 개별 설정과 연결 합계 최대 8) · SSH 는 호스트 Read 이상 · 판정은 호출마다 서버 · 값은 그 프로세스의 임시 `--mcp-config` · 환경에만 — 시험 `chat_token_never_reaches_frontend`). 외부 MCP 는 **사람이 설정에서 사이드 채팅에 고른 서버만**(세션 서버가 저장된 설정을 직접 읽는다 — op 에 목록 칸 없음 · 사용자 CLI 설정의 서버는 여전히 안 실림 · 비밀 값은 AI 타일과 같은 브로커 — 시험 `side_chat_ops_take_no_server_list`) — 외부 도구는 CLI 에 미리 허용하지 않아 늘 승인 요청이 오고 묻지 않기는 아래 권한 모드(Auto · 허용 목록의
`mcp:<서버>`)로만 — 알고 받은 한계: 사이드 채팅에서 AI 가 읽은 타일 내용이 그 서버로 나갈 수 있다. **권한 모드**(2026-11-20 — `side_chat/perm.rs`):
채팅마다 `Manual`(기본 — 카드로 묻는다) · `Auto`(그 채팅의 권한 요청에 서버가 허용으로 답한다)와 허용 목록(Manual 의 [이 채팅에서 허용] — 종류 넷: 채팅 폴더 밖
읽기 · 파일 바꾸기 · 샌드박스 밖 명령 · MCP 서버 하나 — **종류는 서버가 그 기다리는 요청에서 읽는다**). 저장은 채팅마다 `sidechat/.perm/<id>.json`(채팅 폴더 =
CLI cwd 밖) · 새 채팅은 사람이 마지막에 고른 모드. 바꾸는 길은 **사람의 Tauri 명령 셋**(`side_chat_set_perm_mode` · `side_chat_forget_allow` ·
`side_chat_decide{remember}` — 원격 창도 같은 문 · MCP · 채팅 토큰 · AI 글에는 없다 — 시험 `side_chat_stdin_only_human`). 대신 답하는 것은 지금 카드가 되는
네 종류뿐이고(대화형 도구 · 그 밖 서버 요청은 Auto 여도 어댑터가 거절) CLI 쪽 제한은 그대로다(Claude `--tools` 다섯 · Codex `read-only` + `on-request` ·
금지 인자 없음 — Auto 는 샌드박스 · 도구를 넓히지 않는다). 대신 답한 요청은 카드 대신 끝난 한 줄(`permissionAuto` → `permissionResolved{by: auto | remembered}`)로 남는다.
사람 제어(판 48 — 채팅 타일 ⑤ 와 같은 몸): 압축은 사람 op 하나(`side_chat_compact` — 띄우지 않는다 · 턴 중에는 거절 · 서버가 스스로 압축하지 않는다) · 사람이 MCP 상태 보기를 열 때의
읽기 한 번(`side_chat_mcp_status` — Claude `mcp_status` · Codex `mcpServerStatus/list` 와 그 다음 쪽 · 이름 · 상태 · 인증 낱말 · 도구 수만) · 사람이 모델 메뉴를 열 때의 설정 읽기 한 번(`side_chat_cli_settings` — Claude `get_settings` 의 모델 · 강도 낱말만) · Codex 속도 등급(`side_chat_set_tier` —
stdin 없음 · 턴 몸의 `serviceTierForTurn` 에만). 맥락 사용량 · CLI 기본 모델은 받기만 한다. 셋 다 CLI 쪽 범위(인자 · 도구 · 샌드박스 · Codex 악수의 `experimentalApi:false`)를 바꾸지 않는다.
**셋째 CLI agy**(판 50 — 2026-12-02): 채팅 타일 ⑤ 와 같은 ACP 어댑터의 사이드 갈래(`Agy::side` — `[exe, "acp", "--process-per-session"]` · 실행 파일 `agy_cli::find`). 도구를 좁히는 인자가 없어
띄울 때 모드를 `default` 로 고정한다(세우지 못하면 띄우지 않는다). 세션 열기 줄에 사이드 채팅 토큰의 Aynx 서버 · 사람이 사이드 채팅에 고른 외부 서버(채팅 타일과 같은 재료) ·
agy 가 능력을 알렸을 때만 지침(`_meta.antigravity.systemPrompt.append` — 고정 지침 + 사람 지침 · Codex 와 같은 글 · 같은 상한)을 싣는다. 서버 쪽 고정 규칙 층(`side_chat/agy_side.rs` — 어댑터를 감싼다)이 모드와 무관하게
실은 Aynx 서버의 사이드 채팅 도구 목록을 고정 허용(`permissionAuto{by: fixed}` — 장부에 카드가 서지 않는다)하고, 싣지 않은 MCP 서버 · 목록 밖 · 읽기/검색(`read` · `search`) 밖의 비-MCP 도구는 고정 거절(알림 `denied-by-policy` · Auto 여도)한다.
카드가 되는 채팅 폴더 밖 읽기/검색 · 셸 · 편집 · 고른 외부 도구에는 위의 모드 · 허용 목록이 같은 코드 · 같은 op 로 적용된다(12-02 사용자 결정) — agy 에는 CLI 쪽 제한이 없어 Auto 는 그 채팅의 넷을 모두 허용한다.
갈라 오기 · 기록된 폴더에서 잇기 · 압축 · MCP 상태 · 속도 · 설정 읽기는 없고 자기 대화 잇기(`session/resume`)는 된다. 프로듀서 · 오케스트레이션에는 오르지 않는다.
④ **프로듀서 채팅 프로세스**(프로듀서 채팅 잎 — 타일 안 · 사이드 채팅과 같은 프로세스 코어 `server/chat_proc/` 위의 별도 레지스트리
`server/producer/`)도 **GUI 요청(Tauri → 서버 op `producer_tile_album` · 귀속 채팅의 `producer_chat_send` — `producer_chat_open` 은 resume · adopt 만, 띄우지 않는다)으로만 선다.** 셸 없는 CLI 하나 · 고정 인자 ·
같은 `spawn_in_job` · 공용 정화 · cwd = **그 앨범의 저장소**(Claude — 서버가 Run 에서 읽음 · op 몸의 경로를 믿지 않는다) · Codex 는 **서버 빈 폴더**(신뢰된
저장소의 `.codex/config.toml` 이 MCP · 훅 · 실행 정책을 들여오지 않게 — 저장소 경로는 앱 고정 지침으로). **채팅 타일의 `/swarm`**(`server/producer/tile_album.rs` — 2026-12-13)은
그 타일 대화를 **갈라 와** 프로듀서를 새로 세운다 — 산 채팅 타일 프로세스의 인자 · 도구 · 토큰은 바꾸지 않는다(전문 9): 출발 타일 확인 · 예약(`server/chat_tile/album.rs` `source` —
로컬 Claude · Codex · 쉬는 때만 · 예약 동안 그 타일의 새 턴은 `tile-moving`) → 칩 → 앨범 모드(계획 · 읽기 전용은 `plan-mode` · `read-only-mode`) → 저장소 = 대화의 기록된 cwd 의
git toplevel(주 저장소 · 대화가 없으면 타일 폴더 · Codex 조정자 임시 폴더면 Run 장부의 저장소, 보관 뒤에는 재개 때 검증한 타일 폴더) → 서버가 구성(`orchestration/album_tile.rs`) → 새 `pc-` 채팅 · 새 세대로 Claude `--resume --fork-session` · Codex `thread/fork` →
Run 확정 · 첫 말(목표) → **그 뒤에** 출발 타일 항목을 닫는다(토큰 먼저 — 실패면 예약만 풀고 타일은 그대로 · 같은 `(tile, clientId)` 재시도는 첫 결과 · 시험
`tile_album_order_in_source` · `tile_album_from_conversation`). 산 프로듀서가 쥔 대화는 채팅 타일 · 사이드 채팅이 resume 하지 못한다(`conversation-in-use`) — 갈라 온 **Codex** 프로듀서의 첫 사람 글 앞에는 **앱 고정 지침 머리글**(틀 + 프로듀서 고정 지침 ·
끼우는 것은 서버가 Run 에서 읽은 앨범 저장소 경로와 runId, 사람 op 가 넘긴 화면 언어의 단추 이름(앱 글 `orchestration::screen_names` — 프런트 사전과 시험으로 맞춘다)뿐 — 사이드 채팅 ③ 의 연결 머리글과 같은 종류 · 짓는 곳 `launch::album_fork_brief` 하나 · 붙이는 곳 전송기 하나 · AI 문자열 없음 ·
지침 없이 시작한 대화를 `thread/fork` 하면 `developerInstructions` 가 서지 않는다 · 시험 `producer_fork_brief_fixed`). **사람 입력과 깨움은 서버의 단일 전송 예약 경로를 사용한다. CLI에 보냈지만
아직 턴 시작이 확인되지 않은 입력도 실행 중으로 취급하며, 전송 예약 전에 접수된 사람 입력을 깨움보다 우선한다. interrupt는 대상 턴의 대기 요청을 취소하고, 취소된 요청의 늦은
응답은 깨움 확인 범위를 전진시키지 않는다. 깨움의 전송·확인·재시도와 Run별 누적 한도는 프로세스 재시작이나 adopt로 초기화하지 않는다**(`dispatch` 하나 — 대기열 · clientId 중복 제거 ·
시험 `producer_stdin_only_human_or_wake`). **앱이 깨움 — 깨움 메시지는 전용 모듈의 생성·검증 경로를 거친 WakeNote를 wake_text 한 곳에서 직렬화한다. 재료는 해당 Run에 속하는
서버 발급 ID, Run 세대, 사건 번호 · 보드 순번, 장부와 맞춘 글쓴이 이름표와 허용된 열거 값뿐이다. Run · Task · Attempt ID는 run-/task-/att- 접두사와 32자리 소문자 hex 형식을 각각 검사한다.
보드 본문·제목·설명·보고·판정·대화·명령·경로·오류 상세 등 자유 글은 싣지 않는다. 열거 값은 AI의 보고에 영향을 받을 수 있으며, 사람의 지시나 승인으로 취급하지 않는다**.
[공용 보드](#arch-orch-screen)의 멘션(`WakeKind::BoardMention` · 글 id `msg-…` 도 확인)과 작업자 승인 대기(`WakeKind::WorkerAwaitingApproval`)도 이 길로만 깨운다(2026-12-15 사용자 결정).
(재료 · 판정 · 장부 = `orchestration/wake.rs` — 장부 줄의
`(actor, action, outcome, target)` 허용 목록(사람의 `album_changed` → `album-changed` 포함) · 시험 `wake_text_takes_no_free_text` · `wake_only_from_ledger` / 시계 · 세 걸음(L4 예약 → L1 판정 · 장부 → L4 같은 전송기) =
`server/producer/wake.rs`). 깨우는 때는 Run running(보류 없음) · 그 자리가 지금 세대로 묶임 · 프로듀서가 쉼(대기열 빔 · 보류 없음 · 권한 대기 없음)뿐이다 — 사람 일시정지 ·
보류 · 조율 한도면 깨우지 않는다. 상한: **사람 말 사이 = `Run.album.wake_max`**(기본 30 · 0 = 끔 · 0~200 · `/swarm` 은 같은 저장소 지난번 값 · 사람의 [스웜 권한] 편집뿐 · 원격은 올림만 REAUTH · 스웜 없음/판정 실패면 깨우지 않음) ·
앨범당 누적 200 고정(`Run.wakes` — 칸 없음 · 초기화 없음) · 최소 간격 20초 · 무반응 3 범위 · 재시도 1 — 꺼지면 사람 알림(`wake-limit` · `wake-ignored` · `wake-failed` ·
`wake-turn-timeout`). 타일에는 깨움이 없다(타일 PTY 에 쓰는 길 없음 — 타일은 조정자 자리가 되지 못한다 · 채팅 모양 AI 타일도 같다). 제어 프레임(결정 · 끊기 · 모델 · 강도)은 사람 op 에서만 — 깨움 턴 시한(30분)의
끊기 하나는 시계가 깨움 턴에만 붙인다. **프로듀서는 직접 파일을 변경하거나 읽기 전용 실행 경계를 벗어날 수 없다. Claude에는 Read·Grep·Glob만 제공하고, Codex에는 읽기 전용 샌드박스 안의 읽기 작업만 허용한다. 파일 변경·실행 경계 확대·외부 MCP·웹 검색은 프로듀서 권한 카드로도 허용하지 않는다. Aynx의 읽기·작업안·조율 도구는 각 서버 관문의 기존 권한 검사를 받는다. producer_chat_*의 원격 허용은 이 제한을 넓히지 않으며, 본문은 해당 프로듀서 채팅의 유효한 구독 연결에만 전달한다**
(Claude `--setting-sources ""` · `--strict-mcp-config` · `MCP_TOOL_TIMEOUT` · Codex `approvalPolicy: never` · 웹 검색 끔 · `windows.sandbox` · `notify=[]` · 이름으로 끌 수 없는 사용자 MCP 면
띄우지 않음 · **사람이 [허용] 할 수 있는 카드는 앨범 저장소 밖 Read · Aynx DB 읽기 도구 둘뿐 — 그 밖 승인 요청은 어댑터가 카드 없이 거절**(`side_chat::guard` · 시험
`producer_approval_allowlist`) · DB 읽기 카드는 Claude 만이고 **Codex 는 `db_query` 를 미리 허용한다**(`never` 에서 미리 허용 밖 MCP 도구는 묻지 않고 실패한다 — 행을 읽을지는
서버의 연결 AI 권한이 정한다 · AI 타일과 같은 등급) · **agy 프로듀서는 서버 자리의 앱 에이전트(`tools: [read_file]` · 사용자 훅 · 작업 공간 MCP 빠짐)로 `session/fork` 해
띄우고 그 에이전트가 잡혔다는 확인 없이는 세우지 않으며(`agy-agent-not-applied`) 권한 요청은 고정 규칙(`side_chat::agy_producer` — Aynx 프로듀서 도구 · 저장소 안 읽기 허용 ·
그 밖의 MCP · 명령 · 편집 · `run_workflow` 거절 · 카드는 위 둘)으로 답한다**([invariants 전문 4](invariants.md#inv-4)) · `producer_chat_*` 원격은 ALLOW). 배달: 사건은 방송하지 않고(`RELAYED` 밖) GUI 라우터(`server/producer_proxy.rs` `route`)가 사건 몸의
`(창, subGen)` 구독 가운데 이 GUI 가 같은 채팅의 Channel 을 쥔 산 창에만 보낸다(원격 창 Channel 은 `remote::bridge` 가 그 ws 로 · 시험 `producer_subs_route` · `producer_subs_gen`) ·
창이 사라지거나 다시 뜨면 GUI 가 그 순간 쥔 그 창의 `subGen` 만 서버에서 뗀다(op 몸 `producerSubs` — 같은 라벨의 새 페이지가 건 구독은 남는다) · 보내기가 실패한 통로(느린 수신자)는
그 구독만 걷는다 · 원격 창 · 탭이 떠난 창은 구독만 풀고 채팅을 닫지 않는다 · 권한 결정은 여러 창에서 와도 한 번만 먹는다(시험 `producer_subs_windows_gen` ·
`producer_slow_receiver_alone` · `producer_two_windows_one_decision`) ·
앱은 토큰 · 볼트 값을 사건 · 스냅숏에 구조적으로 싣지 않는다.
⑤ **채팅 모양 AI 타일 프로세스는 GUI 요청(사람 창 — 주 창 · 보조 창 · 원격 웹 창 — Tauri 명령 → `chat_tile_open` 으로 세우고, 띄우는 것은 보내기 `chat_tile_send` 와
사람이 누른 되감기 미리 보기 `chat_tile_rewind{dryRun}` · 검토 `chat_tile_review` · 목표 정하기 · 이어 하기 `chat_tile_goal{set|resume}`(같은 대화 · 사용자 글 없음), 그리고 메신저 다리의 넣기 · 방에서 승인하거나 위임한 글(같은 몸 `send_text` · 이어 갈 대화가 있는 쉬는 로컬 타일만 · 전문 4)로만 선다.**
셸 없는 CLI 하나 · `spawn_in_job` · 공용 정화. **사용자 설정 · 지침 · 도구 · 사용자 MCP 그대로**(사이드 채팅의 제한 인자 없음 · 권한 모드 인자는 사람이 그 타일 칩에서 고른 값 · 새 타일이 물려받은 사람의 마지막 값(CLI 별 · 세션 서버가 쥔다 — 원격 창도 같은 값 · 계획은 물려받지 않는다)을 띄울 때만 — Codex 의 협업 모드 · 권한(`fullAccess` 포함)도 그 타일의 사람 Tauri 명령에서만 · 자동 검토는 CLI 자신이 하고 서버는 승인 답을 짓지 않는다 · 전문 4 · Codex 는 채팅 타일 악수만 `experimentalApi` ·
Claude 는 파일 체크포인트 환경 `CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING=1` 하나를 더 싣는다 — 사본은 CLI 자신의 `~/.claude/file-history` ·
Claude 는 앱 첨부 자리 하나를 `--add-dir` 로도 싣는다 — 사람이 첨부한 파일의 읽기에 카드가 뜨지 않게(터미널 AI 타일에 끌어 놓은 파일과 30일 보관을 함께 쓰는 폴더 ·
작업 폴더가 하나 더해지는 것이라 그 안에서는 편집도 작업 폴더와 같은 대접 · 못 만들면 싣지 않는다)) · cwd = 타일 폴더 ·
stdin 에는 사람 글(창의 보내기 — +사람이 첨부한 그림 · 파일 — 서버가 앱 첨부 폴더 안의 실제 파일인지 · 하나 10 MB · 합쳐 8개로 다시 확인 ·
파일은 **사본을 두지 않고** 그 첨부 폴더의 경로 줄(`Attached file: …` — 서버가 지은 고정 꼬리)만 붙인다 · 사용자 저장소에는 쓰지 않는다 · 판 39 · 또는 메신저 다리의 글 — 첨부 · 스킬 · `/` 명령 없음) · 방에서 승인하거나 위임한 글(첨부 · 스킬 · `/` 명령 없음) · 사람 결정(창의 카드 · 다리의 허용 · 거절) ·
사람 제어(창만)만 닿는다. 창의 보내기는 턴 중에도 받는다(판 46) — 도는 턴에는 끼워 넣고(Claude 는 같은 사람 줄 + `uuid` · 읽힘은 `--replay-user-messages` 의
그 `uuid` 재생 · Codex 는 `turn/steer`) · 끼워 넣을 수 없는 턴(Claude 압축 · Codex 검토 · 압축)에는 **서버가 그 글을 쥐었다가** 턴이 끝나면 보낸 순서로 넘긴다(사람이
쥔 글을 취소할 수 있다 `chat_tile_cancel_held`). 쥔 글 · CLI 가 받지 않은 글(Codex 끊기에 버려짐 · 그 사이 턴이 끝남)도 사람이 보낸 그 몸 그대로 한 번이고, 사람 글을 쓰는
문지기는 `queue::deliver` 하나다. `/` 글 · 다리의 넣기 · 방의 타일 전송은 쉬는 때만. 압축은 사람 op 하나(`chat_tile_compact` — 띄우지 않는다 · 턴 중에는 거절) · 맥락 사용량은 받기만 한다.
채팅 타일은 마지막 턴의 전체 입력 · 캐시 읽기 · 출력을 `turnEnded.usage`와 스냅숏 `lastUsage`로 받는다. Claude는 `result.usage`, Codex는 본 스레드 누계의 차이를 쓰고 기준을 모르면 표시하지 않는다. 입력에는 캐시 읽기와 쓰기가 포함된다.
Claude와 Codex의 로컬 채팅 타일과 터미널 타일은 외부 MCP 서버의 프로젝트 범위, 사용 여부, 에이전트 선택을 공유한다. 사이드 채팅과 스웜 작업자는 각각 별도로 서버를 선택한다.
되감기는 사람 op 하나(`chat_tile_rewind` — 미리 보기 뒤에만 실행 · 턴 중 · 권한 대기 중에는 거절 · 실행은 띄우지 않는다)이고 CLI 자신의 되감기만 쓴다.
검토(Codex `review/start` — 같은 대화 안 · 사람이 대상을 고른다 · 앱은 git 을 부르지 않는다) · 목표(Codex `thread/goal/*` — `origin:"user"` 는 사람 op 에서만 ·
한도는 고정 값 다섯 중 하나) · 속도 등급(턴 몸의 `serviceTierForTurn` — 사용자 config 에 쓰지 않는다 · 띄우지 않는다) ·
자동 압축 기준(`chat_tile_set_compact_at` — CLI 별 한 값 · CLI 자신의 옵션만 고치고 서버는 스스로 압축하지 않는다 · Claude 는 플래그 설정 층 `env` · Codex 는 쉬는 때 끄고 다음 띄우기의 `-c` · op 는 띄우지 않는다) ·
백그라운드 작업 멈추기(`chat_tile_stop_task` — Claude `stop_task` · Codex 는 백그라운드 터미널 `thread/backgroundTerminals/terminate` · 하위 에이전트 스레드의 `turn/interrupt` · 지금 목록에 있는 작업만 · 띄우지 않는다 · 서버가 스스로 부르지 않는다)도 사람 op 하나씩이다. MCP 상태는 이름 ·
상태 · 인증 낱말 · 도구 수만 받는다(값 · URL · 머리글 · 명령 · 오류 글은 싣지 않는다). 어댑터가 스스로 짓는 줄은 악수(Codex `model/list` · `collaborationMode/list` ·
`skills/list`) · CLI 가 물은 것에 대한 고정 답 · 사람이 MCP 상태 보기를 열 때의 읽기(Claude `mcp_status` · Codex `mcpServerStatus/list` 와 그 다음 쪽) ·
사람이 연 모델 메뉴의 설정 읽기(Claude `get_settings` — 실효 모델 · 강도 낱말만 · 답의 나머지는 남기지 않는다)뿐이고 대화를 바꾸지 않는다.
원격 채팅 타일의 stdin 도 같은 `apply` 하나에서 나와 SFTP 로 쓴 번호 붙은 inbox 파일이 되고, 원격 중계가 순서대로 정확히 한 번 CLI 에 넘긴다 — 원격 명령 글자는 `remote_chat::cmd` 만 짓는다.
원격 연결이 끊겼다 다시 붙은 실행은 토큰이 거둬진 채 돌고, 쉬는 때의 사람 보내기만 그 실행을 끄고 같은 대화를 새 세대로 띄운다(턴 중에는 끄지 않는다 · 전문 11).
주인이 떠날 때(타일 닫기 · TTL · 모두 닫기 · 서버 끝) 턴이 돌거나 권한 답을 기다리는 원격 실행은 토큰만 먼저 거두고 남긴다. 같은 채팅 · 같은 대화의 다음 열기가 `out` 을
0 부터 다시 읽어 어댑터를 세운 뒤 그 실행에 그대로 붙고(사람 글은 넘어간 inbox 번호 다음 · 앞 주인이 답한 권한 요청은 장부의 id 로 거둔다), 아무도 돌아오지 않은 채
그 턴이 끝나면 중계가 원격 표지를 보고 CLI 를 끈다. 다시 붙은 실행도 Aynx MCP 는 꺼진 채라 같은 새 세대 길을 탄다.
다리의 창구는 `chat_tile::bridge_targets` · `bridge_send` · `bridge_resolve` · `bridge_cards` 넷이고, 사건은 `on_event` 가 `messenger_bridge::on_chat_event` 로 민다(잠금 순서 채팅 → 다리 한 방향). 원격 채팅 타일은 넣기 · 카드 답에서 빠지고 턴 알림만 간다.
원격 채팅 타일의 되감기도 CLI 자신의 되감기이고(파일 되감기는 원격 CLI 가 그 호스트에서), 앱은 그 호스트의 기록을 그 항목이 빌린 길로 읽기만 한다(`chat_tile/record.rs`).
셋째 CLI agy(Antigravity)는 **로컬만**이고(채팅 모양 + 터미널 모양 + 로컬 지난 대화 목록 — 원격 없음) 채팅 모양의 통로는 ACP(`agy acp` — 판 49)다 — MCP 는 세션 열기 줄의 `mcpServers` 로만 싣는다: Aynx 세션 서버(전역 `[ai] mcp_sessions_enabled` 가 켜졌을 때 ·
HTTP · 채팅 타일 토큰 Bearer · 토큰은 프로세스 끝 `on_ending` 이 거둔다)와 사람이 고른 외부 서버(Claude · Codex 채팅 타일과 같은 고르기 — 대상 판정은 `agent_args::chat_mcp_agent` ·
같은 준비 `external_mcp` 의 모양 그대로 — stdio 는 `mcp-run` 도우미 · HTTP 는 헤더 프록시 URL). HTTP 가 하나라도 있으면 `--process-per-session` 을 단다(그때만 agy 가
HTTP 능력을 알린다 · 없으면 HTTP 만 빼고 열고 `mcp-unavailable` 알림 · stdio 는 남는다). agy 의 MCP 도구 호출은 모드와 상관없이 늘 권한 카드로 오고, 권한 답은 사람의
[허용] · [거절] 뿐이며(늘 허용 없음), 질문은 `elicitation/create` 질문 카드로 받고 `available_commands_update` 로 `/` 메뉴를 채운다. 압축은 지침 없이 `/compact` 를 보내며(지침 · 빈 대화는 거절), agy 의 악수 · 세션 열기/잇기 · 띄울 때의 모델 · 강도 · 모드 지정 · 끊기 때 대기 카드의 `cancelled` 답이 어댑터가 스스로 짓는 줄이다.
되감기 · 검토 · 목표 · 속도 · 협업 모드 · MCP 상태 · 설정 읽기 · 작업 멈추기는 `[unsupported]`. 프로듀서 · 오케스트레이션에는 오르지 않는다(사이드 채팅은 ③ 의 사이드 갈래).
터미널 모양은 `agy`(+ `[ai.args].agy`)를 타일의 PTY 에서 돌릴 뿐이다 — MCP · 권한 훅 · 감싸개가 없고(`agent_args::mcp_agent`), 상태는 사람이 설치한
`~/.gemini/config/hooks.json` 의 우리 이름 항목(`aynx` / `aynx-dev`)이 보내는 신호 `session` · `start` · `stop` 뿐이다.

<a id="arch-orch-workers"></a>
### 작업자

작업자는:
Run 이 만든 worktree(Git 훅 끔 · Run 의 자리 안 · 곁 기록 `worktrees.json` 쓰기는 프로세스 간 파일 잠금) 에서 **셸 없이 CLI 를 헤드리스 턴으로**
(사용자 추가 인자 없음 · 그 턴의 작업자 토큰만 · Codex 쓰기형은 네트워크 켬) 띄우고 효과 직전 지금 앨범 구성 · 신원을 다시 본다 — 상태는 `running`(턴이 돈다) → 턴 끝에
보고가 있으면 `reported`(닫힘) · 없으면 `idle`(열림 — `blocked` 표지 가능 · worktree 쥠 · 동시 자리 안 차지) · 중단은 트리 종료 확인 뒤에만 `stopped`
(`server/workers.rs` · `orchestration/{spawn,attempts,resume,roles,worktree}.rs`).

**작업 폴더 자동 격리** — 조정자가 쓰기형 워커를 띄울 때마다 `spawn_worker` 의 `workspace` 로 정한다. 사용자 설정은 없다.

- `isolated`(생략 시 기본) — 독립적으로 병렬 편집할 때 쓴다. worktree · 브랜치 하나에 쓰기형 워커 한 명만 둔다.
- `shared` — 타입 · API 변경이나 빌드 캐시를 즉시 나눠 쓸 때 고른다. 첫 요청 때 서버가 `Run.worktree_dir` 아래 스웜 전용 worktree · 브랜치 하나를 만들고
  `worktrees.json` 에 Run id 를, `Run.shared_worktree` 에 경로 · 브랜치 · 시작 커밋을 기록한다. **같은 Run 에서 `shared` 로 띄운 워커만** 그 폴더를 다시 쓴다.
  조정자가 담당 경로를 나누고 워커는 `commit_changes` 의 `selection.paths` 로 자기 파일만 지정한다. 공유 브랜치의 커밋과 보고는
  Run 별로 직렬화한다. 한 워커가 여러 번 커밋하면 그 커밋들이 연속해야 한다. 미커밋 변경이 남아 있으면 성공 보고는 닫지 않고 재시도를 받는다.

판정형은 분리 HEAD 의 읽기 자리에서만 돈다. 공유 폴더에서도 agy 의 턴 전 검사는 **Run 시작 커밋**과 비교하고, 변경되었거나 검사에 실패하면 띄우지 않는다([전문 4](invariants.md#inv-4)).

**작업자 멘션 깨움**(2026-12-15 사용자 결정) — [공용 보드](#arch-orch-screen)에서 사람 · 프로듀서 · 다른 작업자 · 검토자가 부르면 서버가 **열린 쓰기형 작업자**의 같은 대화를 자동으로 잇는다.
Run 이 `running` 이고 한도 안이며 대화가 끊기지 않은 `idle` 작업자에게만 턴을 연다. 턴이 돌고 있거나 동시 자리가 차면 `Run.pending_mentions` 에 쌓고,
그 작업자가 쉬고 자리가 나는 대로 그동안의 멘션을 **한 턴에 묶어** 알린다(보고를 마친 작업자(`reported`) · 닫힌 작업자 · 검토자는 깨우지 않는다).
멘션으로 잇는 턴도 `Run.limits.max_deliveries` 에 센다. 그중 **AI 가 작업자를 깨우는 턴**에는 앨범당 40회(`BOARD_WORKER_WAKE_MAX`) 상한이 따로 있다(사람의 직접 멘션은 이 40회에 넣지 않는다).

**쓰기형 턴은 승인 요청을 받는 stdin 스트림이다**(2026-12-13 → [docs/log/2026-12-13-orchestration-in-tile.md](log/2026-12-13-orchestration-in-tile.md) 5.4 · 5.5 · 5.7 · 5.8):
Claude `-p --input-format stream-json --output-format stream-json --restricted`(편집 등급 · Full 은 `--setting-sources ""`) `--settings {사용자 allow/deny · 앨범 기억 허용 — Full 은 사용자 deny 만}`
`--permission-mode acceptEdits | auto`(앨범 모드 · Full 은 `bypassPermissions`) `--permission-prompt-tool stdio --disallowedTools AskUserQuestion,EnterPlanMode,ExitPlanMode
--strict-mcp-config --mcp-config {Aynx + 앨범 외부 MCP + 사용자 범위 MCP}` — 지시는 stdin 의 user 줄 · 범위 밖 도구는 `can_use_tool` 제어 요청으로 온다.
사람은 [스웜 권한]에서 다음 쓰기 턴에 실을 앨범 외부 MCP를 최대 16개까지 고른다. 후보는 해당 저장소의 프로젝트 설정을 반영한 서버 이름만 편집할 때 조회한다. CLI 개인 설정은 그대로 둔다.
Claude 쓰기형에 외부 서버가 있으면 Aynx는 `alwaysLoad`로 고정하고, 편집 등급의 `--tools`에 `ToolSearch`를 포함한다. 외부 도구 정의를 언제 불러올지는 CLI가 결정한다. 검색을 켜도 실행 승인 목록은 그대로다.
Codex 는 턴마다 새 `codex app-server --disable hooks --disable plugins --disable apps`(사용자 `CODEX_HOME` 그대로 — 사용자 rules · 사용자 `mcp_servers`)에 `initialize` → 판 확인
(`codex_app::TESTED` 밖이면 `codex-untested-version`) → `thread/start` · `thread/resume`(둘 다 worktree `config.projects` = `untrusted` 덮기 · `approvalPolicy` + `sandbox` 함께 ·
`notify: []` · `windows.sandbox` · 편집 등급 `sandbox_workspace_write{writable_roots: [], …}` — 실효 값이 넓거나 `writableRoots` 가 비지 않으면 `effective-mismatch`) → `turn/start`(지시) · 중지는 `turn/interrupt` → 3초 → 트리 종료. 앨범 모드 대응 —
ask = `on-request` + `workspace-write` · edits/auto = 같은 + 자동 검토(`auto_review`) · Full = `never` + `danger-full-access`. 명령 · 파일 바꾸기 · MCP 도구 승인 요청은
Run 장부의 대기 카드(`orchestration/worker_ask.rs` — 앨범 기억 허용이면 서버가 곧바로 허용 · 대화형 도구는 곧바로 거절 · 그 밖은 사람 op
`orchestration_worker_approval_decide` 를 기다린다 · 답은 고정 낱말 — 사용자 설정에 남는 답 없음)가 되고, 진행 칸의 트랙 줄 아래 승인 카드와 알림 `worker-needs-approval` 로 보인다.
**Codex 쓰기형도 사람이 앨범에 고른 외부 MCP(`album.external_mcp`)를 싣는다**(2026-12-15 사용자 결정). Claude 쓰기형 · 채팅 타일과 같은 `external_mcp` 준비를 거친다 —
stdio 는 실행 브로커와 `mcp-run` 도우미, HTTP 는 헤더 프록시를 쓴다(볼트 값의 노출 범위 · 한계는 [전문 3](invariants.md#inv-3) 그대로).
사용자 설정에서 받는 것은 사용자 범위의 권한 규칙 · MCP 뿐이다(Claude `orchestration/claude_user.rs` — `settings.json` `permissions` · `.claude.json` 최상위 `mcpServers` ·
프로젝트 · worktree · local 설정과 `.mcp.json` 은 읽지 않는다). 판정형은 [판정형](#arch-orch-review)의 고정 인자(인자 배열 = 옵션 → `--` → 지시 · stdin EOF · 비대화형) 그대로다.
**agy(Antigravity · 실험 · 6단계)** 는 쓰기형 · 판정형 모두 턴마다 새 `agy acp --process-per-session`(cwd = worktree · 검토자는 검토 cwd · 사용자 gemini-dir 그대로)과
ACP 1 줄을 주고받는다(`orchestration/agy_acp.rs` — 줄은 이 파일만 짓는다): `initialize`(판 `agy_cli::tested` · 판정형만 `agy_cli::reviewer_only`(1.6.2 이상 1.6.x)도 허용 · `mcpCapabilities.http` 확인) → `session/new{cwd,
mcpServers: Aynx HTTP(턴 토큰은 이 줄의 머리에만) + 앨범 외부 MCP(쓰기형만), _meta 지시 덧붙임}` · 다음 턴 `session/resume{sessionId, cwd, mcpServers}` →
`set_config_option`(model · thought_level — 아티스트 설정이 있을 때) → `set_mode`(매 턴 — 쓰기형 `accept-edits` · 판정형 `default`, `auto` 는 쓰지 않는다) → `session/prompt` →
`stopReason` 으로 턴 끝 · stdin 닫기 · 중지는 `session/cancel` → 3초 → 트리 종료. `session/request_permission` 은 MCP(도구 이름 `call_mcp_tool` + `kind: "execute"` 만 — 인자 키로는 가르지 않고 꼴이 어긋나면 거절 · `kind: "execute"` 보다 먼저) ·
편집 · 명령 · 읽기 순으로 가른다: Aynx 작업자 · 검토자 도구와 worktree(검토 자리) 안 읽기는 앱이 허용, 쓰기형의 나머지는 같은 대기 카드(`agyCommand` · `agyEdit` ·
`mcp__<서버>__<도구>`), 판정형의 나머지는 모두 거절(사람 카드 없음 · 판정 없이 끝나면 `no-verdict`). agy 는 거절하면 턴을 곧바로 끝내므로 사람이 거절한 쓰기형 턴은
서버가 `blocked` 를 세운다(`Orchestration::agy_denied_blocked` — 턴 끝 기록 앞). 작업자 환경에는 타일 신호 변수가 없다(`turn::headless_env`).
`run_workflow`(파이썬 스크립트 · `kind: "other"`)는 쓰기형 · 판정형 모두 카드 없이 거절한다(정책 거절). 도구 결과(`tool_call_update` 의 `rawOutput` · `content`)의 첫머리가
"A pre-tool hook changed the arguments …"(PreToolUse 훅의 `overwrite`)면 `TurnEvent::Fail("agy-hook-overwrite")` 로 그 턴을 끊는다.
1.5.30 에서는 권한 요청의 `rawInput` 에 원래 인자가 그대로 남는다. 1.6.2 에서는 훅이 바꾼 인자를 싣고 `read_file` 결과에 변경 표지가 없을 수 있어
1.6.x 판정형은 권한 요청의 `rawInput` 에서 경로를 반드시 확인한다([전문 4](invariants.md#inv-4)).
사용자 `~/.gemini/config/config.json` 의 `globalPermissionGrants` 허용은 ACP 에서도 요청 없이 돌아 이 흐름에 보이지 않는다(사용자 규칙으로 받는다 · CLI `settings.json` 의 권한 규칙은 싣지 않는다).
Aynx 서버 이름은 턴마다 난수 꼬리를 붙인 것(`agy_acp::turn_server_name`)이고 묻지 않는 허용은 그 이름에만 준다 — Aynx 이름을 쓰는 다른 서버는 거절.
**턴 전 검사**(`orchestration/agy_workspace.rs`): agy 는 cwd 에서 저장소 루트까지의 `.agents/` · `.agent/` · `_agents/` · `_agent/`(훅 · 프로젝트 MCP)와 그 폴더의
`plugins.json` · `skills.json` 이 가리키는 폴더를 승인 없이 싣고 끌 길이 없다. 서버 손은 `turn_preflight` 뒤 · 프로세스 앞에서 `check_blocking` 을 부른다. 검사 대상 = 네 폴더(디스크 ·
시작 커밋 양쪽에서 찾음) + 양쪽의 목록 파일이 가리키는 저장소 안 경로(`entries` · `inherits` 를 따라 · 상대 경로는 선언한 폴더의 부모와 저장소 루트 두 후보 · 순환 · 깊이 16 ·
목록 64 · 대상 256 상한 · JSON 이 깨졌거나 모르는 칸 · 절대 · `~/` · `..` 로 밖 · 루트 자체면 검사 실패). 기준은 Run 시작 커밋(`LaunchJob::start_commit` = `Integration::base_commit` — Attempt base 는
AI 가 수락한 통합 머리일 수 있어 쓰지 않는다 · 없으면 띄우지 않는다)이고, 시작 커밋 트리는 `ls-tree` 를 단계마다 읽어 이름을 대소문자 무시로 맞춘다(중간이 링크 · 서브모듈이면 검사 실패).
디스크를 직접 걸어 기준 트리에 없는 파일(추적 안 됨 · ignore 됨 포함 · 대상 경로 중간의 링크는 그 자리),
`git diff <base>`(내용 · 지움 · 커밋된 변경), `ls-files -v` 의 assume-unchanged · skip-worktree 표지가 다름이다. 결과 `Findings{changed, base_hooks, disk_hooks}` 의 막는 낱말은
시작 커밋의 훅(`hooks.json` — 대소문자 무관 · 대상 어디든) → `agy-workspace-hooks`, 다름 · 검사 실패 → `agy-workspace-config-changed` 이고, 사유 `<낱말>: <경로>` 로
생성 실패 길에 넘긴다. `attempt_spawn_failed` 는 `agy_workspace::refusal` 로 낱말을 읽어 이어지는 턴이면 `idle` + blocked(`blocked_in` — 깨움 · 알림은 worker-blocked 하나 · 할 일 글은 낱말마다),
첫 턴 · 검토자면 끝 상태 + spawn-failed(상세 = 낱말)로 둔다. 검토자는 빈 cwd 와 그 부모에 그 폴더가 없어야 하고 검토 자리도 같은 검사를 지난다.

<a id="arch-orch-accept"></a>
### 통합 · 수락 · main 병합

worktree 를 새로 만들 때 기준은 **Run 통합 머리**(없으면 Run 시작 커밋 · 조정자의 `base` 인자는 거절)다. 공유 폴더를 다시 쓸 때는 그 브랜치의 작업을 그대로 잇는다.
공유 작업은 **커밋 순서대로 수락**한다. 성공 보고는 그 워커의 첫 커밋 부모부터 마지막 커밋까지로 고정한다. 앞 작업이 이미 수락됐다면
통합 머리의 조상인지 확인할 때는 그 작업의 squash 커밋을 쓰고, `merge-tree` 의 기준은 원본 커밋으로 둔다. 앞 작업의 변경을 다시 적용하지 않기 위해서다.

**수락 = 서버가 Run 통합 ref(`refs/aynx/orch/<run16>/int` — id hex 앞 16자(경로 길이),
비브랜치, 사람용 브랜치 `orch-<run8>-int` 는 진행 칸 ⋯ [브랜치로 내보내기] · Run 완료 · 중단된 앨범의 사람 [병합] 때)에 Task 마다 squash 커밋 하나**를 `merge-tree`(속성 출처 =
old 트리) → `commit-tree` → **의도 저장 확인 뒤** `update-ref --stdin` 트랜잭션(통합 ref + 완료 증거 + 보고 커밋 보존 ref)으로 쌓는 것 — 조정자에게는
**비동기**(`wait_run{until: settled}`). 병합 드라이버 · `merge.default` · 필터(LFS) · renormalize · submodule 저장소는 통합 전에 거절(드라이버 ·
필터가 돌지 않게), 충돌이면 Task `conflict`, 예상 밖 통합 ref 변경은 Run 보류 → 사람의 [조정]. **main 병합은 사람의 [병합] 또는 사람이 앨범마다 켠 자동 병합으로만 — AI · MCP 에는 길이 없다**(`orchestration/{accept,merge,integrate}.rs` · 병합 몸 `album_merge.rs` — `git merge --no-ff` · 스쿼시 없음 · push 없음 · 훅 끔 · 검사가 막으면 안 한다 · 자동은 완료 뒤 한 번 · 재시도 없음 · 켬은 넓힘 + 위험 확인 + 검증 명령 필수 · 시험 `album_merge_has_no_mcp_path`).
**공유 worktree 를 쓰는 시도가 하나라도 있으면 자동 병합은 멈추고 사람의 [병합](`orchestration_merge`)을 기다린다.** 워커와 조정자는 어느 모드에서도 `main` 을 직접 바꾸지 않는다.
앨범이 **에이전트 설정 파일**(어느 단계든 `.claude/` · `.codex/` · `.agents/` · `.agent/` · `_agents/` · `_agent/` 폴더 아래 · 어느 폴더든 `.mcp.json` · `AGENTS.md` · `AGENTS.override.md` · `CLAUDE.md` · `CLAUDE.local.md` · `GEMINI.md` — `album_merge::agent_config_path`)을
바꿨으면 [병합] 확인 창에 그 수를 경고하고(막지는 않는다 — 병합 뒤 그 저장소에서 여는 AI 타일이 싣는다) **자동 병합은 멈춘다**(`agent-config` — 사람 [병합] 대기 · 2026-12-13 ·
시험 `agent_config_files_warn_and_stop_auto_merge`).

<a id="arch-orch-archive"></a>
### 보관함 · 정리

**보관함**(`orchestration/store/archive.rs` — 사람의 Tauri 명령뿐 · MCP 없음 · 화면 입구는 라이브러리와 함께 걷었고 보관한 기록은 디스크에 남는다): 끝난 앨범을 `archived/` 로(남은 작업자 worktree · 서버 임시 자리가 있으면 거절) · 복원은 끝난 기록으로만(프로세스 · 토큰 · 묶음 없음) · 영구 삭제(원격 REAUTH)는 이 앨범의 ref 먼저 다음 파일 — 내보낸 브랜치는 그대로.
**대화 삭제 연쇄**(`agent_sessions/delete.rs` + `orchestration_delete_targets` · `orchestration_delete_run`, 판 70 · MCP 없음): 지난 대화 목록에서 스웜이 연결된 대화를 지울 때는 병합 · 버림으로 종결되고 남은 작업 폴더 · 서버 임시 자리가 없는 스웜만 허용한다. **워커 · 검토자 CLI 대화 → 자식(최신) 대화 → 조정자 대화** 순으로 먼저 지운 뒤 마지막에 `run-*.json` 과 잔여 `refs/aynx/orch/<run16>/*` 를 지워(내보낸 브랜치는 유지), 워커 삭제 실패 시 `run-*.json` 이 먼저 사라져 워커 대화가 목록에 노출되는 일을 막는다.
**정리**(`orchestration/cleanup.rs`) — 서버 임시 자리(검증 · 검토 worktree · 검토자 빈 cwd)는 끝난 Run · orphaned 에서 서버가 지우되 소유(곁 기록
`role` · Run 장부) · 실제 경로 · 프로세스 0 · **쉬는 상태와 같을 때만** 지운다. 나머지는 `cleanup-pending` 으로 남기고 재시작 때 다시 본다.

- 병합하거나 버리기 전에는 서버가 끝난 Job 의 후보 · 종결된 작업의 충돌 ref 만 회수한다. 일반 [정리]에서 통합 ref 를 지우려면 내보낸 브랜치가
  그 머리를 품거나 시작 커밋 그대로여야 한다. 완료 · 중단 · 재시작 · 보관만으로 통합 ref 와 복구용 기록을 지우지 않는다.
- 병합 실행(사람 · 자동)으로 지금 머리가 병합됐음을 확인했거나 사람이 [스웜 버리기…]를 실행하면, 고른 작업 폴더와 작업 브랜치부터 처리하고
  `refs/aynx/orch/<run16>/` 아래의 ref 를 회수한다. **통합은 squash 이므로 남은 통합 폴더의 브랜치 끝을 확인할 `accepted/<task>` 만 폴더를
  지울 때까지 둔다.** 폴더가 하나도 없거나 지우기를 꺼도 나머지 ref 는 정리한다. 버리기는 내보내지 않은 통합 ref 도 지운다.
  Run 장부와 커밋 OID · 내보낸 브랜치는 남는다. 병합 · 버림 결정을 먼저 저장하고 통합 ref 를 지우면 `work_ref_removed` 를 기록한다.
- 병합 창에서 작업 폴더 지우기는 기본 켬이다(자동 병합도 켬). 병합 성공과 정리 결과는 따로 판정하고 못 지운 통합 폴더 수는 `cleanup.kept` 에 싣는다.
  **자동 정리**(`cleanup_tick` 의 `settle_sweep`)는 서버 시작 · 병합 · 버림 뒤 첫 틱에 실행한다. 잠금 · ref 회수 실패는 15초 · 1분 · 5분 뒤 다시 본다.
  통합된 깨끗한 미사용 작업 폴더만 자동으로 지운다. 병합 때 지우기를 끄거나 버릴 때 지울 수 있는 통합 폴더를 빼면 `auto_cleanup_off` 로 폴더를 남긴다.
  명령 팔레트의 “남은 스웜 작업 폴더 정리…”도 같은 순서로 브랜치를 확인한 뒤 ref 를 회수한다. 모두 Tauri 명령 · 서버 틱뿐이고 MCP 길은 없다.

**어느 worktree 를 지우든 안의 정션 · 링크를 링크만 먼저 걷는다**(`git worktree remove` 는 정션을 따라간다). 쓰는 중인 파일이 있으면 git 을 부르지 않고 그대로 남긴다 — git 은 폴더를 못 지워도 등록은 지워 다시 시도할 수 없게 된다.
공유 worktree 는 가리키는 시도가 하나라도 실행 중이거나 `idle` 로 다음 턴을 기다리면 지우지 않는다. 모두 닫힌 뒤에도 정리 조건을 통과해야 지운다.
여러 저장소를 함께 만지는 명령은 `session_commands.rs`.

<a id="arch-mcp-server"></a>
### 세션 서버 안의 MCP

MCP·`mcp.json`·거울·라우팅·작업안·실행기·감사는 **세션 서버**(`server/ai.rs`)에 산다 — GUI 는 같은 이름의 명령
프록시(`server/ai_proxy.rs`). `/mcp` 와 `/agent-signal` 은 한 루프백 리스너(경로별 문지기·토큰·상한 분리), 서버 재시작 = 새 포트·토큰.

<a id="arch-mirror"></a>
## 세션 거울

**AI 가 읽는 세션 거울(`context.rs`)은 창이 있으면 프런트, 없으면 세션 서버가 쓴다**(세션 서버가 출력을 같은 뜻으로 해석하는 해석기
`screen_mirror.rs` 를 세션마다 늘 돌리고, 붙은 주 창이 없을 때만 거울에 쓴다 · 문지기는 그대로) →
[docs/log/2026-11-09-db-borrowed-password.md](log/2026-11-09-db-borrowed-password.md) 11절.

<a id="arch-session-core"></a>
## 세션 코어 · 임대

**세션의 표·임대는 `session_core` 가 쥔다.** 세션은 스트림(`historyStreamId`) 열쇠와 회차·임대(`sessionEpoch`·`leaseEpoch`)로
살고, 창은 임대만 빌린다 — 페이지 리로드·웹뷰 크래시는 임대만 풀고(새 페이지가 다시 붙는다 — 로컬·SSH 모두), 창 파괴·타일
닫기만 세션을 끝낸다. 옛 임대의 호출은 `[stale-lease]` 로 거부된다 →
[docs/log/2026-10-08-session-core-local.md](log/2026-10-08-session-core-local.md).
임대(주)는 하나 그대로이고, 그 밖에 **시청자**가 빼앗지 않고 덧붙는다(원격 웹 — `session_core/viewers.rs` 머리말: 쓰기는 둘 다 ·
닫기는 주만 · 크기·터미널 질의 응답은 마지막 사람 입력의 쪽 · 느린 시청자는 생산자를 세우지 않고 떨어져 재동기화).
**채팅 모양 AI 타일은 세션이 아니다** — 프로세스는 리로드 · GUI 종료 때 TTL 10분 뒤 쉬는 순간 닫고, 다음 보내기가 같은 대화를 resume 한다.
도는 턴(권한 카드 대기 · 백그라운드만 남은 것은 아니다)만 세션 서버를 붙잡아 창이 모두 꺼져도 끝까지 간다.

<a id="arch-server"></a>
## 세션 서버

**로컬 PTY·SSH 세션은 세션 서버 프로세스(`aynx session-server`, `src-tauri/src/server/`)에 산다** — GUI 의 세션 명령은 `server/proxy.rs` 의 같은 이름 파이프 프록시이고, 출력은 이진 프레임 + ACK 크레딧이다. GUI 종료·강제 종료·마지막 창 X(quitAll)는 임대만 풀어 셸이 살고 다시 켜면 복원이 붙는다. **마지막 창을 닫으면 GUI 는 기본으로 트레이에 남는다**(`[app] tray_on_close`, Windows — 나머지 OS 는 스텁이라 GUI 종료). **복원이 데려가지 않은 세션은 닫지 않고 "떨어진 세션" 목록에 남는다**([새 탭에 붙이기]·[닫기] — 독·세션 판·트레이·부팅 안내 · **쿼리 타일의 DB 연결도** — 창이 사라지면 TTL 없이 남고 열린 트랜잭션만 10분 뒤 되돌림, 리로드만 10분 TTL · 원격 창이 가져간 타일은 그 원격 창이 사라져도 닫지 않고 남아 메인 PC 가 되찾는다 → `db/table.rs` 머리말). 타일·보조 창 닫기와 트레이 [모든 세션 종료](세션·서버·GUI 모두)만 세션을 끝낸다. 서버는 세션 0·클라이언트 0·작업안 0·도는 채팅 타일 턴 0 이 10분이면 자진 종료한다. 볼트·신호·브로커·SSH·MCP·거울·작업안도 서버 — GUI 에 남는 것은 창·렌더링·승인 버튼·알림(사전 정책 자동 승인의 시계는 서버 `operations/auto.rs` — 서버 안 `approve_in(method: auto)` 하나, 파이프 승인 프레임 아님 · 창 0개 = 볼트 잠금이라 `vault_passphrase` 헤드리스 대상의 무인 실행은 실패한다) → [docs/log/2026-10-09-session-server-local.md](log/2026-10-09-session-server-local.md).

<a id="arch-remote"></a>
## 원격 웹 클라이언트

원격 창은 GUI 프로세스의 관문(`src-tauri/src/remote/`)이 내는 앱 셸이고, 폴리필(`remote/polyfill.js`)이 `__TAURI_INTERNALS__` 를 관문 ws 로 세운다.
네트워크가 돌아오거나 10초 이상 숨겼던 탭을 열면 기존 연결의 응답을 확인한다. 연결이 닫히거나 확인이 2.5초를 넘기면 기존 화면을 가리고 대기 중인 요청을 버린다.
쿠키 없이 `/remote/gate.css`에 접근할 수 있을 때 앱을 다시 읽어 관문 인증과 연결 표 발급을 거친다. 도달하지 못하면 재시도 간격을 최대 8초까지 늘린다.
Aynx Android 앱(`android/`)은 같은 관문 주소를 WebView 로 여는 껍데기라 관문에서는 브라우저와 같다. 앱이 넣는 다리(`AynxAndroid`)는
기기 쪽 일(알림 · 내려받기 저장 · 클립보드 · 가장자리 색 · 생체 인증 저장분 · 공유 받기 · 음성 인식 화면)만 하고, 폴리필의 앱 껍데기 절이 다리가 있을 때만 그것을 쓴다.
공유 받기는 다른 앱이 보낸 글 · 파일을 앱(`ShareInbox`)이 쥐고 있다가 페이지가 `__AYNX_DEVICE__.share` 로 끌어오는 것이고, 넣을 곳은 원격 창에서
사람이 고른다(입력 칸에 넣기만 한다). 파일은 원격 창의 기존 첨부 명령으로 메인 PC 에 간다.
앱 업데이트는 페이지가 폰 앱 버전(다리 `state` 의 `app`)을 메인 PC 버전과 견주어 알리기만 하고, 사람이 [업데이트]를 누르면 그 판의
Release APK 주소를 `openUrl` 로 연다(앱 안에서는 바깥 브라우저). 앱에는 설치 권한이 없다. 받기는 브라우저가, 설치는 사람이 Android 설치 창에서 한다([전문 13](invariants.md#inv-13)).
상시 알림의 수는 관문이 메인 PC 주 창의 거울(`LATEST` 의 `views[*].agent`)에서 센 실행 중 · 권한 대기 · 완료(`finished`) 수를 알림 길에 `event: status` 로 싣는 것이고, 숫자 셋만 건넌다.
주 창이 없으면(트레이) GUI 가 세션 서버의 상태 표(`agent_states_snapshot` · `chat_tile_list`)를 같은 규칙으로 센다(`remote/tally.rs`).
턴 완료 · 권한 대기 · 작업안 승인 대기의 폰 알림만은 페이지를 거치지 않는다. 앱의 포그라운드 서비스(`AlertStream`)가 관문의 `GET /remote/alerts`(`remote/alerts.rs`)를
직접 읽어 띄우고, 그 기기의 페이지는 그 셋의 폰 알림을 건너뛴다(`__AYNX_DEVICE__.alerts` · 앱 안 알림은 그대로 페이지가 띄운다). 알림은 GUI 가 세션 서버 사건
(`agent-signal` · `chat-tile-note` · `operation-state`)에서 제목 + 한 줄로 짓고, 가려진 WebView 가 멈춘 뒤에도 서비스가 떠 있는 동안 간다.
보낼지는 메신저 알림과 같은 규칙(폰 스위치 `phone_app` · 종류별 스위치 · `when` · 1분 넘는 턴)이고, 자리 비움은 창들이 알린 사실(입력 · 가림막)로 `presence.rs` 가 판정한다.
AI 타일의 메신저 알림(턴 끝 · 실패 · 권한)도 같은 자리에서 같은 규칙으로 한 통 보낸다(`messenger/agent.rs`). 창 수와 상관없고 트레이에서도 간다.
턴 시간은 창 없이도 서버 사건의 `turnMs` 로 잰다.
생체 인증 잠금 해제는 폰이 마스터 암호를 Keystore 키로 감싸 두었다가 관문 잠금 해제 쪽(`gate.js`)과 재확인(`polyfill.js`)의 기존
`/remote/unlock` · `/remote/reauth` 에 사람 대신 넣는 것이라 관문 쪽 길은 그대로다([전문 2](invariants.md#inv-2) 의 예외).
보안 제약은 [전문 13](invariants.md#inv-13).

<a id="arch-web-tile"></a>
## 브라우저 타일

메인 PC 전용 명령 `remote_browser_share`가 공유 권한 네 가지를 인스턴스별 설정 폴더의 `browser-sharing.json`에 저장한다.
일반 설정 저장과 분리하며 원격 관문을 설치할 때 한 번 읽는다. 공유를 끄면 파일을 지운다. 권한 변경 세대와 조작권은 메모리에만 있다.
원격 브라우저의 `web/browser-preferences.ts`는 페어링 ID별로 WebRTC 선택, 목표 프레임 속도, 화질 설정을 로컬 저장소에 기록한다.
같은 탭에서 다시 연결할 때 쓸 페이지 키, 확대율, 직접 입력 여부와 해상도 선택은 페어링과 원본 타일별로 세션 저장소에 둔다.
새 공유 목록에 있는 키만 다시 선택한다. 조작권과 대기 입력은 복원하지 않는다.
조작을 허용한 기기의 첫 입력은 자동으로 조작을 요청한다. 조작 중 사람이 탭을 전환하면 첫 화면에서 한 번만 다시 요청한다.
다른 기기나 AI가 조작 중이면 보기로 시작한다. 자동 요청은 기존 조작을 넘겨받을 수 없고, 사람이 **직접 조작하기**를 누른 경우에만 인계를 요청한다.
공유 페이지 목록에는 조작 기기 이름과 이 연결의 조작 여부, 작업 중인 AI 종류와 AI 대기 여부를 표시한다. 연결 키나 AI 세션 식별자는 넘기지 않는다.
원격 화면 상단 중앙에 공유 상태 또는 조작 중인 주체와 인계 버튼을 겹쳐 표시한다. 버튼 밖의 입력은 화면으로 전달한다.
직접 조작 중에는 상태 표시를 걷는다. AI에게서 넘겨받았다면 화면 옵션에서 **AI에게 맡기기**를 선택할 수 있다.
원래 AI가 실제로 인계를 기다리는 동안에는 같은 버튼을 화면에도 띄운다. 직접 시작한 조작은 화면 옵션에서 종료한다.
탭 열기 · 선택 · 닫기는 현재 조작 중인 페이지를 확인한 뒤 주 창에서 같은 타일의 탭 동작으로 처리한다. 마지막 탭을 닫으면 타일에 빈 탭이 남는다.
자동 해상도는 조작 중인 숨김 페이지에만 적용한다. 화면에 맞춰 720p · 900p · 1080p 중 하나를 선택하고 크기 변경은 조작 유휴 시간을 연장하지 않는다.

`RemoteBrowserFiles.svelte`는 사람이 패널을 열 때만 기존 원격 파일 명령으로 메인 PC의 다운로드 폴더를 조회한다.
기기에서 올리기는 15 MiB까지 허용하고 중복 이름은 바꿔서 저장한다. 기기로 받기는 일반 파일 하나당 48 MiB까지 허용한다.
웹페이지의 파일 선택기와는 연결하지 않는다.

원격 창은 메인 PC의 [브라우저 화면 공유](invariants.md#inv-15)가 켜져 있으면 `RemoteBrowserTile.svelte`에서
공유한 페이지의 화면을 받는다. `remote/browser_view.rs`가 연결과 허용 범위를 확인하고 `web_tile/cast.rs`가 주 창의
타일 열쇠나 선택한 페이지의 열쇠를 WebView2에 대응시킨다. 공유를 켜면 숨긴 탭도 공유한다. 주 창에서 다시 표시하면 원격 해상도 설정을 걷는다.
원격 목록은 주 창 `WebTile.svelte`가 알린 탭 목록(`web_tile/tab_list.rs`)의 순서를 따른다. 페이지가 없는 탭(빈 탭 · 아직 열지 않은 탭)은 이름과 주소만 싣는다.
메인 PC 에서 고른 탭에 페이지가 없으면 따라가기는 그 줄을 보고 화면을 받지 않는다. 원격의 [＋] 는 타일 끝에 빈 새 탭을 열고 그 탭으로 옮긴다. 빈 탭에 주소를 넣거나 빈 새 탭을 여는 것은 조작 허용일 때 `remote_browser_open`,
메인 PC 에서 고르지 않은 빈 탭을 닫는 것은 `remote_browser_drop` 이다. 주 창이 알린 북마크(`web_tile/bookmark_list.rs` · `remote_browser_bookmarks`)는
주소 칸 아래 북마크 바 · 빈 탭 목록 · 새 브라우저 타일의 시작 화면에 보이고, 누르면 지금 탭(메인 PC)에서 연다. 따라가기 단추는 없다 — 탭 줄이 메인 PC
순서와 보이는 탭을 그대로 보여 준다. 주소 칸 옆 [↗] 는 지금 탭을 이 기기에서 연다(외부 사이트 = 이 기기의 새 탭 · 로컬 서버와 html = 중계).
아직 열지 않은 탭을 원격이 고르면(`remote_browser_wake`)
주 창 프런트가 그 탭을 화면 밖에서 열고(MCP 가 뒤에서 연 탭과 같은 길), 원격은 새로 생긴 페이지 줄로 옮겨 간다.
CDP Screencast의 최신 JPEG를 남기고 숨긴 페이지에서 프레임이 멎으면 같은 문서의 화면을 다시 찍는다.
숨긴 페이지를 다시 찍는 간격은 기본 160ms다. 같은 장이 3회 이어지면 320ms, 6회부터는 480ms로 늘린다.
여러 기기가 이 간격을 공유하고 새 장이 오거나 사람이 입력하면 기본 간격으로 돌아간다.
머리 13바이트는 화면 번호와 프레임 번호(각각 u32 LE), 상태 1바이트(상위 비트부터 조작 권한 · 뒤로 · 앞으로 · AI 클릭 · 움직임, 하위 3비트는 커서 종류), 커서 위치(u16 LE 둘)다. 움직임은 메인 창 영상 인코더에만 알린다.
같은 WebView에서 이동하면 화면 번호를 바꾸고 조작 연결은 유지한다. 마지막 입력 성공 후 5분이 지나면 조작이 끝난다.
`web_tile/turn.rs`는 같은 창 · 타일의 페이지들을 묶어 UI 스레드에서 조작권을 판정한다. `inspect.rs`는 호출한 로컬 AI 세션을 구분해
다른 주체가 조작 중이면 원래 문서가 유지되는 동안 요청 시한 안에서만 쓰기를 기다린다. 읽기는 조작권을 바꾸지 않는다.
명시적인 인계 요청이 대기하면 새 AI 조작을 막고 현재 묶음이 끝난 뒤 화면 번호를 다시 확인한다. AI 완료 · 종료 신호는 묶음 종료 후 반영하며
신호가 없어도 마지막 묶음 이후 30초 동안 새 조작이 없으면 해제한다. 원격 입력의 주소와 방문 기록 검사는 `cast/input.rs`를 거친다.
`web/browser-input.ts`는 물리 키로 편집 단축키를 판정한다. 조합 중인 글자는 원격 기기에서 편집하고 확정한 뒤 한 번만 전송한다.
복사와 잘라내기는 다른 입력과 같은 순서로 처리한다. 원격 기기의 클립보드에 쓰고 선택이 그대로일 때만 잘라낸다.
직접 입력에서 붙여넣기는 사용자 이벤트의 일반 텍스트만 UTF-16 코드 단위 16,384개까지 받아 1,024개 이하로 나눠 보낸다.
드래그 도중 포커스나 포인터 캡처를 잃으면 버튼을 해제한다. 문서가 바뀌면 대기 중인 입력과 글자 조합을 버린다.
`remote/browser_view/watch.rs`는 관문의 Channel로 바뀐 프레임을 보내고 수신 확인 뒤 다음 장을 보낸다. 스크롤과 드래그 중에는 JPEG 품질을 낮추며 멈추면 복원한다.
그림이 바뀌지 않았으면 상태를 머리만으로 보낸다. 구독이 끊기면 한 번에 한 장씩 요청하고 화면을 다시 받은 뒤 구독을 재시도한다.
재구독 간격은 1초에서 최대 15초까지 늘린다. 3초간 요청이 없으면 캡처를 정리한다.
WebRTC를 따로 켜면 메인 창의 `web/browser-video.ts`가 허용된 페이지의 CDP JPEG를 받아 영상 트랙 하나로 보낸다.
`web/browser-track.ts`는 디코딩한 프레임을 송신 캔버스에 그리고 캡처 시각은 브라우저에 맡긴다. 수동 캡처를 지원하면 새 화면과 연결 유지에만 한 장씩 요청한다.
수신 측에서 트랙을 직접 읽을 수 있으면 화면 갱신 직전까지 도착한 최신 한 장만 캔버스에 그린다. 교체 · 중단 시 대기 중인 프레임도 해제한다.
나머지는 영상 요소의 표시 콜백을 쓴다.
창 사진에는 앱 알림이 섞일 수 있어 원격에 쓰지 않는다. 영상 송신기는 다음 프레임 한 장까지 미리 요청한다.
같은 JPEG가 반복되면 프레임 번호를 유지한다. 영상 송신기가 여덟 번 연속 바뀐 장을 받지 못하면 다음 조회에서 CDP 변경이나 입력을 최대 230ms 기다린다.
연결 초기 이후 정지 화면의 영상 반복 전송 간격은 약 5초다. 송신을 끝내면 트랙을 멈추고 캔버스 크기를 0으로 돌린다.
수신기는 첫 영상이 온 뒤 관문에서 원본 번호가 바뀌었는데도 2초 넘게 영상이 도착하지 않을 때 복구한다. 정지 화면에서는 같은 장이 생략될 수 있다.
첫 영상이 그려지면 관문 구독은 같은 화면의 JPEG 변환을 생략하고 상태만 보낸다. 화면 번호가 바뀌거나 영상이 끊기면 다시 JPEG를 보낸다.
영상 연결이 끊기면 다음 수신 확인에서 이전 송신기를 해제하고, 공유 구독이 유효한 동안 같은 화면에서 재협상한다.
실패하면 1초부터 최대 30초까지 간격을 늘리고 5초 동안 영상이 유지되면 초기화한다.
협상 응답이 오면 첫 영상 대기 시간을 새로 잰다. 메인 창은 선택한 전송 경로의 상대 주소를 확인한 뒤에만 프레임을 요청한다.
정지 화면에서도 송신기의 주기적 통계가 사라지면 JPEG로 돌아간다. 재시도 횟수와 마지막 실패 단계는 현재 화면의 메모리에만 남긴다.
주소, 협상 원문, 예외 본문은 진단 정보에 넣지 않는다.
로컬 서버 중계와는 독립이다.

`web/browser-quality.ts`는 기기가 효율적으로 인코딩할 수 있다고 보고한 코덱을 먼저 협상한다. 목표는 기본 30 fps이며 수신 기기에서
60 fps를 고를 수 있다. 혼잡이나 CPU 제약이 지속되면 송신 해상도와 비트레이트, 프레임 속도 상한을 낮추고 안정되면 단계적으로 복원한다.
수신 기기가 관문에 보내는 ACK에 목표 속도와 화질 설정, 수신 기기의 처리 지연 여부를 싣는다. 메인 창은 약 1초마다 해당 구독의 송신 통계를 갱신하고 이 세 값을 응답으로 받는다.
통계 보고는 한 번에 하나만 진행하며 영상 전송은 응답을 기다리지 않는다. 자동은 스크롤과 드래그 도중에 반응속도를 우선한다. 마지막 입력 후 CDP는 약 400ms 동안 움직임을 표시하고 인코더는 마지막 움직임 표시 후 300ms간 유지해 휠 입력 사이에서 해상도가 출렁이지 않게 한다.
혼잡할 때 화질 우선은 프레임 속도를 먼저 낮추고 반응속도 우선은 화면 크기를 더 줄인다. 어느 쪽이든 사용자의 목표 FPS와 단계별 전송량 상한을 지킨다.
수신 통계는 같은 영상의 그리기 간격을 약 1초 단위로 집계하고 구간 경계의 간격도 포함한다. 정지 화면에서는 간격이 길어진다.
지터는 수신한 영상 패킷의 도착 시간 변동을 나타내며, 손실률은 직전 표본부터의 수신 · 손실 수로 계산한다.
원본 수신 시간에는 권한 확인과 로컬 IPC가 포함되며 정지 화면에서 변경을 기다린 표본은 제외한다. ACK는 관문 수신 확인의 왕복 시간이고 RTT는 영상 연결의 왕복 시간이다.
메인 PC 조회 시간은 이 중 Rust가 페이지에서 최신 프레임을 가져오는 구간이다. 전송 경로나 수신 기기의 문제가 없더라도
원본 수신과 영상 준비 시간이 두 표본 연속 길어지면 CDP 캡처 상한을 1080p → 900p → 720p 순으로 내린다.
여유가 있는 표본이 다섯 번 이어지거나 화면이 열두 표본 동안 정지하면 한 단계씩 복원한다. 같은 문서의 활성 송신기들은
가장 낮은 캡처 상한을 공유한다. WebView2 캡처만 재시작하므로 문서 번호, 페이지 크기, 입력 좌표와 조작권은 유지된다.
전송 단계의 화질 조절은 그대로 동작한다. 상세 화면에는 캡처 상한과 실제 원본 크기, 프레임 시간 예산을 넘긴 가장 느린 단계 또는 네트워크 지연·손실을 표시한다.

**브라우저 타일의 페이지는 GUI 프로세스의 WebView2 자식 창이다.** Tauri 웹뷰가 아니라 wry 로 직접 짓고(`build_as_child`), 페이지마다 우리
호스트 HWND 아래 앱 창에 붙인다(`src-tauri/src/web_tile/` · UI 스레드 표). 프런트는 자리 · 앞뒤 · 보이기를
명령으로 보내고 사건 `web-tile` 로 상태를 받는다(`src/lib/web/` 순수 규칙 · `app/web-*.svelte.ts` 상태 · `WebTile.svelte` 타일 하나 · `WebView.svelte` 페이지 탭 하나).
- **브라우저 MCP 도구**([전문 15](invariants.md#inv-15)). 이 PC의 터미널 · 채팅 타일만 `list_browser_pages` · `read_browser_page` ·
  `act_browser_page` · `navigate_browser_page` · `open_browser_page`를 받는다. 읽기와 조작은 HTTP(S)와 사람이 연 로컬 HTML에,
  직접 이동과 열기는 HTTP(S)에 적용한다. 허락은 CLI가 맡는다.
  세션 서버와 GUI Rust는 `browser-page` 사건과 `browser_answer`로 요청 표와 시한을 공유한다(판 69). 동작마다, 상태를 읽기 전후에
  본문과 프레임의 주소를 확인한다. 이 PC의 Aynx 화면은 거절한다. 루프백 포워드의 호스트 권한은 읽기에 Read, 조작에 Ask 이상이 필요하다.
  사람이 조작을 넘겨받으면 GUI Rust는 원래 AI 타일과 실행 회차를 해당 연결의 조작이 유지되는 동안만 기억한다.
  같은 브라우저 타일 안에서 탭을 바꾸면 같이 옮긴다. 원격 기기는 `handback`에 AI 식별자나 입력을 실을 수 없다.
  원래 탭이 닫혀도 같은 연결이 다른 탭으로 조작을 옮긴 뒤라면 인계 시 선택한 탭의 구조와 새 페이지 ID를 돌려준다.
  `pageChanged:true`는 페이지 ID가 달라졌다는 뜻이다. 인계 대상이 사라지면 자동으로 옆 탭을 조작하지 않고 대기를 끝낸다.
  인계한 뒤 원래 AI가 현재 페이지를 읽기 전까지 첫 쓰기 요청은 새 구조만 읽어 `resumed:true`와 `executed:false`를 돌려준다.
  대기 중이던 클릭 · 입력 · 이동은 문서가 그대로여도 실행하지 않는다. 읽기 요청으로 현재 구조나 화면을 확인했으면 다음 조작부터 정상 처리한다.
  원래 요청 시한이 5초 미만 남으면 대기 중인 AI에 `paused:true`를 돌려준다. 같은 AI는 진행 중인 작업에서
  `read_browser_page`의 `waitForControl:true`로 명시적인 인계를 기다릴 수 있다. 로컬 Codex · Claude 타일은 최대 약 5분,
  그 외에는 약 45초씩 대기한다. 로컬 Codex · Claude를 띄울 때만 Aynx 세션 서버의 도구 요청 시한을 320초로 준다.
  일반 읽기 20초 · 쓰기 45초의 서버 시한은 그대로다. 대기 중에는 1초 간격으로 요청 취소와 호출자의 수명을 다시 확인한다.
  작업 완료 · 연결 종료 · 유휴 해제는 새 AI 턴을 시작하지 않는다. 인계 후 30초 동안 새 요청이 없어도 조작권은 풀린다.
  멈춘 포워드도 문서 이동 시각과 구간 기록을 대조한다. 기록이 사라진 루프백 문서는 새로고침해야 한다.
  `web_tile/inspect.rs`와 `act.rs`가 WebView2에 고정 CDP 메서드를 보낸다. 같은 프로세스의 프레임을 구조 글에 잇고 비밀번호를 가린 뒤 찾기와 변경 비교에 쓴다.
  조작 뒤에는 화면과 요청이 잠잠해질 때까지 제한 시간 안에서 기다리고 기본으로 바뀐 줄을 보낸다. 문서가 바뀌면 남은 동작을 멈추고 새 문서의 구조를 보낸다.
  AI가 조작하는 동안은 탭의 표시 여부와 관계없이 `Emulation.setDeviceMetricsOverride`로 뷰포트를 1280×800에 고정한다.
  사람이 관찰할 때는 타일에 맞춰 표시 배율과 입력 좌표만 조정한다. 사람이 직접 조작하면 타일 크기와 기존 확대율을 복원하고 AI에 돌려주면 다시 고정한다.
  AI가 읽기만 한 숨은 페이지도 1280×800으로 고정하되 다시 보일 때 타일 크기로 돌아간다. 처음 고정할 때는 새 크기가 반영될 때까지 기다린 뒤 읽는다.
  숨은 페이지를 원격에서 조작할 때는 원격에서 정한 크기가 우선한다.
  누르거나 치는 자리는 `cursor.rs`가 CLI 이름표를 단 커서로 보인다. 페이지 호스트 HWND 안의 투명한 자식 창이라 페이지와 사람의 마우스는 건드리지 않는다.
  열기는 AI 타일의 창에만 `browser-open`으로 빈 페이지를 요청한다. GUI가 창과 페이지 ID를 대조한 뒤 이동한다. 배치용 사진은 쓰지 않는다.
- **앞뒤(C안).** 페이지는 평소 앱 웹뷰 앞에 있다. 앱이 페이지 위에 그리는 동안(메뉴 · 대화 상자 · 말풍선 · 끌기)은 그 창의 페이지 전부를
  뒤로 보내고, 앱 바탕에 뚫은 투명 구멍(`clip-path`)으로 페이지가 보인다. 구멍 둘레의 틈은 페이지 바탕색으로 칠한다. 앞뒤를 정하는 곳은
  `app/web-layer.svelte.ts` 하나다.
- **가라앉힘.** 페이지 하나를 숨기거나 닫기 전에 구멍을 닫고 그 페이지만 뒤로 보낸 뒤(`web_tile_sink`), 두 프레임과 지연을 더 기다려 숨긴다
  → [conventions](conventions.md) 의 "브라우저 타일 페이지는 가라앉힌 뒤 숨긴다".
- **움직이는 순간(탭 슬라이드 · 타일 배치 애니메이션)의 배치용 사진.** 페이지는 제자리에 두고 페이지를 찍은 사진(`web_tile_snap` · PrintWindow →
  JPEG)을 상자와 함께 민다. 마우스로 탭을 누르는 순간(pointerdown) 떠날 페이지를 미리 찍어, 클릭 때는 사진이 이미 있다(1초 안의 같은
  문서 · 크기 · 테마만). 슬라이드는 사진을 120ms 까지 기다리고, 못 찍으면 바탕색으로 민다. 기다리는 것은 사진을 걸며 구멍을 닫고
  페이지가 앱 뒤에 간 것까지이고 가라앉히기는 기다리지 않는다. 배치 애니메이션(분할 · 닫기 · 최대화 · 맞바꾸기 · 놓기)은 위치 · 크기
  트랜지션을 첫 자리에 멈춘 채 같은 순서 · 한도로 찍어 걸고 튼다(`app/web-snaps.svelte.ts` · `web/layout-move.ts`). 멈춘 동안은
  아무것도 움직이지 않으니 페이지를 앞에 둔다. 사진을 걸면(한도가 차도) 페이지를 뒤로 보내고, 그것이 끝난 뒤에 튼다. 찍는 동안 앞뒤를
  바꾸면 UI 스레드와 화면 합성이 바빠져 찍기가 한도를 넘겼다. 같은 까닭으로 찍기는 UI 스레드를 거치지 않는다. 호스트 HWND 는 `Send`
  표(`web_tile/win.rs` `HOSTS`)에서 읽고, 찍은 뒤 같은 호스트가 남아 있는지 다시 본다. 배치 플래그
  (`layout-anim.svelte.ts`)는 멈춘 만큼 더 켜 둔다. 트랜지션이 끝나면(늦어도 플래그가 꺼지면) 페이지가 새 자리에 다시 서서 구멍으로
  보이고, 플래그가 꺼지면 앞으로 온다. 새 브라우저 타일의 첫 열기는 배치 애니메이션이 끝난 뒤로 미룬다. 플래그가 꺼지기를 기다린
  다음 그 상자의 등장 · 트랜지션이 끝나기를 늦어도 1초 기다린다. 움직이는 상자를 새 페이지가 따라가면 어긋나고, 짓기 비용에 화면이
  멈추면 트랜지션이 순간이동했다. 사진은 늘이지 않고 찍은 크기로 왼쪽 위에 두며 남는 칸은 틈 색이다. 사진이 걸린 동안 구멍은 사진
  자리까지만 열고, 사진을 걷는 그 플러시에 슬롯 전체로 넓힌다. 분할선 끌기 · 창 크기 조절은 사진 없이 페이지가 따라간다.
  앱 웹뷰와 페이지는 모두 색 관리를 끄고 sRGB 로 고정한다(`--force-color-profile=srgb` —
  `instance::APP_BROWSER_ARGS` · `PAGE_BROWSER_ARGS`). WebView2 가 실행마다 색 관리를 달리 해서 사진과 진짜 페이지 색이 어긋났다.
  사진은 그 창의 메모리에만 있고 밖으로 나가지 않는다(`app/web-snaps.svelte.ts` · 가림막이 오르면 버림).
- **링크는 문 하나**(`app/web-links.svelte.ts`)를 지나 설정 `[web] open_links` 를 따라 브라우저 타일 또는 외부 브라우저로 간다. 브라우저 타일로
  가는 링크는 같은 탭에 열린 브라우저 타일이 있으면 그 페이지 탭으로 연다(`[web] reuse_tile` · 로컬 html 은 늘 새 타일). 원격 창은
  늘 그 기기의 브라우저다.
- **테마와 바탕.** 페이지 프로필의 `prefers-color-scheme` 는 설정 `[web] page_theme`(기본 앱 테마 · 시스템 · 라이트 · 다크)을 따른다(판정
  `web/page-theme.ts` → `web_tile_theme`). 앱 바탕색은 페이지의 첫 문서가 뜨기 전에만 WebView2 기본 바탕으로 쓰고, 문서가 뜨면
  (`ContentLoading`) 흰색으로 바꿔 다시 덮지 않는다. 배경을 칠하지 않은 페이지는 일반 브라우저처럼 흰 바탕이다(팝업도 같다).

보안 제약은 [전문 15](invariants.md#inv-15) → [docs/log/2026-12-05-browser-tile-plan.md](log/2026-12-05-browser-tile-plan.md).
