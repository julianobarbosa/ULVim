// F13, pure Neovim: the nvim you run is the upstream release pinned in neovim.json.
//   bun tests/neovim_pin.ts <path|arch|tamper|linux|ts-hint|foreign-nvim|no-zsh|latest-pin-order>
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
const pin = await Bun.file(join(ROOT, "neovim.json")).json() as { version: string };
const OPT = join(homedir(), ".local/opt/neovim");
const sh = (cmd: string) => Bun.spawnSync(["zsh", "-ic", cmd], { stdout: "pipe", stderr: "pipe" }).stdout.toString().trim();

const checks: Record<string, () => [boolean, string]> = {
  // ISC-143: what an interactive shell runs for `nvim` and `v`, by real path and version.
  path: () => {
    const first = sh("command -v nvim");
    const alias = sh("alias v");
    const real = first && existsSync(first) ? realpathSync(first) : "";
    const dir = join(OPT, `v${pin.version}`);
    if (!existsSync(dir)) return [false, `pinned v${pin.version} not installed (bun scripts/nvim-install.ts)`];
    const want = realpathSync(dir) + "/bin/nvim";
    const ver = real ? Bun.spawnSync([real, "--version"]).stdout.toString().match(/^NVIM v(\S+)/)?.[1] : undefined;
    const ok = real === want && ver === pin.version && /^v='?nvim'?$/.test(alias);
    return [ok, `nvim -> ${real || "missing"} (v${ver}); want ${want} (v${pin.version}); ${alias}`];
  },
  // One pin per CPU: x64 resolves to the Intel tarball (its bytes are checked against the x64 digest),
  // and a CPU the pin lacks is refused before any download.
  arch: () => {
    const p = pin as unknown as { assets?: Record<string, { asset: string; sha256: string }> };
    const both = ["arm64", "x64"].every((k) => /^nvim-macos-[a-z0-9_]+\.tar\.gz$/.test(p.assets?.[k]?.asset ?? "") && /^[0-9a-f]{64}$/.test(p.assets?.[k]?.sha256 ?? ""));
    const dir = mkdtempSync(join(tmpdir(), "ulvim-arch-"));
    try {
      const bad = join(dir, "x.tar.gz");
      writeFileSync(bad, "not the release");
      const run = (arch: string, args: string[]) => {
        const env = { ...process.env, ULVIM_OS: "darwin", ULVIM_NVIM_ARCH: arch, ULVIM_NVIM_OPT: join(dir, "opt"), ULVIM_NVIM_BIN: join(dir, "bin") };
        const r = Bun.spawnSync([process.execPath, "scripts/nvim-install.ts", ...args], { cwd: ROOT, env, stdout: "pipe" });
        return { code: r.exitCode, j: JSON.parse(r.stdout.toString() || "{}") };
      };
      const x = run("x64", ["--file", bad]);
      const u = run("ppc", []);
      const ok = both && x.code === 1 && x.j.asset === "nvim-macos-x86_64.tar.gz" && x.j.want === p.assets?.x64?.sha256 && u.code === 1 && /no tarball for this CPU \(ppc\)/.test(u.j.error ?? "");
      return [ok, `both pinned ${both}; x64 -> ${x.j.asset} (${x.j.refused}); ppc -> ${u.j.error}`];
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  // ISC-189: Linux has its own tarballs. Both Linux CPUs are pinned, Linux on x64 resolves to the
  // linux-x86_64 tarball (wrong bytes are checked against its digest), and a Linux CPU the pin lacks is refused.
  linux: () => {
    const p = pin as unknown as { assets?: Record<string, { asset: string; sha256: string }> };
    const both = ["linux-x64", "linux-arm64"].every((k) => /^nvim-linux-[a-z0-9_]+\.tar\.gz$/.test(p.assets?.[k]?.asset ?? "") && /^[0-9a-f]{64}$/.test(p.assets?.[k]?.sha256 ?? ""));
    const dir = mkdtempSync(join(tmpdir(), "ulvim-linux-"));
    try {
      const bad = join(dir, "x.tar.gz");
      writeFileSync(bad, "not the release");
      const run = (arch: string, args: string[]) => {
        const env = { ...process.env, ULVIM_OS: "linux", ULVIM_NVIM_ARCH: arch, ULVIM_NVIM_OPT: join(dir, "opt"), ULVIM_NVIM_BIN: join(dir, "bin") };
        const r = Bun.spawnSync([process.execPath, "scripts/nvim-install.ts", ...args], { cwd: ROOT, env, stdout: "pipe" });
        return { code: r.exitCode, j: JSON.parse(r.stdout.toString() || "{}") };
      };
      const x = run("x64", ["--file", bad]);
      const u = run("ppc", []);
      const ok = both && x.code === 1 && x.j.asset === "nvim-linux-x86_64.tar.gz" && x.j.want === p.assets?.["linux-x64"]?.sha256 && u.code === 1 && /no tarball for this CPU \(linux-ppc\)/.test(u.j.error ?? "");
      return [ok, `both pinned ${both}; linux x64 -> ${x.j.asset} (${x.j.refused}); linux ppc -> ${u.j.error}`];
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  // ISC-190: the fix the installer names for a missing tree-sitter CLI fits the OS: the upstream release
  // binary and a C compiler on Linux, Homebrew on a Mac. Runs the installer's check in an empty home with
  // a PATH that holds no tree-sitter, so nothing is installed or changed.
  "ts-hint": () => {
    const dir = mkdtempSync(join(tmpdir(), "ulvim-hint-"));
    try {
      const zsh = Bun.which("zsh");
      if (!zsh) return [false, "needs zsh on PATH"];
      // A PATH that holds zsh and nothing else, and none of this machine's zsh startup files.
      const only = join(dir, "only-zsh");
      mkdirSync(only);
      symlinkSync(zsh, join(only, "zsh"));
      // A zsh startup file that resets PATH: a lookup that goes through zsh loses ~/.local/bin and fails.
      writeFileSync(join(dir, ".zshenv"), "export PATH=/nonexistent\n");
      const step = (os: string) => {
        const env = { ...process.env, ULVIM_OS: os, HOME: dir, ZDOTDIR: dir, PATH: only };
        const r = Bun.spawnSync([process.execPath, "scripts/install.ts", "--check", "--no-nvim"], { cwd: ROOT, env, stdout: "pipe", stderr: "pipe" });
        const j = JSON.parse(r.stdout.toString().trim().split("\n").pop() || "{}") as { steps?: { step: string; ok: boolean; next?: string }[] };
        return j.steps?.find((x) => x.step === "tree-sitter");
      };
      const next = (os: string) => { const s = step(os); return s && !s.ok ? s.next ?? "" : ""; };
      const [lin, mac] = [next("linux"), next("darwin")];
      // The Linux fix needs no root: a CLI put in ~/.local/bin is found before that folder is on PATH.
      mkdirSync(join(dir, ".local/bin"), { recursive: true });
      writeFileSync(join(dir, ".local/bin/tree-sitter"), "#!/bin/sh\necho 'tree-sitter 0.27.1'\n", { mode: 0o755 });
      const found = step("linux")?.ok === true;
      const ok = /tree-sitter-linux-/.test(lin) && /~\/\.local\/bin\/tree-sitter/.test(lin) && /sha256sum/.test(lin) && !/usr\/local/.test(lin) && /C compiler/.test(lin) && !/brew/i.test(lin) && /brew install tree-sitter-cli/.test(mac) && found;
      return [ok, `linux: ${lin.slice(0, 60) || "no fix named"}…; mac: ${mac.slice(0, 40) || "no fix named"}…; found in ~/.local/bin ${found}`];
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  // ISC-211: a ~/.local/bin/nvim the installer did not make is never run, replaced or counted as installed,
  // whatever it is, and a link of the installer's own is still let through.
  "foreign-nvim": () => {
    const dir = mkdtempSync(join(tmpdir(), "ulvim-foreign-"));
    try {
      const bad = join(dir, "x.tar.gz");
      writeFileSync(bad, "not the release");
      const opt = join(dir, "opt");
      const mine = "#!/bin/sh\necho mine\n";
      // One run per case, each with its own bin folder holding the person's nvim.
      const run = (name: string, make: (nvim: string) => void, args: string[], optDir = opt) => {
        const bin = join(dir, name);
        mkdirSync(bin, { recursive: true });
        make(join(bin, "nvim"));
        const env = { ...process.env, ULVIM_NVIM_OPT: optDir, ULVIM_NVIM_BIN: bin };
        const r = Bun.spawnSync([process.execPath, "scripts/nvim-install.ts", ...args], { cwd: ROOT, env, stdout: "pipe", stderr: "pipe" });
        let j: Record<string, unknown> = {};
        try { j = JSON.parse(r.stdout.toString() || "{}"); } catch { /* scored as not refused */ }
        return { code: r.exitCode, j, bin };
      };
      const refused = (x: { code: number | null; j: Record<string, unknown> }) => x.code === 1 && x.j.refused === "existing nvim" && /mv /.test(String(x.j.next ?? ""));
      const file = run("file", (n) => writeFileSync(n, mine, { mode: 0o755 }), ["--file", bad]);
      const kept = readFileSync(join(file.bin, "nvim"), "utf8") === mine;
      const folder = run("folder", (n) => mkdirSync(n), ["--file", bad]);
      const outside = run("outside", (n) => symlinkSync("/usr/bin/true", n), ["--file", bad]);
      const climbs = run("climbs", (n) => symlinkSync(`${opt}/../elsewhere/nvim`, n), ["--file", bad]);
      const ours = run("ours", (n) => symlinkSync(join(opt, "current/bin/nvim"), n), ["--file", bad]);
      const untouched = !existsSync(opt);
      // A link into the install folder that hops back out is not ours either: every hop is resolved.
      const opt3 = join(dir, "opt3");
      mkdirSync(opt3, { recursive: true });
      symlinkSync("/usr/bin/true", join(opt3, "hop"));
      const chain = run("chain", (n) => symlinkSync(join(opt3, "hop"), n), ["--file", bad], opt3);
      // A link that cannot be resolved (a loop inside the install folder) is refused, never assumed to be ours.
      const opt4 = join(dir, "opt4");
      mkdirSync(opt4, { recursive: true });
      symlinkSync(join(opt4, "loop"), join(opt4, "loop"));
      const loop = run("loop", (n) => symlinkSync(join(opt4, "loop"), n), ["--file", bad], opt4);
      // A path with a space: the fix quotes it, so a pasted command moves the right file.
      const spaced = run("has space", (n) => writeFileSync(n, mine, { mode: 0o755 }), ["--file", bad]);
      const quoted = String(spaced.j.next ?? "").includes(`'${join(spaced.bin, "nvim")}'`);
      // The pin is already unpacked and the person's own nvim reports the same version: still refused,
      // before anything is fetched, and their file is not counted as the install.
      const opt2 = join(dir, "opt2");
      const fake = `#!/bin/sh\necho "NVIM v${pin.version}"\n`;
      mkdirSync(join(opt2, `v${pin.version}/bin`), { recursive: true });
      writeFileSync(join(opt2, `v${pin.version}/bin/nvim`), fake, { mode: 0o755 });
      const same = run("same", (n) => writeFileSync(n, fake, { mode: 0o755 }), [], opt2);
      const check = run("check", (n) => writeFileSync(n, fake, { mode: 0o755 }), ["--check"], opt2);
      const seen = typeof check.j.foreign === "string" && check.j.installed === null;
      const cases = { file: refused(file), folder: refused(folder), outside: refused(outside), climbs: refused(climbs), chain: refused(chain), loop: refused(loop), spaced: refused(spaced), same: refused(same) };
      const ok = Object.values(cases).every(Boolean) && kept && untouched && ours.j.refused === "sha256 mismatch" && seen && quoted;
      const failed = Object.entries(cases).filter(([, v]) => !v).map(([k]) => k);
      return [ok, `refused ${8 - failed.length} of 8 foreign cases${failed.length ? ` (not: ${failed.join(", ")})` : ""}; fix quotes a spaced path ${quoted}; their file kept ${kept}; nothing unpacked ${untouched}; own link let through ${ours.j.refused === "sha256 mismatch"}; --check names it ${seen}`];
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  // ISC-217: --latest moves the pin only after the new release installed, so a refused install leaves neovim.json
  // as it was. Runs a copy of the script beside a copy of the pin; a CPU the pin lacks makes the install refuse.
  "latest-pin-order": () => {
    const dir = mkdtempSync(join(tmpdir(), "ulvim-latest-"));
    try {
      mkdirSync(join(dir, "scripts"));
      writeFileSync(join(dir, "scripts/nvim-install.ts"), readFileSync(join(ROOT, "scripts/nvim-install.ts")));
      const pinFile = join(dir, "neovim.json");
      writeFileSync(pinFile, readFileSync(join(ROOT, "neovim.json")));
      const before = readFileSync(pinFile, "utf8");
      const mtime = statSync(pinFile).mtimeMs;
      Bun.sleepSync(30);
      const env = { ...process.env, ULVIM_NVIM_ARCH: "nocpu", ULVIM_NVIM_OPT: join(dir, "opt"), ULVIM_NVIM_BIN: join(dir, "bin") };
      const r = Bun.spawnSync([process.execPath, join(dir, "scripts/nvim-install.ts"), "--latest"], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
      let j: Record<string, unknown> = {};
      try { j = JSON.parse(r.stdout.toString() || "{}"); } catch { /* scored below */ }
      const reached = /pins no tarball for this CPU/.test(String(j.error ?? ""));
      const untouched = readFileSync(pinFile, "utf8") === before && statSync(pinFile).mtimeMs === mtime;
      return [r.exitCode === 1 && reached && untouched, `exit ${r.exitCode}; reached the install ${reached}${reached ? "" : ` (${String(j.error ?? j.refused ?? "no JSON")})`}; pin file untouched ${untouched}`];
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  // ISC-212: with no zsh on PATH the installer prints one step that says so and exits 1.
  "no-zsh": () => {
    const dir = mkdtempSync(join(tmpdir(), "ulvim-nozsh-"));
    try {
      const env = { ...process.env, HOME: dir, PATH: dir };
      const r = Bun.spawnSync([process.execPath, "scripts/install.ts", "--check", "--no-nvim"], { cwd: ROOT, env, stdout: "pipe", stderr: "pipe" });
      const j = JSON.parse(r.stdout.toString().trim().split("\n").pop() || "{}") as { ok?: boolean; steps?: { step: string; ok: boolean; next?: string }[] };
      const s = j.steps?.[0];
      const ok = r.exitCode === 1 && j.ok === false && j.steps?.length === 1 && s?.step === "zsh" && s.ok === false && /zsh/.test(s.next ?? "") && r.stderr.toString() === "";
      return [ok, `exit ${r.exitCode}; step ${s?.step}; ${r.stderr.toString().length} bytes stderr`];
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
  // ISC-144: wrong bytes are refused before anything is unpacked or linked.
  tamper: () => {
    const dir = mkdtempSync(join(tmpdir(), "ulvim-pin-"));
    try {
      const bad = join(dir, "nvim-macos-arm64.tar.gz");
      writeFileSync(bad, "not the release");
      const env = { ...process.env, ULVIM_NVIM_OPT: join(dir, "opt"), ULVIM_NVIM_BIN: join(dir, "bin") };
      const p = Bun.spawnSync([process.execPath, "scripts/nvim-install.ts", "--file", bad], { cwd: ROOT, env, stdout: "pipe" });
      const res = JSON.parse(p.stdout.toString() || "{}");
      const installed = existsSync(join(dir, "opt")) && readdirSync(join(dir, "opt")).some((n) => n.startsWith("v"));
      const linked = existsSync(join(dir, "bin/nvim"));
      return [p.exitCode === 1 && res.refused === "sha256 mismatch" && !installed && !linked, `exit ${p.exitCode}, ${res.refused ?? res.error}, installed ${installed}, linked ${linked}`];
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  },
};

const name = process.argv[2];
const check = checks[name ?? ""];
if (!check) { console.log(`usage: neovim_pin.ts <${Object.keys(checks).join("|")}>`); process.exit(2); }
const [ok, detail] = check();
console.log(`${ok ? "PASS" : "FAIL"} ${name} — ${detail}`);
process.exit(ok ? 0 : 1);
