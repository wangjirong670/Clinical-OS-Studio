## Summary

<!-- Concisely describe what changed and why. -->

## UI Invariants & Redline Checklist
- [ ] Preserves all three UI invariants in `AGENTS.md` (pure protocol client, honest four-state gate without fail-open, human Confirm · Record)
- [ ] Uses CSS Design Tokens and `getBrandingConfig()` (zero hardcoded colors or brand names; zero forbidden signature terms)
- [ ] Keeps `src-tauri` thin (`<= 420` non-test Rust LOC, zero Git/record direct writes, zero forbidden crates)
- [ ] No `_refs/`, `.env`, API keys, or real patient PHI/PII included
- [ ] `npm run typecheck`, `npm run check:redlines`, `npm test`, `npm run build`, and `cargo test --manifest-path src-tauri/Cargo.toml` all pass locally
