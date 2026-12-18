import { clampDrawerWidth, DEFAULT_DRAWER_WIDTH } from './connection';

export type UiDensity = 'comfortable' | 'compact';

export const DENSITY_STORAGE_KEY = 'clinical_os_studio.density';

export interface ComposerSkillChip {
  id: string;
  label: string;
  command: string;
  description?: string;
}

export interface DrawerSpecialtyCard {
  id: string;
  title: string;
  summary: string;
  badge?: string;
}

export interface PolicyConfig {
  density: UiDensity;
  defaultDrawerWidth: number;
  exportHeaderTemplate: string;
  lockProviderConfig: boolean;
  lockMcpReload: boolean;
  lockSourceMounts: boolean;
  composerSkillChips: ComposerSkillChip[];
  drawerSpecialtyCards: DrawerSpecialtyCard[];
}

export const DEFAULT_POLICY_CONFIG: PolicyConfig = {
  density: 'comfortable',
  defaultDrawerWidth: DEFAULT_DRAWER_WIDTH,
  exportHeaderTemplate: '',
  lockProviderConfig: false,
  lockMcpReload: false,
  lockSourceMounts: false,
  composerSkillChips: [],
  drawerSpecialtyCards: [],
};

declare global {
  interface Window {
    __CLINICAL_OS_POLICY__?: Partial<PolicyConfig>;
  }
}

function getSafeStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function isUiDensity(value: unknown): value is UiDensity {
  return value === 'comfortable' || value === 'compact';
}

function sanitizeChips(value: unknown): ComposerSkillChip[] {
  if (!Array.isArray(value)) return [];
  const out: ComposerSkillChip[] = [];
  for (const item of value) {
    if (
      typeof item === 'object' &&
      item !== null &&
      typeof (item as ComposerSkillChip).id === 'string' &&
      typeof (item as ComposerSkillChip).label === 'string' &&
      typeof (item as ComposerSkillChip).command === 'string'
    ) {
      const chip = item as ComposerSkillChip;
      if (chip.id.trim() && chip.label.trim() && chip.command.trim()) {
        out.push({
          id: chip.id.trim(),
          label: chip.label.trim(),
          command: chip.command.trim(),
          description:
            typeof chip.description === 'string' && chip.description.trim()
              ? chip.description.trim()
              : undefined,
        });
      }
    }
  }
  return out;
}

function sanitizeSpecialtyCards(value: unknown): DrawerSpecialtyCard[] {
  if (!Array.isArray(value)) return [];
  const out: DrawerSpecialtyCard[] = [];
  for (const item of value) {
    if (
      typeof item === 'object' &&
      item !== null &&
      typeof (item as DrawerSpecialtyCard).id === 'string' &&
      typeof (item as DrawerSpecialtyCard).title === 'string' &&
      typeof (item as DrawerSpecialtyCard).summary === 'string'
    ) {
      const card = item as DrawerSpecialtyCard;
      if (card.id.trim() && card.title.trim() && card.summary.trim()) {
        out.push({
          id: card.id.trim(),
          title: card.title.trim(),
          summary: card.summary.trim(),
          badge:
            typeof card.badge === 'string' && card.badge.trim()
              ? card.badge.trim()
              : undefined,
        });
      }
    }
  }
  return out;
}

/**
 * Layer 2/3 declarative policy & thin extension-slot resolver.
 * Defaults remain intentionally minimal (empty slots, unlocked controls).
 */
export function getPolicyConfig(overrides?: Partial<PolicyConfig>): PolicyConfig {
  const windowOverrides =
    typeof window !== 'undefined' &&
    typeof window.__CLINICAL_OS_POLICY__ === 'object' &&
    window.__CLINICAL_OS_POLICY__ !== null
      ? window.__CLINICAL_OS_POLICY__
      : undefined;

  const merged: Partial<PolicyConfig> = {
    ...windowOverrides,
    ...overrides,
  };

  return {
    density: isUiDensity(merged.density) ? merged.density : DEFAULT_POLICY_CONFIG.density,
    defaultDrawerWidth:
      typeof merged.defaultDrawerWidth === 'number'
        ? clampDrawerWidth(merged.defaultDrawerWidth)
        : DEFAULT_POLICY_CONFIG.defaultDrawerWidth,
    exportHeaderTemplate:
      typeof merged.exportHeaderTemplate === 'string'
        ? merged.exportHeaderTemplate
        : DEFAULT_POLICY_CONFIG.exportHeaderTemplate,
    lockProviderConfig: Boolean(merged.lockProviderConfig),
    lockMcpReload: Boolean(merged.lockMcpReload),
    lockSourceMounts: Boolean(merged.lockSourceMounts),
    composerSkillChips: sanitizeChips(merged.composerSkillChips),
    drawerSpecialtyCards: sanitizeSpecialtyCards(merged.drawerSpecialtyCards),
  };
}

export function getLocalDensity(): UiDensity | null {
  const storage = getSafeStorage();
  const raw = storage?.getItem(DENSITY_STORAGE_KEY);
  return isUiDensity(raw) ? raw : null;
}

export function applyDensityToDocument(density: UiDensity, root?: HTMLElement): void {
  const target =
    root ?? (typeof document !== 'undefined' ? document.documentElement : undefined);
  if (!target) return;
  target.setAttribute('data-density', isUiDensity(density) ? density : 'comfortable');
}

export function setLocalDensity(density: UiDensity, root?: HTMLElement): UiDensity {
  const normalized: UiDensity = isUiDensity(density) ? density : 'comfortable';
  const storage = getSafeStorage();
  storage?.setItem(DENSITY_STORAGE_KEY, normalized);
  applyDensityToDocument(normalized, root);
  return normalized;
}
