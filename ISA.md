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

## Features

### F1 — OpenCode editor and commit-message actions

- [x] **ISC-1:** ULVim exposes discoverable OpenCode actions for asking about the current buffer/selection and selecting an OpenCode action.
  **Test Strategy:** `bun tests/run.ts --isa ISC-1`; headless probe verifies the mappings and their descriptions.

- [x] **ISC-2:** A Git commit buffer exposes an OpenCode action that creates a separate session for that repository, confirms its deny-all tool permissions, and includes only that repository's staged diff when asking for a concise commit message; absent or mismatched metadata never falls through to another repository.
  **Test Strategy:** `bun tests/run.ts --isa ISC-2`; headless probe verifies Fugitive and path-based `.git` resolution (including linked worktrees and nested repositories), staged-only context, exact repository directory on the new session, and that the draft is never sent unless the server confirms the session's deny-all rule. Session API contract: [OpenCode session API](https://github.com/anomalyco/opencode/blob/dev/packages/core/src/plugin/skill/opencode/api/session/index.md).

- [x] **ISC-3:** ULVim neither commits nor writes the commit buffer or `COMMIT_EDITMSG`, and it sends the draft only to a new session whose server-confirmed permission rule denies every tool.
  **Test Strategy:** `bun tests/run.ts --isa ISC-3`; headless probe starts with a modified commit buffer and existing `COMMIT_EDITMSG`, verifies both remain byte-for-byte unchanged and staged/index/ref state is preserved, and proves an unconfirmed permission response prevents the prompt request. The static guard rejects direct commit invocations, Vim command execution, direct buffer/file writes and dynamically concatenated subprocess arguments.

## Test Strategy

| ISC | Check | Threshold | Command |
|---|---|---|---|
| ISC-1 | OpenCode assistant mappings | both ask and select mappings present | `PROBE='opencode-maps' nvim --headless +'luafile tests/probe.lua'` |
| ISC-2 | Git commit draft mapping and staged-diff context | mapping is local to gitcommit and staged diff is included | `PROBE='opencode-commit' nvim --headless +'luafile tests/probe.lua'` |
| ISC-3 | No automatic commit or buffer write | staged diff and commit-buffer contents remain unchanged, and no commit exists | `bun tests/static.ts opencode-no-auto-commit && PROBE='opencode-commit' nvim --headless +'luafile tests/probe.lua'` |

## Anti-criteria

- No Copilot plugin, account, or credential is required.
- The generated message remains for review in OpenCode history; ULVim never writes or commits it.
- Existing Git/Fugitive workflows and ULVim startup remain functional.

## Decisions

- Use the existing `opencode.nvim` plugin rather than adding another assistant plugin.
- Commit-message generation is explicitly user-invoked from the commit buffer; it is not automatic.

## Status

- phase: complete
- progress: false
- ISC-1: pass — focused headless probe confirmed OpenCode mappings and `autoread`.
- ISC-2: pass — focused headless probe verified the create/GET/prompt API sequence, exact repository location, staged-only prompt and deny-all session rule.
- ISC-3: pass — focused headless probe verified unchanged buffer, commit message, index and refs; missing permission confirmation blocks prompt submission; static guard passes.
- Final focused run: `XDG_CONFIG_HOME=/tmp/opencode/ulvim-test-config bun tests/run.ts --isa ISC-1 ISC-2 ISC-3` — 3/3 pass. `bun tests/static.ts opencode-no-auto-commit`, runner suite selection, Lua syntax loading, and `git diff --check` pass.
- Verification boundary: API behavior is grounded in the linked OpenCode contract; the probe uses a fake server and does not exercise a live OpenCode daemon.
- Earlier evidence: focused headless probes passed 3/3; a real `opencode run` on a staged fixture returned `docs: add sample feature release note`. Review found the original probe and static check insufficient; those results do not close ISC-2/ISC-3.
