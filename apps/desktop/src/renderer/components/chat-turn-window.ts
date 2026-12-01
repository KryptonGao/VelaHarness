export const CHAT_TURN_WINDOW_THRESHOLD = 48;
export const CHAT_TURN_WINDOW_LIMIT = 48;
const initialTurns = 12;
const estimatedTurnHeight = 240;

export interface TurnRange {
  start: number;
  end: number;
}

export function initialTurnRange(count: number): TurnRange {
  return { start: Math.max(0, count - initialTurns), end: count };
}

export function mountedTurnIndices(count: number, range: TurnRange, focusedIndex: number): number[] {
  const indices = new Set([count - 1]);
  if (focusedIndex >= 0 && focusedIndex < count) indices.add(focusedIndex);
  const end = Math.min(count, range.end);
  for (let index = Math.max(0, Math.min(range.start, end - 1)); index < end; index++) indices.add(index);
  return [...indices].filter(index => index >= 0).sort((first, second) => first - second);
}

export class ChatTurnLayout {
  private ids: readonly string[] = [];
  private indices = new Map<string, number>();
  private heights = new Map<string, number>();
  private sums = new Float64Array(1);

  reconcile(turns: readonly { id: string }[]): boolean {
    if (turns.length === this.ids.length && turns.every((turn, index) => turn.id === this.ids[index])) return false;
    this.ids = turns.map(turn => turn.id);
    this.indices = new Map(this.ids.map((id, index) => [id, index]));
    for (const id of this.heights.keys()) if (!this.indices.has(id)) this.heights.delete(id);
    this.sums = new Float64Array(this.ids.length + 1);
    for (let slot = 1; slot < this.sums.length; slot++) {
      this.sums[slot] += this.height(this.ids[slot - 1]!);
      const parent = slot + (slot & -slot);
      if (parent < this.sums.length) this.sums[parent] += this.sums[slot]!;
    }
    return true;
  }

  indexOf(id: string): number { return this.indices.get(id) ?? -1; }
  height(id: string): number { return this.heights.get(id) ?? estimatedTurnHeight; }

  measure(id: string, height: number): boolean {
    const index = this.indexOf(id);
    const delta = height - this.height(id);
    if (index < 0 || !(height > 0) || Math.abs(delta) < 0.25) return false;
    this.heights.set(id, height);
    for (let slot = index + 1; slot < this.sums.length; slot += slot & -slot) this.sums[slot] += delta;
    return true;
  }

  top(index: number): number {
    let total = 0;
    for (let slot = Math.min(this.ids.length, index); slot > 0; slot -= slot & -slot) total += this.sums[slot]!;
    return total;
  }

  get totalHeight(): number { return this.top(this.ids.length); }

  indexAt(offset: number): number {
    let slot = 0;
    let remaining = offset;
    for (let step = 2 ** Math.floor(Math.log2(this.sums.length)); step >= 1; step /= 2) {
      const next = slot + step;
      if (next < this.sums.length && this.sums[next]! <= remaining) {
        remaining -= this.sums[next]!;
        slot = next;
      }
    }
    return Math.min(slot, this.ids.length - 1);
  }

  anchorAt(offset: number): { id: string; offset: number } | null {
    if (offset < 0 || offset >= this.totalHeight) return null;
    const index = this.indexAt(offset);
    return { id: this.ids[index]!, offset: offset - this.top(index) };
  }

  offsetOf(anchor: { id: string; offset: number }): number | null {
    const index = this.indexOf(anchor.id);
    return index < 0 ? null : this.top(index) + Math.min(anchor.offset, Math.max(0, this.height(anchor.id) - 1));
  }

  range(top: number, bottom: number): TurnRange {
    if (this.ids.length === 0) return { start: 0, end: 0 };
    const overscan = 600;
    const first = this.indexAt(top);
    const visibleEnd = this.indexAt(bottom) + 1;
    const end = Math.min(this.indexAt(bottom + overscan) + 1, first + CHAT_TURN_WINDOW_LIMIT);
    const start = Math.max(this.indexAt(top - overscan), Math.min(visibleEnd, end) - CHAT_TURN_WINDOW_LIMIT);
    return { start, end: Math.min(end, start + CHAT_TURN_WINDOW_LIMIT) };
  }
}
