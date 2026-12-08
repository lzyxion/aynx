# 보안 제약 (불변 — 사용자 명시)

[`AGENTS.md`](../AGENTS.md) 의 "보안 제약" 한 줄 요약의 전문이다. 요약과 어긋나면 여기 문장이 기준이다.
이 절들은 사용자가 명시한 불변이다 — 바꾸려면 사용자 결정이 필요하다.

<a id="inv-1"></a>
## 1. Aynx 세션 서버의 MCP 등록 범위

- **Aynx 세션 서버는 CLI 전역에 등록하지 않는다 — Aynx 가 띄우는 로컬 AI 타일(터미널 · 채팅 모양)과 감싸개가 있는 로컬 셸 타일(PowerShell · Git Bash · 셸 통합 켬 — 그 셸에서 친 `claude` · `codex`)에만 실리고 MCP 토큰은 사용자 CLI 설정 파일에 없다** — 로컬 AI 타일 가운데 **agy(Antigravity)의 터미널 모양에는 MCP 를 싣지 않는다**(agy 의 MCP 설정이 전역 · 프로젝트 파일뿐이라 세션 한정 수단이 없다 · `agent_args::mcp_agent`) · **agy 채팅 모양에는 세션 서버와 사람이 고른 외부 MCP 를 ACP 세션 열기 줄(`session/new` · `session/resume` 의 `mcpServers`)로 싣는다**(세션 서버의 토큰 자리는 전문 9 · 판정은 전역 `[ai] mcp_sessions_enabled` 하나 — `agent_mcp::chat_tile_pref_on` · 외부 MCP 는 Claude · Codex 채팅 타일과 같은 고르기 · 준비 — 대상 판정은 채팅 타일 능력 `agent_args::chat_mcp_agent` 이고 티켓이 남는 자리는 전문 3) → [docs/log/2026-10-03-mcp-sessions-inject.md](log/2026-10-03-mcp-sessions-inject.md) · [docs/log/2026-10-26-agent-enable.md](log/2026-10-26-agent-enable.md).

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
  **Run(앨범)은 사람이 [새 앨범]에서 첫 말을 보내는 Tauri 명령 `producer_album_start` 로만 열린다** — 사람이 정한 저장소 · 아티스트별 등급 · 허용 명령 ·
  수락 규칙 · 검증 · 한도를 Run 에 담고, 띄운 프로듀서 세대와 Run · 조정자 묶음 · 귀속을 한 잠금에서 확정한다(첫 말 전송 실패는 `sent:false` — 앨범은 남고 사람이 다시 보낸다).
  **범위는 사람만 정한다 — AI · MCP 에는 앨범을 열거나 구성을 넓힐 길이 없다**(시험 `album_opens_only_from_human_op` · `start_run_is_gone` ·
  `album_config_has_no_mcp_writer` · `run_without_album_is_inert`). **앨범 구성은 시작 때와 [앨범 권한]에서만 사람이 바꾼다**(Tauri `orchestration_album_widen` ·
  `_set` — 서버 `widens` 하나가 넓힘 판정 · `_set` 은 넓힘을 거절, 시험 `album_set_rejects_widening` · 다음 턴부터 지금 rev).
  **아티스트는 권한 없는 프로필**(이름 · 아이콘 · CLI · 종류 · 모델 · 강도 · 지침 — `orchestration-artists.toml` · 시험 `artist_has_no_permission`)이고,
  편집은 Tauri `orchestration_artist_set` · `_remove` 뿐(원격 ALLOW · 산 앨범의 멤버는 삭제 거절). MCP 에는 구성 · 아티스트 쓰기 도구가 없다 →
  [docs/log/2026-10-30-orchestration-album-first.md](log/2026-10-30-orchestration-album-first.md) 2절 · 3절 · 6절.
  **원격 세션의 AI 권한은 호스트 하나**(Off · Read · Ask · Auto · YOLO = 끔 · 읽기 · 승인 후 실행 · 허용 목록 자동 · 무엇이든 자동 — 이름은 모든 언어에서 이 영어 낱말 — 사람이 연 타일과
  헤드리스에 똑같이), 로컬 타일은 타일별 읽기 허용만(실행 대상 아님 · 기본 꺼짐 · AI CLI 타일도 같다), 호스트 목록에 없는 원격 타일은 끔 →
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
  채팅 모양 AI 타일의 MCP 상태 보기는 이름 · 상태 · 인증 낱말 · 도구 수 · "Aynx 가 더함" 표만 싣는다 — CLI 답에 든 브로커 티켓 · 환경 · 머리글 · URL ·
  명령 · 오류 글은 어댑터가 열지 않고 사건 · 스냅숏 · 로그 어디에도 남기지 않는다.
  사람이 연 모델 메뉴의 설정 읽기(Claude `get_settings`)도 실효 모델 · 강도 낱말만 꺼낸다 — 답에 함께 오는 사용자 CLI 설정(환경 값 · 훅 명령 등)과
  오류 글은 어댑터가 열지 않고 사건 · 스냅숏 · 로그 어디에도 남기지 않는다.

<a id="inv-4"></a>
## 4. 위임 범위 안에서만 실행

