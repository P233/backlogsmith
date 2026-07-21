import { z } from "zod";
import type { ConfirmationRequest } from "../shared/rpc";

const subjectSchema = z.string().trim().min(1).max(200);

const confirmationRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("delete-task"),
    subject: subjectSchema,
  }).strict(),
  z.object({
    action: z.literal("dispatch-package"),
    subject: subjectSchema,
    repositoryHead: z.string().regex(/^[0-9a-f]{7,64}$/i),
  }).strict(),
  z.object({
    action: z.literal("cancel-dispatch"),
    subject: subjectSchema,
  }).strict(),
  z.object({
    action: z.literal("merge-dispatch"),
    subject: subjectSchema,
  }).strict(),
  z.object({
    action: z.literal("accept-review"),
    subject: subjectSchema,
    unresolvedGaps: z.boolean(),
  }).strict(),
]);

export interface ConfirmationDialog {
  type: "question" | "warning";
  title: string;
  message: string;
  detail: string;
  buttons: [string, string];
  confirmId: 1;
  defaultId: 0;
  cancelId: 0;
}

export function createConfirmationDialog(input: unknown): ConfirmationDialog {
  const request: ConfirmationRequest = confirmationRequestSchema.parse(input);
  switch (request.action) {
    case "delete-task":
      return {
        type: "warning",
        title: "Delete task?",
        message: `Delete “${request.subject}”?`,
        detail: "This cannot be undone.",
        buttons: ["Cancel", "Delete"],
        confirmId: 1,
        defaultId: 0,
        cancelId: 0,
      };
    case "dispatch-package":
      return {
        type: "question",
        title: "Dispatch package?",
        message: `Dispatch “${request.subject}” to Codex?`,
        detail:
          `BacklogSmith will create a new managed worktree from ${request.repositoryHead.slice(0, 8)}. ` +
          "Codex may edit and validate only that worktree; BacklogSmith will then create exactly one local commit. " +
          "Nothing will be pushed or merged automatically.",
        buttons: ["Cancel", "Dispatch"],
        confirmId: 1,
        defaultId: 0,
        cancelId: 0,
      };
    case "cancel-dispatch":
      return {
        type: "warning",
        title: "Cancel Codex task?",
        message: `Cancel “${request.subject}”?`,
        detail: "Partial changes may remain in its managed worktree.",
        buttons: ["Keep running", "Cancel task"],
        confirmId: 1,
        defaultId: 0,
        cancelId: 0,
      };
    case "merge-dispatch":
      return {
        type: "question",
        title: "Merge package?",
        message: `Merge “${request.subject}” into its base worktree?`,
        detail: "BacklogSmith will create a local merge commit. Nothing will be pushed.",
        buttons: ["Cancel", "Merge"],
        confirmId: 1,
        defaultId: 0,
        cancelId: 0,
      };
    case "accept-review":
      return {
        type: request.unresolvedGaps ? "warning" : "question",
        title: "Accept review?",
        message: request.unresolvedGaps
          ? `Accept the review for “${request.subject}” despite unresolved gaps?`
          : `Accept the review for “${request.subject}”?`,
        detail:
          "BacklogSmith will create the single package commit. Nothing will be pushed or merged automatically.",
        buttons: ["Cancel", "Accept review"],
        confirmId: 1,
        defaultId: 0,
        cancelId: 0,
      };
  }
}
