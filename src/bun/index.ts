import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { BrowserView, BrowserWindow, Updater, Utils } from "electrobun/bun";
import type { BacklogSmithRPC } from "../shared/rpc";
import { AppStore } from "./app-store";
import { ApplicationService } from "./application-service";
import { CodexAppServerClient } from "./codex";
import { CodexDispatcher } from "./codex-dispatcher";
import { CodexPlanner } from "./codex-planner";
import { CodexReviewer } from "./codex-reviewer";
import { DispatchService } from "./dispatch-service";
import { ManagedWorktreeService } from "./managed-worktree-service";
import { PlanningService } from "./planning-service";
import { ProjectDiscoveryService } from "./project-discovery-service";
import { ProjectRegistryService } from "./project-registry-service";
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
const projectDiscoveryService = new ProjectDiscoveryService(appServer);
const projectRegistryService = new ProjectRegistryService(store);
const taskService = new TaskService(store);
const planningService = new PlanningService(
  store,
  new CodexPlanner(appServer),
);
const managedWorktreeService = new ManagedWorktreeService(
  projectRegistryService,
  join(Utils.paths.userData, "worktrees"),
);
const dispatchService = new DispatchService(
  store,
  new CodexDispatcher(appServer),
  new CodexReviewer(appServer),
  managedWorktreeService,
);
const applicationService = new ApplicationService(
  store,
  projectDiscoveryService,
  projectRegistryService,
  taskService,
  planningService,
  dispatchService,
);
dispatchService.recoverInterrupted();

const rpc = BrowserView.defineRPC<BacklogSmithRPC>({
  maxRequestTime: 240_000,
  handlers: {
    requests: {
      getValidationStatus: () => validationService.getSnapshot(),
      runValidation: (params) => validationService.run(params),
      stopAppServer: () => {
        if (dispatchService.isActive()) {
          throw new Error("Codex App Server cannot be stopped while agent work is active");
        }
        return validationService.stopAppServer();
      },
      getApplicationState: () => applicationService.getSnapshot(),
      refreshProjects: () => applicationService.refreshProjects(),
      chooseProjectDirectory: async () => {
        const paths = await Utils.openFileDialog({
          allowedFileTypes: "*",
          allowsMultipleSelection: false,
          canChooseDirectory: true,
          canChooseFiles: false,
        });
        return { path: paths[0] || null };
      },
      openProject: (params) => applicationService.openProject(params),
      selectWorktree: (params) => applicationService.selectWorktree(params),
      createTask: (params) => applicationService.createTask(params),
      setTaskStatus: (params) => applicationService.setTaskStatus(params),
      deleteTask: (params) => applicationService.deleteTask(params),
      replan: () => applicationService.replan(),
      startDispatch: (params) => applicationService.startDispatch(params),
      cancelDispatch: (params) => applicationService.cancelDispatch(params),
      reviewDispatch: (params) => applicationService.reviewDispatch(params),
      acceptDispatchReview: (params) => applicationService.acceptDispatchReview(params),
      requestDispatchChanges: (params) =>
        applicationService.requestDispatchChanges(params),
      mergeDispatch: (params) => applicationService.mergeDispatch(params),
      openCodexTask: (params) => {
        const threadId = applicationService.getCodexThreadId(params);
        return {
          opened: Utils.openExternal(
            `codex://threads/${encodeURIComponent(threadId)}`,
          ),
        };
      },
    },
    messages: {},
  },
});

const mainWindow = new BrowserWindow({
  title: "BacklogSmith",
  titleBarStyle: "hiddenInset",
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
applicationService.setListener((snapshot) => {
  mainWindow.webview.rpc?.send.applicationUpdated(snapshot);
});
dispatchService.setListener(() => applicationService.publishCurrent());

let isClosing = false;
mainWindow.on("close", () => {
  if (isClosing) {
    return;
  }
  isClosing = true;
  planningService.stop();
  void dispatchService.prepareForShutdown(() => appServer.stop()).finally(() => {
    store.close();
    Utils.quit();
  });
});
