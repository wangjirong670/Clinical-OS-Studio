import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/base.css';
import { App } from './App';
import { applyDensityToDocument, getLocalDensity, getPolicyConfig } from './config/policy';
import {
  applyAccentPreference,
  applyThemeTokens,
  getAccentPreference,
  getThemePreference,
  watchSystemTheme,
} from './config/theme';

applyThemeTokens(undefined, getThemePreference());
applyAccentPreference(getAccentPreference());
watchSystemTheme(() => {
  if (getThemePreference() === 'system') {
    applyThemeTokens(undefined, 'system');
  }
});
applyDensityToDocument(getLocalDensity() ?? getPolicyConfig().density);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
