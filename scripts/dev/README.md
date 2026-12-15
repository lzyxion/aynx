# scripts/dev — 개발 검증 도구

> **fake-agent-headless.mjs** — 오케스트레이션 헤드리스 작업자 · 판정형의 가짜 CLI(개발 빌드 전용 · 모델 호출 없음). 개발 앱을 띄우기 전
> `AYNX_DEV_FAKE_AGENT=<이 파일의 절대 경로>` 를 주면 서버 손이 진짜 CLI 대신 `node <이 파일> <턴 인자>` 를 띄운다 — 인자를 읽어
> Claude stream-json · Codex `--json` 꼴의 JSONL 을 내고 그 턴의 토큰으로 `commit_changes` · `report_done` · `report_review` 를 부른다.
> 지시문 표식 `[fake:blocked|noreport|mismatch|fail|changes|slow]` 로 갈래를 고른다(머리말). 같은 흐름의 cargo 시험은
> `src-tauri/src/orchestration/tests_headless.rs`(가짜 작업자 JSONL 판).

## run-harness.mjs — 하네스 한 판을 통째로 돌린다 (권장 · Edge 는 러너가 띄우고 반드시 끈다)

**헤드리스 하네스는 이 러너로 돌린다.** 2026-09-30 에 손으로 띄운 헤드리스 Edge 약 75벌(msedge 686개)이
꺼지지 않고 남아 PC 가 느려졌다 — 러너는 vite → Edge(새 임시 프로필) → 하네스 → 정리까지 한 프로세스가 쥔다.

```bash
node scripts/dev/run-harness.mjs new-shell-cwd-harness.mjs <outdir>
node scripts/dev/run-harness.mjs file-tree-harness.mjs <outdir> --size 1100x800
node scripts/dev/run-harness.mjs blocks-harness.mjs out.png -- scripts/dev/blocks-search.example.js   # `--` 뒤는 하네스에 그대로
# 옵션: --size WxH(기본 1200x900) · --vite-port N · --cdp-port N · --keep-vite · --timeout 초(기본 600)
#       --settle ms(첫 적재 뒤 가라앉기, 기본 3000) · --no-cdp-arg
```

- 하네스 파일은 이름만 주면 `scripts/dev/` 에서 찾는다. 종료 코드는 **하네스의 것**(시한 초과는 124).
- 포트를 안 주면 빈 포트를 고른다. `--vite-port` 에 이미 vite 가 답하면 **그것을 쓰고 끄지 않는다**
  (`--keep-vite` 로 남긴 vite 를 다음 판들이 이어 쓰는 길 — 다 쓰면 그 vite 는 손으로 끈다).
- 하네스에는 `PAGE_PORT`·`CDP_PORT` 환경 변수와 위치 인자 `<outdir> <cdp>` 를 **둘 다** 준다. 둘째 인자를 다른
  뜻으로 쓰는 판은 러너 안 `ARG_STYLE` 표에 적혀 있다 — `blocks-harness`(outdir 만 · 둘째는 주입 스크립트) ·
  `messenger-harness`(CDP 포트만). 새 판이 그런 모양이면 표에 한 줄 더하거나 `--no-cdp-arg` 를 쓴다.
- 첫 적재가 끝나고 `--settle` 동안 새로고침이 없을 때 하네스를 붙인다. 하네스들은 "사람이 몇 초 늦게 돌린다"
  (그동안 vite 변환이 데워짐)를 전제로 `Page.reload` 뒤 4~5초만 재기 때문에, 곧바로 붙이면 file-tree · ui-scale 이
  타일이 안 떠 FAIL 났다.
- **정리:** 성공 · 실패 · 예외 · SIGINT/SIGTERM · 시한 초과 어느 길이든 Edge 트리(`taskkill /T /F`, 그 밖 OS 는
  프로세스 그룹) → 같은 프로필 명령줄로 한 번 더 쓸기 → 러너가 띄운 vite 트리 → 임시 프로필(`%TEMP%\aynx-harness-*`,
  잠금이 풀릴 때까지 재시도) 순. Windows 에서 러너가 **강제로** 죽으면(시그널이 없어 `kill`·`taskkill /F` 는 곧
  즉사다) finally 가 못 도니, 떨어져 나간 감시 프로세스가 러너의 생존을 1초마다 보다 같은 정리를 대신한다.
- Edge 경로는 `EDGE` 환경 변수가 먼저, 없으면 Windows 기본 경로. 없으면 분명한 오류로 멈춘다.
- 하네스 안에서 `Page.reload` 뒤에는 고정 sleep 대신 `boot-wait.mjs` 의 `waitBoot(ev)`(스플래시가 걷히고 탭 줄이 설 때까지)를
  쓴다 — 찬 vite 에서는 부팅이 4.5초를 넘겨 첫 키가 사라졌다(2026-10-27). 오른쪽 위 단추를 진짜 마우스로 누르는 판은
  `waitToastsGone(ev)` 로 부팅 토스트("탭 N개를 복원했습니다")가 걷힌 뒤 누른다(포인터가 오르면 토스트가 줄지 않는다).
- **여러 판을 동시에 돌리지 않는다** — 같은 `.vite/deps` 를 나눠 쓰는 dev 서버끼리 재최적화가 서로의 청크를 지운다
  (ui-scale 절). 여러 판이면 `--keep-vite` 한 벌에 차례로 붙인다.

### kill-harness-edge.mjs — 남은 하네스 Edge 쓸어 내기

```bash
node scripts/dev/kill-harness-edge.mjs --dry-run   # 끌 것만 보기
node scripts/dev/kill-harness-edge.mjs             # 끈다 (끈 pid · cdp 포트 · 프로필을 찍는다)
```

명령줄에 `--remote-debugging-port` 가 있고 `--user-data-dir` 가 임시 폴더 아래이면서 `aynx-harness-` 또는 `claude`
(에이전트 스크래치패드)를 품은 Edge **만** 트리째 끈다 — 사용자의 Edge·다른 디버그 Edge 는 건드리지 않는다.
Windows 전용(`Get-CimInstance Win32_Process`), 다른 OS 는 "not implemented" 스텁. 프로필 폴더는 지우지 않는다.

### 손으로 띄우기 (예비 — 러너를 못 쓸 때만)

아래 절마다 적힌 `npx vite --port P --strictPort` + `msedge --headless=new --remote-debugging-port=… --user-data-dir=…`
+ `PAGE_PORT=P node scripts/dev/<판>.mjs <outdir> <cdp>` 가 예전 방식이다. **이 길로 띄운 Edge 는 아무도 끄지
않는다** — 판이 끝나면 반드시 Edge 트리를 끄고(`taskkill /PID <pid> /T /F` 또는 위 kill-harness-edge) vite 도 끈다.

**`agent-signal` 을 흉내 내려면 `agent-signal-fake.mjs` 의 `fakeAgentSignal(payload)` 로** — 상태의 권위가 Rust 표(`agent_state.rs`)라
창은 페이로드의 `agentState`·`seq`·`state`·`completed`·`notify` 만 적는다. 도우미가 `stepHookSignal` 로 그 몫을 채워 Rust 와 같은 모양을 쏜다(`window.__emit` 직접은 점이 안 움직인다).

## cdp.mjs — WebView2 CDP 로 앱 조작·캡처

앱을 원격 디버깅 포트를 켜서 띄운 뒤, 페이지 안에서 JS 평가·키 입력·캡처를 한다.
창이 다른 창에 가려 있어도 `Page.captureScreenshot` 은 웹뷰 내용을 그대로 찍는다
(OS 창 캡처는 앞 창에 가려 실패한 적이 있다).

```bash
# 개발 인스턴스 (포트 9222)
WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS="--remote-debugging-port=9222" npm run tauri dev
# 릴리스 exe 단독 실행은 9223 을 쓰면 둘을 구분할 수 있다 (cdp.mjs 는 9222 → 9223 순으로 찾는다)
# 사용자 릴리스 앱이 9222 를 쓰고 있으면 반드시 CDP_PORT=9223 node scripts/dev/cdp.mjs … — 그 포트에만 붙는다
# (다른 하네스는 9222 고정이라 그때는 쓰지 않는다)

node scripts/dev/cdp.mjs eval "document.title"          # JS 평가 (await 지원)
node scripts/dev/cdp.mjs shot out.png [reload]           # 웹뷰 캡처 (reload = 캐시 무시 리로드 후)
node scripts/dev/cdp.mjs key Ctrl+Shift+KeyN [count]     # 키 조합 (ev.code 이름)
node scripts/dev/cdp.mjs console 5                       # 콘솔 메시지 5초 수집
node scripts/dev/cdp.mjs script file.js                  # 파일 내용 평가
```

- 개발 인스턴스는 WebView2 사용자 폴더가 따로다(`io.github.lzyxion.aynx-dev`) — 릴리스 Aynx 가 떠 있어도
  9222 가 먹는다. 개발 창은 `%APPDATA%\aynx-dev` 를 쓰고 제목이 `Aynx (dev)` 다
  ([docs/log/2026-09-26-dev-release-isolation.md](../../docs/log/2026-09-26-dev-release-isolation.md)).

- Node 22+ (전역 `WebSocket`). 의존성 없음.
- 앱 내부 명령은 `window.__TAURI_INTERNALS__.invoke('cmd', args)` 로 부를 수 있다
  (예: `session_stats`, `list_hosts`).
- 합성 클릭(`el.click()`)은 핸들러는 태우지만 사용자 활성화가 없어 **클립보드 API 는 실패**한다.
- 검색 오버레이 검증 예: `input.q` 에 타이핑, `[data-chip="scope"]` 칩, 타일의
  `.xterm-decoration` 개수로 하이라이트 확인.

## perf-idle.mjs — 쉬는 동안의 렌더러 비용 (최적화 전후 비교)

```
CDP_PORT=9222 node scripts/dev/perf-idle.mjs <outdir> [seconds=10]
```

앱 페이지마다 N초 트레이스(메인 스레드 바쁜 비율 · 프레임 · 스타일 재계산 수 · 무거운 호출 위치)와 N초 CPU 프로파일을 뜬다.
원본은 `<outdir>` 에 남아 DevTools Performance 패널로 열 수 있다. 측정 중에는 앱을 만지지 않는다.

- 릴리스 앱은 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` 로 GUI 만 다시 띄워 붙는다.
- **상시 CPU · GPU 는 무한 CSS 애니메이션이 주범이기 쉽다** — 하나만 돌아도 주사율(120Hz)만큼 프레임을 만든다.
  `document.getAnimations()` 를 `pause()` 하며 OS 쪽 렌더러 · GPU 프로세스 CPU 를 비교하면 범인이 바로 갈린다.

## render-web.mjs — Tauri 없이 헤드리스 Edge 로 화면 렌더·측정

사용자가 앱을 띄워 둔 채라 디버그 포트가 없을 때의 우회로. `tauri dev` 의 vite(1420)만 있으면
된다 — `__TAURI_INTERNALS__` 스텁(invoke 는 전부 거부)을 주입해 시작 화면 같은 정적 화면을 그린다.

```bash
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9224 \
  --user-data-dir=%TEMP%/edge-aynx --window-size=520,900 http://localhost:1420/
node scripts/dev/render-web.mjs 520 out.png     # 폭 520 으로 렌더 → 시작 화면 카드 폭·잘림 측정 + 캡처
```

측정 부분(`.start .card`)은 예시다 — 다른 화면이면 스크립트 안의 표현식을 바꾼다. 세션·설정을
쓰는 화면은 invoke 가 거부되어 비거나 오류가 난다(그건 CDP 9222 로 실제 앱에서 본다).

## side-chat-path-links-harness.mjs — 사이드 채팅의 파일 경로 링크

`SideChatFace` 의 `pathLinks` → `app/panes` 의 `openPathFromChat`(2026-11-12). 사이드 채팅 명령 스텁
(`remote-chat-dock-harness` 의 것 · 에이전트 말은 스냅숏의 `liveTurn`)에 파일 명령(`local_stat` · `local_read_text` · `local_home`)을 더했고, `side_chat_dir` 의
답은 하네스가 풀 때까지 붙잡는다. 걸릴 것 / 안 걸릴 것(`[data-path-link]` · title = 풀린 경로 + `:줄`) · 채팅 폴더를 알기 전엔 절대 · `~/` 만 → 안 뒤엔 상대도 ·
탭이 없을 때 클릭 → 새 탭에 문서 타일 · 지금 탭의 포커스 타일(셸) 곁에 문서 타일 · 줄 강조(.md · .ts · `#L12`) · `~/` 는 홈에 이어 stat ·
원격 폰(400x844 · 거울로 탭 하나) 클릭 → 메인 PC 에 `openBeside` 요청 · 덮개 닫힘 · 콘솔 오류 0 을 판정한다. 원격 판은 안내 토스트가 덮개를 덮어 토스트를 숨긴다.
원격 판(데스크톱 1280x860 · 폰)은 거울 흉내가 `mirror_request` 의 문서 요청을 받아 **메인 PC 처럼 새 id** 의 문서 타일을 거울에 더한다 — 원격 창의 줄이
그 새 타일에 걸리는지(`app/panes` 의 `setLineOnOpened`)를 옆에 열기(`openBeside`) · 미리 보기 갈아 끼우기(`replaceTile`) · 이미 열린 같은 파일(요청 없음 ·
거울의 실제 id) · 터미널 경로 링크(openPathFromTerminal)로 본다.
⑧(2026-11-13) **사이드 채팅 알림 줄 → 그 채팅** — 스텁에 둘째 채팅(chat-b)을 두고 `notifySideChat` 으로 알린 뒤 [모두 읽음](`resolveFinishedBanners`)으로
풀어(사이드 채팅 알림은 배너 저장소에 산다 — 지난 알림 줄 = 해결된 배너 기록) 런처 독 알림 칸의 줄(`[data-notify-side-chat]`)이 단추인지 · 누르면 런처 독이
닫히고 chat-b 가 골라져 채팅 독(채팅 갈래)이 열리는지 · 지워진 채팅(목록에 없는 id 의 배너 — 곧바로 저절로 해결)의 줄은 독만 닫히는지 ·
폰은 알림 덮개(`MobileAlerts`)의 같은 줄 → 그 채팅의 폰 덮개가 서는지를 본다.

```bash
node scripts/dev/run-harness.mjs side-chat-path-links-harness.mjs <outdir> --size 1280x860
#   → scpl-before-dir.png · scpl-links.png · scpl-newtab.png · scpl-beside.png · scpl-remote-beside.png · scpl-remote-replace.png ·
#     scpl-remote-term.png · scpl-phone-before.png · scpl-phone-after.png · scpl-notify-row.png · scpl-notify-open.png ·
#     scpl-phone-notify-row.png · scpl-phone-notify-open.png
```

## chat-tile-*-harness.mjs — 채팅 모양 AI 타일 (조각 · 공용 모듈 `chat-tile-kit.mjs` · 전체 `chat-tile-all.mjs`)

(2026-11-27 — `chat-tile/ChatTileLeaf` · `ChatTileFace` · `ChatTilePermCard` · 독 · AI 고르기 상자의 모양 메뉴) 서버 없이 `chat_tile_*` 명령을 스텁이 답하고 사건은
Channel 로 민다(`__ctEmit`). 스텁 서버 표는 `sessionStorage` 에 남아 모르는 채팅의 subscribe 는 `[session-gone]`(잎이 open 으로 세운다) · `h.gone` 이면 한 번
`[session-gone]`. 판정은 화면별 **조각**에 나뉘어 있고, 조각은 저마다 `bootPage` 로 시작해 혼자 돈다(앞 조각의 상태에 기대지 않는다).

- `chat-tile-kit.mjs` — CDP 연결 · 키 · 마우스 · `shot` · `check`(집계 · 조각 끝 `done()`) · 스텁 · `bootPage` · 두 조각 이상이 쓰는 도우미 · 자료.
  **스텁은 여기에만 둔다**(사본을 두면 한쪽이 낡는다). 새 판정은 그 화면의 조각에 넣고, 도우미는 한 조각만 쓰면 그 조각에 · 둘째 조각이 쓰게 되면 공용 모듈로 올린다.
  스텁은 판 46 서버다(스냅숏 `steer` · `queued` · 턴 중 보내기 답 `delivery` 와 `userQueued` · `chat_tile_cancel_held` → `userDropped{canceled}` · `__ctHold` 면 쥠) —
  옛 서버 장면은 `window.__ctSetOld(true)`(리로드를 넘어 남는다 · 두 칸 · `delivery` 가 없다).

| 조각 | 보는 것 |
|---|---|
| `basics` | 독 칸 · 모양 메뉴 · 여닫기 · 보내기 · 흐름 · 도구 줄 · 권한 카드 · [중지] · 모델/강도 · needs-terminal · 리로드 · 턴 중 닫기 물음 · 고르기 상자 · 머리줄(H) · 카드 대기 중 입력 칸(K) · 첨부 · 탭 점 · 배너 · 메신저 · 사이드 채팅 독 문구 |
| `cards` | 권한 모드 칩 · 늘 허용 · 계획 · 질문 · 패치 카드(E1–E13) · Codex 두 축 · 카드 키(CK) · 턴이 끝난 뒤(F) · 마지막 고르기(LS) |
| `remote` | 원격 창 · 폰 400 — 거울로 선 채팅 잎(명세 안 씀) · Codex 카드 · 키 띠 숨김 · 위 두 조각의 원격 몫 |
| `slash` | `/` 메뉴 · 컨텍스트 사용량 · 압축(S1–S15) · 되감기(S16–S30) · 그 원격 창 · 폰 |
| `review` | 검토 · 목표 · MCP 상태 · 속도(S31–S46) · 6차 다듬기(S47–S52) · 그 원격 창 · 폰 |
| `models` | CLI 바꾸기(X) · CLI 기본(Y) · 설정 읽기(Z) · 기억한 CLI 기본(D) · 그 원격 창 · 폰 |
| `head` | 머리줄 칩(J — 폴더 · 브랜치 · 자원) · 원격 창 |
| `tasks` | 작업(T — 하위 에이전트 도구 줄 · 백그라운드 칩 · 목록(좁은 풍선) · 두 자리의 토큰/도구 수 · 중지 아이콘 · 묶기를 켜도 1초 시계가 묶음을 다시 짓지 않음(T2b — V8 정밀 커버리지 호출 수)) · Codex · 원격 창 |
| `convos` | 지난 대화(O — ⋯ 메뉴 · 단축키 · 목록 폴더 · 여는 자리) · 원격 창 |
| `esc` | Esc(E — 정지 · 되감기 고르기 · IME · 전역 층) · 타일 안 찾기 · 코드 블록 단추 · 본문 우클릭 메뉴 · AI 에게 묻기 채우기(E13) · Codex · 원격 창 · 답 속 목록(E14 — 번호 아래 글머리표 · 번호 항목 안 코드 블록 · 흐르는 중) |
| `steer` | 답변 중 끼워 넣기(W — 턴 중 보내기 · 흐린 대기 말풍선 · 읽힌 자리 · 카드 대기 중 · 쥔 글 [취소] · CLI 끝의 되돌림 · 리로드 · 밝은 테마) · 옛 서버의 막힘(K) · 원격 창 · 폰 |
| `fold` | 도구 묶음 문장(F — run 마다 한 줄 · 펼치면 도구 목록 → 내용 · 도는 도구 한 줄 · 좁은 폭 · 묶기 끔) |
| `focus` | 채팅 타일 ↔ 터미널 AI 타일 Alt+화살표 포커스(앱 · 테두리 · 키보드) · 원격 창(거울 재방송 · TUI · 턴 중) · 메인 PC 창 |

```bash
node scripts/dev/run-harness.mjs chat-tile-cards-harness.mjs <outdir> --size 1280x860   # 조각 하나
node scripts/dev/chat-tile-all.mjs <outdir> [--jobs 3] [--only cards,esc] [--timeout 600]
#   전부(또는 이름 일부로 고른 것) — vite 한 벌을 띄워 나눠 쓰고(받은 PID 로만 끈다) · 조각마다 러너가 Edge 를 띄우고 끈다 ·
#   긴 조각부터 · 첫 조각의 페이지가 가라앉은 뒤 나머지 · 조각 로그 <outdir>/<조각>.log · 스크린샷은 <outdir> 한 곳 · 끝에 조각별 ok/FAIL · 시간 · 합계(실패면 종료 코드 1)
#   basics → launcher-dock.png · launcher-dock-menu.png · chat-tile-empty.png · chat-tile-midturn.png · chat-tile-perm.png · chat-tile-model-menu.png ·
#            chat-tile-needs-terminal.png · chat-tile-close-busy.png · launcher-picker.png · launcher-picker-menu.png
#   remote → chat-tile-remote.png · chat-tile-phone.png
#   steer  → steer-typing.png · steer-waiting-dark.png · steer-read.png · steer-card.png · steer-held.png · steer-reload-dark.png · steer-waiting-light.png ·
#            steer-remote.png · steer-phone.png
```

## side-chat-perm-mode-harness.mjs — 사이드 채팅 권한 모드(Manual · Auto)

(2026-11-20 — 판 37 · `chat/ChatPermChip` · `chat/ChatPermMenu`) 스텁은 `side-chat-composer-harness.mjs` 그대로 + 사건 통로 쏘기 · 새 명령
`side_chat_set_perm_mode` · `side_chat_forget_allow` · 스냅숏 `permMode` · `permAllow` · 옛 설정 칸 `side_chat_no_ask: true` 가 남은 외부 서버. 모드 칩 모양 · 자리
(모델 키워드 바로 왼쪽 · 24px · Manual 중성 면 · Auto 강조색) · 카드 단추 셋([이 채팅에서 허용] = `decide{remember: true}` — 종류 글자 없음) · 칩 메뉴(라디오
둘 · "이 채팅에서 허용한 것" · × = `forget_allow`) · 서버가 대신 답한 끝난 한 줄 · 독 320 · 설정 › MCP 에 '묻지 않기' 가 없음 · 원격 데스크톱 · 폰(44px)을 본다. 2026-12-01 두 면 맞추기: 카드의 판 = 채팅 타일 카드(`chat/ChatPermCardBody` — 머리 · 무엇을 줄 · 경로 · 색 diff) · ⑧ 카드 키 `Ctrl+1/2/3`(단추 순서 ·
`Ctrl` 을 누르는 동안만 번호 · 독 밖 포커스 · 메뉴면 안 받음) · Esc(턴 중 = 정지 op 한 번 · 메뉴 먼저 · 턴 없으면 독 닫기) · 입력 칸 글 · D Codex 채팅(독 320 · 파일 변경 · 명령 · 안내 줄).
2026-12-02 E Antigravity 채팅(그 스텁에만 `list_ai_clis` 에 agy): CLI 고르기 · 칩 · 메뉴 · 카드는 Claude · Codex 와 같다(메뉴 두 줄 · 카드 단추 셋 ·
[이 채팅에서 허용] 뒤 허용 목록 '셸 명령' · Auto 고르기) · 명령 · 파일 편집 카드 · Auto 로 대신 답한 줄 · 고정 허용 줄(`by: fixed`) · `denied-by-policy` 알림 ·
컨텍스트 풍선에 압축 · MCP 줄 없음 · 연결 칩 · 부르지 않은 op · 폰 카드.

```bash
node scripts/dev/run-harness.mjs side-chat-perm-mode-harness.mjs <outdir> --size 1280x860
#   → perm-chip-manual.png · perm-card.png · perm-menu-allowed.png · perm-chip-auto.png · perm-auto-line.png · perm-320.png ·
#     settings-mcp-list.png · settings-mcp-editor.png · remote-perm-menu.png · remote-perm-card.png · phone-perm-chip.png ·
#     phone-perm-menu.png · phone-perm-card.png · perm-card-keys.png · perm-card-keys-light.png · codex-perm-320.png ·
#     codex-perm-320-light.png · codex-perm-command-320.png · agy-cli-picker.png · agy-perm-menu.png · agy-perm-command.png ·
#     agy-perm-menu-allowed.png · agy-perm-file.png · agy-perm-chip-auto.png · agy-policy-lines.png · agy-context.png ·
#     agy-plus-menu.png · agy-phone-card.png
```

## side-chat-banner-harness.mjs — 사이드 채팅 알림 = AI 타일 알림 배너

