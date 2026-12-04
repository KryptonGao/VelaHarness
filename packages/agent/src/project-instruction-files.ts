import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultProjectInstructionSettings, type ProjectInstructionFiles, type ProjectInstructionSettings } from "@vela/shared";

export interface ProjectInstructionFile {
  global?: true;
  path: string;
  content: string;
  hash: string;
}

interface ProjectInstructionWorkspace {
  cwd: string;
  hasWorkspace: boolean;
  settings?: ProjectInstructionSettings;
}

interface ProjectInstructionOptions extends ProjectInstructionWorkspace {
  agentDir: string;
}

const agentsNames = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD"];
const claudeNames = ["CLAUDE.md", "CLAUDE.MD"];
const instructionGroups: Record<ProjectInstructionFiles, readonly (readonly string[])[]> = {
  auto: [[...agentsNames, ...claudeNames]],
  agents: [agentsNames],
  claude: [claudeNames],
  both: [agentsNames, claudeNames],
};
const pathTools = new Set(["read", "edit", "write", "ls", "find", "grep"]);

type WorkspaceEntry = { kind: "directory"; path: string } | { kind: "file" | "missing" };
type AncestorScope = { directory: string; realDirectory: string };

export function projectInstructionFamily(path: string): "agents" | "claude" | undefined {
  const name = basename(path);
  if (agentsNames.includes(name)) return "agents";
  if (claudeNames.includes(name)) return "claude";
}

function resolvePath(path: string, base?: string): string {
  if (path === "~") return homedir();
  if (path.startsWith("~/") || (sep === "\\" && path.startsWith("~\\"))) return resolve(homedir(), path.slice(2));
  if (path.startsWith("file://")) return resolve(fileURLToPath(path));
  return base === undefined ? resolve(path) : resolve(base, path);
}

function relativeWithin(root: string, path: string): string | undefined {
  const suffix = relative(root, path);
  return suffix === ".." || suffix.startsWith(`..${sep}`) || isAbsolute(suffix) ? undefined : suffix;
}

function ancestorDirectories(directory: string): string[] {
  const directories = [directory];
  while (dirname(directory) !== directory) {
    directory = dirname(directory);
    directories.push(directory);
  }
  return directories.reverse();
}

function canonicalDirectory(directory: string): string | undefined {
  try {
    const real = realpathSync(directory);
    if (statSync(real).isDirectory()) return real;
  } catch {
    return undefined;
  }
}

function workspaceEntry(realCwd: string, suffix: string): WorkspaceEntry | undefined {
  let directory = realCwd;
  const components = suffix ? suffix.split(sep) : [];
  try {
    for (const [index, component] of components.entries()) {
      const path = join(directory, component);
      const entry = lstatSync(path, { throwIfNoEntry: false });
      if (!entry) return { kind: "missing" };
      const real = entry.isSymbolicLink() ? realpathSync(path) : path;
      if (relativeWithin(realCwd, real) === undefined) return undefined;
      const info = entry.isSymbolicLink() ? statSync(real) : entry;
      if (!info.isDirectory()) return info.isFile() && index === components.length - 1 ? { kind: "file" } : undefined;
      directory = real;
    }
    return { kind: "directory", path: directory };
  } catch {
    return undefined;
  }
}

function readRegularFile(target: string, maxBytes = Infinity): Buffer | undefined {
  try {
    const expected = lstatSync(target);
    if (!expected.isFile() || expected.size > maxBytes) return undefined;
    const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const opened = fstatSync(fd);
      if (!opened.isFile() || opened.size > maxBytes || opened.dev !== expected.dev || opened.ino !== expected.ino || realpathSync(target) !== target) return undefined;
      return readFileSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    return undefined;
  }
}

function readInstruction(directory: string, realDirectory: string, names: readonly string[], trustedTree?: string, mainInstructions?: readonly ProjectInstructionFile[]): ProjectInstructionFile | undefined {
  for (const name of names) {
    try {
      const path = join(directory, name);
      const target = realpathSync(join(realDirectory, name));
      if (dirname(target) !== realDirectory && (trustedTree === undefined || relativeWithin(trustedTree, target) === undefined)) {
        const mainInstruction = mainInstructions?.find(file => basename(file.path) === name);
        if (mainInstruction && realpathSync(mainInstruction.path) === target) {
          return { ...mainInstruction, path };
        }
        continue;
      }
      const bytes = readRegularFile(target);
      if (bytes) return { path, content: bytes.toString("utf8"), hash: createHash("sha256").update(bytes).digest("hex") };
    } catch {
      continue;
    }
  }
}

