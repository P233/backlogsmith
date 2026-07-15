import { describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeProject } from "../src/bun/project-probe";

describe("probeProject", () => {
  test("rejects relative paths at the process boundary", async () => {
    await expect(probeProject("relative/project")).rejects.toThrow(
      "Project path must be absolute",
    );
  });

  test("reports a readable non-Git directory without scanning files", async () => {
    const directory = await mkdtemp(join(tmpdir(), "backlogsmith-project-"));
    try {
      await writeFile(join(directory, "ignored-source.ts"), "export const secret = 1;\n");
      const result = await probeProject(directory);
      expect(result).toEqual({
        path: directory,
        kind: "directory",
        gitRoot: null,
        branch: null,
        head: null,
        dirty: null,
      });
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  test("rejects a file path", async () => {
    const directory = await mkdtemp(join(tmpdir(), "backlogsmith-project-"));
    const file = join(directory, "file.txt");
    try {
      await writeFile(file, "not a directory");
      await expect(probeProject(file)).rejects.toThrow("Project path is not a directory");
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
