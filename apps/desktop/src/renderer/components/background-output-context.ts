import type { ToolTrace } from "@vela/shared";
import { createContext } from "react";

/** Open a recorded read, not the shell's live output (several reads can share a shell ID). */
export const OpenBackgroundOutputContext = createContext<((tool: ToolTrace) => void) | null>(null);