사이드 채팅 알림(끝남 · 권한 · 실패)이 오른쪽 위 토스트 대신 **AI 타일 알림 배너**로 서는지(2026-11-13 사용자 결정 · 목업 A안 — `app/side-chat-notify` →
`app/agent-banners` 항목의 대상 `sideChatId`). 스텁은 `side-chat-path-links-harness` 의 사이드 채팅 명령(채팅 셋)에 통로 먹이기(`__scFeed` — `side_chat_subscribe`
의 Channel) · 창 포커스 스텁(`window.__focus` + `focus`/`blur`) · OS 알림 스텁(`window.Notification` → `__os`)을 더했다.
① 모양 — 로고 · 제목 "Claude Code · <채팅 제목>" · 채팅 칩 · 상태 점(끝남 `--ok` · 권한 `--accent` · 실패 `--err`) · 둘째 줄 · 단추 문구 · 권한 강조 테두리 ·
사이드 채팅 토스트 없음 · 배지(수 · 강조색) · 일반 기록에 안 적힘 ② 진짜 사건 길(권한 사건 → 배너 · 다른 창이 답함 → 저절로 해결 · 오류 턴 끝 → 실패 · 새 턴 → 저절로 해결)
③ `` Alt+` `` 차례(권한 먼저 → 최근) ④ [보기] → 그 채팅 + 해결 ⑤ 독에서 그 채팅을 고르면 해결 · 보고 있는 채팅은 알리지 않음 ⑥ 창이 뒤 → OS 알림 + 배너 →
창이 앞에 서면 곧바로 해결 ⑦ 10초 뒤 알약 → 누르면 펼침 ⑧ 독 "새 알림" 줄 → 그 채팅 · 지난 알림 줄(`data-notify-side-chat`) → 그 채팅 ⑨ 지워진 채팅 → 저절로 해결 ⑩ 원격 폰(400x844) —
배너 · [확인하러 가기] → 폰 채팅 덮개 ⑪ 콘솔 오류 0. 접힘을 실제로 기다려 약 1분.
⑫(2026-11-13) **두 창 완료 확인 공유** — 같은 Edge 에 둘째 탭(`/json/new`)으로 원격 폰 창을 띄워 메인 PC 창과 나란히 둔다(두 탭 모두 `visibilityState` 를 보임으로
스텁). 채팅 사건은 두 창에 같이 먹이고, 서버(op `side_chat_seen` → 방송 `side-chat-seen`)는 하네스가 흉내 낸다(두 창의 `__seenOut` 을 모아 두 창에 `__emit`).
메인 PC 에서 그 채팅을 보면(턴 끝 뒤 입력) 폰의 끝남 배너가 풀리고 · 폰 덮개로 보면 메인 PC 의 실패 배너가 풀리고 · 앞 턴 번호 · 다른 세대의 확인은 버리고 ·
권한 물음은 확인으로 풀리지 않는지를 본다.
⑬(2026-12-06) **턴이 끝난 뒤 붙은 창** — 두 창을 새로 고쳐 스냅숏으로만 붙인 뒤, 폰은 덮개로 보자마자 · 메인 PC 는 독을 열고 입력한 뒤 `side_chat_seen` 을
스냅숏 세대 · 번호로 한 번 보내는지, 돌고 있는 스냅숏(스텁의 `sessionStorage` `scb-running`)이면 보내지 않는지, 스냅숏으로는 배너가 서지 않는지를 본다.

```bash
node scripts/dev/run-harness.mjs side-chat-banner-harness.mjs <outdir> --size 1280x860
#   → scb-three.png · scb-pill.png · scb-alerts.png · scb-phone.png · scb-phone-open.png · scb-two-remote-cleared.png · scb-two-home-cleared.png
```

## doc-head-narrow-harness.mjs — 좁은 문서 타일 머리줄의 [저장] · [새 문서…]

`PaneTools.keepBar`(2026-11-15 — `pane/PaneHeader` 의 `keep-tools` · `DocToolbar` 의 머리줄 안 `container-type: normal`). 스텁은
`msg-actions-harness` 를 줄인 것(가짜 로컬 세션 · 파일은 `window.__files` 표 — 디스크에 쓰지 않는다). 긴 이름의 로컬 문서를 편집 상태로 연다.

```bash
node scripts/dev/run-harness.mjs doc-head-narrow-harness.mjs <outdir> --size 1280x860
#   → h1-wide.png · h2-310.png · h2-300.png · h3-new-box.png · h3-new-opened.png · h4-exists.png
```

- ① 지금 폭 — 도구 단추가 모두 머리줄 안 ② 310px · 300px — [저장] 이 머리줄 · 도구 칸 안에 다 들고 이름이 말줄임(이름이 먼저 준다 · 약 289px 아래로는 [저장] 이 잘린다 — 11-21 그대로 두기로)
- ③ [새 문서…] → 이름 상자("새 문서 · 폴더" · `untitled.md` · [만들기] · [바꾸기] 없음) → 같은 폴더에 빈 파일 하나(쓰기 없음) → 그 파일이 편집 상태로
- ④ 같은 이름 → 만들기 거절뿐(덮어쓰지 않음 · 상자에 까닭) · Esc 로 닫힘 ⑤ 콘솔 오류 0

## doc-side-panels-harness.mjs — 문서 타일의 곁 패널(왼쪽 파일 · 오른쪽 목차)

`DocView` 의 "곁 패널" 절(2026-11-19 — `doc-side-panels.ts` 의 폭 규칙 · `doc/files-controller.svelte.ts` · `DocFiles.svelte` · `app/panes` 의 `switchDocHere`).
스텁은 `doc-head-narrow-harness` 의 것에 폴더 목록(`local_list`)과 하위 폴더 찾기(`list_text_files`)를 더했다 — 파일 · 폴더는 `window.__files` ·
`window.__dirs` 표뿐이다(디스크에 쓰지 않는다). 가짜 폴더 `C:\notes`(a.md · b.md · c.txt · photo.png · .hidden.md · sub\deep.md · empty\) 의
a.md 를 열고, 곁에 다른 폴더의 z.md 타일을 세워 **분할 비율**(`tab.root.ratio`)로 문서 타일 폭을 1100 · 760 · 520px 로 바꾼다(상자 폭을 덮어쓰지 않는다).
확인 상자는 앱 확인 상자(`app/confirm-dialog` 의 `currentConfirm` · `answerConfirm`)로 읽고 답한다.

```bash
node scripts/dev/run-harness.mjs doc-side-panels-harness.mjs <outdir> --size 1400x900
#   → p1-wide · p2-files · p3-empty · p4-find · p4-nomatch · p5-switched · p5-root · p6-outline · p7-both · p7-mid ·
#     p8-narrow · p8-files-drop · p8-outline-drop · p9-confirm · p10-zoomed · p12-swapped ·
#     p13-narrow-swapped · p13-narrow-reopen · p13-narrow-find-reopen (.png)
```

- 기다림 — 누른 뒤에는 패널 상자(`.files-panel` · `.outline-panel`)의 여닫는 움직임(200ms)이 끝날 때까지 기다린다(`settle` — `document.getAnimations()`
  조건 기다림 · 고정 sleep 아님). 폭은 프레임마다 `offsetWidth` 로 적어 본다(`startSampling` — 타일 등장의 크기 변환에 흔들리지 않게)
- ① 머리줄 — 파일 단추는 이름 바로 뒤 · 목차 단추는 도구줄 맨 끝(새로고침 뒤) · 패널을 여닫아도 두 단추 x 그대로 · `aria-pressed` = 보이는가 ·
  연 직후 폭이 0 과 240 사이를 지나 240 에 닿음(움직임이 돈다) · 켜진 파일 토글과 켜진 목차 토글의 계산된 `background-color` 가 같음(포인터를 치우고 잰다)
- ② 파일 패널 — 본문 왼쪽 240(+선 1) · 찾기 칸 · 지금 폴더 줄 · `..` → 폴더 → 파일(그림 · 숨김 없음) · 지금 문서 `aria-current="page"` · 포커스를 가져가지 않음
- ③ 폴더 들어가기 · `..` · 빈 폴더 문구는 목록 안 `..` 줄 바로 아래(꼬리 줄엔 없음 · ↑↓ 가 건너뜀) ④ 찾기(하위 폴더 결과 + 흐린 폴더 · 맞는 것 없음 ·
  ↑↓ 는 본문을 밀지 않음 · Esc 두 번 = 비움 → 본문)
- ⑤ 파일 줄 → 이 타일에서 바뀜(타일 수 · 이름 · 패널 · 본문 포커스 · 미리 보기/고정 표식 · 새 DocView 의 켜진 패널은 첫 프레임부터 240 — 움직이지 않음) ·
  지금 문서 다시 고름 = 그대로 · 곁 타일이 보는 파일 = 그 타일로 · 합성 루트("내 PC")는 찾기 칸이 막힘
- ⑥ 목차 패널 — 본문 오른쪽 240 · `border-left` · 줄 → 그 제목 ⑦ 둘 다(≥882) · 760px 는 나중 것만(넓히면 돌아옴 · 그 폭에서 열면 먼저 것이 명세에서도 꺼짐)
- ⑧ 520px — 같은 자리의 드롭다운 단추 · 파일 드롭다운(단추 왼쪽 변 · 칸 포커스 · 폴더는 안 닫힘 · 파일은 닫히고 바뀜) · 목차 드롭다운(오른쪽 변) · 열린 두 드롭다운 단추의
  바탕색이 같음(켜진 토글과도) · 하나만 · Esc · 넓어지면 닫힘
- ⑨ 편집 중 저장 안 한 변경 → 확인 상자([저장하고 열기] · [버리고 열기]) · [취소] = 그대로 · [버리고 열기] = 바뀜(쓰기 없음) ⑩ 최대화 유지
- ⑫ 넓은 타일의 곁 패널에서 골라 문서 바꾸기(`doc-swap.ts`) — 등장 애니메이션 없음 · 본문만 떠오름 · 파일 칸(폴더 · 줄 · 찾기 글 · 스크롤) 그대로
- ⑬ 같은 것을 좁은 타일(520px)의 파일 드롭다운에서 — 새 타일이 선 모든 프레임에서 드롭다운 닫힘 · 등장 애니메이션 없음 · 다시 열면 넘겨받은
  폴더 · 줄 · 스크롤(든 뒤 10 프레임 내내 — `reopen mount log`) · 닫았다 다시 열어도 스크롤 그대로 · ↑↓ 로 고른 줄이 목록 안에 보임 · 폴더를 옮기면
  맨 위(둘러보기) / 폴더(문서의 폴더가 아님) · 찾기 글 · 결과 · 다시 훑지 않음(찾기). 좁은 새 타일에 곁 패널 목록이 선 rAF 프레임 수는 판정이 아니라
  **관찰** 줄이다(표의 판정 칸 `관찰` — 폭을 재기 전 첫 그리기의 알려진 동작 · 고치지 않기로 함)
- ⑪ 콘솔 오류 · 예외 · Svelte 경고 0

## query-side-harness.mjs — 쿼리(DB) 타일의 스키마 사이드바 여닫는 움직임

`QueryView` 의 감싸개 `.tree-side`(`.side` + 경계 `.vsplit` 을 묶음) + `transition:sidePanelGrow`(2026-11-19 — `browser/tree-accordion.ts` · 200ms ·
문지기 `treeMotionGate` — 사람이 토글을 누른 때만 움직인다). 스텁은 문서 하네스 바탕에 DB 명령 몇(`db_conn_list` 가짜 SQLite 연결 · `db_open` 늘 열림 ·
`db_schema` · `db_objects`)을 더한 것 — 진짜 DB 없이 연결이 열린 상태와 트리(테이블 3 · 뷰 1)까지 선다. 쿼리 타일 둘을 `app/query` 의 `openQueryTile` 로
세우고 첫 타일 폭을 **분할 비율**로 900 · 480px 로 바꾼다.

```bash
node scripts/dev/run-harness.mjs query-side-harness.mjs <outdir> --size 1400x900
#   → q1-open · q2-mid-close · q3-closed · q4-mid-open · q5-dragged · q6-narrow · q6-narrow-drop · q7-wide-back (.png)
```

- 폭은 프레임마다 `offsetWidth`(배치 폭 — 타일 등장의 크기 변환에 흔들리지 않게)로 적는다. 중간 프레임 스크린샷(q2 · q4)은 CDP
  `Animation.setPlaybackRate`(0.1)로 늦춰 찍는다 — 폭 판정은 제 속도의 판에서 잰다
- (c) 처음 설 때 첫 프레임부터 제 폭(221 = `.side` 220 + 경계 1) (a) 토글로 닫기 · 열기 — 폭이 0 과 제 폭 사이를 지남 · 끝나면 인라인 스타일 없음
  (`style=""` 은 전환이 잠깐 건 `overflow` 를 걷은 자리 — 선언 없음) · 감싸개 = `.side` + 1 · `.side` · `.vsplit` 높이 = `.main` 높이
- (b) 닫힌 뒤 `.tree-side` 없음 · `.work` 가 `.main` 폭을 다 씀 (d) 경계 끌기(`button: "left"` 를 실은 mouseMoved — 없으면 끌기로 가지 않는다) ·
  화살표 ← → · Shift (e) 480px 에서 저절로 숨고 900px 로 돌아올 때 전환 없음 · 좁은 토글 = 떠 있는 패널 · Esc
- (f) 켠 토글 · 열린 드롭다운 단추의 계산된 바탕색 = `--accent-soft`(문서 곁 패널 단추의 켬과 같은 토큰) · 끈 토글은 투명 (g) 콘솔 오류 0

## query-list-harness.mjs — 쿼리(DB) 타일의 객체 목록 탭

`query/ObjectList.svelte` · `object-list.ts` · `SchemaTree` 의 `onlist` · `ev.detail > 1` 가드(2026-11-23). 스텁은 `query-side-harness` 바탕에 연결 둘(PG `shop` ·
SQLite `side.db`)을 두고, `db_open` 이 핸들마다 dialect 를 적어 `db_schema` · `db_objects` 가 그 dialect 로 답한다(PG = `public` · `audit`(테이블 81 — 스크롤용),
SQLite = `main`). `db_objects` 는 `comment` · `rows` 를 싣고 `window.__objDelay` 만큼 늦게 답하며, `window.__trunc = { 스키마: [종류] }` 면 그 종류를 잘렸다고 답한다.
`db_table_detail` · `db_definition` · `db_query`(데이터 탭) · `db_tx` 도 스텁이다. 배치 저장은 `workspace-stub` → sessionStorage(`h.ws`)로 다시 읽기를 넘긴다
(`file-ui-keep-harness` 와 같은 길). 두 번 누르기는 진짜 마우스(`clickCount` 1 → 2), 우클릭은 합성 `contextmenu`(blocks 절).

```bash
node scripts/dev/run-harness.mjs query-list-harness.mjs <outdir> --size 1400x900
#   → l1-table-dark · l2-function · l3-filter · l7-data-tab · l6-sqlite · l5-narrow-400 · l5-narrow-300 · s1-struct-comment · s2-struct-plain ·
#     s3-struct-narrow-420 · l1b-table-dark-final · l4-table-light (.png)
```

- ① 접힌 스키마 두 번 누르기 = 목록 탭 하나 · 펼친 채 · `db_objects` 1번(트리와 목록이 두 번 읽지 않음 — 호출자는 스택으로 찍는다) ② 다시 = 탭 그대로 ·
  다른 스키마 = 둘째 탭 ③ 폴더 두 번 누르기 = 종류 바뀜 · 폴더 한 번만 토글 · 종류 단추 개수 ④ 종류별 칸 · 행 글자(천 단위 · "—") · 긴 설명 말줄임
- ⑤ 찾기(강조 · `일치/전체` · nomatch · Esc 두 번 · 표 · 탭 머리에서 Ctrl+F · Ctrl+I) ⑥ 정렬(이름 · 행 — 행 없는 줄은 늘 아래 · `aria-sort`)
  ⑦ 키보드(↓ ↑ Home End · 스크롤 · Enter = 데이터 탭 / DDL · F4 · 겹지정 함수는 `args`) ⑧ 두 번 누르기 · 우클릭 메뉴 항목을 실제로 누름 ·
  위 줄 높이 = 데이터 탭 하위 탭 줄 ⑨ 트리 함수 · 컬럼 줄 두 번 누르기 = 편집기에 이름 한 번 ⑩ 데이터 탭 중 트리 F4 = 쿼리 탭 + DDL
- ⑪ ⟳ · F5(`.spinning` · `aria-busy` · 한 번 더 읽음) ⑬ 저장 모양 `{ n, list: { schema, kind } }` · 다시 읽기 뒤 같은 종류 ⑫ 트리가 읽지 않은 스키마 ·
  사이드를 접은 채 처음 보는 목록 탭이 직접 읽음 ⑭ × · Ctrl+W 확인 없음 · 이름 바꾸기 없음 · 탭 메뉴 = 닫기류 · Ctrl+S 저장 대화 없음
- ⑮ SQLite = 행 · 설명 칸 없음 ⑯ 400 · 300px 에서 설명 → 종류 · 반환 숨음 · 떠 있는 트리의 스키마 두 번 누르기 ⑰ `4+` · truncated 줄 ⑱ 라이트 · 콘솔 0
- ⑲ 데이터 탭 › 구조의 설명(스텁 `db_table_detail` 은 customers 에만 `comment` — 2026-11-23): 컬럼 절 위 '설명' 절(머리가 컬럼 절 머리와 같은 꼴) · 맨 오른쪽 설명 칸 ·
  설명 없는 테이블은 절 · 칸 없음 · 420px 에서 긴 설명이 여러 줄 · 가로 넘침 없음
- **Ctrl+W 는 합성 keydown 으로 보낸다** — Chromium 의 예약 단축키라 CDP 로 보내면 페이지가 막아도 헤드리스 탭 자체가 닫힌다(WebView2 앱에서는 페이지가 받는다).
- 판정에서 빼고 수만 찍는 기존 경고 둘: 데이터 탭의 `bind:this={dataRefs[x.n]}`(`binding_property_non_reactive`) · 다시 읽기 부팅의 `MessengerSettings`
  `assignment_value_stale` — 이 기능 밖이다.

## query-edit-harness.mjs — 쿼리(DB) 타일 데이터 탭의 셀 직접 수정

`query/cell-edit.ts` · `ResultGrid` 의 `edit` · `DataTab` 의 [적용] 줄 · `query-session` 의 `applyEdits` · `app/db-edits`(2026-12-04). 새 기능이라
기존 하네스에 끼우지 않고 따로 뒀다 — 스텁이 표(`orders` 150행)를 쥐고 `db_edit_apply` 가 받은 UPDATE 를 그 표에 얹어야 해서 목록 · 실행 줄 하네스의 스텁과 갈린다.
스텁은 PG 하나(`orders` 기본 키 id · 3번 행 memo 는 잘린 칸 `cutCells` · `audit_log` 기본 키 없음 · `order_view` 뷰), `db_tx` 커밋은 작업 사본을 표에 얹는다.
`db_edit_apply` 는 서버처럼 커밋 방식과 상관없이 커밋하고 열린 작업이 있으면 거절한다. `window.__applyFail = i` 면 i 번째 문장이 "정확히 한 행" 에 걸린다(`rolledBack`).
`window.__rowEdit = false` 는 판 51 앞 서버(`rowEdit` 없음).

```bash
node scripts/dev/run-harness.mjs query-edit-harness.mjs <outdir> --size 1400x900
#   → e1-editing · e2-changed · e3-menu · e4-sql · e5-ask · e6-failed · e7-manual · e8-nokey · e9-light (.png)
```

- (a) 편집 가능 = 띠 없음 · '읽기만' 없음 (b) 두 번 누르기 = 칸 크기 입력 칸 · 포커스 테두리색 · Enter 확정 · 바뀐 칸(3차색 면 · 왼쪽 띠 — 칸 고름 · 행 고름 위에서도) ·
  `변경 1개 · 1행` (c) Esc · Tab · Shift+Tab · 원래 값으로 돌아오면 걷힘 · NULL 칸을 열고 그냥 떠나도 그대로 · F2
- (d) 우클릭 메뉴 차례 · 흐림(NOT NULL · 잘린 칸 · 고치지 않은 칸) · [NULL 로] · [원래 값으로] (e) 고른 칸 Enter · 잘린 칸 두 번 = 상세 카드
- (f) [SQL 보기](PG 백슬래시 = `E'…'`) · [되돌리기] (g) 다음 쪽 전에 묻기(취소 · 버리기 · 적용) (h) 자동 커밋 적용 · 다시 읽음 (i) 실패 = 오류 띠 · 그 행 · 변경 유지
- (j) 수동 커밋: 적용 = 바로 커밋 · 다시 읽음 · "커밋 전" 띠 없음 · 작업 남지 않음 · 실패 = 전부 되돌림 — **실행 줄은 쿼리 탭에만 그려진다**
  (데이터 탭이 보이면 `RunBar` 가 없다) (k) 편집기에서 연 작업 = 막힘 띠 · 모은 변경은 보이고 [적용] 꺼짐 · 두 번 = 상세 카드
- (n) 데이터 탭 × = 묻기 · 타일 닫기(`closePaneIn`) = [버리고 닫기]/[취소] (l) 기본 키 없음 · 뷰 띠 (m) 쿼리 결과 두 번 = 상세 카드 (o) 옛 서버 = 편집 꺼짐 · 띠 없음
- 판정에서 빼고 수만 찍는 기존 경고: 데이터 탭의 `bind:this={dataRefs[x.n]}`(`binding_property_non_reactive`).

## query-takeover-harness.mjs — 쿼리(DB) 타일 가져오기 · 되찾기

`query/takeover.ts` · `mirror/take.ts` · `MirrorPlaceholder` 의 [가져오기] · `QueryView` 의 빌려준 배너 · [되찾기] · `queryTabs` 요청(2026-12-05). 스텁은
`query-edit-harness` 의 PG 표(`orders`)에 가져오기 계약만 얹었다 — `db_open` 은 부를 때마다 임대 회차를 올리고(`window.__lastLease`),
`window.__takeBusy` 면 `takeover` 열기를 `[takeover-busy]` 로 · `window.__lentOpen` 이면 `takeover` 없는 열기를 `[db-lent]` 로 거절한다. `db-state`
(moved · returned)는 하네스가 직접 쏘고, 메인 PC 창의 `queryTabs` 받기는 `mirror_request_inbox` 의 Channel 에 민다. 원격 창 거울은 `chat-tile-kit` 의 `pushMirror` 꼴.
서버가 임대를 옮기는지 · `moved` 를 쏘는지는 보지 않는다(cargo 시험 몫).

```bash
node scripts/dev/run-harness.mjs query-takeover-harness.mjs <outdir> --size 1400x900
#   → qt1-remote-placeholder · qt2-remote-taken · qt3-main-lent · qt4-phone-placeholder ·
#     qt5~qt10(로컬 서버 보기 — 자리 표시 · 꺼짐 · 틀로 보는 중 · 다른 대상 · 폰 둘) ·
#     qt11~qt15(로컬 서버 열기 상자 — 풀이 · 최근 · 잘못된 글 · 꺼짐 · 폰) ·
#     qt16~qt19(빈 브라우저 타일 시작 화면 — 풀이 · 보는 중 · 꺼짐 · 폰) (.png)
node scripts/dev/run-harness.mjs query-takeover-harness.mjs <outdir> --size 1400x900 -- --only=relay   # 판 2b 와 폰의 그 판만
```

- 메인 PC 창 — E `moved{remote:true}` = 빌려준 배너 · [되찾기] · 편집기 `aria-readonly` · 실행 꺼짐 · 탭 줄 inert · 빌려준 동안 온 `queryTabs` 만 명세에 적고
  [되찾기](`db_open` takeover 한 번)가 그 탭 · 글로 선다 · `[takeover-busy]` = 빌려준 상태 + 안내 F `returned` = takeover 없는 열기 G 처음 열기 `[db-lent]` = 조용히 빌려준 상태
- 원격 창 — A 자리 표시 · [가져오기]([따로 열기] 없음 · 누르기 전 `db_open` 없음) → `db_open(takeover, query:<같은 tileKey>)` 한 번 · 거울의 탭 · 글 B `[takeover-busy]` =
  자리 표시 + 안내 D 탭 더하기 = `mirror_request{queryTabs}` · 데이터 탭 셀 편집 → `db_edit_apply` C 내 회차 `moved` 무시 · 남의 회차 = 자리 표시 · `db_close` 없음 · 폰 400 = 자리 표시가 화면 안
- 원격 창 브라우저 타일(판 2b · 로컬 서버 보기) — 루프백 http 의 [여기서 보기] · [새 탭에서 열기] · 새 탭 순서(빈 창 → 표 → `opener` 끊기) ·
  틀(`sandbox` 에 `allow-top-navigation` · `allow-popups-to-escape-sandbox` 없음 · `src` = 표) · 새로고침 · 닫기 · 거절 = 누르기 전 + 오류 줄 ·
  자리마다 대상 하나(가짜 `__pickSlot` — 다른 대상 둘은 나란히 · `__slotCap = 1` 이면 다른 대상이 가져가고 앞 타일은 누르기 전 · 같은 대상 둘은 함께 ·
  링크는 빈 자리가 있으면 틀 그대로, 자리를 갈아 끼우면 걷힘) · 꺼짐 · 링크 ·
  메인 PC 가 연 로컬 html 타일(H1 — 같은 단추 둘 · html 안내 글 · 표는 그 `file:///` 주소 · 틀 제목에 파일 이름). 표는
  `window.__ticketUrl`(없으면 `127.0.0.1:9` — 틀이 바깥으로 나가지 않는다) · `window.__ticketReject` 로 고른다. 틀 안을 눌렀을 때의 초점 타일은 관찰만
- 로컬 서버 열기 상자(L · `LocalServerBox`) — 원격 창 팔레트 `>로컬` → 상자 → `5173` Enter = 같은 새 탭 길(표 `http://localhost:5173/` 한 번) · 최근 줄
  (`localStorage` `aynx.remote.relayRecent` · 표가 거절된 주소는 넣지 않음) · 최근 줄 클릭 · 잘못된 글(`192.168.0.10:3000` · `https://localhost`)은 창 없이 까닭 줄 ·
  중계 꺼짐 = 안내 + 입력 막힘. 폰은 시트 "기타" 의 줄 → 위쪽 · 가로 꽉 상자 → [열기] · 최근 줄 44px · '뒤로' = 닫힘. 끝에 메인 PC 창을 띄워
  팔레트에 그 명령이 없는지 본다(`--only=relay` 에서도)
- 원격 창 브라우저 타일(S · 2단계) — 독의 `[data-launch="web"]` = `mirror_request` `openPane`(종류 `web` · 주소 없음) 한 번 · 빈 브라우저 타일 거울 = 시작 화면
  (`[data-mirror-relay-start]`) → 포트 Enter = 표 한 번 · 틀 · 최근 맨 앞 · 메인 PC 로 가는 요청 없음 → ✕ = 시작 화면(칸에 주소) → [새 탭에서 열기] = 빈 창 → 표 →
  이동 · 잘못된 글 = 표 · 창 없이 까닭 줄 · 최근 칩 · 다른 타일로 갔다 오면 틀 없이 마지막 글 · 꺼짐 = 안내 + 막힘 · 메인 PC 가 루프백 주소를 넣으면 지금의
  자리 표시(단추 둘) · 비 루프백이면 [이 기기에서 열기]. 폰은 같은 시작 화면(저절로 포커스 없음 · 44px) · 시트 "새 타일" 에 브라우저 없음. 메인 PC 창의 빈
  브라우저 타일에는 시작 화면이 없다
- 판마다(메인 PC · 원격 · 폰) 콘솔 오류 · 예외 · Svelte 경고 0 — `binding_property_non_reactive` 는 query-edit 처럼 수만 찍는다.

## msg-actions-harness.mjs — 대화의 말 복사 (사이드 채팅)

`TranscriptBody` 의 `copyable`(2026-11-14 — 목업 F1 · `transcript.ts` 의 `agentTurnCopies`). 스텁은 `code-to-term-chat-harness` 를 줄인 것이고,
사이드 채팅은 기록이 있는 채팅(`links.claude` · 턴이 돌지 않음)으로 뜬다. 대화 글은 턴 1 = 글 · 도구 · 글(제목 + 코드 울타리), 턴 2 = 글 하나.
클립보드는 진짜 `writeText` 를 부르되 쓴 글을 `window.__clip` 에 적는다. 판 셋 — 로컬 사이드 채팅 · 원격 데스크톱 · 원격 폰(400x844 · 터치).

```bash
node scripts/dev/run-harness.mjs msg-actions-harness.mjs <outdir> --size 1280x860
```

