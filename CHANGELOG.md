# Changelog

All notable changes to **Clinical-OS Studio** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed (Clinical-OS v1.0.0 / LuoYin Kernel ABI Cutover)
- **Minimum Compatible Core Raised to `Clinical-OS >= v1.0.0`** (built on the pure-Rust `LuoYin` kernel ABI):
  - Switched all ledger/case endpoints from `/api/cases/*` to `/api/ledgers/*` (`ledger_id`), operator instructions from `/api/clinician` to `/api/operator`, and session header parsing from `x-clinical-session-id` to `x-luoyin-session-id`.
  - Updated `/api/health` contract check to require `abi_version` and surface a clear upgrade prompt (plus one-click `v1.0.0` download in desktop mode) when connected to legacy `v0.6/v0.7` cores or backends returning `404` on `/api/ledgers`.
  - Updated Tauri desktop core downloader (`src-tauri/src/backend.rs` & `src/desktop/bridge.ts`) to pin `Clinical-OS v1.0.0` release archives while preserving the zero-bundling `AGPL-3.0-only` consent flow, and matched lowercase `clinical-os listening on` stdout port discovery.
  - Updated `Posting-Kind` enum from `visit` to `entry | estimate-change | correction`, added optional `X-Clinical-Encounter` tuple trailer (`outpatient | follow-up | inpatient | emergency | consultation`), enforced required objective `body` for `correction` records, and handled Slot 2 `HTTP 403 policy_denied`.
  - Adapted `/api/doctor` (`ledgers` section + `distro_version` / `kernel_abi_version`), `/api/provider/config`, `/api/sources`, `/api/sources/mounts`, `/api/mcp/reload`, and `user_message` transcript records to live `v1.0.0` payloads.

### Added
- **Dual-Axis Timeline & `refs/notes/verify` Viewer**: Added event-axis (`Occurred-At`) vs posting-axis (`Confirmed-At`) toggle in `TimelineLedgerPanel`, on-demand `GET /api/ledgers/{ledger_id}/notes/{commit_oid}` verification report loading, and `kind: "custom"` (`clinical_dose_unit`) check rendering.
- **New Transport Primitives**: Added `getBranchDiff`, `saveBranchProposal`, and `getVerifyNote` in `src/transport/ledgers.ts`.

## [0.1.0] - 2026-12-19

> **First Public Desktop & Web Release**: Standalone `Apache-2.0` pure-protocol workbench for [`Clinical-OS Core >= v0.7.0`](https://github.com/wangjirong670/Clinical-OS/releases/tag/v0.7.0) with zero core bundling, first-run `AGPL-3.0-only` consent download + SHA-256 verification, and 3-OS Tauri 2 desktop installers.

### Added
- **Calm Paper 3-Column Clinical Workbench (`src/features/{shell,chat,composer,review,archive,infra}`)**:
  - Neutral paper light theme and dark reading room theme with adaptive light-blue / dark-gold accent palettes, comfortable & compact densities, and WCAG AA `>= 4.5:1` contrast locks (`src/config/theme.ts`).
  - Borderless streaming consultation pane with parallel folded thinking, tool call, read-only `subagent`, and MCP execution traces.
  - On-demand right drawer with per-file Diff review (`@pierre/diffs`), chronological dual-timestamp timeline ledger with immutable red-ink `correction` highlighting and `Corrects-Commit` cross-linking, and read-only source/observation viewer.
- **Strict Three-Light Verification Gate & Human Confirm · Record**:
  - Faithful four-state gate mapping without fail-open: 🔴 `FAIL` hard-blocked (HTTP `422`), 🟡 `UNVERIFIED` gated behind explicit human acknowledgement (HTTP `428`), ⚪ pure clinical records pass without alert fatigue, 🟢 `PASS` expands verbatim `context_excerpt` by default, and out-of-repo attachments are permanently labeled observation-only.
  - Zero-LLM direct human posting to `MainGate` (`Confirm · Record`) with collapsible audit provenance (`Commit SHA`, `Report SHA-256`, Git trailers).
- **Multi-Provider Profiles & Daily Productivity**:
  - Persistent multi-provider/model profile management and bottom-bar switching with optional `profile_id` saved-key model probing (zero plaintext key storage in frontend).
  - Optional `reasoning_effort` particle capsule control, context-window ring & `/compact`, HTML5 drag-and-drop file/folder observation attachments, `@` / `/` live completion, read-only source mounts, plugins, MCP reload, `CLINICIAN.md`, and `/doctor`.
- **Thin Tauri 2 Desktop Shell & AGPL-3.0 Consent Bootstrap (`src-tauri/`)**:
  - Strictly `<= 420` non-test Rust LOC with zero Git/clinical-file writes and zero heavyweight HTTP/archive crates.
  - Silent managed `clinical-os serve --port 0` lifecycle with Windows Job Object orphan guard, native directory/file pickers, and native titlebar theme sync.
  - First-run **AGPL-3.0 consent dialog** downloading the pinned official `v0.7.0` core release with OS-native `SHA-256` verification into `~/.clinical-os/bin/`, plus local binary picker and remote server URL fallbacks.
- **Brand Identity & 3-Layer White-Label Base**:
  - Light/dark dual-theme sidebar wordmark, JetBrains-inspired Option D multi-OS desktop icons & web favicon, and declarative branding/policy/slot customization (`src/config/{branding,policy,theme}.ts`).
- **3-OS CI & Draft Release Pipeline (`.github/workflows/ci-release.yml`)**:
  - Automated `typecheck`, `vitest` (147 tests across 15 suites), `check:redlines`, `vite build`, `cargo test`, and Windows / macOS / Linux desktop installer bundling with `.sha256` checksums.
