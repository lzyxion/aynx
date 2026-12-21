# Contributing to Aynx

English · [한국어](CONTRIBUTING.ko.md)

## Pre-merge checks

Run the full checks once, when the change is complete and before you open a pull request. Intermediate commits need only a quick check of what you touched (`npm run check`, `cargo clippy --all-targets -- -D warnings`, the related tests).

Frontend changes must pass:

```sh
npm run check && npm run build && npm test && npm run check:cycles && npm run check:bundle
```

Rust changes (`src-tauri/`) must also pass:

```sh
cd src-tauri && cargo test && cargo clippy --all-targets -- -D warnings
```

Slow tests that start real git, shell or fake-server processes are skipped by default. If you changed a module that has them, also run `cargo test --features slow-tests <module>`. CI runs all of them.
Write `cargo test` output to a file rather than piping it (`| head` kills it with SIGPIPE).
Documentation-only changes need only `npm run check`.

## Code and documentation maps

[Code conventions](docs/conventions.md) · [Backend module map](docs/modules.md) · [Frontend module map](docs/modules-frontend.md) · [Documentation index](docs/README.md)

Design notes and work logs (`docs/log/`, `docs/internal/`, `docs/verification/`) live in a private repository, so links to them will not open here.

[Back to README](README.md)
