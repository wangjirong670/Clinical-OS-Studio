# Contributing to Clinical-OS Studio

Thank you for your interest in **Clinical-OS Studio**. Before opening an issue or pull request, please read [`AGENTS.md`](AGENTS.md) and [`DESIGN.md`](DESIGN.md).

## Architectural Bar

All changes are evaluated against Clinical-OS Studio's non-negotiable UI invariants and thin-client discipline:

1. **Pure HTTP/SSE protocol client**: Zero Git operations, zero duplicate verification logic, and zero plaintext API key persistence in the frontend or Tauri Rust shell.
2. **Honest three-light gate & Confirm · Record**: Never fail-open or soften 🔴 `FAIL` / 🟡 `UNVERIFIED` states; keep `context_excerpt` expanded by default for 🟢 `PASS`; label out-of-repo attachments observation-only; never use legally misleading signature terms ("实名签核" / "电子签名").
3. **Calm paper aesthetic & thin Tauri shell**: Use CSS Design Tokens (`src/styles/tokens.css`) and `getBrandingConfig()` with zero hardcoded colors or brand strings; keep `src-tauri` strictly `<= 420` non-test Rust LOC with zero forbidden crates (`reqwest`, `git2`, `tauri-plugin-fs`, Ant Design, MUI, xterm, etc.).

## License & Attribution (`Apache-2.0` + `NOTICE`)

Copyright (C) 2026 **wangjirong670**.

- Contributions submitted to this repository are licensed under the **Apache License, Version 2.0** ([`LICENSE`](LICENSE)) in accordance with Section 5 of Apache-2.0.
- All derivative works and white-label redistributions must retain the attribution and license separation notices in [`NOTICE`](NOTICE).
- Core runtime changes (`clinical-os` engine, ledger, verification gate) belong in the separate [`Clinical-OS`](https://github.com/wangjirong670/Clinical-OS) (`AGPL-3.0-only`) repository.

## Required Local Checks

```bash
npm run typecheck
npm run check:redlines
npm test
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
```

Please keep commits scoped by intent and never commit `_refs/`, `.env` files, API keys, copyrighted textbook dumps, or real patient PHI/PII.
