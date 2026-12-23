// Installs ULVim on a Mac or a Linux machine. INSTALL.md is the agent-facing guide; this is its one command.
//   bun scripts/install.ts            run every step; safe to rerun (a step already done is left alone)
//   bun scripts/install.ts --check    report every step and change nothing
//   bun scripts/install.ts --no-nvim  skip the Neovim download (tests use this)
//   bun scripts/install.ts --help     print usage; any other unknown flag exits 2 and changes nothing
// Steps: tree-sitter CLI >= 0.26, the pinned Neovim (scripts/nvim-install.ts), ~/.config/nvim and
// ~/.config/ulvim linked to this repo, one source line for shell/ulvim.zsh in ~/.zshrc, and ~/.local/bin on
// PATH with the pinned nvim the one an interactive zsh runs.
// A step it will not take (an existing config in the way, a tool it does not install) is "refused"
// with the fix in "next"; nothing is overwritten. Prints one JSON line. Exit 0 all ok, 1 any step not ok.
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

class InvariantViolation extends Error {}
function invariant(cond: unknown, msg: string): asserts cond { if (!cond) throw new InvariantViolation(msg); }

type Step = { step: string; ok: boolean; changed?: boolean; detail: string; next?: string };
const ROOT = realpathSync(join(import.meta.dir, ".."));
const HOME = process.env.HOME ?? homedir();
const args = process.argv.slice(2);
const USAGE = "usage: bun scripts/install.ts [--check] [--no-nvim]";
// --help prints usage; any flag it does not know stops it before it changes anything.
if (args.includes("--help") || args.includes("-h")) { console.log(USAGE); process.exit(0); }
const unknown = args.filter((a) => a !== "--check" && a !== "--no-nvim");
if (unknown.length) { console.log(JSON.stringify({ ok: false, error: `unknown argument: ${unknown.join(" ")}`, usage: USAGE })); process.exit(2); }
const check = args.includes("--check");
const noNvim = args.includes("--no-nvim");
const SOURCE_LINE = "[[ -r ~/.config/nvim/shell/ulvim.zsh ]] && source ~/.config/nvim/shell/ulvim.zsh";
const MARKER = "# ULVim shell layer (added by bun scripts/install.ts)";
// The layer files whose names ~/.zshrc must not also define: shell/ulvim.zsh, plus shell/user.zsh when present.
const LAYERS = ["shell/ulvim.zsh", "shell/user.zsh"].map((p) => join(ROOT, p));

// Every alias and function a layer file defines at top level, read from the file itself; helpers
// whose names start with "_" (the Ctrl-Space widget) are internal and left out.
function layerNames(): string[] {
  const names = new Set<string>();
  for (const file of LAYERS) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const m = line.match(/^\s*alias\s+([\w-]+)=/) ?? line.match(/^\s*function\s+([\w-]+)/) ?? line.match(/^\s*([\w-]+)\s*\(\)\s*\{/);
      if (m && !m[1].startsWith("_")) names.add(m[1]);
    }
  }
  return [...names];
}
// The fix for a missing or old tree-sitter CLI, for the OS this runs on (ULVIM_OS overrides it in tests).
const OS = process.env.ULVIM_OS ?? process.platform;
const ZSH = Bun.which("zsh");
const TREE_SITTER_FIX = OS === "darwin"
  ? "brew install tree-sitter-cli (or brew upgrade tree-sitter-cli); 0.26 or newer"
  : "download tree-sitter-linux-x64.gz (or -arm64) from https://github.com/tree-sitter/tree-sitter/releases, check its sha256sum against the digest that release page shows for the file, then mkdir -p ~/.local/bin, gunzip it to ~/.local/bin/tree-sitter and chmod +x (no root needed; shell/ulvim.zsh puts that folder on PATH); 0.26 or newer. Parser builds also need a C compiler (on Debian or Ubuntu: apt install build-essential)";
const steps: Step[] = [];

