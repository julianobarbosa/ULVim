<!-- Verified 2026-12-24 against 2e94068. Managed by bmad-project-context. -->

# ULVim

ULVim is a Neovim distribution: `init.lua` plus `lua/`, running the upstream Neovim release pinned in `neovim.json`. Tests run with bun: `bun tests/run.ts` drives the TypeScript checks and the headless Lua probes. Install, verification and rollback live in `INSTALL.md`; `README.md` is the human overview.

## Policy

- Report vulnerabilities privately per `SECURITY.md`; do not use public issues, pull requests, or discussions.

## Where things are

- For installation or rollback work, follow `INSTALL.md`; ask before moving existing configs or deleting data.

- Put user-only customizations in `lua/user/`, `shell/user.zsh`, or `search-roots.local.json`, not distribution files.

- Touching the installers, `scripts/`, or `shell/ulvim.zsh`: follow `SECURITY.md` for scope and private reporting.

## Running and verifying

- Verify locally — there is no CI. `bun tests/run.ts` runs the public `CHECKS.md` rows; add `--isa` for the private `ISA.md` `## Test Strategy` rows, and `--unattended` to skip rows that need a live terminal.
