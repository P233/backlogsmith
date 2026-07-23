import { afterEach, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  CodexAppServerClient,
  CodexTurnStartUncertainError,
} from "../../../../../../src/bun/infrastructure/agents/codex";

const fixture = fileURLToPath(new URL("./fixtures/fake-app-server.ts", import.meta.url));
const EXECUTION_MODEL = "gpt-5.6-sol";
const EXECUTION_EFFORT = "high";
let client: CodexAppServerClient | null = null;

interface CodexClientInternals {
  client: unknown;
  completedTurns: Map<string, unknown>;
  handleNotification(method: string, params: unknown): void;
  turnStartsByClientMessageId: Map<string, unknown>;
  waitForTurn(
    client: unknown,
    threadId: string,
    turnId: string,
    timeoutMs: number,
  ): Promise<string>;
}

function internals(value: CodexAppServerClient): CodexClientInternals {
  return value as unknown as CodexClientInternals;
}

afterEach(async () => {
  await client?.stop();
  client = null;
});

describe("CodexAppServerClient", () => {
  test("shares authentication and completes a structured read-only turn", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture]);
    await expect(client.connect("fake-codex")).resolves.toEqual({
      accountType: "chatgpt",
      planType: "test",
      requiresOpenaiAuth: true,
      usedPercent: 25,
      resetsAt: 1234,
    });
    await expect(
      client.generateStructuredTurn("fake-codex", "/tmp", "Plan these tasks", {
        type: "object",
      }),
    ).resolves.toEqual({
      threadId: "thread-planning",
      model: "gpt-5.3-codex-spark",
      output: { title: "Structured result" },
    });
  });

  test("serializes concurrent authentication behind App Server initialization", async () => {
    client = new CodexAppServerClient(
      () => [process.execPath, fixture, "--delayed-initialize"],
    );
    const connection = client.connect("fake-codex");
    while (internals(client).client === null) {
      await Bun.sleep(1);
    }
    await expect(
      Promise.all([
        connection,
        client.prepareWorkspaceTurn(
          "fake-codex",
          EXECUTION_MODEL,
          EXECUTION_EFFORT,
        ),
      ]),
    ).resolves.toBeDefined();
  });

  test("lists visible execution models with ordered reasoning efforts", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture]);
    await expect(client.listExecutionModels("fake-codex")).resolves.toEqual([
      {
        id: EXECUTION_MODEL,
        model: EXECUTION_MODEL,
        displayName: "GPT-5.6 Sol",
        description: "Flagship coding model",
        isDefault: true,
        supportedReasoningEfforts: [
          { reasoningEffort: "medium", description: "Balanced reasoning" },
          { reasoningEffort: EXECUTION_EFFORT, description: "Deeper reasoning" },
        ],
        defaultReasoningEffort: "medium",
      },
      {
        id: "gpt-5.6-terra",
        model: "gpt-5.6-terra",
        displayName: "GPT-5.6 Terra",
        description: "Balanced coding model",
        isDefault: false,
        supportedReasoningEfforts: [
          { reasoningEffort: "low", description: "Faster reasoning" },
          { reasoningEffort: "medium", description: "Balanced reasoning" },
        ],
        defaultReasoningEffort: "medium",
      },
    ]);
    await expect(client.prepareWorkspaceTurn(
      "fake-codex",
      EXECUTION_MODEL,
      "ultra",
    )).rejects.toThrow("reasoning effort is not available");
  });

  test("caches the execution model catalog for the application session", async () => {
    client = new CodexAppServerClient(() => [
      process.execPath,
      fixture,
      "--reject-repeated-model-list",
    ]);
    const first = await client.listExecutionModels("fake-codex");
    await expect(client.listExecutionModels("fake-codex")).resolves.toEqual(first);
  });

  test("does not let an in-flight connection survive an explicit stop", async () => {
    client = new CodexAppServerClient(
      () => [process.execPath, fixture, "--delayed-initialize"],
    );
    const connection = client.connect("fake-codex");
    const stopping = client.stop();

    await Promise.allSettled([connection, stopping]);

    expect(internals(client).client).toBeNull();
  });

  test("ignores terminal notifications from a stopped App Server session", async () => {
    client = new CodexAppServerClient((command) => [
      process.execPath,
      fixture,
      ...(command === "first" ? ["--completion-on-terminate"] : []),
    ]);
    await client.connect("first");

    await client.connect("second");
    await Bun.sleep(10);

    expect(internals(client).completedTurns.size).toBe(0);
  });

  test("starts an approved workspace-write turn and exposes its completion", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture]);
    const turn = await client.startWorkspaceTurn(
      "fake-codex",
      "/repo",
      EXECUTION_MODEL,
      EXECUTION_EFFORT,
      "Implement the approved item",
    );
    expect(turn).toMatchObject({
      threadId: "thread-workspace",
      turnId: "turn-workspace",
      model: EXECUTION_MODEL,
    });
    await expect(turn.completion).resolves.toBe(
      "Implemented the approved plan items and ran tests.",
    );
    expect(internals(client).completedTurns.size).toBe(0);
    internals(client).handleNotification("turn/started", {
      threadId: "thread-workspace",
      turn: {
        id: "turn-workspace",
        status: "completed",
        items: [{
          type: "userMessage",
          clientId: "late-client-message",
        }],
      },
    });
    expect(internals(client).turnStartsByClientMessageId.size).toBe(0);
  });

  test("recovers a workspace turn when turn/start response arrives after the request timeout", async () => {
    client = new CodexAppServerClient(
      () => [process.execPath, fixture, "--delayed-workspace-start"],
      { turnStartRequestTimeoutMs: 10 },
    );
    const activity: unknown[] = [];
    const turn = await client.startWorkspaceTurn(
      "fake-codex",
      "/repo",
      EXECUTION_MODEL,
      EXECUTION_EFFORT,
      "Implement the approved item",
      undefined,
      (event) => activity.push(event),
    );
    expect(turn).toMatchObject({
      threadId: "thread-workspace",
      turnId: "turn-workspace",
    });
    await expect(turn.completion).resolves.toBe(
      "Implemented the approved plan items and ran tests.",
    );
    expect(activity).toEqual([
      expect.objectContaining({
        type: "item-started",
        turnId: "turn-workspace",
        item: expect.objectContaining({
          id: "command-turn-workspace",
          type: "commandExecution",
        }),
      }),
      expect.objectContaining({
        type: "plan-updated",
        turnId: "turn-workspace",
        plan: [{ step: "Run focused tests", status: "inProgress" }],
      }),
      expect.objectContaining({
        type: "item-completed",
        turnId: "turn-workspace",
        item: expect.objectContaining({
          id: "command-turn-workspace",
          type: "commandExecution",
        }),
      }),
      expect.objectContaining({
        type: "item-completed",
        turnId: "turn-workspace",
        item: expect.objectContaining({ type: "agentMessage" }),
      }),
    ]);
  });

  test("reports an unconfirmed timed-out workspace turn as uncertain", async () => {
    client = new CodexAppServerClient(
      () => [process.execPath, fixture, "--unconfirmed-workspace-start"],
      { turnStartRequestTimeoutMs: 10 },
    );
    try {
      await client.startWorkspaceTurn(
        "fake-codex",
        "/repo",
        EXECUTION_MODEL,
        EXECUTION_EFFORT,
        "Implement the approved item",
      );
      throw new Error("Expected startWorkspaceTurn to reject");
    } catch (error) {
      expect(error).toBeInstanceOf(CodexTurnStartUncertainError);
      expect(error).toMatchObject({
        threadId: "thread-workspace",
      });
    }
  });

  test("resumes an existing workspace thread for a package revision", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture]);
    const initial = await client.startWorkspaceTurn(
      "fake-codex",
      "/repo",
      EXECUTION_MODEL,
      EXECUTION_EFFORT,
      "Implement the approved item",
    );
    await initial.completion;

    const revision = await client.startWorkspaceFollowupTurn(
      "fake-codex",
      initial.threadId,
      "/repo",
      EXECUTION_MODEL,
      EXECUTION_EFFORT,
      "Apply the requested package changes",
    );
    expect(revision).toMatchObject({
      threadId: initial.threadId,
      turnId: "turn-workspace-2",
      model: EXECUTION_MODEL,
    });
    await expect(revision.completion).resolves.toBe(
      "Implemented the approved plan items and ran tests.",
    );
  });

  test("appends a readable report and restores the workspace thread", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture]);
    const initial = await client.startWorkspaceTurn(
      "fake-codex",
      "/repo",
      EXECUTION_MODEL,
      EXECUTION_EFFORT,
      "Implement the approved item",
    );
    await initial.completion;

    await expect(client.appendReadableReportTurn(
      "fake-codex",
      initial.threadId,
      "/repo",
      EXECUTION_MODEL,
      EXECUTION_EFFORT,
      "# Package result\n\nReadable summary.",
    )).resolves.toBeUndefined();

    const revision = await client.startWorkspaceFollowupTurn(
      "fake-codex",
      initial.threadId,
      "/repo",
      EXECUTION_MODEL,
      EXECUTION_EFFORT,
      "Apply one more change",
    );
    expect(revision.threadId).toBe(initial.threadId);
    await expect(revision.completion).resolves.toBe(
      "Implemented the approved plan items and ran tests.",
    );
  });

  test("starts an ephemeral read-only acceptance review", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture]);
    const turn = await client.startReviewTurn(
      "fake-codex",
      "/repo",
      "Review the completed package",
      { type: "object" },
    );
    expect(turn).toMatchObject({
      threadId: "thread-review",
      turnId: "turn-review",
      model: "gpt-5.3-codex-spark",
    });
    await expect(turn.completion).resolves.toBe(
      JSON.stringify({ summary: "Independent review result" }),
    );
  });

  test("starts and resumes a persistent read-only consultation", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture]);
    const initial = await client.startConsultationTurn(
      "fake-codex",
      "/repo",
      "Explore the current architecture",
      { type: "object" },
    );
    expect(initial).toMatchObject({
      threadId: "thread-consultation",
      turnId: "turn-consultation",
      model: "gpt-5.3-codex-spark",
    });
    await expect(initial.completion).resolves.toContain(
      "separate consultation flow",
    );

    const followup = await client.startConsultationFollowupTurn(
      "fake-codex",
      initial.threadId,
      "/repo",
      "Compare the feasible options",
      { type: "object" },
    );
    expect(followup).toMatchObject({
      threadId: initial.threadId,
      model: "gpt-5.3-codex-spark",
    });
    await expect(followup.completion).resolves.toContain(
      "Keep consultation read-only",
    );
  });

  test("interrupts and forgets an acceptance review after its timeout", async () => {
    client = new CodexAppServerClient(
      () => [process.execPath, fixture, "--slow-review"],
      { reviewTurnTimeoutMs: 10 },
    );
    const turn = await client.startReviewTurn(
      "fake-codex",
      "/repo",
      "Review the completed package",
      { type: "object" },
    );

    await expect(turn.completion).rejects.toThrow("Codex turn timed out");
    await Bun.sleep(10);
  });

  test("does not register a turn waiter after its App Server session stops", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture]);
    await client.connect("fake-codex");
    const session = internals(client).client;
    expect(session).not.toBeNull();
    await client.stop();
    await expect(
      internals(client).waitForTurn(
        session,
        "thread-workspace",
        "turn-workspace",
        60_000,
      ),
    ).rejects.toThrow("stopped before the turn waiter was registered");
  });

  test("interrupts an active workspace turn through the App Server protocol", async () => {
    client = new CodexAppServerClient(() => [
      process.execPath,
      fixture,
      "--slow-workspace",
    ]);
    const turn = await client.startWorkspaceTurn(
      "fake-codex",
      "/repo",
      EXECUTION_MODEL,
      EXECUTION_EFFORT,
      "Implement the approved item",
    );
    const completion = turn.completion.catch((error: unknown) => error);
    await expect(
      client.interruptWorkspaceTurn("fake-codex", turn.threadId, turn.turnId),
    ).resolves.toBeUndefined();
    expect(await completion).toBeInstanceOf(Error);
    expect((await completion as Error).message).toContain("interrupted");
  });

  test("lists deduplicated workspace history across active and archived threads", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture]);
    await expect(client.listWorkspaceHistory("fake-codex")).resolves.toEqual([
      {
        cwd: "/repo-one",
        originUrl: "git@example.com:repo-one.git",
        updatedAt: 35,
      },
      {
        cwd: "/repo-two",
        originUrl: "git@example.com:repo-two.git",
        updatedAt: 25,
      },
      { cwd: "/repo-archived", originUrl: null, updatedAt: 10 },
    ]);
  });

  test("rejects a repeated workspace history cursor", async () => {
    client = new CodexAppServerClient(() => [
      process.execPath,
      fixture,
      "--repeat-thread-cursor",
    ]);
    await expect(client.listWorkspaceHistory("fake-codex")).rejects.toThrow(
      "invalid workspace history cursor",
    );
  });

  test("refuses API-billed authentication for planning", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture, "--api-key"]);
    await expect(
      client.generateStructuredTurn("fake-codex", "/tmp", "Plan these tasks", {
        type: "object",
      }),
    ).rejects.toThrow("requires ChatGPT-backed Codex authentication");
  });
});
