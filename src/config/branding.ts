import defaultLogoDark from '../assets/logo-dark.png';
import defaultLogoLight from '../assets/logo-light.png';

export interface BrandingConfig {
  appName: string;
  logoUrl?: string;
  logoDarkUrl?: string;
  welcomeTitle: string;
  welcomeSubtitle: string;
  connectionTitle: string;
  connectionSubtitle: string;
}

export const DEFAULT_BRANDING_CONFIG: BrandingConfig = {
  appName: 'Clinical-OS Studio',
  logoUrl: defaultLogoLight,
  logoDarkUrl: defaultLogoDark,
  welcomeTitle: '安静开始一次诊疗对话',
  welcomeSubtitle: '直接输入主诉、查体或问题；草稿与正式病历严格隔离，收尾时由你确认·留痕。',
  connectionTitle: '连接模型服务',
  connectionSubtitle: '填写上游接口与 API Key，探测成功后即可进入工作台。',
};

declare global {
  interface Window {
    __CLINICAL_OS_BRANDING__?: Partial<BrandingConfig>;
  }
}

function cleanOverride(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
}

/**
 * Layer 1 declarative branding resolver.
 * Priority: window.__CLINICAL_OS_BRANDING__ -> Vite env overrides -> defaults.
 */
export function getBrandingConfig(
  overrides?: Partial<BrandingConfig>,
): BrandingConfig {
  const windowOverrides =
    typeof window !== 'undefined' &&
    typeof window.__CLINICAL_OS_BRANDING__ === 'object' &&
    window.__CLINICAL_OS_BRANDING__ !== null
      ? window.__CLINICAL_OS_BRANDING__
      : undefined;

  const env = (typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env
    : {}) as Record<string, string | undefined>;

  const envOverrides: Partial<BrandingConfig> = {
    appName: env.VITE_APP_NAME,
    logoUrl: env.VITE_APP_LOGO_URL,
    logoDarkUrl: env.VITE_APP_LOGO_DARK_URL,
    welcomeTitle: env.VITE_WELCOME_TITLE,
    welcomeSubtitle: env.VITE_WELCOME_SUBTITLE,
    connectionTitle: env.VITE_CONNECTION_TITLE,
    connectionSubtitle: env.VITE_CONNECTION_SUBTITLE,
  };

  const merged: Partial<BrandingConfig> = {
    ...envOverrides,
    ...windowOverrides,
    ...overrides,
  };

  const customLogoUrl =
    typeof merged.logoUrl === 'string' && merged.logoUrl.trim().length > 0
      ? merged.logoUrl.trim()
      : undefined;
  const customLogoDarkUrl =
    typeof merged.logoDarkUrl === 'string' && merged.logoDarkUrl.trim().length > 0
      ? merged.logoDarkUrl.trim()
      : undefined;

  const resolvedLogoUrl = customLogoUrl ?? DEFAULT_BRANDING_CONFIG.logoUrl;
  const resolvedLogoDarkUrl =
    customLogoDarkUrl ?? (customLogoUrl ? undefined : DEFAULT_BRANDING_CONFIG.logoDarkUrl);

  return {
    appName: cleanOverride(merged.appName, DEFAULT_BRANDING_CONFIG.appName),
    logoUrl: resolvedLogoUrl,
    logoDarkUrl: resolvedLogoDarkUrl,
    welcomeTitle: cleanOverride(merged.welcomeTitle, DEFAULT_BRANDING_CONFIG.welcomeTitle),
    welcomeSubtitle: cleanOverride(
      merged.welcomeSubtitle,
      DEFAULT_BRANDING_CONFIG.welcomeSubtitle,
    ),
    connectionTitle: cleanOverride(
      merged.connectionTitle,
      DEFAULT_BRANDING_CONFIG.connectionTitle,
    ),
    connectionSubtitle: cleanOverride(
      merged.connectionSubtitle,
      DEFAULT_BRANDING_CONFIG.connectionSubtitle,
    ),
  };
}
