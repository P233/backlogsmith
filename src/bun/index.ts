import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  ApplicationMenu,
  BrowserView,
  BrowserWindow,
  Updater,
  Utils,
} from "electrobun/bun";
import type { BacklogSmithRPC } from "../shared/rpc/index";
import { ApplicationService } from "./app";
import {
  CodexAppServerClient,
  CodexConsultant,
  CodexDispatcher,
  CodexPlanner,
  CodexReviewer,
  resolveCodexCli,
} from "./infrastructure/agents/codex";
import { AppStore } from "./infrastructure/database";
import {
  createConfirmationDialog,
  openDirectoryInTerminal,
} from "./infrastructure/platform";
import {
  collectRepositoryContext,
  collectRepositoryContextFingerprint,
  compactRepositoryContext,
  fingerprintRepositoryContext,
  inspectRepository,
  probeProject,
} from "./infrastructure/repository";
import { ConsultationService } from "./modules/consultation";
import { ValidationService } from "./modules/diagnostics";
import { DispatchService, ManagedWorktreeService } from "./modules/dispatch";
import { TaskService } from "./modules/inbox";
import { PlanningService } from "./modules/planning";
import {
  ProjectCatalogService,
  ProjectDiscoveryService,
  ProjectRegistryService,
} from "./modules/projects";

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
const validationService = new ValidationService(store, appServer, {
  probeProject,
  resolveCodex: resolveCodexCli,
});
const projectDiscoveryService = new ProjectDiscoveryService(appServer, {
  probe: probeProject,
  resolveCodex: resolveCodexCli,
});
const projectRegistryService = new ProjectRegistryService(store, {
  inspect: inspectRepository,
});
const projectCatalogService = new ProjectCatalogService(
  store,
  projectDiscoveryService,
  projectRegistryService,
);
const taskService = new TaskService(store);
const planningService = new PlanningService(
  store,
  new CodexPlanner(appServer),
  {
    collectContext: collectRepositoryContext,
    collectContextFingerprint: collectRepositoryContextFingerprint,
    compactContext: compactRepositoryContext,
    fingerprintContext: fingerprintRepositoryContext,
  },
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
  { collectContext: collectRepositoryContext },
);
const consultationService = new ConsultationService(
  store,
  new CodexConsultant(appServer),
  projectRegistryService,
  {
    assertPackagePresentationIdle: (dispatchId) =>
      dispatchService.assertPackagePresentationIdle(dispatchId),
    collectContextFingerprint: collectRepositoryContextFingerprint,
  },
);
const applicationService = new ApplicationService(
  store,
  projectCatalogService,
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
      updateTask: (params) => applicationService.updateTask(params),
      setTaskStatus: (params) => applicationService.setTaskStatus(params),
      deleteTask: (params) => applicationService.deleteTask(params),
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
  const projectCatalogShutdown = projectCatalogService.prepareForShutdown();
  const validationShutdown = validationService.prepareForShutdown();
  const consultationShutdown = consultationService.prepareForShutdown(
    () => appServer.stop(),
  );
  const dispatchShutdown = dispatchService.prepareForShutdown(
    () => consultationShutdown,
  );
  void Promise.allSettled([
    projectCatalogShutdown,
    validationShutdown,
    consultationShutdown,
    dispatchShutdown,
  ]).finally(() => {
    store.close();
    Utils.quit();
  });
});
