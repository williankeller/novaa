import { useEffect, useSyncExternalStore } from 'react';
import { localModelStore, releaseModel, selectModel, type LocalModelState } from '../lib/localModel';

/** The in-browser model's state (downloading, ready…), shared by every component. */
export function useLocalModel(): LocalModelState {
  return useSyncExternalStore(localModelStore.subscribe, localModelStore.get);
}

/** Loads the model the server picked (if already downloaded), and frees it when the server switches away. */
export function useBrowserModelSync(model: string | null): void {
  useEffect(() => {
    if (model) void selectModel(model);
    else void releaseModel();
  }, [model]);
}