- ① 사람 말풍선마다 [복사] — 호버 전 숨김(자리는 22px 늘 있음) · 호버에 보임 · 말풍선 바로 아래 · 오른쪽 끝 ② 클립보드 = 말풍선 글 · 토스트 "복사했습니다"
- ③ 에이전트 [복사]는 턴마다 하나(그 턴 마지막 에이전트 줄 안 · 왼쪽 끝) ④ 턴 글 = 글 조각만 빈 줄로(도구 출력 없음 · 울타리 그대로)
- ⑤ 말풍선 포커스 → Tab = 그 [복사] ⑥ 진행 중 턴(사이드 채팅 통로의 지금 턴)엔 에이전트 [복사] 없음 · 첨부 칩 있는 사람 말의 [복사] = 글만
- ⑦ 폰 — 말풍선을 누르면 보이고 다른 곳을 누르면 숨음 · 눌러 복사 ⑧ 콘솔 오류 0
- ⑨ 에이전트 답 아래 단추는 [복사] 하나뿐(2026-11-15 사용자 결정 — 옛 [문서로 내보내기]를 걷음) — 사이드 채팅 · 원격 데스크톱 · 폰

## code-to-term-chat-harness.mjs — 코드 블록 [터미널에 넣기] (사이드 채팅)

사이드 채팅에서 코드 블록을 셸로 보내는 경로를 로컬과 원격 데스크톱·폰에서 확인한다. 셸 스텁은 OSC 133 프롬프트를 내고 괄호 붙여넣기를 켠다. 원격에서 새 탭을 요청하면 메인 PC처럼 새 셸을 거울에 더한다.

- ① 셸 블록(bash · powershell · 언어 없음)에만 [터미널에 넣기], ts 는 [복사]만 · 자라는 꼬리의 닫힌 블록엔 단추 · 닫히지 않은 울타리엔 띠 · 단추 없음
- ② 셸 하나 → 상자 없이 바로 넣기: `write_session`(출처 `paste`) 바이트 = `codeForTerm`(주석 · 빈 줄 빠짐) 을 괄호 붙여넣기로 감싼 것 · 밖에 `\r` 없음 · 받는 셸로 포커스(xterm 입력 칸)
- ③ 셸 둘 → 고르기 상자(사이드 채팅 "새 탭에 터미널 열기") · 줄 고르기 → 그 셸 · Esc → 닫힘 · 포커스 = 누른 단추
- ④ 셸 없음 → 새 탭에 셸 · 준비 뒤 넣기
- ⑥ 원격 데스크톱 · 폰: 있는 셸에 바로(시청 임대의 stream) · 다른 탭에만 셸이면 상자 → 새 탭 요청 하나 → 새로 나타난 셸(`hs-2`)에 넣기 · 폰은 넣은 뒤 덮개 닫힘.
  원격 판은 안내 토스트("메인 PC 창이 닫혀 있어…")가 폰 덮개의 단추를 덮어 토스트를 숨긴다. ⑦ 콘솔 오류 0
- ⑧ (2026-11-13 폰 실기) 두 번 넣기 — 메인 PC 창 · 원격 데스크톱 · 원격 폰마다 셸 없음 → 새 탭에 넣기 → 채팅으로 돌아와 4.5초 뒤 다시(상자 없이 같은 셸) →
  시작 탭을 보다가 채팅에서 그 셸을 골라 넣기. 폰 배치는 화면 밖 타일의 시청자를 3초 뒤 떼어(`parkDelayMs`) 수정 전에는 "PowerShell 7의 세션이 끊겨
  있습니다" 가 났다 — 지금은 그 타일로 가서 다시 붙은 뒤 넣는다(`app/code-to-term` 의 `deliver`). 토스트는 저장소(`toast.svelte.ts`)를 훑어 모은다.
- 스텁 셸은 메아리를 내지 않아 캡처의 터미널에는 넣은 글이 보이지 않는다 — 넣은 바이트는 `window.__writes` 로 본다.

```bash
node scripts/dev/run-harness.mjs code-to-term-chat-harness.mjs <outdir> --size 1280x860
#   → ctt-chat-blocks.png · ctt-chat-newtab.png · ctt-chat-picker.png · ctt-ai-blocks.png · ctt-ai-beside.png · ctt-ai-picker.png ·
#     ctt-remote.png · ctt-phone-before.png · ctt-phone-after.png · ctt-remote-twice.png · ctt-phone-twice-1.png · ctt-phone-twice-2.png · ctt-phone-twice-3.png
```

## flat-corner-harness.mjs — 평면 상태줄 왼쪽 · 오른쪽의 안쪽 모서리 곡선

`+page.svelte` 의 `.canvas-corner` 절(2026-11-03). 재질(평면 · 글래스) × 자리(왼쪽 · 오른쪽) × 배율(1 · 1.25 · 1.5) 마다
조각 · L 위 변 · 기둥 선의 자리를 재고 모서리를 6배 확대해 찍는다. 배율 1 에서는 창 전체와 세션 판(Ctrl+Shift+M)을 연 모서리도
찍어 자르는 상자의 곡률을 본다. 숫자가 맞아도 반투명 겹침 · 소수 배율 실금은 그림에서만 보이니 확대 그림을 눈으로 본다.

```bash
node scripts/dev/run-harness.mjs flat-corner-harness.mjs <outdir> --size 1100x700
# <outdir>/corner-<flat|glass>-<left|right>-<1|1.25|1.5>.png · -full.png · -sheet.png
```

## file-ui-remote-harness.mjs — 원격 창의 파일 타일 보기 요청

원격 창 흉내로 뜨고 탭은 `mirror-layout` 방송으로 세운다. 토글 → 요청 한 번 · 그 값의 거울 갱신에 유지 · 슬라이더 연타 = 요청 하나 · 거절돼도 안내 없음 · 메인 PC 없으면 안 보냄. 실제 GUI · 주 창 왕복은 아니다(주 창 적용은 `file-ui-keep-harness` ⑨).

```bash
node scripts/dev/run-harness.mjs file-ui-remote-harness.mjs <outdir> --size 1100x800
```

## mirror-layout-anim-harness.mjs — 원격 창의 배치 애니메이션

원격 창 흉내로 뜨고 `mirror-layout` 방송으로 파일 타일(세션 없음)을 세운 뒤 스냅숏을 바꿔 민다. 첫 스냅숏 · 비율만 = `.host.anim` 없음 · 곧바로 새 자리,
분할 · 자리 바꾸기 = `anim` 과 상자의 위치 · 크기 트랜지션(260ms 뒤 걷힘), 닫기 = 유령 하나 + `anim`, 폭 400(폰 배치)의 분할 = `anim` 없음.
타일 id 꼬리는 숫자로 둔다 — 상자 순서가 `paneOrder` 라 숫자가 없으면 자리 바꾸기에 DOM 노드가 옮겨져 트랜지션이 끊긴다.

```bash
node scripts/dev/run-harness.mjs mirror-layout-anim-harness.mjs <outdir> --size 1100x800
```

## file-ui-keep-harness.mjs — 파일 타일 보기 설정 유지

숨김 · 보기 · 장소 · 미리 보기 · 크기의 F5 유지 · 새 타일 = 마지막 값 · 다른 타일 · 복원은 그대로 · 설정 기본 보기와의 관계 · 원격 파일 타일 · 복제 · 망가진 값(헤드리스 스텁).

```bash
node scripts/dev/run-harness.mjs file-ui-keep-harness.mjs <outdir> --size 1100x800
```

## file-thumbs-harness.mjs — 파일 타일 아이콘 보기의 그림 썸네일 · 경로 칸 ⟳ 회전

`browser/thumbs.ts` · `thumbs.svelte.ts` · `FileList` 의 `use:thumbs.watch` · `LocationBar` 의 `spin()`(2026-11-23). `file-glyphs-harness` 스텁에 그림 230장 남짓(가로 · 세로 · 투명 PNG ·
크기 있는/viewBox 만 SVG · GIF · JPG · WebP · 깨진 `broken.png` · 목록 크기 25 MB `huge.png`)을 더했고, `local_read_preview` 는 OffscreenCanvas 로 만든 진짜 바이트를
`window.__readDelay` 뒤에 준다(진행 중 수 `__maxInflight` · 읽은 경로 `__reads` · mtime 은 `__mt`). 보이는 칸(±64px)만 · 동시 ≤ 3 · 읽는 중 dim · 상자 = 글리프 · 비율 ·
huge 는 안 읽음 · broken 은 한 번 · ⟳ = 다시 안 읽음(mtime 바뀐 것만) · 보기 왕복 · 확대 = 추가 읽기 없음 · 클릭/더블클릭/우클릭 · `img` draggable=false ·
타일 닫기 = 만든 Blob URL 다 거둠(`URL.createObjectURL` 을 감싸 셈) · ⟳ 회전(⟳ · 메뉴 새로고침 · 머리줄 배치 · 몸 배치 · 폴더 이동은 안 돎) · 라이트 · 콘솔 예외 0.
포인터를 비킬 때 창 오른쪽 끝으로 보내지 않는다 — 채팅 독이 호버로 열려 머리줄 ⟳ 를 덮는다.

```bash
node scripts/dev/run-harness.mjs file-thumbs-harness.mjs <outdir> --size 1100x800
#   → thumbs-loading.png · thumbs-dark.png · thumbs-zoom-max.png · thumbs-light.png
```

## agent-seen-harness.mjs — 완료 확인 공유

`app/agent-seen.svelte.ts`(2026-11-04). 원격 창 흉내 + 탭 직접 세우기 · 신호는 `fakeAgentSignal` · 다른 창의 몫은 `window.__emit('agent-seen', …)` 주입. 표식 → 보기 → op 한 번 · 수신(옛 seq · 권한 배너 유지) · 숨김/가림막/비포커스/입력 없음 · 폰 solo · 스냅숏으로 깨어남을 판정한다. `REPRO=1` 이면 폰 자체의 지우기까지만(고치기 전 코드 재현용). 서버 왕복은 Rust 시험이 본다.

```bash
node scripts/dev/run-harness.mjs agent-seen-harness.mjs <outdir> --size 400x844
```

## sheet-tile-drag-harness.mjs — 세션 판 칸 끌기

`SessionSheet.svelte` 의 칸 끌기(2026-11-04). 놓는 곳 표(판의 칸 · 시작 타일 · 판 아래 타일 · 탭 줄 · 창 밖) · 보던 탭 유지 · 마지막 탭의 시작 타일 · 받지 않는 자리 · 끄는 중 blur · 왕복 뒤 세션을 판정한다.
판정표는 합성 `DragEvent` 로, 칸에서 끌기가 시작되는지와 칸 → 칸 하나는 `Input.setInterceptDrags` + 진짜 마우스 입력으로 돈다. OS 끌기 창 · 창 밖 커서 · Esc 취소 · 다른 창 탭 줄은 어느 쪽으로도 재현되지 않으니 사람이 본다.

```bash
node scripts/dev/run-harness.mjs sheet-tile-drag-harness.mjs <outdir> --size 1280x860   # 헤드리스 스텁
HARNESS_REAL=1 CDP_PORT=9222 PAGE_PORT=1420 node scripts/dev/sheet-tile-drag-harness.mjs <outdir>   # 이 워크트리의 개발 앱(만든 탭 · 워크스페이스는 끝에 지운다)
```

## session-sheet-harness.mjs — 세션 판 여닫기 · 키보드 · 덮개

`Ctrl+Shift+M` 세션 판(2026-11-21 — 지운 대시보드 판들이 보던 것 가운데 살아 있는 넷). 진짜 키로: 열면 키보드가 판으로 · Escape 와
같은 단축키로 접히고 열기 전 터미널로 돌아옴(전이 뒤까지) · Tab 으로 로빙 칸에 들어가 ←→ · ↑↓(탭 카드) · Home/End · Enter 로 그 탭 · 그
타일의 터미널로 · 떠 있는 동안과 여닫는 사이 `resize_session` · 타일 상자 그대로 · 여닫기 몸짓(열리는 중간 transform · 닫는 순간 `inert` ·
`reduce` 면 즉시) · 채팅 타일도 AI 카드(유휴 · 실행 · 권한 대기 — 점 재료는 직접 적는다) · 콘솔 예외 0. 끌기는 위 판이 본다.

```bash
node scripts/dev/run-harness.mjs session-sheet-harness.mjs <outdir> --size 1280x860   # sheet-open.png · sheet-keyboard.png · sheet-chat.png
```

## blocks-harness.mjs — 헤드리스 Edge 에 가짜 로컬 세션을 열고 OSC 133/7 바이트를 직접 밀어 넣기

render-web.mjs 의 스텁을 확장한 것. `open_local_session` 을 가로채 Tauri `Channel` 의 콜백 id 를
잡아 두고, `window.__feed(sessionId, text)` 로 셸 출력을 흉내 낸다 — 진짜 셸 없이 블록(A·B·C·D)·
cwd(OSC 7)·실패 표시·블록 검색·거울 push 까지 검증할 수 있다.

```bash
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9224 \
  --user-data-dir=%TEMP%/edge-aynx --window-size=1100,700 http://localhost:1420/
node scripts/dev/blocks-harness.mjs out.png                          # 블록 3개(성공·실패·성공) 주입 후 캡처
node scripts/dev/blocks-harness.mjs out.png scripts/dev/blocks-search.example.js   # 주입 뒤 페이지에서 스크립트 평가(예: #검색·점프 확인)
CDP_PORT=9231 node scripts/dev/blocks-harness.mjs out.png            # 9224 를 다른 판이 쓰고 있을 때
```

블록 뒤에 **OSC 8 하이퍼링크 · OSC 52 원격 클립보드** 두 판이 더 붙는다
(docs/log/2026-09-23-osc52-osc8.md). 기대 출력:

```
osc8 hover → menu: 1 link: ["https://example.com","https://example.com"]
osc8 open_url (plain / ctrl): 0 1
osc52 write → clipboard: ["aynx-osc52"] toast: 1
osc52 query → writes: 1 reads: 0 new invokes: 0
```

- **스텁이 `load_settings` 로 WebGL 을 끈다.** 가속 렌더러에서는 화면 글자가 canvas 라
  `.xterm-rows` 가 통째로 비어 있어 링크 라벨의 좌표를 잴 수 없다.
- OSC 8 은 **주소가 화면 글자에 없다** — 라벨만 보인다. 그래서 진짜
  `Input.dispatchMouseEvent` 로 포인터를 올리고, 앱이 붙든 `hoveredLink` 를 **우클릭 메뉴의
  `title`** 로 읽는다. 그 **우클릭만은 합성 이벤트**다: CDP 의 오른쪽 버튼은 `contextmenu`
  DOM 이벤트를 만들지 않는다.
- `open_url (plain / ctrl): 0 1` 이 조작 규칙 그 자체다 — 그냥 클릭은 열지 않는다.
- OSC 52 쓰기는 `navigator.clipboard` 스텁(`window.__clip`)으로 받는다. `reads` 는 플러그인
  invoke `plugin:clipboard-manager|read_text` 와 웹 API `readText` 를 **둘 다** 센다
  (docs/log/2026-09-28-clipboard-plugin.md). **읽기 요청(`?`) 줄의
  `writes 1 · reads 0 · new invokes 0`** 이 요점이다: 아무 답도 나가지 않았다는 뜻이고,
  그것이 이 기능의 유일한 보안 불변이다.

## input-source-harness.mjs — 터미널 입력의 출처(크기 주인 판정)

`term/input-source.ts` · `Terminal.svelte` 의 `inputContext`. `new-shell-cwd-harness` 스텁의 줄임판(가짜 로컬 세션 · `window.__feed`)에 셸 타일
하나를 열고, **신뢰된 입력**(CDP `Input.dispatchMouseEvent` · `Input.dispatchKeyEvent`)을 쏴 `write_session` 의 `source` 를 본다 — 일반 화면의 키 =
`keyboard` · 대체 화면(`?1049h`, 마우스 추적 없음)의 휠 → 방향키 = `mouse` · 그 직후 키 = `keyboard` · `?1000h ?1006h` 의 클릭 → SGR = `mouse` ·
Ctrl+F3(`ESC[1;5R`) = `keyboard`. 합성 `dispatchEvent` 로 바꾸면 안 된다 — 신뢰된 이벤트는 리스너 사이에 마이크로태스크가 돌아, 구간 깃발을
마이크로태스크로 내리는 결함을 합성 이벤트는 재현하지 못한다(그 결함이면 휠 · Ctrl+F3 두 줄이 FAIL).

```bash
node scripts/dev/run-harness.mjs input-source-harness.mjs <outdir>   # 약 15초 · <outdir>/input-source.png
```

## size-notice-harness.mjs — 다른 기기 크기 안내의 카드(옆/아래 빈자리 · 겹친 카드 · ✕)

`input-source-harness` 스텁에 임대를 싣고 `window.__emit('session-size-owner', …)` 로 주인을 바꿔, 작은 주인 크기 = 빈자리 카드 · 큰 주인 크기 = 상자 안 오른쪽 아래에 겹친 카드(✕) · ✕ → 꼬리표 단추 → 팝 · 다시 주인이 됐다 잃으면 카드가 다시 뜸 · [이 창 크기로] → `claim_session_size` 를 본다.

```bash
node scripts/dev/run-harness.mjs size-notice-harness.mjs <outdir>   # 약 15초 · <outdir>/side.png · over.png
```

`mobile-fit-harness.mjs` — 폰 배치의 ⤢ 가 카드의 [이 창 크기로] 노릇: 꺼짐 = 자격 없이 붙음 · ⤢ = 자격 있게 다시 붙어 키 없이 `claim_session_size` · 다른 쪽이 주인(이벤트) = ⤢ 저절로 꺼짐 · 다시 켜기 · 끄기(`node scripts/dev/run-harness.mjs mobile-fit-harness.mjs <outdir> --size 400x844` → `fit-on.png` · `fit-off.png`).

`mobile-settings-harness.mjs` — 폰 설정의 전체 설정: 첫 화면에 메인 PC 묶음 없음 · 전체 설정 네 묶음 순서 · 하위 화면 들어가기 · 뒤로 · 세터(언어 · 커서 · 에이전트 · 자동 잠금)가 `save_settings` 로 · Esc · 휴대폰 '뒤로' 한 칸씩 · 알림 규칙 줄 흐림 · MCP 화면에 값 없음 · `openSettingsAt` 이 폰에서 설정 창 대신 덮개 · 넓은 원격 창은 설정 창 · 설정 창을 연 채 폰 폭으로 줄면 덮개가 이어받음(미저장 편집이면 닫기 물음) · 보안 화면의 들어가기 관문(마스터 확인 · 잠금 해제 창이 덮개 위에 뜨는지) · 앱 업데이트(다리 흉내 `__AYNX_DEVICE__` — 앱 버전 줄 · 토스트 · 하위 화면 · [업데이트] = APK 주소로 `open_url` · 최신 · 옛 앱)(`node scripts/dev/run-harness.mjs mobile-settings-harness.mjs <outdir> --size 400x844` → `ms-<화면>-400.png` · `ms-<화면>-320.png` · `ms-security-{gate,master,unlock}-<폭>.png` · `ms-wide-settings.png` · `ms-app-update-*.png`).

## keygen-harness.mjs — 호스트 폼과 공개키 설치 고르개를 스텁 위에서 몰아 본다

`blocks-harness.mjs` 의 사본 — 스텁 표와 시나리오만 다르다
(docs/log/2026-09-17-keygen.md). `web-01` 을 수정 모드로 열고 "새 키 만들기…" 모달을 채워
제출한 뒤, 설치 고르개의 무리 셋을 확인한다.

```bash
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9224   --user-data-dir=%TEMP%/edge-aynx --window-size=1100,800 http://localhost:1420/
node scripts/dev/keygen-harness.mjs out-prefix   # <prefix>-modal.png · <prefix>-groups.png
node scripts/dev/run-harness.mjs keygen-harness.mjs <outdir>   # 인자가 있는 폴더면 그 안의 keygen-modal.png · keygen-groups.png
```

- 판정 없이 값을 찍는 캡처용이지만, 식이 예외(`EXC …`)로 끝나거나 페이지 예외가 있으면 종료 코드 1 이다(2026-11-21).
- 폼은 `app/hosts/form.svelte.ts` · `form-model.svelte.ts`, 설치 고르개는 `app/hosts/install-key.ts` 에서 부른다 — 배럴
  `hosts.svelte.ts` 는 앱이 안 불러 리소스 목록에 없다.

- **앱의 모듈 인스턴스를 직접 부른다** — `performance.getEntriesByType('resource')` 에서 실제
  URL(`?t=<시각>` 포함)을 찾아 `import()` 한다. URL 을 손으로 적으면 Vite HMR 의 질의가 달라
  `$state` 를 공유하지 않는 **사본**이 생기고, "함수는 먹는데 화면이 안 바뀌는" 증상이 된다.
- **암호구는 로그에 찍지 않는다.** 단언은 `typeof`·`length` 로 "보냈는가" 만 본다.

## host-form-tabs-harness.mjs — 호스트 폼의 세 탭(접속 · 표시 · 세션)

`keygen-harness.mjs` 의 사본 — 스텁 표와 시나리오만 다르다
(docs/log/2026-09-20-host-form-tabs.md). 추가 모드(볼트 줄이 없다)와 수정 모드를 차례로 열어
왼쪽 내비의 세 칸을 눌러 보고, 각 섹션이 **언마운트되지 않고** 자기 id 를 그대로 들고 있는지
센다. 이어 **접속 탭에서** 잘못된 스크롤백으로 제출해 오류가 세션 탭으로 데려가는지, 창을
520px 로 줄여 [저장]이 화면 안에 남는지 보고, 마지막으로 **앱이 그리는 고르개·자동완성**
(네이티브 `<select>`·`<datalist>` 를 대신한 `Dropdown`·`Combobox`)을 연다.

```bash
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9224   --user-data-dir=%TEMP%/edge-aynx-hostform --window-size=1100,800 http://localhost:1420/
node scripts/dev/host-form-tabs-harness.mjs out-prefix 9224
# <prefix>-add.png · -edit-connect.png · -edit-display.png · -edit-session.png · -error-jump.png · -short.png
# <prefix>-dropdown.png (경유 호스트 목록) · <prefix>-combobox.png (그룹 칸 자동완성)
# <prefix>-icon-search.png (아이콘 칸에 `deb` — 격자가 데비안 하나로 좁은 판)
# <prefix>-tags.png (태그 칸 아래에 칩이 쌓인 판)
```

- **첫 줄이 `import hosts module: module not loaded yet` 이면 그대로 한 번 더 돌린다.**
  Vite 를 막 띄운 뒤의 첫 판은 `hosts.svelte.ts` 가 아직 네트워크 기록에 없어 모듈을 잡지
  못한다 — 두 번째부터는 붙는다(잠깐 기다렸다 돌려도 된다).
- 오류 제출은 **두 번** 한다. 같은 실수를 두 번 해도 탭이 다시 따라오는지가 요점이다
  (`formErrorField` 를 비우지 않으면 두 번째에 안 움직인다).
- `<form novalidate>` 가 빠지면 이 하네스의 `requestSubmit()` 이 **조용히 아무 일도 하지
  않는다** — `error:` 가 `null` 로 나오면 그것부터 의심한다.
- **⑤ 는 폼을 다시 열고 시작한다.** ③ 이 남긴 오류 한 줄과 나쁜 스크롤백을 지워야 "Enter 로
  골랐지 제출하지 않았다"(`no submit (calls before/after): 0 0` · `no error: true`)를 잴 수
  있다. `Escape`·`Enter`·`↓` 는 `Input.dispatchKeyEvent` 로 넣는다 — 여기서 걸린 판단이 기본
  동작 취소와 포커스 되돌리기라 가짜 이벤트로는 잴 수 없다.
- 그룹 칸에 `pr` 을 치면 줄이 **둘**이다(`prod` · `prod/web` — 조상 경로도 후보다). 하네스는
  `↓` 로 둘째 줄을 고른 뒤 Enter 를 누른다. 두 PNG 는 **눈으로 본다**: 상자의 둥근 모서리·
  테두리·그림자·줄 하이라이트가 우클릭 메뉴(`.ctx-menu`)와 같아야 한다.
- **⑥ 은 아이콘 칸이 검색창인지를 본다** (`IconPicker` · docs/log/2026-09-20-host-form-tabs.md
  의 "아이콘 칸 = 검색"). `deb` 를 치면 격자가 **하나**로 좁아지고 그 하나에 `hint` 가 붙되
  **값은 아직 안 바뀐다**; Enter 가 `svg:debian` 을 넣고 칸에는 `Debian` 이 남으며 격자는
  34개로 돌아온다(`on` 하나). 이어 `🐧` 는 곧바로 값이 되고 안내 한 줄(`.nomatch`)이 서며,
  빈 칸은 값을 지운다. `picks`·`hint`·`on`·`nomatch` 넷이 그 세 상태의 눈금이다.
- **⑦ 은 태그가 칩인지를 본다** (`TagInput` · 같은 문서의 "태그 = 칩 입력"). Enter · 쉼표 ·
  칸 떠나기 · `×` · 빈 칸의 `Backspace` 다섯 몸짓이 각각 칩 목록을 어떻게 바꾸는지 찍는다.
  마지막 두 줄이 요점이다: [저장]을 **진짜 마우스로** 누르되 `mousePressed` 와
  `mouseReleased` 를 갈라 보내, 누른 순간(`focusout`)에 이미 치던 글자가 칩이 되어 있고
  제출은 아직 0건임을 본다 — 그 한 프레임이 "저장을 누르러 간 손이 태그를 잃지 않는다" 다.
  **⑦ 은 폼을 실제로 제출하므로 마지막 블록이어야 한다**(스텁이 `edit_host` 를 거절해 오류
  한 줄이 남는다).

## polish-harness.mjs — 스니펫 기본값·설명과 tmux 팝오버 새로고침

`blocks-harness.mjs` 의 사본 (docs/log/2026-09-17-polish-snippets-tmux-errors.md).
`load_snippets` 가 `df -h {{경로=/var|어느 경로를 볼지}}` 하나를 주고, `;` 팔레트로 그것을 넣어
**칸이 기본값으로 채워진 채 열리는지**와 나가는 바이트(`write_session`)를 본다. 이어서 tmux
호스트를 열어 팝오버의 새로고침을 누른다.

```bash
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9225   --user-data-dir=%TEMP%/edge-aynx-polish --window-size=1100,800 http://localhost:1420/
node scripts/dev/polish-harness.mjs out-prefix 9225   # <prefix>-snippet-default.png · <prefix>-tmux-refresh.png
```

- **포트를 인자로 받는다.** 9224 한 자리를 여럿이 쓰면 서로의 스텁 위로 `Page.reload` 를 걸어
  둘 다 엉뚱한 화면을 본다. 혼자 돌 때는 인자를 생략하면 9224 다.
- `ssh_tmux_list` 스텁은 **부를 때마다 다른 답**(1줄 → 2줄)을 준다. 호출 횟수만 세면 화면이
  실제로 갈렸는지는 모른다.
