import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs, { mkdirSync, mkdtempSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import type { ProjectInstructionFiles } from "@vela/shared";
import { discoverProjectInstructionFiles, getProjectInstructionScopeDirectories, projectInstructionFamily } from "../src/project-instruction-files";

const bothSettings = { enabled: true, files: "both" } as const;

function fixture(context: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "vela-project-instructions-"));
  context.after(() => rmSync(root, { force: true, recursive: true }));
  const parent = join(root, "parent");
  const cwd = join(parent, "workspace");
  const agentDir = join(root, "profile");
  mkdirSync(cwd, { recursive: true });
  mkdirSync(agentDir);
  const options = { cwd, agentDir, hasWorkspace: true };
  const files = (active?: Iterable<string>, mode?: ProjectInstructionFiles) => discoverProjectInstructionFiles(
    mode === undefined ? options : { ...options, settings: { enabled: true, files: mode } }, active,
  ).filter(file => file.path.startsWith(`${root}${sep}`));
  const dirs = (toolName: string, input: unknown) => getProjectInstructionScopeDirectories(options, toolName, input);
  return { root, parent, cwd, agentDir, options, files, dirs };
}

test("loads Pi global instructions first, then outermost ancestors through cwd", context => {
  const { root, parent, cwd, agentDir, files, options } = fixture(context);
  const paths = [join(agentDir, "CLAUDE.md"), join(root, "AGENTS.md"), join(parent, "AGENTS.md"), join(cwd, "AGENTS.override.md")];
  for (const [index, path] of paths.entries()) writeFileSync(path, `instructions ${index}`);
  writeFileSync(join(parent, "CLAUDE.md"), "not selected");
  writeFileSync(join(cwd, "AGENTS.md"), "shadowed by override");

  assert.deepEqual(files().map(file => file.path), paths);
  assert.deepEqual(files().map(file => file.content), paths.map((_path, index) => `instructions ${index}`));

  const shared = discoverProjectInstructionFiles({ ...options, agentDir: parent }).filter(file => file.path.startsWith(`${root}${sep}`));
  assert.deepEqual(shared.map(file => file.path), [paths[2], paths[1], paths[3]]);
});

for (const [mode, preferred, excluded] of [["agents", "AGENTS.md", "CLAUDE.md"], ["claude", "CLAUDE.md", "AGENTS.md"]] as const) {
  test(`${mode} mode neither probes nor falls back to the other family`, context => {
    const { parent, cwd, agentDir, files } = fixture(context);
    const nested = join(cwd, "nested");
    mkdirSync(nested);
    const directories = [agentDir, parent, cwd, nested];
    for (const directory of directories) writeFileSync(join(directory, excluded), "excluded");

    const realpath = context.mock.method(fs, "realpathSync");
    syncBuiltinESMExports();
    try {
      assert.deepEqual(files([nested], mode), []);
      const selected = directories.map(directory => join(directory, preferred));
      for (const path of selected) writeFileSync(path, "selected");
      assert.deepEqual(files([nested], mode).map(file => file.path), selected);
      const families = realpath.mock.calls.map(({ arguments: [path] }) => typeof path === "string" && projectInstructionFamily(path));
      assert.deepEqual([...new Set(families.filter(Boolean))], [mode]);
    } finally {
      realpath.mock.restore();
      syncBuiltinESMExports();
    }
  });
}

test("both selects one file per family, with global first and AGENTS before CLAUDE", context => {
  const { root, parent, cwd, agentDir, options, files } = fixture(context);
  const paths = [agentDir, parent, cwd].flatMap(directory => [join(directory, "AGENTS.override.md"), join(directory, "CLAUDE.md")]);
  for (const path of paths) writeFileSync(path, path);
  for (const directory of [agentDir, parent, cwd]) writeFileSync(join(directory, "AGENTS.md"), "shadowed");

  assert.deepEqual(files(undefined, "both").map(file => [file.path, file.global]), paths.map((path, index) => [path, index < 2 ? true : undefined]));
  assert.deepEqual(discoverProjectInstructionFiles({ ...options, hasWorkspace: false, settings: bothSettings }).map(file => file.path), paths.slice(0, 2));

  const agentAlias = join(root, "profile-alias");
  symlinkSync(parent, agentAlias, "dir");
  const shared = discoverProjectInstructionFiles({ ...options, agentDir: agentAlias, settings: bothSettings })
    .filter(file => file.path.startsWith(`${root}${sep}`));
  assert.deepEqual(shared.map(file => file.path), [join(agentAlias, "AGENTS.override.md"), join(agentAlias, "CLAUDE.md"), ...paths.slice(4)]);
});

