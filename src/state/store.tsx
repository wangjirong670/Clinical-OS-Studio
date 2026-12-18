import {
  createContext,
  useContext,
  useReducer,
  type Dispatch,
  type ReactNode,
} from 'react';
import { appReducer, createEmptyThreadState, createInitialAppState, type AppAction } from './reducer';
import type { AppState, ThreadKey, ThreadState } from './types';

const AppStateContext = createContext<AppState | null>(null);
const AppDispatchContext = createContext<Dispatch<AppAction> | null>(null);

export interface AppStateProviderProps {
  children: ReactNode;
  initialThreadKey?: ThreadKey;
}

export function AppStateProvider({ children, initialThreadKey }: AppStateProviderProps) {
  const [state, dispatch] = useReducer(
    appReducer,
    initialThreadKey,
    (key) => createInitialAppState(key),
  );

  return (
    <AppStateContext.Provider value={state}>
      <AppDispatchContext.Provider value={dispatch}>
        {children}
      </AppDispatchContext.Provider>
    </AppStateContext.Provider>
  );
}

export function useAppState(): AppState {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error('useAppState must be used within AppStateProvider');
  }
  return ctx;
}

export function useAppDispatch(): Dispatch<AppAction> {
  const ctx = useContext(AppDispatchContext);
  if (!ctx) {
    throw new Error('useAppDispatch must be used within AppStateProvider');
  }
  return ctx;
}

export function useActiveThread(): ThreadState {
  const state = useAppState();
  return state.threads[state.activeThreadKey] ?? createEmptyThreadState(state.activeThreadKey, null);
}