- **앱은 사용자가 명시적으로 위임한 범위 안에서만 실행한다** (규모에서 매
  쓰기의 실시간 감독은 불가능하다). 위임의 형식은 둘: (a) 그 자리 사람 승인, (b) 사전 정책
  (자동 승인)이되 **범위·한도가 명시된** 것(호스트 · DB 연결의 **YOLO** 는 범위 = 그 호스트 · 그 연결 전부 — 명령 정책 · 빈도 한도 없이,
  caps · 전체 스위치 · 감사는 그대로 → [docs/log/2026-10-23-approve-all.md](log/2026-10-23-approve-all.md)). 지켜지는 것: 원시 `send_command` 는 만들지 않는다(서버 op `ssh_exec` 도 아니다 —
  대상은 서버 표의 세션 id, 호출자는 GUI Rust 고정 조립 함수뿐, 프런트·MCP 명령 없음을 시험이 지킨다). **AI 문자열→PTY 길은 없다**.
  **AI 자유 글과 실행 입력의 경계 — AI가 작성한 자유 글을 새 작업 지시로 실행 재료에 싣는 앱 경로는 오케스트레이션 작업자·검토자의 헤드리스 턴뿐이다. 프로듀서 채팅에는 사람이 제출한 입력 외에 서버가 Run 장부에서 제한된 타입으로 만든 깨움 메시지만 새 사용자 턴으로 넣을 수 있다. MCP 결과·작업자 대화·보고·판정 본문을 그대로 채팅 입력으로 전달하는 경로는 두지 않는다**(사이드 채팅 stdin 은 사람 문자열 — 아래 ③ · 프로듀서 채팅 — 아래 ④ · 채팅 모양 AI 타일 — 아래 ⑤ ·
채팅 타일에서 턴 중에 사람이 보낸 글을 세션 서버가 쥐었다가 그 턴이 끝난 뒤 넘기는 것 · CLI 가 받지 않은 글을 다시 넘기는 것도 그 사람 글 그대로 한 번이다 — 서버가 글을 짓지 않는다).
  **사이드 채팅의 권한 답**(2026-11-20) — stdin 으로 가는 권한 답은 사람의 그 자리 결정, 또는 **사람이 그 채팅에 정한 모드(Manual · Auto) · 허용 목록**([이 채팅에서
  허용] 이 올린 종류)에 따라 세션 서버가 대신 낸 **허용**이다. 모드 · 목록을 바꾸는 길은 사람의 Tauri 명령(→ 세션 서버 op — 원격 창은 같은 문)뿐이고 MCP · 채팅
  토큰 · 타일 토큰 · AI 가 쓴 글에는 없다 · 허용 목록의 종류는 서버가 그 기다리는 요청에서 읽는다(프런트가 보낸 글자를 믿지 않는다). 대신 답하는 것은 카드가 되는
  네 종류(채팅 폴더 밖 읽기 · 파일 바꾸기 · 샌드박스 밖 명령 · 실은 외부 MCP 서버의 도구)뿐이고 대화형 도구 · 그 밖의 서버 요청은 Auto 여도 거절이며, CLI 쪽
  제한(Claude `--tools` 다섯 · Codex `read-only` 샌드박스 + `on-request`)은 그대로다 — Auto 는 범위를 넓히지 않고 사람이 그 채팅에 위임한 사전 정책이다(범위 = 그 채팅의
  그 네 종류). **예외 — agy(Antigravity) 사이드 채팅**(2026-12-02 사용자 결정): (가) agy 에는 CLI 쪽 도구 제한 · 샌드박스가 없다 — 띄울 때 agy 의 모드를
  `default` 로 고정하는 것이 전부다(세우지 못하면 띄우지 않는다). (나) 서버(세션 서버 안 고정 규칙 층 `side_chat::agy_side`)가 모드와 무관하게 카드 없이 내는 답은
  **고정 허용**(그 세션 열기 줄에 실제로 실은 Aynx 세션 서버의 읽기 일곱 — 채팅 토큰이 연결한 타일로 좁혀진다 · `by: fixed`)과 **고정 거절**(싣지 않은 MCP 서버의 도구 ·
  실은 Aynx 서버의 일곱 밖 도구 · 파일 읽기/검색(`read` · `search`) 밖의 비-MCP 도구 — 알림 `denied-by-policy` · **Auto 여도 거절**)이다. (다) 카드가 되는 것은 채팅 폴더 밖 읽기/검색(`read` · `search`) · 셸 명령 · 파일 편집 · 사람이
  사이드 채팅에 고른 외부 MCP 서버의 도구 넷이고, 그 넷에는 Claude · Codex 와 같은 **사람이 그 채팅에 정한 모드 · 허용 목록**(같은 저장 · 같은 op · 종류 `outsideRead` · `command` ·
  `fileChange` · `mcp:<서버>`)이 적용된다(2026-12-02 사용자 결정). agy 에는 CLI 쪽 제한이 없어 위의 "Auto 는 범위를 넓히지 않는다" 가 성립하지 않는다 — **agy 채팅의
  Auto 는 그 채팅의 모든 폴더 밖 읽기/검색 · 셸 명령 · 파일 편집 · 고른 외부 MCP 도구를 묻지 않고 허용한다.** (라) 사용자 자신의 agy 설정(권한 규칙 · 훅 · 규칙 파일 · 자체 MCP 서버)은 그대로
  적용되고, agy 가 신뢰한 폴더(채팅 폴더 `%APPDATA%\aynx\sidechat\…` 를 포함하는 폴더)의 편집은 `default` 여도 묻지 않는다 — 알고 받은 한계.
  사이드 채팅의 압축(`side_chat_compact`) · MCP 상태 읽기(`side_chat_mcp_status`) · 모델 메뉴의 설정 읽기(`side_chat_cli_settings`) · Codex 속도(`side_chat_set_tier` — stdin 없음)도 사람의
  Tauri 명령 하나씩이고(판 48 · 채팅 타일의 같은 op 와 같은 판정) 서버는 스스로 압축하거나 읽지 않는다. **채팅 모양 AI 타일의 권한 답은 사람의 그 자리 결정뿐**이다(창의 카드, 또는 메신저 다리의 [허용] · [거절] — 아래 메신저 다리). 서버가 대신 답하는 모드 · 허용 목록은 없다. [이 대화에서 늘 허용]은
  사람이 누른 CLI 자신의 세션 규칙(설정 파일에 쓰지 않음 — 서버가 대기 기록에서 고른 제안을 목적지 `session` 으로 고쳐 싣는다)이다. 입력 칸의 권한 모드 칩은 CLI
  자신의 모드(TUI 의 Shift+Tab)를 사람이 고르는 것이다. Claude 는 bypass · 묻지 않기를 내지 않는다. **Codex 는(2026-11-30 사용자 결정) 협업 모드(default · plan —
  `chat_tile_set_collab_mode`)와 CLI 자신의 권한(`readOnly` · `auto` = Ask for approval · `autoReview` = Approve for me · `fullAccess` — `chat_tile_set_perm_mode`)을
  따로 고른다**(칩 하나가 Plan 또는 권한 영어 이름을 보이고 팝오버에 둘 다 · 고른 뒤에도 열려 있다). 바꾸는 길은 그 타일의 사람 Tauri 명령(→ 세션 서버 op — 원격 창은 같은 문)뿐이고,
  Approve for me 의 자동 검토는 Codex CLI 자신이 하며 서버는 승인 답을 지어 쓰지 않는다. `fullAccess` 는 이 Codex 사람 타일 길에서만 열린다(전에는 금지) — 새 일반 권한 길이 아니고
  다른 클라이언트 · MCP · 채팅 · 타일 토큰 · 메신저 다리 · Claude 는 그대로 막힌다. 고르지 않은 값은 사용자 CLI 설정에서 물려받은 그대로이고, 옛 `plan` 값은 plan + `readOnly` 로 읽는다.
  새 타일은 사람이 칩에서 마지막으로 고른 모드로 시작한다(CLI 별 · 계획 모드 제외 · Codex 전체 접근도 칩에서 고른 값이라 이어진다 · AI · MCP 가 바꾸는 길 없음).
  계획 승인 · 질문 답도 같은 사람 결정 op 하나(`chat_tile_decide`)로만 간다.
  되감기도 사람 op 하나(`chat_tile_rewind` — 미리 보기 뒤 확인 · 턴 중 거절)이고 CLI 자신의 되감기만 쓴다(Claude `rewind_files` = 파일 · `rewind_conversation` = 대화 ·
  Codex `thread/revert` = 대화만). 서버는 스스로 되감지 않고, 앱은 체크포인트를 짓지 않고 사용자 저장소 · CLI 설정에 쓰지 않는다.
  **목표(goal)는 사람이 정하는 위임**이다 — 사람이 Codex 목표 글과 토큰 한도(고정 값 다섯 중 하나 · 반드시)를 정하는 것(`chat_tile_goal`)이 사람 결정이고, 그 뒤 CLI 가
  새 사람 글 없이 그 대화의 턴을 이어 연다. 범위 = 그 대화 · 그 목표 · 그 한도이고 도구마다의 권한 카드 · CLI 권한 모드는 그대로다. [중지]는 진행 중인 목표를 함께 멈춘다.
  서버는 목표를 스스로 정하거나 이어 하지 않는다(멈춤 · 지우기도 사람 단추뿐 — Aynx 밖에서 선 목표 포함). Claude `/goal` 은 사람이 친 글이고 한도는 CLI 의 것이다.
  검토(`chat_tile_review` — Codex · 같은 대화 안 · 사람이 대상을 고른다)도 사람 op 하나이고 앱은 git 을 부르지 않는다. → [docs/architecture.md](architecture.md#arch-orch-spawn) ③ · ⑤ 헤드리스 턴은 첫 지시
  (`spawn_worker`) · 이어지는 지시(MCP `send_prompt` = 같은 대화를 resume 하는 **새 턴** — `orchestration/resume.rs`)를 셸 없는 인자 배열의
  마지막(옵션 → `--` → 서버 머리줄 `[` 로 시작하는 지시)로만 싣는다. 대상은 **사람이 연 앨범의 Run 이 띄운 쓰기형 작업자**(`idle` ·
  대화가 끊기지 않았을 때 · 한 번에 한 턴 — 도는 중이면 `busy{attemptIds}` · 큐 없음 · 결과는 `started` 또는 `rejected{spawn-failed}` —
  예약 수락과 실제 시작이 나뉠 수 있다(생성 대기 상한을 넘으면 `started{launching:true}` · 뒤에 못 서면 그 턴이 `failed:spawn-failed` · `idle` · 사건으로 보인다 — 끝내 모르는 상태는 없다)). 셸 타일 · 사람이 연 타일 · 원격 타일 · 프로듀서 채팅 · 채팅 모양 AI 타일에는 길이 없다. 작업자에게는 권한 화면이 없다(비대화형 — 허용 밖은 CLI 가 거절하고
  작업자는 `report_done{blocked}` 로 알린다: 비종결 · worktree 유지 · 사람이 [앨범 권한]에서 넓히면 조정자가 같은 대화를 잇는다). **오케스트레이션 검증**: 검증 문자열은 사람만 설정한다
  (**[새 앨범]의 구성에서만** — 글자는 앨범 시작 때 Run 에 고정되고 도중에 바뀌지 않는다 · [앨범 권한]은 사람 확인 ↔ 자동 실행만 · MCP 로 정하거나 바꿀 수 없다). 실행 대상 코드는 AI 가 바꿀 수 있다 — 그래서 실행은 **사람 확인(후보별 — 후보 OID ·
  명령 해시 · 통합 머리에 묶임)** 또는 **사람이 켠 자동 실행 위임 범위 안에서만** 한다(자동은 '전부 자동' 과 같은 위험 등급 표시). 승인 ·
  실패 덮어쓰기는 Tauri 명령뿐(MCP 도구 없음). 검증은 사용자 권한 · 샌드박스 없이 돈다(OS 격리는 아직 없다 — 무인 검증의 임의 코드 실행 위험은 사용자가 수용했다) →
  [docs/log/2026-10-15-orchestration-integration-design.md](log/2026-10-15-orchestration-integration-design.md) 5절. 무인 검증(자동 실행)은
  후보마다 **지금 앨범 구성의 자동 실행 칸 · 저장소 신원**으로 다시 판정하고, 거둬졌으면 사람 확인으로 돌린다. 작업자의 권한은 **앨범 구성의 그 아티스트 등급 ·
  허용 명령**(편집은 [앨범 권한] Tauri 명령 · 원격은 넓힘만 REAUTH)을 **턴마다 지금 rev** 에서 읽고, 모델 · 강도 · 지침은 아티스트 목록의 지금 값이다
  (넓힘 · 좁힘 모두 다음 턴부터 · 도는 턴의 인자는 그대로 — 시험 `album_change_applies_next_turn`) — 남는 위험은
  그 역할의 권한과 사람 감독이 진다 → [docs/log/2026-10-16-orchestration-headless-design.md](log/2026-10-16-orchestration-headless-design.md) · AI 는 자기 실행을 **자가 승인 못 한다**(approve 는 Tauri 전용, MCP 아님 — 세션 서버로 가는 **승인 등급 프레임은
  `approve_operation` 하나만** 만들고(소스 훑기 시험), 서버가 만료·상한·정책·권한·빈도를 다시 판정한다 — 서버 안 자동 승인 진입점도 `approve_in(…, "auto")` 하나, 시험 `auto_approve_has_one_entry`) ·
  위임되지 않은 범위는 여전히 승인 대기. 쓰기(실행)는 단계가 아니라 **이미 선 기능**이다.
- **메신저 다리**(2026-11-19 사용자 결정 → [docs/log/2026-11-18-messenger-bridge.md](log/2026-11-18-messenger-bridge.md)) — 채널은 Telegram · Discord · Slack 셋이고(Discord · Slack 은 DM 만 — Discord 서버(길드)의 글 · 누름, Slack 채널의 글 · 누름은 버린다 →
  [docs/log/2026-11-19-discord-bridge.md](log/2026-11-19-discord-bridge.md) · [docs/log/2026-11-19-slack-bridge.md](log/2026-11-19-slack-bridge.md)) 채널마다 사람이 켠 것(`[messenger] telegram_chat` · `discord_chat` · `slack_chat` · 기본 끔 ·
  **켜기는 메인 PC 에서만**)이며 **채널마다 메인 PC 에서 6자리 코드로 짝지은 계정 하나**의 1:1 대화방 글만 받는다. 그 글은 **사람 입력**이다. 대상은
  **입력을 기다리는 로컬 AI 타일 두 모양뿐**이다 — 터미널 모양은 턴이 끝나 입력을 기다리는 AI CLI 타일(에이전트 상태 표에 항목이 없으면 거절하므로(`session-end` 가 항목을 지운다) 셸 타일 · CLI 가 끝난 타일 ·
  원격 타일 · 한 번도 턴이 끝나지 않은 타일에는 길이 없다), 채팅 모양(2026-11-29 사용자 결정)은 채팅 타일 표의 항목 가운데 쉬고(도는 턴 · 아직 턴을 열지 않은 다리 글 · 권한 · 계획 · 질문 카드 ·
  살아 있는 백그라운드 에이전트 · 진행 중인 목표 · 되감기 없음) 이어 갈 대화가 있는 것뿐이다(새 대화의 첫 말은 PC 에서). 채팅 모양에 넣는 글은 사람 op `chat_tile_send` 와 **같은 보내기 몸**으로만 가고
  (첨부 · 스킬 없음 · `/` 로 시작하는 글은 거절 · 프로세스가 없으면 그 몸이 띄운다), 다리는 그 타일의 다른 사람 op(끊기 · 모델 · 강도 · 권한 모드 · 압축 · 되감기 · 검토 · 목표 · 속도 · MCP 상태 ·
  설정 읽기 · 작업 멈추기 · 닫기)에 닿지 않는다(시험 `bridge_chat_tile_upper_bound`). 세션 서버 안에서 PTY 에 쓰는 길은 세션 op `write`(창)와 다리의 넣기 함수 **둘뿐**이다(시험
  `pty_writes_have_two_sites`) · **AI 문자열→PTY · 채팅 stdin 길은 여전히 없다**. 다리는 **타일 권한 카드**에 [허용] · [거절] 로 답할 수 있다 — 다리가 돌보는 타일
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
  AI 읽기 허용은 둘 다 타일별)(`src-tauri/src/tile_token.rs` — 세션 서버가 세션 `open` 에서 뽑아
  `(stream, sessionEpoch)` 에 묶는다: 요청마다 그 회차가 살아 있어야 하고 아니면 `stale-tile` · 회차가 바뀌거나 세션 회수 · 타일 닫기 때 폐기 ·
  F5 · 웹뷰 크래시 재부착은 그대로). **타일 토큰은 Run 을 열지도 이어받지도
  조율하지도 못한다** — 타일의 목록에 타일 도구 · 조율 도구가 없고, 불러도 서버가 거절한다(호출자 갈래에 타일이 없어 모르는 도구 — 시험
  `tile_token_cannot_open_or_coordinate`).
  **채팅 모양 AI 타일**은 세션이 없어 `crate::chat_token` 의 채팅 타일 토큰(종류 `tile` — `(채팅, 프로세스 세대)`)을 받는다. 범위는 터미널 모양
  AI 타일과 같고(13 + DB · 조율 없음), 값은 그 프로세스의 임시 `--mcp-config` · 환경에만 둔다 — 예외 하나: **agy(Antigravity) 채팅 타일은 ACP 세션 열기 줄
  (`session/new` · `session/resume` 의 `mcpServers` Bearer 머리글)로 받고, agy 는 그 값을 자기 대화 DB 파일(`~/.gemini/antigravity-cli/conversations/<대화 id>.db`)에 남긴다**
  (값은 `(채팅, 프로세스 세대)` 토큰이고 그 프로세스가 끝나면 서버가 거둔다 — 토큰 표는 메모리뿐). agy 터미널 모양 타일은 토큰을 받지 않는다.
  **agy 사이드 채팅도 같은 예외다** — 사이드 채팅 토큰(종류 `side` — 읽기 일곱 · 연결한 타일만)을 같은 세션 열기 줄로 받고 agy 대화 DB 에 남는다(함께 실은 외부
  서버의 실행 티켓 · 프록시 URL 도 그 줄에 든다 — 전문 3 의 agy 대화 DB 와 같은 자리).
  **조정자 토큰은 없다 — 조정자는 프로듀서 채팅의 채팅 토큰(종류 `producer`)에 서버 표가 붙인 역할**(Run 세대 ↔ 자리 묶음
  `Slot.coordinator = (gen, Seat{chat, proc})` — 묶음이 서는 길은 둘뿐: **사람의 앨범 시작 op**(`producer_album_start` — **Run 은 이 길로만 열린다** · 띄운 세대 · 묶음 · 귀속과 Run 이 한 잠금에서) ·
  조정자 없는 멈춘 Run 을 **그 앨범에 귀속된** 프로듀서 채팅이 `adopt_run`(세대 +1 · 알림 `run-adopted` · 판정은 `adopt_verdict` 하나 · 시간 한도 · 보류는 `not-adoptable` · 사람 [재개] 는
  조정자가 있어야 선다 — 없으면 `no-coordinator`)). 프로듀서 채팅은 사람이 오케스트레이션 탭에서 연 것뿐이다(Tauri `producer_album_start` · `producer_chat_open` · AI · MCP 에는 길이 없다) ·
  귀속의 자리는 Run 파일의 `producers`(채팅 하나 = 앨범 하나 `already-produced` · 귀속은 사람의 앨범 시작 · [새 프로듀서로 이어받기] op 만 세운다 ·
  `adopt_run` 은 토큰의 앨범 하나만 `out-of-scope:run`).
  **프로듀서 호출의 신원은 HTTP 인증 시 확정한 채팅 ID와 재사용하지 않는 프로세스 세대이며, 요청 처리 중 현재 세대로 바꾸지 않는다. 조정자 역할은 그 신원과 Run 세대의 서버 묶음으로만 부여한다. 앨범 시작과 adopt_run은 묶음을 확정하는 잠금 안에서 인증 신원의 유효성과 논리적 채팅의 앨범 귀속을 다시 확인한다. 논리적 채팅 하나는 앨범 하나에만 귀속되며, 프로세스 재시작·재부착·모델 변경으로 귀속을 초기화하지 않는다.**
  (잠금 안 확인이 실패하면 `not-a-tile` — 낱말은 옛 이름 그대로.)
  **프로세스 종료 시 해당 세대의 토큰을 먼저 회수하고 그 세대의 조정자 묶음을 해제한 뒤 재시작 가능한 종료 상태를 알린다. 옛 세대의 지연된 요청과 정리는 새 세대에 영향을 주지 않는다. adopt_run은 귀속 복원과 자동 재개를 구분하며, 사람이 일시정지한 Run은 귀속을 복원해도 사람이 재개하기 전까지 멈춘 상태를 유지한다. 서버 재시작으로 orphaned가 된 Run의 권한은 대화 resume으로 복원하지 않는다.**
  (묶음 해제 = 그 자리의 `wait_run` 취소 · 잠정 커서 되돌림.) 묶음은 프로세스 끝(사람의 [프로듀서 끝내기] 포함 — 토큰 칸 먼저) · 중단 · Run 끝 · 세대 교체 때 곧바로 푼다 · **조율 요청은 예상 `runId` · `gen` 이 묶음과 맞을 때만**: `stale-run` · `stale-generation` ·
  `run-ended` · `not-coordinator`. `adopt_run` · `complete_run` 의 멱등 기록은 **역할 판정보다 먼저** `(chat, ProcId, requestId)`
  로 찾는다(`chat_token::with_request` — 그 세대의 토큰 칸 · 성공 뒤 · Run 이 끝난 뒤의 재시도도 처음 결과 · 프로세스가 바뀐 뒤의 재시도는 `already-produced{runId}`).
  앨범 시작은 `(chat, clientId)` 로 처음 확정 답(`sent:false` 포함)을 돌려준다(확정 전 오류는 재시도 가능). 작업자 토큰(판정형 턴은 검토자 토큰 — 같은 규칙)은 **턴마다** 뽑고 **그 턴의 프로세스 트리 종료가 확인된 뒤에**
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

