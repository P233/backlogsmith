import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BrowserView, BrowserWindow, Updater, Utils } from "electrobun/bun";
import type { BacklogSmithRPC } from "../shared/rpc";
import { AppStore } from "./app-store";
import { CodexAppServerClient } from "./codex";
import { CodexPlanner } from "./codex-planner";
import { PlanningService } from "./planning-service";
import { TaskService } from "./task-service";
import { ValidationService } from "./validation-service";

const DEV_SERVER_URL = "http://127.0.0.1:5183";

async function getMainViewUrl(): Promise<string> {
  if ((await Updater.localInfo.channel()) === "dev") {
    try {
      await fetch(DEV_SERVER_URL, { method: "HEAD" });
      return DEV_SERVER_URL;
    } catch {
      console.log("Vite HMR server not detected; using bundled assets");
    }
  }
  return "views://mainview/index.html";
}

mkdirSync(Utils.paths.userData, { recursive: true });
const store = new AppStore(join(Utils.paths.userData, "backlogsmith.sqlite"));
const appServer = new CodexAppServerClient();
const validationService = new ValidationService(store, appServer);
const taskService = new TaskService(store);
const planningService = new PlanningService(
  store,
  new CodexPlanner(appServer),
);

const rpc = BrowserView.defineRPC<BacklogSmithRPC>({
  maxRequestTime: 240_000,
  handlers: {
    requests: {
      getValidationStatus: () => validationService.getSnapshot(),
      runValidation: (params) => validationService.run(params),
      stopAppServer: () => validationService.stopAppServer(),
      loadWorkspace: (params) => taskService.load(params),
      createTask: (params) => taskService.create(params),
      setTaskStatus: (params) => taskService.setStatus(params),
      deleteTask: (params) => taskService.delete(params),
      createPlan: (params) => planningService.create(params),
    },
    messages: {},
  },
});

const mainWindow = new BrowserWindow({
  title: "BacklogSmith",
  url: await getMainViewUrl(),
  rpc,
  frame: {
    width: 1180,
    height: 820,
    x: 120,
    y: 100,
  },
});

validationService.setListener((snapshot) => {
  mainWindow.webview.rpc?.send.validationUpdated(snapshot);
});

mainWindow.webview.on("dom-ready", () => {
  mainWindow.webview.rpc?.send.validationUpdated(validationService.getSnapshot());
});

let isClosing = false;
mainWindow.on("close", () => {
  if (isClosing) {
    return;
  }
  isClosing = true;
  void validationService.shutdown().finally(() => {
    store.close();
    Utils.quit();
  });
});
