<!-- bmad:context -->
<!-- Verified 2026-12-15 against 9d48da2. Managed by bmad-project-context; edits inside this block are replaced on refresh. Keep anything you want preserved outside the markers. -->

## Policy

- Report vulnerabilities privately per `SECURITY.md`; do not use public issues, pull requests, or discussions.

## Where things are

- For installation or rollback work, follow `INSTALL.md`; ask before moving existing configs or deleting data.

- Put user-only customizations in `lua/user/`, `shell/user.zsh`, or `search-roots.local.json`, not distribution files.

## Running and verifying

- Before treating `bun tests/run.ts` or CI as full regression coverage, inspect the selected rows: if root `ISA.md` exists, `tests/run.ts` uses its `## Test Strategy` instead of `CHECKS.md`.
<!-- /bmad:context -->