test("classifies discovered instruction filenames without inspecting the filesystem", () => {
  assert.deepEqual(["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD", "claude.md", "CLAUDE.md.bak"]
    .map(name => projectInstructionFamily(join("project", name))), ["agents", "agents", "agents", "claude", "claude", undefined, undefined]);
});

test("a nested linked worktree shadows only its main checkout's matching instruction filename", context => {
  const { root, parent, cwd, agentDir } = fixture(context);
  const admin = join(parent, ".git", "worktrees", "linked");
  const child = join(cwd, "project");
  mkdirSync(admin, { recursive: true });
  mkdirSync(child);
  writeFileSync(join(admin, "HEAD"), "ref: refs/heads/linked\n");
  writeFileSync(join(admin, "commondir"), "../..\n");
  writeFileSync(join(cwd, ".git"), "gitdir: ../.git/worktrees/linked\n");
  const main = join(parent, "AGENTS.md");
  const worktree = join(cwd, "AGENTS.md");
  const otherAncestor = join(root, "AGENTS.md");
  const project = join(child, "CLAUDE.md");
  for (const path of [main, worktree, otherAncestor, project]) writeFileSync(path, path);
  const paths = (profile = agentDir, mode: ProjectInstructionFiles = "auto") => discoverProjectInstructionFiles({
    cwd: child, agentDir: profile, hasWorkspace: true, settings: { enabled: true, files: mode },
  }).filter(file => file.path.startsWith(`${root}${sep}`)).map(file => file.path);

  assert.deepEqual(paths(), [otherAncestor, worktree, project]);
  assert.deepEqual(paths(parent), [main, otherAncestor, worktree, project]);

  const fallback = join(cwd, "CLAUDE.md");
  renameSync(worktree, fallback);
  assert.deepEqual(paths(), [otherAncestor, main, fallback, project]);
  rmSync(fallback);
  assert.deepEqual(paths(), [otherAncestor, main, project]);

  const mainClaude = join(parent, "CLAUDE.md");
  const worktreeOverride = join(cwd, "AGENTS.override.md");
  for (const path of [mainClaude, worktreeOverride, fallback]) writeFileSync(path, path);
  assert.deepEqual(paths(agentDir, "both"), [otherAncestor, main, worktreeOverride, fallback, project]);
  assert.deepEqual(paths(parent, "both"), [main, mainClaude, otherAncestor, worktreeOverride, fallback, project]);
});

test("a non-Vela worktree resolves its common Git directory through a confined .git alias", context => {
  const { parent, cwd, files } = fixture(context);
  const common = join(parent, "git-storage");
  const admin = join(common, "worktrees", "linked");
  mkdirSync(admin, { recursive: true });
  symlinkSync(common, join(parent, ".git"), "dir");
  writeFileSync(join(admin, "HEAD"), "ref: refs/heads/linked\n");
  writeFileSync(join(admin, "commondir"), "../..\n");
  writeFileSync(join(cwd, ".git"), `gitdir: ${join(parent, ".git", "worktrees", "linked")}\n`);
  writeFileSync(join(parent, "AGENTS.md"), "main instructions");
  const worktree = join(cwd, "AGENTS.md");
  writeFileSync(worktree, "worktree instructions");

  assert.deepEqual(files().map(file => file.path), [worktree]);
});