// The .zshrc an interactive zsh reads: $ZDOTDIR/.zshrc when ZDOTDIR is set (often in ~/.zshenv), else ~/.zshrc.
function rcFile(): { path: string; name: string } {
  let dir = process.env.ZDOTDIR || HOME;
  try {
    if (ZSH) {
      const p = Bun.spawnSync([ZSH, "-c", 'print -r -- "ULVIM_ZDOTDIR=${ZDOTDIR:-$HOME}"'], { env: { ...process.env, HOME }, stdout: "pipe", stderr: "ignore" });
      const line = (p.stdout ?? "").toString().split("\n").findLast((l: string) => l.startsWith("ULVIM_ZDOTDIR="));
      if (line && line.length > 14) dir = line.slice(14).trim();
    }
  } catch { /* keep the environment's answer */ }
  const path = join(dir, ".zshrc");
  return { path, name: dir === HOME ? "~/.zshrc" : path };
}
const RC = rcFile();
// A file error becomes a step that is not ok, with the fix, never a thrown error.
const why = (e: unknown) => { const c = (e as { code?: string }).code; return c ? `${c}: ${(e as Error).message}` : String((e as Error)?.message ?? e); };

function treeSitter(): Step {
  // Looked up without a shell, with ~/.local/bin searched first as it is once the shell layer is sourced:
  // a CLI put there is found on a fresh machine, and no zsh startup file can hide it.
  const bin = Bun.which("tree-sitter", { PATH: `${join(HOME, ".local/bin")}:${process.env.PATH ?? ""}` });
  let text = "";
  try { if (bin) text = Bun.spawnSync([bin, "--version"]).stdout.toString(); } catch { /* a file that cannot run counts as not found */ }
  const v = text.match(/(\d+)\.(\d+)\.(\d+)/);
  const ok = !!v && (Number(v[1]) > 0 || Number(v[2]) >= 26);
  return { step: "tree-sitter", ok, detail: v ? `tree-sitter ${v[0]} (${bin})` : "tree-sitter CLI not found",
    ...(ok ? {} : { next: TREE_SITTER_FIX }) };
}

function neovim(): Step {
  if (noNvim) return { step: "neovim", ok: true, detail: "skipped (--no-nvim)" };
  const p = Bun.spawnSync([process.execPath, join(ROOT, "scripts/nvim-install.ts"), ...(check ? ["--check"] : [])], { cwd: ROOT, env: { ...process.env, HOME } });
  const line = p.stdout.toString().trim().split("\n").pop() ?? "{}";
  let res: Record<string, unknown> = {};
  try { res = JSON.parse(line); } catch { /* reported below */ }
  if (check) {
    if (res.foreign) return { step: "neovim", ok: false, detail: `~/.local/bin/nvim is ${res.foreign}; this installer did not make it`, next: "ask the person, then move it aside (mv ~/.local/bin/nvim ~/.local/bin/nvim.bak) and rerun" };
    const ok = !!res.pin && res.pin === res.installed;
    return { step: "neovim", ok, detail: `pin ${res.pin ?? "?"}, installed ${res.installed ?? "none"}`, ...(ok ? {} : { next: "bun scripts/install.ts (installs the pin)" }) };
  }
  const ok = p.exitCode === 0 && res.ok === true;
  return { step: "neovim", ok, changed: res.changed === true, detail: ok ? `Neovim ${res.version}` : `nvim-install: ${line}`,
    ...(ok ? {} : { next: "bun scripts/nvim-install.ts and read its JSON" }) };
}

function link(name: string): Step {
  const path = join(HOME, ".config", name);
  const step = `link ~/.config/${name}`;
  let stat: ReturnType<typeof lstatSync> | null = null;
  try { stat = lstatSync(path); } catch (e) {
    if ((e as { code?: string }).code !== "ENOENT") return { step, ok: false, detail: `~/.config/${name} cannot be read (${why(e)})`, next: "make ~/.config a folder you can read and write, then rerun" };
  }
  if (stat?.isSymbolicLink()) {
    const target = readlinkSync(path);
    const real = existsSync(path) ? realpathSync(path) : "";
    if (real === ROOT) return { step, ok: true, changed: false, detail: `-> ${target}` };
    return { step, ok: false, detail: `link points elsewhere: ${target}`, next: `mv ~/.config/${name} ~/.config/${name}.bak, then rerun` };
  }
  if (stat) return { step, ok: false, detail: "an existing config is in the way (not a link to this repo)", next: `mv ~/.config/${name} ~/.config/${name}.bak, then rerun` };
  if (check) return { step, ok: false, detail: "missing", next: "bun scripts/install.ts" };
  try {
    mkdirSync(dirname(path), { recursive: true });
    symlinkSync(ROOT, path);
  } catch (e) { return { step, ok: false, detail: `cannot create the link (${why(e)})`, next: `make ~/.config a folder you can write to, then rerun` }; }
  invariant(realpathSync(path) === ROOT, `${path} does not resolve to ${ROOT} after linking`);
  return { step, ok: true, changed: true, detail: `-> ${ROOT}` };
}

