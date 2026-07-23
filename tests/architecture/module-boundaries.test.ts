import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { preProcessFile } from "typescript";

const sourceRoot = fileURLToPath(new URL("../../src", import.meta.url));
const repositoryRoot = resolve(sourceRoot, "..");

const publicEntryRoots = [
  "src/bun/app",
  "src/bun/modules/consultation",
  "src/bun/modules/diagnostics",
  "src/bun/modules/dispatch",
  "src/bun/modules/inbox",
  "src/bun/modules/planning",
  "src/bun/modules/projects",
  "src/bun/modules/workspace",
  "src/bun/infrastructure/agents/codex",
  "src/bun/infrastructure/database",
  "src/bun/infrastructure/platform",
  "src/bun/infrastructure/repository",
  "src/mainview/app",
  "src/mainview/features/consultation",
  "src/mainview/features/diagnostics",
  "src/mainview/features/dispatch",
  "src/mainview/features/inbox",
  "src/mainview/features/planning",
  "src/mainview/features/projects",
  "src/mainview/rpc",
  "src/mainview/shared",
  "src/mainview/shared/ui",
  "src/shared/contracts",
  "src/shared/contracts/agents",
  "src/shared/contracts/application",
  "src/shared/contracts/consultation",
  "src/shared/contracts/diagnostics",
  "src/shared/contracts/dispatch",
  "src/shared/contracts/inbox",
  "src/shared/contracts/planning",
  "src/shared/contracts/platform",
  "src/shared/contracts/projects",
  "src/shared/contracts/repository",
  "src/shared/rpc",
].map((path) => resolve(repositoryRoot, path));

function isInside(file: string, directory: string): boolean {
  const path = relative(directory, file);
  return path === "" || (!path.startsWith(`..${sep}`) && path !== "..");
}

function sourceLabel(file: string): string {
  return relative(repositoryRoot, file).split(sep).join("/");
}

function resolveTypeScriptImport(source: string, specifier: string): string | null {
  if (!specifier.startsWith(".")) {
    return null;
  }
  const unresolved = resolve(dirname(source), specifier);
  const candidates = [
    unresolved,
    `${unresolved}.ts`,
    `${unresolved}.tsx`,
    join(unresolved, "index.ts"),
    join(unresolved, "index.tsx"),
  ];
  return candidates.find((candidate) =>
    existsSync(candidate) && [".ts", ".tsx"].includes(extname(candidate))
  ) ?? null;
}

function publicOwner(file: string): string | null {
  return publicEntryRoots
    .filter((root) => isInside(file, root))
    .sort((left, right) => right.length - left.length)[0] ?? null;
}

async function sourceFiles(): Promise<string[]> {
  const files: string[] = [];
  for await (const path of new Bun.Glob("**/*.{ts,tsx}").scan({ cwd: sourceRoot })) {
    files.push(resolve(sourceRoot, path));
  }
  return files.sort();
}