test("a nested worktree can shadow its main checkout with a link to the same authorized instruction", context => {
  const { parent, cwd, files } = fixture(context);
  const admin = join(parent, ".git", "worktrees", "linked");
  mkdirSync(admin, { recursive: true });
  writeFileSync(join(admin, "HEAD"), "ref: refs/heads/linked\n");
  writeFileSync(join(admin, "commondir"), "../..\n");
  writeFileSync(join(cwd, ".git"), "gitdir: ../.git/worktrees/linked\n");
  const main = join(parent, "AGENTS.md");
  const mainClaude = join(parent, "CLAUDE.md");
  const worktree = join(cwd, "AGENTS.md");
  const worktreeClaude = join(cwd, "CLAUDE.md");
  writeFileSync(main, "shared instructions");
  writeFileSync(mainClaude, "shared Claude instructions");
  symlinkSync(main, worktree, "file");
  symlinkSync(mainClaude, worktreeClaude, "file");

  assert.deepEqual(files().map(file => [file.path, file.content]), [[worktree, "shared instructions"]]);
  assert.deepEqual(files(undefined, "both").map(file => [file.path, file.content]), [[worktree, "shared instructions"], [worktreeClaude, "shared Claude instructions"]]);
});

test("worktree metadata redirected outside the official ancestors cannot shadow instructions", context => {
  const { root, parent, cwd, files } = fixture(context);
  const common = join(parent, ".git");
  const admin = join(root, "elsewhere");
  mkdirSync(join(common, "worktrees"), { recursive: true });
  mkdirSync(admin);
  symlinkSync(admin, join(common, "worktrees", "linked"), "dir");
  writeFileSync(join(admin, "HEAD"), "ref: refs/heads/linked\n");
  writeFileSync(join(admin, "commondir"), `${common}\n`);
  writeFileSync(join(cwd, ".git"), "gitdir: ../.git/worktrees/linked\n");
  const instructions = [join(parent, "AGENTS.md"), join(cwd, "AGENTS.md")];
  for (const path of instructions) writeFileSync(path, path);
  assert.deepEqual(files().map(file => file.path), instructions);
});

test("global and ancestor candidates can link to files inside their trusted locations", context => {
  const { parent, agentDir, files } = fixture(context);
  const snippets = join(agentDir, "snippets");
  mkdirSync(snippets);
  const globalTarget = join(snippets, "global.md");
  const ancestorTarget = join(parent, "local.md");
  const global = join(agentDir, "AGENTS.md");
  const ancestor = join(parent, "AGENTS.md");
  writeFileSync(globalTarget, "global instructions");
  writeFileSync(ancestorTarget, "ancestor instructions");
  symlinkSync(globalTarget, global, "file");
  symlinkSync(ancestorTarget, ancestor, "file");
  assert.deepEqual(files().map(file => [file.path, file.content]), [[global, "global instructions"], [ancestor, "ancestor instructions"]]);
});

test("no workspace loads only global instructions without inspecting cwd or active directories", context => {
  const { parent, agentDir } = fixture(context);
  const global = join(agentDir, "AGENTS.md");
  writeFileSync(global, "global");
  writeFileSync(join(parent, "AGENTS.md"), "must not be read");
  const noWorkspace = { agentDir, hasWorkspace: false, get cwd(): string { throw new Error("cwd inspected"); } };
  const active = { [Symbol.iterator](): IterableIterator<string> { throw new Error("active directories inspected"); } };

  assert.deepEqual(discoverProjectInstructionFiles(noWorkspace, active).map(file => file.path), [global]);
  assert.deepEqual(getProjectInstructionScopeDirectories(noWorkspace, "read", { path: "child/file" }), []);
});

test("disabled discovery and tool scoping do not inspect paths or active directories", () => {
  const options = {
    settings: { enabled: false, files: "both" } as const,
    get agentDir(): string { throw new Error("agentDir inspected"); },
    get cwd(): string { throw new Error("cwd inspected"); },
    get hasWorkspace(): boolean { throw new Error("workspace inspected"); },
  };
  const active = { [Symbol.iterator](): IterableIterator<string> { throw new Error("active directories inspected"); } };
  const input = { get path(): string { throw new Error("tool path inspected"); } };
  assert.deepEqual(discoverProjectInstructionFiles(options, active), []);
  assert.deepEqual(getProjectInstructionScopeDirectories(options, "read", input), []);
});

