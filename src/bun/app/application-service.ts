import { z } from "zod";
import type {
  ApplicationSnapshot,
  DispatchRecord,
  ExecutionModelOption,
} from "../../shared/contracts";
import type { ApplicationStore } from "./ports";
import type { ConsultationService } from "../modules/consultation";
import type { DispatchService } from "../modules/dispatch";
import type { PlanningService } from "../modules/planning";
import type {
  ProjectCatalogService,
  ProjectRegistryService,
  RegisteredProject,
} from "../modules/projects";
import type { TaskService } from "../modules/inbox";

const pathSchema = z.string().trim().min(1).max(4096);
const worktreeIdSchema = z.string().uuid();
const dispatchIdSchema = z.string().uuid();
const planItemUpdateSchema = z.object({
  planId: z.string().trim().min(1).max(256),
  packageLogicalId: z.string().trim().min(1).max(256),
  planItemId: z.string().trim().min(1).max(256),
  prompt: z.string().trim().min(1).max(12_000),
  acceptanceCriteria: z.array(
    z.string().trim().min(1).max(1_000),
  ).min(1).max(12),
});

export class ApplicationService {
  private listener: ((snapshot: ApplicationSnapshot) => void) | null = null;

  constructor(
    private readonly store: ApplicationStore,
    private readonly projects: ProjectCatalogService,
    private readonly registry: ProjectRegistryService,
    private readonly tasks: TaskService,
    private readonly planning: PlanningService,
    private readonly dispatch: DispatchService,
    private readonly consultations: ConsultationService,
  ) {
    this.planning.setListener(() => this.publishCurrent());
    this.consultations.setListener(() => this.publishCurrent());
  }

  setListener(listener: (snapshot: ApplicationSnapshot) => void): void {
    this.listener = listener;
  }

  getSnapshot(): ApplicationSnapshot {
    const projectCatalog = this.projects.getSnapshot();
    const registered = projectCatalog.selected;
    return {
      projectCatalog: projectCatalog.catalog,
      discoveredProjects: projectCatalog.discoveredProjects,
      projects: projectCatalog.projects,
      selectedRepositoryId: registered?.project.repository.id ?? null,
      selectedWorktreeId: registered?.selected.worktreeId ?? null,
      workspace: registered ? this.tasks.load(registered) : null,
      planning: this.planning.getState(registered?.selected.worktreeId ?? null),
      activeDispatches: this.store.listActiveDispatches(),
      activeReviewCount: this.dispatch.activeReviewCount(),
      activeConsultationCount: this.consultations.activeCount(),
    };
  }

  async refreshProjects(): Promise<ApplicationSnapshot> {
    await this.projects.refresh();
    const selected = this.projects.getSnapshot().selected;
    if (selected) {
      this.ensurePlan(selected);
    }
    return this.getSnapshot();
  }

  async openProject(input: unknown): Promise<ApplicationSnapshot> {
    const registered = await this.projects.open(
      pathSchema.parse((input as { path?: unknown })?.path),
    );
    this.ensurePlan(registered);
    return this.getSnapshot();
  }

  async selectWorktree(input: unknown): Promise<ApplicationSnapshot> {
    const worktreeId = worktreeIdSchema.parse(
      (input as { worktreeId?: unknown })?.worktreeId,
    );
    const registered = await this.projects.selectWorktree(worktreeId);
    this.ensurePlan(registered);
    return this.getSnapshot();
  }

  async createTask(input: unknown): Promise<ApplicationSnapshot> {
    const registered = await this.requireSelection();
    this.tasks.create(registered, input);
    this.planning.request(registered);
    return this.getSnapshot();
  }

  async updateTask(input: unknown): Promise<ApplicationSnapshot> {
    const registered = await this.requireSelection();
    this.tasks.update(registered, input);
    this.planning.request(registered);
    return this.getSnapshot();
  }

  async setTaskStatus(input: unknown): Promise<ApplicationSnapshot> {
    const registered = await this.requireSelection();
    this.tasks.setStatus(
      registered,
      input,
      this.planning.lockedSourceTaskIds(registered),
    );
    this.planning.request(registered);
    return this.getSnapshot();
  }

  async deleteTask(input: unknown): Promise<ApplicationSnapshot> {
    const registered = await this.requireSelection();
    this.tasks.remove(
      registered,
      input,
      this.planning.lockedSourceTaskIds(registered),
    );
    this.planning.request(registered);
    return this.getSnapshot();
  }

  async replan(): Promise<ApplicationSnapshot> {
    this.planning.request(await this.requireSelection());
    return this.getSnapshot();
  }

  async updatePlanItem(input: unknown): Promise<ApplicationSnapshot> {
    const registered = await this.requireSelection();
    this.planning.updatePlanItem(registered, planItemUpdateSchema.parse(input));
    return this.getSnapshot();
  }

  async startDispatch(input: unknown): Promise<ApplicationSnapshot> {
    await this.dispatch.start(await this.requireSelection(), input);
    return this.getSnapshot();
  }

  async listExecutionModels(): Promise<ExecutionModelOption[]> {
    return await this.dispatch.listExecutionModels();
  }

  async cancelDispatch(input: unknown): Promise<ApplicationSnapshot> {
    const { dispatch } = await this.requireSelectedDispatch(input);
    await this.dispatch.cancel({ dispatchId: dispatch.id });
    return this.getSnapshot();
  }

  async reviewDispatch(input: unknown): Promise<ApplicationSnapshot> {
    const { dispatch } = await this.requireSelectedDispatch(input);
    await this.dispatch.review({ dispatchId: dispatch.id });
    return this.getSnapshot();
  }

