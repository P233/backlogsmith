import { basename } from "node:path";
import type { ProjectContext } from "../shared/rpc";
import { probeProject, type ProjectProbeResult } from "./project-probe";

export type ProjectProbe = (projectPath: string) => Promise<ProjectProbeResult>;

export async function resolveProjectContext(
  projectPath: string,
  probe: ProjectProbe = probeProject,
): Promise<ProjectContext> {
  const result = await probe(projectPath);
  if (result.kind !== "git" || !result.gitRoot || !result.branch || !result.head) {
    throw new Error("BacklogSmith requires a readable Git repository");
  }
  return {
    root: result.gitRoot,
    name: basename(result.gitRoot),
    branch: result.branch,
    head: result.head,
    dirty: result.dirty === true,
  };
}