test("keeps file text verbatim and hashes file bytes rather than timestamps", context => {
  const { cwd, files } = fixture(context);
  const path = join(cwd, "AGENTS.md");
  const initial = "\ufeff \r\nKeep whitespace.  \r\n\r\n";
  const changed = initial.replace("Keep", "Save");
  const timestamp = new Date("2020-01-02T03:04:05Z");
  writeFileSync(path, initial);
  utimesSync(path, timestamp, timestamp);
  const before = files().find(file => file.path === path);
  assert.deepEqual(before, { path, content: initial, hash: createHash("sha256").update(initial).digest("hex") });

  writeFileSync(path, changed);
  utimesSync(path, timestamp, timestamp);
  assert.equal(statSync(path).mtimeMs, timestamp.getTime());
  const after = files().find(file => file.path === path);
  assert.deepEqual(after, { path, content: changed, hash: createHash("sha256").update(changed).digest("hex") });
  assert.notEqual(after?.hash, before?.hash);

  const restored = new Date("2021-02-03T04:05:06Z");
  utimesSync(path, restored, restored);
  assert.deepEqual(files().find(file => file.path === path), after);
  rmSync(path);
  assert.equal(files().find(file => file.path === path), undefined);
});

test("falls back to CLAUDE.md when AGENTS.md is not a regular file", context => {
  const { cwd, files } = fixture(context);
  const preferred = join(cwd, "AGENTS.md");
  const fallback = join(cwd, "CLAUDE.md");
  mkdirSync(preferred);
  writeFileSync(fallback, "fallback");
  assert.deepEqual(files().map(file => file.path), [fallback]);

  rmSync(preferred, { recursive: true });
  writeFileSync(preferred, "");
  assert.deepEqual(files().map(file => [file.path, file.content]), [[preferred, ""]]);
});

test("activates only explicitly scoped descendant chains for structured tool paths", context => {
  const { cwd, files, dirs } = fixture(context);
  const source = join(cwd, "src");
  const feature = join(source, "feature");
  const other = join(cwd, "other");
  mkdirSync(feature, { recursive: true });
  mkdirSync(other);
  const file = join(feature, "index.ts");
  writeFileSync(file, "export {};");
  const instructions = [join(source, "CLAUDE.md"), join(feature, "AGENTS.md"), join(other, "AGENTS.md")];
  for (const path of instructions) writeFileSync(path, "scoped");

  assert.deepEqual(files(), []);
  assert.deepEqual(dirs("read", { path: "@src/feature/index.ts", offset: 1 }), [source, feature]);
  assert.deepEqual(dirs("edit", { path: pathToFileURL(file).href, edits: [] }), [source, feature]);
  assert.deepEqual(dirs("write", { path: join(feature, "new.ts"), content: "" }), [source, feature]);
  assert.deepEqual(dirs("ls", { path: "src/feature" }), [source, feature]);
  assert.deepEqual(dirs("find", { path: source, pattern: "*.ts" }), [source]);
  assert.deepEqual(dirs("grep", { path: file, pattern: "export" }), [source, feature]);
  assert.deepEqual(dirs("write", { path: "src/new/deep/new.ts" }), [source, join(source, "new"), join(source, "new", "deep")]);
  assert.deepEqual(dirs("read", { path: "root-file.ts" }), []);
  assert.deepEqual(files([feature, source, feature, cwd]).map(record => record.path), instructions.slice(0, 2));

  assert.deepEqual(dirs("bash", { command: "cat src/feature/index.ts", path: file }), []);
  assert.deepEqual(dirs("read", "src/feature/index.ts"), []);
  assert.deepEqual(dirs("edit", { file_path: file }), []);
  assert.deepEqual(dirs("write", { path: [file] }), []);
  assert.deepEqual(dirs("grep", { pattern: file }), []);
});

