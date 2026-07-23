import { AppStore } from "../src/bun/infrastructure/database";
import {
  CodexAppServerClient,
  resolveCodexCli,
} from "../src/bun/infrastructure/agents/codex";
import { probeProject } from "../src/bun/infrastructure/repository";
import { ValidationService } from "../src/bun/modules/diagnostics";

const projectPath = process.argv[2];
const store = new AppStore(":memory:");
const client = new CodexAppServerClient();
const service = new ValidationService(store, client, {
  probeProject,
  resolveCodex: resolveCodexCli,
});

try {
  const snapshot = await service.run(projectPath ? { projectPath } : {});
  console.log(JSON.stringify(snapshot, null, 2));
  if (snapshot.overall === "fail") {
    process.exitCode = 1;
  }
} finally {
  await client.stop();
  store.close();
}
