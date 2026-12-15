# ULVim — OpenCode defaults

## Ideal State

### L3
ULVim makes the installed OpenCode the default assistant for editor work and Git commit-message drafting.

### L2
OpenCode is the assistant ULVim exposes by default, and it helps draft Git commit messages from staged changes.

- OpenCode actions are reachable through discoverable ULVim keymaps.
- A Git commit buffer can ask OpenCode for a message grounded in the staged diff.
- Commit-message drafting leaves the user in control of reviewing and saving the message.
- No Copilot plugin or account is required.

### L1
When OpenCode is installed, ULVim provides a direct, discoverable way to ask it about the current buffer or selection. In a Git commit buffer, a dedicated action asks OpenCode to draft a concise commit message using the staged changes as context. The user chooses whether to copy the draft into the commit buffer, edit it, and save it; ULVim never commits automatically. These capabilities use the existing OpenCode integration and require no Copilot plugin or account.

## Principal's stated goal

> "we have installed claude code, opencode we need change to use opencode as default"

Selected scope: make OpenCode the default assistant integration and Git commit-message helper inside ULVim.

## Features

### F1 — OpenCode editor and commit-message actions

- [x] **ISC-1:** ULVim exposes discoverable OpenCode actions for asking about the current buffer/selection and selecting an OpenCode action.
  **Test Strategy:** `bun tests/run.ts ISC-1`; headless probe verifies the mappings and their descriptions.

- [x] **ISC-2:** A Git commit buffer exposes an OpenCode action that includes that repository's staged diff as context and asks for a concise commit message, even when OpenCode's server uses a different working directory.
  **Test Strategy:** `bun tests/run.ts ISC-2`; headless probe invokes the `gitcommit`-local action through `opencode.ask`, verifies both Fugitive and `.git`-root repository resolution against a server rooted in a separate staged decoy repository, and confirms the rendered prompt contains staged content only.

- [x] **ISC-3:** ULVim's OpenCode integration neither runs `git commit` (including argument-vector invocations) nor writes the draft into the commit buffer; the user chooses whether to use and save it.
  **Test Strategy:** `bun tests/run.ts ISC-3`; headless probe verifies the rendered ask leaves the commit buffer unchanged, preserves the staged diff, and creates no commit; the static check rejects common direct commit/write forms.

## Test Strategy

| ISC | Check | Threshold | Command |
|---|---|---|---|
| ISC-1 | OpenCode assistant mappings | both ask and select mappings present | `PROBE='opencode-maps' nvim --headless +'luafile tests/probe.lua'` |
| ISC-2 | Git commit draft mapping and staged-diff context | mapping is local to gitcommit and staged diff is included | `PROBE='opencode-commit' nvim --headless +'luafile tests/probe.lua'` |
| ISC-3 | No automatic commit or buffer write | staged diff and commit-buffer contents remain unchanged, and no commit exists | `bun tests/static.ts opencode-no-auto-commit && PROBE='opencode-commit' nvim --headless +'luafile tests/probe.lua'` |

## Anti-criteria

- No Copilot plugin, account, or credential is required.
- No generated commit message is committed or saved without the user's action.
- Existing Git/Fugitive workflows and ULVim startup remain functional.

## Decisions

- Use the existing `opencode.nvim` plugin rather than adding another assistant plugin.
- Commit-message generation is explicitly user-invoked from the commit buffer; it is not automatic.

## Status

- phase: complete
- progress: true
- ISC-1: pass — focused headless probe confirmed OpenCode mappings and `autoread`.
- ISC-2: pass — headless probe invokes the mapped action through the real `opencode.ask` and context-rendering pipeline; it confirms both Fugitive and `.git`-root fallback resolve the commit buffer's repository despite a separate staged decoy, and the transmitted prompt contains the exact staged diff while excluding unstaged and untracked sentinels.
- ISC-3: pass — headless probe confirmed the action left the commit buffer and its modified state unchanged, did not save it, preserved the exact staged diff, and created no commit; `bun tests/static.ts opencode-no-auto-commit` passed its static guard.
- Final focused run: `XDG_CONFIG_HOME=/tmp/opencode/ulvim-test-config bun tests/run.ts ISC-1 ISC-2 ISC-3` — 3/3 pass; standalone static guard and `git diff --check` also pass.
- Earlier evidence: focused headless probes passed 3/3; a real `opencode run` on a staged fixture returned `docs: add sample feature release note`. Review found the original probe and static check insufficient; those results do not close ISC-2/ISC-3.
