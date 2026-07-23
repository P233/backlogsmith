import { z } from "zod";
import type { ConfirmationRequest } from "../../../shared/contracts";

const subjectSchema = z.string().trim().min(1).max(200);

const confirmationRequestSchema = z.discriminatedUnion("action", [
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
  z.object({
    action: z.literal("accept-and-merge"),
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
    case "accept-and-merge":
      return {
        type: request.unresolvedGaps ? "warning" : "question",
        title: "Accept and merge?",
        message: request.unresolvedGaps
          ? `Accept “${request.subject}” despite unresolved gaps and attempt to merge it?`
          : `Accept and merge “${request.subject}”?`,
        detail:
          "BacklogSmith will create the single package commit, check conflicts in an isolated preview, " +
          "and merge only when that check passes. Conflicts leave the base worktree unchanged. Nothing will be pushed.",
        buttons: ["Cancel", "Accept & merge"],
        confirmId: 1,
        defaultId: 0,
        cancelId: 0,
      };
  }
}
