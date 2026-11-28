import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { SkillLibrary } from "../src/runtime-skills.ts";

it("bumps the skill revision after a migration copies skills, so open conversations reload", async () => {
  const root = await mkdtemp(join(tmpdir(), "vela-runtime-skills-"));
  const saved = { HOME: process.env.HOME, CODEX_HOME: process.env.CODEX_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR };
  try {
    const home = join(root, "home");
    process.env.HOME = home;
    delete process.env.CODEX_HOME;
    delete process.env.CLAUDE_CONFIG_DIR;
    const skill = join(home, ".codex", "skills", "apple-design");
    await mkdir(skill, { recursive: true });
    await writeFile(join(skill, "SKILL.md"), "---\nname: apple-design\ndescription: springs\n---\n");
    const library = new SkillLibrary(join(root, "agent"));
    const cwd = join(root, "project");
    const before = library.revision;

    const none = await library.migrate(cwd, []);
    assert.equal(none.copied.length + none.replaced.length, 0);
    assert.equal(library.revision, before, "nothing copied, nothing to reload");

    const result = await library.migrate(cwd, ["codex:user:apple-design"]);
    assert.equal(result.copied.length, 1);
    assert.equal(library.revision, before + 1);
  } finally {
    for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
    await rm(root, { recursive: true, force: true });
  }
});
