import { describe, expect, test } from "bun:test";
import { createConfirmationDialog } from "../../../../../src/bun/infrastructure/platform";

describe("createConfirmationDialog", () => {
  test("creates a native dispatch confirmation with a safe cancel action", () => {
    expect(createConfirmationDialog({
      action: "dispatch-package",
      subject: "Improve dispatch confirmation",
      repositoryHead: "190b9ac39d08578873316926cbb19707da138427",
    })).toEqual({
      type: "question",
      title: "Dispatch package?",
      message: "Dispatch “Improve dispatch confirmation” to Codex?",
      detail:
        "BacklogSmith will create a new managed worktree from 190b9ac3. " +
        "Codex may edit and validate only that worktree; BacklogSmith will then create exactly one local commit. " +
        "Nothing will be pushed or merged automatically.",
      buttons: ["Cancel", "Dispatch"],
      confirmId: 1,
      defaultId: 0,
      cancelId: 0,
    });
  });

  test("maps every supported action to two explicit choices", () => {
    const requests = [
      { action: "cancel-dispatch", subject: "Improve dispatch confirmation" },
      { action: "merge-dispatch", subject: "Improve dispatch confirmation" },
      {
        action: "accept-review",
        subject: "Improve dispatch confirmation",
        unresolvedGaps: true,
      },
      {
        action: "accept-and-merge",
        subject: "Improve dispatch confirmation",
        unresolvedGaps: false,
      },
    ] as const;

    for (const request of requests) {
      const dialog = createConfirmationDialog(request);
      expect(dialog.buttons).toHaveLength(2);
      expect(dialog.buttons[dialog.cancelId]).toMatch(/Cancel|Keep running/);
      expect(dialog.confirmId).toBe(1);
      expect(dialog.message).toContain(request.subject);
    }
  });

  test("rejects malformed or unknown renderer requests", () => {
    expect(() => createConfirmationDialog({
      action: "dispatch-package",
      subject: "",
      repositoryHead: "not-a-commit",
    })).toThrow();
    expect(() => createConfirmationDialog({
      action: "arbitrary-dialog",
      subject: "Untrusted prompt",
    })).toThrow();
  });
});
