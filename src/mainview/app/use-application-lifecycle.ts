import { useEffect, useRef } from "react";
import type { ApplicationSnapshot, ValidationSnapshot } from "../../shared/contracts";
import { desktopApi } from "../rpc";
import { errorMessage } from "../shared";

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
    const unsubscribeValidation = desktopApi.subscribeValidation(setValidation);
    const unsubscribeApplication = desktopApi.subscribeApplication(setApplication);
    if (!initialRequestStartedRef.current) {
      initialRequestStartedRef.current = true;
      void desktopApi.getStatus().then(setValidation).catch((cause: unknown) => {
        setError(errorMessage(cause));
      });
      void desktopApi.getApplicationState()
        .then((snapshot) => {
          setApplication(snapshot);
          return refreshProjects();
        })
        .catch((cause: unknown) => {
          setError(errorMessage(cause));
        });
    }
    return () => {
      unsubscribeValidation();
      unsubscribeApplication();
    };
  }, [refreshProjects, setApplication, setError, setValidation]);
}