- 사용자의 `tauri dev` 가 살아 있는 서버라 다른 편집의 HMR 이 페이지를 갈아 끼울 수 있다 —
  긴 시나리오는 중간에 모듈을 **다시 import** 한다 (`window.__H` 가 사라지는 증상).

## tmux-kill-harness.mjs — tmux 목록 팝오버의 끄기 단추

`polish-harness.mjs` 의 tmux 판 사본. 스텁 tmux 세션 다섯(이 타일 `aynx-1` · 클라이언트 둘 `work` · 이 앱의 다른 타일 하나 `shared`(`appTiles: 1`) ·
빈 `배포` · 끄기를 거절하는 `fail`)으로 칩 → 목록 → 줄 끝 끄기 → 확인 대화(제목 · 본문 · 점 · 단추 · 첫 포커스 취소) → `ssh_tmux_kill{id, name}`(명령 글자 없음) → 같은 자리에
다시 열려 목록을 다시 읽는지 · 이 앱 타일은 "다른 클라이언트" 로 세지 않는지 · 실패 알림 한 줄 · 이 타일의 세션을 끈 뒤에는 다시 열지 않는지 · 클릭 이후 콘솔 오류 · 예외 0 을 본다.

```bash
node scripts/dev/run-harness.mjs scripts/dev/tmux-kill-harness.mjs <outdir>   # tmux-kill-{list,confirm,app-tile,failed,here}.png
```

## tmux-ended-harness.mjs — tmux 를 나온 뒤의 종료 배너

`project-start-harness.mjs` 를 줄인 스텁(원격 tmux 프로젝트 svc · 호스트 dev-01). 타일에 tmux 의 마지막 줄을 먹이고(`__feed`) 깨끗한 `ssh-exit` 를 쏜다.
`[exited]` → "tmux 세션 NAME 이 끝났습니다" · 프로젝트 타일은 [시작 화면](Enter → 그 자리에 시작 화면 · 새 접속 없음) · 호스트 타일은 [새 세션](옛 [다시 붙기] 길) ·
`[detached (from session NAME)]` → "에서 뗐습니다…" + [다시 붙기] · 못 읽으면 옛 배너. 터미널 줄은 DOM 렌더러로 읽는다(`terminal.webgl = false`).

```bash
node scripts/dev/run-harness.mjs tmux-ended-harness.mjs <outdir>   # tmux-ended-{project,detached,host,unknown}.png
```

## connect-diag-harness.mjs — 접속 실패 갈래마다 배너를 읽고, SSH 이름 카드를 확인한다

`blocks-harness.mjs` 의 사본에 `open_ssh_session`·`session_info` 스텁을 얹었다
(docs/log/2026-09-17-connect-diagnostics.md). 호스트 독에서 `web-01` 을 열고
`window.__openErr` 를 갈아 끼우며 **아홉 갈래**를 차례로 거부시켜 배너의 `.why`·`.hint` 를
읽은 뒤, `window.__sessionInfo` 를 답하게 하고 `.pane-name` 에 `pointerover`·`pointerenter` 를 보내
SSH 이름 카드(`[data-session-info-card]`)의 줄 · 이름 칸에 `title` 이 없음 · 접근성 설명(`aria-describedby`)을
본다. 페이지 시계를 31초 앞당겨 호버 재조회와 새 값(지연 경고색)이 카드에 오는지도 본다
(docs/log/2026-09-28-tile-header-tooltips.md "SSH 이름 카드"). 포트는 `CDP_PORT`·`PAGE_PORT` 로 바꾼다.

```bash
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9224   --user-data-dir=%TEMP%/edge-aynx --window-size=1100,700 http://localhost:1420/
node scripts/dev/connect-diag-harness.mjs outdir   # connect-error-hint.png · session-info-card-{dark,light}.png
```

- 갈래를 늘렸으면 스크립트 안 `CASES` 표에 한 줄을 더한다 (페이로드는 Rust `OpenDiag` 모양 그대로).
- **분류 자체는 여기서 확인되지 않는다** — 페이로드를 우리가 만들어 넣기 때문이다. `russh`/io
  오류 → 갈래의 표는 `cargo test` 의 순수 함수 테스트가 쥔다.

## passphrase-harness.mjs — 개인키 암호구 모달을 스텁 위에서 몰아 본다

`blocks-harness.mjs` 의 사본에 `open_ssh_session` 스텁을 얹었다
(docs/log/2026-09-19-identity-file-auth.md). 암호구 없이 부르면 `passphrase_required` 로
거절하고 실려 오면 붙는 스텁이라, **네 갈래**를 한 판에 몬다: 처음 묻기(제목·파일 이름·
지문·시도 횟수) → 넣고 붙기(두 번째 호출의 `passphrase`·`passphraseFor`) → 틀리기
(`wrong: true` → "암호구가 맞지 않습니다.") → 취소(`declinedKeys` → **비밀번호 모달**).
(예전의 다섯째 갈래 — 체크박스 [에이전트에 넣기] → `ssh-add` 타일 — 는 볼트 ②(`75cc26a`)에서 기능이 빠져
2026-09-27 에 걷었다. 같은 까닭으로 `keygen-agent-harness.mjs` 도 지웠다.)

```bash
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9224   --user-data-dir=%TEMP%/edge-aynx --window-size=1100,800 http://localhost:1420/
node scripts/dev/passphrase-harness.mjs outdir 9224   # passphrase-prompt.png
```

- 판정 없이 값을 찍는 캡처용이지만, 식이 예외(`EXC …`)로 끝나거나 페이지 예외가 있으면 종료 코드 1 이다(2026-11-21).
- 마지막에 비밀번호 창이 뜬 채 SSH 타일을 모두 닫는다. 창이 남거나 `open_ssh_session` 이 더 나가면 종료 코드 1 이다(2026-12-04).
- **암호구의 값은 찍지 않는다** — 단언은 `typeof`·`length` 뿐이다(`keygen-harness.mjs` 와
  같은 규칙). "DOM 에 안 남는다"·"우리가 찍는 로그에 안 섞인다" 도 함께 본다.
- **주입 스크립트 안의 주석에 백틱을 쓰지 않는다** — 템플릿 리터럴이 거기서 끝나
  Node 가 `SyntaxError` 로 죽는다.
- `window.__calls` 는 인자 객체를 **참조로** 들고 있어 `declinedKeys` 가 나중에 변한다 —
  그래서 스텁 안에서 그 순간의 모양을 복사해 `window.__ppCalls` 에 적는다.

## host-remove-harness.mjs — 호스트 제거가 즐겨찾기·스니펫·워크스페이스 저장 트리를 함께 치우는지 본다

`blocks-harness.mjs` 의 사본 (docs/log/2026-09-17-host-remove-fanout.md). 즐겨찾기 두 칸 ·
호스트 스니펫 하나 + 전역 하나 · 다른 워크스페이스의 `web-01` 잎과 로컬 잎 · `web-01` 타일 하나가
열린 배치를 심고, 호스트 독(`Ctrl+Shift+J`)에서 `web-01` 을 우클릭 → 제거 → 인라인 확인까지 몬다.

```bash
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9224   --user-data-dir=%TEMP%/edge-aynx --window-size=1100,800 http://localhost:1420/
node scripts/dev/host-remove-harness.mjs host-remove-confirm.png
CDP_PORT=9225 node scripts/dev/host-remove-harness.mjs out.png   # 9224 를 이미 다른 판이 쓰고 있을 때
node scripts/dev/run-harness.mjs host-remove-harness.mjs <outdir>   # .png 가 아닌 인자는 폴더 — 그 안의 host-remove-confirm.png
```

- FAIL 이 하나라도 있거나 페이지 예외가 있으면 종료 코드 1 이다(2026-11-21 — 그 전에는 FAIL 을 찍고도 0 이었다).

- 확인 문구의 숫자(`즐겨찾기 1 · 스니펫 1 · 저장된 워크스페이스 타일 1 · 열린 타일 1`)와, 그 뒤 백엔드로 나간 짐
  (`save_snippets`·`workspaces_apply`의 `rewriteHostAliases`)·`localStorage['aynx:favorites']` 를 함께 단언한다.
- `load_snippets`는 JSON 문자열, `workspaces_load`는 `{ state: "v2", file }` 객체다. cold 저장 트리는 제거 후 접히며 열린 SSH 타일은 닫지 않는다.
- 다른 헤드리스 판이 9224 를 쓰고 있으면 그 탭을 리로드해 버린다. 자기 `--user-data-dir` 로 하나
  더 띄우고 `CDP_PORT` 를 준다.

## host-history-harness.mjs — 접속 이력: 최근 정렬 · 말풍선 · 팔레트 "최근" 묶음

`host-remove-harness.mjs` 의 사본 (docs/log/2026-09-23-host-history.md). 호스트 셋 · 즐겨찾기
한 칸(`web-01`) · `host_history_list` 스텁에 이력 둘(`db-01` 2분 전 성공 · `app-01` 1시간 전
성공 + 5분 전 `tcp_refused` 실패)을 심고 띄운다.

```bash
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9224   --user-data-dir=%TEMP%/edge-aynx --window-size=1100,800 http://localhost:1420/
node scripts/dev/host-history-harness.mjs outdir   # host-history-palette.png · host-history-dock.png
```

(격리 서버면 `PAGE_PORT=1434 CDP_PORT=9250` 을 앞에 붙인다 — 2026-09-25 부터 host-history · host-remove ·
host-form-tabs 도 다른 하네스처럼 두 변수를 읽는다.)

- 단언: 팔레트(`Ctrl+Shift+P`) 빈 질의의 첫 머리글 "최근" · 묶음 `db-01|app-01`(줄에
  `data-recent`) · 첫 줄 선택 · 한 글자(`d`)를 치면 묶음이 사라짐 · Escape 로 닫힘 · 독 줄 순서가 정렬 버튼
  (`[data-host-sort]`) 한 번에 `app-01|db-01|web-01`(이름순 = 글자순 — 2026-10-20) → `db-01|app-01|web-01` · `save_settings`
  의 `hosts = {sort:"recent"}` · `app-01` 줄 `title` 에 마지막 접속·실패 · 이력 없는 줄은 `title` 없음.

## vault-harness.mjs — 자격증명 금고의 저장 체크·잠금 해제 관문

`passphrase-harness.mjs` 의 사본에 금고 스텁(`vault_*`)을 얹었다
(docs/log/2026-09-19-vault.md 의 "② 인증 연결").

```bash
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9226   --user-data-dir=%TEMP%/edge-aynx-vault --window-size=1100,800 http://localhost:1420/
node scripts/dev/vault-harness.mjs <outdir> 9226   # <outdir>/vault-save-check.png · vault-unlock.png
```

- 시나리오 다섯: ① 금고 없음 + 저장 체크 → `vault_create(null)` → `vault_store_password` ·
  ② 잠김 → 접속 **전에** 잠금 해제 모달(틀린 마스터 → 줄만, Escape → 건너뛰고 접속) ·
  ③ `stored_rejected` → 줄 + 체크가 미리 켜짐 · ④ 암호구 모달에 에이전트 체크가 없다 ·
  **⑤ 대기열 드레인**(2026-09-22).
- ⑤가 보는 것: `ensureVaultUnlocked()` 를 **세 번** 불러 셋을 줄 세운 뒤, 틀린 마스터에는
  아무도 깨어나지 않고 맞은 마스터 한 번에 **셋 다** 깨어난다. ⑤-b 는 Escape 도 셋을 깨우고,
  그 뒤에 새로 부른 하나에는 모달이 **다시** 뜬다
  (docs/log/2026-09-22-vault-unlock-queue.md). 타일을 세 개 세우는 대신 **앱의 모듈
  인스턴스**(`app/prompts.svelte`)를 `?t=` URL 로 import 해 직접 부른다.
- **시나리오마다 `localStorage` 에 상태를 적고 페이지를 새로고침한다.** 앱이 금고 상태를
  몇 초 기억하므로(`$lib/vault` 의 TTL) 같은 페이지에서 상태만 갈아 끼우면 옛 답이 남아
  관문이 안 뜨는 것처럼 보인다.
- **비밀은 찍지 않는다** — 스텁이 값을 받아도 기록에 남기는 것은 `typeof` 와 길이뿐이다.

## vault-settings-harness.mjs — 설정 › 보안 화면 (볼트 + AI 위임 호스트)

`vault-harness.mjs`(② 접속 흐름)의 짝 — 이쪽은 **화면**을 본다
(docs/log/2026-09-19-vault.md ③ · docs/log/2026-09-21-fleet-delegation-ui.md).

```bash
node scripts/dev/run-harness.mjs vault-settings-harness.mjs <outdir> --size 1200x900   # 약 30초 · <outdir>/vault-settings.png · vault-host-form.png · delegation.png
```

- 단언마다 `PASS`/`FAIL` 한 줄, 끝 줄 `SUMMARY pass=… fail=…` · 종료 코드는 FAIL 이 있으면 1. CDP 호출 · 기다리기마다 시한(10초 안팎)이
  있고 시나리오마다 · 전체(300초)에 상한이 있어 멈추지 않고 FAIL 로 떨어진다.
- 시나리오 다섯(볼트 상태마다 `reloadBoot` 로 깨끗한 페이지): ① 볼트 없음 — 관문 [열기] · 상태 줄 · 마스터 설정 모달(불일치는 명령 0번 ·
  `vault_create`) · 사실 칩 · ② 열림+마스터 — 관문 = 마스터 확인(틀리면 모달에 남음) · 저장된 항목 하위 화면의 줄 [삭제] · Escape 뒤 포커스 ·
  [변경…] · ③ 잠김 — 마스터가 있으면 부팅 가림막이 먼저 선다(그것만 확인) · **마스터 없는** 잠긴 볼트로 관문 = 잠금 해제 모달 · Escape 면
  관문에 남음 · 빈 칸이면 `vault_unlock(null)` · ④ 호스트 독 줄의 볼트 표식 + F2 호스트 폼의 저장된 자격증명 · [지우기] ·
  **⑤ AI 권한 호스트 표** — 부팅 고아 알림 [설정 열기] → 관문 뒤 [정리 필요] · 요약 칩 · 권한 칩 셋(단계 + 헤드리스 둘) · 고아 줄의 칩
  "정리 필요"(말풍선에 이유) · [제거]는 **두 번 눌러야** 지운다 · [호스트 설정…]이 호스트 폼을 **AI 권한** 칸으로 연다.
  칩 `.vchip` · `.sum-chip` · `.gchip` · 고아 칩은 20px 알약인지도 본다.
- 2026-11-19 다시 짰다 — 옛 판은 고정 `sleep(4500)` 뒤 Ctrl+, 를 쳐 찬 vite 에서 ①이 흰 화면으로 찍혔고, ④의 F2 에서 페이지가 멈춰 600초
  시한에 걸렸다(옛 스텁이 `agent_args_targets` 를 곧바로 거절 → 호스트 폼의 그 `$effect` 가 빈 목록을 받을 때마다 다시 불러 마이크로태스크
  고리가 렌더러를 붙잡았다 — 머리말 · 이 판의 스텁은 그 명령에 답한다).
- **⑥ 회귀(2026-11-20)** — 스텁이 `agent_args_targets` 에 빈 목록을 주게 한 채 F2 호스트 폼을 열고 1.5초 동안 그 명령이 **2번 이하**인지 ·
  Escape 로 폼이 닫히는지 본다(고치기 전 코드는 렌더러가 붙잡혀 시한 FAIL — `HostForm.svelte` 의 `argsTargetsTried`).
- **비밀은 절대 찍지 않는다** — 금고 명령이 받은 값은 `typeof`·길이로만 기록한다.

## vault-veil-harness.mjs — 볼트가 가림막과 함께 잠긴다

`vault-harness.mjs`(접속 흐름) · `vault-settings-harness.mjs`(화면)의 셋째 짝이고, 보는 것은
**잠그는 사건과 다시 여는 문**이다 (docs/log/2026-09-19-vault.md 의 "가림막과 함께 잠긴다").

```bash
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9228   --user-data-dir=%TEMP%/edge-aynx-veil --window-size=1200,900 http://localhost:1420/
node scripts/dev/vault-veil-harness.mjs <outdir> 9228   # <outdir>/vault-veil-unlock.png · vault-settings-2.png
```

- 시나리오 셋: ① 마스터 없음 — `Ctrl+Shift+B` → `vault_lock` 한 번, 걷어도 잠긴 채, 접속하면
  **칸 없는 관문** → Enter → `vault_unlock{master:null}` · ② 마스터 있음 — 칸이 서고 틀리면
  줄만, 그동안 `open_ssh_session` 은 0번 · ③ 설정 — 자동 잠금 줄이 **없고** 마스터 없이도
  [잠그기] 가 선다.
- 인자 기록은 `present`/`empty`/`null`/`absent` **넷**이다. `null` 과 `empty` 를 가르는 것이
  이 하네스의 단언이다 — 마스터 없는 볼트는 `null` 로 열려야 하고, 빈 문자열이면 백엔드에서
  "틀린 마스터" 가 된다.

## plans-pending-harness.mjs — 검토 대기 만료 (알림 알약 · 작업안 카드 · 만료는 실행 뷰를 만들지 않는다)

> **2026-11-21 옮김 · 이름 바꿈(옛 `console-hosts-harness.mjs`)** — 이 판이 보던 대시보드 세션 칸의 목록 모드(호스트로 묶은 한 벌 ·
> 거르개 칩)는 2026-09-28 에 사라졌고, 대시보드 자체(`.console` · 상태바 `open-console` 칸과 배지)는 2026-10-07 에 없어졌다. 세션 판은
> 호스트로 묶지 않고 헤드리스를 빼므로 그 판정은 걷었다(묶음 · 중복 제거 규칙은 `console/host-groups.test.ts`). 살아 있는 몫만 채팅 독의
> 작업안 갈래로 옮겼다.

```bash
node scripts/dev/run-harness.mjs plans-pending-harness.mjs <outdir>   # <outdir>-pending-badge.png
```

- 단언: 알림 알약 말풍선의 `승인 대기 1` · 배지 · 작업안 갈래(`openPlans`)의 대기 카드 `만료까지 12분` · `operation-state{expired}`
  가 실행 카드를 만들지 않는다(수 그대로 · "(다른 창에서 시작한 실행)" 없음) · 복구 루프(폴링 2초)도 목록의 `expired` 를 되살리지 않고
  대기 카드는 사라진다(`console/ops-controller.svelte.ts` 의 `EXEC_STATES`) · 예외 0.

## status-signals-harness.mjs — 상태바 후미 전역 신호 넷

`plans-pending-harness.mjs` 의 옛 사본 — **띠만** 본다(대시보드를 열던 판정은 2026-11-21 에 걷었다 — 그 화면이 2026-10-07 에 없어졌다 ·
선두단은 2026-10-18 부터 비어 있다)
(docs/log/2026-09-21-statusbar-signals.md). 스텁 네 칸(`window.__activity`·`__ops`·`__settings`·
`__vault`)이 신호 하나씩을 먹인다.

```bash
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9224   --user-data-dir=%TEMP%/edge-aynx --window-size=1100,800 http://localhost:1420/
node scripts/dev/status-signals-harness.mjs <prefix>   # <prefix>-status-signals.png · -vertical.png
```

- 시나리오는 **두 판**이다: 넷이 전부 켜진 모습(툴팁 전문·`▶` 배지 `1`)과, 스텁을 뒤집어
  (도장 2분 전 · 도는 것 없음 · 자동 승인 꺼짐 · 볼트 `absent`) **넷이 전부 사라지는** 모습.
  조건부가 이 기능의 전부라 켜진 판 하나만으로는 검증이 절반이다.
- 재조회는 **창 포커스** 한 길로 깨운다(신호 셋이 그 길을 쓴다). 자동 승인과 띠의 자리만은
  `load_settings` 를 다시 태워야 한다 — 앱 모듈 인스턴스로 `loadSettings()` 를 직접 부른다.
- 신호에는 `data-status-id` 가 **없다**(끌어 옮기는 순서에 들지 않는다). 대신 뜻 하나에
  `data-signal` 한 값(`ai`·`running`·`auto-approve`·`vault-open`·`vault-locked` — 볼트 둘은 2026-10-23 자물쇠가 독으로 옮겨 가며 걷혔다)이 붙는다.
  2026-10-24 End-4 알약부터 `notify` 는 늘 서는 알약 단추이고 `auto-approve` · `keep-awake` 는 그 안의 표시 span 이다(누를 수 없다).
- `✦` 의 "연결됨" 은 진짜 시계(60초 창)라, 도장은 **포커스 직전에** 다시 찍는다(툴팁은 이름만 — 경과 초는 싣지 않는다).

## review-card-harness.mjs — 작업안 승인 카드는 부른 타일 안에 (2026-12-11)

`chat-tile-kit.mjs` 의 스텁 위 — 먹이는 칸은 `window.__ops`(`list_operations` 의 답, 재조회는 **창 포커스**로 깨운다).
키트의 `approve_operation` · `reject_operation` 은 그 작업안을 목록에서 뺀다. 작업안의 `origin` 은 잎에서 맞춘다
(터미널 = `historyStreamId ?? id` · 채팅 = chatId). 러너로만 돌린다:
`node scripts/dev/run-harness.mjs review-card-harness.mjs <outdir> --size 1280x860`
→ `review-card-term-fab.png` · `-fab-{dark,light}.png`(+ `-zoom.png` — 칩 둘레 3배) · `-term-open.png` · `-term-fab-2.png` · `-term-risky.png` · `-chat-tail.png` · `-chat-strip.png`.

- ① 부른 타일이 없는 작업안(`origin` 없음 · 못 찾는 스트림) — 카드 · 띠 · 칩 없음, 상태 줄 종 배지에 수만
- ② 터미널 타일 몸 오른쪽 아래 16px 안쪽에 44px 칩(배지 = 대기 수 · 이름표 "작업안 승인 대기 n건" · 닫힌 채) · xterm 판 · 몸 크기가 칩 전후로 같고 `resize_session` 이 없다 ·
  칩 색(다크 · 라이트 — `data-theme` 만 바꾼다) = 런처 독 짝(면 `--m3-secondary-container` · 아이콘 `--m3-on-secondary-container` · 배지 `--accent` + `--on-accent`) · 대비(아이콘 ≥ 3 · 배지 글자 ≥ 4.5)
- ③ 칩 — 진짜 마우스로 눌러도 xterm 포커스가 남는다 · 카드가 칩 위로(오른쪽 끝 맞춤 · 폭 min(430, 몸 − 32)) · Aynx 검토 표지 · [나중에] 없음
- ④ xterm 포커스의 Esc 는 무시 · 칩을 다시 누르면 닫힘 · 카드 안 포커스의 Esc 는 닫힘 · ⑤ 둘이면 배지 2 · [거절] → `reject_operation` 하나 · 다음 작업안 · 마지막 거절이면 칩째 걷힘 ·
  위험 작업안 — [실행 승인]이 처음부터 `danger-solid` · 확인 경고 없음 · 한 번 누르면 `approve_operation{manual}` 하나
- ⑥ 채팅 타일 — 입력 칸 위 꼬리 카드(펼침) · ⌄ → 한 줄 띠 · [보기] → 카드 · 카드 안 포커스의 Esc → 접힘
- ⑦ [실행 승인](입력 칸 포커스 · 진짜 마우스) → `approve_operation{manual}` 하나 · 포커스 그대로 · ⑧ 콘솔 오류 0
- **포커스 단언은 `element.click()` 으로는 의미가 없다** — 키트의 `clickAt`(진짜 마우스)으로 눌러야 `mousedown` 을 막는지 본다.
- 폰 배치(`touch` — 48px 칩 · 두 칸 44px 단추)는 이 판에 없다.

## run-notify-harness.mjs — 작업안 실행 결과 알림 (토스트 · 알림 센터 · OS 알림 · 가림막)

> **2026-11-21 옮김** — ⑩ · ⑪ 은 옛 대시보드 작업안 칸 대신 **채팅 독의 작업안 갈래**(`plansShown()` — 자동 승인 실행은 그래도 뜬다 · 10-22)와
> 독의 알림 칸(같은 대상의 실행은 카드로 접힌다 · 11-02 — 펼쳐서 본다)을 본다. ⑫ 가림막 아래는 토스트 없이 가림막 화면의 `[data-veil-runs]` 에
> 개수만(10-28). 부팅 토스트가 걷힌 뒤(`waitToastsGone`) 센다.

`review-card-harness.mjs` 의 사본(docs/log/2026-09-28-run-result-notify.md). 먹이는 칸은 넷이다 —
`window.__ops`(`list_operations`) · `window.__results[id]`(`operation_results`, 없으면 빈 맵) ·
`window.__resultsFail`(id 배열 — 그 작업안의 결과 읽기를 거부) · `window.__focused`(`document.hasFocus`
를 갈아 끼운다). 종료 이벤트는 `window.__emit('operation-state', {operationId, state})` 로 쏘고, OS 알림은
`window.Notification` 을 갈아 끼워 `window.__osNotes` 에 모은다(플러그인의 발사가 곧
`new Notification(title, {body})` 다). 대상 이름은 스텁 `list_console_sessions` 가 준다(`s1` → `web-01` …).
**기본 포트가 vite 1440 · CDP 9272** 다.

```bash
npx vite --port 1440 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9272   --user-data-dir=%TEMP%/edge-aynx-runnotify --window-size=1200,800 http://localhost:1440/
PAGE_PORT=1440 node scripts/dev/run-notify-harness.mjs <outdir> 9272
# <outdir>/run-notify-success.png · -partial · -canary · -validate · -cancelled · -auto · -unavailable · -stack · -center · -veiled
```

- 시나리오: ⑧ 부팅 때 이미 끝나 있던 작업안(스텁 첫 목록의 `op-old`)은 이벤트가 와도 알리지 않는다(맨 먼저
  본다) · ① 성공 3초·단추 없음 · ② 일부 실패 6초 + [결과 보기]·이름 둘 + `외 N` · ③ canary 멈춤 ·
  ③′ canary 검증에서 멈춤(canary 성공 + 나머지 시작 전 취소 + `validate` 있음 → `canary 검증 실패로 멈춤`) · ④ 취소 무채 ·
  ⑤ `자동` 칩 · ⑥ 결과 읽기 실패 → 상태만 · ⑦ 이미 알린 것·겹친 이벤트 셋·포커스 그물 → 한 번 · ⑨ 거절·만료
  없음 · ⑩ 대시보드 작업안 칸이면 토스트 없이 센터만(에이전트 칸에서는 뜬다) · ⑪ 토스트 [결과 보기]와 알림
  센터 줄(`[data-notify-run]`) → 대시보드 작업안 칸 · ⑬ OS 알림 — 창이 뒤일 때만·설정 끄면 없음 ·
  ⑫ 가림막 — 개수만(합쳐 센다)·가림막 위에 보인다·센터에는 전문 · 기존 토스트는 한 줄 그대로 · ⑭ 오류 0.
