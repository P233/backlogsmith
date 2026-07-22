import { z } from "zod";
import type {
  ConsultationRecord,
  ConsultationResponse,
  ConsultationScope,
  WorktreeContext,
} from "../shared/rpc";
import type { AppStore } from "./app-store";
import type {
  ProjectRegistryService,
  RegisteredProject,
} from "./project-registry-service";
import { MAX_CONSULTATION_TURNS } from "./persisted-records";
import { collectRepositoryContextFingerprint } from "./repository-context";

const startConsultationSchema = z.object({
  question: z.string().trim().min(1).max(20_000),
  dispatchId: z.string().uuid().optional(),
});

const continueConsultationSchema = z.object({
  consultationId: z.string().uuid(),
  question: z.string().trim().min(1).max(20_000),
});

const consultationIdSchema = z.object({
  consultationId: z.string().uuid(),
});

const ACTIVE_DISPATCH_STATUSES = new Set([
  "starting",
  "running",
  "cancelling",
]);

export interface ConsultationExecution {
  threadId: string;
  turnId: string;
  model: string;
  completion: Promise<ConsultationResponse>;
}

export interface ConsultationExecutor {
  readonly providerId: string;
  beginShutdown?(): void;
  start(
    project: WorktreeContext,
    scope: ConsultationScope,
    question: string,
  ): Promise<ConsultationExecution>;
  followup(
    threadId: string,
    project: WorktreeContext,
    scope: ConsultationScope,
    question: string,
  ): Promise<ConsultationExecution>;
  cancel?(threadId: string, turnId: string): Promise<void>;
}

interface ConsultationServiceDependencies {
  assertPackagePresentationIdle?: (dispatchId: string) => void;
  collectContextFingerprint?: (project: WorktreeContext) => Promise<string>;
  createId?: () => string;
  now?: () => Date;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function consultationTitle(question: string): string {
  return question.replace(/\s+/g, " ").trim().slice(0, 160);
}

export class ConsultationService {
  private readonly active = new Map<string, {
    threadId: string;
    turnId: string;
  }>();
  private readonly activeMutations = new Set<Promise<void>>();
  private readonly activeObservers = new Set<Promise<void>>();
  private readonly activePackageTurns = new Map<string, number>();
  private readonly activeStarts = new Set<string>();
  private readonly assertPackagePresentationIdle: (dispatchId: string) => void;
  private readonly cancelled = new Set<string>();
  private readonly collectContextFingerprint:
    (project: WorktreeContext) => Promise<string>;
  private readonly createId: () => string;
  private readonly now: () => Date;
  private listener: (() => void) | null = null;
  private shuttingDown = false;

  constructor(
    private readonly store: AppStore,
    private readonly executor: ConsultationExecutor,
    private readonly registry: ProjectRegistryService,
    dependencies: ConsultationServiceDependencies = {},
  ) {
    this.assertPackagePresentationIdle =
      dependencies.assertPackagePresentationIdle ?? (() => undefined);
    this.collectContextFingerprint = dependencies.collectContextFingerprint ??
      collectRepositoryContextFingerprint;
    this.createId = dependencies.createId ?? (() => crypto.randomUUID());
    this.now = dependencies.now ?? (() => new Date());
  }

  setListener(listener: (() => void) | null): void {
    this.listener = listener;
  }

  activeCount(): number {
    return this.store.countActiveConsultations();
  }

  isActive(): boolean {
    return this.activeStarts.size > 0 ||
      this.activeMutations.size > 0 ||
      this.activeCount() > 0 ||
      this.activeObservers.size > 0;
  }

  recoverInterrupted(): number {
    return this.store.interruptActiveConsultations(
      this.now().toISOString(),
      "BacklogSmith closed before the consultation completed",
    );
  }

