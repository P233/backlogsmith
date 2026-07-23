import type { ApplicationSnapshot, ValidationSnapshot } from "../../shared/contracts";
import { errorMessage } from "../shared";

interface ApplicationLifecycleApi {
  getApplicationState(): Promise<ApplicationSnapshot>;
  getStatus(): Promise<ValidationSnapshot>;
  subscribeApplication(
    listener: (snapshot: ApplicationSnapshot) => void,
  ): () => void;
  subscribeValidation(
    listener: (snapshot: ValidationSnapshot) => void,
  ): () => void;
}

interface StartApplicationLifecycleOptions {
  api: ApplicationLifecycleApi;
  loadInitialState: boolean;
  refreshProjects(): Promise<void>;
  setApplication(snapshot: ApplicationSnapshot): void;
  setError(message: string | null): void;
  setValidation(snapshot: ValidationSnapshot): void;
}

export function startApplicationLifecycle({
  api,
  loadInitialState,
  refreshProjects,
  setApplication,
  setError,
  setValidation,
}: StartApplicationLifecycleOptions): () => void {
  const unsubscribeValidation = api.subscribeValidation(setValidation);
  const unsubscribeApplication = api.subscribeApplication(setApplication);
  if (loadInitialState) {
    void api.getStatus().then(setValidation).catch((cause: unknown) => {
      setError(errorMessage(cause));
    });
    void api.getApplicationState()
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
}
