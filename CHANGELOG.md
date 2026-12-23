# Changelog

All notable changes to **Clinical-OS Studio** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2026-12-23

> **Strict `Clinical-OS v1.2.0` (`LuoYin v0.1.2`) Alignment, Control-Plane Slimdown & Native Drag-to-Mount Temp Capsules**: Cuts ~4,100 lines of retired control-plane CRUD UI, aligns every frontend control 1:1 with real `LuoYin v0.1.2` syscalls, introduces Tauri native folder drag-to-mount ephemeral capsules with TOCTOU-safe automatic cleanup, and pins the core downloader to `Clinical-OS v1.2.0`.

### Added
- **Native Drag-to-Mount Ephemeral Folder Capsules (`src-tauri/src/lib.rs`, `src/desktop/bridge.ts`, `Composer.tsx`, `AttachmentStrip.tsx`, `src/state/tempMounts.ts`)**:
  - Enabled Tauri native drag-drop path inspection (`dragDropEnabled: true` + pure `std::fs` `inspect_dropped_path`, keeping Rust non-test LOC at `329/420`).
  - Dragging a local directory (or selecting via **+ → Mount Folder**) mounts it read-only via `POST /api/sources/mounts` (`session-tmp-*` alias) as a compact capsule above the composer without polluting draft text; dragging files continues uploading single observation attachments via `POST /api/attachments`.
  - Ephemeral capsules clear immediately on send (rendering as a read-only directory tag on the sent message) while remaining mounted underneath to protect `MainGate` TOCTOU green-light verification until merge, case/session switch, reset, window close, or startup orphan cleanup.
- **Bidirectional Mount Sync & Partitioned Knowledge Base (`SourcesMountsModal.tsx`, `SourceObservationPanel.tsx`, `useWorkspaceController.ts`)**:
  - Separated persistent knowledge-base mounts from ephemeral session mounts and wired single-source-of-truth mount sync so removing a mount anywhere immediately removes its capsule and status notice.

### Changed
- **Slimmed MCP, Plugins, Provider & Sidebar Surfaces to Real `LuoYin v0.1.2` APIs**:
  - Simplified `McpModal.tsx` to read-only status + `POST /api/mcp/reload` and `PluginsModal.tsx` to read-only `/api/workspace/status` inspection (removing retired `/api/mcp/servers*` and `/api/plugins*` CRUD forms).
  - Removed retired `PATCH/DELETE /api/ledgers/{id}` sidebar controls, `PUT /api/provider/compact-profile`, and silent no-op provider fields (`api_key_env`, `context_window_tokens`, `clear_reasoning_effort`).
  - Preserved pure-frontend one-click HIS clinical summary copy, client-side cumulative `ContextRing` telemetry, paper theme polish, and `CustomSelect`.
- **Pinned Desktop Core Download to `Clinical-OS v1.2.0`** (`src-tauri/src/backend.rs`, `src/desktop/bridge.ts`).
- **Governance Charter (`AGENTS.md`)**: Codified the five systems engineering iron laws and UI client boundary.

### Verification Baseline
- `npm run check:redlines` (Rust non-test LOC: `329/420`)
- `cargo test --manifest-path src-tauri/Cargo.toml` (all passing)
- `npm run typecheck` & `npm run build` (0 errors)
- `npm test` (**18 test files / 168 tests passing**)
- Live M1 (6/6) & M2 (10/10) E2E against real `Clinical-OS v1.2.0` binary

## [0.2.1] - 2026-12-22

> **`Clinical-OS v1.1.0` (`LuoYin v0.1.3`) Alignment & Daily Clinical Productivity**: Pins the desktop auto-downloader to `Clinical-OS v1.1.0` (with `clinical_formulas` BMI/BSA/CrCl/eGFR evaluator and `LuoYin v0.1.3`), and adds one-click HIS summary copy, session-wide Prompt Cache telemetry, and independent compaction helper model selection.

### Added
- **One-Click HIS Clinical Summary Copy (`TimelineLedgerPanel.tsx`)**: Added deterministic `formatTimelineEntryForHis` and a **Copy Summary** button on every sealed timeline record (carrying posting kind, encounter label, business/posting timestamps, verifier summary, and commit anchor) for zero-friction paste into external HIS/EMR notes.
- **Cumulative Session Token & Prompt Cache Telemetry (`src/state/usage.ts`, `ContextRing.tsx`, `Composer.tsx`)**: Added `aggregateSessionUsage` (handling both OpenAI inclusive and Anthropic additive accounting) and surfaced multi-turn cumulative effective input/output tokens and average Prompt Cache hit rate inside the `ContextRing` popover.
- **Dedicated Compaction Helper Profile Setting (`ProviderProfilesSection.tsx`, `SettingsModal.tsx`, `src/transport/system.ts`)**: Added an optional **Context Compaction Helper Model** `CustomSelect` wired to `PUT /api/provider/compact-profile`, allowing clinicians to assign a fast/low-cost profile for long-thread compaction or fall back to zero-cost local deterministic folding.

### Changed
- **Pinned Desktop Core Download to `Clinical-OS v1.1.0`** (`src-tauri/src/backend.rs`, `src/desktop/bridge.ts`): Updated default download archive URLs and user-facing prompts to `Clinical-OS v1.1.0` (`LuoYin v0.1.3`) while keeping Rust non-test LOC strictly within `<= 420` (`415/420`).