  async start(registered: RegisteredProject, input: unknown): Promise<void> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const parsed = startConsultationSchema.parse(input);
    const startKey = parsed.dispatchId ?? `project:${registered.selected.worktreeId}`;
    if (this.activeStarts.has(startKey)) {
      throw new Error("This consultation is already starting");
    }
    this.activeStarts.add(startKey);
    if (parsed.dispatchId) {
      this.beginPackageTurn(parsed.dispatchId);
    }
    try {
      if (parsed.dispatchId) {
        this.assertPackagePresentationIdle(parsed.dispatchId);
      }
      if (parsed.dispatchId) {
        const existing = this.store.getPackageConsultation(parsed.dispatchId);
        if (existing) {
          await this.continue(registered, {
            consultationId: existing.id,
            question: parsed.question,
          });
          return;
        }
      }
      const operation = this.executeStart(registered, parsed);
      this.activeMutations.add(operation);
      try {
        await operation;
      } finally {
        this.activeMutations.delete(operation);
      }
    } finally {
      if (parsed.dispatchId) {
        this.endPackageTurn(parsed.dispatchId);
      }
      this.activeStarts.delete(startKey);
    }
  }

  async continue(registered: RegisteredProject, input: unknown): Promise<void> {
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const parsed = continueConsultationSchema.parse(input);
    const record = this.requireConsultation(parsed.consultationId, registered);
    if (
      record.status === "starting" ||
      record.status === "running" ||
      this.active.has(record.id) ||
      this.activeStarts.has(record.id)
    ) {
      throw new Error("This consultation already has an active turn");
    }
    if (record.turns.length >= MAX_CONSULTATION_TURNS) {
      throw new Error(
        `A consultation supports at most ${MAX_CONSULTATION_TURNS} turns`,
      );
    }
    this.activeStarts.add(record.id);
    const packageDispatchId = record.scope.kind === "package"
      ? record.scope.dispatchId
      : null;
    if (packageDispatchId) {
      this.beginPackageTurn(packageDispatchId);
    }
    try {
      if (packageDispatchId) {
        this.assertPackagePresentationIdle(packageDispatchId);
      }
      const operation = this.executeContinue(record, parsed.question);
      this.activeMutations.add(operation);
      try {
        await operation;
      } finally {
        this.activeMutations.delete(operation);
      }
    } finally {
      if (packageDispatchId) {
        this.endPackageTurn(packageDispatchId);
      }
      this.activeStarts.delete(record.id);
    }
  }

  async cancel(registered: RegisteredProject, input: unknown): Promise<void> {
    const { consultationId } = consultationIdSchema.parse(input);
    this.requireConsultation(consultationId, registered);
    const active = this.active.get(consultationId);
    if (!active || !this.executor.cancel) {
      throw new Error("This consultation does not have an active Codex turn");
    }
    if (this.cancelled.has(consultationId)) {
      throw new Error("This consultation is already being stopped");
    }
    this.cancelled.add(consultationId);
    try {
      await this.executor.cancel(active.threadId, active.turnId);
    } catch (error) {
      if (this.active.get(consultationId) !== active) {
        return;
      }
      this.cancelled.delete(consultationId);
      throw error;
    }
  }

  async prepareForShutdown(stopClient: () => Promise<void>): Promise<void> {
    this.shuttingDown = true;
    this.executor.beginShutdown?.();
    await Promise.allSettled([...this.activeMutations]);
    const cancellations = Promise.allSettled(
      [...this.active.entries()].map(async ([consultationId, active]) => {
        this.cancelled.add(consultationId);
        await this.executor.cancel?.(active.threadId, active.turnId);
      }),
    );
    let stopError: unknown;
    try {
      await stopClient();
    } catch (error) {
      stopError = error;
    } finally {
      await cancellations;
      await Promise.allSettled([...this.activeObservers]);
    }
    if (stopError) {
      throw stopError;
    }
  }

