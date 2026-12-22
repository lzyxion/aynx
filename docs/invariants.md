# 보안 제약 (불변 — 사용자 명시)

[`AGENTS.md`](../AGENTS.md) 의 "보안 제약" 한 줄 요약의 전문이다. 요약과 어긋나면 여기 문장이 기준이다.
이 절들은 사용자가 명시한 불변이다 — 바꾸려면 사용자 결정이 필요하다.

<a id="inv-1"></a>
## 1. Aynx 세션 서버의 MCP 등록 범위

- **Aynx 세션 서버는 CLI 전역에 등록하지 않는다 — Aynx 가 띄우는 로컬 AI 타일(터미널 · 채팅 모양) · 원격 채팅 타일 · 원격 AI 터미널(Claude · Codex — [전문 11](#inv-11))과 감싸개가 있는 로컬 셸 타일(PowerShell · Git Bash · 셸 통합 켬 — 그 셸에서 친 `claude` · `codex`)에만 실리고 MCP 토큰은 사용자 CLI 설정 파일에 없다** — 로컬 AI 타일 가운데 **agy(Antigravity)의 터미널 모양에는 MCP 를 싣지 않는다**(agy 의 MCP 설정이 전역 · 프로젝트 파일뿐이라 세션 한정 수단이 없다 · `agent_args::mcp_agent`) · **agy 채팅 모양에는 세션 서버와 사람이 고른 외부 MCP 를 ACP 세션 열기 줄(`session/new` · `session/resume` 의 `mcpServers`)로 싣는다**(세션 서버의 토큰 자리는 전문 9 · 판정은 Claude · Codex 와 같은 `[ai] mcp_sessions_enabled` · `mcp_sessions_agents` 이고 능력만 `agent_args::chat_mcp_agent` — `agent_mcp::chat_tile_pref_on` · 외부 MCP 는 Claude · Codex 채팅 타일과 같은 고르기 · 준비 — 대상 판정은 채팅 타일 능력 `agent_args::chat_mcp_agent` 이고 티켓이 남는 자리는 전문 3) → [docs/log/2026-10-03-mcp-sessions-inject.md](log/2026-10-03-mcp-sessions-inject.md) · [docs/log/2026-10-26-agent-enable.md](log/2026-10-26-agent-enable.md).

<a id="inv-2"></a>
## 2. 볼트와 비밀

- 비밀번호·키 암호구는 **사용자가 켠 볼트에만** 저장한다 (옵트인 — 켜지 않으면 예전 그대로
  한 번 쓰고 버리고 다음 접속에 다시 묻는다 · 예외 하나: DB 비밀번호는 그 연결의 사람 쿼리 타일이 붙어 있는 동안 세션 서버
  메모리에 빌려 둔다 — 아래 DB 절). 볼트는 OS 저장소가 아니라 **자체 파일
  하나**(`vault.bin`, 통째로 암호화)이고 마스터 암호는 **선택**이다 — 걸지 않으면 "이 PC 의
  내 계정으로 로그인한 사람은 볼 수 있다" 를 화면이 그대로 밝힌다. **가림막이 걸리면 볼트도
  잠기고, 가림막을 걷는 것이 곧 볼트를 여는 것이다**(마스터 없으면 Enter). **보는 창이 0개여도 잠긴다**(마지막 창 파괴·GUI 종료/kill —
  이때 HTTP MCP 티켓은 폐기가 아니라 정지, 가림막을 걷으면 같은 티켓으로 복구 — 결정 · 예외: 사람 쿼리 타일이 붙어 있는 동안 그 타일이
  인증한 DB 비밀번호는 세션 서버 메모리에서 AI 연결이 쓴다 — 볼트 잠김과 무관, SSH 의 열린 세션과 같은 등급 · 사용자 결정 · 아래 DB 절). **마스터를 걸었으면 앱을 다시 켤 때(메인 창 부팅에
  볼트가 잠겨 있으면 — 세션 서버가 새로 뜬 날 포함) 무조건 가림막이 선다** · **가림막은 메인 PC 창 전체에 하나처럼 서고 걷힌다**(원격 웹 창 제외) — 건너뛰는 길은 없고, 마스터를 잊으면 `vault.bin` 을 손으로 지운다(앱 안에
  지우는 길을 두지 않는다 — [docs/log/2026-10-28-lock-screens.md](log/2026-10-28-lock-screens.md)) — 자물쇠를 그린
  가림막 자신이 그 관문이고, 다른 키·클릭으로는 걷히지 않는다. 시계는 프라이버시의 무입력
  자동 잠금 하나뿐이고 볼트 쪽 자동 잠금 칸은 없다. 볼트 **밖**(설정 파일·
  로그·`Debug`·MCP)에는 한 글자도 남기지 않고, **볼트 값은 세션 서버 프로세스 밖으로 나가지 않는다**(GUI 는 상태·종류·대상·참조만 — SSH 인증·헤드리스는 서버 프로세스에서 직접 읽고 **값을 돌려주는 op 는 없다**)
  (프런트가 받는 것은 `has_*`·`list` 의 종류와 대상뿐). 개인키 파일 자체는 저장하지 않고
  접속 순간 읽어 서명한 뒤 버린다(에이전트 우선 · `IdentityFile` 은 그다음).
  **헤드리스 위임은 기본적으로 볼트를 쓰지 않고, 호스트별 위임 '볼트의 키 암호구
  사용'(`vault_passphrase`)을 켠 호스트에서만** 그 키의 암호구를 볼트에서 꺼내 쓴다
  (비밀번호는 여전히 아니고, 볼트가 잠겨 있으면 그 접속은 아예 서지 않는다).
  **위임의 편집은 호스트 폼 · 타일 AI 권한 팝오버 · 설정 가져오기(사람이 미리 보기에서 확정) — 모두 Tauri 명령뿐이고 MCP 에는 위임·권한을 바꾸는 도구가 없다**(오케스트레이션 조율 도구는 Run 장부만 바꾼다 · 설정 가져오기는 기본이 파일 값 그대로이고 [Off 로 들이기]를 고를 수 있으며, 위임 블록의 신원 스냅샷을 그대로 옮겨 이 PC 의 대상이 다르면 저절로 꺼진다 — `settings_transfer` · 원격 창에서는 막힘 → [docs/log/2026-11-17-settings-transfer.md](log/2026-11-17-settings-transfer.md)).
  **Run(스웜)은 사람이 로컬 채팅 타일에서 `/swarm <목표> [@워커…]` 를 보내는 Tauri 명령 `producer_tile_album` 하나로만 열린다**(2026-12-13 —
  원격 창에서도 메인 PC의 Claude · Codex · agy 채팅 타일은 REAUTH 뒤에 연다. GUI가 재확인한 요청만 거울 수신 채널로 주 창에 넘긴다.
  주 창이 잠겼거나 해당 타일이 없으면 시작하지 않는다. 주 창이 시작과 배치 · 종료 뒤 채팅 복귀를 맡는다. 일반 `mirror_request`(ALLOW)로는 시작할 수 없다.
  SSH 채팅 타일 · 계획 모드 · 읽기 전용 모드에서는 열리지 않는다 · 로컬 agy 채팅 타일은 연다(칩 `default` → ask · `acceptEdits` → edits · `auto` → auto ·
  `plan` 은 `plan-mode` 거절 · 조정자는 아래 [전문 4](#inv-4) 의 agy 조정자) · 서버는 `/swarm` 글을 보지 않고 목표 · 멘션 이름만 받는다).
  구성은 사람 화면 없이 서버가 사람의 선택으로 짓는다(`orchestration/album_tile.rs`) — 멤버 = 사람이 멘션한 아티스트(없으면 같은 저장소 지난번 멤버) ·
  앨범 모드 = 그 타일의 권한 모드 칩(사람이 고른 값 · 없으면 CLI 가 알린 값 · 모르면 가장 좁은 ask — bypass · Codex 전체 접근은 잇지 않고 edits) · 외부 MCP = 그 타일에 사람이 고른 서버 · 수락 규칙 · 검증 · 한도 · 깨움 상한 = 같은 저장소 지난번 값(처음이면 검증 없음 · 기본 한도).
  **위험 칸(멤버 Full · 검증 자동 실행 · 프로듀서 작업안 도구 · 자동 병합)은 늘 꺼진 채 시작하고 허용 명령은 빈 목록이다** — 켜는 길은 [앨범 권한]의 위험 확인뿐이다.
  허용 명령을 넣는 화면은 없다(사용자 Allow 규칙과 앨범 기억 허용이 대신한다 · [앨범 권한] 이 바꾸기를 보내면 빈 목록으로 좁아진다).
  띄운 프로듀서 세대와 Run · 조정자 묶음 · 귀속을 한 잠금에서 확정한다(첫 말 = 목표 · 전송 실패는 `sent:false` — 앨범은 남고 사람이 다시 보낸다) →
  [docs/log/2026-12-13-orchestration-in-tile.md](log/2026-12-13-orchestration-in-tile.md) 5.1 · 5.3.
  **범위는 사람만 정한다 — AI · MCP 에는 앨범을 열거나 구성을 넓힐 길이 없다**(시험 `album_opens_only_from_human_op` · `start_run_is_gone` ·
  `album_config_has_no_mcp_writer` · `run_without_album_is_inert` · `tile_album_order_in_source`). **앨범 구성을 바꾸는 길은 사람의 Tauri `orchestration_album_widen` ·
  `_set` 둘뿐이고, 화면은 [앨범 권한]과 프로듀서 타일 머리줄의 모드 칩 메뉴(앨범 모드)다**(서버가 구성 · 검증 · 한도의 넓힘을 판정 · `_set` 은 넓힘을 거절, 시험 `album_set_rejects_widening` ·
  원격 창은 넓힘만 REAUTH · 턴 권한은 다음 턴부터 지금 rev).
  실행 중 · 일시정지 중인 스웜의 동시 워커 · 총 워커 · 검토 수 · 조율 시간 · 턴 시한 변경도 이 두 명령만 받는다.
  조정자 · MCP · 메신저로 바꿀 수 없다. 한도 변경은 서버가 현재 값과 비교하고 감사에 남긴다. 앨범 기억 허용(작업자 승인 카드의 [이 앨범 동안 허용])은 사람의 결정 op 로만 더해지고 지우기는 사람 op
  `orchestration_album_allow_remove`(좁힘 · 원격 ALLOW) 하나다([전문 4](#inv-4)).
  **아티스트는 권한 없는 프로필**(이름 · 아이콘 · CLI · 종류 · 모델 · 강도 · 지침 — `orchestration-artists.toml` · 시험 `artist_has_no_permission`)이고,
  편집은 Tauri `orchestration_artist_set` · `_remove` 와 아티스트가 0명일 때 설치된 CLI 로 기본 둘을 만드는 `orchestration_artists_seed` 뿐(원격 ALLOW · 산 앨범의 멤버는 삭제 거절).
  MCP 에는 구성 · 아티스트 쓰기 도구가 없다 →
  [docs/log/2026-10-30-orchestration-album-first.md](log/2026-10-30-orchestration-album-first.md) 2절 · 3절 · 6절.
  **조정자가 `spawn_worker` 로 정한 임시 역할은 그 Run 의 Attempt 에만 둔다**(2026-12-15 사용자 결정) —
  앨범 멤버로 더하지 않고 `orchestration-artists.toml` 에 쓰지 않는다. 권한은 사람이 정한 앨범 범위 안에서만 받는다([전문 4](#inv-4)).
  **쓰기형 워커의 작업 폴더는 조정자가 `spawn_worker` 의 `workspace` 로 매번 정한다**(`isolated` 기본 · `shared` 는 그 스웜 전용).
  화면 설정은 없고, 폴더를 공유해도 사람이 정한 권한 · 한도와 승인 절차는 그대로다. 워커와 조정자는 `main` 을 직접 수정하지 않는다([전문 4](#inv-4)).
  **원격 세션의 AI 권한은 호스트 하나**(Off · Read · Ask · Auto · YOLO = 끔 · 읽기 · 승인 후 실행 · 허용 목록 자동 · 무엇이든 자동 — 이름은 모든 언어에서 이 영어 낱말 — 사람이 연 타일과
  헤드리스에 똑같이), **로컬 터미널(셸 · AI CLI)은 항상 읽기 가능**(2026-12-16 사용자 결정 · 창이 떨어져도 거울 유지 · 작업안 대상과 자동 실행 · 모두 승인에서 제외), 호스트 목록에 없는 원격 타일은 끔 →
  [docs/log/2026-10-07-ai-permission-unify.md](log/2026-10-07-ai-permission-unify.md) ·
  [docs/log/2026-09-19-vault.md](log/2026-09-19-vault.md) ·
  [docs/log/2026-09-19-identity-file-auth.md](log/2026-09-19-identity-file-auth.md) ·
  [docs/log/2026-09-21-fleet-delegation-ui.md](log/2026-09-21-fleet-delegation-ui.md) ·
  [docs/log/2026-09-22-delegation-vault-passphrase.md](log/2026-09-22-delegation-vault-passphrase.md).
- **예외 — Aynx Android 앱은 마스터 암호를 그 폰에 둘 수 있다**(2026-12-08 · 사용자 결정 · 기본 꺼짐 · 사람이 잠금 해제 쪽에서 켠다). Android Keystore 의 생체 인증 전용 키(등록된 생체 정보가 바뀌면 무효)로 감싼 암호문만 앱 전용 저장소에 두고(백업 제외), 생체 인증을 통과한 그때만 풀어 **저장할 때의 그 관문 주소**의 잠금 해제 · 재확인에 사람 대신 넣는다. **관문에 새 인증 길은 없다** — 서버가 받는 것은 여전히 마스터 암호다. 그 폰에서는 "마스터 암호 또는 그 폰의 생체 인증" 이 된다. 관문 주소를 바꾸거나 저장된 암호가 틀리거나 사람이 끄면 지운다(`android/` 의 `SavedUnlock`).

<a id="inv-3"></a>
## 3. 외부 MCP 서버 환경변수(예외)

- **예외 하나 — 외부 MCP 서버 환경변수(볼트 `mcp_env`).** stdio 서버는 평문 환경변수가 있어야 돌기
  때문에, 이 값만은 볼트가 **열려 있는 동안** **세션 서버의** 루프백 실행 브로커가 `aynx mcp-run` 도우미(별도
  프로세스)를 거쳐 그 서버 자식 환경에 평문으로 넘긴다. 브로커는 64자 실행 티켓만 확인하고 상대
  프로세스는 확인하지 않는다. 티켓은 Claude `--mcp-config` 파일·Codex `-c` 인자(셸 첫 입력 → 스크롤백·
  셸 히스토리 · 감싸개가 있는 로컬 셸 타일은 그 타일의 장식 파일) · agy 채팅 타일 · 사이드 채팅의 대화 DB(`~/.gemini/antigravity-cli/conversations/<대화 id>.db` —
  세션 열기 줄의 `mcpServers` 를 agy 가 그대로 남긴다 · 도우미 인자 · 프록시 URL)에 남고 설정을 바꾸거나 세션 서버가 끝날 때까지(GUI 를 꺼도 산다) 다시 쓸 수 있다 — 그러니 **이 값은 같은 사용자 계정의
  프로세스, 그 타일(로컬 AI 타일 · 감싸개가 있는 로컬 셸 타일 전부)의 AI 에이전트 자신을 포함해, 에게 노출된다고 본다**(마스터 암호는 볼트를 여는
  순간만 지킨다). 알고 받은 한계(사용자 결정): 평문 `.mcp.json` 과 같은 등급이고, 디스크·
  설정 파일·프런트·MCP RPC 에는 여전히 값이 없다. 볼트가 잠기면 브로커도 값을 내주지 않는다 →
  [docs/log/2026-10-03-mcp-scopes-env.md](log/2026-10-03-mcp-scopes-env.md).
  HTTP 헤더 값은 세션 서버 안 프록시가 붙여 Aynx 프로세스(GUI·세션 서버) 밖의 CLI·도우미로 나가지 않는다 →
  [docs/log/2026-10-04-mcp-http-header-proxy.md](log/2026-10-04-mcp-http-header-proxy.md).
  **Codex 쓰기형 작업자도 사람이 앨범에 고른 외부 MCP 서버(`album.external_mcp`)를 받는다**(2026-12-15 사용자 결정) — Claude 쓰기형 · 채팅 타일과
  같은 `external_mcp` 로 준비한다(stdio 는 실행 브로커 · HTTP 는 헤더 프록시). 작업자도 위의 같은 계정 노출 · 볼트 잠금 · 비밀 값 제한을 그대로 받는다.
  채팅 모양 AI 타일의 MCP 상태 보기는 이름 · 상태 · 인증 낱말 · 도구 수 · "Aynx 가 더함" 표만 싣는다 — CLI 답에 든 브로커 티켓 · 환경 · 머리글 · URL ·
  명령 · 오류 글은 어댑터가 열지 않고 사건 · 스냅숏 · 로그 어디에도 남기지 않는다.
  사람이 연 모델 메뉴의 설정 읽기(Claude `get_settings`)도 실효 모델 · 강도 낱말만 꺼낸다 — 답에 함께 오는 사용자 CLI 설정(환경 값 · 훅 명령 등)과
  오류 글은 어댑터가 열지 않고 사건 · 스냅숏 · 로그 어디에도 남기지 않는다.
- **에이전트는 외부 MCP 서버 등록을 요청만 한다**(2026-12-14 사용자 결정). MCP 도구 `request_mcp_server` 는 서버 메모리의 요청 표에 넣을 뿐이고,
  카드는 **인증한 호출자의 타일**(AI 터미널 · 채팅 타일 — 출처는 인자로 받지 않는다)에만 선다 · 전역 토큰 · 사이드 채팅 · 오케스트레이션 역할 · SSH 터미널
  타일(외부 서버는 이 PC 의 에이전트에만 실린다)은 요청할 수 없다. **등록은 사람이 그 카드에서 누른 [등록]뿐**(Tauri `mcp_request_take` → 볼트 `vault_store_mcp_env` → `save_settings` — 설정 화면에서 손으로
  더한 것과 같은 길 · MCP 에는 받아들이는 길이 없다 · 자동 승인 · 메신저 다리 밖). 요청에는 환경변수 · 머리글의 **이름만** 실리고 값은 카드에서 사람이
  넣는다(값이 MCP RPC 를 지나지 않는다). 등록한 서버는 그 뒤 띄우는 에이전트부터 실린다 → `src-tauri/src/mcp_requests.rs`.

<a id="inv-4"></a>
## 4. 위임 범위 안에서만 실행

- **앱은 사용자가 명시적으로 위임한 범위 안에서만 실행한다** (규모에서 매
  쓰기의 실시간 감독은 불가능하다). 위임의 형식은 둘: (a) 그 자리 사람 승인, (b) 사전 정책
  (자동 승인)이되 **범위·한도가 명시된** 것(호스트 · DB 연결의 **YOLO** 는 범위 = 그 호스트 · 그 연결 전부 — 명령 정책 · 빈도 한도 없이,
  caps · 전체 스위치 · 감사는 그대로 → [docs/log/2026-10-23-approve-all.md](log/2026-10-23-approve-all.md)). 지켜지는 것: 원시 `send_command` 는 만들지 않는다(서버 op `ssh_exec` 도 아니다 —
  대상은 서버 표의 세션 id, 호출자는 GUI Rust 고정 조립 함수뿐, 프런트·MCP 명령 없음을 시험이 지킨다). 방의 전송 제안은 아래의 로컬 AI 타일 전용 경로로만 보낸다.
  **AI 자유 글과 실행 입력의 경계 — AI가 작성한 자유 글을 새 작업 지시로 실행 재료에 싣는 앱 경로는 오케스트레이션 작업자·검토자의 헤드리스 턴과 사람이 승인하거나 위임한 방의 타일 전송뿐이다. 프로듀서 채팅에는 사람이 제출한 입력 외에 서버가 Run 장부에서 제한된 타입으로 만든 깨움 메시지만 새 사용자 턴으로 넣을 수 있다. MCP 결과·작업자 대화·보고·판정 본문을 그대로 채팅 입력으로 전달하는 경로는 두지 않는다**(사이드 채팅 stdin 은 사람 문자열 또는 아래 방의 고정 안내 — 아래 ③ · 프로듀서 채팅 — 아래 ④ · 채팅 모양 AI 타일 — 아래 ⑤ ·
채팅 타일에서 턴 중에 사람이 보낸 글을 세션 서버가 쥐었다가 그 턴이 끝난 뒤 넘기는 것 · CLI 가 받지 않은 글을 다시 넘기는 것도 그 사람 글 그대로 한 번이다 — 서버가 글을 짓지 않는다).
  **사이드 채팅 방** — 사람이 보낸 글과 캐릭터의 마지막 답은 그 방 보드에만 공유한다. 멘션 · 자동 토론은 방마다 사람이 보낸 글에서 시작해 최대 12턴까지 이어진다.
  멤버의 입력에는 서버가 예약한 방 id · 보드 순번 · 사유로 지은 고정 안내만 싣는다. 방 본문은 `read_room` 으로 읽는다. 방은 서버가 인증한 채팅 토큰의 귀속으로만 정하고
  일반 사이드 채팅은 `not-in-room` 이다. CLI 대화 파일 · 도구 출력 · 권한 카드는 보드에 싣지 않는다. 방 도구로 권한 요청이나 작업안을 승인할 수 없다.
  방은 캐릭터마다 이어 쓸 CLI 대화 id 하나를 자기 폴더의 `sessions.json` 에 저장한다(2026-12-19 사용자 결정). 그 방의 그 캐릭터만 잇고, id 는 방 정보 · 화면 · MCP · 로그로 나가지 않는다. 방을 지우면 함께 지운다.
  **방의 타일 전송**(2026-12-16 사용자 결정) — 멤버는 `propose_tile_dispatch` 로 연결 없이 열린 로컬 채팅 타일과 로컬 AI 터미널에 제안할 수 있다.
  방마다 종류와 타일 id 로 구분한 개별 설정과 SSH 연결을 합쳐 최대 8개 저장한다. 열린 로컬 타일의 수는 이 한도에 들지 않는다.
  명시적 연결을 새로 만들면 완료 요약 켬 · 자동 전송 끔이다. 로컬 개별 설정을 처음 저장할 때 요약은 방 기본값, 자동 전송은 끔에서 시작한다.
  기존 설정은 연결 목록을 다시 저장해도 유지하고, 초기화하면 위임이 사라진다. 설정 없는 로컬 타일의 제안은 항상 대기 카드로 남는다.
  실제 전송은 사람이 카드에서 한 번 보냄(수정 가능)을 고르거나 그 방의 그 타일에 미리 자동 전송을 위임한 경우뿐이다. 거절 · 전송한 카드에는 다시 답할 수 없다. 전송 전에 대기를 걷고 중단으로 결과가 불명확하면 `[dispatch-unconfirmed]` 로 남긴다.
  서버는 1–8192자 글만 받고 제어 문자(줄바꿈 LF · 탭 제외)를 거절한다. 채팅은 `assistant_send` → `send_text` 로 쉬는 로컬 대화에만 보낸다.
  다리와 같은 문지기(권한 대기 · 백그라운드 에이전트 · 목표 진행 · 되감기 없음)를 거치며 첨부 · 스킬 · 슬래시 명령 · 권한 답은 없다.
  터미널은 `dispatch_ai_terminal` 에서 살아 있는 로컬 PTY · 마지막 신호 `stop` · 다리의 입력 문지기를 확인한다. 한 `stop` 에 방 전송은 한 번만 허용하며 괄호 붙여넣기와 Enter 직전에 같은 세션 회차와 신호 순번을 다시 본다.
  SSH · 신호 없는 셸 · 원격 채팅 타일은 전송 대상에서 빠진다. 메신저와 방의 위임은 서로 권한을 주지 않는다.
  **완료 요약** — 로컬 타일의 완료 · 실패 때 요약을 켠 방에 시스템 표지를 남긴다. 방 기본값(`auto_summarize_local`)은 꺼짐이다.
  개별 설정(`auto_summarize`)은 꺼짐도 방 기본값보다 우선한다. 표지를 남길 때와 대기 중인 깨움을 보낼 때 모두 확인한다. 첫 멤버의 입력에는 서버가 예약한
  `[aynx-tile-done …]` 안내(방 id · 순번 · 타일 id · 종류 · 결과와 고정 지시)만 싣는다. 이름 · 출력 · 제안 본문은 싣지 않는다.
  요약 턴은 멘션이나 자동 토론을 이어 가지 않는다.
  **실행 권한**(2026-12-16 사용자 결정) — 모든 언어에서 Read Only · Ask · Edits · Auto · Full Access 중 해당 CLI에서 지원하는 단계만 표시한다. Plan은 작업 모드다.
  설정 › AI의 사이드 채팅 기본값은 Ask(`manual`) 또는 Auto(`auto`)다. 새 일반 채팅은 처음 열 때만 복사하고 이후에는 채팅마다 따로 저장한다.
  방은 `rooms.json`의 `permMode`가 없거나 null이면 기본값을 따르고, 명시한 경우 그 방의 값이 우선한다. 기본값을 바꾸면 상속 중인 방의 모든 멤버에게 즉시 적용한다.
  CLI 작업 폴더 밖 `sidechat/.perm/`에 기본값은 `_default.json`(없을 때만 옛 `_last.json`, 둘 다 없으면 Ask), 방별 허용 종류는 `room-<방 id>.json`에 저장한다.
  [이 방에서 허용]은 그 방의 모든 멤버에게 적용되고 앱 · 프로세스를 다시 시작해도 남는다. [연결]에서 종류별로 해제할 수 있고 방을 삭제하면 함께 지운다.
  Auto 전환과 허용 추가는 조건에 맞는 대기 카드에도 즉시 적용한다. **타일 전송은 별개다.** 방 권한 · 허용 목록으로 `autoDispatch`를 바꾸거나 전송 카드를 승인할 수 없다.
  **사이드 채팅의 권한 답** — stdin으로 가는 권한 답은 사람의 그 자리 결정, 또는 **채팅이나 방에 적용되는 모드(Ask · Auto)와 허용 목록**에 따라 세션 서버가 대신 낸
  **허용**이다. 모드 · 목록을 바꾸는 길은 사람의 Tauri 명령(→ 세션 서버 op — 원격 창은 같은 문)뿐이고 MCP · 채팅
  토큰 · 타일 토큰 · AI 가 쓴 글에는 없다 · 허용 목록의 종류는 서버가 그 기다리는 요청에서 읽는다(프런트가 보낸 글자를 믿지 않는다). 대신 답하는 것은 카드가 되는
  네 종류(채팅 폴더 밖 읽기 · 파일 바꾸기 · 샌드박스 밖 명령 · 실은 외부 MCP 서버의 도구)뿐이고 대화형 도구 · 그 밖의 서버 요청은 Auto 여도 거절이며, CLI 쪽
  제한(Claude `--tools` 다섯 · Codex `read-only` 샌드박스 + `on-request`)은 그대로다 — Auto 는 범위를 넓히지 않고 사람이 그 채팅에 위임한 사전 정책이다(범위 = 그 채팅의
  그 네 종류). **예외 — agy(Antigravity) 사이드 채팅**(2026-12-02 사용자 결정): (가) agy 에는 CLI 쪽 도구 제한 · 샌드박스가 없다 — 띄울 때 agy 의 모드를
  `default` 로 고정하는 것이 전부다(세우지 못하면 띄우지 않는다). (나) 서버(세션 서버 안 고정 규칙 층 `side_chat::agy_side`)가 모드와 무관하게 카드 없이 내는 답은
  **고정 허용**(그 세션 열기 줄에 실제로 실은 Aynx 세션 서버의 세션 읽기 일곱과 방 도구 넷 — 연결된 타일과 자기 방만 · `by: fixed`)과 **고정 거절**(싣지 않은 MCP 서버의 도구 ·
  실은 Aynx 서버의 고정 목록 밖 도구 · 파일 읽기/검색(`read` · `search`) 밖의 비-MCP 도구 — 알림 `denied-by-policy` · **Auto 여도 거절**)이다. (다) 카드가 되는 것은 채팅 폴더 밖 읽기/검색(`read` · `search`) · 셸 명령 · 파일 편집 · 사람이
  사이드 채팅에 고른 외부 MCP 서버의 도구 넷이고, 그 넷에는 Claude · Codex 와 같은 **사람이 그 채팅에 정한 모드 · 허용 목록**(같은 저장 · 같은 op · 종류 `outsideRead` · `command` ·
  `fileChange` · `mcp:<서버>`)이 적용된다(2026-12-02 사용자 결정). agy 에는 CLI 쪽 제한이 없어 위의 "Auto 는 범위를 넓히지 않는다" 가 성립하지 않는다 — **agy 채팅의
  Auto 는 그 채팅의 모든 폴더 밖 읽기/검색 · 셸 명령 · 파일 편집 · 고른 외부 MCP 도구를 묻지 않고 허용한다.** (라) 사용자 자신의 agy 설정(훅 · 규칙 파일 · 자체 MCP 서버)과 그 폴더의 `.agents/` 류 프로젝트 설정은 agy 가 그대로
  싣는다. 권한 규칙 · 신뢰 폴더는 판에 따라 다르다 — 1.5.22 녹화에서는 신뢰한 폴더(채팅 폴더 `%APPDATA%\aynx\sidechat\…` 를 포함하는 폴더)의 편집을 `default` 여도 묻지 않았고,
  1.5.30 ACP 실측에서는 CLI `settings.json` 의 권한 규칙 · 신뢰 폴더는 효과가 없었고 공유 `~/.gemini/config/config.json` 의 `globalPermissionGrants` 허용은 묻지 않고 실행됐다
  (agy 의 원격 플래그로 바뀔 수 있다 → [docs/log/2026-12-13-orchestration-in-tile.md](log/2026-12-13-orchestration-in-tile.md) 5.9 · 11.1). 알고 받은 한계.
  **agy 조정자**(로컬 agy 채팅 타일의 `/swarm` · 2026-12-13): 서버가 조정자마다 앱 데이터 아래 빈 자리(`.run/<채팅>.agy` — 최소 `.git` 표지 · 앱 에이전트
  `.agents/agents/<난수 꼬리 이름>/agent.md` — `tools: [read_file]` · `subagent: false` · `inheritCustomizations: false` · `inheritMcp: false`)를 짓고 그 자리를 cwd 로
  `agy acp --process-per-session --agent <이름> --log-file <그 자리>` 를 띄운다(모드 `default` · 프로세스마다 `--agent`). 이름이 틀리면 agy 는 오류 없이 기본 에이전트로 떨어지므로
  **앱 에이전트가 잡혔다는 확인 없이는 프로듀서를 세우지 않는다**(fail-closed `agy-agent-not-applied` — 첫 말 전에 `available_commands_update` 가 기본 에이전트에만 있는 명령을
  하나도 싣지 않아야 하고 · 그 프로세스 로그에 떨어짐 줄이 없어야 한다 · 로그는 보낼 때마다 다시 본다 · `side_chat::agy` · `server/producer/agy.rs`). 권한 요청은 사람 카드 없이 고정
  규칙으로 답한다(`side_chat::agy_producer`) — 허용 = 실은 Aynx 프로듀서 서버(난수 꼬리 이름)의 미리 허용 도구 · 앨범 저장소 안 읽기, 거절 = 그 밖의 MCP(사용자 MCP 포함 ·
  MCP 판별은 `call_mcp_tool` 이름 하나) · 셸 명령 · 파일 편집 · `run_workflow` · 그 밖의 도구, 사람 카드 = 저장소 밖 읽기 · Aynx DB 읽기 도구(Claude 프로듀서와 같은 둘).
  그 자리의 로그(앱이 준 `agy-<세대>.log` 와 agy 가 그 이름 뒤에 `.<pid>` 를 붙여 쓰는 worker 로그 — 계정 이메일 · cwd 가 든다)는 프로세스가 끝나면 지우고, 그 자리 째로는 앨범이 끝나 프로세스가 닫힐 때 · 채팅이 표에서 떠날 때 · 서버 시작 쓸기에서 지운다.
  agy 는 거절하면 그 턴을 끝낸다 — 지침이 "Aynx 도구만" 을 말한다. 사용자 훅 · 작업 공간 MCP 는 에이전트 선언에서 빠지지만 **사용자 MCP 는 뜨고(호출은 거절) 공유
  `config.json` 의 grant 는 남는다** — 편집 · 셸 도구가 선언에 없어 grant 가 열 도구가 없다(알고 받은 한계 · 실측 11.1). 프로듀서가 끝나면 그 자리 · 로그를 지우고
  서버 시작 때 남은 자리를 쓸어 낸다 · 프로듀서 대화는 사용자 agy 대화 목록에 남는다.
  사이드 채팅의 압축(`side_chat_compact`) · MCP 상태 읽기(`side_chat_mcp_status`) · 모델 메뉴의 설정 읽기(`side_chat_cli_settings`) · Codex 속도(`side_chat_set_tier` — stdin 없음)도 사람의
  Tauri 명령 하나씩이고(판 48 · 채팅 타일의 같은 op 와 같은 판정) 서버는 스스로 압축하거나 읽지 않는다. **채팅 모양 AI 타일의 권한 답은 사람의 그 자리 결정뿐**이다(창의 카드, 또는 메신저 다리의 [허용] · [거절] — 아래 메신저 다리). 서버가 대신 답하는 모드 · 허용 목록은 없다. [이 대화에서 늘 허용]은
  사람이 누른 CLI 자신의 세션 규칙(설정 파일에 쓰지 않음 — 서버가 대기 기록에서 고른 제안을 목적지 `session` 으로 고쳐 싣는다)이다. 입력 칸의 권한 모드 칩은 CLI
  자신의 모드(TUI 의 Shift+Tab)를 사람이 고르는 것이다. Claude 는 bypass · 묻지 않기를 내지 않는다. **Codex 는(2026-11-30 사용자 결정) 협업 모드(default · plan —
  `chat_tile_set_collab_mode`)와 CLI 자신의 권한(`readOnly` = Read Only · `auto` = Ask · `autoReview` = Auto · `fullAccess` = Full Access — `chat_tile_set_perm_mode`)을
  따로 고른다**(칩 하나가 Plan 또는 권한 영어 이름을 보이고 팝오버에 둘 다 · Full Access를 고르면 위험 확인 후 적용한다). 바꾸는 길은 그 타일의 사람 Tauri 명령(→ 세션 서버 op — 원격 창은 같은 문)뿐이고,
  Auto의 자동 검토는 Codex CLI 자신이 하며 서버는 승인 답을 지어 쓰지 않는다. `fullAccess` 는 이 Codex 사람 타일 길에서만 열린다(전에는 금지) — 새 일반 권한 길이 아니고
  다른 클라이언트 · MCP · 채팅 · 타일 토큰 · 메신저 다리 · Claude 는 그대로 막힌다. 고르지 않은 값은 사용자 CLI 설정에서 물려받은 그대로이고, 옛 `plan` 값은 plan + `readOnly` 로 읽는다.
  새 타일은 사람이 칩에서 마지막으로 고른 모드로 시작한다(CLI 별 · 계획 모드 제외 · Codex 전체 접근도 칩에서 고른 값이라 이어진다 · AI · MCP 가 바꾸는 길 없음).
  계획 승인 · 질문 답도 같은 사람 결정 op 하나(`chat_tile_decide`)로만 간다.
  되감기도 사람 op 하나(`chat_tile_rewind` — 미리 보기 뒤 확인 · 턴 중 거절)이고 CLI 자신의 되감기만 쓴다(Claude `rewind_files` = 파일 · `rewind_conversation` = 대화 ·
  Codex `thread/revert` = 대화만). 서버는 스스로 되감지 않고, 앱은 체크포인트를 짓지 않고 사용자 저장소 · CLI 설정에 쓰지 않는다.
  자동 압축 기준(`chat_tile_set_compact_at` — CLI 별 한 값)도 사람 op 하나이고 CLI 자신의 자동 압축 옵션만 고친다(서버는 스스로 압축하지 않는다 · CLI 설정 파일에 쓰지 않는다).
  **목표(goal)는 사람이 정하는 위임**이다 — 사람이 Codex 목표 글과 토큰 한도(고정 값 다섯 중 하나 · 반드시)를 정하는 것(`chat_tile_goal`)이 사람 결정이고, 그 뒤 CLI 가
  새 사람 글 없이 그 대화의 턴을 이어 연다. 범위 = 그 대화 · 그 목표 · 그 한도이고 도구마다의 권한 카드 · CLI 권한 모드는 그대로다. [중지]는 진행 중인 목표를 함께 멈춘다.
  서버는 목표를 스스로 정하거나 이어 하지 않는다(멈춤 · 지우기도 사람 단추뿐 — Aynx 밖에서 선 목표 포함). Claude `/goal` 은 사람이 친 글이고 한도는 CLI 의 것이다.
  검토(`chat_tile_review` — Codex · 같은 대화 안 · 사람이 대상을 고른다)도 사람 op 하나이고 앱은 git 을 부르지 않는다. → [docs/architecture.md](architecture.md#arch-orch-spawn) ③ · ⑤ 헤드리스 턴은 첫 지시
  (`spawn_worker`) · 이어지는 지시(MCP `send_prompt` = 같은 대화를 resume 하는 **새 턴** — `orchestration/resume.rs`)를 **앱이 지은 자리에만** 싣는다 — 쓰기형(작업자 · 해결자)은
  stdin 의 앱이 지은 줄(2026-12-13 — Claude stream-json 의 user 줄 · Codex `app-server` 의 `turn/start` · 지시 첫 글자 `[` 규칙 그대로 · **stdin 에 드는 줄은 앱이 지은
  지시 · 악수 · 제어 답 · 끊기 · 모르는 요청 거절뿐**이다 — `orchestration/turn.rs` · `codex_app.rs` 만 짓는다 · 시험 `only_the_human_op_answers_worker_approvals`),
  판정형(검토자)은 셸 없는 인자 배열의 마지막(옵션 → `--` → 서버 머리줄 `[` 로 시작하는 지시) + stdin EOF 다. **`send_prompt` 의 대상은 사람이 연 앨범의 Run 이 띄운 쓰기형 작업자**(`idle` ·
  대화가 끊기지 않았을 때 · 한 번에 한 턴 — 도는 중이면 `busy{attemptIds}` · 큐 없음 · 결과는 `started` 또는 `rejected{spawn-failed}` —
  예약 수락과 실제 시작이 나뉠 수 있다(생성 대기 상한을 넘으면 `started{launching:true}` · 뒤에 못 서면 그 턴이 `failed:spawn-failed` · `idle` · 사건으로 보인다 — 끝내 모르는 상태는 없다)). 셸 타일 · 사람이 연 타일 · 원격 타일 · 프로듀서 채팅 · 채팅 모양 AI 타일에는 길이 없다. 쓰기형 작업자의 범위 밖 동작은 거절 대신 사람 결정을 기다린다(아래 "오케스트레이션 작업자의 권한" 항목) ·
  판정형은 비대화형 그대로다(권한 화면 없음). **오케스트레이션 검증**: 검증 문자열은 사람만 설정한다
  (2026-12-13 — `/swarm` 은 같은 저장소의 지난번 값을 잇고, 사람은 **그 스웜의 첫 검증 작업 전까지만** [스웜 권한]에서 넣거나 바꾼다. 넣기 · 바꾸기 · 시한 늘리기 ·
  보존 폴더 · 환경 이름 더하기 · 캐시 키 빼기는 넓힘(위험 확인 · 원격 REAUTH — `album::verify_widens`)이고, 첫 검증 작업이 선 뒤에는 잠긴다(`verify-locked` — `verify::verify_locked`).
  [앨범 권한]의 모드 칸은 사람 확인 ↔ 자동 실행 · MCP 로 정하거나 바꿀 수 없다 · 시험 `verify_command_only_from_the_human_start` · `verify_locked_after_first_verification` →
  [docs/log/2026-12-13-orchestration-in-tile.md](log/2026-12-13-orchestration-in-tile.md) 9절 4b). 실행 대상 코드는 AI 가 바꿀 수 있다 — 그래서 실행은 **사람 확인(후보별 — 후보 OID ·
  명령 해시 · 통합 머리에 묶임)** 또는 **사람이 켠 자동 실행 위임 범위 안에서만** 한다(자동은 '전부 자동' 과 같은 위험 등급 표시). 승인 ·
  실패 덮어쓰기는 Tauri 명령뿐(MCP 도구 없음). 검증은 사용자 권한 · 샌드박스 없이 돈다(OS 격리는 아직 없다 — 무인 검증의 임의 코드 실행 위험은 사용자가 수용했다) →
  [docs/log/2026-10-15-orchestration-integration-design.md](log/2026-10-15-orchestration-integration-design.md) 5절. 무인 검증(자동 실행)은
  후보마다 **지금 앨범 구성의 자동 실행 칸 · 저장소 신원**으로 다시 판정하고, 거둬졌으면 사람 확인으로 돌린다. 등록한 멤버의 권한은 **앨범 구성의 그 아티스트 등급 · 허용 명령 ·
  앨범 모드 · 앨범 기억 허용**(편집은 [앨범 권한] · 프로듀서 타일 모드 칩의 Tauri 명령 · 원격은 넓힘만 REAUTH)과 사용자 권한 규칙을 **턴마다 지금 rev** 에서 읽고, 모델 · 강도 · 지침은 아티스트 목록의 지금 값이다
  (넓힘 · 좁힘 모두 다음 턴부터 · 도는 턴의 인자는 그대로 — 시험 `album_change_applies_next_turn`) — 남는 위험은
  그 역할의 권한과 사람 감독이 진다 → [docs/log/2026-10-16-orchestration-headless-design.md](log/2026-10-16-orchestration-headless-design.md) · AI 는 자기 실행을 **자가 승인 못 한다**(approve 는 Tauri 전용, MCP 아님 — 세션 서버로 가는 **승인 등급 프레임은
  `approve_operation` 하나만** 만들고(소스 훑기 시험), 서버가 만료·상한·정책·권한·빈도를 다시 판정한다 — 서버 안 자동 승인 진입점도 `approve_in(…, "auto")` 하나, 시험 `auto_approve_has_one_entry`) ·
  위임되지 않은 범위는 여전히 승인 대기. 쓰기(실행)는 단계가 아니라 **이미 선 기능**이다.
- **공용 보드의 멘션과 깨움**(2026-12-15 사용자 결정 · 읽기 · 쓰기 범위는 [전문 9](#inv-9)) — 사람 · 프로듀서 · 쓰기형 작업자 · 검토자 모두
  `@coordinator` · `@조정자` · `@producer` · `@프로듀서` 로 조정자를 부른다(영문 대소문자 무시 · 같은 글에 여럿 써도 한 번).
  그 밖에는 `@all` · `@<아티스트 이름>` · `@<임시 역할 이름>` · `@#<트랙 번호>` · `@<attemptId>` · `@<taskId>` 로 같은 Run 안에서 부른다.
  사람도 진행 칸에서 작업자를 바로 부를 수 있다. 자기 자신은 깨우지 않는다(`@all` 도 같다).
  **서버는 보드 글을 누가 썼든 그 본문을 다른 에이전트의 stdin · 프롬프트에 넣지 않는다.** 멘션 때는 앱이 지은 고정 안내(`read_board` 로 읽고 답하라는 말)만 보낸다.
  보드에서 싣는 것은 글 id(`msg-…`) · 보드 순번 · 글쓴이(역할 · 이름표) · 글 종류뿐이다 — 서버가 id · 순번 · 이름표는 그 Run 의 장부와, 역할 · 종류는 허용된 열거 값과 맞춰 본다.
  프로듀서를 깨우는 사유(`WakeKind`)에 보드 멘션(`BoardMention`) · 작업자 승인 대기(`WorkerAwaitingApproval`)를 더한다.
  둘 다 **`WakeNote` → `wake_text` 한 길만 거친다**(자유 글 없음 · 기존 깨움 한도 그대로).
  **깨울 수 있는 작업자는 대화가 끊기지 않은 열린 쓰기형뿐이다.** Run 이 `running` 이고 한도 안일 때, 작업자가 `idle` 이고 동시 자리가 있으면 서버가 같은 대화를 잇는 새 턴을
  바로 띄운다. 턴이 도는 중이거나 자리가 다 찼으면 `Run.pending_mentions` 에 두고, 그 작업자가 쉬고 자리가 나는 대로 그동안의 멘션을 한 턴에 묶어 깨운다.
  보고를 마쳤거나 닫힌 작업자(`reported` 포함) · 검토자는 깨우지 않는다. **AI 가 멘션해 작업자를 자동으로 깨우는 한도는 앨범마다 40회**(`BOARD_WORKER_WAKE_MAX`)다.
  사람이 직접 멘션한 것은 이 40회에 들지 않는다. 두 경우 모두 이어지는 턴 한도(`Run.limits.max_deliveries`)에 센다.
  서버는 작업자 승인 대기(`worker-needs-approval`)와 그 결과 · `blocked` · `report_done` · `report_review` · 통합 결과를 보드에 `system` 글로 남긴다.
  승인 대기는 프로듀서도 깨우지만 **승인 카드에 답하는 것은 사람뿐이다** — 보드 글 · 멘션 · 깨움으로는 승인할 수 없다.
- **스웜의 작업 폴더 격리** — `spawn_worker` 의 `workspace` 가 없거나 `isolated` 면 쓰기형 워커 하나가 전용 worktree · 브랜치 하나를 쓴다.
  `shared` 를 명시한 **같은 Run 의 쓰기형 워커끼리만** 서버가 그 Run 의 `worktree_dir` 안에 처음 한 번 만든 `Run.shared_worktree` 를 함께 쓴다.
  시작점은 통합 머리(없으면 Run 시작 커밋)이고 경로 · 브랜치를 조정자가 지정할 수 없다. 판정형의 분리된 읽기 전용 자리는 그대로다.
  **공유 폴더도 agy 매 턴 직전에 Run 시작 커밋과 설정을 비교하고 다르거나 검사할 수 없으면 띄우지 않는다**(아래 agy 검사).
  **조정자 · 워커는 `main` 을 직접 바꾸거나 병합할 수 없다.** 작업 수락은 Run 의 통합 ref 에만 반영한다.
  `shared` 시도가 있는 Run 은 자동 병합을 켰어도 **사람의 [병합](`orchestration_merge`)으로만** 최종 병합한다.
- **오케스트레이션 작업자의 권한**(2026-12-13 사용자 결정 → [docs/log/2026-12-13-orchestration-in-tile.md](log/2026-12-13-orchestration-in-tile.md) 5.4 · 5.5 · 5.7 · 5.8) —
  조정자는 `spawn_worker` 로 앨범에 든 아티스트(`role`)를 고르거나 **그 Run 의 Attempt 에만 쓰는 임시 역할**을 정한다(2026-12-15 사용자 결정 —
  `spawn_worker{adhoc: {name, kind?, cli?, model?, effort?, instructions?}}` · 설치된 지원 CLI 만 · 생략하면 프로듀서의 CLI).
  **임시 역할에는 Full 이 없다** — 쓰기형은 `Grade::Edit` 까지, 판정형은 `Grade::ReadOnly` 다. 임시 역할도 턴마다 사람이 정한 앨범 모드(`AlbumConfig.mode`) ·
  외부 MCP(`album.external_mcp`) · 앨범 기억 허용(`Run.album_allows`)을 잇는다(판정형의 읽기 전용 제한 · 아래 agy 제한은 그대로).
  두 길 모두 Run 의 한도를 함께 쓴다 — 동시 작업자(`max_concurrent_workers`) 기본 6 · 상한 8, 총 작업자(`max_total_workers`) 기본 20 · 상한 32,
  총 판정(`max_reviews`) 기본 12 · 상한 30. 조율 시간 기본 120분 · 상한 480분, 턴 시한 기본 60분 · 상한 240분이다.
  한도를 줄여도 진행 중인 턴은 유지하며 턴 시한은 다음 턴부터 바뀐다. 조율 시간 변경은 시작 시각 기준이며 실행 유예 시간은 바뀌지 않는다.
  작업자의 실효 권한은 **앱이 지은 것**(앨범 모드의 대응 + 사용자 권한 규칙 + 앨범 기억 허용)이고, 사용자 환경의 trust · 기본 모드 · 훅 · 플러그인 · 프로필이 무엇이든 같아야 한다.
  **앨범 모드**(ask · edits · auto)는 프로듀서 타일의 권한 모드 칩이 정하고(시작 때 그 타일의 칩 · 그 뒤 칩 메뉴 = `_set`/`_widen` · 다음 턴부터) worktree 안 파일 편집은 늘 묻지 않는다.
  Claude = `acceptEdits`(ask · edits) · `auto`(auto), Codex = `on-request` + `workspace-write`(edits · auto 는 Codex 자동 검토 `auto_review`),
  agy(Antigravity · 실험) = 세 모드 모두 `accept-edits`(매 턴 `set_mode` — agy `auto` 는 worktree 밖도 묻지 않고 써서 쓰지 않는다). Full 은 [앨범 권한]의 위험 확인으로만 서고,
  **agy 아티스트에는 Full 이 없다**(샌드박스가 없어 앱의 권한 답이 유일한 문이다 — `album::pick_role` · 구성 op 가 `agy-no-full` 로 거절).
  **범위 밖 동작은 거절 대신 사람 결정을 기다린다** — Claude `can_use_tool` · Codex app-server 의 명령 · 파일 바꾸기 · MCP 도구 승인 요청이 Run 장부의 대기 카드
  (진행 칸의 승인 카드 · 알림 `worker-needs-approval`)가 된다. **답하는 길은 셋뿐이다** — 사람 결정 op `orchestration_worker_approval_decide{runId, approvalId,
  decision: once | album | deny}`(Tauri 전용 · 원격 창은 REAUTH), 사람이 [이 앨범 동안 허용]으로 남긴 앨범 기억 허용과 맞는 요청(서버가 곧바로 허용 — 열쇠는 Bash · Codex · agy 명령 =
  정확한 명령 글자 · MCP = 서버 + 도구 이름 · agy 파일 바꾸기 = 경로 하나 · 그 밖의 도구 · 대상을 모르는 요청 · 숨은 서식 문자(양방향 제어 · 폭 없는 글자 — 카드에는
  `⟨U+202E⟩` 꼴로 드러난다)가 든 명령 · 경로는 기억할 수 없다), 대화형 도구(질문 · 계획 — 곧바로 거절). 중단 중 · 끝난 앨범의 카드에는 사람 결정도 닿지 않는다(`run-stopped`).
  agy 의 MCP 요청은 도구 이름 `call_mcp_tool` 하나로만 가른다 — 인자 키(`ServerName` · `ToolName`)만 붙은 명령 · 편집은 MCP 로 보지 않는다(채팅 타일 · 사이드 채팅도 같다). agy 의 Aynx 작업자 · 검토자 도구 호출과
  worktree(검토자는 검토 자리 · 빈 cwd) 안 읽기는 앱이 고정 규칙으로 허용하고, **agy 판정형은 사람 카드 없이 편집 · 명령 · 그 밖의 도구를 모두 거절한다**(`orchestration::agy_acp`). **MCP · 메신저 다리 · 프로듀서 · 깨움에는 결정하는
  길이 없다 — AI 는 작업자의 실행을 승인하지 못한다**(시험 `only_the_human_op_answers_worker_approvals` · `bridge_has_no_approval_path`). 기억은 앱 장부(`Run.album_allows` —
  worktree 밖)에만 두고 **사용자 · 프로젝트 설정 파일에 남는 답은 내지 않는다** — Claude 는 같은 턴은 서버가 대신 답하고 다음 턴부터 `--settings` 의 allow 로 싣는다
  (`permission_suggestions` 를 돌려주지 않는다), Codex 는 `acceptForSession` · MCP `persist:"session"`(그 턴의 프로세스 안)까지이고 `acceptWithExecpolicyAmendment` ·
  `persist:"always"` 는 내지 않는다. agy 는 늘 허용 선택지가 없어 `allow_once` · `reject_once` 만 고른다. 지우기는 사람 op `orchestration_album_allow_remove`(좁힘 · 원격 ALLOW) 하나이고 다음 턴부터 빠진다. 대기 중에도 턴 시한은 흐르고,
  턴이 끝나면(서버 재시작 포함) 그 턴의 대기는 `expired` 다. 거절당했거나 끝내 못 하면 작업자는 `report_done{blocked}` 로 알린다(비종결 · worktree 유지 · 사람이
  [앨범 권한]에서 넓히면 조정자가 같은 대화를 잇는다). agy 는 거절하면 그 턴을 곧바로 끝내므로(1.5.30 실측) **사람이 거절해 끝난 agy 턴은 서버가 같은 blocked 를 세운다**
  (`Orchestration::agy_denied_blocked` — 사람 거절 카드가 그 턴에 있을 때만 · 한 번).
  **Claude · Codex 쓰기형에는 사람이 앨범에 고른 외부 MCP(`album.external_mcp`)도 싣는다** — 채팅 타일과 같은 `external_mcp` 의 실행 브로커 · 헤더 프록시를 거친다([전문 3](#inv-3)).
  **작업자가 사용자 설정에서 받는 것은 사용자 범위의 권한 규칙과 MCP 서버뿐이다**(MCP 는 사용자 결정 — 끄자는 제안 거절). Claude 쓰기형은 `--restricted`(편집 등급 ·
  Full 은 `--setting-sources ""`)로 사용자 · 프로젝트 · 로컬 설정을 끊고, 앱이 사용자 설정(`CLAUDE_CONFIG_DIR` 또는 `~/.claude`)의 `settings.json` `permissions.allow`/`deny` 와
  `.claude.json` 최상위 `mcpServers` 만 읽어 `--settings`(allow 는 편집 등급만 · ask 모드는 deny 만 — deny 는 Full · 판정형까지 모든 등급) · `--strict-mcp-config --mcp-config` 로 싣는다(`orchestration/claude_user.rs` — 읽기만 ·
  시험 `user_settings_are_read_from_the_user_scope_only`). Codex 쓰기형은 턴마다 새 `codex app-server` 가 사용자 `CODEX_HOME` 을 그대로 읽어 사용자 rules · `mcp_servers` 를
  받고, 훅 · 플러그인 · 앱은 끄며(`--disable`) 승인 정책과 샌드박스 **두 축을 늘 함께** · `notify` · `windows.sandbox` · 편집 등급의 `sandbox_workspace_write` 네 칸(`writable_roots: []` — 사용자 `config.toml` 의 쓰기 자리가 남지 않게)을 매 턴 싣는다. **프로젝트 · worktree 범위의 설정 ·
  MCP(`.claude/` · `.mcp.json` · `.codex/config.toml` · `.codex/rules/`)는 받지 않는다** — 작업자가 쓸 수 있는 글이 자기 다음 턴의 권한을 넓히지 못하게. 그래서 Codex 는
  `thread/start` **와** `thread/resume` 둘 다 worktree 를 `config.projects` 의 `untrusted`(소문자 · 역슬래시 키)로 덮는다 — 덮지 않고 `workspace-write` 를 주면 Codex 가
  worktree 를 주 저장소로 되짚어 그 `.codex/` 를 싣고 **사용자 `config.toml` 에 주 저장소 trust 를 영구로 써 넣는다**(12-13 실측 — 덮기는 사용자 설정 보호이기도 하다 ·
  시험 `projects_override_marks_every_key_untrusted` · `both_axes_and_trust_override_everywhere`). 그 키 꼴은 Codex 내부 동작이라 확인한 판(`codex_app::TESTED` —
  major.minor 의 표 · `scripts/dev/codex-trust-probe.mjs` 를 통과한 판만) 밖이면 작업자를 띄우지 않고(`codex-untested-version`), 스레드 답의 실효 정책이 보낸 것보다 넓으면(`sandbox.writableRoots` 가 비지 않음 포함) 그 턴을 끊는다(`effective-mismatch`).
  agy 작업자는 턴마다 새 `agy acp --process-per-session` 이 사용자 gemini-dir 을 그대로 읽어 사용자 MCP 를 받는다(격리하지 않는다). agy 1.5.30 ACP 는 CLI `settings.json` 의
  `permissions` · `trustedWorkspaces` 를 싣지 않지만(`agy --settings … acp` 도 worker 에 닿지 않는다) **공유 `~/.gemini/config/config.json` 의 `userSettings.globalPermissionGrants`
  허용은 먹어 그 동작은 권한 요청 없이 돈다** — Claude 사용자 Allow · Codex rules 와 같은 사용자 자신의 규칙으로 받는다(앱은 그 파일을 읽지도 쓰지도 않고 그 실행을 보지 못한다).
  실효 권한 = 사용자 grant + 앱의 고정 답 + 앨범 기억 허용 + 사람 결정. 공용 표(`agy_cli::tested` · 1.5.21 이상 1.5.x)에 **스웜 판정형만 1.6.2 이상 1.6.x**를 더한다(`agy_cli::reviewer_only`).
  판정형의 읽기 · 검색은 **1.5.x 와 1.6.x 모두** 검토 자리나 앱이 만든 빈 cwd 안의 절대 경로만 허용한다. 정션 · 링크를 따라간 실제 경로도 그 범위 안이어야 한다.
  없는 경로는 가장 가까운 기존 상위 폴더의 실제 경로를 확인한다. `..` 성분 · 끊어진 정션이나 링크 · 그 밖의 확인 오류는 거절한다.
  **1.6.x 에서만** 권한 요청의 `rawInput` 경로가 필수다. 1.6.2 는 훅이 바꾼 실제 인자를 여기에 싣고 `read_file` 결과에는 변경 표지가 없을 수 있다. 1.5.x 는 `locations` 만 있어도 경로를 확인한다. 역할별 확인 범위 밖이면 띄우지 않고
  (`agy-untested-version`), 세운 모드가 바뀌었다고 알리면 그 턴을 끊는다(`effective-mismatch`). 작업자 환경에는 타일 신호 변수가 없어 사용자 훅이 엉뚱한 타일로 신호를 보내지 않는다.
  **agy 는 프로젝트 설정을 끌 길이 없다** — cwd 에서 저장소 루트까지 각 단계의 `.agents/` · `.agent/` · `_agents/` · `_agent/` 의 훅(`hooks.json`)을 승인 없이 실행하고
  프로젝트 MCP 서버(`mcp_config.json`)를 승인 없이 띄우며, 그 폴더의 `plugins.json` · `skills.json` 이 가리키는 폴더 밖 플러그인의 훅 · MCP 도 싣는다(프로세스의 첫 prompt 때 읽음 ·
  신뢰 목록과 무관 · `--include-default-customizations=false` 도 효과 없음 · 1.5.30 실측). 작업자는 accept-edits 로 그 파일을 묻지 않고 쓸 수 있으니
  **서버가 agy 턴을 띄우기 직전에 그 폴더들과, 시작 커밋 · 디스크 양쪽의 `plugins.json` · `skills.json` 이 가리키는 저장소 안 경로(`entries` · `inherits` 를 따라 · 상대 경로는 선언한 폴더의 부모와
  저장소 루트 두 기준 모두)를 Run 시작 커밋(앨범을 연 때의 HEAD — worktree HEAD 도, 통합 머리 · 의존 트랙의 수락 커밋인 Attempt base 도 아님)과 비교하고, 하나라도 다르면(추적 안 됨 · ignore 됨 · 커밋됨 · assume-unchanged 포함)
  그 턴을 띄우지 않는다** — 검사 실패도 같다(fail-closed · `orchestration::agy_workspace` — 목록 파일이 깨졌거나 꼴이 어긋남 · 절대 · `~/` · `..` 로 밖이나 저장소 루트를 가리킴 ·
  시작 커밋에서 그 경로의 중간이 링크 · 서브모듈). 이어지는 턴은 blocked(`agy-workspace-config-changed` — 사람이 그 폴더 변경을
  되돌리거나 트랙을 반려한다), 첫 턴 · 검토자(빈 cwd 와 그 부모 · 검토 자리)는 시작 실패다. 시작 커밋을 모르면 띄우지 않는다.
  **시작 커밋에 훅(`hooks.json` — 대소문자 무관 · 검사 대상 어디든 · 플러그인 루트 포함)이 있으면 agy 작업자 · 검토자를 띄우지 않는다**(`agy-workspace-hooks` — 사람이 트랙을 반려하거나
  Claude · Codex 아티스트에게 맡긴다). PreToolUse 훅의 `auto_approve` 는 권한 요청 없이 실행하고 `overwrite` 는 카드에 보인 명령과 실제로 도는 명령을 어긋나게 하며, 훅은 그 폴더 밖
  스크립트를 부를 수 있어 훅이 있는 저장소에서는 앱의 승인 문이 사람 결정의 뜻을 지키지 못한다. 시작 커밋에 이미 있는 훅 아닌 설정(`mcp_config.json` · 규칙 · 스킬 — 사용자 저장소 자체 설정)은
  막지 않는다(그 MCP 도구 호출은 권한 요청으로 온다) — 다른 트랙의 AI 작업자가 쓰고 AI 조정자가 수락한 설정은 통합 머리에 실려도 사용자 설정이 아니다.
  사용자 범위 훅(`~/.gemini/config/hooks.json` · 사용자 플러그인)은 사용자 자신의 정책이라 막지 않지만, 도구 결과에 훅이 인자를 바꿨다는 머리말("A pre-tool hook changed the arguments …")이
  보이면 그 턴을 끊는다(`agy-hook-overwrite` — 카드와 실행이 어긋나면 사람 결정의 뜻이 깨진다). `run_workflow`(파이썬 스크립트)는 쓰기형 · 판정형 모두 카드 없이 거절한다.
  같은 worktree 를 다른 턴에 쓴 Claude · Codex 작업자의 쓰기도 다음 agy 턴 직전에 걸린다. Aynx 서버 이름은 턴마다 난수 꼬리를 붙이고 묻지 않는 허용은 그 이름의 서버에만
  준다(같은 Aynx 이름을 쓰는 다른 서버는 거절) → [docs/log/2026-12-13-orchestration-in-tile.md](log/2026-12-13-orchestration-in-tile.md).
  **알고 받은 한계** — Claude 작업자의 사용자 범위 MCP 는 env · 헤더 값까지 그 턴의 MCP 설정 파일(`<데이터 루트>/agent-mcp/orch-<att>-t<n>.json`)에 복사된다
  (턴 끝에 지우고 서버 시작 때 남은 것을 쓸어 낸다 · 로그 · 사건 · `Debug` 에는 이름과 수만). 사용자의 `.claude.json` 에 이미 평문으로 있는 값이고, 그 턴 동안
  같은 계정의 프로세스가 읽을 수 있다([전문 3](#inv-3) 과 같은 등급).
- **메신저 다리**(2026-11-19 사용자 결정 → [docs/log/2026-11-18-messenger-bridge.md](log/2026-11-18-messenger-bridge.md)) — 채널은 Telegram · Discord · Slack 셋이고(Discord · Slack 은 DM 만 — Discord 서버(길드)의 글 · 누름, Slack 채널의 글 · 누름은 버린다 →
  [docs/log/2026-11-19-discord-bridge.md](log/2026-11-19-discord-bridge.md) · [docs/log/2026-11-19-slack-bridge.md](log/2026-11-19-slack-bridge.md)) 봇을 연결하고 그 채널의 스위치(`[messenger] telegram` · `discord` · `slack` — 알림과 같은 칸)를 켠 동안 열리고(2026-12-09 사용자 결정 ·
  말하기만 따로 켜는 스위치는 없음 · **채널 스위치 켜기 · 봇 연결 · 짝짓기는 메인 PC 에서만** · 끄기는 원격 창에서도 · 끄면 알림과 말하기가 함께 멈춘다) **채널마다 메인 PC 에서 6자리 코드로 짝지은 계정 하나**의 1:1 대화방 글만 받는다. 그 글은 **사람 입력**이다. 대상은
  **입력을 기다리는 로컬 AI 타일 두 모양뿐**이다 — 터미널 모양은 턴이 끝나 입력을 기다리는 AI CLI 타일(에이전트 상태 표에 항목이 없으면 거절하므로(`session-end` 가 항목을 지운다) 셸 타일 · CLI 가 끝난 타일 ·
  원격 타일 · 한 번도 턴이 끝나지 않은 타일에는 길이 없다), 채팅 모양(2026-11-29 사용자 결정)은 채팅 타일 표의 항목 가운데 쉬고(도는 턴 · 아직 턴을 열지 않은 다리 글 · 권한 · 계획 · 질문 카드 ·
  살아 있는 백그라운드 에이전트 · 진행 중인 목표 · 되감기 없음) 이어 갈 대화가 있는 것뿐이다(새 대화의 첫 말은 PC 에서 · 원격 채팅 타일은 넣기 · 카드 답 모두 빠진다 — `Refusal::Remote` · 시험 `remote_chat_tile_stays_out_of_the_messenger_bridge`). 채팅 모양에 넣는 글은 사람 op `chat_tile_send` 와 **같은 보내기 몸**으로만 가고
  (첨부 · 스킬 없음 · `/` 로 시작하는 글은 거절 · 프로세스가 없으면 그 몸이 띄운다), 다리는 그 타일의 다른 사람 op(끊기 · 모델 · 강도 · 권한 모드 · 압축 · 되감기 · 검토 · 목표 · 속도 · MCP 상태 ·
  설정 읽기 · 작업 멈추기 · 닫기)에 닿지 않는다(시험 `bridge_chat_tile_upper_bound`). 세션 서버 안의 로컬 PTY 쓰기는 세션 op `write`(창) · 다리의 넣기 · 방의 `dispatch_ai_terminal` 세 곳이다(시험
  `pty_writes_have_three_sites`). SSH 쓰기는 세션 op 하나뿐이다. 다리는 **타일 권한 카드**에 [허용] · [거절] 로 답할 수 있다 — 다리가 돌보는 타일
  (다리가 시작한 턴 · 단추 달린 권한 알림을 보낸 턴)의 카드만(단추는 그 타일을 돌보는 채널마다 · 먼저 온 누름이 이긴다). 터미널 모양의 결정은 그 CLI 의 훅 응답으로만(PTY 아님), 채팅 모양의 결정은 사람 op `chat_tile_decide` 와 같은 결정 몸으로 그 CLI 의 제어 답으로만 간다. 어느 모양이든 허용 · 거절 둘뿐이고 질문 · 계획 카드 · 세션 허용([이 대화에서 늘 허용]) · 사유 글은 없다(그 카드는 "앱에서 답하세요" 한 통). 짝지은 계정의 누름은 사람의 그 자리 결정이다.
  **작업안 승인 · AI 권한 · 위임 · 앨범 · 볼트로 가는 길은 없다**(시험 `bridge_has_no_approval_path` — 승인 대기는 알림만). 가림막이 걸려 있어도 받는다(자리를 비운
  동안 쓰는 기능 — 사용자 결정). 턴의 답 전문(채팅 모양은 그 턴의 마지막 모델 글 · 백그라운드 작업을 맡긴 다리 턴은 그 작업이 끝날 때의 답까지)과 권한 물음의 도구 이름 · 입력 한 줄(채팅 모양은 카드의 제목 · 내용 한 줄), 그리고 타일을 가리키는 글자 — 이름표(AI CLI 이름과 프로젝트 / 워크트리 — 프로젝트 밖이면 폴더 이름) ·
  대화 제목 · 기다리는 타일이 없을 때의 타일별 상태 한 줄(실행 중 · 권한 대기 …) — 가 메신저 회사 서버를 지난다(켠 사람에게만 ·
  짝지은 대화방으로만 · 다리 턴의 답은 그 글이 온 채널로만 — Slack 은 답장 대신 스레드라, 스레드 안의 글로 시작한 턴의 답 · 권한 물음은 그 스레드로 간다). 지난 글(서버가 꺼져 있던 동안 쌓인 것)은 넣지 않는다.

<a id="inv-5"></a>
## 5. 세션 로깅

- 세션 로깅은 기본 꺼짐, **세션별 옵트인**.

<a id="inv-6"></a>
## 6. 메신저 웹훅 URL · 봇 토큰

- **메신저 웹훅 URL · 봇 토큰은 채널마다 자기 파일(`<설정 루트>/discord-webhook` · `<설정 루트>/slack-webhook` · `<설정 루트>/telegram-bot` · `<설정 루트>/discord-bot` · `<설정 루트>/slack-bot`)에만** — 프런트·MCP·로그·`Debug` 로 나가지 않고(`configured` 하나 · 봇은 이름까지), 멘션은 늘 막는다(Discord `allowed_mentions` — 웹훅 · 봇 모두 · Slack `& < >` 걷기 — 웹훅 · 봇의 알림 글, 봇이 옮기는 남의 글자는 멘션 · 링크로 읽히지 않는 글 조각(`rich_text`)으로 — AI 답의 서식은 조각의 style 로만 · Telegram HTML 걷기 · AI 답과 대화 발췌의 마크다운은 서식으로 그리되 링크는 글자(`글자 (주소)`)로 — 글자를 주소로 가린 링크를 만들지 않는다). **Discord · Slack 은 채널마다 한 번에 한 방식**이다 — 다른 방식을 등록하면 앞의 방식의 파일을 지운다(봇 토큰을 등록하면 웹훅 파일을, 봇을 웹훅으로 바꾸면 봇 토큰 · 짝지은 계정을 — 화면이 바꾸기를 확인받은 뒤 · **어느 쪽이든 메인 PC 에서만**). 그 길(`messenger_replace_bot_with_webhook` — 주소 검사 → 봇 해제 → 저장) 밖에서는 봇이 있는 동안 웹훅 등록을 거절한다(알림은 웹훅이 있으면 웹훅, 없으면 봇) →
  [docs/log/2026-09-27-discord-notify.md](log/2026-09-27-discord-notify.md) ·
  [docs/log/2026-09-28-messenger-channels.md](log/2026-09-28-messenger-channels.md).
- **봇 토큰을 읽는 것은 세션 서버뿐이다** — GUI 는 등록 때 서버 op 로 넘길 뿐이고(시험 `gui_never_reads_the_token_file`), Telegram · Discord · Slack 봇의 보내기 · 받기는 전부 세션 서버가 한다. **봇 토큰이 나가는 곳은 그 메신저의 API 뿐이다** — Telegram 은 `api.telegram.org`, Discord 는 REST `discord.com` 과 게이트웨이 `discord.gg` 도메인(Discord 가 알려 주는 재개 주소도 `wss` 이고 그 도메인일 때만 쓴다 — 시험 `responses_and_close_codes`), Slack 은 `slack.com` 도메인(토큰 둘 — 봇 토큰 · 앱 토큰 — 이 한 파일 `slack-bot` 에 있고 둘 다 Web API `slack.com/api` 에만 싣는다 · 받기(Socket Mode)는 Slack 이 알려 주는 주소가 `wss` 이고 그 도메인일 때만 붙으며 그 주소에는 토큰을 싣지 않는다 — 시험 `responses_urls_and_threads`). 짝지은 계정(`<설정 루트>/telegram-chat` · `<설정 루트>/discord-chat` · `<설정 루트>/slack-chat`)도 같은 자리 · 같은 제외(개발 폴더 씨앗 · 설정 옮기기)다. 토큰 등록 · 계정 허용 · 해제 · 봇을 웹훅으로 바꾸기는 채널 모두 **메인 PC 에서만**(`remote/deny.rs` HOME_ONLY) →
  [docs/log/2026-11-18-messenger-bridge.md](log/2026-11-18-messenger-bridge.md) · [docs/log/2026-11-19-discord-bridge.md](log/2026-11-19-discord-bridge.md) · [docs/log/2026-11-19-slack-bridge.md](log/2026-11-19-slack-bridge.md).

<a id="inv-7"></a>
## 7. 포트 포워드

- 포트 포워드는 **127.0.0.1 전용**.

<a id="inv-8"></a>
## 8. DB 비밀번호와 AI 의 DB 접근

- **DB 비밀번호는 볼트 `db_password`(대상 = DB 연결 id)에만 저장한다** — 연결 목록은 `<설정 루트>/db-connections.json` 하나(경유 `via` = 호스트
  별칭 · 비밀번호 칸 없음 · 서버가 열 때 id 로 다시 읽음). 담는 길은 둘 — 쿼리 타일 접속 모달(인증 성공 뒤) · DB 연결 폼의 비밀번호 칸("비밀번호 저장" 을 켜고 [저장] 하면 인증 확인 없이 바로 —
  2026-11-13 사용자 결정, 틀린 값이면 접속 모달이 다시 묻는다 · 볼트가 아직 없으면 접속 모달의 "이 앱에 저장" 과 같이 마스터 없이 만든다 — 그 체크가 옵트인). 폼은 저장된 값을 받지 않는다(있다 · 없다만 —
  `vault_has_db_password`). 값은 세션 서버 안에서만 읽는다. DB 연결·드라이버는 세션 서버에 살고 session_core 밖이다. **MCP 의 DB 도구는 연결마다 사람이 준
  AI 권한(Off · Schema · Read · Ask · YOLO — `delegation.toml` `[[database]]` + 신원 스냅샷, 대상을 바꾸면 끔 · 편집은 Tauri 명령뿐 ·
  허용 목록 자동 승인 없음) 안에서만** 보이고(끔이면 목록에도 없다 · 판정은 세션 서버), AI 는 **사람 타일과 따로 연 AI 전용 읽기 전용 연결**로만
  읽는다(가드 읽기 전용 + 엔진 READ ONLY — 사람의 트랜잭션에 닿지 않음). **Read 이상이면 조회 결과 행이 모델 제공자로
  간다**(Schema 는 행 없음 · 호출마다 감사 `db_read`, 값은 남기지 않음). **AI 의 쓰기는 작업안뿐**(MCP 는 초안 저장만 — 대상 `db:<id>`
  하나 · Ask 이상 연결만 · 사람 승인(연결이 YOLO 면 자동 승인) · 실행 직전 권한·신원 재판정 · 따로 연 쓰기 연결의 한 트랜잭션 ·
  `maxAffected` 넘으면 커밋 전 되돌림). DB 비밀번호는 여전히 볼트 → 세션 서버 안에서만(경유 SSH 는 헤드리스 규칙).
  **AI 연결(읽기 · 쓰기 작업안)의 DB 비밀번호 = 빌린 값 → (헤드리스 위임이 켜진 연결만) 볼트**(사용자 결정): 사람 쿼리 타일의 새 열기가 비밀번호로 인증에
  성공하면(**사람이 친 값 · 볼트에서 읽은 값 모두** — "저장" 체크와 무관 · [연결 테스트] · 재부착 · AI 연결은 담지 않음) 그 값을 인증 당시 신원과 함께
  **세션 서버 메모리에만** 들고, 그 연결의 사람 타일이 붙어 있는 동안 AI 연결이 볼트보다 먼저 쓴다(거절되면 버리고 볼트로 한 번).
  **가림막 · 창 0개 · GUI 연결 0(볼트 잠금)과 무관하다**(SSH 의 열린 세션 위 AI 와 같은 모양 — 타일이 없을 때 볼트 값으로 새로 여는 것은 예전 그대로
  볼트가 열려 있어야 한다). **지우는 때는 셋뿐 — 그 연결의 마지막 사람 타일이 표에서 빠짐(닫기 · 창 파괴 · 리로드 TTL · 떨어진 세션 [닫기] · 모두 닫기 · 다른 연결로
  바뀜 — 창이 사라져 떨어진 세션으로 남은 동안은 그대로) · 대상(엔진 · 경유 · 주소 · 포트 · DB · 사용자 · 파일) 바뀜 · DB 가 빌린 값을 거절**(도는 AI 조회 · 쓰기 트랜잭션은 끝까지 · 빌린 값으로 연 AI
  읽기 연결은 지움 뒤 닫음). 볼트 값과 같은 비밀 — 프로세스 밖 · 로그 · `Debug` · 영속 ·
  감사 · 값 돌려주는 op 없음(`db/borrowed.rs` · 시험 `borrowed_password_never_leaves`). 둘 다 없으면 AI 는 실패하고 사람에게 타일 · 볼트를
  안내한다 → [docs/log/2026-11-09-db-borrowed-password.md](log/2026-11-09-db-borrowed-password.md).
  **타일 없이 AI 가 볼트 값으로 새로 여는 것은 헤드리스 위임(`[[database]] headless` — 연결 폼 "타일 없이 AI 접속", 단계와 따로 · 끔이거나 스냅샷이
  어긋나면 함께 꺼짐)이 켜진 연결만**(SSH 헤드리스 접속과 같은 원칙 — 끄면 볼트 · 경유 SSH 에 닿지 않고 실패 · 판정은 세션 서버 `db::ai::open_with`
  하나 · 편집은 Tauri `db_ai_set` 의 `headless` 뿐 — 원격 REAUTH · MCP 길 없음). **SQLite 도 같은 칸** — 비밀번호가 없어도 그 연결의 사람 타일이
  세션 서버 표에 없으면 켠 연결만 AI 가 파일을 연다(읽기 · 쓰기 작업안 · `db::ai::sqlite_gate` · 비밀번호 없이 연 풀 연결도 같은 문). 이관: 칸 없는 옛 블록은 켬으로 읽고(파일 안 고침) 새 블록 ·
  대상이 바뀐 다시 적기는 `headless = false` 를 적는다. **사람 쿼리 타일은
  처음부터 쓰기 · 자동 커밋**(수동 커밋 · 트랜잭션은 사람이 고른다. 최종 방어선은 DB 계정 권한). 데이터 탭 조회는 늘 읽기 전용이다. 데이터 탭의 셀 직접 수정은 조회와 따로 된 사람 타일의 쓰기다(사람이 [적용]으로 보내는
`db_edit_apply` · 행마다 기본 키로 UPDATE 하나 · 커밋 방식과 상관없이 늘 커밋 · 열린 작업 안에는 넣지 않음 · 원격 창도 편집기 실행(`db_query` · `db_script`)과 같은 등급으로 보냄 · MCP 길 없음). TLS 신뢰 = 내장 공개 CA + CA 파일(OS 저장소 안 씀 · verify-ca 는 CA 파일만) →
  [docs/log/2026-10-12-query-tile.md](log/2026-10-12-query-tile.md) ·
  [docs/log/2026-10-13-db-write-mcp-design.md](log/2026-10-13-db-write-mcp-design.md).

<a id="inv-9"></a>
## 9. 오케스트레이션 역할 토큰

- **오케스트레이션 역할 토큰** — **로컬 AI 타일마다 MCP 토큰**(감싸개가 있는 로컬 셸 타일도 — 서버 표는 둘을 가르지 않고,
  로컬 터미널은 둘 다 항상 읽기 가능 · 원격 AI 터미널도 같은 종류를 SSH 세션 회차에 묶어 받는다 — 값이 사는 자리 · 수명은 [전문 11](#inv-11))(`src-tauri/src/tile_token.rs` — 세션 서버가 세션 `open` 에서 뽑아
  `(stream, sessionEpoch)` 에 묶는다: 요청마다 그 회차가 살아 있어야 하고 아니면 `stale-tile` · 회차가 바뀌거나 세션 회수 · 타일 닫기 때 폐기 ·
  F5 · 웹뷰 크래시 재부착은 그대로). **타일 토큰은 Run 을 열지도 이어받지도
  조율하지도 못한다** — 타일의 목록에 타일 도구 · 조율 도구가 없고, 불러도 서버가 거절한다(호출자 갈래에 타일이 없어 모르는 도구 — 시험
  `tile_token_cannot_open_or_coordinate`).
  **채팅 모양 AI 타일**은 세션이 없어 `crate::chat_token` 의 채팅 타일 토큰(종류 `tile` — `(채팅, 프로세스 세대)`)을 받는다. 범위는 터미널 모양
  AI 타일과 같고(13 + DB · 조율 없음), 값은 그 프로세스의 임시 `--mcp-config` · 환경에만 둔다(원격 채팅 타일은 원격 실행 폴더의 0600 파일 — 준비 · 띄운 뒤 지움 — 과
  그 원격 프로세스 환경 → [전문 11](#inv-11)) — 예외 하나: **agy(Antigravity) 채팅 타일은 ACP 세션 열기 줄
  (`session/new` · `session/resume` 의 `mcpServers` Bearer 머리글)로 받고, agy 는 그 값을 자기 대화 DB 파일(`~/.gemini/antigravity-cli/conversations/<대화 id>.db`)에 남긴다**
  (값은 `(채팅, 프로세스 세대)` 토큰이고 그 프로세스가 끝나면 서버가 거둔다 — 토큰 표는 메모리뿐). agy 터미널 모양 타일은 토큰을 받지 않는다.
  **agy 사이드 채팅도 같은 예외다** — 사이드 채팅 토큰(종류 `side` — 세션 읽기 일곱과 자기 방 도구 넷)을 같은 세션 열기 줄로 받고 agy 대화 DB 에 남는다(함께 실은 외부
  서버의 실행 티켓 · 프록시 URL 도 그 줄에 든다 — 전문 3 의 agy 대화 DB 와 같은 자리).
  **조정자 토큰은 없다 — 조정자는 프로듀서 채팅의 채팅 토큰(종류 `producer`)에 서버 표가 붙인 역할**(Run 세대 ↔ 자리 묶음
  `Slot.coordinator = (gen, Seat{chat, proc})` — 묶음이 서는 길은 둘뿐: **사람의 스웜 시작 op**(채팅 타일 `/swarm` 의 `producer_tile_album` — **Run 은 이 길로만 열린다** · 띄운 세대 · 묶음 · 귀속과 Run 이 한 잠금에서) ·
  조정자 없는 멈춘 Run 을 **그 앨범에 귀속된** 프로듀서 채팅이 `adopt_run`(세대 +1 · 알림 `run-adopted` · 판정은 `adopt_verdict` 하나 · 시간 한도 · 보류는 `not-adoptable` · 사람 [재개] 는
  조정자가 있어야 선다 — 없으면 `no-coordinator`)). 조정자 채팅은 사람이 연 것뿐이다(채팅 타일 `/swarm` 의 Tauri `producer_tile_album` · 재부착 · 이어받기의 `producer_chat_open` · AI · MCP 에는 길이 없다) ·
  **채팅 타일이 그 자리에서 프로듀서가 될 때 산 채팅 타일 프로세스의 인자 · 도구 · 토큰은 바꾸지 않는다**(2026-12-13) — 서버가 그 타일 대화를 **갈라 온**(Claude `--fork-session` ·
  Codex `thread/fork` · agy `session/fork` — 새 `agy acp` 프로세스 · 서버 자리 · 앱 에이전트) 새 프로듀서 채팅(`pc-` 새 id · 새 세대 `issue_producer`)을 세우고 첫 말까지 보낸 **뒤에** 출발 타일 항목을 닫는다(토큰 먼저 거둠 · 그 전의 실패는
  예약만 풀고 타일 · 토큰은 그대로 · 예약 동안 그 타일의 새 턴은 `tile-moving` — 시험 `tile_album_order_in_source`). 그래서 **타일 토큰은 여전히 Run 을 열지도 이어받지도
  조율하지도 못하고**, 화면에서 같은 자리 · 같은 대화로 보이는 프로듀서는 따로 띄운 프로세스다. 산 앨범의 프로듀서가 쥔 대화는 채팅 타일 · 사이드 채팅이 resume 하지 못한다
  (`conversation-in-use` — 앨범이 끝나 프로듀서 프로세스가 닫히면 같은 자리가 저절로 그 대화를 잇는 채팅 타일이 된다 · agy 는 그 대화를 저장소 폴더로 갈라 온 새 채팅 타일이고, 갈라 온 대화 id 는 사람 Tauri 명령 `orchestration_note_chat_conv` 로 Run 장부의 사람 목록에만 적는다(MCP 없음 · 범위 안 넓힘)) →
  [docs/log/2026-12-13-orchestration-in-tile.md](log/2026-12-13-orchestration-in-tile.md) 4.1 · 5.1 ·
  귀속의 자리는 Run 파일의 `producers`(채팅 하나 = 앨범 하나 `already-produced` · 귀속은 사람의 앨범 시작 · [새 프로듀서로 이어받기] op 만 세운다 ·
  `adopt_run` 은 토큰의 앨범 하나만 `out-of-scope:run`).
  **프로듀서 호출의 신원은 HTTP 인증 시 확정한 채팅 ID와 재사용하지 않는 프로세스 세대이며, 요청 처리 중 현재 세대로 바꾸지 않는다. 조정자 역할은 그 신원과 Run 세대의 서버 묶음으로만 부여한다. 앨범 시작과 adopt_run은 묶음을 확정하는 잠금 안에서 인증 신원의 유효성과 논리적 채팅의 앨범 귀속을 다시 확인한다. 논리적 채팅 하나는 앨범 하나에만 귀속되며, 프로세스 재시작·재부착·모델 변경으로 귀속을 초기화하지 않는다.**
  (잠금 안 확인이 실패하면 `not-a-tile` — 낱말은 옛 이름 그대로.)
  **프로세스 종료 시 해당 세대의 토큰을 먼저 회수하고 그 세대의 조정자 묶음을 해제한 뒤 재시작 가능한 종료 상태를 알린다. 옛 세대의 지연된 요청과 정리는 새 세대에 영향을 주지 않는다. adopt_run은 귀속 복원과 자동 재개를 구분하며, 사람이 일시정지한 Run은 귀속을 복원해도 사람이 재개하기 전까지 멈춘 상태를 유지한다. 서버 재시작으로 orphaned가 된 Run의 권한은 대화 resume으로 복원하지 않는다.**
  (묶음 해제 = 그 자리의 `wait_run` 취소 · 잠정 커서 되돌림.) 묶음은 프로세스 끝(사람의 [모두 종료] 포함 — 토큰 칸 먼저) · 중단 · Run 끝 · 세대 교체 때 곧바로 푼다(진행 칸 머리의 [일시정지]는 Run 만 멈추고 [조정자 끊기]는 그 턴과 그 자리의 `wait_run` 만 끊는다 — 묶음은 그대로) · **조율 요청은 예상 `runId` · `gen` 이 묶음과 맞을 때만**: `stale-run` · `stale-generation` ·
  `run-ended` · `not-coordinator`. `adopt_run` · `complete_run` 의 멱등 기록은 **역할 판정보다 먼저** `(chat, ProcId, requestId)`
  로 찾는다(`chat_token::with_request` — 그 세대의 토큰 칸 · 성공 뒤 · Run 이 끝난 뒤의 재시도도 처음 결과 · 프로세스가 바뀐 뒤의 재시도는 `already-produced{runId}`).
  앨범 시작은 `(출발 타일, clientId)` 로 처음 확정 답(`sent:false` 포함)을 돌려준다(확정 전 오류는 재시도 가능). 작업자 토큰(판정형 턴은 검토자 토큰 — 같은 규칙)은 **턴마다** 뽑고 **그 턴의 프로세스 트리 종료가 확인된 뒤에**
  거둔다(늦은 보고를 `late` 로 받으려고 — 사용자 결정 · 생성 실패면 곧바로 · `idle` 에는 산 토큰이 없다 · 서버 재시작 뒤 orphaned Run 에는
  되살리지 않는다). Claude 턴의 토큰은 **그 턴의** MCP 파일(`orch-<att>-t<n>.json` — 턴 claim 이 쥐고 턴 끝에 지운다), Codex 는 그 턴 프로세스의
  환경 변수에만 있다. 역할은 서버 표에서만 읽고 조정자의 조율은 자기 Run 안에서만이다. 값은 프런트·로그·
  `Debug`·영속 파일(`<데이터 루트>/orchestration/run-<id>.json`)에 나가지 않는다(타일 토큰은 셸 환경에 서버가 넣고 GUI Rust 만 서버 op
  `mcp_tile_token` 으로 읽어 그 타일의 `--mcp-config` 파일에만 쓴다 — 셸 타일의 장식 파일에는 그 경로만 · 시험 `tile_token_never_reaches_frontend` · 프로듀서
  채팅 토큰은 그 프로세스의 임시 `--mcp-config` · 환경에만 — 시험 `chat_token_never_reaches_frontend`).
  **역할 토큰 · 타일 토큰 · 채팅 토큰은 같은 계정 안의 보안 경계가 아니다**(작업자는 같은 사용자 권한으로 돈다 — 방어선은 앨범 구성의 권한 + 사람 감독) →
  [docs/log/2026-10-14-orchestration-design.md](log/2026-10-14-orchestration-design.md) C-1 ·
  [docs/log/2026-10-16-orchestration-headless-design.md](log/2026-10-16-orchestration-headless-design.md) 3-1 ·
  [docs/log/2026-10-30-orchestration-structured-producer.md](log/2026-10-30-orchestration-structured-producer.md) 2절 · 6절.
- **사이드 채팅 토큰** — 세션 읽기 일곱과 `read_room` · `list_linked_tiles` · `read_chat_tile_summary` · `propose_tile_dispatch` 만 받는다.
  방 도구는 인증한 `Caller::SideChat` 의 채팅에 서버가 붙인 방에서만 동작한다. 요청자가 방이나 글쓴이를 고를 수 없다. 일반 채팅은 `not-in-room` 이다.
  방의 모든 멤버는 열린 로컬 채팅 타일과 로컬 터미널을 연결 없이 본다. `list_linked_tiles` 는 여기에 방의 명시적 연결을 합쳐 보여 준다.
  SSH 터미널은 그 방에 사람이 연결하고 호스트 AI 권한이 Read 이상일 때만 읽는다. 일반 사이드 채팅은 사람이 연결한 터미널만 읽는다.
  서버는 호출마다 범위와 권한을 다시 확인하며 헤드리스 세션은 양쪽 모두 제외한다. 연결 · 요약 설정 · 위임 변경 · 결정은 사람 명령뿐이다.
- **Run 마다 공용 보드 하나**(2026-12-15 사용자 결정) — 프로듀서 · 쓰기형 작업자 · 검토자는 MCP `post_board` · `read_board` 로 **자기 Run 의 보드에서만 글을 쓰고 읽는다**.
  글쓴이와 Run 은 서버가 인증한 역할과 귀속에서 정한다. 전역 · 타일 · 사이드 채팅 토큰에는 두 도구가 없다. 사람은 진행 칸에서 같은 보드를 읽고
  입력 칸으로 글을 쓴다(Tauri `orchestration_board_post` · 원격 ALLOW — [전문 13](#inv-13)). 멘션과 깨움은 [전문 4](#inv-4) 의 범위뿐이다.
  **보드 글은 Run 장부(`run-<id>.json` 의 `Run.board`)에 본문까지 남긴다.** 감사에는 글쓴이 · 종류 · 길이 · `sha1` · 멘션 수만 적는다(본문 · 비밀 값 · 토큰 없음).
  보드는 [전문 10](#inv-10) 의 대화 기록과 따로다. `read_board` 로는 보드에 올라온 글만 읽고 작업자의 대화 기록은 여전히 조정자의 `read_worker` 로만 읽는다.

<a id="inv-10"></a>
## 10. 대화 기록의 MCP 출구

- **CLI 대화 기록 파일이 MCP 로 나가는 길은 조정자 `read_worker` 하나 — 자기 Run 작업자의 고정 대화만**(처음 받은 대화 id · 그 CLI 대화 폴더 안 · 기록된 cwd = 그 worktree — Codex 쓰기형은 그 턴의 `codex app-server` 스레드 답에서 선 스레드의 롤아웃이다 · 2026-12-13). **agy 작업자의 대화(그 ACP 세션)는 읽지 않는다** — agy 의 기록 파일에는 cwd 가 없어 고정 대화임을 확인할 수 없다. `read_worker` 는 빈 값 대신 `unsupported-cli` 와 안내 글로 명확히 거절한다. 다른 대화(사람 타일 · 다른 Run · 작업자가 옮겨 간 대화)의 기록은 MCP 로 나가지 않고, 본문은 로그 · 감사 · 영속 파일 · `Debug` 에 없다 → 같은 설계 C-6.
- **터미널 화면 거울은 이 출구에 들지 않는다.** 로컬 셸과 로컬 AI CLI 타일의 화면은 항상 세션 읽기 도구(`get_scrollback` · `get_session_snapshot` …)로 읽을 수 있다. SSH 는 호스트 AI 권한([전문 2](#inv-2)), 사이드 채팅은 추가로 [전문 9](#inv-9)의 범위를 따른다. 읽히는 것은 화면 글자뿐이고 CLI 가 남긴 대화 기록 파일은 아니다. 채팅 모양 AI 타일의 본문은 거울에 싣지 않는다.
- **사이드 채팅 방** — `read_room` 은 자기 방의 공개 보드(사람 글 · 멤버 답 · 전송 카드 · 완료 표지, 최근 500개 저장)만, 사람이 [새 대화 시작]을 눌렀으면 마지막 구분선 뒤만 읽는다.
  `read_chat_tile_summary` 는 연결 없이 열린 로컬 채팅 타일의 CLI · 상태 · 메모리에 남은 마지막 완료 턴의 모델 글 하나(최대 16 KiB)만 읽는다.
  지난 대화 파일 · 진행 중인 턴 · 도구 출력 · 권한 카드 · 원격 채팅 타일은 읽지 않는다. 답을 담은 구조는 `Debug` 로 내지 않는다.

<a id="inv-11"></a>
## 11. 원격 타일과 신호 전용 토큰

- **원격 터미널 타일(SSH 세션 · 헤드리스)에는 MCP 토큰을 주지 않는다 — 신호 전용 토큰(스트림별)만**(예외 둘 — 원격 AI 터미널의 Aynx 세션 도구 · 원격 채팅 타일, 이 절 끝). 훅은 앱이 건 `-R`
  (양쪽 끝 루프백)로 `/agent-signal` 에 닿고, 그 토큰은 그 타일의 상태 점 신호에만 통한다(세션이 닫히면 거둔다) →
  [docs/log/2026-09-24-remote-agent-signals.md](log/2026-09-24-remote-agent-signals.md).
  받는 타일: **앱이 AI 를 띄운 타일, 또는 호스트의 에이전트 활성화(`sessions.toml` `agent`)가 켜졌으면 그 호스트의 모든 원격 타일**
  (손으로 띄운 CLI · 재접속 · tmux 포함 · 빠른 접속은 토글이 늘 끔) — **호스트 AI 권한은 관여하지 않는다**(판정은 세션 서버 `ssh/open.rs` `signal_stream` 한 곳, 프런트는 스트림 id 만) →
  [docs/log/2026-10-27-signal-by-agent.md](log/2026-10-27-signal-by-agent.md) ·
  [docs/log/2026-10-26-agent-enable.md](log/2026-10-26-agent-enable.md).
  **스트림 이어받기는 아무 타일도 그 스트림을 쥐지 않을 때만** — 프로젝트 시작 화면의 "실행 중인 세션" 으로 앱이 기록한 tmux 세션에 붙기만 하는
  타일은 세션 코어 · 이 앱의 배치 어디에도 그 스트림이 없을 때 기록의 스트림을 이어받고, 그 신호 파일을 새 토큰으로 갈아 쓴다(옛 토큰은 그 타일이
  닫힐 때 이미 거뒀다). 쥔 타일이 있으면 새 스트림이다(한 스트림을 산 타일 둘이 나눠 들지 않는다 · 세션 서버도 `reserve_unheld` 로 다시 막는다).
  장부 `tmux-sessions.json` 에는 별칭 · 이름 · 폴더 · 에이전트 · 스트림 id · 시각만 있고 토큰은 없다.
  원격의 주소·토큰은 서버 파일 `~/.config/aynx/signal/<스트림>.env`(0600, 접속마다 원자 교체)로 전달하고 **셸에는 스트림 id 만**
  export 한다(에이전트 활성화 호스트는 + PATH 심 폴더 — 비밀 아님 · 셸 통합 끔(앱이 AI 를 띄운 타일은 끔이어도 파일 — `ssh::open::signal_file_ok`)·SFTP 실패 때만 예전 export 폴백 — `src-tauri/src/remote_signal_file.rs`).
  (Aynx 세션 도구의 타일 토큰은 그 파일 옆의 0600 파일 · 같은 파일의 한 줄에만 있고 export 폴백에는 싣지 않는다 — 이 절 끝.)
  **로컬 PTY 타일은 모두 같은 신호 전용 토큰을 받고, MCP 토큰은 로컬 셸 타일(셸 통합 감싸개가 있는 셸 — PowerShell · Git Bash · 셸 통합 켬)과
  AI 타일 — 타일마다 따로**(타일 토큰 · 서버 전역 토큰은 `mcp.json` 에 남되 조율 도구는 `not-a-tile`) 받는다(평범한 셸에서 친 `claude` 도
  신호를 보내게 · 그 `claude` · `codex` 가 AI 타일과 같은 추가 인자 · MCP · `--no-daemon` 을 받게 — GUI Rust 가 열 때 쓰는 타일
  장식 파일 `src-tauri/src/agent_tile.rs` · 셸에는 그 경로 `AYNX_TILE_AGENT` 만 · 감싸개 타일의 autorun 은 장식하지 않는다. cmd · WSL · 셸 통합 끔은
  예전 그대로) → [docs/log/2026-09-25-shell-claude-signals.md](log/2026-09-25-shell-claude-signals.md) ·
  [docs/log/2026-10-26-agent-enable.md](log/2026-10-26-agent-enable.md).
  **신호 전용 토큰 표·에이전트 상태 표·`/agent-signal` 수신은 세션 서버 프로세스에 있다**(127.0.0.1 임시 포트, 신호 토큰만 받고
  MCP 토큰은 받지 않음). 로컬·원격 타일 토큰 모두 서버 안에서 뽑고 거두며 **파이프·GUI 를 지나지 않는다**(원격 파일·export 도 서버의
  SFTP 채널이 쓴다). 세션 자원 회수 때 서버가 거둔다 →
  [docs/log/2026-10-09-session-server-signals.md](log/2026-10-09-session-server-signals.md).
  **권한 결정 토큰(스트림별 · 로컬 AI 타일 · 감싸개 셸 타일만 · 결정 경로 `/agent-permission` 전용)** 은 신호 전용 토큰과 따로다(서로의 경로에서 401 ·
  같은 수명 · 셸 환경으로만 — 파이프 · GUI · 프런트에 값 없음). 권한 훅은 그 타일 장식의 CLI 프로세스에만 실리고(사용자 전역 훅 파일 아님) **도구 입력
  본문(명령 · 파일 내용 · URL · MCP 인자)을 앱으로 보낸다** — 창에는 나가지 않고 로그 · MCP · 영속에도 없다(다리가 알리는 범위는 전문 4). 결정은 훅 응답으로만 가고 PTY 에
  쓰지 않는다 → [docs/log/2026-11-01-tile-permission-hook.md](log/2026-11-01-tile-permission-hook.md)
  (같은 장식의 Codex `Interrupt` 훅만은 **신호 경로**로 그 타일의 신호 전용 토큰을 써 `interrupt` 하나를 보낸다 — 상태 점 전용 그대로.)
  채팅 모양 AI 타일은 신호 · 권한 결정 토큰이 없다(상태 · 권한은 구조화 통로로).
  **agy(Antigravity) 훅은 로컬만** — 이 PC 의 `~/.gemini/config/hooks.json` 에 사람이 [설치] 를 눌렀을 때만 쓰고(신호 전용 · 권한 훅 없음),
  원격 훅 · PATH 심 · 원격 프로젝트 · 호스트별 인자에는 agy 가 없다(`agent_args::remote_agent` · `agent_hooks` 의 원격 명령은 거절).
- **원격 채팅 타일(Claude · Codex — 사람이 연 채팅 모양 AI 타일 · CLI 는 원격 호스트에서 돈다)은 그 프로세스 세대의 채팅 타일 토큰([전문 9](#inv-9) · 종류 `tile`)을 받는다**
  (2026-12-11 사용자 결정 — 범위는 로컬 채팅 타일과 같다). 값은 세션 서버가 SFTP 로 쓴 원격 실행 폴더(`~/.config/aynx/chat/<채팅>/<실행>/` — 폴더 0700 · 파일 0600 ·
  Claude `mcp.json` 은 준비 뒤 · Codex `env` 는 중계가 읽은 뒤 곧바로 지운다)와 그 원격 CLI 프로세스의 환경에만 있고, 실행 인자 · 장부 · 로그 · 프런트 · 원격 창에는 없다.
  길은 앱이 건 `-R`(양쪽 끝 루프백 — 신호와 같은 포워드 · 같은 리스너의 `/mcp` 갈래)뿐이다. **그 전송로가 끊기는 순간 토큰을 거둔다** — 원격에서 이어 도는 프로세스는
  Aynx MCP 없이 돌고, 쉬는 때 다음 보내기가 새 세대(새 토큰)로 다시 띄운다. 사람이 고른 외부 MCP · 신호 전용 토큰 · 권한 결정 토큰은 싣지 않는다. 원격 계정(같은
  사용자 · root)은 그 토큰을 읽을 수 있다 — 전문 9 의 "같은 계정 안의 보안 경계가 아니다" 가 원격 계정에도 그대로다.
  끊긴 원격 채팅 타일의 자동 다시 붙기는 사람의 열기가 묻지 않고 쓰는 자격(키 · ssh-agent · 열린 볼트의 값)만 쓰고, 호스트 키 · 비밀번호 · 암호구를
  물어야 하면 서버가 묻지 않고 멈춰 사람의 [다시 연결](열기와 같은 관문)을 기다린다(헤드리스 위임 규칙 `SharedCreds::unattended` 는 쓰지 않는다) →
  [docs/log/2026-12-11-remote-chat-tile-design.md](log/2026-12-11-remote-chat-tile-design.md).
- **원격 AI 터미널(신호가 선 원격 SSH 터미널 타일 — 앱이 claude · codex 를 띄운 타일 · 에이전트 활성화 호스트에서 손으로 친 `claude` · `codex` · 앱이 열거나
  다시 붙은 tmux 포함)은 그 타일의 타일 토큰([전문 9](#inv-9) — 로컬 AI 터미널과 같은 종류 · 같은 범위 · 조율 없음)으로 Aynx 세션 도구를 받는다**
  (2026-12-12 사용자 결정). 판정은 세션 서버 `ssh/open.rs` `remote_mcp_agents` 한 곳 — 신호를 받는 타일 가운데 빠른 접속을 빼고 로컬 AI 타일과 같은
  설정 판정(`[ai] mcp_sessions_*`)을 지난 에이전트만이고, **헤드리스 위임 접속 · agy · WSL 에는 없다**(호스트 AI 권한은 받는 판정에 들지 않는다 — 읽는 범위는
  도구가 따로 본다). 토큰은 신호 토큰 · `-R` 포워드 · 신호 파일 쓰기가 다 선 뒤에만 서버 안에서 뽑고 그 SSH 세션 회차에 묶는다(파일을 못 쓰면 그 자리에서 거둔다).
  값은 세션 서버가 SFTP 로 쓴 원격 파일에만 있다 — Claude 는 `~/.config/aynx/signal/<스트림>.mcp.json`(0600 · 접속마다 원자 교체 · `--mcp-config` 로 그 경로만
  넘기고 `--strict-mcp-config` 는 쓰지 않는다), Codex 는 같은 스트림 `.env` 의 한 줄(PATH 심이 `eval` · 소스 없이 읽어 그 CLI 프로세스 환경에만 넣고,
  심 없는 호스트의 autorun 은 그 한 명령 앞의 `sed` 로 읽는다 — `-c` 에는 토큰 변수 이름만)과 그 원격 CLI 프로세스의 환경 · 설정. 셸 export · 실행 인자 · 장부 ·
  로그 · `Debug` · 프런트 · 이 PC 의 영속 파일에는 없고, 셸은 여전히 스트림 id 만 안다. 길은 앱이 건 `-R`(양쪽 끝 루프백 — 신호와 같은 포워드 · 같은 리스너의
  `/mcp` 갈래)뿐이다. **그 전송로가 끊기거나 셸이 끝나는 순간 토큰을 먼저 거두고**(`finish_exit`) 타일을 닫으면 거둔 뒤 원격 파일도 지운다(전송로가 살아 있을 때만
  닿는다 — 최선). 다시 붙으면 새 토큰 · 새 파일이고, 스트림 이어받기(tmux "실행 중인 세션")도 같은 길로 새 토큰을 쓴다. **알고 받은 한계** — 파일은 접속해 있는
  동안 원격에 남아 같은 계정(과 root)의 프로세스가 읽을 수 있고(전문 9 의 "같은 계정 안의 보안 경계가 아니다"), 끊기기 전에 떠 있던 CLI 는 죽은 토큰을 쥔 채
  남아 세션 도구를 잃는다(앱은 PTY 에 쓰지 않는다 — 다시 띄우면 켜진다는 알림 하나만 띄운다) →
  [docs/log/2026-12-11-remote-chat-tile-design.md](log/2026-12-11-remote-chat-tile-design.md) "원격 AI 터미널 Aynx MCP (12-12)".

<a id="inv-12"></a>
## 12. 에이전트 포워딩

- 에이전트 포워딩은 **호스트별 옵트인(기본 꺼짐)**, 헤드리스 위임 접속에는 없다 →
  [docs/log/2026-09-23-agent-forwarding.md](log/2026-09-23-agent-forwarding.md).

<a id="inv-13"></a>
## 13. 원격 웹 클라이언트

- **브라우저 영상에만 직접 전송을 허용한다.** 메인 PC에서 화면 공유와 WebRTC를 각각 허용하고, 페어링한 기기가 잠금을 푼 상태에서 영상을 선택해야 한다.
  기기는 WebRTC 사용 여부와 목표 프레임 속도를 페어링별로 기억할 수 있다. 저장한 선택도 메인 PC의 현재 허용 범위 안에서만 적용한다.
  세션과 구독, 화면 번호, 연결 협상, 입력과 조작 권한은 아래 관문을 거친다. 영상만 메인 창에서 그 기기로 보낸다. 오디오와 데이터 채널을 열지 않는다.
  상대 기기가 제시하는 주소는 사용하지 않는다. Serve가 전달한 단일 Tailscale IPv4 대역 주소와 수신 기기의 UDP 포트로만 후보를 만들고 선택된 상대 주소를 다시 검사한다.
  주소만으로 인증하지 않는다. 외부 STUN · TURN 서버, Funnel, 새 공개 포트는 쓰지 않는다. 조건이 맞지 않으면 관문의 JPEG 전송을 쓴다.

- **원격 웹 클라이언트는 tailnet 안 브라우저와 Aynx Android 앱만** — 관문(`src-tauri/src/remote/`)은 **127.0.0.1 에만** 묶이고 노출은 사용자가 직접 건, 또는 메인 PC 설정 화면의 [연결]로 건
  `tailscale serve` 가 한다(앱 실행은 고정 인자 · Funnel 길 없음 · 메인 PC 전용 — `remote/serve.rs` · Funnel 이 그 포트를 내보내면 열지 않는다). 신원은 **메인 PC 사람이 6자리 코드를 보고 [허용] 한 기기 페어링
  토큰**(Tailscale 헤더는 참고), 원격 창은 자기 가림막을 걷고 연결된 동안만 창으로 센다(마스터 암호는 선택 — 없으면 단추). 원격 창은
  메인 PC 창과 동등하되 **앱 명령의 문은 `remote/deny.rs` 하나**(표 넷 — 명령마다 정확히 하나, 시험이 `generate_handler!` 와 맞춘다):
  메인 PC 전용 = 볼트 마스터 바꾸기·전체 삭제 · 기기 페어링 답 · 앱 업데이트(`update_*` — 찾기 · 받기 · 설치 · 건너뛰기) · 자동 승인 정책(`[automation]`) · `tailscale serve` 걸기·끄기 · 원격 접속 켜기·이름·포트(끄기·기기
  폐기는 원격도 된다) / 재확인 = 작업안 승인·AI 권한 올리기는 **마스터가 있으면 다시 묻고, 한 번 맞히면 그 원격 세션에서 5분 동안은 다시 묻지 않는다**
  (고정 창 — 쓴다고 늘지 않고, 잠그거나 세션이 끝나면 사라진다 · 원격 가림막 걷기는 유지를 시작하지 않는다 · 표는 여전히 명령마다 1회용 — 암호는 HTTP 몸으로만,
  ws·로그에 없음) / 조정자 채팅 명령(`producer_chat_*`)은 ALLOW(사람의 말 · 결정 · 끊기 — `decide` 는 허용 목록 두 카드에만 뜻 · 채팅 타일 `/swarm` 의 스웜 시작 `producer_tile_album` · 스웜 권한 넓힘(한도 하나라도 증가) `orchestration_album_widen` ·
  작업자 승인 결정 `orchestration_worker_approval_decide` 는 REAUTH · 진행 칸의 공용 보드에 글 쓰기 `orchestration_board_post` 는 ALLOW(작업자 직접 멘션 포함 · 승인 길 없음) ·
  앨범 영구 삭제 `orchestration_delete_archived` · 앨범 병합 `orchestration_merge` 는 REAUTH(병합 미리 보기는 ALLOW) · 넓힘 없는 변경(한도 축소 포함) `orchestration_album_set` ·
  앨범 기억 허용 지우기 `orchestration_album_allow_remove` · 아티스트 명령(기본 아티스트 만들기 `orchestration_artists_seed` 포함) · 이름 변경은 ALLOW — 서버가 다시 판정 · 걷은 `producer_album_start` · `producer_fork_probe` · `orchestration_album_defaults` 는 표에 없다) / 사이드 채팅 기본값 변경 `side_chat_default_perm_set` · 방 권한 변경 `side_chat_room_set_perm_mode` · `side_chat_room_set_tile_delegation` · `side_chat_room_dispatch_decide` 는 REAUTH, 기본값 조회 `side_chat_default_perm_get` · 방 허용 해제 `side_chat_room_forget_allow` · `side_chat_room_link_tiles` · `side_chat_room_set_tile_summary` 와 나머지 사이드 채팅 명령은 ALLOW(권한 카드 `side_chat_decide` 포함 · 재확인 없음 → [docs/log/2026-11-01-remote-side-chat.md](log/2026-11-01-remote-side-chat.md)) / 채팅 타일 명령(`chat_tile_*`)도 ALLOW(권한 카드 포함 · 재확인 없음 — 예외 하나: CLI 가 스스로 턴을 이어 여는 목표 정하기 · 이어 하기 `chat_tile_goal_start` 는 REAUTH ·
  멈춤 · 지우기 `chat_tile_goal_stop` 은 ALLOW). 플러그인은 `capabilities/remote.json` ACL 이 막고, 그 ACL 이 연 **이벤트 emit 은 이름으로 다시 거른다**(`deny::REMOTE_EMIT`
  넷만 — 기본 거절 · 메인 PC 리스너가 받는 순간 일을 하는 이벤트를 원격이 못 낸다). 메인 PC 에는 원격이 열 때 OS 알림 + 상태바 "원격 접속 중"
  (둘 다 끌 수 없다). 볼트 값·MCP 토큰·웹훅 URL · 봇 토큰은 여전히 원격으로 나가지 않는다 →
  [docs/log/2026-10-15-remote-web-client-design.md](log/2026-10-15-remote-web-client-design.md).
- **원격 기기의 브라우저가 메인 PC 의 로컬 서버를 여는 길은 앱의 중계 묶음 하나다**(2026-12-07 — `remote/relay.rs` · `relay_rules.rs`). 페어링하고 잠금을 푼 기기만
  지나고, 대상은 메인 PC 의 루프백 주소뿐이며(앱 자신의 포트 · 포트 포워드가 듣는 포트는 제외 — 전문 7 은 그대로다), 켜는 것은 메인 PC 에서만 한다(기본 꺼짐 ·
  `remote_relay_connect` · `remote_relay_off` 는 메인 PC 전용 · 설정 `[remote] relay` 켜기도 `settings_home_only` 가 거절). 관문 쿠키는 대상 서버로 넘기지 않는다.
  중계는 **자리 넷**이다(2026-12-10) — 자리마다 관문과 따로 듣는 127.0.0.1 리스너 하나와 tailnet 쪽 `tailscale serve --https=8443`–`8446` 하나(포트는 이 넷으로
  고정 · Funnel 이 내보내면 그 자리를 열지 않는다). **tailnet 노출을 바꾸는 것은 메인 PC 의 스위치 하나뿐이고 넷을 함께 켜고 끈다** — 8443 은 남의 것이면 사람이
  확인해야 덮고, 8444–8446 은 묻지 않고 비었을 때만 걸며 남의 것 · Funnel 이면 건너뛴다(끌 때는 넷 모두에서 우리 것만 거둔다). 원격 창의 동작(표 청하기 · 열기)은
  serve 를 부르지 않는다 — 서버가 이미 선 자리 가운데서 고른다. 대상은 **세션 · 자리마다 하나**이고, 정하는 것은 앱이 낸 **1회용 표**뿐이다(`remote_relay_ticket` —
  원격 창의 사람이 누른 주소 하나 · 표는 낸 자리에서만 통한다 · 중계된 페이지는 대상을 바꾸지 못한다). 중계된 페이지는 원격 기기 브라우저의
  **따로 탭**이나 원격 창 타일 자리의 **격리된 틀**에 뜬다(전문 15 의 예외 — 틀은 최상위 이동 권한이 없고 앱과 출처가 다르다 · 중계된 페이지를 품을 수 있는 것은
  관문 출처뿐이고 관문 자신은 어떤 틀에도 들어가지 않는다). Aynx Android 앱에서는 따로 탭 대신 **앱 안의 따로 화면**에 뜬다(2026-12-10 — 앱 페이지와
  다른 WebView 이고 앱으로 가는 다리가 없으며 주 프레임은 중계 출처만 띄운다 · 관문으로 가면 그 화면을 닫고 그 밖의 http(s) 주소는 기기 브라우저로
  넘긴다 · 기기 브라우저에는 앱의 페어링 · 세션이 없다) → [docs/log/2026-12-07-remote-local-server-relay.md](log/2026-12-07-remote-local-server-relay.md).
  **같은 중계가 메인 PC 의 로컬 html 이 든 폴더도 읽기만 내준다**(2026-12-10 — `remote/relay_files.rs`). 대상이 되는 것은 원격 창의 사람이 누른 html
  하나다(메인 PC 에서 이미 링크로 보이거나 브라우저 타일로 열린 것 · 판정은 메인 PC 창의 `openLocalPage` 와 같은 `web_tile::local_page` · 실제로 있는 파일 ·
  네트워크 위치 제외 · 원격 창이 적는 칸으로는 못 연다). 나가는 것은 그 파일이 든 폴더와 그 아래의 **허용 확장자 파일뿐**이고(GET · HEAD 만 · 목록 없음),
  상위 폴더 · 앱이 쥔 폴더(`instance::owned_roots` — 볼트 · 토큰 · 메신저 파일 · 첨부 · 세션 로그) · 점으로 시작하는 이름은 정규화한 뒤에도 내주지 않는다.
  문은 그대로다(페어링 + 열린 세션 · 1회용 표 · 기기 · 자리마다 대상 하나 · 메인 PC 스위치 · 서버 대상과 같은 문지기 · 새 포트 · 토큰 · 쿠키 없음). 폴더의 페이지는
  격리 없이 중계 출처로 뜬다(2026-12-10 사용자 결정 — `sandbox` 로 가르면 하위 요청에 관문 쿠키가 실리지 않아 옆 파일이 뜨지 않는다). 그래서 **페이지
  스크립트는 그 폴더 아래의 허용 확장자 파일을 읽을 수 있고**(중계된 서버 페이지와 같은 위치), 무엇이 나가는가는 허용 확장자(웹 자산뿐 — `txt` · `json` ·
  `md` 는 내주지 않는다) · 점 파일 제외 · 앱 폴더 제외가 정한다. `Access-Control-Allow-Origin` 은 달지 않는다(다른 출처가 읽게 열지 않는다).
- **tailnet 밖에서 앱에 닿는 길은 메신저 다리 하나뿐이다**(2026-11-19) — 범위는 전문 4 의 것(입력을 기다리는 로컬 AI 타일 — 터미널 모양 · 채팅 모양 — 에 글 · 그 타일 권한 카드의 허용 · 거절)이
  전부이고 앱 명령의 문(`remote/deny.rs`)을 지나지 않는다(Tauri 명령을 부르지 못한다). 원격 창은 다리를 열지 못한다(봇 토큰 넣기 · 짝짓기 · 연결 해제는
  `HOME_ONLY` 명령이고, 채널 스위치 켜기는 `settings_home_only` 가 저장을 거절한다 · 끄기는 된다). 원격 창에 열린 다리 명령은 상태 읽기 · 시험 한 통 · 타일 이름표 알리기(`messenger_bot_label` — 서버가 표시
  글자를 적기만 한다)뿐이고(알림 보내기 `messenger_send` 는 예전 메신저 알림의 길 그대로), 토큰 · 계정 · 넣기 · 카드 결정으로 가는 것은 없다.
- **Aynx Android 앱(`android/`)은 같은 관문을 여는 껍데기다**(2026-12-08) — 페어링 · 원격 가림막 · `remote/deny.rs` 를 브라우저와 똑같이 지나고, 앱 때문에 관문에 생긴 길은 알림을 받는 길 하나뿐이다(아래 항목 · 새 명령 · 새 토큰 없음). 앱이 여는 주소는 `https://<이름>.ts.net` 하나이고(디버그 빌드만 루프백 http), 그 출처 밖으로 가는 이동은 기기의 브라우저로 넘긴다(중계 주소만 앱 안의 따로 화면 — 위 중계 항목). **앱에는 패키지 설치 권한이 없다**(2026-12-12 사용자 결정 · 설치 권한이 있으면 Google Play 프로텍트가 앱을 유해로 막는다). 업데이트는 원격 창이 알리기만 하고(접속한 메인 PC 의 버전이 폰 앱보다 높을 때 · 앱이 스스로 버전을 확인하러 나가지 않는다), 사람이 [업데이트]를 누르면 페이지가 그 판의 APK 주소(`https://github.com/lzyxion/aynx/releases/download/v<버전>/Aynx_<버전>_android.apk`)를 바깥 브라우저로 연다(위의 출처 밖 이동과 같은 길). 받기는 브라우저가, 설치는 사람이 받기 완료 알림을 눌러 Android 설치 창에서 한다. 페이지와 앱 사이의 다리(`AynxAndroid`)는 **관문 출처의 주 프레임에만** 열리고 하는 일은 기기 쪽 일곱뿐이다 — 폰 알림 띄우기 · 받은 파일을 내려받기 폴더에 저장 · 클립보드 글자 읽기 · 쓰기 · 화면 가장자리 색 · 생체 인증으로 마스터 암호 넣기(사람이 켠 때만 · 잠금 해제 쪽과 재확인에서 · [전문 2](#inv-2) 의 예외) · 다른 앱이 공유한 글 · 파일을 페이지에 건네기(앱은 쥐고 있다가 페이지가 가져간다. **사람이 Aynx 화면에서 넣을 곳을 눌러야 들어가고 입력 칸에 넣기만 한다 · 보내지 않는다.** `content://` 만 받고 앱 자신의 파일은 받지 않는다. 파일 첨부는 원격 창의 기존 명령으로 가니 관문에 새 길은 없다) · 음성 인식 화면을 불러 받은 글을 입력 칸에 넣기(2026-12-12 사용자 결정 · **사람이 채팅 입력 칸의 🎤 를 눌러야 뜨고 받은 글은 입력 칸에 넣기만 한다 · 보내지 않는다.** 앱에는 마이크 권한(`RECORD_AUDIO`)이 없다. 녹음은 시스템 음성 인식 앱이 하고 앱은 그 화면(`RecognizerIntent`)을 불러 첫 후보 글만 받는다). 상시 알림의 실행 중 · 권한 대기 · 완료 수는 다리가 아니라 알림 길로 온다(아래 항목). 다리로 앱 명령을 부르거나 쿠키 · 토큰을 읽는 길은 없다(다리의 첫 답은 앱이 알림 길을 맡는지 `alerts` · 앱 자신의 버전 `app` · 음성 인식 화면을 띄울 앱이 기기에 있는지 `voice` 를 알릴 뿐이다). 기기 토큰(쿠키)은 앱의 WebView 저장소에만 있고 기기 백업에서 뺀다. 백그라운드 연결 유지는 포그라운드 서비스가 프로세스를 살려 두고 알림 길을 읽는 것이고(푸시 서버 없음) 원격 세션의 무입력 시한은 그대로다.
- **Android 앱이 알림을 받는 길은 `GET /remote/alerts` 하나다**(2026-12-09 — `remote/alerts.rs`). 받기만 하는 흐름이다. 요청 몸을 읽지 않고, 앱 명령으로 가는 길도 새 토큰도 없다. 신원은 기기 페어링 쿠키뿐이고 **페어링한 기기는 원격 창이 잠겨 있어도 받는다**(사용자 결정 — 메신저 알림과 같은 수위). 그래서 실리는 것은 제목 + 한 줄뿐이다. 제목은 타일의 이름(`<탭> · <타일>` — 탭 자리는 프로젝트 범위 → 탭 고정 제목 → 타일 하나인 탭의 제목이고 없으면 타일 이름만. 메신저 알림과 같은 규칙이며 다른 타일의 이름 · 프로그램이 정한 창 제목은 섞지 않는다)이거나 작업안 제목(80자)이고, 한 줄은 그 타일의 대화 제목(80자 · AI 타일 머리줄에 보이는 것이라 제목이 아직 없는 대화는 첫 사용자 말의 앞부분일 수 있다 · 사용자 결정 2026-12-09 — 가는 곳이 사람이 [허용] 한 자기 기기뿐이라 메신저의 대화 스위치와 따로 늘 싣는다)과 무슨 일인지(작업안이면 만료 시각까지)뿐이다. 턴 · 권한 알림에는 누르면 폰이 열 그 타일을 가리키는 id 하나를 더 싣는다(스트림 id 나 채팅 id — 창마다 같은 이름이고 이름표 · 글이 아니다 · 폰은 자기 화면에서 그 타일을 고르기만 하고 메인 PC 화면은 움직이지 않는다 · 작업안 알림은 id 없이 폰의 작업안 화면을 연다 · 사용자 결정 2026-12-14). 그 밖의 대화 글 · 명령 · 출력 · AI 설명 · 대상은 싣지 않는다. 그 이름은 타일을 쥔 메인 PC 창이 알려 준다(`alert_labels_publish` — 메인 PC 전용 · 거울 스냅숏에는 싣지 않는다 · 창이 없을 때만 `<에이전트> · <폴더 끝 이름>`). 종류는 턴 완료 · 실패 · 권한 대기 · 작업안 승인 대기이고, 보낼지는 메신저 알림과 같은 원격 알림 규칙이 정한다(2026-12-09 사용자 결정 · 폰 스위치 `[messenger] phone_app` · 그 종류의 메신저 스위치 · 전송 조건 `when` · `away_after_min` 을 메인 PC 의 사실로 판정(`presence.rs`) · 턴 완료와 실패는 1분 넘는 턴만). 같은 길에 상시 알림의 AI 타일 실행 중 · 권한 대기 · 완료 수 셋을 싣는다(2026-12-09 사용자 결정 · `event: status` · 메인 PC 주 창의 거울에서, 주 창이 없으면 세션 서버의 상태 표에서 센 숫자 셋뿐이고 이름 · 글은 없다 · 완료는 턴이 끝났지만 사람이 아직 보지 않은 타일이다 · 폰 스위치와 상관없이 간다). 이 연결은 원격 창이 아니다. 숨은 창을 만들지 않고, 볼트의 "창 0개" 셈 · 원격 창 수 · 접속 알림 · 접속 기록에 들지 않으며, 원격 세션의 무입력 시계를 되감지 않는다. 기기마다 연결 하나이고(새 연결이 앞의 것을 끊는다) 기기를 폐기하거나 관문이 멈추면 끊긴다. 다른 출처의 브라우저 요청은 최상위 이동까지 거절한다. 앱 쪽은 포그라운드 서비스가 WebView 저장소의 기기 쿠키를 **이 요청의 머리에만** 붙인다(따로 저장 · 기록 · 로그에 내지 않는다 · 리다이렉트를 따라가지 않는다). 지난 알림은 메모리에만 20개 · 15분 보관한다 → [docs/log/2026-12-09-android-alert-stream.md](log/2026-12-09-android-alert-stream.md).

<a id="inv-14"></a>
## 14. OS 자격증명 저장(닫힘)

- OS 자격증명 저장은 **(닫힘) OS 저장소 대신 자체 볼트**. Credential Manager·
  Keychain·libsecret 은 잠금 개념도 다시 묻는 시점도 백업 방법도 달라, 쓰면 OS 마다 UX 가
  갈리고 그걸 설명하려 프런트가 OS 를 알아야 한다(위에서 금지한 바로 그 모양). 나중에 붙인다면
  볼트 **키를 감싸는 자리**(`protect_key_bytes`)가 그 문이다 —
  [docs/log/2026-09-19-vault.md](log/2026-09-19-vault.md) 2절.

<a id="inv-15"></a>
## 15. 브라우저 타일

- **브라우저 타일의 페이지에는 앱으로 가는 길이 없다.** 페이지는 Tauri 웹뷰가 아니라 wry 로 직접 지은 WebView2 이고, IPC 처리기 · 커스텀
  프로토콜 · 초기화 스크립트를 걸지 않으며 웹 메시지 · 호스트 객체를 끈다. 앱이 페이지에서 돌리는 스크립트는 본문이 코드에 고정된
  둘뿐이다(바탕색 읽기 · AI 가 고른 선택 상자의 값 바꾸기). AI 가 누르는 자리를 보이는 커서도 페이지에 넣지 않고 페이지 위에 올린 앱의 창으로 그린다.
  페이지 프로필(`web-profile`)은 앱 웹뷰와 따로이고, 사이트 데이터 지우기는 그 프로필만 지운다 → `src-tauri/src/web_tile.rs` 머리말 ·
  [docs/log/2026-12-05-browser-tile-plan.md](log/2026-12-05-browser-tile-plan.md).
- **페이지가 갈 곳과 쓸 권한은 좁다.** 주소 문은 http · https · about:blank 와 아래 예외 하나뿐이고(`web_tile/url.rs`), 사이트 권한 요청은
  모두 거절하며, SmartScreen 은 켠 채다. 다운로드는 WebView2 기본(받기 폴더)이다.
  **예외는 하나다**(2026-12-09). 사람이 경로 링크를 눌러 연 **이 PC 의 html 파일**(`file:` · 호스트 없음 · 드라이브 경로 · `.html`/`.htm` ·
  `url.rs` 의 `local_page`)은 브라우저 타일로 연다. 그 타일 안에서는 로컬 html 끼리 오갈 수 있지만, 사람이 로컬 html 을 연 적 없는 타일의 페이지는
  `file:` 로 가지 못하고(명령이 세우고 끄지 않는 페이지 깃발 · `web_tile/win.rs`), 새 창으로는 열지 못한다(새 창 문은 그대로). 원격 창에는 해당하지 않고
  (원격 창은 그 기기의 새 탭에 전문 13 의 중계로 연다 · 중계가 꺼져 있으면 문서 타일 · 2026-12-10), AI 가 여는 길은 없다(사람의 클릭뿐 · `app/web-links.svelte.ts` 의 `openLocalPage`). 이 페이지의 힘은
  [docs/security.md](security.md) 의 알고 둔 한계에 있다.
- **새 창은 사람의 입력이 확인될 때만 연다**(WebView2 의 `IsUserInitiated` 와 그 순간의 실제 입력 · `web_tile/popup.rs` 의 `human`). 팝업도
  페이지와 같은 프로필 · 같은 막음을 받고, WebView2 기본 팝업은 쓰지 않는다.
- **브라우저 타일의 페이지는 이 PC 의 AI 타일만 MCP 도구로 읽고 조작한다**(2026-12-19 사용자 결정 — localhost 로 좁히지 않는다).
  로컬 AI 터미널 타일과 로컬 채팅 타일은 열린 페이지의 목록 · 화면 그림 · 구조 · 콘솔 오류 · 실패한 요청을 읽고, 누르기 · 입력 · 키 · 스크롤 ·
  고르기 · 이동 · 새 페이지 열기를 할 수 있다. 앱에 켜는 스위치나 따로 묻는 카드는 없다. 묻고 허락하는 것은 각 CLI 가 MCP 도구에 쓰는 권한 방식이고,
  그래서 조작하는 도구에는 `readOnlyHint` 를 붙이지 않는다. 사이드 채팅 · 스웜 · 원격 AI 타일 · 메신저에는 주지 않는다.
  **좁힌 곳은 넷이다.** ① **Aynx 자신의 화면**(관문 · 중계 · 세션 서버의 포트, 이 PC 의 tailnet 이름과 주소)은 읽기 · 조작 · 이동을 모두 거절한다 —
  AI 가 자기 실행을 승인하는 길이 되기 때문이다(전문 4). ② 포트 포워딩한 주소는 그 호스트의 AI 권한을 따른다(읽기는 Read 이상 · 조작은 Ask 이상).
  ③ AI 가 쓴 스크립트를 돌리거나 쿠키 · 저장소를 꺼내는 도구는 없고, 비밀번호 칸의 값은 구조 글에 싣지 않는다. ④ AI 가 이동하고 여는 주소는
  http · https 뿐이다(사람이 연 로컬 html 은 읽고 누를 수 있다).
- **원격 사람의 브라우저 화면 공유**와 조작 허용 · WebRTC 허용은 메인 PC에서만 바꾼다. 모두 기본 꺼짐이며 앱을 다시 열어도 유지한다.
  공유를 끄면 나머지 허용도 해제한다. 설정이 없거나 유효하지 않으면 공유하지 않는다. 연결과 조작권은 저장하지 않는다.
  전문 13의 연결된 원격 창에만 주 창 브라우저 타일의 페이지 JPEG 또는 허용된 영상을 보낸다. 로그인한 내용도 보인다. 가림막 · 세션 종료 · 공유 해제 때 막는다.
  공유를 켜면 주 창에서 숨긴 탭도 공유한다(따로 켜는 스위치 없음 · 사용자 결정 2026-12-21). 원격 목록은 메인 PC 의 탭 순서를 따르고, 페이지가 없는 탭
  (빈 탭 · 앱을 켠 뒤 아직 열지 않은 탭)은 이름과 주소만 오른다. 아직 열지 않은 탭을 원격이 고르면 메인 PC 에서 고른 탭은 그대로 둔 채 화면 밖에서 연다
  (주 창이 알린 탭만 · 주소 이동과 같은 검사). 조작을 허용하면 숨긴 페이지에 한해 정해진 해상도를 적용할 수 있다.
  메인 PC에서 조작을 허용하면 페어링하고 잠금을 푼 기기는 추가 확인 없이 조작을 시작한다. 클릭 · 드래그 · 스크롤 · 텍스트 · 정해진 키 · 뒤로 · 앞으로 · 새로고침 · 주소 이동과 아래 페이지 탭 관리만 된다.
  조작권이 있으면 누가 열었는지와 무관하게 현재 공유 중인 페이지 탭을 선택하거나 닫을 수 있다.
  조작 중인 화면 번호와 문서를 확인하며 대상 탭이나 창의 식별자를 입력으로 받지 않는다. 새 주소는 주소 이동과 같은 검사를 거친다.
  예외 하나 — 빈 탭은 조작할 페이지가 없으므로, 조작 허용이면 주 창이 알린 타일 끝에 빈 새 탭을 열고, 그 타일의 빈 탭에 주소를 넣고,
  메인 PC 에서 고르지 않은 빈 탭을 닫을 수 있다(사용자 결정 2026-12-21). 받는 것은 타일 열쇠와 빈 탭의 열쇠뿐이고 페이지 id 는 받지 않는다.
  메인 PC 에서 고른 탭은 바뀌지 않는다 — 고른 빈 탭에 넣은 주소만 그 자리에서 열리고, 나머지는 화면 밖에서 열린다.
  타일이나 창을 닫지 않는다. 조작 중인 기기 이름, AI 종류와 대기 여부는 허용된 페이지 목록에서만 표시한다.
  같은 창의 같은 브라우저 타일에서는 원격 기기 한 대 또는 로컬 AI 하나만 조작한다. 비어 있으면 첫 입력으로 시작한다.
  다른 기기나 AI가 조작 중이면 원격 사람은 **직접 조작하기**로만 인계받는다. 실행 중인 AI 동작 묶음이 끝나고 원래 화면이 유효할 때만 인계한다.
  같은 연결에서 페이지를 이동해도 조작을 유지한다. 5분간 입력이 없거나 공유 대상에서 빠지면 조작이 끝난다. 화면 요청과 마우스 호버만으로는 연장되지 않는다.
  우클릭과 더블클릭도 허용한다. 원격 사용자가 복사한 선택 문자열은 원격 기기의 클립보드에만 쓴다. 비밀번호 칸은 제외하며 잘라내기는 복사 후에도 선택이 같을 때만 한다.
  새 화면을 검사하고 첫 프레임을 받기 전에는 입력을 막고 이전 화면 번호로 온 입력을 버린다. 입력한 주소와 방문 기록의 목적지, 원격 클릭으로 요청한 새 창 주소는
  사용자 정보가 없는 HTTP(S)만 검사해서 같은 타일에 연다. Ctrl+클릭한 링크는 메인 창의 브라우저 탭 열기 경로로 보낸다. 앱 자신의 주소와 포트 포워드는 제외한다.
  임의 CDP · 스크립트 · 쿠키 · 프로필을 주고받지 않는다. 선택과 링크 확인에는 앱이 고정한 함수만 격리된 실행 환경에서 쓴다.
  MCP 호출자의 범위는 그대로다. 읽기는 조작권을 얻지 않는다. 다른 주체가 조작 중인 타일의 새 AI 조작은 원래 요청 시한 안에서만 기다린다. 기다리던 문서가 바뀌면 실행하지 않는다.
  사람이 **AI에게 맡기기**를 누르면 넘겨받았던 로컬 AI 타일의 같은 실행 회차에만 조작권을 돌려준다. 인계 전 대기하던 동작은 실행하지 않고 현재 페이지를 다시 읽는다.
  원격 입력으로 AI 대상을 지정하거나 새 대화 턴을 열지 않는다. 인계 대상은 연결의 조작이 끝나거나 AI가 작업을 마치면 지운다.
  AI 조작은 작업 종료 신호를 받거나 마지막 동작 묶음이 끝난 뒤 30초 동안 새 조작이 없으면 끝난다. 진행 중인 묶음은 끝까지 보호한다.
  `remote/deny.rs`에서 `remote_browser_share`와 영상 인코딩용 `remote_browser_source`는 HOME_ONLY, 조작 시작 · 상태 · 화면 · 구독 · 수신 확인 · 영상 요청 · 입력은 ALLOW다.
  프레임과 입력마다 권한을 다시 확인한다. AI 작업 기록은 공유 중인 문서의 동작 종류 · AI 종류 · 시각만 최근 12개까지 메모리에 둔다.
- 배치 거울에는 주소 · 제목만 싣는다. 공유가 꺼져 있거나 공유 보기의 [↗ 이 기기에서 열기]를 누르면 그 기기의 브라우저로 열 수 있다(메인 PC 의 로컬 서버 · html 은 중계로만).
  메인 PC 의 로컬 서버(전문 13 의 중계 대상)는 원격 창의 사람이 [여기서 보기] 를 누르면 그 타일 자리의 격리된 틀 안에 중계로 띄운다.
  이것은 원격 기기의 브라우저가 그 서버를 따로 여는 것이고, 메인 PC 타일의 페이지 · 프로필 · 로그인은 여전히 나가지 않는다. 틀 안의 페이지는 앱과 출처가 다르고
  원격 창을 다른 곳으로 보내지 못한다(`sandbox` — 최상위 이동 권한 없음 · 저절로 띄우지 않는다). 메인 PC 타일이 연 **로컬 html** 도 같은 단추로
  같은 틀 · 새 탭에 중계로 띄운다(2026-12-10 — 전문 13 의 폴더 대상 · 읽기만). 원격 창이 빈 브라우저 타일에 적는 주소는 넓히지 않는다(루프백 http 만).
- **원격 창은 빈 브라우저 타일만 연다**(2026-12-08 — `mirror/request.ts` 의 `paneShape`). 주소를 실은 브라우저 타일은 원격 요청으로 만들 수 없고,
  원격 창이 메인 PC 타일의 페이지를 움직이는 길(`web_tile_*`)도 없다. 원격 창에서 빈 브라우저 타일의 자리는 메인 PC 의 로컬 서버를 여는 화면이고,
  거기서 적은 주소는 메인 PC 로 가지 않는다(전문 13 의 중계로 그 기기에서만 연다).
- **앱은 페이지 자리가 움직이는 동안(탭 슬라이드 · 타일 배치 애니메이션)에 페이지 대신 그리려고만 페이지를 찍는다(`web_tile_snap` —
  마우스로 탭을 누르는 순간의 미리 찍기 포함).** 사진은 그 창의 메모리에만 있고 디스크 · AI · MCP · 메신저 · 원격 창으로 나가지 않으며,
  가림막이 오르면 버린다(`app/web-snaps.svelte.ts`).
- **페이지 아이콘(파비콘)은 브라우저가 PNG 로 바꾼 그림만 받아 그 창의 화면(타일 머리줄 · 탭 · 북마크 목록)에 보이고 북마크에만
  저장하며, AI · MCP · 메신저 · 원격 창으로는 나가지 않는다.** 예외 하나 — 화면 공유를 켜면 메인 PC 의 북마크(이름 · 주소 · 그 아이콘)를
  페어링한 기기의 원격 브라우저 화면(북마크 바 · 빈 탭 · 새 브라우저 타일의 시작 화면)이 읽는다(사용자 결정 2026-12-21). 주 창만
  알리고(`web_tile/bookmark_list.rs`), 원격 주소 검사를 지난 주소와 PNG 데이터 URL 아이콘만 싣는다. 원격에서는 고치지 못하고, 누르면
  지금 탭(메인 PC)에서 연다. 앱은 사이트에 따로 요청하지 않는다(WebView2 가 이미 받아 둔 그림을
  꺼낸다 — `web_tile/hook.rs` 의 `favicons`). 아이콘 주소는 프런트로 가지 않고, 그림은 프런트가 32px 안으로 다시 그린 PNG 데이터 URL
  로만 이 컴퓨터의 북마크(localStorage)에 남는다(`web/favicon.ts`). 타일 아이콘은 창의 메모리에만 있고 명세 · 배치 거울에 싣지 않는다
  (`app/web-favicons.svelte.ts`).
- **`web_tile_*` 명령은 그 페이지를 연 창에서만 통한다**(`web_tile/table.rs`). 원격 창은 `web_tile_*` 를 모두 거절한다(`remote/deny.rs` UNSUPPORTED).
  원격 창이 만드는 브라우저 타일은 빈 타일뿐이고(위), 거기서 누른 링크는 그 기기의 브라우저로 연다.
