import type { TurnChanges, TurnReviewRequest } from "./components/turn-changes";

export type TurnReviews = Record<string, TurnReviewRequest>;

export function turnReviewScope(workspace: string, conversation: string): string {
  return JSON.stringify([workspace, conversation]);
}

function sameTurnChanges(before: TurnChanges, after: TurnChanges): boolean {
  return before.added === after.added && before.removed === after.removed && before.files.length === after.files.length &&
    before.files.every((file, index) => {
      const next = after.files[index]!;
      return file.path === next.path && file.added === next.added && file.removed === next.removed &&
        file.diffs.length === next.diffs.length && file.diffs.every((diff, position) => diff === next.diffs[position]);
    });
}

export function openTurnReview(current: TurnReviews, scope: string, request: TurnReviewRequest): TurnReviews {
  const existing = current[scope];
  if (existing?.turnId === request.turnId && !existing.live && !request.live && sameTurnChanges(existing.changes, request.changes)) return current;
  if (request.live) return existing === request ? current : { ...current, [scope]: request };
  return {
    ...current,
    [scope]: {
      turnId: request.turnId,
      changes: {
        ...request.changes,
        files: request.changes.files.map(file => ({ ...file, diffs: [...file.diffs] })),
      },
    },
  };
}

export function closeTurnReview(current: TurnReviews, scope: string): TurnReviews {
  if (!(scope in current)) return current;
  const next = { ...current };
  delete next[scope];
  return next;
}
