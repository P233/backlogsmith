import { afterEach, describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { CodexAppServerClient } from "../src/bun/codex";

const fixture = fileURLToPath(new URL("./fixtures/fake-app-server.ts", import.meta.url));
let client: CodexAppServerClient | null = null;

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

  test("starts an approved workspace-write turn and exposes its completion", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture]);
    const turn = await client.startWorkspaceTurn(
      "fake-codex",
      "/repo",
      "Implement the approved item",
    );
    expect(turn).toMatchObject({
      threadId: "thread-workspace",
      turnId: "turn-workspace",
      model: "gpt-5.3-codex-spark",
    });
    await expect(turn.completion).resolves.toBe(
      "Implemented the approved plan items and ran tests.",
    );
  });

  test("resumes an existing workspace thread for a package revision", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture]);
    const initial = await client.startWorkspaceTurn(
      "fake-codex",
      "/repo",
      "Implement the approved item",
    );
    await initial.completion;

    const revision = await client.startWorkspaceFollowupTurn(
      "fake-codex",
      initial.threadId,
      "/repo",
      "Apply the requested package changes",
    );
    expect(revision).toMatchObject({
      threadId: initial.threadId,
      turnId: "turn-workspace-2",
      model: "gpt-5.3-codex-spark",
    });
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

  test("interrupts an active workspace turn through the App Server protocol", async () => {
    client = new CodexAppServerClient(() => [
      process.execPath,
      fixture,
      "--slow-workspace",
    ]);
    const turn = await client.startWorkspaceTurn(
      "fake-codex",
      "/repo",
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

  test("refuses API-billed authentication for planning", async () => {
    client = new CodexAppServerClient(() => [process.execPath, fixture, "--api-key"]);
    await expect(
      client.generateStructuredTurn("fake-codex", "/tmp", "Plan these tasks", {
        type: "object",
      }),
    ).rejects.toThrow("requires ChatGPT-backed Codex authentication");
  });
});
