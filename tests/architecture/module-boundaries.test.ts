import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { preProcessFile } from "typescript";

const sourceRoot = fileURLToPath(new URL("../../src", import.meta.url));
const repositoryRoot = resolve(sourceRoot, "..");
const bunRoot = resolve(sourceRoot, "bun");
const moduleTreeRoots = [
  resolve(sourceRoot, "bun/app"),
  resolve(sourceRoot, "bun/infrastructure"),
  resolve(sourceRoot, "bun/modules"),
  resolve(sourceRoot, "mainview/app"),
  resolve(sourceRoot, "mainview/features"),
  resolve(sourceRoot, "mainview/rpc"),
  resolve(sourceRoot, "mainview/shared"),
  resolve(sourceRoot, "shared/contracts"),
  resolve(sourceRoot, "shared/rpc"),
];
const publicEntryRoots = [
  ...new Bun.Glob("**/index.{ts,tsx}").scanSync({ cwd: sourceRoot }),
]
  .filter((path) => !path.split(sep).includes("__tests__"))
  .map((path) => dirname(resolve(sourceRoot, path)))
  .filter((root) => root !== bunRoot)
  .sort();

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

function findDependencyCycles(
  edges: ReadonlyMap<string, ReadonlySet<string>>,
  label: (node: string) => string = sourceLabel,
): string[] {
  const cycles = new Set<string>();
  const completed = new Set<string>();
  const active: string[] = [];
  const activeNodes = new Set<string>();
  const visit = (node: string): void => {
    if (activeNodes.has(node)) {
      const activeIndex = active.indexOf(node);
      cycles.add(
        [...active.slice(activeIndex), node]
          .map(label)
          .join(" -> "),
      );
      return;
    }
    if (completed.has(node)) {
      return;
    }
    active.push(node);
    activeNodes.add(node);
    for (const target of edges.get(node) ?? []) {
      visit(target);
    }
    active.pop();
    activeNodes.delete(node);
    completed.add(node);
  };
  for (const node of [...edges.keys()].sort()) {
    visit(node);
  }
  return [...cycles].sort();
}

async function moduleImplementationRootsWithoutEntry(): Promise<string[]> {
  const implementationRoots = new Set(
    (await sourceFiles())
      .filter((file) => !file.split(sep).includes("__tests__"))
      .filter((file) => moduleTreeRoots.some((root) => isInside(file, root)))
      .map(dirname),
  );
  return [...implementationRoots]
    .filter((root) => !publicEntryRoots.some((entry) => isInside(root, entry)))
    .map(sourceLabel)
    .sort();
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

  return findDependencyCycles(edges);
}

async function productionDependencyCycles(): Promise<string[]> {
  const files = (await sourceFiles())
    .filter((file) => !file.split(sep).includes("__tests__"));
  const edges = new Map(files.map((file) => [file, new Set<string>()]));
  for (const source of files) {
    const preprocessed = preProcessFile(await readFile(source, "utf8"), true, true);
    for (const imported of preprocessed.importedFiles) {
      const target = resolveTypeScriptImport(source, imported.fileName);
      if (target && edges.has(target)) {
        edges.get(source)!.add(target);
      }
    }
  }
  return findDependencyCycles(edges);
}

describe("module boundaries", () => {
  test("keeps runtime layers acyclic and crosses modules through public entries", async () => {
    expect(await boundaryViolations()).toEqual([]);
  });

  test("keeps every module implementation behind a public entry", async () => {
    expect(await moduleImplementationRootsWithoutEntry()).toEqual([]);
  });

  test("keeps the application and domain module graph acyclic", async () => {
    expect(await domainDependencyCycles()).toEqual([]);
  });

  test("keeps the production TypeScript graph acyclic", async () => {
    expect(await productionDependencyCycles()).toEqual([]);
  });

  test("detects dependency cycles in the architecture gate", () => {
    const edges = new Map<string, Set<string>>([
      ["application", new Set(["domain"])],
      ["domain", new Set(["application"])],
    ]);
    expect(findDependencyCycles(edges, (node) => node)).toEqual([
      "application -> domain -> application",
    ]);
  });

  test("keeps backend tests colocated with every public module", () => {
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