- 토스트는 판마다 `dismiss` 로 걷는다(3초·6초 시계가 다음 판에 끼지 않게). 쌓인 모습(`-stack`)은
  `holdToasts()` 로 시계를 멈추고 찍는다.

## run-history-harness.mjs — 작업안 실행 기록 (채팅 독의 작업안 갈래 › 기록 — 한 줄 목록 + 그 자리 펼침)

`run-notify-harness.mjs` 의 사본 — 스텁 표와 시나리오만 다르다(docs/log/2026-09-28-run-history.md). 먹이는
칸: `window.__auditRuns`(`audit_runs` — 스텁이 `sinceMs`·`limit` 으로 자르고 최신순으로 준다) ·
`window.__auditFail`(참이면 거부) · `window.__ops`(`list_operations`) · `window.__results[id]`. 데이터는 목업
안 A 의 줄들(오늘 셋 · 어제 넷 · 그저께 다섯 · 20일 전 하나)이고 시각은 **판의 지금** 기준 로컬 날짜로 만든다(화면이
로컬 날짜로 묶는다). 판의 지금은 **오늘 23:30 으로 못 박는다**(2026-11-21 — 페이지의 `Date` 도 같은 차이로 민다 · 오전에 돌리면 오늘
줄이 미래라 ⑬-b 가 실패했다). `RUN_HISTORY_NOW=2027-01-01T00:05` 는 실제 시계를 그 시각으로 흉내 낸다(날짜 경계 확인). 이름은 감사 스냅샷(`targetLabels`)에서 온다(`s1` → `web-01` …). **기본 포트가 vite 1441 ·
CDP 9273** 다.

```bash
npx vite --port 1441 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9273   --user-data-dir=%TEMP%/edge-aynx-runhistory --window-size=1280,860 http://localhost:1441/
PAGE_PORT=1441 node scripts/dev/run-history-harness.mjs <outdir> 9273
# <outdir>/run-history-list.png · -collapsed · -canary · -optin · -filtered · -narrow · -empty · plans-exec · polish-untitled
# 또는 러너(Edge · vite 정리 포함): node scripts/dev/run-harness.mjs run-history-harness.mjs <outdir> --size 1400x900
```

- 시나리오: ① 보기 단추 둘(진행 · 기록 — 비교 · 행렬은 2026-10-25 에 걷었다) · 알약 묶음(고른 것 = `--accent-soft`) ·
  감사 알약(머리 줄 오른쪽 · `감사 N` · title 에 폴더 · 바닥 띠 없음) · 기간 7일 요청 · ② 하루 묶음(오늘 · 어제 · 접힌 그저께
  `N건 더 ▾`)과 줄 모양(시각 · 표식 · 제목 — 없으면 명령 한 번 · 대상 · 결과 · 수동/자동) · 아코디언(가장 최근 줄이 펼쳐져 그
  바로 아래 상세 하나) · ③ 요약(상자 없음) · 비율 막대(무채) · ⑤ 상세 — 발췌 있음(대상 표 **실패 먼저** · canary · exit · 시간 ·
  stderr 덩어리) · 펼친 줄을 다시 누르면 접히고 저절로 다시 펴지 않음 · ⑦ canary 검증 멈춤 · canary 멈춤 문구 ·
  ⑥ 발췌 없음(끔 → 한 줄 + 설정 링크 → 설정 독의 그 토글과 경로를 밝힌 안내문 · 켬 → 사유 한 줄) ·
  ⑧ ↑↓·End(펼침이 따라간다) · ④ 거르기(결과 · 승인 · 호스트 · 검색 · 기간 30일 — 걸린 칩만 채움) · ⑫ `openPlansAt(id)` — 메모리에
  없으면 폴링 한 바퀴 뒤 기록으로, 있으면 진행 보기에 머문다 · 실행 카드(제목 · 상태 알약 n/m · 결과 줄) · ⑮ 좁은 독(380px)에서
  본문이 가로로 넘치지 않고 제목 칸 ≥ 150px · ⑬ 빈 상태 · 읽기 실패 + [다시 읽기] · ⑯ 제목 없는 긴 한 줄 · ⑭ 오류 0.
- 지우기(2026-11-13 — 작업안 바닥 줄): ⑫ 진행 [완료된 실행 지우기] — 줄이 나가는 중(`inert`) → 빠지고 폴링 뒤에도 안 돌아옴 · 꺼짐 ·
  ⑬-b [기록 지우기] — 줄마다 차례 지연(`Element.prototype.animate` 를 엿들어 0 · 25 · 50ms) · 빈 상태 · 다시 열어도 비어 있음 ·
  `clearHistoryView(0)` 로 되돌림 · ⑬-c 골라 지우기 — 줄의 × 하나만 · 거른 채 [보이는 기록 지우기] = 보이는 것만(지운 시각은 안 건드림).
  숨긴 id(`aynx:run-history-hidden`)는 되돌리지 않으므로 ⑬-c 는 끝(⑭ 앞)에 둔다.
- 거르기·기간은 모듈 상태라 판을 넘어 남는다 — 시나리오 순서가 그 가정을 탄다(⑬ 앞에서 기간을 7일로 되돌린다).

## plans-dock-harness.mjs — 작업안 = 채팅 독의 갈래 (2026-10-25)

`run-history-harness.mjs` 의 스텁 그대로(작업안 대기 둘을 먹인다). 러너로만 돌린다:
`node scripts/dev/run-harness.mjs plans-dock-harness.mjs <outdir> --size 1400x900`
→ `dock-plans.png` · `dock-chat.png` · `dock-plans-risky.png` · `phone-plans.png` · `remote-plans-dock.png`.

- ① `openPlans` → 채팅 독 + 작업안 갈래(탭 트리에 작업안 타일 없음) · 갈래 칸(독 폭 전체 알약 · 34px · 고른 칸 `--accent-soft`) ·
  작업안 칸 배지 = 승인 대기 수(aria-label 에도) · 머리줄 '작업안' · 📌 · ✕ 만 · 부른 타일이 없는 작업안은 타일 카드가 없다
- ② 채팅 갈래 — 머리줄(제목 ▾ · +) · 작업안 배지는 남음 · `plansShown` 거짓 · `aynx:dock` 의 `chatSection`
- ③ `togglePlans` · `toggleChatDock` 의 갈래 규칙 · ④ `openPlansAt` → 작업안 갈래의 그 카드 · 위험 작업안의 [실행 승인]은 처음부터 `danger-solid` · 한 번 누르면 `approve_operation{manual}` 하나
- ⑤ 원격 폰 흉내(`sessionStorage` 표식 → `window.__AYNX_REMOTE__` · 390x844) — 전체 화면 덮개 · 보기 탭 두 칸 반반 · 거절/승인 44 ·
  휴대폰 '뒤로'(`history.back`) = 닫기 · 시트의 작업안 줄 → 덮개 · 부른 타일이 없는 작업안은 폰에도 카드가 없다 · ⑥ 원격 데스크톱 폭 — 주 창과 같은 채팅 독의 작업안 갈래(덮는 판 없음 —
  2026-11-13) · ⑦ 예외 0(`stub:` 거절 제외)

## remote-chat-dock-harness.mjs — 원격 웹 창의 사이드 채팅 (2026-11-01)

처음부터 원격 창 흉내(`window.__AYNX_REMOTE__`)로 뜬다. 사이드 채팅 명령은 스텁(채팅 하나 · 턴이 돌고 권한 카드 하나 대기 · 통로
`side_chat_subscribe` 의 Channel id 로 사건을 손으로 흘린다). 러너로만 돌린다(개발 앱 · 1420 포트를 쓰지 않는다):
`node scripts/dev/run-harness.mjs remote-chat-dock-harness.mjs <outdir> --size 1400x900` → `remote-dock.png` · `phone-chat.png`.

- ① 원격 데스크톱 폭 — 채팅 독 마운트 · `toggleChatDock` 으로 열림 · 독 안 작업안 몸통 숨음 · ▾ 점 = 권한 · 권한 카드
- ② 독의 작업안 칸 → 독의 작업안 갈래(주 창과 같다 · 덮는 판 없음 — 2026-11-13)
- ③ 다른 창이 먼저 답한 카드(`[unknown-request]`) — 오류 줄 · 대괄호 낱말 없이 삼키고 다시 맞춘다
- ④ 다른 창이 보낸 사람 글(`userAccepted{text}`) — 곧바로 말풍선
- ⑤ 원격 폰(390x844) — 독 없음 · 위 띠 말풍선(점 = 권한) → 전체 화면 덮개 · 포커스 = 뒤로 단추 · `enterkeyhint="enter"` · 그림 고르기 ·
  Enter = 줄바꿈(`side_chat_send` 없음) · 휴대폰 '뒤로' = 닫기 · 시트의 설정 줄 → 폰 설정 · ⑥ 예외 0

## projects-harness.mjs — 프로젝트 (프로젝트 독 · 여는 길 · 팔레트 · 폼 · 워크트리)

`host-history-harness.mjs` 의 사본 — 스텁 표와 시나리오만 다르다
(docs/log/2026-09-24-projects.md). `projects_list` 에 로컬 하나·원격 하나를 심는다. 독은
`Ctrl+Shift+H`(프로젝트 독)로 연다 — 호스트 독(`Ctrl+Shift+J`)에는 프로젝트가 **없어야** 맞다(①). 두 키는 2026-12-03 에 맞바꿨다.
확인은 앱 확인 상자(`app/confirm-dialog` — 10-16 에 OS 상자를 대신했다)다: 하네스가 `currentConfirm()` 으로 읽고
`answerConfirm()` 으로 답한다(삭제 · 일하는 타일 닫기 · 옛 판 훅 다시 설치). 호스트 dev-01 은 에이전트 활성화를 정해 둔다(`agent`) — 정하지 않으면 원격 AI 시작이 묻는다. 독 목록은 이름순(`compareNames` — 로캘 기본)이라 ⑤ 에서 만든
`새 프로젝트`(N1)는 ko 로캘이면 맨 위 · en 이면 맨 아래 — 하네스가 같은 비교로 기대 모양을 고른다(2026-11-21).

```bash
node scripts/dev/run-harness.mjs projects-harness.mjs <outdir>     # 권장 (러너 — 약 2분 반)
# 예비(손으로 — 끝나면 Edge 를 직접 끈다):
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9224   --user-data-dir=%TEMP%/edge-aynx --window-size=1100,800 http://localhost:1420/
node scripts/dev/projects-harness.mjs <outdir> 9224
# <outdir>/projects-dock.png · projects-menu.png · projects-palette.png · projects-form.png
#          worktree-menu.png · worktree-prompt.png · agent-dot.png
#          worktree-cleanup.png(병합됨 칩 옆 [정리]) · worktree-suggest.png(이름 칸 브랜치 제안 — docs/log/2026-10-05-worktree-one-to-one.md)
```

- 스텁 프로젝트는 **새 모양**(`agent` · `setupScript` — 옛 `command` 칸 없음)이고, 원격 시작 명령은 에이전트 id
  (`codex`)다 — 추가 인자는 Rust 가 붙인다. `agent_args_targets` 도 스텁해야 한다: 비면 프로젝트 폼(F2)이 그 표를
  끝없이 다시 읽어 페이지가 멎는다(2026-09-30 판이 ③ 에서 시한 초과로 멈춘 까닭).
- ③ **키보드**: 검색 칸에 `api` → Enter 가 원격을 연다 · ↓↓ + F2 = 편집 폼 · 줄에서 Delete = 확인.
- ⑥ **워크트리**(docs/log/2026-09-24-worktrees.md): 스텁 `git_worktree_list`·`ssh_git_worktree_list`
  두 줄씩, `git_worktree_add` 는 `<dir 또는 C:\src\proj-wt>\<이름>` 을 돌려준다. 옆목록(첫 줄 `주 폴더`
  표식 · 툴팁 = 온전한 경로) · 이름 칸 아래 **온전한 자리**(비었을 때 `<이름>`, 잘리지 않는다) · 막힌
  이름은 git 을 부르지 않는다 · 만들고 나서 여는 순서 · 알림 문구와 [폴더 열기] · 탭 제목 ·
  원격 `start.worktree` 와 "만듭니다" 알림(단추 없음)을 본다.
- ⑫ **옛 판 훅 알림**(docs/log/2026-09-27-remote-hook-version.md): `agentSignal` 을 `hookVersion`·`hookLatest`
  와 함께 직접 불러 — 원격 AI 타일의 옛 판 → 알림 한 번 → [다시 설치…] 가 프로젝트 메뉴와 같은 확인 창·설치
  (그 타일의 세션) · 같은 호스트는 다시 권하지 않음 · 로컬 옛 판 → [설정 열기]. PNG `hook-version-remote.png`.
- ⑦·⑧ **에이전트 상태 점**(docs/log/2026-10-01-agent-status-three.md — 2026-10-03 다시 맞춤): 점은 셋(실행 중 ·
  권한 대기 · 완료)이고 근거는 훅 신호(`agent-signal` — 스텁 버스 `window.__emit`)뿐이다. 열린 직후 · 출력만으로는 점이
  없고(미상 없음), `waiting` 은 범주 `permission` 일 때만 권한 대기, 범주 없음 · `idle` 은 상태를 바꾸지 않는다. 완료는 그
  탭을 안 볼 때만 서고 보면 사라진다. 독의 워크트리 줄 점도 같은 신호로 세운다. launcher 하네스도 같은 규칙으로
  점을 세운다(가짜 훅 `start` → `stop` = 안 보는 탭의 완료 — 2026-11-21).
- ⑥ 워크트리 줄은 **모두 왼쪽 폴더 이름 · 오른쪽 브랜치**다(주 폴더 줄도 — 27180b8). 줄 모양 `W:proj* · main`.
- ⑪ **평범한 셸에서 친 claude · 권한 물음 알림**(docs/log/2026-09-25-shell-claude-signals.md): `addLocal` 로
  연 타일이 `injectMcpToken:false` + `streamId` 로 열리고, `reportRunningCommand(…, 'claude')` +
  `agentCommandStarted`(OSC 133 스텁) 뒤에만 `agent-signal` 이 먹는다 · `waiting`+`permission` 만 알린다.
  PNG `agent-permission-toast.png`. 스텁은 `performance.setResourceTimingBufferSize(10000)` 을 건다 —
  `importApp` 이 찾는 모듈 URL 이 기본 버퍼(250) 밖으로 밀리지 않게.
- OS 알림 제목 앞머리는 글자로 박지 않고 앱 모듈의 `APP_TITLE`(`app/instance.ts`)을 읽어 맞춘다 — vite 개발
  서버에서는 `import.meta.env.DEV` 라 **`Aynx (dev)`** 다(docs/log/2026-09-26-dev-release-isolation.md).
  값이 `Aynx (dev)`·`Aynx` 둘 중 하나가 아니면 판을 멈춘다.

- 우클릭은 **합성 `contextmenu`** 다(CDP 의 오른쪽 버튼은 그 DOM 이벤트를 만들지 않는다).
  메뉴는 다음 틱에 서므로 150ms 뒤에 본다.
- 로컬 "열기" 는 스텁 인자(`open_local_session { cwd, injectMcpToken }`·`write_session "claude\r"`)와
  **앱 모듈 인스턴스**(`app/tabs.svelte` 의 `residentWindowTabs()`) 둘로 본다. 원격 "열기" 는
  `open_ssh_session { start, noTmux }` — 첫 입력은 Rust 가 조립하므로 `write_ssh` 가 0 이어야 맞다.

## start-board-mirror-harness.mjs — 원격 창의 시작 화면 = 메인 PC 한 벌

원격 창 흉내로 뜨고 스텁 `mirror_get` · 이벤트 `mirror-layout` 으로 실제 받기 길을 지난다(`app/mirror` → `followHomeStartBoard`). 폰 쌓기 순서 · 넓은 창 좌표 · 편집 요소 없음 · 망가진 값 무시 · 프로필을 스스로 안 입힘 · 다시 읽어도 마지막 값 · 줄 고르기, 끝에 메인 PC 창 흉내로 `mirror_publish` 재발행을 본다.

```bash
node scripts/dev/run-harness.mjs start-board-mirror-harness.mjs <outdir> --size 1280x860
# <outdir>/board-phone.png · board-wide.png
```

## web-bookmarks-harness.mjs — 브라우저 타일 북마크

페이지(WebView2 자식 창) 없이 앱 쪽 화면만 본다 — `web_tile_*` 는 스텁이 받고 페이지 사건(`web-tile`)은 하네스가 흘린다. 북마크 없는 빈 타일 · 주소 칸 단추로 더하기/빼기 · 빈 타일 목록 · 주소 칸 제안(`↓` `↑` · Esc · Enter · 고르지 않은 Enter) · 우클릭 메뉴로 빼기 · 끌어서 순서 바꾸기(목록 · 북마크 바 — CDP 마우스로 끌어 미리보기 순서 · 빈칸 · 한 축 잔상 · 놓기 커밋 · `pointercancel` 되돌림 · 끄는 중 `storage` 로 항목이 사라지면 조용히 끝남) · 다른 창이 쓴 값(`storage`) · 페이지 아이콘(사건 `favicon` 을 흘려 — 더할 때 함께 · 이미 든 북마크에 · 다른 사이트 것은 빼고 · 32px) · 타일 머리줄과 탭의 아이콘(같은 사이트면 잠깐 둠 · 다른 사이트면 바로 걷음). 떠 있는 제안이 실제 페이지 위에 서는지, WebView2 가 실제로 아이콘을 보내는지는 여기서 못 본다(개발 앱 실기).

```bash
node scripts/dev/run-harness.mjs web-bookmarks-harness.mjs <outdir> --size 1280x860
# <outdir>/web-bookmark-toggle.png · web-bookmarks-list.png · web-bookmarks-suggest.png · web-bookmarks-icons.png · web-bookmarks-menu.png · web-bookmarks-drag.png · web-bookmarks-bar-drag.png
```

## web-tabs-harness.mjs — 브라우저 타일 페이지 탭

페이지 없이 앱 쪽만 본다(스텁 · 사건은 `web-bookmarks-harness.mjs` 와 같다). 빈 타일(탭 줄 없음 · 도구줄 맨 앞 +) · + → 머리줄의 탭 줄 · 주소 칸은 아랫줄 · 새 탭 주소 칸 포커스 · 명세 `tabs` · `at` · 제목 반영 · 탭 전환(숨은 페이지 `web_tile_sink` → `web_tile_visible false` · 이미 연 탭은 다시 열지 않음) · 단축키(`Ctrl+T` · `Ctrl+W` · `Alt+Shift+]` `[` — 끝에서 돈다, 주소 칸 · 탭 · 한 줄 도구줄에서) · ✕ 닫기(`web_tile_close` · 하나면 한 줄 · 마지막이면 빈 탭) · 우클릭 메뉴 넷(빈 탭이면 앞 둘 꺼짐 · Esc · 옆 타일로 빼기 · 복제 · 다른 탭 닫기 · 닫기) · 끌어 순서(합성 `DragEvent` + `DataTransfer`) · 넉넉하면 제목 · 상한 24(토스트 · 아이콘만 · 넘치지 않음) · 새 창 사건(같은 타일 새 탭 · 꽉 차면 옆 타일 · 로컬 파일은 버림) · 좁은 타일(~400px, 뷰포트 덮어쓰기) · 배치 저장 → 다시 읽기(sessionStorage `h.ws` — 탭 수 · 고른 탭 · 열기는 고른 탭 하나 · 처음 고르는 탭만 그때 연다) · 콘솔 오류 0.

```bash
node scripts/dev/run-harness.mjs web-tabs-harness.mjs <outdir> --size 1280x860
# <outdir>/tabs-1.png · tabs-2.png · tabs-many.png · tabs-menu.png · tabs-two-tiles.png · tabs-narrow.png · tabs-24.png
```

## dock-favorites-mirror-harness.mjs — 원격 창의 하단 독 즐겨찾기 = 메인 PC 목록

원격 창 흉내로 뜨고 스텁 `mirror_get` · 이벤트 `mirror-layout` 으로 실제 받기 길을 지난다(`app/mirror` → `followHomeFavorites`). 독은 고정(핀)으로 띄운다. 메인 PC 순서 · 못 찾은 칸 · 고치는 입구 없음(우클릭 · `Alt+→` · 끌기) · 메인 PC 변경 · 칸 없음 · 빈 목록 · 누르면 열기 · 다시 읽어도 마지막 값, 끝에 메인 PC 창 흉내로 `mirror_publish` 재발행을 본다.

```bash
node scripts/dev/run-harness.mjs dock-favorites-mirror-harness.mjs <outdir> --size 1280x860
# <outdir>/dock-favorites-remote.png
```

## phone-tiles-harness.mjs — 폰의 타일 셋(마지막 타일 · 같은 탭에 열기 · 목록에서 닫기)

원격 창 흉내(390x844 · 터치)로 뜨고 배치는 스텁 `mirror_get`(sessionStorage 의 스냅숏 — 다시 읽어도 남는다) · 이벤트 `mirror-layout` 으로 진짜 받기 길을 지난다(2026-11-15).
① 폰이 고른 탭 · 타일이 `aynx.remote.lastView` 에 남고, 메인 PC 가 그사이 다른 탭으로 가도 다시 읽은 첫 화면은 그 타일 · 같은 거울에 끌려가지 않음 · 메인 PC 가 바꾸면 따라감 ·
다른 워크스페이스 · 사라졌으면 메인 PC · 망가진 값. ② 위 띠 + = "지금 탭에" → 셸 = `openPane`(지금 탭 열쇠 · 새 탭 요청 아님) → 메인 PC 흉내 적용 뒤
그 탭 타일 +1 · 새 타일이 화면에 · 고르기 화면 [+ 새 탭] = "새 탭에"(→ `newTab`) · 다른 워크스페이스 · 메인 PC 가 다른 워크스페이스면 "지금 탭에" 꺼짐(+ 한 줄).
③ 고르기 화면 타일 줄마다 ✕(줄 단추와 형제 · 44px · 고른 줄 대비) · 줄 = 고르기만 · 파일 타일 ✕ = `closeTile`(묻지 않음) · 세션 타일 ✕ = 확인 상자 ·
원격 창 자신의 저장 안 한 문서 = 저장/버리기/취소 물음(버리기 → `closeTile`) · 탭 ✕ 도 묻는다. 콘솔 오류 · 예외 0. `ONLY=1` 처럼 장면만 골라 돌릴 수 있다.
④ 진짜 터치 입력으로 좌우 밀기 = 같은 탭의 옆 타일(`app/tile-swipe`) — 미는 동안 두 타일 · 알약 이름 · 첫/마지막 타일 · 세로 밀기 · 화면 가장자리 ·
가로로 더 볼 것이 남은 상자가 먼저 · 알약에서 밀기 · 터미널로 넘겨도 키보드 자리에 포커스 없음 · 미는 도중 메인 PC 가 탭을 바꿈.
⑤ 이미지 타일 두 손가락 — 벌리면 손가락 가운데 자리를 지키며 커짐 · 한 손가락을 떼면 이어서 끌기 · 오므리면 맞춤까지만 · 타일은 넘어가지 않음 · 맞춤이면 본문을 밀어 옆 타일로(짧은 진동 한 번).
⑥ 키 띠는 터미널 타일에서만 · 열기 시트 끌어내려 닫기(조금 = 제자리 · 목록이 내려가 있으면 목록이 먼저).
⑦ 위 띠 위치 칩의 점 줄 — 타일마다 하나 · 권한 대기 · 완료의 색 · 다른 탭은 모서리 점 · 여섯 이상은 숫자.
⑧ 두 손가락 글자 크기 — 문서(그 타일의 배율) · 터미널(이 기기 값 · 8~24) · 화면 전체는 확대되지 않음.

```bash
node scripts/dev/run-harness.mjs phone-tiles-harness.mjs <outdir> --size 390x844
# <outdir>/1-before.png · 1-reload-keeps.png · 1-gone-follows.png · 2-sheet-here.png · 2-after-open.png · 2-sheet-new.png · 2-sheet-elsewhere.png ·
#   3-picker-x.png · 3-confirm-session.png · 3-confirm-unsaved.png · 4-dragging.png · 5-fit.png · 5-zoomed.png · 6-files-full.png · 6-sheet-pulled.png · 7-dots-permission.png · 7-dots-elsewhere.png · 8-doc-big.png
```

## share-inbox-harness.mjs — 공유 받기(원격 창 · Android 앱의 이음매 스텁)

`__AYNX_DEVICE__.share` 를 스텁으로 걸고(`window.__share(q, files)` · 늦게 답하는 peek `__peekDelay` · 읽기 지연 `__shareDelay` · 옛 sid 읽기는 reject)
거울은 채팅 타일 · 터미널 AI 타일(괄호 붙여넣기 켬) · 셸 타일(꺼짐). ① 글 → 채팅 타일 입력 칸(전송 0) ② 글 + 그림 → 사이드 채팅 · 진행 표시 ·
잘림 · 뺀 파일 ③ 시청자를 떼어 둔 AI 타일에 여러 줄 = 괄호 붙여넣기 하나 ④ 괄호 붙여넣기 꺼진 셸 + 여러 줄 = 거절 · 쓴 바이트 0 ⑤ 파일이면 셸 없음
⑥ 가림막 ⑦ [버리기] ⑧ '뒤로' = 버리기 ⑨ 이음매 없음 ⑩ 넓은 창 · 밝은 테마 ⑪ 늦은 peek · 떠 있는 중 새 공유 ⑫ 읽는 중 새 공유 ⑬ 이벤트 없이 부팅 때 대기.
측정(화면 안 · 가로 넘침 · 44px) · 판마다 예외 0.

```bash
node scripts/dev/run-harness.mjs share-inbox-harness.mjs <outdir> --size 400x844
# <outdir>/share-web-text.png · share-web-files.png · share-web-progress.png · share-web-fail.png · share-web-wide.png · share-web-light.png
```

## toast-position-harness.mjs — 토스트 자리

`Toasts.svelte` 의 자리(2026-11-04): 상태바 네 자리 × 모양 셋에서 오른쪽 끝을 잰다 — 오른쪽 상태바면 그 바로 왼쪽(틈 12px) · 나머지는 창 오른쪽에서 12px. 채팅 독 · 세션 판을 열어도 그대로이고 폰 배치(폭 400)는 오른쪽 끝이다.

```bash
node scripts/dev/run-harness.mjs toast-position-harness.mjs <outdir> --size 1280x860
# <outdir>/toast-right-flat.png · toast-right-hug.png · toast-right-panel.png · toast-phone.png
```

