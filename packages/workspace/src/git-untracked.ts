import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";

const maxUntrackedSampleBytes = 2 * 1024 * 1024;
const maxConcurrentReaders = 4;
const maxInFlightBytes = 256 * 1024;

interface Reader {
  buffer?: Buffer;
}

const availableReaders: Reader[] = Array.from({ length: maxConcurrentReaders }, () => ({}));
const waitingReaders: ((reader: Reader) => void)[] = [];

async function countFileLines(path: string, reader: Reader): Promise<number> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stats = await file.stat();
    if (!stats.isFile() || stats.size > maxUntrackedSampleBytes) return 0;

    const buffer = reader.buffer ??= Buffer.allocUnsafe(maxInFlightBytes / maxConcurrentReaders);
    let totalBytes = 0;
    let lines = 0;
    let unterminated = false;
    while (true) {
      const length = Math.min(buffer.length, maxUntrackedSampleBytes + 1 - totalBytes);
      const { bytesRead } = await file.read(buffer, 0, length, null);
      if (bytesRead === 0) return lines + (unterminated ? 1 : 0);
      totalBytes += bytesRead;
      if (totalBytes > maxUntrackedSampleBytes) return 0;
      for (let offset = 0; offset < bytesRead; offset += 1) {
        if (buffer[offset] === 0x0a) lines += 1;
      }
      unterminated = buffer[bytesRead - 1] !== 0x0a;
    }
  } finally {
    await file.close();
  }
}

export async function countUntrackedLines(root: string, paths: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const pending = paths.values();
  async function worker(): Promise<void> {
    for (const path of pending) {
      const reader = availableReaders.pop() ?? await new Promise<Reader>((resolve) => waitingReaders.push(resolve));
      try {
        counts.set(path, await countFileLines(join(root, path), reader));
      } catch {
        counts.set(path, 0);
      } finally {
        const next = waitingReaders.shift();
        if (next) next(reader);
        else availableReaders.push(reader);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(paths.length, maxConcurrentReaders) }, worker));
  return counts;
}
