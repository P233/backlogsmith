import { AppStore } from "../src/bun/app-store";
import { CodexAppServerClient } from "../src/bun/codex";
import { ValidationService } from "../src/bun/validation-service";

const projectPath = process.argv[2];
const store = new AppStore(":memory:");
const client = new CodexAppServerClient();
const service = new ValidationService(store, client);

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
