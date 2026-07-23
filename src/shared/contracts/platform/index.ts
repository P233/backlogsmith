export type ConfirmationRequest =
  | {
      action: "dispatch-package";
      subject: string;
      repositoryHead: string;
    }
  | {
      action: "cancel-dispatch";
      subject: string;
    }
  | {
      action: "merge-dispatch";
      subject: string;
    }
  | {
      action: "accept-review";
      subject: string;
      unresolvedGaps: boolean;
    }
  | {
      action: "accept-and-merge";
      subject: string;
      unresolvedGaps: boolean;
    };
