import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/base.css';
import { App } from './App';
import { applyDensityToDocument, getLocalDensity, getPolicyConfig } from './config/policy';
import { applyThemeTokens, getThemePreference } from './config/theme';

applyThemeTokens(undefined, getThemePreference());
applyDensityToDocument(getLocalDensity() ?? getPolicyConfig().density);

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