## toast-harness.mjs — 토스트 모양·움직임 (오른쪽에서 들고 나기 · flip · 둥근 표식)

`notify-center-harness.mjs` 의 스텁 사본 (docs/log/2026-09-25-toast-redesign.md). **기본 포트가
vite 1434 · CDP 9250** 다.

```bash
npx vite --port 1434 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9250   --user-data-dir=%TEMP%/edge-aynx-toast --window-size=1200,800 http://localhost:1434/
PAGE_PORT=1434 node scripts/dev/toast-harness.mjs <outdir> 9250   # toast-stack.png · -light.png · toast-with-card.png (⑤ 는 터미널 타일의 작업안 칩 — 2026-12-11)
```

- 토스트는 **앱 모듈 인스턴스**(`/lib/toast.svelte.ts`)로 밀어 넣고, 표본은 한 `evaluate` 안에서
  시간을 재며 뜬다(왕복 지연이 표본 시각을 흔들지 않게).
- 미는 칸은 `transform` 이 아니라 **`translate` 속성**이다 — 전이 도중의 계산값이
  `calc(39.8% + 9.5px)` 처럼 퍼센트 섞인 꼴이라 제 폭으로 풀어 읽는다(`TX`). 출발점은 표본 시각과
  무관하게 **첫 키프레임**으로 본다.

## dock-slide-harness.mjs — 독이 닫히는 140ms 동안의 그림 (본문 · 폭 · 제목)

`projects-harness.mjs` 의 스텁을 줄인 사본 (docs/log/2026-09-25-dock-slide.md). vite 1434 · CDP 9250.

```bash
PAGE_PORT=1434 node scripts/dev/dock-slide-harness.mjs <outdir> 9250   # dock-closing.png
```

- 폭 손잡이를 **실제로 끌어**(`Input.dispatchMouseEvent`) 프로젝트 독을 호스트 폭과 다르게 만든 뒤
  닫고, 40·100·300ms 표본을 한 `evaluate` 안의 타이머로 뜬다. `hidden` 은 마이크로태스크 한 번 뒤에
  본다(Svelte 가 그때 비운다).
- 본문 칸이 보이는지는 칸의 계산 `display` 로 읽으므로 **상자가 이미 `display:none` 이면 판단하지
  않는다**(안쪽 계산값은 부모를 따르지 않는다) — 그때는 상자를 본다.

## dock-segments-harness.mjs — 런처 독의 칸 (칸 줄 · 키 · 상태바 독 칸 · 옛 순서 접기 — 10-18 통합 독에 맞춰 칸 넷 · 알림 기본)

`dock-slide-harness.mjs` 의 사본 (docs/log/2026-09-25-unified-dock.md). 호스트 셋 · 프로젝트 둘을 심고 Ctrl+Shift+K/S는 독을 열지 않는지 본다.

```bash
npx vite --port 1434 --strictPort     # 다른 작업이 파일을 고치는 중이면 ui-scale 절의 no-HMR 설정
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9250   --user-data-dir=%TEMP%/edge-aynx-dock --window-size=1100,800 http://localhost:1434/
PAGE_PORT=1434 node scripts/dev/dock-segments-harness.mjs <outdir> 9250
# dock-hosts.png · dock-projects.png · dock-light.png · statusbar-merged.png(띠 앞 520px, 2배)
```

- 첫 판은 `sessionStorage['seg-old-order']` 표식으로 **일곱 칸 시절의 `aynx:status-order`** 를 심고 다시 띄워, 독 칸이 셋 중
  첫째 자리에 접히는지 본다. 그다음 표식을 지우고 한 번 더 띄운다.
- "여닫이가 돌았나" 는 `.dock.getAnimations().length` 로 본다 — 열린 채 칸을 바꾸면 0, 닫힌 데서 열면 0 보다 크다
  (키를 누르고 40ms 안에 잰다).
- 검색 칸 선은 **커서가 든 채** 재므로 `--line-strong` 이 맞다(포커스 표시).

## hosts-tree-harness.mjs — 호스트 칸의 트리 (펼침 저장 · 검색 저절로 펼침 · 키 · 메뉴 · 끌어 놓기)

`dock-segments-harness.mjs` 의 사본 (docs/log/2026-09-25-hosts-tree.md). 호스트 표만 다르다 — 운영(web-01 · web-02 ·
운영/db(db-01 · db-02)) · 개발(dev-01) · 그룹 없는 lab-01.

```bash
npx vite --port 1434 --strictPort     # 다른 작업이 파일을 고치는 중이면 ui-scale 절의 no-HMR 설정
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9250   --user-data-dir=%TEMP%/edge-aynx-tree --window-size=1100,800 http://localhost:1434/
PAGE_PORT=1434 node scripts/dev/hosts-tree-harness.mjs <outdir> 9250
# hosts-tree.png · hosts-tree-search.png · hosts-tree-light.png
```

- 첫 판에만 `aynx:hosts:expanded = ["운영"]` 과 옛 `aynx:hosts:view = grid` 를 심는다(`sessionStorage['tree-seeded']` 표식). 같은
  탭으로 다시 돌리면 앞 판이 바꿔 둔 펼침 위에서 돈다 — **새 탭**에서 돌린다(`/json/new`).
- 앱이 그려질 때(`.statusbar`)까지 다시 띄운다 — 첫 판은 모듈을 처음 옮기느라 4.5초 안에 안 선다.
- 끌어 놓기는 CDP 의 드래그 대신 **한 `DataTransfer` 로 합성한** `dragstart → dragover → drop` 이다(받았는지는 dragover 의
  `defaultPrevented`). `get_host_meta` 스텁은 호스트마다 제 그룹을 돌려준다 — 그룹 옮기기가 "이미 그 그룹" 이면 쓰지 않는다.

## file-tree-harness.mjs — 파일 타일의 트리 보기 (게으른 읽기 · 키 · 대상 폴더 · 끌어 놓기 · 큰 폴더 · 보기 전환)

`file-glyphs-harness.mjs` 의 사본 (docs/log/2026-09-25-file-tree-view.md). 스텁이 **바뀌는 가짜 디스크**(`window.__FS` —
중첩 · 3000 개 폴더 · 링크 · `local_mkdir`/`local_copy` 가 실제로 적힌다)와 늦게 답하는 가짜 SFTP(`/srv/app` 1.5s ·
`/srv/secret` 거절)를 든다. 읽은 폴더는 `window.__lists`/`__sftpLists` 에 쌓인다(게으른 읽기 확인).

```bash
npx vite --port 1434 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9250   --user-data-dir=%TEMP%/edge-aynx-filetree --window-size=1100,800 http://localhost:1434/
PAGE_PORT=1434 node scripts/dev/file-tree-harness.mjs <outdir> 9250
# files-tree.png · files-tree-sftp-loading.png · files-tree-light.png · files-navigate-toggle.png
```

- SFTP 타일은 로컬 파일 타일을 **원본으로 빌려** 연다(`noteSession(로컬 타일 id, 7)` → `newSftpPane(로컬 타일 id, …)`) — 원본 존재
  판정이 "그 id 의 패널이 있는가" 뿐이라 터미널 없이 선다.
- 끌어 놓기는 한 `DataTransfer` 로 합성한 `dragover`/`drop` 이다. OS 파일은 `dt.items.add(new File(…))`(종류 `Files`).
- 우클릭 메뉴는 합성 `contextmenu` 이벤트로 연다(CDP 의 오른쪽 버튼은 그 이벤트를 만들지 않는다).

## ui-scale-harness.mjs — UI 크기(웹뷰 확대)·앱 글꼴·터미널 글자 되돌려 맞추기

`dock-slide-harness.mjs` 의 사본 (docs/log/2026-09-25-ui-scale-font.md). vite 1436 · CDP 9260.

```bash
PAGE_PORT=1436 node scripts/dev/ui-scale-harness.mjs <outdir> 9260   # ui-scale-settings.png
```

- 러너 + 함께 쓰는 vite(`--vite-port`)로도 돈다(2026-11-21 — 아래 따로 된 설정은 파일을 고치는 중일 때만). 설정은 테마 섹션으로
  열리므로 `.nav-item[data-nav-tab="general"]` 을 눌러 일반으로 옮긴다.
- 스텁이라 웹뷰가 실제로 확대되지는 않는다 — `plugin:webview|set_webview_zoom` **호출**(값)을 본다.
- 터미널 글자는 둘로 본다: 설정 모듈의 `termFontSize`(같은 URL 을 `import()` 하면 앱과 같은 인스턴스)와,
  마지막 `resize_session` 의 cols 로 잰 xterm 셀 폭의 비(WebGL 렌더러라 DOM 측정 요소가 없다).
- 다른 작업이 파일을 고치는 중이면 HMR 새로고침이 시나리오를 끊는다 — 그때는 `server.hmr:false` ·
  `watch:null` · 따로 된 `cacheDir` 을 얹은 설정 파일로 vite 를 띄운다(같은 `.vite/deps` 를 여러 dev
  서버가 나눠 쓰면 재최적화가 서로의 청크를 지워 500 이 난다).

## tab-slide-harness.mjs — 탭 전환 슬라이드 (방향 · 크기 그대로 · 키보드 · 연타)

사람이 탭을 고를 때 캔버스가 옆으로 미끄러지는 움직임(docs/log/2026-09-29-tab-slide.md)을 본다. 스텁은
`dashboard-harness.mjs` 를 줄인 것(로컬 셸 — 세션 id 가 100 부터 탭 순서대로)이고, 탭 셋 · 터미널 셋을 키로 만든다.

```bash
npx vite --port 1430 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9231   --user-data-dir=%TEMP%/edge-aynx-slide --window-size=1200,800 http://localhost:1430/
PAGE_PORT=1430 node scripts/dev/tab-slide-harness.mjs <outdir> 9231   # <outdir>/tab-slide-{000,120,240,480}.png
```

- 단언: Ctrl+Tab → 두 탭의 층(상자 + 분할선 층)만 움직이고 방향이 맞다(오른쪽 탭으로 가면 떠나는 층 음수 · 들어오는 층
  양수) · 480ms · 떠나는 층 `inert` · 키보드는 곧바로 새 탭의 터미널 · 친 글자는 새 탭 세션의 `write_session` ·
  멎으면 애니메이션 0 · 그려진 탭은 활성 탭 하나 · Ctrl+Shift+Tab 은 반대 · 연타 5회(그려진 탭 ≤ 2 · 도중 전환 200ms ·
  끝은 마지막 탭만) · 되돌아가기는 **멈춘 그 자리**에서 이어 간다(움직임을 `pause()` 하고 `ready` 를 기다린 뒤 잰다 —
  멈춤은 다음 프레임에 확정된다) · 탭 닫기 · 대시보드에서 탭 · 움직임 줄이기는 슬라이드 없음 · 처음부터 끝까지
  `resize_session` 호출 수 그대로 · 미는 거리(`ResizeObserver` 로 미리 재 둔 값)가 그 자리에서 잰 값과 같다(창 폭을 줄이고
  되돌린 뒤에도 — 폭을 바꾸면 `resize_session` 이 불리니 호출 수 단언 뒤) · 콘솔 예외 0. 끝에 `ALL OK`.
- 장면은 전환 하나의 애니메이션을 전부 멈추고 `currentTime` 을 옮겨 찍는다(탭마다 색 다른 글을 `__feed` 로 먹인 뒤).

## hidden-tab-measure-harness.mjs — 숨은 탭의 글자 폭 재기 (탭 전환 멈춤 계측)

탭 둘 · 타일 셋씩(한글 · 기호 · 굵게 · 기울임 섞인 400줄)을 만들고 탭을 여섯 번 오간 뒤, 숨은 탭에 출력을 흘리고 돌아간다.
`.xterm-char-measure-element` 의 `offsetWidth` 를 가로채 **재기 수 · 0 폭 수 · 그 자리(동기 · rAF · 유휴 작업의 예약 스택)** 와
longtask 최장을 단계마다 찍는다(`<outdir>/hidden-tab-measure.json`). 단언: 행 그리기의 0 폭 재기 0 · 숨길 때는 타일당 한 번
(새 DOM 렌더러 생성자의 'W')뿐 · 콘솔 예외 0. `-- --dom` 은 WebGL 끈 설정 — 다시 보인 탭의 DOM 행이 숨은 동안 온 마지막 출력
(`MARK-<세션>`)까지 그려졌는지 · 기본 글자 간격이 칸 폭으로 틀어지지 않았는지도 본다. `-- --report` 는 숫자만(수정 전 비교용).

```bash
node scripts/dev/run-harness.mjs hidden-tab-measure-harness.mjs <outdir> --size 1600x1000
node scripts/dev/run-harness.mjs hidden-tab-measure-harness.mjs <outdir> --size 1600x1000 -- --dom
```

- 헤드리스는 재기 한 번이 싸서 longtask 는 크게 안 벌어진다 — 판정은 **재기 수**로 한다(릴리스 앱은 번당 ~1ms).
- xterm 번들은 압축이라 스택의 클래스 이름이 짧다(`Yt` = DomRenderer · `Qt` = RenderService · `ei` = SelectionService).

## convo-harness.mjs — 사용량 칸 · 상태바 고리 · 팔레트 `대화 ` · 다시 뜬 뒤의 재개 타일

> **2026-10-03 다시 맞춤** — 이 판이 보던 대시보드 에이전트 칸의 "지난 대화" 덩어리(범위 목록 · 줄 · 호버 단추 · 열림 ·
> 거르개 · 키보드 · 줄의 토큰 풀이)는 2026-09-28 에 빠졌다(4dda594 ·
> [docs/log/2026-09-28-dashboard-session-cards.md](../../docs/log/2026-09-28-dashboard-session-cards.md)). 그 구간을 걷어 내고
> 남은 문(사용량 칸 · 상태바 고리 · 팔레트 `대화 `/"사용량" · 다시 뜬 뒤의 재개 타일)만 본다. 시작 화면 · 기록 시트는
> 아래 `project-start-harness.mjs`.

`agent-board-harness.mjs` 의 사본에 워크트리(`git_worktree_list` — 저장소마다) · `agent_sessions_list`
(요청한 경로마다 묶음 + 기타) · `agent_session_launch_spec`(부른 인자를 `window.__launch` 에 쌓는다) ·
집 폴더(`plugin:path|resolve_directory`) 스텁을 더했다 (docs/log/2026-09-26-agent-sessions.md).

```bash
node scripts/dev/run-harness.mjs convo-harness.mjs <outdir> --settle 10000
# convo-palette.png · usage-section.png · usage-rings-left.png · usage-rings-bottom.png · usage-section-1920.png
```

- 단언: 대시보드에 지난 대화 덩어리가 없다 · 사용 한도 카드(사용량 칸 맨 위) · 팔레트 `대화 ` 줄 · 힌트 · 바닥 줄이 넘치지
  않는다 · Enter = 재개 → 그 명령의 AI 타일 · autorun 이 `agent_autorun_command` 를 지나 `--settings` 가 붙는다 ·
  `대화 resume` 은 부분 글자만 · 빈 찾기 = 최신순 · 접두사 없는 질의에는 대화가 없다 · 상태바 고리(값 · 단 · 묵음 · 이름 =
  `aria-label`, 말풍선은 호버 막대 카드) · 네 자리에서 고리 묶음이 **가운데 묶음의 맨 앞(상태바 길이 28%)** · 뒤에 워크스페이스와
  가르는 선(8b2b110) · 팔레트 "사용량" · 사용량 칸(칸 단추 셋 = 세션 · 작업안 · 사용량) · 다시 뜬 뒤 재개 타일이 autorun 을
  다시 돌리고 팔레트 줄이 "열림" · 예외 0. FAIL 이 있으면 종료 코드 1.
- 상태바 기본 자리는 왼쪽 기둥이라(f8416d7) 고리 숫자에 `%` 가 없다 — 단언은 그때 방향을 읽어 기대를 고른다.
- 잔디는 다섯 주라 날짜에 따라 카드 머리의 달이 셋까지 걸린다.
- 스텁 안(템플릿 문자열)의 주석에 역따옴표를 쓰지 않는다 — 스크립트 전체가 구문 오류로 죽는다.

## project-start-harness.mjs — 프로젝트 시작 화면 + 재개가 갈 자리

> **2026-10-03 다시 맞춤** — 대시보드 지난 대화 줄을 보던 구간은 걷었다(4dda594 에 그 덩어리가 빠졌다). 팔레트의 **밖에서 열린
> 대화** Enter 는 이제 그 대화의 기록 시트를 펴고, 시트의 [재개]가 한 번 묻는다(`openConversationById`).
> **알려진 앱 버그(남겨 둔 FAIL 둘)**: 팔레트 `Ctrl+Enter`(기록 보기) 뒤 포커스가 시트가 아니라 터미널에 남는다 —
> `revealPane`(app/tabs.svelte.ts)이 미뤄 둔 `requestAnimationFrame(() => focusPaneBody(id))` 가 시트가 받은 포커스를 빼앗는다.
> 그래서 이어지는 Escape 도 시트를 닫지 못한다.

`convo-harness.mjs` 스텁을 줄인 사본 (docs/log/2026-09-26-project-start-screen.md). 로컬 프로젝트 셋(aynx — 주 폴더
대화 7 · 워크트리 feat-y 대화 2 · 시작 명령 `npm run dev` / quiet — 대화 0 / infra — 시작 명령 없음) + 원격 하나,
`list_ai_clis` 는 Claude · Codex 설치됨.

```bash
npx vite --port 1436 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9252   --user-data-dir=%TEMP%/edge-aynx-pstart --window-size=1200,900 http://localhost:1436/
PAGE_PORT=1436 node scripts/dev/project-start-harness.mjs <outdir> 9252
# pstart.png · pstart-split.png · pstart-light.png
```

- 단언: 대화가 있으면 새 탭의 첫 타일 = 시작 화면(머리 · 브랜치 · S C X R · 5줄 + 더 보기 · 첫 줄 선택 · 바닥 줄 ·
  헤더 없음 · 키보드가 안에) · 호버는 단추만 옮긴다 · ↓ Enter · Shift+Enter · S(ㄴ) C X R · 단추 클릭 — 전부 같은 탭 ·
  같은 자리 · 제목 그대로 · Shift+S 무시 · 분할 안은 그 칸만 · 열림 줄 → 그 타일 · 대화 0 · 원격 → 곧장 · 재개가 갈
  자리 1–4(`openConversationById` — 대시보드·팔레트와 같은 함수) · 0 이 되어도 화면 유지 · 저장 짐에 주소만(제목 없음) ·
  예외 0.
- ②-b 에이전트 활성화 한 번 묻기: 스텁 `list_hosts` · `get_host_meta` · `set_host_meta` 가 `window.__hostAgent` 하나를 읽고 쓴다(null = 정하지 않음).
  원격 [Claude Code] → 상자(제목 · 단추 셋 · 첫 포커스 · 설치 경로 두 줄)만 서고 아무것도 안 열림 · [취소] = 쓰기 · 열기 없음 · [그냥 시작] =
  `agent: false` 를 쓰고 SSH 타일 · 둘째 시작은 묻지 않음 · [켜고 시작] = `agent: true` 가 `open_ssh_session` 보다 먼저. PNG `pstart-agent-ask.png`.
- Ⓡ 실행 중인 세션: 원격 · tmux 프로젝트 `svc`(P5 · `~/svc`)를 더 심었다. 스텁 `ssh_tmux_runs` 는 `window.__runs`(`{checked, rows}`)를 그대로 돌려주고,
  `ssh_tmux_kill` 은 그 줄을 지운다. `open_ssh_session` 은 `attachOnly` 로 `window.__gone` 의 이름에 붙으면 그 줄을 지우고 `{kind:'other', message:'[tmux-gone] …'}` 로 거절한다.
  단언: 칸이 새로 시작 위 · 첫 줄 선택 · 칩 · [열기]는 고른 줄에만 · Enter = `open_ssh_session{attachOnly, tmuxName, streamId = 기록 스트림}` 인 SSH 타일 ·
  이 앱에서 열림 = 그 타일로(새 접속 없음) · 쥔 타일이 있으면 새 스트림 · 끝난 세션 = 알림 + 같은 자리 시작 화면 + 그 줄 빠짐 · 확인 전 = 머리 · 칩 · 안내 줄 · ⋯ 없음 ·
  ⋯ [세션 끄기] = 확인 창 뒤 `ssh_tmux_kill` · 장부가 비었거나 tmux 끈 원격(api) · 로컬이면 칸 없음(뒤의 둘은 묻지도 않는다). PNG `pstart-runs.png` · `pstart-runs-unchecked.png`.
- 숨은 탭의 시작 화면도 DOM 에 있다 — 단언은 **보이는 것**(`getClientRects().length > 0`)만 본다.

- 2026-09-27 부터 대화가 0 인 프로젝트(quiet)도 시작 화면이 선다 — ② 는 "그래도 시작 화면 · Enter = 기본 셸" 을 본다
  (docs/log/2026-09-27-folder-conversations.md).

## folder-convos-harness.mjs — 이 폴더의 지난 대화 (상태바 칸 · Ctrl+Shift+Y · ⋯) + 시작 화면이 늘 선다

`project-start-harness.mjs` 스텁의 사본 (docs/log/2026-09-27-folder-conversations.md). 로컬 프로젝트 둘(aynx — 주 폴더 대화 7 ·
워크트리 feat-y 대화 3 · 빈 워크트리 empty / quiet — 대화 0) + 원격 하나, 사용량 스캔에 한 대화의 토큰, `git_worktree_add`.

```bash
npx vite --port 1487 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9297   --user-data-dir=%TEMP%/edge-aynx-fconv --window-size=1200,900 http://localhost:1487/
PAGE_PORT=1487 node scripts/dev/folder-convos-harness.mjs <outdir> 9297
# fconv.png · fconv-split.png · fconv-empty.png · fconv-menu.png · pstart-empty.png
```

- 셸이 알려 준 폴더(OSC 7)는 바이트를 밀지 않고 `app/pane-cwd` 의 `noteReportedCwd` 로 심는다(파서는 blocks 판이 본다).
- 단언: 부팅에 목록을 읽지 않음 · 상태바 칸(배지 · 흐림 없음 · 말풍선 · `messages-square` 아이콘 · 포커스가 옮겨도 안 읽음) · `Ctrl+Shift+Y` → 팔레트 자리(칩 ·
  ⎇ · 첫 줄 · 줄 모양) · Tab · 거르기 · Enter = 같은 탭 옆 분할(방향 · 포커스 · 빛남) · 열림 → 그 타일 · Shift+Enter · Ctrl+Enter ·
  밖에서 열림 묻기 · ⋯ 메뉴(단축키 글자 · 아이콘) · 같은 키 토글 · 팔레트 줄 · 빈 상태 둘 · 0 이어도 흐림 없음 · 탭 폴백 · 모든 대화 · 시작 화면(대화 0 ·
  빈 워크트리 칩/단추 · 새 워크트리) · 저장 짐에 제목 없음 · 예외 0.
- 시작 화면을 끄는 설정은 없다(2026-12-10) — 프로젝트 · 워크트리를 여는 판은 시작 화면에서 글자 키나 단추로 셸 · AI 를 띄운 뒤 이어 본다.

## remote-convos-harness.mjs — 원격 지난 대화 (원격 시작 화면 · SSH 타일의 Ctrl+Shift+Y · 대시보드 "어디서" · 원격 기록 보기)

> **2026-09-28** — 대시보드 "어디서"(지난 대화 덩어리) 구간은 낡았다: 그 덩어리가 빠졌다. 사용량 칸의 출처 칩 · 시작 화면 · 기록 보기 구간은 그대로다.

`folder-convos-harness.mjs` 스텁의 줄임판 (docs/log/2026-09-27-remote-conversations.md). 원격 프로젝트 aynx-lab(dev-01 · `~/work/aynx-lab` ·
시작 명령 claude · tmux 켬) + 로컬 하나, 서버의 대화 일곱. `agent_sessions_remote_list` 스텁은 처음(또는 `force`) 넷만 `complete=false`(4/7),
이어 부르면 일곱 — `window.__remote.{fail, delay}` 로 실패 · 늦음을 건다. `agent_session_remote_launch_spec` 은 줄의 폴더 · 명령.
2단계(2026-09-27): 호스트 lab-02 를 더 심고 세션 번호 → 별칭(`window.__sessAlias`)으로 lab-02 세션이면 그 서버의 두 줄을 준다.
`agent_conversation_transcript_remote`(최신 쪽 · 커서 4096 앞 쪽 · `window.__viewGone` 이면 `[session-gone]`) · `agent_usage_summary`(인자의
`local` · `hosts` 로 오늘 값과 `remote` 덮개 — `window.__cov`) · `agent_usage_remote_read`(두 번째에 끝 · 덮개를 비운다) · `agent_usage_remote_limits`(Codex 42%).

```bash
npx vite --port 1567 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9377   --user-data-dir=%TEMP%/edge-aynx-rconv --window-size=1200,900 http://localhost:1567/
PAGE_PORT=1567 node scripts/dev/remote-convos-harness.mjs <outdir> 9377
# rconv-start-offline.png · rconv-start.png · rconv-picker.png · rconv-split.png · rconv-viewer.png · rconv-dash.png · rconv-usage.png
```

- 단언: 붙은 세션이 없으면 원격 목록을 **부르지 않는다**(시작 화면 · 호스트 칩 · "새로 시작 — dev-01에서" · 셸 + AI 전부 + 시작 명령 · 조용한 한 줄) ·
  그 별칭에 SSH 타일이 붙으면 시작 화면이 스스로 읽는다(읽는 중 → 4/7 → 다 읽음 · 이어 부름 둘 · 칩 · `~` 를 서버 홈으로 · 밖에서 열림 ·
  Codex 토큰 · 바닥의 V) · 실패 한 줄(새로 시작 · 읽은 줄 그대로) · 시작 화면 Enter = 그 자리에 SSH 재개 타일(별칭 · 폴더 · 명령 · 프로젝트 tmux · MCP 토큰 없음) ·
  SSH 타일 `Ctrl+Shift+Y`(셸이 알려 준 폴더 · 칩 · 호스트 칩 · "방금 읽음 · F5" · Ctrl+Enter 안내 · 1분 캐시) · Tab · F5 = force(페이지 새로 고침 아님) ·
  Enter = 옆 SSH 타일(빛남) · 열림 → 그 타일 · Codex Shift+Enter = `codex fork` · **Ctrl+Enter = 원격 기록 보기**(호스트 칩 · 붙은 세션 번호로 부름 ·
  로컬 기록 경로 안 부름 · 이전 쪽 = 커서 · 세션이 사라지면 한 줄) · 로컬 타일은 원격 호출 없음 · 저장 짐에 `startProject.host` · 제목 없음 ·
  **대시보드 칩**(이 PC · dev-01 · 흐린 lab-02 "방금 읽음 · 연결 없음" · 모두 · 한 목록 · 호스트 칩 · 서버 폴더 · 끊긴 호스트는 부르지 않음 · 모두 = 9줄) ·
  **사용량 칸**(같은 선택 · 요약 인자 `local`/`hosts` · 호스트마다 덮개 한 줄 · 붙은 dev-01 만 [전체 사용량 읽기] · 읽는 중 [멈춤] · 붙은 세션으로 이어 부름 ·
  다 셈 · 호스트면 Codex 한도 카드와 한 줄 · 이 PC 로 돌아가면 원격 인자 없음) · 예외 0.