function nestedWorktree(scopes: readonly AncestorScope[]): { realDirectory: string; mainRoot: string } | undefined {
  try {
    for (const { directory, realDirectory } of scopes.toReversed()) {
      const marker = join(realDirectory, ".git");
      const entry = lstatSync(marker, { throwIfNoEntry: false });
      if (!entry) continue;
      const gitFile = entry.isSymbolicLink() ? realpathSync(marker) : marker;
      if (!relativeWithin(realDirectory, gitFile) || statSync(gitFile).isDirectory()) return undefined;
      const pointer = readRegularFile(gitFile, 4096)?.toString("utf8").trim();
      if (!pointer?.startsWith("gitdir: ")) continue;
      const gitDir = resolve(directory, pointer.slice(8).trim());
      const adminDir = canonicalDirectory(gitDir);
      if (!adminDir) return undefined;
      const mainGitDirs = scopes.flatMap(scope => {
        if (!relativeWithin(scope.realDirectory, realDirectory)) return [];
        const commonDir = canonicalDirectory(join(scope.realDirectory, ".git"));
        return commonDir && dirname(commonDir) === scope.realDirectory ? [commonDir] : [];
      });
      if (relativeWithin(realDirectory, adminDir) === undefined && !mainGitDirs.some(root => relativeWithin(root, adminDir) !== undefined)) return undefined;
      if (!lstatSync(join(adminDir, "HEAD"), { throwIfNoEntry: false })?.isFile()) return undefined;
      const common = readRegularFile(join(adminDir, "commondir"), 4096)?.toString("utf8").trim();
      const commonDir = common ? canonicalDirectory(resolve(gitDir, common)) : adminDir;
      return commonDir && mainGitDirs.includes(commonDir) ? { realDirectory, mainRoot: dirname(commonDir) } : undefined;
    }
  } catch {
    return undefined;
  }
}

export function discoverProjectInstructionFiles(options: ProjectInstructionOptions, activeDirectories: Iterable<string> = []): ProjectInstructionFile[] {
  const settings = options.settings ?? defaultProjectInstructionSettings;
  if (!settings.enabled) return [];

  const groups = instructionGroups[settings.files];
  const readDirectory = (directory: string, realDirectory: string, trustedTree?: string, mainInstructions?: readonly ProjectInstructionFile[]) =>
    groups.flatMap(names => {
      const file = readInstruction(directory, realDirectory, names, trustedTree, mainInstructions);
      return file ? [file] : [];
    });
  const agentDir = resolvePath(options.agentDir);
  const realAgentDir = canonicalDirectory(agentDir);
  const global = realAgentDir ? readDirectory(agentDir, realAgentDir, dirname(realAgentDir) === realAgentDir ? undefined : realAgentDir) : [];
  const files: ProjectInstructionFile[] = global.map(file => ({ ...file, global: true }));
  if (!options.hasWorkspace) return files;

  const cwd = resolvePath(options.cwd);
  const realCwd = canonicalDirectory(cwd);
  const scopes = ancestorDirectories(cwd).flatMap(directory => {
    const realDirectory = directory === cwd ? realCwd : canonicalDirectory(directory);
    return realDirectory === undefined ? [] : [{ directory, realDirectory }];
  });
  const worktree = nestedWorktree(scopes);
  const selectedByDirectory = new Map<string, ProjectInstructionFile[]>();
  if (realAgentDir && global.length) selectedByDirectory.set(realAgentDir, global);
  for (const { directory, realDirectory } of scopes) {
    if (selectedByDirectory.has(realDirectory)) continue;
    const mainInstructions = worktree?.realDirectory === realDirectory ? selectedByDirectory.get(worktree.mainRoot) : undefined;
    selectedByDirectory.set(realDirectory, readDirectory(directory, realDirectory, realCwd, mainInstructions));
  }
  const shadowedNames = new Set(worktree && selectedByDirectory.get(worktree.realDirectory)?.map(file => basename(file.path)));
  for (const [realDirectory, selected] of selectedByDirectory) {
    if (selected === global) continue;
    for (const file of selected) {
      if (realDirectory !== worktree?.mainRoot || !shadowedNames.has(basename(file.path))) files.push(file);
    }
  }
  if (!realCwd) return files;

  const suffixes = new Map<string, number>();
  for (const directory of activeDirectories) {
    const path = resolve(cwd, directory);
    const suffix = relativeWithin(cwd, path) ?? relativeWithin(realCwd, path);
    if (suffix) suffixes.set(suffix, suffix.split(sep).length);
  }
  const ordered = [...suffixes].sort(([left, leftDepth], [right, rightDepth]) => leftDepth - rightDepth || (left < right ? -1 : left > right ? 1 : 0));
  for (const [suffix] of ordered) {
    const entry = workspaceEntry(realCwd, suffix);
    if (entry?.kind !== "directory" || selectedByDirectory.has(entry.path)) continue;
    const selected = readDirectory(join(cwd, suffix), entry.path, realCwd);
    selectedByDirectory.set(entry.path, selected);
    files.push(...selected);
  }
  return files;
}

export function getProjectInstructionScopeDirectories(options: ProjectInstructionWorkspace, toolName: string, input: unknown): string[] {
  if (!(options.settings ?? defaultProjectInstructionSettings).enabled) return [];
  if (!options.hasWorkspace || !pathTools.has(toolName) || !input || typeof input !== "object" || !Object.hasOwn(input, "path")) return [];
  const { path } = input as { path: unknown };
  if (typeof path !== "string" || path.length === 0 || path.includes("\0")) return [];
  try {
    const cwd = resolvePath(options.cwd);
    const target = resolvePath(path.replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ").replace(/^@/, ""), cwd);
    const realCwd = canonicalDirectory(cwd);
    if (!realCwd) return [];
    const suffix = relativeWithin(cwd, target) ?? relativeWithin(realCwd, target);
    if (!suffix) return [];
    const entry = workspaceEntry(realCwd, suffix);
    if (!entry) return [];
    const scoped = join(cwd, suffix);
    const directories: string[] = [];
    for (let directory = entry.kind === "directory" ? scoped : dirname(scoped); directory !== cwd; directory = dirname(directory)) {
      directories.push(directory);
    }
    return directories.reverse();
  } catch {
    return [];
  }
}
