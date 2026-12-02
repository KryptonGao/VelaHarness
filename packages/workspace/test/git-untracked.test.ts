import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { it, type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { countUntrackedLines } from "../src/git-untracked.ts";

const cap = 2 * 1024 * 1024;
const chunk = 64 * 1024;
const root = join(tmpdir(), "vela-virtual-untracked");

type Fixture = {
  content?: Buffer;
  size?: number;
  statSize?: number;
  fail?: "open" | "stat" | "read";
};

function instrumentFiles(context: TestContext, files: Record<string, Fixture>, holdReads = Promise.resolve()) {
  const observed = { peakReaders: 0, peakBufferBytes: 0, statted: new Set<string>(), bytesRead: new Map<string, number>() };
  const violations: string[] = [];
  let readers = 0;
  let bufferBytes = 0;

  function rejectIO(message: string): never {
    violations.push(message);
    throw new Error(message);
  }

  const readFile = context.mock.method(fs, "readFile", async () => rejectIO("used fs.readFile"));
  const open = context.mock.method(fs, "open", async (path: string) => {
    const name = relative(root, path);
    const fixture = files[name];
    if (!fixture) return rejectIO(`opened unexpected path: ${path}`);
    if (fixture.fail === "open") throw new Error("injected open failure");
    observed.peakReaders = Math.max(observed.peakReaders, ++readers);

    const size = fixture.size ?? fixture.content?.length ?? 0;
    const statSize = fixture.statSize ?? size;
    let statted = false;
    let closed = false;
    let cursor = 0;

    return {
      async stat() {
        await Promise.resolve();
        observed.statted.add(name);
        if (fixture.fail === "stat") throw new Error("injected stat failure");
        statted = true;
        return { size: statSize, isFile: () => true };
      },
      async read(buffer: Buffer, offset: number, length: number, position: null) {
        if (!statted || closed) return rejectIO(`${name}: read without an open, statted handle`);
        if (statSize > cap || cursor > cap) return rejectIO(`${name}: read after exceeding the cap`);
        if (offset !== 0 || position !== null || length > buffer.length || buffer.length > chunk) {
          return rejectIO(`${name}: invalid read arguments`);
        }
        bufferBytes += buffer.length;
        observed.peakBufferBytes = Math.max(observed.peakBufferBytes, bufferBytes);
        try {
          await holdReads;
          if (fixture.fail === "read") throw new Error("injected read failure");
          const bytesRead = Math.min(length, size - cursor);
          if (fixture.content) fixture.content.copy(buffer, 0, cursor, cursor + bytesRead);
          else buffer.fill(0x78, 0, bytesRead);
          cursor += bytesRead;
          observed.bytesRead.set(name, cursor);
          return { bytesRead, buffer };
        } finally {
          bufferBytes -= buffer.length;
        }
      },
      async readFile() { return rejectIO(`${name}: used FileHandle.readFile`); },
      async close() {
        if (closed) return;
        closed = true;
        readers--;
      },
    };
  });
  syncBuiltinESMExports();
  context.after(() => {
    open.mock.restore();
    readFile.mock.restore();
    syncBuiltinESMExports();
    assert.deepEqual(violations, [], "unexpected I/O");
    assert.equal(readers, 0, "all opened handles must close");
  });
  return observed;
}

it("counts LF, an unterminated line, and an empty file; reads at the cap but not above it", async (context) => {
  const atCap = Buffer.alloc(cap, 0x78);
  atCap[chunk - 1] = atCap[chunk] = atCap[cap - 1] = 0x0a;
  const files = {
    empty: {},
    unterminated: { content: Buffer.from("one\r\ntwo\rthree") },
    atCap: { content: atCap },
    overCap: { size: cap + 1 },
  };
  const observed = instrumentFiles(context, files);
  assert.deepEqual(await countUntrackedLines(root, Object.keys(files)), new Map([
    ["empty", 0], ["unterminated", 2], ["atCap", 3], ["overCap", 0],
  ]));
  assert.deepEqual(observed.statted, new Set(Object.keys(files)));
  assert.equal(observed.bytesRead.get("atCap"), cap);
  assert.equal(observed.bytesRead.has("overCap"), false);
});

it("returns zero when a file grows beyond the cap and stops reading as soon as it detects growth", async (context) => {
  const observed = instrumentFiles(context, { growing: { statSize: cap, size: 1024 ** 3 } });
  assert.deepEqual(await countUntrackedLines(root, ["growing"]), new Map([["growing", 0]]));
  assert.equal(observed.bytesRead.get("growing"), cap + 1);
});

it("shares the reader and buffer budgets across overlapping scans", async (context) => {
  const paths = Array.from({ length: 6 }, (_, index) => `file-${index}`);
  const files = Object.fromEntries(["first", "second"].flatMap((dir) =>
    paths.map((path) => [join(dir, path), { size: chunk + 1 }])));
  const observed = instrumentFiles(context, files, setImmediate());
  const results = await Promise.all(["first", "second"].map((dir) => countUntrackedLines(join(root, dir), paths)));
  for (const result of results) assert.deepEqual(result, new Map(paths.map((path) => [path, 1])));
  assert.ok(observed.peakReaders <= 4, `opened ${observed.peakReaders} handles concurrently`);
  assert.ok(observed.peakBufferBytes <= 256 * 1024, `had ${observed.peakBufferBytes} buffer bytes in flight`);
});

it("counts per-file I/O failures as zero without leaking handles or stalling later files", async (context) => {
  const files = {
    openError: { fail: "open" },
    statError: { fail: "stat" },
    readError: { size: 1, fail: "read" },
    anotherReadError: { size: 1, fail: "read" },
    good: { size: 1 },
  } satisfies Record<string, Fixture>;
  instrumentFiles(context, files);
  assert.deepEqual(await countUntrackedLines(root, Object.keys(files)), new Map([
    ["openError", 0], ["statError", 0], ["readError", 0], ["anotherReadError", 0], ["good", 1],
  ]));
});