## [0.2.0] - 2026-12-22

> **Full `Clinical-OS v1.0.1` (`LuoYin v0.1.2`) Alignment & Workbench Upgrade**: Cuts Studio over to the frozen `LuoYin` kernel ABI, adds full case lifecycle menus, streamlined provider profile configuration, per-server MCP & local plugin management, and unified paper-styled custom selects.

### Added
- **Case Workspace Context Menu (`LeftSidebar.tsx`, `useWorkspaceController.ts`, `AppShell.tsx`)**:
  - Added right-click and overflow menus on every case folder supporting display-name aliasing (`PATCH /api/ledgers/{id}` without mutating underlying directory names), read-only archiving with a collapsible **Archived** sidebar section and top restore banner, and confirmation-gated deletion strictly limited to unsealed draft cases (`sealed_count === 0`, removing orphan sessions; sealed cases remain archive-only).
- **MCP Per-Server Management & JSON Import (`McpModal.tsx`, `src/transport/system.ts`)**:
  - Separated **User MCPs** from read-only **Plugin MCPs**, added single-server create/edit/toggle/delete (`PUT/DELETE /api/mcp/servers/{name}`) with redacted key-preservation (`env_keys` / `header_keys` + `clear_*_keys`), and added Claude-compatible `.mcp.json` paste import (`POST /api/mcp/servers/import-json`).
- **Plugins Local Import, Toggle, Uninstall & AI Authoring Entry (`PluginsModal.tsx`)**:
  - Added native directory picker (`pickDirectory`) / path import (`POST /api/plugins/import`), persisted enable/disable toggling (`PATCH /api/plugins/{name}`), uninstall with confirmation (`DELETE /api/plugins/{name}`), hot reload (`POST /api/plugins/reload`), full `/skill` chip & source/MCP badge rendering, and an **AI Author New Plugin** shortcut prefilling the composer for `plugin_author`.
- **Dual-Axis Timeline & `refs/notes/verify` Viewer**: Added event-axis (`Occurred-At`) vs posting-axis (`Confirmed-At`) toggle in `TimelineLedgerPanel`, on-demand `GET /api/ledgers/{ledger_id}/notes/{commit_oid}` verification report loading, and `kind: "custom"` (`clinical_dose_unit`) check rendering.
- **Unified Paper-Theme Custom Select (`src/components/CustomSelect.tsx`)**: Replaced all native browser `<select>` controls across Settings and MCP forms with an accessible, keyboard-navigable paper-styled dropdown matching `BranchSwitcher`.
- **New Transport Primitives**: Added `updateLedgerMeta`, `deleteLedger`, `getBranchDiff`, `saveBranchProposal`, `getVerifyNote`, `listMcpServers`, `upsertMcpServer`, `importMcpJson`, `deleteMcpServer`, `listPlugins`, `importPlugin`, `setPluginEnabled`, `deletePlugin`, and `reloadPlugins`.

### Changed (Clinical-OS v1.0.1 / LuoYin v0.1.2 ABI Cutover)
- **Minimum Compatible Core Raised to `Clinical-OS >= v1.0.1`** (built on the pure-Rust `LuoYin v0.1.2` kernel ABI):
  - Switched all ledger/case endpoints from `/api/cases/*` to `/api/ledgers/*` (`ledger_id`), operator instructions from `/api/clinician` to `/api/operator`, and session header parsing from `x-clinical-session-id` to `x-luoyin-session-id`.
  - Updated `/api/health` contract check to require `abi_version` and surface a clear upgrade prompt (plus one-click `v1.0.1` download in desktop mode) when connected to legacy `v0.6/v0.7` cores or backends returning `404` on `/api/ledgers`.
  - Updated Tauri desktop core downloader (`src-tauri/src/backend.rs` & `src/desktop/bridge.ts`) to pin `Clinical-OS v1.0.1` release archives while preserving the zero-bundling `AGPL-3.0-only` consent flow, and matched lowercase `clinical-os listening on` stdout port discovery.
  - Updated `Posting-Kind` enum from `visit` to `entry | estimate-change | correction`, added optional `X-Clinical-Encounter` tuple trailer (`outpatient | follow-up | inpatient | emergency | consultation`), enforced required objective `body` for `correction` records, and handled Slot 2 `HTTP 403 policy_denied`.
  - Adapted `/api/doctor` (`ledgers` section + `distro_version` / `kernel_abi_version`), `/api/provider/*`, `/api/sources`, `/api/sources/mounts`, `/api/mcp/*`, `/api/plugins/*`, and `user_message` transcript records to live `v1.0.1` payloads.
- **Provider Settings Consolidation & Protocol Fixes (`SettingsModal.tsx`, `ProviderProfilesSection.tsx`)**:
  - Removed the redundant in-memory-only lower provider form and consolidated onto an **Active Model** summary card (with one-click **Save as Profile**) + **Saved Profiles** workflow.
  - Fixed `snake_case` vs `kebab-case` `ProviderKind` normalization, `probe` `kind` mapping, `label`/`name` round-trip, Save-and-Activate chaining, mutually exclusive API key vs `api_key_env` modes, and explicit `clear_reasoning_effort` / `clear_context_window` clearing.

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