  async acceptDispatchReview(input: unknown): Promise<ApplicationSnapshot> {
    const { dispatch } = await this.requireSelectedDispatch(input);
    await this.dispatch.acceptReview({ dispatchId: dispatch.id });
    return this.getSnapshot();
  }

  async acceptAndMergeDispatch(input: unknown): Promise<ApplicationSnapshot> {
    const { dispatch, registered } = await this.requireSelectedDispatch(input);
    await this.dispatch.acceptAndMerge({ dispatchId: dispatch.id });
    await this.refreshAfterSuccessfulMerge(dispatch, registered);
    return this.getSnapshot();
  }

  async resolveDispatchConflicts(input: unknown): Promise<ApplicationSnapshot> {
    const { dispatch } = await this.requireSelectedDispatch(input);
    this.consultations.assertPackageMutationAllowed(dispatch.id);
    await this.dispatch.resolveConflicts({ dispatchId: dispatch.id });
    return this.getSnapshot();
  }

  async requestDispatchChanges(input: unknown): Promise<ApplicationSnapshot> {
    const { dispatch } = await this.requireSelectedDispatch(input);
    this.consultations.assertPackageMutationAllowed(dispatch.id);
    await this.dispatch.requestChanges(input);
    return this.getSnapshot();
  }

  async continueDispatch(input: unknown): Promise<ApplicationSnapshot> {
    const { dispatch } = await this.requireSelectedDispatch(input);
    this.consultations.assertPackageMutationAllowed(dispatch.id);
    await this.dispatch.continuePackage({ dispatchId: dispatch.id });
    return this.getSnapshot();
  }

  async setDispatchCriterionVerification(
    input: unknown,
  ): Promise<ApplicationSnapshot> {
    await this.requireSelectedDispatch(input);
    this.dispatch.setCriterionVerification(input);
    return this.getSnapshot();
  }

  async startConsultation(input: unknown): Promise<ApplicationSnapshot> {
    const registered = await this.requireSelection();
    await this.consultations.start(registered, input);
    return this.getSnapshot();
  }

  async continueConsultation(input: unknown): Promise<ApplicationSnapshot> {
    const registered = await this.requireSelection();
    await this.consultations.continue(registered, input);
    return this.getSnapshot();
  }

  async cancelConsultation(input: unknown): Promise<ApplicationSnapshot> {
    const registered = await this.requireSelection();
    await this.consultations.cancel(registered, input);
    return this.getSnapshot();
  }

  async mergeDispatch(input: unknown): Promise<ApplicationSnapshot> {
    const { dispatch, registered } = await this.requireSelectedDispatch(input);
    await this.dispatch.merge({ dispatchId: dispatch.id });
    await this.refreshAfterSuccessfulMerge(dispatch, registered);
    return this.getSnapshot();
  }

  private async refreshAfterSuccessfulMerge(
    dispatch: DispatchRecord,
    registered: RegisteredProject,
  ): Promise<void> {
    if (!this.store.getDispatch(dispatch.id)?.mergedAt) {
      return;
    }
    const refreshed = await this.projects.selectWorktree(
      registered.selected.worktreeId,
    );
    const refreshedBase = dispatch.baseWorktreeId === refreshed.selected.worktreeId
      ? refreshed
      : await this.registry.resolve(dispatch.baseWorktreeId);
    this.planning.request(refreshedBase);
  }

  async getCodexThreadId(input: unknown): Promise<string> {
    const { dispatch } = await this.requireSelectedDispatch(input);
    if (!dispatch.threadId) {
      throw new Error("This dispatch does not have a Codex task yet");
    }
    return dispatch.threadId;
  }

  async prepareCodexThread(input: unknown): Promise<string> {
    const { dispatch } = await this.requireSelectedDispatch(input);
    if (!dispatch.threadId) {
      throw new Error("This dispatch does not have a Codex task yet");
    }
    if (this.consultations.isPackageTurnActive(dispatch.id)) {
      throw new Error(
        "Wait for the active package discussion to finish before opening it in Codex",
      );
    }
    return await this.dispatch.prepareThreadForViewing({ dispatchId: dispatch.id });
  }

  async getDispatchWorktreePath(input: unknown): Promise<string> {
    const { dispatch } = await this.requireSelectedDispatch(input);
    return dispatch.worktreePath;
  }

  publishCurrent(): void {
    this.listener?.(this.getSnapshot());
  }

  private ensurePlan(registered: RegisteredProject): void {
    const workspace = this.tasks.load(registered);
    if (
      workspace.currentPlan === null &&
      workspace.tasks.some((task) => task.status === "inbox")
    ) {
      this.planning.request(registered);
    }
  }

  private async requireSelection(): Promise<RegisteredProject> {
    const registered = await this.projects.resolveSelected();
    if (!registered) {
      throw new Error("Choose a project and worktree first");
    }
    return registered;
  }

  private async requireSelectedDispatch(input: unknown): Promise<{
    dispatch: DispatchRecord;
    registered: RegisteredProject;
  }> {
    const dispatchId = dispatchIdSchema.parse(
      (input as { dispatchId?: unknown })?.dispatchId,
    );
    const registered = await this.requireSelection();
    const dispatch = this.store.getDispatch(dispatchId);
    const repositoryWorktreeIds = new Set(
      registered.project.worktrees.map((worktree) => worktree.id),
    );
    if (
      !dispatch ||
      dispatch.repositoryId !== registered.project.repository.id ||
      !repositoryWorktreeIds.has(dispatch.baseWorktreeId) ||
      !repositoryWorktreeIds.has(dispatch.worktreeId)
    ) {
      throw new Error("Dispatch was not found in the selected repository");
    }
    return { dispatch, registered };
  }
}
