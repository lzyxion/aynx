<p align="center">
  <img src="static/logo.png" alt="Aynx" width="160">
</p>

<h1 align="center">Aynx</h1>

<p align="center">
  <b>Hyprland 감성의 AI 코딩 에이전트 작업 공간.</b><br>
  에이전트, 셸, SSH, 파일, DB, 웹 페이지를 타일로 나란히 띄웁니다.
</p>

<p align="center">
  <a href="README.md">English</a> · 한국어
</p>

<p align="center">
  <sub>디자인은 <a href="https://github.com/end-4/dots-hyprland">end-4/dots-hyprland</a>를 참고했습니다.</sub>
</p>

## 주요 기능

- **Hyprland 스타일 타일링** — 간격과 둥근 모서리를 갖춘 이진 분할 타일을 키보드·마우스로 조작합니다.
- **월페이퍼 기반 테마** — 월페이퍼에서 추출한 Material 3 색상, 글래스·평면 패널, 바꿔 쓰는 테마 프로필을 지원합니다.
- **사이드 채팅** — 작업 화면 옆에서 터미널 세션을 연결해 AI에게 묻습니다.
- **세션 판** — 모든 탭과 타일 상태를 한눈에 보고, 클릭으로 이동하거나 드래그로 옮깁니다.
- **AI 제안, 사람 승인** — 타일에서 Claude Code와 Codex를 실행합니다. SSH 호스트·DB별 승인 범위 안은 자동 처리하고, 범위 밖은 승인 후 실행합니다.
- **오케스트레이션** — 프로듀서 AI가 *앨범*을 *트랙*으로 나누고, 아티스트가 각자의 git worktree에서 작업하면 검토자가 확인한 뒤 `main`에 병합합니다.
- **원격 접속** — Tailscale 안의 폰이나 다른 PC에서 접속해 PC 타일에 메시지를 보내고 알림을 받습니다.

[전체 기능 보기](docs/features.ko.md)

## 시작하기

창 가장자리에 마우스를 대면 숨은 독 세 개가 열립니다.

- **왼쪽 끝**: 런처 독 — 셸, Claude Code, Codex, 호스트, 프로젝트, DB (`Ctrl+Shift+H`)
- **오른쪽 끝**: 사이드 채팅 (`Ctrl+Shift+[`)
- **아래 가운데**: 즐겨찾기
- **단축키**: `Ctrl+Shift+A`로 AI 에이전트 열기, `Ctrl+Shift+P`로 전체 명령 보기

<p align="center">
  <img src="docs/images/hidden-docks.png" width="640" alt="숨은 독이 열리는 곳">
</p>

## 상태

- 활발히 개발 중인 개인 프로젝트로, 호환되지 않는 변경이 있을 수 있습니다.
- **Windows 11**(WebView2)만 지원하며 설치 관리자는 **서명 없음** 상태입니다. Linux·macOS 지원은 미정입니다.
- **Claude Code**, **Codex**, **Antigravity**(`agy`, 실험 기능 · 이 PC 전용)를 지원합니다.
- 로컬 에이전트는 Windows 네이티브 설치가 필요하며, WSL은 일반 셸 타일로만 지원합니다.

## AI 에이전트와 내 계정

- 사용자가 직접 설치·로그인한 공식 `claude`·`codex`·`agy` CLI를 수정 없이 실행하며, 문서화된 플래그·훅·MCP 설정만 사용합니다.
- CLI 자격 증명을 읽거나 저장·전달하지 않으며, 모델 요청을 직접 보내지 않습니다.
- 터미널·AI 타일은 대화형으로, 사이드 채팅·오케스트레이션은 비대화형(`claude -p`, `codex exec` / `app-server`)으로 실행하며 사용량은 본인 요금제나 API 키에서 차감됩니다. Antigravity 타일·사이드 채팅은 `agy acp`를 사용합니다(오케스트레이션 미사용).
- 사용은 각 제공사 약관을 따릅니다: [Anthropic](https://code.claude.com/docs/en/legal-and-compliance) · [OpenAI](https://openai.com/policies/terms-of-use/) · [Google](https://antigravity.google/terms). Aynx는 이들 회사와 제휴하거나 보증받지 않았습니다.

## 다운로드

[최신 릴리스](https://github.com/lzyxion/aynx/releases/latest)에서 받을 수 있습니다.

- `Aynx_<버전>_x64-setup.exe` — 현재 사용자 설치
- `Aynx_<버전>_x64_en-US.msi` — 모든 사용자 설치
- `Aynx_<버전>_android.apk` — Android 원격 앱 (Android 10 이상 · 직접 설치)

서명되지 않은 설치 관리자라 Windows SmartScreen 경고가 뜰 수 있습니다. **추가 정보 → 실행**을 선택하세요.

## 소스에서 빌드

Node.js, npm, stable Rust([Tauri 사전 준비](https://tauri.app/start/prerequisites/)), WebView2 런타임(Windows 11 기본 설치)이 필요합니다.

```sh
npm ci
npm run tauri dev     # 개발 빌드 (설치한 앱과 별도 실행)
npm run tauri build   # 설치 관리자: src-tauri/target/release/bundle/{nsis,msi}/
```

## 문서

[전체 기능](docs/features.ko.md) · [보안](docs/security.ko.md) · [취약점 신고](SECURITY.ko.md) · [기여 안내](CONTRIBUTING.ko.md)

## 라이선스

[MIT](LICENSE)
