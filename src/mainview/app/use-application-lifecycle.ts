import { useEffect, useRef } from "react";
import type { ApplicationSnapshot, ValidationSnapshot } from "../../shared/contracts";
import { desktopApi } from "../rpc";
import { startApplicationLifecycle } from "./application-lifecycle";

interface ApplicationLifecycleOptions {
  refreshProjects(): Promise<void>;
  setApplication(snapshot: ApplicationSnapshot): void;
  setError(message: string | null): void;
  setValidation(snapshot: ValidationSnapshot): void;
}

export function useApplicationLifecycle({
  refreshProjects,
  setApplication,
  setError,
  setValidation,
}: ApplicationLifecycleOptions): void {
  const initialRequestStartedRef = useRef(false);

  useEffect(() => {
    const loadInitialState = !initialRequestStartedRef.current;
    if (loadInitialState) {
      initialRequestStartedRef.current = true;
    }
    return startApplicationLifecycle({
      api: desktopApi,
      loadInitialState,
      refreshProjects,
      setApplication,
      setError,
      setValidation,
    });
  }, [refreshProjects, setApplication, setError, setValidation]);
}
