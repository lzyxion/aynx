# Aynx 기여 안내

[English](CONTRIBUTING.md) · 한국어

## 병합 전 검사

전체 검사는 수정을 모두 마친 뒤 풀 리퀘스트를 열기 전에 한 번 실행합니다. 중간 커밋에서는 수정한 부분만 가볍게 확인하면 됩니다(`npm run check`, `cargo clippy --all-targets -- -D warnings`, 관련 테스트).

프런트엔드를 수정했다면 다음 검사를 모두 통과해야 합니다.

```sh
npm run check && npm run build && npm test && npm run check:cycles && npm run check:bundle
```

Rust(`src-tauri/`) 코드를 수정했다면 다음 검사도 통과해야 합니다.

```sh
cd src-tauri && cargo test && cargo clippy --all-targets -- -D warnings
```

실제 git · 셸 · 가짜 서버 프로세스를 띄우는 느린 테스트는 기본으로 건너뜁니다. 그런 테스트가 있는 모듈을 수정했다면 `cargo test --features slow-tests <모듈>` 도 실행합니다. 전체는 CI 가 실행합니다.
`cargo test` 출력은 파일로 저장합니다. 파이프(`| head` 등)를 사용하면 SIGPIPE로 종료됩니다.
문서만 수정했다면 `npm run check`만 실행하면 됩니다.

## 코드와 문서 지도

[코드 관례](docs/conventions.md) · [백엔드 모듈 지도](docs/modules.md) · [프런트 모듈 지도](docs/modules-frontend.md) · [문서 색인](docs/README.md)

설계 노트와 작업 기록(`docs/log/`, `docs/internal/`, `docs/verification/`)은 비공개 저장소에서 관리하므로, 이 저장소에서는 해당 링크가 열리지 않습니다.

[README로 돌아가기](README.ko.md)
