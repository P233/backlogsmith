import {
  CodexAppServerClient,
  resolveCodexCli,
} from "../src/bun/infrastructure/agents/codex";
import { ProjectDiscoveryService } from "../src/bun/modules/projects";
import { probeProject } from "../src/bun/infrastructure/repository";

const requestedPath = process.argv[2];
const client = new CodexAppServerClient();
try {
  const projects = await new ProjectDiscoveryService(client, {
    probe: probeProject,
    resolveCodex: resolveCodexCli,
  }).discover();
  let requestedRepositoryFound: boolean | null = null;
  if (requestedPath) {
    const requested = await probeProject(requestedPath);
    if (requested.kind !== "git" || !requested.mainWorktreeRoot) {
      throw new Error("The validation path is not a readable Git repository");
    }
    requestedRepositoryFound = projects.some(
      (project) => project.path === requested.mainWorktreeRoot,
    );
  }
  console.log(JSON.stringify({
    discoveredGitProjects: projects.length,
    requestedRepositoryFound,
  }, null, 2));
} finally {
  await client.stop();
}
