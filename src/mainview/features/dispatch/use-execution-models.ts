import { useCallback, useEffect, useState } from "react";
import type { ExecutionModelOption } from "../../../shared/contracts";
import { desktopApi } from "../../rpc";
import { errorMessage } from "../../shared";

export function useExecutionModels() {
  const [models, setModels] = useState<ExecutionModelOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let current = true;
    setModels([]);
    setError(null);
    setLoading(true);
    void desktopApi.listExecutionModels()
      .then((options) => {
        if (current) {
          setModels(options);
        }
      })
      .catch((cause: unknown) => {
        if (current) {
          setError(errorMessage(cause));
        }
      })
      .finally(() => {
        if (current) {
          setLoading(false);
        }
      });
    return () => {
      current = false;
    };
  }, [reloadKey]);

  const reload = useCallback(() => {
    setReloadKey((value) => value + 1);
  }, []);

  return { error, loading, models, reload };
}