  private async executeStart(
    registered: RegisteredProject,
    input: z.infer<typeof startConsultationSchema>,
  ): Promise<void> {
    const target = await this.resolveStartTarget(registered, input.dispatchId);
    const contextFingerprint = await this.collectContextFingerprint(target.project);
    this.ensurePackageDispatchIsIdle(target.scope);
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const timestamp = this.now().toISOString();
    const consultationId = this.createId();
    const turnId = this.createId();
    const record: ConsultationRecord = {
      schemaVersion: 1,
      id: consultationId,
      repositoryId: target.project.repositoryId,
      worktreeId: target.project.worktreeId,
      worktreePath: target.project.root,
      repositoryHead: target.project.head,
      repositoryDirty: target.project.dirty,
      contextFingerprint,
      scope: target.scope,
      title: consultationTitle(input.question),
      threadId: target.threadId,
      model: null,
      status: "starting",
      turns: [{
        id: turnId,
        question: input.question,
        status: "starting",
        response: null,
        codexTurnId: null,
        model: null,
        error: null,
        createdAt: timestamp,
        completedAt: null,
      }],
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.store.recordConsultation(record);
    this.publish();
    await this.startTurn(record, target.project, turnId, input.question);
  }

  private async executeContinue(
    record: ConsultationRecord,
    question: string,
  ): Promise<void> {
    this.ensurePackageIsIdle(record);
    const resolved = await this.registry.resolve(record.worktreeId);
    const contextFingerprint = await this.collectContextFingerprint(resolved.selected);
    this.ensurePackageDispatchIsIdle(record.scope);
    if (this.shuttingDown) {
      throw new Error("BacklogSmith is shutting down");
    }
    const timestamp = this.now().toISOString();
    const turnId = this.createId();
    const starting: ConsultationRecord = {
      ...record,
      worktreePath: resolved.selected.root,
      repositoryHead: resolved.selected.head,
      repositoryDirty: resolved.selected.dirty,
      contextFingerprint,
      status: "starting",
      turns: [
        ...record.turns,
        {
          id: turnId,
          question,
          status: "starting",
          response: null,
          codexTurnId: null,
          model: null,
          error: null,
          createdAt: timestamp,
          completedAt: null,
        },
      ],
      updatedAt: timestamp,
    };
    this.store.updateConsultation(starting);
    this.publish();
    await this.startTurn(starting, resolved.selected, turnId, question);
  }

  private async startTurn(
    record: ConsultationRecord,
    project: WorktreeContext,
    localTurnId: string,
    question: string,
  ): Promise<void> {
    if (record.scope.kind === "package") {
      const dispatch = this.store.getDispatch(record.scope.dispatchId);
      if (dispatch && dispatch.threadPresentationRevision !== null) {
        this.store.updateDispatch({
          ...dispatch,
          threadPresentationRevision: null,
        });
      }
    }
    let execution: ConsultationExecution;
    try {
      execution = record.threadId
        ? await this.executor.followup(
            record.threadId,
            project,
            record.scope,
            question,
          )
        : await this.executor.start(project, record.scope, question);
    } catch (error) {
      this.failTurn(record.id, localTurnId, error);
      throw error;
    }
    const current = this.store.getConsultation(record.id);
    if (!current) {
      throw new Error("The consultation disappeared while its Codex turn was starting");
    }
    const running: ConsultationRecord = {
      ...current,
      threadId: execution.threadId,
      model: execution.model,
      status: "running",
      turns: current.turns.map((turn) =>
        turn.id === localTurnId
          ? {
              ...turn,
              status: "running",
              codexTurnId: execution.turnId,
              model: execution.model,
            }
          : turn
      ),
      updatedAt: this.now().toISOString(),
    };
    this.store.updateConsultation(running);
    this.active.set(record.id, {
      threadId: execution.threadId,
      turnId: execution.turnId,
    });
    this.publish();
    const observation = this.observeCompletion(
      record.id,
      localTurnId,
      execution.completion,
    ).catch((error: unknown) => {
      console.error("Failed to record Codex consultation completion", error);
    });
    this.activeObservers.add(observation);
    void observation.finally(() => this.activeObservers.delete(observation));
  }

  private async observeCompletion(
    consultationId: string,
    localTurnId: string,
    completion: Promise<ConsultationResponse>,
  ): Promise<void> {
    try {
      const response = await completion;
      if (this.cancelled.has(consultationId) || this.shuttingDown) {
        this.failTurn(
          consultationId,
          localTurnId,
          new Error(
            this.shuttingDown
              ? "BacklogSmith closed before the consultation completed"
              : "Consultation stopped by user",
          ),
        );
        return;
      }
      const current = this.store.getConsultation(consultationId);
      if (!current) {
        return;
      }
      const completedAt = this.now().toISOString();
      this.store.updateConsultation({
        ...current,
        status: "completed",
        turns: current.turns.map((turn) =>
          turn.id === localTurnId
            ? {
                ...turn,
                status: "completed",
                response,
                error: null,
                completedAt,
              }
            : turn
        ),
        updatedAt: completedAt,
      });
    } catch (error) {
      this.failTurn(consultationId, localTurnId, error);
    } finally {
      this.active.delete(consultationId);
      this.cancelled.delete(consultationId);
      this.publish();
    }
  }

  private failTurn(
    consultationId: string,
    localTurnId: string,
    error: unknown,
  ): void {
    const current = this.store.getConsultation(consultationId);
    if (!current) {
      return;
    }
    const completedAt = this.now().toISOString();
    const interrupted = this.cancelled.has(consultationId) || this.shuttingDown;
    const status = interrupted ? "interrupted" as const : "failed" as const;
    this.store.updateConsultation({
      ...current,
      status,
      turns: current.turns.map((turn) =>
        turn.id === localTurnId
          ? {
              ...turn,
              status,
              error: errorMessage(error).slice(0, 4_000),
              completedAt,
            }
          : turn
      ),
      updatedAt: completedAt,
    });
    this.publish();
  }

  private async resolveStartTarget(
    registered: RegisteredProject,
    dispatchId?: string,
  ): Promise<{
    project: WorktreeContext;
    scope: ConsultationScope;
    threadId: string | null;
  }> {
    if (!dispatchId) {
      return {
        project: registered.selected,
        scope: { kind: "project" },
        threadId: null,
      };
    }
    const dispatch = this.store.getDispatch(dispatchId);
    if (!dispatch || dispatch.repositoryId !== registered.selected.repositoryId) {
      throw new Error("The selected package dispatch no longer exists");
    }
    if (!dispatch.threadId) {
      throw new Error("The selected package does not have a Codex thread");
    }
    if (ACTIVE_DISPATCH_STATUSES.has(dispatch.status)) {
      throw new Error("Wait for the active package turn to finish before discussing it");
    }
    const resolved = await this.registry.resolve(dispatch.worktreeId);
    return {
      project: resolved.selected,
      scope: {
        kind: "package",
        dispatchId: dispatch.id,
        packageTitle: dispatch.packageTitle,
      },
      threadId: dispatch.threadId,
    };
  }

  private ensurePackageIsIdle(record: ConsultationRecord): void {
    this.ensurePackageDispatchIsIdle(record.scope);
  }

  assertPackageMutationAllowed(dispatchId: string): void {
    if (this.isPackageTurnActive(dispatchId)) {
      throw new Error(
        "Wait for the active package discussion to finish before requesting changes",
      );
    }
  }

  isPackageTurnActive(dispatchId: string): boolean {
    const consultation = this.store.getPackageConsultation(dispatchId);
    return (
      this.activePackageTurns.has(dispatchId) ||
      consultation?.status === "starting" ||
      consultation?.status === "running"
    );
  }

  private beginPackageTurn(dispatchId: string): void {
    this.activePackageTurns.set(
      dispatchId,
      (this.activePackageTurns.get(dispatchId) ?? 0) + 1,
    );
  }

  private endPackageTurn(dispatchId: string): void {
    const remaining = (this.activePackageTurns.get(dispatchId) ?? 1) - 1;
    if (remaining > 0) {
      this.activePackageTurns.set(dispatchId, remaining);
    } else {
      this.activePackageTurns.delete(dispatchId);
    }
  }

  private ensurePackageDispatchIsIdle(scope: ConsultationScope): void {
    if (scope.kind !== "package") {
      return;
    }
    const dispatch = this.store.getDispatch(scope.dispatchId);
    if (!dispatch) {
      throw new Error("The package associated with this consultation no longer exists");
    }
    if (ACTIVE_DISPATCH_STATUSES.has(dispatch.status)) {
      throw new Error("Wait for the active package turn to finish before discussing it");
    }
  }

  private requireConsultation(
    consultationId: string,
    registered: RegisteredProject,
  ): ConsultationRecord {
    const record = this.store.getConsultation(consultationId);
    if (!record || record.repositoryId !== registered.selected.repositoryId) {
      throw new Error("The selected consultation no longer exists");
    }
    return record;
  }

  private publish(): void {
    this.listener?.();
  }
}