<a id="inv-10"></a>
## 10. 대화 기록의 MCP 출구

- **대화 기록이 MCP 로 나가는 길은 조정자 `read_worker` 하나 — 자기 Run 작업자의 고정 대화만**(처음 받은 대화 id · 그 CLI 대화 폴더 안 · 기록된 cwd = 그 worktree). 다른 대화(사람 타일 · 다른 Run · 작업자가 옮겨 간 대화)의 기록은 MCP 로 나가지 않고, 본문은 로그 · 감사 · 영속 파일 · `Debug` 에 없다 → 같은 설계 C-6.
- **터미널 화면 거울은 이 출구에 들지 않는다 — 사람이 준 읽기 권한을 따른다.** AI CLI 타일의 화면(그 대화가 보이는 글자)은 다른 타일과 똑같이 세션 읽기 도구(`get_scrollback` · `get_session_snapshot` …)로 읽힌다: 로컬 타일은 타일별 'AI 읽기 허용'(기본 꺼짐 — AI CLI 타일도 같다), 원격은 호스트 AI 권한([전문 2](#inv-2)). 읽히는 것은 화면 글자뿐이고 CLI 가 남긴 대화 기록 파일은 아니다. 채팅 모양 AI 타일은 거울이 없어 MCP 로 읽히지 않는다(본문을 거울에 싣지 않는다).

<a id="inv-11"></a>
## 11. 원격 타일과 신호 전용 토큰

- **원격 타일에는 MCP 토큰을 주지 않는다 — 신호 전용 토큰(스트림별)만.** 훅은 앱이 건 `-R`
  (양쪽 끝 루프백)로 `/agent-signal` 에 닿고, 그 토큰은 그 타일의 상태 점 신호에만 통한다(세션이 닫히면 거둔다) →
  [docs/log/2026-09-24-remote-agent-signals.md](log/2026-09-24-remote-agent-signals.md).
  받는 타일: **앱이 AI 를 띄운 타일, 또는 호스트의 에이전트 활성화(`sessions.toml` `agent`)가 켜졌으면 그 호스트의 모든 원격 타일**
  (손으로 띄운 CLI · 재접속 · tmux 포함 · 빠른 접속은 토글이 늘 끔) — **호스트 AI 권한은 관여하지 않는다**(판정은 세션 서버 `ssh/open.rs` `signal_stream` 한 곳, 프런트는 스트림 id 만) →
  [docs/log/2026-10-27-signal-by-agent.md](log/2026-10-27-signal-by-agent.md) ·
  [docs/log/2026-10-26-agent-enable.md](log/2026-10-26-agent-enable.md).
  원격의 주소·토큰은 서버 파일 `~/.config/aynx/signal/<스트림>.env`(0600, 접속마다 원자 교체)로 전달하고 **셸에는 스트림 id 만**
  export 한다(에이전트 활성화 호스트는 + PATH 심 폴더 — 비밀 아님 · 셸 통합 끔·SFTP 실패 때만 예전 export 폴백 — `src-tauri/src/remote_signal_file.rs`).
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

<a id="inv-12"></a>
## 12. 에이전트 포워딩

- 에이전트 포워딩은 **호스트별 옵트인(기본 꺼짐)**, 헤드리스 위임 접속에는 없다 →
  [docs/log/2026-09-23-agent-forwarding.md](log/2026-09-23-agent-forwarding.md).

<a id="inv-13"></a>
## 13. 원격 웹 클라이언트

- **원격 웹 클라이언트는 tailnet 안 브라우저와 Aynx Android 앱만** — 관문(`src-tauri/src/remote/`)은 **127.0.0.1 에만** 묶이고 노출은 사용자가 직접 건, 또는 메인 PC 설정 화면의 [연결]로 건
  `tailscale serve` 가 한다(앱 실행은 고정 인자 · Funnel 길 없음 · 메인 PC 전용 — `remote/serve.rs` · Funnel 이 그 포트를 내보내면 열지 않는다). 신원은 **메인 PC 사람이 6자리 코드를 보고 [허용] 한 기기 페어링
  토큰**(Tailscale 헤더는 참고), 원격 창은 자기 가림막을 걷고 연결된 동안만 창으로 센다(마스터 암호는 선택 — 없으면 단추). 원격 창은
  메인 PC 창과 동등하되 **앱 명령의 문은 `remote/deny.rs` 하나**(표 넷 — 명령마다 정확히 하나, 시험이 `generate_handler!` 와 맞춘다):
  메인 PC 전용 = 볼트 마스터 바꾸기·전체 삭제 · 기기 페어링 답 · 앱 업데이트(`update_*` — 찾기 · 받기 · 설치 · 건너뛰기) · 자동 승인 정책(`[automation]`) · `tailscale serve` 걸기·끄기 · 원격 접속 켜기·이름·포트(끄기·기기
  폐기는 원격도 된다) / 재확인 = 작업안 승인·AI 권한 올리기는 **마스터가 있으면 다시 묻고, 한 번 맞히면 그 원격 세션에서 5분 동안은 다시 묻지 않는다**
  (고정 창 — 쓴다고 늘지 않고, 잠그거나 세션이 끝나면 사라진다 · 원격 가림막 걷기는 유지를 시작하지 않는다 · 표는 여전히 명령마다 1회용 — 암호는 HTTP 몸으로만,
  ws·로그에 없음) / 프로듀서 채팅 명령(`producer_chat_*`)은 ALLOW(사람의 말 · 결정 · 끊기 — `decide` 는 허용 목록 두 카드에만 뜻 · 앨범 시작 `producer_album_start` · 앨범 권한 넓힘 `orchestration_album_widen` 은 REAUTH ·
  앨범 영구 삭제 `orchestration_delete_archived` · 앨범 병합 `orchestration_merge` 는 REAUTH(병합 미리 보기는 ALLOW) · 넓힘 없는 변경 `orchestration_album_set` · 기본값 읽기 · 아티스트 명령 · 이름 변경 · `producer_fork_probe` 는 ALLOW — 서버가 다시 판정) / 사이드 채팅 명령(`side_chat_*` · `side_chats_*`)도 ALLOW(권한 카드 `side_chat_decide` 포함 · 재확인 없음 → [docs/log/2026-11-01-remote-side-chat.md](log/2026-11-01-remote-side-chat.md)) / 채팅 타일 명령(`chat_tile_*`)도 ALLOW(권한 카드 포함 · 재확인 없음 — 예외 하나: CLI 가 스스로 턴을 이어 여는 목표 정하기 · 이어 하기 `chat_tile_goal_start` 는 REAUTH ·
  멈춤 · 지우기 `chat_tile_goal_stop` 은 ALLOW). 플러그인은 `capabilities/remote.json` ACL 이 막고, 그 ACL 이 연 **이벤트 emit 은 이름으로 다시 거른다**(`deny::REMOTE_EMIT`
  넷만 — 기본 거절 · 메인 PC 리스너가 받는 순간 일을 하는 이벤트를 원격이 못 낸다). 메인 PC 에는 원격이 열 때 OS 알림 + 상태바 "원격 접속 중"
  (둘 다 끌 수 없다). 볼트 값·MCP 토큰·웹훅 URL · 봇 토큰은 여전히 원격으로 나가지 않는다 →
  [docs/log/2026-10-15-remote-web-client-design.md](log/2026-10-15-remote-web-client-design.md).
- **원격 기기의 브라우저가 메인 PC 의 로컬 서버를 여는 길은 앱의 중계 하나다**(2026-12-07 — `remote/relay.rs` · `relay_rules.rs`). 페어링하고 잠금을 푼 기기만
  지나고, 대상은 메인 PC 의 루프백 주소뿐이며(앱 자신의 포트 · 포트 포워드가 듣는 포트는 제외 — 전문 7 은 그대로다), 켜는 것은 메인 PC 에서만 한다(기본 꺼짐 ·
  `remote_relay_connect` · `remote_relay_off` 는 메인 PC 전용 · 설정 `[remote] relay` 켜기도 `settings_home_only` 가 거절). 관문 쿠키는 대상 서버로 넘기지 않는다.
  중계는 관문과 따로 듣는 127.0.0.1 리스너이고 tailnet 쪽은 `tailscale serve --https=8443` 하나다(Funnel 이 내보내면 열지 않는다). 대상을 정하는 것은 앱이 낸
  **1회용 표**뿐이다(`remote_relay_ticket` — 원격 창의 사람이 누른 주소 하나 · 중계된 페이지는 대상을 바꾸지 못한다). 중계된 페이지는 원격 기기 브라우저의
  **따로 탭**이나 원격 창 타일 자리의 **격리된 틀**에 뜬다(전문 15 의 예외 — 틀은 최상위 이동 권한이 없고 앱과 출처가 다르다 · 중계된 페이지를 품을 수 있는 것은
  관문 출처뿐이고 관문 자신은 어떤 틀에도 들어가지 않는다) → [docs/log/2026-12-07-remote-local-server-relay.md](log/2026-12-07-remote-local-server-relay.md).
- **tailnet 밖에서 앱에 닿는 길은 메신저 다리 하나뿐이다**(2026-11-19) — 범위는 전문 4 의 것(입력을 기다리는 로컬 AI 타일 — 터미널 모양 · 채팅 모양 — 에 글 · 그 타일 권한 카드의 허용 · 거절)이
  전부이고 앱 명령의 문(`remote/deny.rs`)을 지나지 않는다(Tauri 명령을 부르지 못한다). 원격 창은 다리를 켜지 못한다(`[messenger] telegram_chat` · `discord_chat` · `slack_chat` 켜기는
  `settings_home_only` 가 거절 · 끄기는 된다). 원격 창에 열린 다리 명령은 상태 읽기 · 시험 한 통 · 타일 이름표 알리기(`messenger_bot_label` — 서버가 표시
  글자를 적기만 한다)뿐이고(알림 보내기 `messenger_send` 는 예전 메신저 알림의 길 그대로), 토큰 · 계정 · 넣기 · 카드 결정으로 가는 것은 없다.
- **Aynx Android 앱(`android/`)은 같은 관문을 여는 껍데기다**(2026-12-08) — 페어링 · 원격 가림막 · `remote/deny.rs` 를 브라우저와 똑같이 지나고, 앱 때문에 관문에 생긴 길은 없다(새 경로 · 새 명령 · 새 토큰 없음). 앱이 여는 주소는 `https://<이름>.ts.net` 하나이고(디버그 빌드만 루프백 http), 그 출처 밖으로 가는 이동은 기기의 브라우저로 넘긴다. 페이지와 앱 사이의 다리(`AynxAndroid`)는 **관문 출처의 주 프레임에만** 열리고 하는 일은 기기 쪽 일곱뿐이다 — 폰 알림 띄우기 · 받은 파일을 내려받기 폴더에 저장 · 클립보드 글자 읽기 · 쓰기 · 화면 가장자리 색 · 생체 인증으로 마스터 암호 넣기(사람이 켠 때만 · 잠금 해제 쪽과 재확인에서 · [전문 2](#inv-2) 의 예외) · 다른 앱이 공유한 글 · 파일을 페이지에 건네기(앱은 쥐고 있다가 페이지가 가져간다. **사람이 Aynx 화면에서 넣을 곳을 눌러야 들어가고 입력 칸에 넣기만 한다 · 보내지 않는다.** `content://` 만 받고 앱 자신의 파일은 받지 않는다. 파일 첨부는 원격 창의 기존 명령으로 가니 관문에 새 길은 없다) · 상시 알림(백그라운드 연결 유지)에 AI 타일의 실행 중 · 권한 대기 수 붙이기(**숫자 둘만 건넌다.** 타일 이름 · 대화 글은 건너지 않고 알림 글은 앱이 제 문자열로 만든다. 답이 없고 앱 쪽에서 실행되는 것도 없다). 다리로 앱 명령을 부르거나 쿠키 · 토큰을 읽는 길은 없다. 기기 토큰(쿠키)은 앱의 WebView 저장소에만 있고 기기 백업에서 뺀다. 백그라운드 연결 유지는 포그라운드 서비스로 소켓을 붙들 뿐이고(푸시 서버 없음) 원격 세션의 무입력 시한은 그대로다.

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
  프로토콜 · 초기화 스크립트를 걸지 않으며 웹 메시지 · 호스트 객체를 끈다. 앱이 페이지에서 돌리는 스크립트는 바탕색 읽기 하나뿐이다.
  페이지 프로필(`web-profile`)은 앱 웹뷰와 따로이고, 사이트 데이터 지우기는 그 프로필만 지운다 → `src-tauri/src/web_tile.rs` 머리말 ·
  [docs/log/2026-12-05-browser-tile-plan.md](log/2026-12-05-browser-tile-plan.md).
- **페이지가 갈 곳과 쓸 권한은 좁다.** 주소 문은 http · https · about:blank 하나(`web_tile/url.rs`)이고, 사이트 권한 요청은 모두 거절하며,
  SmartScreen 은 켠 채다. 다운로드는 WebView2 기본(받기 폴더)이다.
- **새 창은 사람의 입력이 확인될 때만 연다**(WebView2 의 `IsUserInitiated` 와 그 순간의 실제 입력 · `web_tile/popup.rs` 의 `human`). 팝업도
  페이지와 같은 프로필 · 같은 막음을 받고, WebView2 기본 팝업은 쓰지 않는다.
- **AI 는 페이지를 조작하지 않고, 페이지 내용 · 주소는 AI · MCP · 메신저로 나가지 않는다.** 세션 서버 · MCP 는 브라우저 타일을 모른다.
  원격 창에는 메인 PC 브라우저 타일의 페이지를 그리지 않는다. 배치 거울에는 주소 · 제목만 실어 자리 표시로 보이고, 원격 창은 그 주소를 그 기기의 브라우저로 열 수 있다.
  **예외는 하나다**(2026-12-07) — 메인 PC 의 로컬 서버(전문 13 의 중계 대상)는 원격 창의 사람이 [여기서 보기] 를 누르면 그 타일 자리의 격리된 틀 안에 중계로 띄운다.
  이것은 원격 기기의 브라우저가 그 서버를 따로 여는 것이고, 메인 PC 타일의 페이지 · 프로필 · 로그인은 여전히 나가지 않는다. 틀 안의 페이지는 앱과 출처가 다르고
  원격 창을 다른 곳으로 보내지 못한다(`sandbox` — 최상위 이동 권한 없음 · 저절로 띄우지 않는다).
- **원격 창은 빈 브라우저 타일만 연다**(2026-12-08 — `mirror/request.ts` 의 `paneShape`). 주소를 실은 브라우저 타일은 원격 요청으로 만들 수 없고,
  원격 창이 메인 PC 타일의 페이지를 움직이는 길(`web_tile_*`)도 없다. 원격 창에서 빈 브라우저 타일의 자리는 메인 PC 의 로컬 서버를 여는 화면이고,
  거기서 적은 주소는 메인 PC 로 가지 않는다(전문 13 의 중계로 그 기기에서만 연다).
- **앱은 페이지 자리가 움직이는 동안(탭 슬라이드 · 타일 배치 애니메이션)에 페이지 대신 그리려고만 페이지를 찍는다(`web_tile_snap` —
  마우스로 탭을 누르는 순간의 미리 찍기 포함).** 사진은 그 창의 메모리에만 있고 디스크 · AI · MCP · 메신저 · 원격 창으로 나가지 않으며,
  가림막이 오르면 버린다(`app/web-snaps.svelte.ts`).
- **페이지 아이콘(파비콘)은 브라우저가 PNG 로 바꾼 그림만 받아 그 창의 화면(타일 머리줄 · 탭 · 북마크 목록)에 보이고 북마크에만
  저장하며, AI · MCP · 메신저 · 원격 창으로는 나가지 않는다.** 앱은 사이트에 따로 요청하지 않는다(WebView2 가 이미 받아 둔 그림을
  꺼낸다 — `web_tile/hook.rs` 의 `favicons`). 아이콘 주소는 프런트로 가지 않고, 그림은 프런트가 32px 안으로 다시 그린 PNG 데이터 URL
  로만 이 컴퓨터의 북마크(localStorage)에 남는다(`web/favicon.ts`). 타일 아이콘은 창의 메모리에만 있고 명세 · 배치 거울에 싣지 않는다
  (`app/web-favicons.svelte.ts`).
- **명령은 그 페이지를 연 창에서만 통한다**(`web_tile/table.rs`). 원격 창은 `web_tile_*` 를 모두 거절한다(`remote/deny.rs` UNSUPPORTED).
  원격 창이 만드는 브라우저 타일은 빈 타일뿐이고(위), 거기서 누른 링크는 그 기기의 브라우저로 연다.