- 셸이 알려 준 폴더는 `noteReportedCwd` 로 심는다(OSC 7 바이트는 밀지 않는다).

## launcher-harness.mjs — 빈 탭 launcher (세 단 · 화살표 · 타자 → 팔레트)

`projects-harness.mjs` 의 사본 (docs/log/2026-09-25-launcher.md). 호스트 넷 · 이력 셋 · 프로젝트 셋 ·
셸 셋 · 즐겨찾기 하나를 심고, Aynx 를 AI 타일로 열어 **완료(안 봄) 점**으로 만든 뒤 새 탭의
launcher 를 본다. 마지막에 `sessionStorage` 표식으로 **빈 사용자** 판을 다시 싣는다.

```bash
npx vite --port 1434 --strictPort     # 다른 작업이 파일을 고치는 중이면 ui-scale 절의 no-HMR 설정
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9250   --user-data-dir=%TEMP%/edge-aynx-launcher --window-size=1100,800 http://localhost:1434/
PAGE_PORT=1434 node scripts/dev/launcher-harness.mjs <outdir> 9250
# launcher-dark.png · launcher-light.png · launcher-narrow.png · launcher-empty.png
# launcher-field.png · launcher-palette-open.png (검색 칸 → 팔레트가 그 자리에 펼쳐진다)
```

- 칸 → 팔레트 정렬(⑤-2): 판의 왼쪽·오른쪽·위와 검색 줄 위가 칸과 1px 안 — 클릭 · 글자 · 분할 안(셸 타일 옆에
  `openPaneHere(newStartPane())` — 시작 타일은 `splitActive` 로 안 나뉜다) · 125%(CDP 로 CSS 880×640 · dpr 1.25 —
  웹뷰 확대와 같은 좌표계 흉내). `Ctrl+Shift+P` 는 예전 자리(위 12vh · 가운데).

- **`performance.setResourceTimingBufferSize(5000)`** 를 주입 스크립트 첫머리에 둔다. 기본 버퍼(250)가 앱
  모듈 수보다 작아 늦게 올린 모듈은 `importApp` 이 `module not loaded yet` 으로 못 찾는다 — 다른 하네스의
  "첫 판은 한 번 더 돌린다" 증상의 일부가 이것일 수 있다.
- 점은 훅 신호로만 선다(2026-10-01 점 셋) — 새 탭을 연 뒤(= aynx 탭을 안 볼 때) `agent-signal-fake.mjs` 로 `start` → `stop`
  을 쏘아 **완료** 점을 세운다(2026-11-21 — 옛 `agentOutput` → `agentTitle` 입력 대기 갈래는 없어졌다). 그 전에 `isAgentPane` 이
  참이 될 때까지 기다린다 — 첫 입력(`claude`)이 실려야 AI 타일로 읽힌다.
- ⑦ 키보드 이어짐은 셸 위젯을 호스트 **위**로 옮겨 본다 — 처음 배치(시계 + 아래 줄 셋, 2026-11-03) 뒤로 1100×800 판의 호스트 아래에는
  208px 위젯이 들어갈 자리가 없다. 위젯을 더한 뒤의 리셋은 편집 단추 줄(`[data-start-edit-reset]`)로 한다(판 왼쪽 위 우클릭이 방금
  놓인 위젯을 짚는다).
- no-HMR(`watch:null`) 서버는 파일을 고쳐도 **옛 변환을 계속 준다** — 고쳤으면 서버를 다시 띄운다
  (`npx` 셸만 죽이면 node 가 남아 포트를 쥔다 — 그 pid 를 따로 끈다).

## palette-harness.mjs — 명령 팔레트 (모양 · 키 힌트 · Ctrl+Enter · 설정 색인)

`launcher-harness.mjs` 의 사본 (docs/log/2026-09-25-palette.md). 호스트 넷(web-01 · web-02 · dev-01 ·
db-02) · 프로젝트 둘을 심고 `Ctrl+Shift+P` 로 연다.

```bash
npx vite --port 1434 --strictPort     # 다른 작업이 파일을 고치는 중이면 ui-scale 절의 no-HMR 설정
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9250   --user-data-dir=%TEMP%/edge-aynx-palette --window-size=1100,800 http://localhost:1434/
PAGE_PORT=1434 node scripts/dev/palette-harness.mjs <outdir> 9250
# palette-dark.png · palette-settings.png · palette-light.png
```

- 강조색 검사는 팔레트 안 **모든 요소**의 글자·바탕·테두리·`stroke`·`fill` 을 `var(--accent)`/`--accent-soft`
  의 계산값과 비교한다 — 고른 줄의 바탕 하나만 허용.
- 설정은 2026-10-02 부터 **모달**이다(1df6879 · docs/log/2026-10-02-settings-modal.md) — 떠 있는 동안 `anyModalOpen()`
  이라 전역 키가 통째로 쉰다. 그래서 스위치(체크박스) 위에서도 · 글자 칸(`#approval-ttl`, number)에서도 `Ctrl+Shift+P` 는
  팔레트를 열지 않는다(인쇄 대화상자는 캡처 단계의 `isBrowserChromeCombo` 가 막는다). 설정 위의 팔레트는
  `app/overlays.svelte.ts` 의 `openPalette` 로 연다. 터미널(xterm 숨은 textarea)에서는 여전히 열리는지 본다.
- 합자 스위치를 Space 로 켜고 끄면 터미널이 포커스를 가져간다(애드온 재장착) — 시나리오는 스위치에 다시
  포커스를 놓고 이어 간다.
- 차가운 서버의 첫 판은 500(의존성 재최적화)이나 `module not loaded yet` 으로 끝날 수 있다 — 한 번 더 돌린다.

## tile-header-reveal-harness.mjs — 타일 머리줄 버튼의 드러냄 (포커스 · 호버 · 키보드 · 터치)

`tile-enter-harness.mjs` 의 스텁 사본 (docs/log/2026-09-25-leftovers-surface-header.md). 새 셸 + 분할로
타일 둘을 세우고, 포커스 아닌 타일의 `⋯ 📁 ⤢ ×` 가 숨었다가(opacity 0 · pointer-events none) 드러나는
길 넷을 본다.

```bash
npx vite --port 1436 --strictPort     # 다른 작업이 파일을 고치는 중이면 ui-scale 절의 no-HMR 설정
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9260   --user-data-dir=%TEMP%/edge-aynx-reveal --window-size=1100,800 http://localhost:1436/
PAGE_PORT=1436 node scripts/dev/tile-header-reveal-harness.mjs <outdir> 9260
# reveal-rest.png · reveal-hover.png
```

- 호버는 **진짜 포인터**(`Input.dispatchMouseEvent`)다 — `:hover` 는 합성 이벤트로 켜지지 않는다. 포인터를 먼저
  탭 줄 빈 곳에 둔다(마지막 판의 포인터 자리가 남아 있으면 "숨는다" 가 거짓으로 깨진다).
- 드러나도 **이름 폭이 그대로**인지 잰다 — 자리는 늘 남아야 한다.
- 키보드는 숨은 `⋯` 에 `focus()` 를 걸어 본다. 숨김을 `visibility` 로 바꾸면 포커스 자체가 안 받아져 이 줄이 깨진다.
- 터치는 `Emulation.setEmulatedMedia` 의 `hover: none` 이다.
- 타일 코드 칩은 **✦(AI 읽기 허용) 타일에서만** 선다 — 포커스·호버·`hover: none` 이어도 아니면 빠진다. 코드는 이름
  말풍선(`.pane-name` 의 `title` 끝 ` · p<n>`)으로 확인한다 (2026-10-05).

## agent-banner-harness.mjs — 에이전트 알림 배너 (턴 끝 · 권한 물음)

`notify-center-harness.mjs` 의 스텁 사본 (docs/log/2026-09-27-agent-banners.md). AI 타일 다섯(탭마다 하나)과 빈 탭을
세우고 `agent-signal` 을 흉내 내 쌓기 · 합치기 · × · 저절로 해결 · [보기] + 타일 빛 · 탭 고르기로 해결 · 넘침 칩 ·
Escape · 10초 알약 · 호버 멈춤 · 창이 뒤일 때 OS + 배너 · 타일 닫힘 · 센터의 "확인할 것"/"지난 알림" · 배지 색을 본다.
⑬ 은 **보고 있는 타일도 긴 턴이면**(`[ai] notify_focused_after_secs` 를 1초로 낮춰) — 배너가 서고 방문으로 안 풀리며,
사람이 돌아올 때까지 안 접히고, 그 타일에 키·누름이면 풀리는지 · 짧은 턴 · 0 = 끔 · 다른 탭에 갔다 오면 풀리는지를 본다.
⑭ 는 **서브 에이전트**(docs/log/2026-10-04-subagent-signals.md) — `agent` 를 실은 `subagent-start`·`subagent-stop` 을 흉내 내
"Stop → 서브 2개 → 배너 없음 · 탭 점 실행 중 + 수 2 → 하나 끝 → 수 1 → 중복·모르는 id·id 없음은 그대로 → 마지막 끝 → 배너 없음 ·
탭 점 완료(서브의 끝은 알리지 않는다 — 2026-10-21) → 메인이 깨어나 다시 stop → 완료 배너 한 번 → 새 턴의 stop 은 다시 알림" 을 본다
(PNG `agent-banners-subagents.png` — 수 2 인 순간). 2026-11-13 — 부팅 기다림을 `reloadBoot` 로(고정 4초는 찬 vite 에서 모자랐다) · 스텁에
`term_theme_list` · `restore_done_sessions` · 칸 제목 판정을 독 알림 칸("새 알림")으로 고쳤다. 러너로도 돈다:
`node scripts/dev/run-harness.mjs agent-banner-harness.mjs <outdir> --size 1280x860`.

```bash
npx vite --port 1437 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9247   --user-data-dir=%TEMP%/edge-aynx-banner --window-size=1200,800 http://localhost:1437/
PAGE_PORT=1437 node scripts/dev/agent-banner-harness.mjs <outdir> 9247
# agent-banners.png · agent-banners-pill.png · agent-banners-light.png   (접힘을 실제로 기다려 약 70초)
```

- 창 포커스는 `document.hasFocus` 스텁(`window.__focus`)에 **`focus`/`blur` 사건을 함께** 낸다 — 배너가 창 포커스를
  사건으로 따라간다(`windowFocused()` 는 반응형이 아니다).
- `performance.setResourceTimingBufferSize` 를 넉넉히 건다 — 기본 250 이면 늦게 올린 모듈을 `importApp` 이 못 찾는다.

## messenger-harness.mjs — AI 타일 메신저 알림은 창이 보내지 않는다

`agent-banner-harness.mjs` 의 스텁 사본. 턴 끝 · 권한 물음 · 메신저 끔에서 창의 `messenger_send` · `git_change_snapshot` 이
0 이고 다리 이름표(`messenger_bot_label`)만 그 타일 스트림으로 가는지 본다. 보내기 몸 · 30초 묶음 · 대화 가리킴은 GUI Rust 가
보내므로 `cargo test`(`messenger::agent` · `remote::alerts`)가 본다.

```bash
node scripts/dev/run-harness.mjs messenger-harness.mjs <outdir>   # 러너가 CDP 포트만 넘긴다(ARG_STYLE) — outdir 은 쓰지 않는다
```

## messenger-settings-harness.mjs — 설정 › 알림 › 원격 알림(메신저 다리 1b) · 상태 칩 색

```bash
node scripts/dev/run-harness.mjs messenger-settings-harness.mjs <outdir> --size 1200x900
```

docs/log/2026-11-18-messenger-bridge.md "구현 기록 — 1b" 의 화면을 스텁 위에서 몰아 **찍고**(채널 묶음만 자른 `NN-<상태>.png` + 설정 창 전체
`NN-<상태>-full.png`) 단언한다. 스텁: 웹훅 `messenger_status`(채널별 `window.__hooks` · Discord 봇 토큰이 있으면 `via: "bot"`) · `messenger_set_webhook`
(Discord 봇이 있으면 거절) · `messenger_test`, 봇(채널별 `window.__bots` · `channel` 없으면 Telegram) `messenger_bot_status`(`window.__discordOutdated` 면
Discord 만 `[server-outdated]`) · `_set_token`(Telegram `\d+:` · Discord `a.b.c` 꼴이 아니면 `[bad-token]` 거절 · Discord 토큰을 받으면 웹훅을 지운다) ·
`_pair` · `_unpair` · `_test`, `load_settings` · `save_settings`. 서버 사건 `messenger-bot-event` 는 리스너 표로 쏜다(`window.__emit` · 몸통에 `channel` 없음).

- 상태: 01 접힘(Discord 연결 · Slack · Telegram 연결 안 됨) · 02 Telegram 연결 전(토큰 칸 · 02b 거절) · 03 토큰만 · 04 **접힌 채 `pending` 사건 → 저절로
  펼침**(코드 상자) · 05 연결됨(펼친 칸이 홀로) · 06a Discord 연결됨 · 06b Slack 연결 전 · 07 받는 고리 `conflict`(접힌 줄) ·
  `NNn-narrow-760-*` 좁은 창 · 08 **원격 창**(둘째 주입 스크립트로 `window.__AYNX_REMOTE__ = true` 를 얹고 다시 읽는다) · 09 밝은 테마
  (`document.documentElement.dataset.theme`) · 10 칩 색 — AI 에이전트(설치됨 ok · 찾을 수 없음 off · 훅 업데이트 필요 warn) · 원격 접속(수신 실패
  bad · Funnel 확인 못 함 idle · 기기 ok · 잠금 해제 실패 bad) · 일반 › 세션 서버(연결됨 ok · pid 등 info), 어두운 · 밝은 한 장씩 ·
  11 **Discord 봇(2026-11-19 A안 · 목업 "Discord 채널 줄" ①–⑥ — "연결 방식" 줄이 늘 맨 위 · 머리줄 첫 칩 = 지금 방식)** — 11a ① 웹훅 연결됨 ·
  11b ② [봇] 토큰 칸 · 11c ③ 바꾸기 확인 · 11c2 틀린 토큰 거절(웹훅 그대로) · 11b-…-pairing 바꾼 뒤 계정 연결 · 11c-…-pending 접힌 채 `pending` → 펼침 ·
  11d ④ 연결됨 · 11e ⑤ [웹훅] 주소 칸 · 11f ⑥ 바꾸기 확인 · 11g 바꾼 뒤 웹훅 · 11h · 11i 해제 뒤 연결 전 [봇] · [웹훅] · 11j 옛 세션
  서버 · 12 원격 창의 Discord(봇 잠금 · 바꾸기는 어느 방향이든 칸 · [연결] 잠금 · 연결 전 웹훅 칸은 산다). 스텁 `messenger_replace_bot_with_webhook` 은
  `https://discord.com/api/webhooks/<수>/<글>` 꼴만 받고 봇을 비운 뒤 웹훅을 세운다.
- 단언: 한 번에 한 칸 · 머리줄 보내기 스위치는 펼침을 바꾸지 않음 · 연결 전 채널엔 스위치 없음 · [+ 연결] · ⋯ 메뉴 없음 · [연결] 뒤 토큰 칸 비움 ·
  `pending` → 펼침 + 코드 · [허용] = `messenger_bot_pair{code, allow:true}` · 말하기 스위치 · 머리줄 말하기 칩 · 설정 모델 `telegramChat` 칸 없음(2026-12-09 · 말하기는
  채널 스위치가 함께 연다) · 색인 `messenger-channel-telegram` → 그 칸 펼침 · 13 첫 화면([앱 · OS] 켜진 수 · 규칙 칩 `자리 비움 시 · 5분` ·
  Aynx 폰 앱 줄 `기기 2`) · 하위 화면(뒤로 · Esc → 연 줄로 포커스) · 색인 `messenger-when` → 규칙 화면 · 원격 창은 꺼진 채널 스위치 잠김(폰 앱 스위치는 산다) · 원격 창의 HOME_ONLY 손잡이 `disabled` + "메인 PC" 툴팁 · 좁은 창 넘침 없음 ·
  Discord: 줄 순서(웹훅 · 봇으로 바꾸기 · (봇 토큰) · 웹훅 연결 해제 / 계정 연결 · 봇 연결 해제 / 연결된 계정 · 봇 · 봇 연결 해제 / 연결 방식 · 칸 하나) ·
  모든 봇 명령에 `channel:"discord"` · 토큰 뒤 `messenger_status{discord}` 다시 읽기 · 사건 하나에 두 채널 다시 읽기 · 봇 이름에 `@` 없음 · 콘솔 오류 0
  (스텁이 모르는 명령의 거절 `stub:` 은 세지 않고 목록만 찍는다).
- 스크롤은 설정 본문의 스크롤 칸만 직접 민다 — `scrollIntoView` 는 `overflow: hidden` 인 설정 창까지 밀어 창 아래가 빈 채로 찍혔다.
- 보지 않는 것: 진짜 세션 서버 · Telegram · Discord(롱폴 · 게이트웨이 · 짝짓기 코드 생성 · 봇 답장 · 웹훅이 실제로 지워지는가) · 원격 관문의 실제 거절(`remote/deny.rs` 는 cargo 시험).
  **비밀은 찍지 않는다** — 토큰 · 웹훅 주소는 `typeof` · 길이만 기록한다.

## focus-ring-clip-harness.mjs — 설정의 포커스 링이 조상에게 잘리는 컨트롤 찾기

```bash
node scripts/dev/run-harness.mjs focus-ring-clip-harness.mjs <outdir> --size 1200x900 --timeout 500 -- --tag before
node scripts/dev/run-harness.mjs focus-ring-clip-harness.mjs <outdir> --size 1200x900 --timeout 580 -- --tag after --baseline <outdir>/before-layout.json [--outside]
```

2026-11-19 보고(보안 › 저장된 항목의 찾기 칸 · 지침 › 사이드 채팅 지침의 입력 상자 링이 좌우로 잘림)의 재는 판. 설정 섹션 14개 + 하위 화면 · 펼침 칸
(id 단추 표 `OPENERS` + 줄 단추 `.slist-open` 앞 6개)을 차례로 열고, 화면마다 보이는 포커스 가능한 컨트롤에 키보드 포커스(CDP Shift 한 번 +
`focus({ focusVisible: true })`)를 주어 **링 사각형**(링을 그리는 요소 = 자신 또는 `:has()` 로 받는 조상, outline-width + offset)이 overflow 가
visible 이 아닌 조상의 **자르는 사각형**(padding box · clip 축은 + `overflow-clip-margin`)을 넘는지 잰다. 설정 본문은 한 화면씩 내리며 재고, 세로 스크롤
상자(와 그 바깥)의 위 · 아래는 세지 않는다. 걸린 것은 링 한가운데(상자 밖 2px)를 포커스 전 · 후로 3×3 잘라 찍어 **실제로 칠해졌는지**(`painted`)도 본다 —
`overflow-clip-margin` 처럼 계산값은 있어도 엔진이 무시하는 경우를 가린다(한 축만 `clip` 이면 Chromium 이 무시한다 — 이 판이 찾았다).
스텁: 볼트 열림 · 마스터 없음(관문 [열기]) · 저장된 항목 셋 · AI 권한 호스트 둘(하나는 고아) · DB 권한 하나 · 지침 하나 + 사이드 채팅 지침 · 템플릿 하나.

- 출력: `<tag>-clips.json`(화면별 수 · 잘림 목록 — 화면 · 컨트롤 · 링 주인 · 변 · px · 가장 많이 자르는 조상 + 모두) · `<tag>-layout.json`(화면마다 컨트롤
  사각형) · `<tag>-NN-<화면>.png` · `<tag>-focus-cred-search.png` · `<tag>-focus-sidechat-body.png`(대표 장면 — 링 왼쪽 · 오른쪽 칠함을 함께 찍는다) ·
  `<tag>-chip-*.png`(보안 요약 · AI 권한 호스트 · MCP 세션 서버 · 지침 사이드 채팅 칩 · AI 에이전트 훅 줄).
- `--baseline` — 같은 화면 · 같은 컨트롤의 사각형을 비교해 달라진 것을 센다(고친 뒤 0 이어야 한다 — "보이는 배치가 1px 도 안 움직인다").
  하위 화면을 열 때(미끄러지는 200ms) 설정 본문의 가로 넘침도 프레임마다 재어 `hscroll_max` 로 찍는다(0 이어야 한다 — `.sub-views` 가 자르는 까닭).
- `--outside` — 설정 밖(호스트 · 프로젝트 · DB 연결 폼과 그 내비 면 · 명령 팔레트 · 독 넷 · 채팅 독)도 같은 재기로 본다(보고만). 화면마다 다시 읽고 연다.
  스크롤 상자 안에서 아래로 가려진 컨트롤은 거기서는 재지 않는다(팔레트 결과 목록 등).
- 끝 줄 `SUMMARY clips=… unpainted=… openers=… hscroll_max=… moved=…`. 종료 코드는 늘 0 — 판정은 사람이 숫자로 한다(재는 판이라).
- 보지 않는 것: 키보드로 Tab 을 눌러 가며 도는 순서 · 팝오버(독 밖 `fixed`) 안의 컨트롤 · 좁은 창.

## new-shell-cwd-harness.mjs — 새로 여는 셸·AI 타일이 뜰 폴더

`folder-convos-harness.mjs` 스텁의 줄임판 (docs/log/2026-09-27-new-terminal-cwd.md). 셸 둘(pwsh · cmd) · AI CLI 하나 ·
로컬 프로젝트 aynx(`C:\src\proj`) · 원격 프로젝트 api, 설정 `[ai] start_dir = D:\ai-home`.

```bash
npx vite --port 1517 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9327   --user-data-dir=%TEMP%/edge-aynx-newcwd --window-size=1200,900 http://localhost:1517/
PAGE_PORT=1517 node scripts/dev/new-shell-cwd-harness.mjs <outdir> 9327
# new-shell-cwd.png
```

- 보는 값은 하나 — 새로 나간 `open_local_session` 의 `cwd`(`null` = 홈).
- 셸의 폴더는 **진짜 OSC 9;9 바이트**를 그 세션의 채널로 밀어 알린다(`window.__feed` — blocks 판과 같은 모양). `app/pane-cwd` 의
  `noteReportedCwd` 로 심으면 반응형 사본만 바뀌고 여는 자리가 읽는 `paneCwd`(터미널 파서 값)는 모른다.
- 단언: 빈 탭 → 홈 · 셸이 알린 폴더(셸 · AI) · 모르는 셸 → 홈 / AI 는 설정 폴더 · 파일 타일 · 프로젝트 새 탭에 `projectFolder` ·
  안(대소문자·구분자 무시) / 밖으로 cd / 아직 모름 / SSH 포커스 / AI → 규칙대로 · `Ctrl+Shift+N` · `addLocal` · 원격 프로젝트 탭은
  폴더 없음(→ 홈) · 저장 짐 · 예외 0.

## dock-dots-harness.mjs — 독의 에이전트 점 (워크트리 · 접힌 프로젝트 · 호스트 · 접힌 폴더 · 독 입구)

`projects-harness.mjs` · `hosts-tree-harness.mjs` 스텁의 줄임판 (docs/log/2026-09-27-dock-agent-dots.md). 로컬 프로젝트 aynx(워크트리 main ·
feat-x · 주 저장소 안의 `.claude/worktrees/agent-1`) + 호스트 셋(dev-01 · lab-02 는 폴더 `lab`, nas 최상위). 타일은 앱 모듈
(`openInNewTab`)로 연다 — 홈에서 시작한 로컬 claude 하나, dev-01 의 SSH claude 하나.

```bash
node scripts/dev/run-harness.mjs dock-dots-harness.mjs <outdir> --size 1280x860
# dockdots-projects.png · dockdots-hosts.png
```

- 독은 단축키로 연다 — `Ctrl+Shift+H` = 프로젝트 · `Ctrl+Shift+J` = 호스트(2026-12-03 두 키를 맞바꿨다 · `keybindings.ts`).

- 셸의 폴더는 `app/pane-cwd` 의 `noteReportedCwd` 로 심는다(독은 반응형 사본만 읽는다), 상태는 `agent-signal-fake.mjs` 의 훅 신호.
  점은 실행 중 · 권한 대기 · 완료 셋뿐이라(2026-10-01 "미상" 점 걷힘) 타일을 연 뒤 `start` 를 먼저 쏜다 · 대기는 `waiting`+`permission`.
- 단언: 폴더 밖(실행 중) → 점 없음 · cd 로 주 폴더 안 → 접힌 프로젝트 점 + 말풍선 · 펼치면 워크트리 줄로 · cd 가 줄을 옮긴다 · 가장 깊은 줄만 ·
  접힌 말풍선 `<워크트리> — <에이전트> <상태>` · 점 클릭 = 줄 누르기(선택 + 펼침 · 새 탭 없음) · 상태바에 독 입구 칸 · 부름 점이 없다(2026-10-18) ·
  접힌 폴더 lab · 펼치면 dev-01 줄 · 로컬 타일은 호스트 줄에 없음 · 원격 권한 대기 → dev-01 줄 · 예외 0.

## profile-switcher-harness.mjs — 테마 프로필 빠른 전환 (Ctrl+Shift+U · 위에서 내려오는 카드 줄)

`toast-harness.mjs` 의 스텁 사본 (docs/log/2026-09-28-profile-switcher.md). 프로필 넷(사진 둘 · 사진 없음 · 라이트)을
`load_theme_profiles` 로 주고, `wallpaper_resolve` 는 SVG 그라디언트 data URL 을 준다. **기본 포트가 vite 1430 · CDP 9231** 이다.

```bash
npx vite --port 1430 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9231   --user-data-dir=%TEMP%/edge-aynx-ps --window-size=1200,800 http://localhost:1430/
PAGE_PORT=1430 node scripts/dev/profile-switcher-harness.mjs <outdir> 9231
#   → switcher-dark.png · switcher-light.png · settings-cards.png · switcher-empty.png
```

- 키는 전부 **진짜 키**(`Input.dispatchKeyEvent`)로 스텁 셸 타일의 xterm 에 포커스를 둔 채 누른다 — 터미널이 전역 조합을
  삼키고 창이 실행하는 길 그대로다.
