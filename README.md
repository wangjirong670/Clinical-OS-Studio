<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="src/assets/logo-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="src/assets/logo-light.png" />
    <img alt="Clinical-OS Studio" src="src/assets/logo-light.png" width="320" />
  </picture>
</p>

<p align="center">
  <strong>Standalone Desktop &amp; Web Clinical Workbench for <a href="https://github.com/wangjirong670/Clinical-OS">Clinical-OS</a> — a calm paper, pure HTTP/SSE protocol client built with Tauri 2 &amp; React 19.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-blue.svg" alt="License: Apache-2.0" /></a>
  <a href="https://github.com/wangjirong670/Clinical-OS-Studio/releases"><img src="https://img.shields.io/badge/release-v0.3.0-brightgreen.svg" alt="Release v0.3.0" /></a>
  <a href="https://github.com/wangjirong670/Clinical-OS/releases/latest"><img src="https://img.shields.io/badge/Clinical--OS%20Core-%3E%3D%20v1.2.0-88afca.svg" alt="Requires Clinical-OS Core >= v1.2.0" /></a>
  <a href="src-tauri/Cargo.toml"><img src="https://img.shields.io/badge/Tauri%202-React%2019%20%2B%20TypeScript-orange.svg" alt="Tauri 2 + React 19" /></a>
  <a href="https://github.com/wangjirong670/Clinical-OS-Studio/actions/workflows/ci-release.yml"><img src="https://img.shields.io/badge/CI-Windows%20%7C%20macOS%20%7C%20Linux-brightgreen.svg" alt="CI" /></a>
</p>

<p align="center">
  <strong><a href="https://github.com/wangjirong670/Clinical-OS-Studio/releases/latest">⬇ Download Desktop Installer (Windows / macOS / Linux)</a></strong>
  &nbsp;·&nbsp;
  <strong><a href="https://github.com/wangjirong670/Clinical-OS">⚙ Core Runtime (Clinical-OS · AGPL-3.0-only)</a></strong>
</p>

<p align="center">
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="AGENTS.md">UI Charter (<code>AGENTS.md</code>)</a> ·
  <a href="DESIGN.md">Design &amp; Contract (<code>DESIGN.md</code>)</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

> [!IMPORTANT]
> **Medical & Research Disclaimer**
> Clinical-OS Studio is an **open-source clinical workflow research workbench**. It is **NOT** a registered medical device, does **NOT** provide autonomous medical diagnosis or prescribing, does **NOT** build an identity/authentication system, and does **NOT** implement legally binding electronic signatures. All clinical accountability remains with licensed clinicians; formal ledger postings are performed exclusively by humans via **Confirm · Record（确认·留痕）**.

---

## Interface Preview (Calm Paper Light & Dark Reading Room)

<table>
  <tr>
    <td align="center" width="50%">
      <strong>Calm Paper Light Mode</strong><br/>
      <img src="docs/assets/studio-light.png" alt="Clinical-OS Studio Light Paper Mode" />
    </td>
    <td align="center" width="50%">
      <strong>Dark Reading Room Mode</strong><br/>
      <img src="docs/assets/studio-dark.png" alt="Clinical-OS Studio Dark Reading Mode" />
    </td>
  </tr>
</table>

---

## Why a Separate `Apache-2.0` Studio?

Clinical-OS strictly separates its **pure-Rust core runtime** (`Clinical-OS v1.2.0+` built on the general-purpose `LuoYin v0.1.2` kernel, licensed under `AGPL-3.0-only`) from its **clinician-facing UI** (`Apache-2.0`):

