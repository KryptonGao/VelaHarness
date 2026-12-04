# Project instruction files

Vela sends each applicable instruction file as a separate user-role message before the first task. These messages describe the file's source and scope; they do not appear as user turns in the chat. The file body is not part of the Frozen or Live system prompt. Project instructions cannot grant tool permissions or override a direct user request.

## Choose what to load

In **Settings → Defaults & permissions → Instructions & permissions**, turn **Load project instructions** on or off and choose **Project instruction files**. The choice applies to the global agent directory, workspace ancestors and visited subdirectories, including in child agents. It takes effect on the next model request in existing chats; no restart is needed.

| File choice | What Vela reads in each directory |
| --- | --- |
| Auto (default) | The AGENTS file if present and readable, otherwise the CLAUDE file. |
| AGENTS.md only | Only the AGENTS file; no fallback to CLAUDE. |
| CLAUDE.md only | Only the CLAUDE file; no fallback to AGENTS. |
| Both | One file from each family when available, AGENTS first. |

The AGENTS family is `AGENTS.override.md`, `AGENTS.md`, then `AGENTS.MD`; the CLAUDE family is `CLAUDE.md`, then `CLAUDE.MD`. Vela uses the first readable variant in each selected family. Existing installations without a preference keep the enabled, automatic behavior.

Turning loading off keeps the file choice but stops automatic discovery and replay of previously injected messages. Selecting fewer files also removes excluded instruction messages from future requests. Neither action rewrites chat history, retracts a request already sent, or removes text the user or agent quoted in ordinary messages. Re-enabling loading uses the current files on disk.

## Which directories apply?

1. Vela checks the global agent data directory first. In a chat without a workspace, it stops there.
2. For a workspace chat, it checks the directories from the filesystem root through the working directory, preserving Pi's ancestor inheritance. It applies the file choice independently in each directory. If a nested Git worktree has its own copy of the same instruction filename, it shadows the main checkout's copy.
3. A successful `read`, `edit`, `write`, `ls`, `find`, or `grep` with a structured `path` activates that path's directories inside the workspace. On the next model request, new instructions arrive after the tool results. Vela neither scans sibling trees nor infers paths from prose or shell commands. To pick up local rules **before** editing a new directory, read a file there first.

Directory instructions apply to that directory and its descendants. A more specific file takes precedence within its scope. For example, reading `src/api/routes.ts` can activate both `src/AGENTS.md` and `src/api/CLAUDE.md`, not `src/ui/AGENTS.md`.

## Changes, caching and compaction

- Before each model request, Vela compares the selected files' SHA-256 content hashes with the versions on the active session branch. Touching an unchanged file adds no message. An edit adds only the replacement; deletion withdraws the previous file, and an eligible fallback can take its place. With the same file choice, earlier conversation bytes stay in place until compaction. Switching modes also preserves that prefix if the selected files and their contents are unchanged and no historical file has been excluded.
- The session stores exact file text as versioned metadata, not as material for the summarizer. After manual, threshold, overflow or background compaction, the next request starts with one current copy per active file, separate from the summary and the retained conversation. As with any edit, a file changed on disk while the summary was being generated is refreshed for the next request.
- Reopening or branching a conversation uses its selected history, not a process-wide cache. A full child fork carries the parent's visited directories; a child with no inherited context starts with global and working-directory instructions.
- Old Frozen snapshots keep their original bytes and digest on disk. Request assembly omits the retired `project_context` section from snapshots and historical Pi system messages. Updating an instruction file does not reseal the system prompt. The stable prefix supports provider prompt caching; actual hits depend on the model, provider and cache lifetime.

## Implementation and tests

`packages/agent/src/project-instruction-files.ts` handles discovery and containment. `packages/agent/src/project-instructions.ts` stores the initial versions as private session entries. A subsequent change gets a hidden history marker with the revision in its metadata and an empty message body. The marker fixes its position in the conversation without putting instructions in Pi's summary input. At request time the projection expands it into user messages; at a compaction boundary it folds older revisions into a new instruction prefix instead.

`packages/agent/test/project-instruction-runtime.test.ts` checks model-facing history and HTTP payloads for OpenAI Chat Completions, OpenAI Responses, Anthropic Messages and Gemini. `packages/agent/test/async-compaction-runtime.test.ts` also checks a tool continuation that adopts a background summary.

Design references: [Codex instruction discovery](https://developers.openai.com/codex/guides/agents-md) and [Claude Code instruction loading and compaction](https://code.claude.com/docs/en/claude-md).
