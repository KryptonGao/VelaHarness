const windowsDriveRoot = /^[A-Za-z]:\//;
const controlCharacters = /[\x00-\x1f\x7f]/;
const maxPathLength = 1024;

function normalizeReferencePath(path: string): string | null {
  if (path.startsWith("\\")) return null;
  const normalized = path.replaceAll("\\", "/");
  if (!normalized || normalized.length > maxPathLength || /^[-~$]/.test(normalized)) return null;

  const relative = windowsDriveRoot.test(normalized)
    ? normalized.slice(3)
    : normalized.replace(/^(?:\.\/|\/)/, "");
  if (/[\s:#?*"'`<>|;&]/.test(relative)) return null;
  if (relative.split("/").some(segment => !segment || segment === "." || segment === "..")) return null;
  return normalized;
}

function isPositiveInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

export function parseFileReference(text: string): { path: string; line?: number } | null {
  if (controlCharacters.test(text)) return null;
  const trimmed = text.trim();
  const location = /#L(\d+)(?:C(\d+))?$/.exec(trimmed) ?? /:(\d+)(?::(\d+))?$/.exec(trimmed);
  const path = normalizeReferencePath(location ? trimmed.slice(0, location.index) : trimmed);
  if (!path) return null;
  if (!location) return { path };

  const [, rawLine, rawColumn] = location;
  const line = Number(rawLine);
  if (!isPositiveInteger(line) || (rawColumn !== undefined && !isPositiveInteger(Number(rawColumn)))) return null;
  return { path, line };
}

export function createFileReferenceResolver(fileSet: ReadonlySet<string>, workspaceRoot: string, truncated = false) {
  const basenameIndex = new Map<string, string[]>();
  for (const path of truncated ? [] : fileSet) {
    const basename = path.slice(path.lastIndexOf("/") + 1);
    const bucket = basenameIndex.get(basename);
    if (bucket) bucket.push(path);
    else basenameIndex.set(basename, [path]);
  }

  const root = workspaceRoot.replaceAll("\\", "/");
  const windows = windowsDriveRoot.test(root);
  const absoluteWorkspace = windows || root.startsWith("/");
  const rootPrefix = `${root.replace(/\/+$/, "")}/`;
  const comparisonPrefix = windows ? rootPrefix.toLowerCase() : rootPrefix;
  const exact = (path: string) => fileSet.has(path) ? path : null;

  return (path: string): string | null => {
    if (controlCharacters.test(path)) return null;
    const candidate = normalizeReferencePath(path.trim());
    if (!candidate) return null;
    if (candidate.startsWith("/") || windowsDriveRoot.test(candidate)) {
      if (!absoluteWorkspace) return null;
      const prefix = candidate.slice(0, rootPrefix.length);
      if ((windows ? prefix.toLowerCase() : prefix) !== comparisonPrefix) return null;
      return exact(candidate.slice(rootPrefix.length));
    }
    if (candidate.startsWith("./")) return exact(candidate.slice(2));
    if (fileSet.has(candidate)) return candidate;
    if (truncated) return null;

    const slash = candidate.lastIndexOf("/");
    const bucket = basenameIndex.get(candidate.slice(slash + 1));
    if (slash === -1) return bucket?.length === 1 ? bucket[0] : null;

    let match = /^(?:a|b)\//.test(candidate) ? exact(candidate.slice(2)) : null;
    const suffix = `/${candidate}`;
    for (const path of bucket ?? []) {
      if (!path.endsWith(suffix)) continue;
      if (match !== null) return null;
      match = path;
    }
    return match;
  };
}