- **Zero Core Bundling & Consent-Gated Download**: Studio desktop installers ship **zero `AGPL-3.0-only` code or binaries**. On first launch without a local `clinical-os` executable, Studio displays an explicit **AGPL-3.0 consent dialog**; once accepted, it downloads the pinned official [`Clinical-OS v1.2.0`](https://github.com/wangjirong670/Clinical-OS/releases/tag/v1.2.0) archive via OS-native `curl`, verifies its official `SHA-256` checksum, extracts it to `~/.clinical-os/bin/`, and starts the local runtime automatically (with local binary picker and remote URL fallbacks).
- **Pure HTTP/SSE Protocol Client (`LuoYin` Frozen ABI)**: Zero Git CLI calls, zero duplicate citation verification, and zero frontend plaintext API key persistence. Every fact comes straight from `clinical-os serve` (`>= v1.2.0`, `/api/ledgers`, `/api/sources/mounts`, `/api/operator`, `/api/mcp/reload`, `x-luoyin-session-id`, and `refs/notes/verify`).

---

## Three Non-Negotiable UI Invariants

| Invariant | What Clinical-OS Studio Enforces |
|---|---|
| **1. Pure Protocol Client & Dual-World Isolation** | Clear separation between open working drafts and immutable read-only `main` records; zero clinical form walls; humans post directly to `MainGate` (`0` LLM involvement). |
| **2. Honest Four-State Verification Gate & Slot 2 Policy** | 🔴 `FAIL` (HTTP `422`) physically locks merge; 🟡 `UNVERIFIED` (HTTP `428`) requires explicit acknowledgement; ⚪ pure clinical records (`0/0/0`) pass without alert fatigue; 🟢 `PASS` expands verbatim `context_excerpt` by default; Slot 2 clinical policy gate (`HTTP 403 policy_denied`) enforces required objective correction justification and valid `X-Clinical-Encounter` values; out-of-repo attachments are permanently labeled observation-only. |
| **3. Low-Friction Confirm · Record & Immutable Audit** | Dual-axis chronological timeline (`Occurred-At` event axis & `Confirmed-At` posting axis), permanent strikethrough red-ink `correction` records with `Corrects-Commit` cross-linking, on-demand `refs/notes/verify` report inspection, and collapsible cryptographic audit provenance (`Commit SHA`, `Report SHA-256`, Git trailers). |

---

## Key Capabilities

- **Calm Paper 3-Column Workbench**: Case & session sidebar with light/dark dual-theme logo; borderless streaming consultation pane with parallel folded thinking/tool/subagent/MCP traces; on-demand right drawer for per-file Diff (`@pierre/diffs`), timeline ledger, and read-only source/observation viewer.
- **Multi-Provider Profiles & Reasoning Control**: Persistent provider/model profiles with bottom-bar switching, optional `profile_id` saved-key model probing (without exposing plaintext secrets), optional `reasoning_effort` (`off` / `low` / `medium` / `high`) particle capsule, context-window ring & `/compact`.
- **Zero-Friction Context & Diagnostics**: HTML5 drag-and-drop file/folder observation attachments, `@` four-namespace and `/` skill completion, native directory picker for read-only knowledge mounts, plugins, MCP reload, `CLINICIAN.md` editor, `/doctor` five-group checkup, and cold-start setup.
- **Ultra-Thin Tauri 2 Desktop Shell**: Strictly `<= 420` non-test Rust LOC (`npm run check:redlines`), zero heavyweight HTTP/archive/Git crates, Windows Job Object orphan guard, native file/directory pickers, and native titlebar light/dark theme sync.

---

## Quick Start

### Option 1: Prebuilt Desktop Installer (Recommended)
1. Download the installer for your platform from **[Releases](https://github.com/wangjirong670/Clinical-OS-Studio/releases/latest)** (`.msi` / `-setup.exe` for Windows, `.dmg` for macOS Apple Silicon, `.AppImage` / `.deb` for Linux).
2. Launch **Clinical-OS Studio**:
   - If `clinical-os` is not yet installed locally, review and accept the **AGPL-3.0 consent dialog** to automatically download & verify `Clinical-OS Core v1.2.0`, or select an existing local binary / remote URL.
3. **macOS Note (Experimental / Unsigned)**: The `aarch64` `.dmg` is CI-built and verified on `macos-latest` but currently **unsigned / unnotarized**. On first launch, run:
   ```bash
   xattr -cr "/Applications/Clinical-OS Studio.app"
   ```
   or approve execution in **System Settings → Privacy & Security**.

### Option 2: Run From Source (Web or Desktop Dev)
**Prerequisites**: Node.js `>= 22`, [`clinical-os >= 1.0.0`](https://github.com/wangjirong670/Clinical-OS/releases/latest) (LuoYin kernel ABI), and Rust stable (for Tauri desktop builds; Linux system deps listed in [`.github/workflows/ci-release.yml`](.github/workflows/ci-release.yml)).

```bash
npm install

# Web mode (connect to a running local clinical-os serve)
clinical-os --provider mock serve --port 3000
npm run dev

# Desktop mode (Tauri 2 — auto-manages clinical-os serve --port 0)
npm run tauri:dev

# Production desktop installers (NSIS / MSI / DMG / AppImage / DEB)
npm run tauri:build
```

---

## Verification & Automated Redline Audit

```bash
npm run typecheck                               # Strict TypeScript check
npm run check:redlines                          # Zero hardcoded colors/brand, forbidden crates, Rust <= 420 LOC
npm test                                        # 147 Vitest unit & UI invariant tests (15 suites)
cargo test --manifest-path src-tauri/Cargo.toml # Thin Tauri desktop shell Rust tests
npm run build                                   # Frontend production bundle
```

---

## White-Label & Policy Customization (Zero Source Edits)

- **Layer 1 · Design Tokens (`src/styles/tokens.css`)**: All surfaces, ink, density, and adaptive light-blue / dark-gold accents are tokenized with runtime WCAG AA `>= 4.5:1` and three-light hue guards (`src/config/theme.ts`).
- **Layer 2 · Declarative Branding & Policy**: Override via `window.__CLINICAL_OS_BRANDING__` (`appName`, `logoUrl`, `logoDarkUrl`, copy) and `window.__CLINICAL_OS_POLICY__` (default density, quick skill chips, specialty drawer cards, or locked provider/source/MCP settings).
- **Layer 3 · Extension Slots**: Reserved `data-slot="sidebar-logo"`, `data-slot="composer-anchor"`, and specialty right-drawer card slots.

---

## License, Attribution & Trademarks

Copyright (C) 2026 **wangjirong670**.

- **Clinical-OS Studio (`Apache-2.0` + `NOTICE`)**: Licensed under the **Apache License, Version 2.0** ([`LICENSE`](LICENSE)). All derivative works and white-label redistributions **must retain the attribution and separation notices in [`NOTICE`](NOTICE)** per Section 4(d) of Apache-2.0.
- **Core Runtime Separation (`AGPL-3.0-only`)**: Downloading, running, modifying, or hosting the separate [`Clinical-OS`](https://github.com/wangjirong670/Clinical-OS) core binary (`clinical-os`) is governed independently by **`AGPL-3.0-only`** or a commercial license from `wangjirong670`.
- **Commercial Licensing & Enterprise White-Labeling**: For closed-source core runtime commercial licenses, enterprise deployment, or collaboration inquiries, contact [`wangjirong670@gmail.com`](mailto:wangjirong670@gmail.com).
- **Trademarks**: "Clinical-OS" and "Clinical-OS Studio" are product names of `wangjirong670`; Apache-2.0 does not grant trademark endorsement rights.
