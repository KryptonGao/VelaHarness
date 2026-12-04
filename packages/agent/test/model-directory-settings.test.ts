import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it, type TestContext } from "node:test";
import type { AgentSettings, ProjectInstructionSettings } from "@vela/shared";
import { ModelConfigReadOnlyError, ModelDirectory } from "../src/model-directory.ts";

const base = {
  provider: null,
  modelId: null,
  thinkingLevel: "medium",
  newConversationSelection: "default",
  instructions: "",
} satisfies AgentSettings;
const legacySelection = {
  ...base,
  provider: "test-provider",
  modelId: "test-model",
  instructions: "Keep answers short",
  lastUsed: { provider: "another-provider", modelId: "another-model", thinkingLevel: "low" },
};

async function fixture(context: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "vela-model-settings-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const selectionPath = join(root, "selection.json");
  const open = () => ModelDirectory.open(root, { configDir: root, refreshCatalogOnStart: false });
  return { root, selectionPath, open };
}

describe("ModelDirectory project instruction settings", () => {
  it("defaults to enabled/auto for fresh and legacy profiles without writing on open", async (context) => {
    const { open, selectionPath } = await fixture(context);
    const defaults = { enabled: true, files: "auto" };
    assert.deepEqual((await open()).getSettings().projectInstructions, defaults);
    await assert.rejects(readFile(selectionPath), { code: "ENOENT" });

    const legacyJson = JSON.stringify(legacySelection);
    await writeFile(selectionPath, legacyJson);
    const directory = await open();
    assert.deepEqual(directory.getSettings().projectInstructions, defaults);
    assert.equal(directory.getSettings().modelId, legacySelection.modelId);
    assert.equal(await readFile(selectionPath, "utf8"), legacyJson);

    await directory.setThinkingLevel("high", undefined);
    const stored = JSON.parse(await readFile(selectionPath, "utf8"));
    assert.deepEqual(stored.projectInstructions, defaults);
    assert.equal(stored.thinkingLevel, "high");
  });

  it("round-trips each file mode and preserves the preference during unrelated writes", async (context) => {
    const { open, selectionPath } = await fixture(context);
    const directory = await open();
    const preferences: ProjectInstructionSettings[] = [
      { enabled: true, files: "auto" },
      { enabled: true, files: "agents" },
      { enabled: true, files: "both" },
      { enabled: false, files: "claude" },
    ];
    for (const preference of preferences) {
      const saved = await directory.saveSettings({ ...base, projectInstructions: preference });
      assert.deepEqual(saved.projectInstructions, preference);
      assert.deepEqual((await open()).getSettings().projectInstructions, preference);
    }

    const expected = { enabled: false, files: "claude" };
    const olderClient = await directory.saveSettings({ ...base, instructions: "Be brief" });
    assert.deepEqual(olderClient.projectInstructions, expected);
    await directory.rememberLastUsed("test-provider", "test-model", "low");
    await directory.saveCustomSubagents([]);
    const stored = JSON.parse(await readFile(selectionPath, "utf8"));
    assert.deepEqual(stored.projectInstructions, expected);
    assert.equal(stored.instructions, "Be brief");
    assert.equal(stored.lastUsed.modelId, "test-model");
    assert.deepEqual((await open()).getSettings().projectInstructions, expected);
  });

  it("fails closed on malformed persisted settings without resetting the model selection", async (context) => {
    const { open, selectionPath } = await fixture(context);
    const unrelatedSettings = {
      subagentNamingStyle: "artistic",
      subagentModels: [{ provider: "test-provider", modelId: "test-model" }],
    };
    for (const invalid of [null, [], "auto", { enabled: "false", files: "auto" }, { enabled: false }, { enabled: true, files: "all" }]) {
      await writeFile(selectionPath, JSON.stringify({ ...legacySelection, ...unrelatedSettings, projectInstructions: invalid }));
      const directory = await open();
      assert.deepEqual(directory.getSettings(), {
        ...base,
        provider: legacySelection.provider,
        modelId: legacySelection.modelId,
        instructions: legacySelection.instructions,
        ...unrelatedSettings,
        customSubagents: [],
        projectInstructions: { enabled: false, files: "auto" },
      });
      assert.equal(directory.lastUsedThinkingLevel(), "low");
    }

    const directory = await open();
    await directory.setThinkingLevel("high", undefined);
    const stored = JSON.parse(await readFile(selectionPath, "utf8"));
    assert.deepEqual(stored.projectInstructions, { enabled: false, files: "auto" });
    assert.equal(stored.modelId, legacySelection.modelId);
    assert.deepEqual(stored.lastUsed, legacySelection.lastUsed);
  });

  it("does not re-enable loading when selection.json exists but cannot be parsed as a selection", async (context) => {
    const { open, selectionPath } = await fixture(context);
    for (const invalid of ["{", "null", "[]"]) {
      await writeFile(selectionPath, invalid);
      assert.deepEqual((await open()).getSettings().projectInstructions, { enabled: false, files: "auto" });
      assert.equal(await readFile(selectionPath, "utf8"), invalid);
    }
  });

  it("rejects explicit malformed saves before modifying the stored settings", async (context) => {
    const { open, selectionPath } = await fixture(context);
    const directory = await open();
    const projectInstructions = { enabled: false, files: "both" } satisfies ProjectInstructionSettings;
    await directory.saveSettings({ ...base, projectInstructions });
    const before = await readFile(selectionPath, "utf8");
    for (const invalid of [undefined, null, false, {}, { files: "auto" }, { enabled: 1, files: "agents" }, { enabled: false, files: "other" }]) {
      await assert.rejects(directory.saveSettings({ ...base, instructions: "Do not save", projectInstructions: invalid } as AgentSettings));
    }
    assert.equal(await readFile(selectionPath, "utf8"), before);
    assert.deepEqual(directory.getSettings().projectInstructions, projectInstructions);
    assert.equal(directory.getSettings().instructions, base.instructions);
  });

  it("uses the config profile without writing it when opened with a separate read-only model directory", async (context) => {
    const { root, selectionPath } = await fixture(context);
    const projectInstructions = { enabled: false, files: "agents" } satisfies ProjectInstructionSettings;
    const config = JSON.stringify({ ...legacySelection, projectInstructions });
    await writeFile(selectionPath, config);
    const cacheDir = join(root, "cache");
    const directory = await ModelDirectory.open(join(root, "run"), { configDir: root, cacheDir, readOnlyConfig: true, refreshCatalogOnStart: false });
    assert.deepEqual(directory.getSettings().projectInstructions, projectInstructions);
    await assert.rejects(directory.saveSettings({ ...base, projectInstructions: { enabled: true, files: "both" } }), ModelConfigReadOnlyError);
    await directory.rememberLastUsed("new-provider", "new-model", "high");
    assert.equal(await readFile(selectionPath, "utf8"), config);
    await assert.rejects(readFile(join(cacheDir, "selection.json")), { code: "ENOENT" });
  });
});
