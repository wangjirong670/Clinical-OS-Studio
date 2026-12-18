import { AppShell } from './features/shell';
import { AppStateProvider as StoreProvider } from './state/store';

export function App() {
  return (
    <StoreProvider>
      <AppShell />
    </StoreProvider>
  );
}

export default App;
