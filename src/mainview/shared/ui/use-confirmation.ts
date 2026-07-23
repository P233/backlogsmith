import { useCallback, useState } from "react";
import type { ConfirmationRequest } from "../../../shared/contracts";
import type { PendingConfirmation } from "./ConfirmationDialog";

export function useConfirmation() {
  const [pending, setPending] = useState<PendingConfirmation | null>(null);

  const confirm = useCallback(
    (request: ConfirmationRequest) =>
      new Promise<boolean>((resolve) => {
        setPending((current) => {
          current?.resolve(false);
          return { request, resolve };
        });
      }),
    [],
  );

  const resolvePending = useCallback((confirmed: boolean) => {
    setPending((current) => {
      current?.resolve(confirmed);
      return null;
    });
  }, []);

  return { confirm, pending, resolvePending };
}