- 단언: 열리면 지금 쓰는 프로필이 골라짐 · 키보드는 listbox · 캔버스 위 가장자리 바로 아래 · 맨 글자가 셸로 새지 않음 ·
  → + Enter 가 다음 벌을 입힘(`save_settings` 의 월페이퍼 이름 · `save_theme_profiles` 의 `active`)·닫힘·포커스 터미널 ·
  End/Tab 돌아 나오기/Shift+Tab/Home/숫자 · Esc 는 저장 없음 · 같은 단축키 · 바깥 클릭 · 가림막이 닫음 · 카드 클릭으로
  라이트 벌 · reduce 면 애니메이션 없음 · 설정 카드(같은 얼굴 `ProfileCardFace`) 넷 · 빈 목록 한 줄 · 예외 0.
- 빈 목록 판은 `sessionStorage['ps-empty']` 를 켜고 새로 읽는다(주입 스크립트가 그 값을 본다).

## (공통) 포트 · 한 번에 모두 돌리기

- **돌리는 길은 `run-harness.mjs`(맨 위)** — 포트 고르기 · 새 Edge · 정리를 러너가 한다. 아래는 손으로 띄울 때의 규칙.
- 모든 하네스는 `PAGE_PORT`(vite · 기본은 파일마다 다르다)와 CDP 포트(둘째 인자 또는 `CDP_PORT`)를 받는다 — 예전에
  `localhost:1420`·`9224` 를 박아 두었던 판(blocks · connect-diag · keygen · passphrase · vault* · identities-only)도
  2026-09-27 에 `PAGE_PORT`·`CDP_PORT` 를 읽게 했다. 다른 작업과 겹치지 않게 **자기 포트 한 벌**로 돌린다.
- 판마다 **새 Edge(새 `--user-data-dir`)** 로 돌린다 — `localStorage`·주입 스크립트가 앞 판에서 넘어오지 않게.
- 차가운 vite 의 첫 판은 의존성 재최적화로 모듈 적재가 깨질 수 있다(2026-09-27 의 `agent-banner` 첫 판이 그랬다) —
  실패하면 한 번 더 돌린다.
- 단언이 없는 판(값만 찍는 것: keygen · passphrase · host-form-tabs · identities-only · vault* 등)은 출력의
  `(want …)` 표시와 이 문서의 기대 출력을 눈으로 맞춘다 — 종료 코드만으로는 모른다.

## (공통) 주입 스크립트 고치기

- 주입 스크립트는 `blocks-harness.mjs` 안 `script` 를 고쳐 바꾼다. `push_session_block` 호출 수는
  타일의 AI 공유가 켜져 있을 때만 는다(기본 꺼짐 — 프라이버시 게이트 확인용).

## 터미널 AI 타일 머리줄의 대화 제목

- `ai-tile-title-harness.mjs` — 로컬 터미널의 기록 한 항목 조회, 제목과 탭 이름, 신호에 따른 갱신, F5 뒤 재부착, CLI 종료.
- `ai-tile-title-remote-harness.mjs` — SSH 타일의 세션 번호와 대화 연결, 제목 조회 시점과 횟수, 넓고 좁은 머리줄에서의 제목과 호스트 표시.

## block-view-harness.mjs — 명령 블록 리치 보기 카드 (블록 단추 · 커지기 · 형식 · 닫기)

`ask-ai-harness.mjs` 의 스텁(가짜 로컬 세션 + OSC 133 먹이기)이다. 셸 타일은 `openDefaultShell()` 을 곧장 부르고 그 탭으로 간다
(숨은 탭의 상자는 0 크기 — 카드 자리 · 움직임을 잴 수 없다).

```bash
node scripts/dev/run-harness.mjs block-view-harness.mjs <outdir> --size 1280x860
# <outdir>/bv-hover.png · bv-mid.png(커지는 도중) · bv-tree.png · bv-table.png · bv-raw.png · bv-short.png · bv-csv.png ·
#   bv-columns.png(docker ps 표) · bv-tsv-raw.png(탭 출력 = 원문)
```

시나리오: ① 출력이 있는 끝난 블록 줄에만 단추(출력 없는 블록 · 셸 통합 없는 타일엔 없다 · 실패 줄은 [AI에게 묻기] 와 한 묶음) ② 손을
올린 줄에만 보임 ③ 커지는 중간 프레임 scale 0.42–1 · transform-origin = 줄 가운데 · 끝은 안쪽 16px · 막 · 터미널 display 그대로 ·
포커스는 카드 ④ JSON 트리(기본 · 개수) → 표(열 합집합 · 머리 두 번 = 내림차순) → 원문 ⑤ Esc → 줄어드는 표본 · DOM 정리 · 터미널로
포커스 ⑥ 막 누르기 · × ⑦ 짧은 출력 = 줄 바로 아래 작은 카드 · 투명 막 ⑧ CSV → 표 ⑧' 줄 맞춘 표 — 바이트를 xterm 에 먹여
버퍼에서 읽은 글로: `docker ps`(값 안 공백 · `CONTAINER ID` 한 열 · 빈 PORTS) · 첫 열이 한글인 PowerShell 표(2칸 폭) → 표, 진짜 탭으로
보낸 ``ConvertTo-Csv -Delimiter "`t"`` 출력 → 원문(버퍼에서 탭은 공백 — TSV 판정은 없다) ⑨ 콘솔 오류 0. `ask-ai-harness` 는 단추가
`.aynx-row-acts` 묶음 안으로 들어가 줄 · 표시 판정을 `closest(...)` 로 고쳤다.

## ask-ai-harness.mjs — 명령 블록을 AI 타일에 넘기기 (실패 줄 단추 · 우클릭 · Ctrl+Shift+X)

`blocks-harness.mjs` 의 스텁에 `write_session` 기록(`window.__writes`) · `agent-signal` 방송(`window.__emit`) · AI CLI
감지(`list_ai_clis` · `mcp_status`)를 더했다 (docs/log/2026-09-28-ask-ai-block.md). AI 타일은 `newAiPane`(autorun) 으로
열고, "CLI 가 떴다" 는 그 세션에 A·B·C 를 먹여, 괄호 붙여넣기는 `ESC[?2004h`, 답 쓰는 중은 훅 `start` 로 세운다.
새 타일의 **붙여 넣기 준비**는 괄호 붙여넣기 + CLI 가 그린 뒤 3초 조용함(`ASK_QUIET_MS` · 90fb2e1 — 훅 `stop` 은 보지
않는다)이라, 하네스는 `C` 와 TUI 그림을 **650ms 떨어진 두 덩어리**로 먹이고(출력 시각은 500ms 스로틀) 붙을 때까지 본다.
`Runtime.enable` 이 되풀이하는 첫 적재(스텁 없음)의 콘솔 오류는 세지 않는다. FAIL 이 있으면 종료 코드 1. 실패 줄 단추는 DOM 렌더러에서만 잡히므로 `load_settings` 가 `webgl: false` 를 준다(시간 표식을 같은
줄에 세우려고 `mark_after_secs: 1`).

```bash
npx vite --port 1444 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9277 \
  --user-data-dir=%TEMP%/edge-aynx-askai --window-size=1280,860 http://localhost:1444/
PAGE_PORT=1444 node scripts/dev/ask-ai-harness.mjs <outdir> 9277
# <outdir>/ask-ai-hover.png · -picker-empty · -new-tile · -direct · -picker-many · -menu  (20초 시한 때문에 ~50초)
```

시나리오: ① 블록 없는 타일(단축키 → 안내 · 메뉴 줄 없음) · ② 실패 줄에만 단추 · 호버 → 보임 · 같은 줄 시간 표식 가림 ·
누르는 동안 터미널 포커스 유지 · ③ AI 타일 없음 → 상자(새로 열기 둘 · 기본 · 공유 꺼짐 한 줄) · 단추 아래 오른쪽 맞춤 ·
Esc → 닫고 원본으로 포커스 · ④ 새 타일 20초 시한(넣지 않고 알림 · 공유 꺼짐 말은 세션에 한 번) · ⑤ 새 타일 오른쪽에
열고 준비 뒤 한 번 붙여 넣기(괄호 · Enter 없음 · 포커스 · 빛) · ⑥ 이 탭에 하나 → 단축키로 곧장(마지막 블록 · 40줄 ·
"(앞 60줄 생략)") · ⑦ 괄호 붙여넣기 꺼진 타일 → 넣지 않음 · ⑧ 여럿 → 줄 순서 · 마지막에 씀 · 답 쓰는 중 · ↑↓ ·
⑨ 다른 탭 줄 → 탭 전환 · ⑩ 우클릭(성공 블록 · 중립 문장 · 메뉴 통로) · ⑪ 콘솔 오류 0. 끝에 `ALL OK`.

스크롤백 위의 블록은 화면에 그려져야 데코(단추)가 DOM 에 생긴다 — 하네스는 명령 점프(`commandsOf(id).jump(-1)`)로
맨 위 프롬프트까지 올린다(가상 스크롤이라 `scrollTop` 대입은 되돌아간다).

## branch-graph-harness.mjs — 브랜치 그래프 타일(`kind:"branches"`)

`dock-dots-harness.mjs` 스텁의 사본 (docs/log/2026-09-29-branch-graph.md). 그래프 · 바뀐 파일 답을 스텁으로 심고, 독 배지 클릭 ·
워크트리 줄 우클릭 · 팔레트 · 목록 ↑↓ · Enter · 접기 줄 펴기 · 파일 → 문서 타일 · 턴 끝 "새 변경 있음" · 원격 세션 없음을 몬다.

```bash
npx vite --port 1591 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9401 \
  --user-data-dir=%TEMP%/edge-aynx-branches --window-size=1400,900 http://localhost:1591/
PAGE_PORT=1591 node scripts/dev/branch-graph-harness.mjs outdir 9401   # branches-{dark,light,folds,narrow}.png
```

파일 줄을 그냥 누르면 diff 타일이 열린다(2026-10-05) — 문서 타일 단언은 **Ctrl+클릭**으로 한다.

## diff-tile-harness.mjs — diff 타일(`kind:"diff"`)

`branch-graph-harness.mjs` 스텁의 사본 (docs/log/2026-10-05-diff-tile.md). `git_diff_files` · `git_diff_file` 를 범위 · 경로마다
스텁으로 답하고, 독 "변경 보기" · 범위 단추 · 커밋 고르개 · 나란히(폭 1400/1000) · 좁은 모드(700 — 드롭다운 · `[` `]`) ·
5천 줄 · 이진 · 잘림 · 병합 커밋 · 그래프 입구(파일 · Ctrl+클릭 · ✎) · 원격 세션 없음을 몬다. 2단계: 가짜 로컬 세션의 AI 타일 둘
(`ESC[?2004h`)을 세워 줄 고르기 · `C` · 코멘트 · 받을 곳 · Ctrl+Shift+X 쓰기(괄호 붙여넣기 한 번 · Enter 없음) · [복사] 를 본다
(`diff-comments.png` · `diff-comments-split.png`).

```bash
node scripts/dev/run-harness.mjs diff-tile-harness.mjs <outdir> --size 1400x900   # diff-{dark,light,split,narrow}.png
```

## logos-icons-harness.mjs — logos 전체 아이콘 (늦게 받는 표 · 고르개 검색 · 저장 뒤 독 줄)

`hosts-tree-harness.mjs` 의 사본 (docs/log/2026-09-29-logos-full-icons.md). 이미 `svg:logos:mariadb-icon`
을 쓰는 호스트가 독에 있어 표(JSON 한 벌)를 **한 번** 받아 로고로 서는지, lab-01 편집 폼의 아이콘 칸이
빈 칸 = 큐레이션 36 · `mongodb` = logos 두 칸(정사각 표장이 첫 칸) · `a` = 200칸 + "N개 더" 인지,
저장이 `svg:logos:mongodb-icon` 을 싣고 독 줄이 그 로고로 서는지 본다. ⑥은 **lucide("기본" 칸)** — 색
`#e5484d` 인 nas-01 폼에서 [로고/기본] 스위치 · "기본에서 N개" 한 줄(이모지로 안 떨어짐) · 빈 칸 24 ·
`database` → `svg:lucide:database` · 미리보기와 독 줄의 획이 호스트 색(굵기 1.75) · 칸 기억.

```bash
npx vite --port 1430 --strictPort
"C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" --headless=new --remote-debugging-port=9231 --user-data-dir=%TEMP%/edge-aynx-logos --window-size=1100,800 http://localhost:1430/
PAGE_PORT=1430 node scripts/dev/logos-icons-harness.mjs outdir 9231
# logos-dock.png · logos-search.png · logos-more.png · logos-saved.png · lucide-featured.png · lucide-dock.png
```

- 표 요청은 **`?` 없는 주소만** 센다 — 개발 서버에서는 `?url` 가져오기(주소 한 줄짜리 모듈)도 같은
  파일 이름으로 네트워크 기록에 뜬다.
- 스텁의 `edit_host` 가 빠지면 제출이 `stub: edit_host` 로 멈추고 `set_host_meta` 까지 가지 않는다.

## rust-module-scc.mjs — Rust 모듈 의존 순환(SCC) 측정

`node scripts/dev/rust-module-scc.mjs [--edges]` — `src-tauri/src` 의 `crate::<모듈>` 간선(주석·`#[cfg(test)] mod` 제외)으로 가장 큰 강결합 요소의 크기와 구성원을 찍는다(층 나누기 리팩터의 진척 잣대).

## 워크스페이스 v2 스텁 (2026-10-02)

공용 주입 문자열은 `workspace-stub.mjs::WORKSPACE_STUB`다. `workspaces_load`는 v2, `workspaces_claim_writer`는 generation, `workspaces_apply`는 scope별 저장 변경/metadata/호스트 별칭 변경을 흉내 낸다. 개별 판은 `window.__workspaceSeed`로 초기 파일을 지정한다. `convo-harness`는 v2 파일을 sessionStorage에 보관해 다시 뜬 복원을 본다.

`workspaces-harness`는 별도 v2 스텁으로 프로젝트 소속/이동·aux·삭제를 검사한다. 워크스페이스는 **탭 줄 맨 앞 단추 + 목록**
(`[data-workspace-button]` · `[data-workspace-menu]` — 2026-10-07 · 10-13)에서 본다: 목록(제 스크롤 · 새 워크스페이스) · 줄 배지(`data-workspace-badge` —
실패 · aux 권한 대기 = `input` 우선 · 보조 창이 닫히면 빠짐) · 줄 우클릭 메뉴(편집 · 삭제) · F2 · 편집 뒤 포커스는 타일로 · 줄 끌기(삽입선 `.ws-row.drop-*`) ·
가로 상태바에서도 단추가 지금 이름 · 고른 아이콘 색. 옛 상태바 띠 · 채움 판(`.workspace-indicator`) 판정은 2026-11-21 에 걷었다. 판정은 모두 `=== true` 로 받는다.
`node scripts/dev/run-harness.mjs workspaces-harness.mjs <outdir>`.

## orch-in-tile-harness.mjs — 타일 안 스웜(채팅 타일 `/swarm` · 진행 칸 · 승인 카드)

```bash
node scripts/dev/run-harness.mjs orch-in-tile-harness.mjs <outdir> --size 1400x900
#   → s1-album-compose.png · s2-album-pane.png · s2-album-allows.png · s2-mode-menu.png · s2-perm-verify.png · s2-perm-verify-risk.png · s2-perm-verify-locked.png · s3-track.png · s4-done.png · s4-merge-agent-config.png ·
#     s5-back-to-chat.png · s6-handoff.png · s7-artists-seed.png ·
#     pane-s1-running.png · pane-s2-done-menu.png · pane-s4-limit.png · pane-s5-transport.png(목업 `output/mockups/pane-compact.html` 장면 1 · 2 · 4 · 5)
```

채팅 타일 스텁은 `chat-tile-kit.mjs` 것을 그대로 쓰고, 오케스트레이션 · 조정자 op(`producer_tile_album` · `orchestration_run` · `orchestration_snapshot` ·
`orchestration_worker_approval_decide` · `orchestration_album_set`/`_widen` · `orchestration_album_allow_remove` · `orchestration_merge_preview` · `orchestration_artists_seed` ·
`orchestration_pause`/`_resume`/`_stop` · `orchestration_release_hold` · `orchestration_reconcile_preview` · `orchestration_export` · `producer_chat_*`)만 이 하네스의 감싸개가 답한다
(`__TAURI_INTERNALS__` 를 대입 순간에 감싼다). 판정: `/` 메뉴의 swarm 줄 · 워커 0명이면 씨앗 · 실패 문구(글 · 타일 그대로) · 다시 보내기의 같은 clientId ·
멘션 칩 · 같은 자리 조정자(타일 열쇠 · 포커스 · `chat_tile_close` 없음) · 머리줄 표지 · 모드 칩 · 시작 알약 · 토스트 · 오른쪽 진행 칸(스웜 머리 꼴 · 칩 줄 · 작업 표 열 셋 · 리듬바 · 진행 칸의 턴) ·
작업 줄 바로 밑 승인 카드와 세 단추 · 진행 칸 머리(실행 중 · ❚❚ → ▶ · ■ 확인 창 · 종 → 그 작업) · 한도 까닭 상태 줄 · 보류 띠의 [조정](칸 안 조정 보기) · [보류 풀기] ·
[크게 보기] 없음 · 옛 오케스트레이션 탭 저장본 버림 · 진행 칸 ⋯ 세 항목(변경 보기 · 브랜치로 내보내기 · 스웜 버리기…) · [스웜 권한] 의 기억 허용 목록과 [지우기] · 모드 칩 넓힘(`_widen`) · 좁힘(`_set`) · [스웜 권한] 의 검증 칸(첫 검증 전 넣기 = 넓힘 + 위험 확인 · `next.verify` 에 해시 없음 · `verifyLocked` 뒤 읽기 전용 한 줄) · 칸 안 작업 보기 · 칸 닫기 · 다시 열기 · 알림의 카드 포커스 · 완료 [병합] · 병합 확인의 설정 파일 줄 ·
[채팅으로 돌아가기](`[conversation-in-use]` 문구 · resume + 저장소 폴더) · AI 터미널 타일 메뉴 [스웜으로 맡기기]를 진짜 마우스로 눌러 입력 칸 `/swarm ` 에서 멈춤 · 워커 0명 화면의 [기본 워커 만들기].
원격 창(REAUTH)은 보지 않는다 — 원격 창에서는 `/swarm` 이 숨는다.
오케스트레이션 탭([크게 보기])을 걷으며 그 탭의 하네스(`orch-tab-harness` · `orch-v3-*` · `orch-album-layout`)도 걷었다. 진행 칸 · 작업 보기 · 보류 · 머리 단추 판정은 이 판으로 옮겼다.

## dock-unified-harness.mjs — 통합 독 (상태바 알림 배지 · 아이콘 줄 · 실행 단추 3×2 · 칸 카드 · 가장자리 호버 · 하단 즐겨찾기 독)

`node scripts/dev/run-harness.mjs dock-unified-harness.mjs <outdir>` (2026-10-18 — 걷힌 `floating-status-harness` · `shell-menu-harness` ·
`notify-center-harness` · `status-chips-harness` 의 자리)

백엔드를 스텁한 실제 Svelte 화면에서 CDP 포인터와 키보드로 검증한다. 옛 저장 순서(걷힌 칸 id 가 든 `aynx:status-order`)를 심고 띄워
상태바에 칸이 하나도 없는지(독 입구도 걷힘), 셸 메뉴 · 알림 팝오버 · 설정 글리프가 없는지, 즐겨찾기가 비면 하단 독이 숨는지 본다. 즐겨찾기를 하나 더하면 아래 가운데 호버로 올라오고 즐겨찾기 칸만 담는지도 본다(10-18 실기 뒤). 가장자리 호버: 창 끝 16px 고정 띠(상태바 자리 · 모양 무관 — 창 끝 10px 은 열고 20px 은 아님 · 측정용 상자 없음) · 250ms 전에는 안 열림 · 머물면 알림 칸 · 커서를 떼도 안 닫힘 · Esc 뒤 띠에 머물면 다시 안 열림 ·
벗어났다 들어오면 열림 · 바깥 누르기로 닫힘 · 단추를 누른 채로는 안 열리고 놓고 머물면 열림. 독: 아이콘 줄 넷(글자 없음 · 오른쪽 위) ·
실행 단추(기본 셸 이름 · 정사각형) · 칸 넷 · 고른 칸 = 2px 밑줄만 · 칸 높이 · 알림 바닥 줄. 알림 배지(칸 · 상태바 — 종 글리프 없음) ·
[모두 읽음](끝남만 · 권한 물음은 남음) · 배지로 여닫기. ▾ 펼침(셸 전부 · 한 번에 하나 · AI ▾ 두 줄 · 첫 Esc 는 펼침만) · 셸 줄로 한 번만
열기(기본 셸 안 바뀜) · 기본 셸 칸. 칸 클릭 · ←/→ · Ctrl+Shift+J(호스트 칸) · 세션 요약 줄 → 세션 목록 · 설정 단추 → 설정 모달. 상태바 자리
(왼쪽 panel/flat · 위 · 아래 panel · 오른쪽 panel)마다 띠 자리 · 호버로 열기 · 독 쪽. 라이트/다크 캡처 한 장씩. 함께 도는 판:
`browser-shortcuts-checks` · `tooltip-checks` · `color-theme-checks`(이 셋의 실패 중 색 테마 두 줄 · 툴팁 키보드 포커스 한 줄은 10-18
기준 base 에서도 실패하던 것이다).

## survival/ — 생존·재부착 보장 표(설계 10절)를 행 하나씩 시험한다 (실제 개발 앱 · CDP 9222)

```bash
npx vite --port 1420 --strictPort                 # 먼저 — 하네스는 vite 를 띄우지 않는다
node scripts/dev/survival/run.mjs <행> [--repeat N] [--tiles N] [--case …] [--verbose] [--cdp 9222] [--exe <개발 exe>]
SURVIVAL_SSH_TMUX=<tmux 호스트 별칭> SURVIVAL_SSH_PLAIN=<일반 호스트 별칭> node scripts/dev/survival/run.mjs ssh-drop
```

- 대상은 **이 저장소의 개발 GUI**(`src-tauri/target/debug/aynx.exe` — `--exe`)뿐이다. GUI·서버 pid 는 실행 파일 경로(서버는
  `%APPDATA%\aynx-dev\server-bin\…` 그림자 사본)로 가린다 — 설치본(`Program Files`)·다른 워크트리 앱은 건드리지 않는다. GUI 가
  떠 있지 않으면 `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` 로 하네스가 띄운다(`tauri dev` 아래가 아니라
  exe 직접 — GUI kill·재실행 행이 `tauri dev` 를 끝내지 않게). **서버 코드를 고쳤으면** 서버가 옛 그림자에서 돌고 있으니 [다시 시작]
  (`session_server_restart`)으로 새 서버를 띄운 뒤 잰다(판이 같으면 GUI 는 옛 서버를 그대로 쓴다).
- 결과는 **JSON 한 줄**(`verdict`: `pass`·`fail`·`n/a` + 측정값). 끝나면 하네스 Edge(이 하네스는 하나도 띄우지 않는다)와 고아 셸(개발
  셸 통합 스크립트를 명령줄에 품은 부모 없는 셸)을 세고 0 이 아니면 `fail`. 실패·예외로 빠져도 연 탭은 닫는다(타일 닫기 = 세션 종료).
- 공통 부품(`lib.mjs`): 번호 루프 셸(로컬 pwsh `1..N | % { "n=$_" … }` 자체 종료 · 원격 bash `for`) · 화면 직렬화(`tear.snapshotPane`)의
  번호 연속 검사(누락·중복) · 셸 pid 비교 · 서버 핸들·작업 집합(`Get-Process`) · 볼트 가림막 걷기(`unveil` — 마스터 없는 볼트만,
  마스터면 `SURVIVAL_VAULT_MASTER`). 페이지 도우미는 `window.__sv`(vite 경로 import — 앱과 같은 모듈 인스턴스).

| 행 | 하는 일 · 판정 |
| --- | --- |
| `f5` | 번호 루프 중 `Page.reload` × N → 번호 누락·중복 0 · 셸 pid 그대로 · 서버 핸들 ±16 |
| `webview-crash` | 이 GUI 의 `msedgewebview2 --type=renderer` kill → 앱이 다시 읽고(`webview_crash.rs`) 다시 붙는다(체크포인트+링) |
| `gui-close` | `CloseMainWindow`(사람의 X) → 트레이 · 셸·서버 그대로 → 재실행(single-instance 가 주 창을 연다) → 연속 |
| `gui-kill` | `Stop-Process` GUI → 셸·서버 그대로 → 재실행 → 연속 · 핸들 ±16 |
| `gui-relaunch` | `--tiles 16`(≤2s) · `--tiles 64`(≤5s): 재실행 → 마지막 타일이 **새 번호**를 그릴 때까지(`liveMs`) · 갈래 `phases` |
| `server-shutdown` · `server-kill` | [다시 시작] · 서버 TerminateProcess → 옛 셸 0 · "세션 서버가 멈췄습니다" ≤2s · Enter 로 새 셸 · autorun 재실행 0 |
| `stale-lease` | F5 뒤 옛 임대로 write·resize → `[stale-lease]` · 옛 ACK 무해 · 붙은 세션에 둘째 attach 거절(출력은 계속 흐른다) |
| `race` | `session-server` 10개 동시 × 10 → 서버 1 · GUI 3개 동시 × 3 → GUI 1·서버 1·페이지 섬(개발 앱 세션은 끝난다) |
| `memory` | 떨어진 세션 64개(링 가득) → 서버 작업 집합 증가 ≤ Σ(링 256 KiB + 체크포인트) |
| `vault-zero` | 시험 HTTP MCP 서버 + 볼트 헤더 → 프록시 URL 200 → GUI kill 503(티켓 정지) → 재실행·해제 뒤 같은 URL 200. 스스로 치운다 |
| `ssh-drop` | 원격에서 이 연결의 sshd `kill -9` → 끊김 표시 · Enter 재접속 · tmux 호스트는 루프가 이어진다. 방화벽·절전은 손 절차(`ssh.mjs` 머리말) |
| `boundary` | `--case c1a,c1b,c2,c3,c4,c5`(기본 전부): 링 경계 깨진 글자 · 체크포인트 오프셋 · 대체 화면(vim) · resize 중 재부착(대조군 포함) · 재생 억제(OSC 9/52·BEL·DSR) · 유실 바이트 = 배너 |

실측 기록은 노트 저장소 `docs/verification/2026-10-10-survival-matrix.md`.
