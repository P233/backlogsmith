export type WorkspacePanelState =
  | { kind: "history" }
  | { kind: "package"; logicalId: string; repositoryId: string }
  | {
      kind: "consultation";
      consultationId: string | null;
      dispatchId: string | null;
    }
  | null;