// Set by the zshrc step when the rc file already sources another config's shell file; the PATH step then
// starts no shell, since that shell would run it (ISC-216).
let foreignLine = false;

function zshrc(): Step {
  const step = "zshrc source line";
  const { path, name } = RC;
  // The line sources ~/.config/nvim/shell/ulvim.zsh, so it belongs only beside this repo's link: another
  // config's file never becomes shell startup code (ISC-216).
  let ours = false;
  try { ours = realpathSync(join(HOME, ".config/nvim")) === ROOT; } catch { /* missing or unreadable: not ours */ }
  const notOurs = "~/.config/nvim is not linked to this repo, so the line would run another config's shell/ulvim.zsh";
  const fixLink = "fix the link ~/.config/nvim step first, then rerun";
  const addIt = `add these two lines to the end of ${name} yourself, then rerun: ${MARKER} / ${SOURCE_LINE}`;
  let text = "";
  try { text = existsSync(path) ? readFileSync(path, "utf8") : ""; }
  catch (e) { return { step, ok: false, detail: `${name} cannot be read (${why(e)})`, next: ours ? `make ${name} a readable file, or ${addIt}` : fixLink }; }
  const count = text.split("\n").filter((l) => l.trim() === SOURCE_LINE).length;
  // Names the layer defines that the rc file also defines: whichever comes later wins, so they are reported.
  const names = layerNames();
  invariant(names.length > 0, `no alias or function found in ${LAYERS[0]}`);
  const dupes = names.filter((n) => new RegExp(`^\\s*(alias ${n}=|function ${n}\\b|${n}\\s*\\(\\)\\s*\\{)`, "m").test(text));
  const note = dupes.length ? `; ${name} also defines ${dupes.join(", ")}` : "";
  const next = dupes.length ? `remove ${dupes.join(", ")} from ${name} so shell/ulvim.zsh owns them` : undefined;
  if (count >= 1 && !ours) foreignLine = true;
  if (count >= 1 && !ours) return { step, ok: false, changed: false, detail: `present in ${name}, but ${notOurs}`, next: fixLink };
  if (count >= 1) return { step, ok: dupes.length === 0, changed: false, detail: `present in ${name}${count > 1 ? ` (${count} copies)` : ""}${note}`, ...(next ? { next } : {}) };
  if (check) return { step, ok: false, detail: `missing from ${name}${note}`, next: "bun scripts/install.ts" };
  if (!ours) return { step, ok: false, changed: false, detail: `not added: ${notOurs}`, next: fixLink };
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${text && !text.endsWith("\n") ? "\n" : ""}\n${MARKER}\n${SOURCE_LINE}\n`);
  } catch (e) { return { step, ok: false, detail: `${name} cannot be written (${why(e)})`, next: addIt }; }
  const after = readFileSync(path, "utf8").split("\n").filter((l) => l.trim() === SOURCE_LINE).length;
  invariant(after === 1, `${name} holds ${after} ULVim source lines after appending`);
  return { step, ok: dupes.length === 0, changed: true, detail: `added to ${name}${note}`, ...(next ? { next } : {}) };
}

// What a new interactive zsh sees: ~/.local/bin must be on PATH, and the `nvim` it runs must be the
// pinned build under ~/.local/opt/neovim, not a Homebrew or system nvim that wins earlier on PATH.
// With --no-nvim this run does not manage Neovim, so only the PATH half is checked.
function localBin(): Step {
  const step = "~/.local/bin on PATH";
  const bin = join(HOME, ".local/bin");
  if (foreignLine) return { step, ok: false, detail: "not checked: an interactive zsh would source another config's shell/ulvim.zsh", next: "fix the link ~/.config/nvim step first, then rerun" };
  // Tagged lines, read last-first, so anything ~/.zshrc itself prints is ignored.
  let p: ReturnType<typeof Bun.spawnSync>;
  try { p = Bun.spawnSync([ZSH!, "-ic", "print -r -- \"ULVIM_PATH=$PATH\"; print -r -- \"ULVIM_NVIM=$(whence -p nvim)\""], { env: { ...process.env, HOME }, stdout: "pipe", stderr: "ignore" }); }
  catch { return { step, ok: false, detail: `${ZSH} did not run`, next: "fix or reinstall zsh, then rerun" }; }
  const out = (p.stdout ?? "").toString().split("\n");
  const tagged = (tag: string) => out.findLast((l) => l.startsWith(tag))?.slice(tag.length).trim() ?? "";
  const dirs = tagged("ULVIM_PATH=").split(":").map((s) => s.trim());
  const nvimLine = tagged("ULVIM_NVIM=");
  const shellFix = `the zshrc source line must be the last PATH change in ${RC.name} (shell/ulvim.zsh puts ~/.local/bin first): move later PATH lines above it, then open a new shell and rerun`;
  let sourced = false;
  try { sourced = existsSync(RC.path) && readFileSync(RC.path, "utf8").split("\n").some((l) => l.trim() === SOURCE_LINE); } catch { /* reported by the zshrc step */ }
  if (!dirs.includes(bin)) return { step, ok: false, detail: "not on PATH in an interactive zsh",
    next: sourced ? shellFix : "bun scripts/install.ts (adds the zshrc source line; shell/ulvim.zsh puts ~/.local/bin first), then open a new shell" };
  if (noNvim) return { step, ok: true, detail: `on PATH (position ${dirs.indexOf(bin) + 1}); nvim not checked (--no-nvim)` };
  const pin = (JSON.parse(readFileSync(join(ROOT, "neovim.json"), "utf8")) as { version: string }).version;
  // Real paths on both sides: a home under a linked folder (/var -> /private/var) must still match.
  const optDir = join(HOME, ".local/opt/neovim");
  const pinned = join(existsSync(optDir) ? realpathSync(optDir) : optDir, `v${pin}`) + "/";
  const installPin = "bun scripts/install.ts (installs the pinned Neovim and links ~/.local/bin/nvim to it)";
  if (!nvimLine) return { step, ok: false, detail: "on PATH, but an interactive zsh finds no nvim", next: installPin };
  let real = nvimLine;
  try { real = realpathSync(nvimLine); } catch { /* reported as is */ }
  if (real.startsWith(pinned)) return { step, ok: true, detail: `on PATH; nvim is the pinned ${pin} (${nvimLine})` };
  const detail = `on PATH, but an interactive zsh runs ${nvimLine}${real !== nvimLine ? ` (${real})` : ""}, not the pinned ${pin} under ~/.local/opt/neovim`;
  // The winner sits in ~/.local/bin itself (an old link of ours; a foreign one is refused by the neovim step), or ~/.local/bin is first and has no nvim: install the pin.
  if (nvimLine === join(bin, "nvim") || dirs.indexOf(bin) === 0) return { step, ok: false, detail, next: installPin };
  const ahead = dirs.slice(0, dirs.indexOf(bin)).join(", ");
  return { step, ok: false, detail, next: `${ahead} come before ~/.local/bin: ${shellFix}; or remove the other nvim (${OS === "darwin" ? "brew uninstall neovim" : "with your package manager"})` };
}

// Every step below asks zsh something, so a machine without it gets one step that says so, never a crash.
if (!ZSH) {
  const next = OS === "darwin" ? "install zsh, then rerun" : "install zsh with your package manager (on Debian or Ubuntu: apt install zsh), then rerun";
  console.log(JSON.stringify({ ok: false, mode: check ? "check" : "install", repo: ROOT, steps: [{ step: "zsh", ok: false, detail: "zsh not found on PATH", next }] }));
  process.exit(1);
}
// Each step runs on its own: one that throws is reported as not ok, and the rest still run and report.
const run = (name: string, fn: () => Step): Step => {
  try { return fn(); } catch (e) { return { step: name, ok: false, detail: `failed: ${why(e)}`, next: "read the detail, fix what it names, then rerun" }; }
};
steps.push(
  run("tree-sitter", treeSitter), run("neovim", neovim), run("link ~/.config/nvim", () => link("nvim")),
  run("link ~/.config/ulvim", () => link("ulvim")), run("zshrc source line", zshrc), run("~/.local/bin on PATH", localBin),
);
const ok = steps.every((s) => s.ok);
console.log(JSON.stringify({ ok, mode: check ? "check" : "install", repo: ROOT, steps }));
process.exit(ok ? 0 : 1);
