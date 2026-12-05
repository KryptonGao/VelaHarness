import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  assignWorkspaceSection, createWorkspaceSection, defaultWorkspaceSections, isWorkspaceSections, moveWorkspaceSection,
  partitionWorkspaceGroups, workspaceSectionNameError, workspaceSectionNameLimit, type WorkspaceSections,
} from "../src/renderer/components/workspace-sections.ts";

const sections: WorkspaceSections = Object.freeze({
  order: Object.freeze(["work", "other", "empty"]),
  names: Object.freeze({ work: "Work", empty: "Empty" }),
  assignments: Object.freeze({ "/alpha": "work", "/beta": "work", "/gamma": "work", "/hidden": "work", "/stale": "gone", "/invalid-pin": "pinned" }),
});

const groups = (...paths: string[]) => paths.map(cwd => ({ cwd, name: cwd, conversations: [] }));

describe("sidebar workspace sections", () => {
  it("validates a saved layout without requiring every assigned workspace or destination to still exist", () => {
    assert.deepEqual(defaultWorkspaceSections, { order: ["other"], names: {}, assignments: {} });
    assert.equal(isWorkspaceSections(defaultWorkspaceSections), true);
    assert.equal(isWorkspaceSections(JSON.parse(JSON.stringify(sections))), true);
    for (const value of [
      null, [], {}, { ...sections, order: "other" }, { ...sections, order: ["work"] },
      { ...sections, order: ["other", "other"] }, { ...sections, order: ["pinned", "other"] },
      { ...sections, order: ["", "other"] }, { ...sections, order: [1, "other"] },
      { ...sections, names: {} }, { ...sections, names: { work: "Work", empty: "work" } },
      { ...sections, names: { work: "Work", empty: " Empty " } },
      { ...sections, names: { work: "Work", empty: "" } },
      { ...sections, names: { work: "Work", empty: "x".repeat(61) } },
      { ...sections, names: { work: "Work", empty: "Empty", other: "Other" } },
      { ...sections, assignments: [] }, { ...sections, assignments: { "/work": true } },
      { ...sections, assignments: { "": "work" } }, { ...sections, assignments: { "/work": "" } },
    ]) assert.equal(isWorkspaceSections(value), false);
  });

  it("partitions in section order including empty sections, preserving workspace order within each", () => {
    const ordered = groups("/gamma", "/unassigned", "/alpha", "/stale", "/beta", "/invalid-pin", "/pinned");
    const partitioned = partitionWorkspaceGroups(ordered, sections, { "/gamma": true, "/beta": false, "/pinned": true });
    assert.deepEqual([...partitioned].map(([id, groupList]) => [id, groupList.map(group => group.cwd)]), [
      ["pinned", ["/gamma", "/pinned"]],
      ["work", ["/alpha", "/beta"]],
      ["other", ["/unassigned", "/stale", "/invalid-pin"]],
      ["empty", []],
    ]);
    assert.equal(partitioned.get("work")?.[0], ordered[2]);
    assert.deepEqual([...partitionWorkspaceGroups([], defaultWorkspaceSections, {})], [["pinned", []], ["other", []]]);
  });

  it("assigns a workspace without moving it in the order and clears its assignment on return to Other", () => {
    assert.equal(assignWorkspaceSection(sections, "/alpha", "work"), sections);
    assert.equal(assignWorkspaceSection(sections, "/alpha", "pinned"), sections);
    assert.equal(assignWorkspaceSection(sections, "/alpha", "gone"), sections);
    assert.equal(assignWorkspaceSection(sections, "", "work"), sections);
    assert.equal(assignWorkspaceSection(sections, "/unassigned", "other"), sections);

    const assigned = assignWorkspaceSection(sections, "/alpha", "empty");
    assert.notEqual(assigned, sections);
    assert.equal(assigned.order, sections.order);
    assert.equal(assigned.names, sections.names);
    assert.deepEqual(assigned.assignments, { ...sections.assignments, "/alpha": "empty" });
    assert.equal(sections.assignments["/alpha"], "work");
    const returned = assignWorkspaceSection(assigned, "/alpha", "other");
    assert.equal(Object.hasOwn(returned.assignments, "/alpha"), false);
    assert.equal(returned.assignments["/beta"], "work");
    assert.equal(assignWorkspaceSection(returned, "/alpha", "other"), returned);
  });

  it("shares validation for trimmed, case-insensitive names and enforces the name length limit", () => {
    const withinLimit = "x".repeat(60);
    assert.equal(workspaceSectionNameLimit, 60);
    assert.equal(workspaceSectionNameError(" \t ", []), "empty");
    assert.equal(workspaceSectionNameError(" WORK ", [" Work "]), "duplicate");
    assert.equal(workspaceSectionNameError(` ${withinLimit} `, []), null);
    assert.equal(workspaceSectionNameError(`${withinLimit}x`, []), "too-long");
  });

  it("atomically creates a named section before Other and assigns the workspace there", () => {
    for (const id of ["", " ", "pinned", "other", "work"]) {
      assert.equal(createWorkspaceSection(sections, id, "New", "/alpha"), sections);
    }
    for (const name of [" \t ", " work ", "x".repeat(61)]) {
      assert.equal(createWorkspaceSection(sections, "new", name, "/alpha"), sections);
    }
    assert.equal(createWorkspaceSection(sections, "new", "New", ""), sections);

    const created = createWorkspaceSection(sections, "new", "  New  ", "/alpha");
    assert.deepEqual(created, {
      order: ["work", "new", "other", "empty"],
      names: { ...sections.names, new: "New" },
      assignments: { ...sections.assignments, "/alpha": "new" },
    });
    assert.equal(isWorkspaceSections(created), true);
  });

  it("moves sortable sections without changing names or assignments", () => {
    const moved = moveWorkspaceSection(sections, "other", "empty", "after");
    assert.deepEqual(moved.order, ["work", "empty", "other"]);
    assert.equal(moved.names, sections.names);
    assert.equal(moved.assignments, sections.assignments);
    assert.deepEqual(moveWorkspaceSection(moved, "other", "work", "before").order, ["other", "work", "empty"]);
    assert.equal(moveWorkspaceSection(sections, "pinned", "other", "after"), sections);
    assert.equal(moveWorkspaceSection(sections, "other", "pinned", "before"), sections);
    assert.equal(moveWorkspaceSection(sections, "other", "other", "after"), sections);
    assert.equal(moveWorkspaceSection(sections, "gone", "other", "after"), sections);
    assert.equal(moveWorkspaceSection(sections, "other", "gone", "after"), sections);
    assert.equal(moveWorkspaceSection(sections, "work", "other", "before"), sections);
  });
});
