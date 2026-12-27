import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectText, resolveProject } from "../extensions/shared/project.ts";

test("project identity is canonical and distinct for folders, repositories and checkouts", async () => {
  const directory = mkdtempSync(join(tmpdir(), "project-scope-"));
  try {
    const a = join(directory, "a");
    const b = join(directory, "b");
    mkdirSync(a);
    mkdirSync(b);
    execFileSync("git", ["init", "-q", a]);
    execFileSync("git", ["init", "-q", b]);
    mkdirSync(join(a, "src"));
    symlinkSync(a, join(directory, "alias"));
    const project = await resolveProject(a);
    assert.equal(project.root, realpathSync(a));
    assert.equal(project.kind, "git repository");
    assert.deepEqual(await resolveProject(join(a, "src")), project);
    assert.deepEqual(await resolveProject(join(directory, "alias")), project);
    assert.notEqual((await resolveProject(b)).root, project.root);
    assert.equal((await resolveProject(directory)).kind, "folder scope");
    assert.match(projectText(project), /Project: a · git repository\nPath:/);
    await assert.rejects(resolveProject(join(directory, "missing")), /ENOENT/);
    mkdirSync(join(directory, "missing"));
    assert.equal((await resolveProject(join(directory, "missing"))).kind, "folder scope");
    execFileSync("git", ["init", "-q", join(a, "src")]);
    assert.deepEqual(await resolveProject(join(a, "src")), project);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
