import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  ApplicationMenu,
  BrowserView,
  BrowserWindow,
  Updater,
  Utils,
} from "electrobun/bun";
import type { BacklogSmithRPC } from "../shared/rpc";
import { AppStore } from "./app-store";
import { ApplicationService } from "./application-service";
import { CodexAppServerClient } from "./codex";
import { CodexConsultant } from "./codex-consultant";
import { CodexDispatcher } from "./codex-dispatcher";
import { CodexPlanner } from "./codex-planner";
import { CodexReviewer } from "./codex-reviewer";
import { createConfirmationDialog } from "./confirmation-dialog";
import { DispatchService } from "./dispatch-service";
import { ConsultationService } from "./consultation-service";
import { ManagedWorktreeService } from "./managed-worktree-service";
import { PlanningService } from "./planning-service";
import { ProjectDiscoveryService } from "./project-discovery-service";
import { ProjectRegistryService } from "./project-registry-service";
import { TaskService } from "./task-service";
import { openDirectoryInTerminal } from "./terminal";
import { ValidationService } from "./validation-service";

const DEV_SERVER_URL = "http://127.0.0.1:5183";
const DEV_SERVER_RETRY_ATTEMPTS = 50;
const DEV_SERVER_RETRY_DELAY_MS = 100;

async function getMainViewUrl(): Promise<string> {
  if ((await Updater.localInfo.channel()) === "dev") {
    let lastError: unknown = new Error("Vite HMR server is not ready");
    for (let attempt = 1; attempt <= DEV_SERVER_RETRY_ATTEMPTS; attempt += 1) {
      try {
        const response = await fetch(DEV_SERVER_URL, {
          method: "HEAD",
          signal: AbortSignal.timeout(500),
        });
        if (response.ok) {
          return DEV_SERVER_URL;
        }
        lastError = new Error(`Vite HMR server returned HTTP ${response.status}`);
      } catch (error) {
        lastError = error;
      }
      if (attempt < DEV_SERVER_RETRY_ATTEMPTS) {
        await Bun.sleep(DEV_SERVER_RETRY_DELAY_MS);
      }
    }
    throw new Error(
      `Vite HMR server did not become ready at ${DEV_SERVER_URL}`,
      { cause: lastError },
    );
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
const consultationService = new ConsultationService(
  store,
  new CodexConsultant(appServer),
  projectRegistryService,
  {
    assertPackagePresentationIdle: (dispatchId) =>
      dispatchService.assertPackagePresentationIdle(dispatchId),
  },
);
const applicationService = new ApplicationService(
  store,
  projectDiscoveryService,
  projectRegistryService,
  taskService,
  planningService,
  dispatchService,
  consultationService,
);

if (process.platform === "darwin") {
  ApplicationMenu.setApplicationMenu([
    {
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "showAll" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "pasteAndMatchStyle" },
        { role: "delete" },
        { role: "selectAll" },
      ],
    },
  ]);
}
dispatchService.recoverInterrupted();
await dispatchService.recoverRetainedStarts();
consultationService.recoverInterrupted();

const rpc = BrowserView.defineRPC<BacklogSmithRPC>({
  maxRequestTime: 240_000,
  handlers: {
    requests: {
      getValidationStatus: () => validationService.getSnapshot(),
      runValidation: (params) => validationService.run(params),
      stopAppServer: () => {
        if (
          validationService.isActive() ||
          planningService.isActive() ||
          dispatchService.isActive() ||
          consultationService.isActive()
        ) {
          throw new Error(
            "Codex App Server cannot be stopped while validation or agent work is active",
          );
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
      confirmAction: async (params) => {
        const { confirmId, ...dialog } = createConfirmationDialog(params);
        const { response } = await Utils.showMessageBox(dialog);
        return { confirmed: response === confirmId };
      },
      openProject: (params) => applicationService.openProject(params),
      selectWorktree: (params) => applicationService.selectWorktree(params),
      createTask: (params) => applicationService.createTask(params),
      replan: () => applicationService.replan(),
      updatePlanItem: (params) => applicationService.updatePlanItem(params),
      listExecutionModels: () => applicationService.listExecutionModels(),
      startDispatch: (params) => applicationService.startDispatch(params),
      cancelDispatch: (params) => applicationService.cancelDispatch(params),
      reviewDispatch: (params) => applicationService.reviewDispatch(params),
      acceptDispatchReview: (params) => applicationService.acceptDispatchReview(params),
      acceptAndMergeDispatch: (params) => applicationService.acceptAndMergeDispatch(params),
      resolveDispatchConflicts: (params) => applicationService.resolveDispatchConflicts(params),
      requestDispatchChanges: (params) =>
        applicationService.requestDispatchChanges(params),
      continueDispatch: (params) => applicationService.continueDispatch(params),
      setDispatchCriterionVerification: (params) =>
        applicationService.setDispatchCriterionVerification(params),
      startConsultation: (params) => applicationService.startConsultation(params),
      continueConsultation: (params) =>
        applicationService.continueConsultation(params),
      cancelConsultation: (params) =>
        applicationService.cancelConsultation(params),
      mergeDispatch: (params) => applicationService.mergeDispatch(params),
      openCodexTask: async (params) => {
        const threadId = await applicationService.prepareCodexThread(params);
        return {
          opened: Utils.openExternal(
            `codex://threads/${encodeURIComponent(threadId)}`,
          ),
        };
      },
      openDispatchWorktree: async (params) => ({
        opened: await openDirectoryInTerminal(
          await applicationService.getDispatchWorktreePath(params),
        ),
      }),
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
  const validationShutdown = validationService.prepareForShutdown();
  const consultationShutdown = consultationService.prepareForShutdown(
    () => appServer.stop(),
  );
  const dispatchShutdown = dispatchService.prepareForShutdown(
    () => consultationShutdown,
  );
  void Promise.allSettled([
    validationShutdown,
    consultationShutdown,
    dispatchShutdown,
  ]).finally(() => {
    store.close();
    Utils.quit();
  });
});