async function boundaryViolations(): Promise<string[]> {
  const violations: string[] = [];
  const bunRoot = resolve(sourceRoot, "bun");
  const bunAppRoot = resolve(bunRoot, "app");
  const bunInfrastructureRoot = resolve(bunRoot, "infrastructure");
  const bunModulesRoot = resolve(bunRoot, "modules");
  const mainviewRoot = resolve(sourceRoot, "mainview");
  const sharedRoot = resolve(sourceRoot, "shared");

  for (const source of await sourceFiles()) {
    const productionSource = !source.split(sep).includes("__tests__");
    const preprocessed = preProcessFile(await readFile(source, "utf8"), true, true);
    for (const imported of preprocessed.importedFiles) {
      const target = resolveTypeScriptImport(source, imported.fileName);
      if (!target) {
        continue;
      }
      const edge = `${sourceLabel(source)} -> ${sourceLabel(target)}`;
      if (isInside(source, sharedRoot) && (
        isInside(target, bunRoot) || isInside(target, mainviewRoot)
      )) {
        violations.push(`${edge}: shared code cannot depend on a runtime layer`);
      }
      if (isInside(source, mainviewRoot) && isInside(target, bunRoot)) {
        violations.push(`${edge}: renderer code cannot import Bun code`);
      }
      if (isInside(source, bunRoot) && isInside(target, mainviewRoot)) {
        violations.push(`${edge}: Bun code cannot import renderer code`);
      }
      if (
        productionSource &&
        (isInside(source, bunAppRoot) || isInside(source, bunModulesRoot)) &&
        isInside(target, bunInfrastructureRoot)
      ) {
        violations.push(
          `${edge}: application and domain modules must receive infrastructure through ports`,
        );
      }

      const targetOwner = publicOwner(target);
      const sourceOwner = publicOwner(source);
      if (
        targetOwner &&
        sourceOwner !== targetOwner &&
        target !== join(targetOwner, "index.ts") &&
        target !== join(targetOwner, "index.tsx")
      ) {
        violations.push(`${edge}: cross-module imports must use the public index`);
      }
    }
  }
  return [...new Set(violations)].sort();
}

async function domainDependencyCycles(): Promise<string[]> {
  const bunAppRoot = resolve(sourceRoot, "bun/app");
  const bunModulesRoot = resolve(sourceRoot, "bun/modules");
  const domainRoots = publicEntryRoots.filter((root) =>
    root === bunAppRoot || dirname(root) === bunModulesRoot
  );
  const edges = new Map(domainRoots.map((root) => [root, new Set<string>()]));
  for (const source of await sourceFiles()) {
    if (source.split(sep).includes("__tests__")) {
      continue;
    }
    const sourceOwner = publicOwner(source);
    if (!sourceOwner || !edges.has(sourceOwner)) {
      continue;
    }
    const preprocessed = preProcessFile(await readFile(source, "utf8"), true, true);
    for (const imported of preprocessed.importedFiles) {
      const target = resolveTypeScriptImport(source, imported.fileName);
      const targetOwner = target ? publicOwner(target) : null;
      if (targetOwner && targetOwner !== sourceOwner && edges.has(targetOwner)) {
        edges.get(sourceOwner)!.add(targetOwner);
      }
    }
  }

  const cycles = new Set<string>();
  const completed = new Set<string>();
  const active: string[] = [];
  const visit = (root: string): void => {
    const activeIndex = active.indexOf(root);
    if (activeIndex >= 0) {
      cycles.add(
        [...active.slice(activeIndex), root]
          .map((item) => sourceLabel(item))
          .join(" -> "),
      );
      return;
    }
    if (completed.has(root)) {
      return;
    }
    active.push(root);
    for (const target of edges.get(root) ?? []) {
      visit(target);
    }
    active.pop();
    completed.add(root);
  };
  for (const root of domainRoots) {
    visit(root);
  }
  return [...cycles].sort();
}

describe("module boundaries", () => {
  test("keeps runtime layers acyclic and crosses modules through public entries", async () => {
    expect(await boundaryViolations()).toEqual([]);
  });

  test("keeps every declared public module entry present", () => {
    expect(
      publicEntryRoots
        .filter((root) => !existsSync(join(root, "index.ts")))
        .map(sourceLabel),
    ).toEqual([]);
  });

  test("keeps the application and domain module graph acyclic", async () => {
    expect(await domainDependencyCycles()).toEqual([]);
  });

  test("keeps backend tests colocated with every public module", () => {
    const bunRoot = resolve(sourceRoot, "bun");
    expect(
      publicEntryRoots
        .filter((root) => isInside(root, bunRoot))
        .filter((root) => {
          const testsRoot = join(root, "__tests__");
          return !existsSync(testsRoot) ||
            [...new Bun.Glob("*.test.ts").scanSync({ cwd: testsRoot })].length === 0;
        })
        .map(sourceLabel),
    ).toEqual([]);
  });
});