test("both loads active nested pairs once, including through directory aliases", context => {
  const { root, cwd, options, files } = fixture(context);
  const nested = join(cwd, "nested");
  const nestedAlias = join(cwd, "z-alias");
  const workspaceAlias = join(cwd, "workspace-alias");
  mkdirSync(nested);
  symlinkSync(nested, nestedAlias, "dir");
  symlinkSync(cwd, workspaceAlias, "dir");
  const instructions = [cwd, nested].flatMap(directory => [join(directory, "AGENTS.md"), join(directory, "CLAUDE.md")]);
  for (const path of instructions) writeFileSync(path, path);
  const active = getProjectInstructionScopeDirectories({ ...options, settings: bothSettings }, "read", { path: "nested/file.ts" });
  assert.deepEqual(active, [nested]);
  assert.deepEqual(files([workspaceAlias, nestedAlias, ...active], "both").map(file => file.path), instructions);

  const shared = discoverProjectInstructionFiles({ ...options, agentDir: nestedAlias, settings: bothSettings }, active)
    .filter(file => file.path.startsWith(`${root}${sep}`));
  assert.deepEqual(shared.map(file => file.path), [join(nestedAlias, "AGENTS.md"), join(nestedAlias, "CLAUDE.md"), ...instructions.slice(0, 2)]);
});

test("blocks escapes through traversal, sibling prefixes, and symlinks without hiding safe fallbacks", context => {
  const { parent, cwd, agentDir, files, dirs } = fixture(context);
  const outside = `${cwd}-outside`;
  const scoped = join(cwd, "scoped");
  mkdirSync(outside);
  mkdirSync(scoped);
  const secret = join(outside, "AGENTS.md");
  writeFileSync(secret, "outside");
  const escape = join(cwd, "escape");
  symlinkSync(outside, escape, "dir");
  symlinkSync(secret, join(cwd, "AGENTS.md"), "file");
  symlinkSync(secret, join(parent, "AGENTS.md"), "file");
  symlinkSync(secret, join(agentDir, "AGENTS.md"), "file");
  symlinkSync(secret, join(scoped, "AGENTS.md"), "file");
  symlinkSync(secret, join(scoped, "bad.ts"), "file");
  symlinkSync(join(outside, "missing"), join(scoped, "broken"), "file");
  const safe = [join(cwd, "CLAUDE.md"), join(scoped, "CLAUDE.md")];
  for (const path of safe) writeFileSync(path, "safe");

  for (const path of [secret, "../workspace-outside/AGENTS.md", "escape/new.ts", "scoped/bad.ts", "scoped/broken/new.ts"]) {
    assert.deepEqual(dirs("write", { path }), [], path);
  }
  const active = [outside, escape, "../workspace-outside", scoped];
  assert.deepEqual(files(active).map(file => file.path), safe);
  assert.deepEqual(files(active, "both").map(file => file.path), safe);
});

test("supports contained symlinks and revalidates previously active directories", context => {
  const { root, cwd, files, dirs } = fixture(context);
  const real = join(cwd, "real");
  const outside = join(root, "outside");
  const alias = join(cwd, "alias");
  mkdirSync(real);
  mkdirSync(outside);
  writeFileSync(join(real, "instructions.txt"), "contained");
  writeFileSync(join(outside, "AGENTS.md"), "not contained");
  symlinkSync(join(real, "instructions.txt"), join(real, "AGENTS.md"), "file");
  symlinkSync(real, alias, "dir");

  const active = dirs("read", { path: "alias/instructions.txt" });
  assert.deepEqual(active, [alias]);
  assert.deepEqual(files(active).map(file => [file.path, file.content]), [[join(alias, "AGENTS.md"), "contained"]]);
  rmSync(alias);
  symlinkSync(outside, alias, "dir");
  assert.deepEqual(files(active), []);

  const intended = dirs("write", { path: "pending/created.txt" });
  assert.deepEqual(intended, [join(cwd, "pending")]);
  assert.deepEqual(files(intended), []);
  renameSync(real, join(cwd, "pending"));
  writeFileSync(join(cwd, "pending", "CLAUDE.md"), "new fallback");
  assert.deepEqual(files(intended).map(file => file.content), ["new fallback"]);
});
