# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `0.3.x` | Yes |
| `< 0.3.0` | No |

## Critical Client & Desktop Shell Security Scope

We treat any vulnerability that compromises Clinical-OS Studio's client or desktop safety boundaries as high severity, including:

- **Verification gate misrepresentation (fail-open UI)**: Any UI bug allowing a backend 🔴 `FAIL` (`fail_count > 0`) or stale/unverified 🟡 `UNVERIFIED` state to appear as 🟢 `PASS`, bypass acknowledgement, or hide tampered quotes.
- **Frontend plaintext secret persistence**: Any path writing upstream LLM API keys into `localStorage`, `sessionStorage`, IndexedDB, URL query strings, or browser logs.
- **Desktop shell boundary bypass**: Any path allowing the thin Tauri Rust shell to write directly to clinical case repositories, mutate Git metadata, or execute unverified/arbitrary remote binaries without SHA-256 verification against the pinned official `Clinical-OS` release URL.
- **Remote plaintext credential exposure**: Any bypass of the insecure non-loopback `http://` warning or CSP isolation.

## Reporting a Vulnerability

**Please do NOT open a public GitHub Issue for security vulnerabilities.**

Instead, please report privately via **GitHub Private Vulnerability Reporting** under the repository's **Security -> Advisories -> Report a vulnerability** tab:
https://github.com/wangjirong670/Clinical-OS-Studio/security/advisories/new

If you cannot use GitHub Private Vulnerability Reporting, you may also send a private report directly to **`wangjirong670@gmail.com`** with `[SECURITY] Clinical-OS Studio` in the subject line.

For vulnerabilities in the pure-Rust core runtime (`clinical-os` ledger, `MainGate`, verification engine, or MCP client), please report them in the [`Clinical-OS`](https://github.com/wangjirong670/Clinical-OS/security/advisories/new) core repository or upstream [`LuoYin`](https://github.com/wangjirong670/LuoYin/security/advisories/new) kernel repository.

### Response Commitment
- **Initial acknowledgement**: Within **72 hours** of receiving a report.
- **Triage & fix target**: Gate bypasses, secret leaks, and installer integrity issues are prioritized for immediate patch releases.
- **Coordinated disclosure**: We will coordinate credit (if desired) and release timing with the reporter before public disclosure.
