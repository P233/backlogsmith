import { ValidationService } from "../src/bun/validation-service";
import { ValidationStore } from "../src/bun/validation-store";

const projectPath = process.argv[2];
const store = new ValidationStore(":memory:");
const service = new ValidationService(store);

try {
  const snapshot = await service.run(projectPath ? { projectPath } : {});
  console.log(JSON.stringify(snapshot, null, 2));
  if (snapshot.overall === "fail") {
    process.exitCode = 1;
  }
} finally {
  await service.shutdown();
}
