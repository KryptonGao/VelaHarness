import { createContext, useContext, useEffect, type ComponentProps, type ReactNode } from "react";
import { tr } from "../locale";
import { HighlightedCode } from "./HighlightedCode";
import { FileTypeIcon } from "./FileTypeIcon";
import { Icon } from "./icons";
import { useFilePreview } from "./preview/FilePreviewContext";
import { parseFileReference } from "./preview/file-reference";

export const InsideMarkdownLink = createContext(false);

export function MarkdownAnchor({ children, ...props }: ComponentProps<"a">) {
  return <a {...props}><InsideMarkdownLink.Provider value={true}>{children}</InsideMarkdownLink.Provider></a>;
}

export function MarkdownCode({ className, children }: { className?: string; children?: ReactNode }) {
  const insideLink = useContext(InsideMarkdownLink);
  if (className) return <HighlightedCode className={className}>{children}</HighlightedCode>;
  const reference = !insideLink && typeof children === "string" ? parseFileReference(children) : null;
  if (!reference) return <code className={className}>{children}</code>;
  return <InlineFileReference {...reference}>{children}</InlineFileReference>;
}

function InlineFileReference({ path, line, children }: { path: string; line?: number; children: ReactNode }) {
  const preview = useFilePreview();
  const loadFiles = preview && !preview.fileList ? preview.ensureFileList : undefined;
  useEffect(() => { loadFiles?.(); }, [loadFiles]);

  const file = preview?.resolveFilePath(path);
  if (!preview || !file) return <code>{children}</code>;
  const name = file.slice(file.lastIndexOf("/") + 1);
  const suffix = line === undefined ? "" : `:${line}`;
  const location = file + suffix;
  return (
    <button type="button" className="code-file-ref" data-path-tooltip={location}
      aria-label={`${tr("打开", "Open")} ${location}`} onClick={() => preview.openFile(file, { line })}>
      <FileTypeIcon path={file} fallback={<Icon name="file" className="file-type-icon" size={14} />} />
      <span className="code-file-ref-name">{name}</span>{suffix && <span>{suffix}</span>}
    </button>
  );
}
