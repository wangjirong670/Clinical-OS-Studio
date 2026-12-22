import {
  Activity,
  AlertTriangle,
  Cpu,
  Globe,
  KeyRound,
  Lock,
  Palette,
  Plug,
  Plus,
  RefreshCw,
  UserCog,
  X,
} from 'lucide-react';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { getBrandingConfig } from '../../config/branding';
import {
  getStoredBaseUrlOverride,
  DEFAULT_BASE_URL,
  isInsecureRemoteHttp,
} from '../../config/connection';
import type { ManagedBackendStatus } from '../../desktop/bridge';
import {
  getLocalDensity,
  getPolicyConfig,
  setLocalDensity,
  type UiDensity,
} from '../../config/policy';
import {
  getAccentPreference,
  getThemePreference,
  setAccentPreference,
  setThemePreference,
  type AccentPreference,
  type ThemePreference,
} from '../../config/theme';
import type {
  McpDiagnosticItem,
  McpServerSummary,
  McpSummary,
  ProviderConfig,
  ProviderProfileView,
} from '../../transport/types';
import { ClinicianPrefsPanel } from './ClinicianPrefsModal';
import { DoctorPanel } from './DoctorModal';
import { McpPanel } from './McpModal';
import {
  formatKeySourceSummary,
  formatProviderKindLabel,
  getProfileLabel,
  ProviderProfilesSection,
} from './ProviderProfilesSection';
import './infra.css';
import './provider-settings.css';

export type SettingsTab =
  | 'provider'
  | 'connection'
  | 'appearance'
  | 'clinician'
  | 'mcp'
  | 'doctor';

export interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  baseUrl: string;
  providerConfig: ProviderConfig | null;
  providerProfiles?: ProviderProfileView[];
  activeProfileId?: string | null;
  compactProfileId?: string | null;
  initialEditProfileId?: string | null;
  onClearInitialEditProfile?: () => void;
  onSwitchProfile?: (
    profileId: string,
  ) => Promise<{ ok: boolean; error?: string; code?: string }>;
  caseId?: string | null;
  branch?: string | null;
  sessionId?: string | null;
  mcpServers?: McpServerSummary[];
  mcpDiagnostics?: McpDiagnosticItem[];
  isDesktop?: boolean;
  managedBackend?: ManagedBackendStatus | null;
  usingManagedBackend?: boolean;
  onUseManagedBackend?: () => Promise<unknown> | void;
  onRestartLocalBackend?: () => Promise<unknown> | void;
  onReconnect: (nextUrl: string) => void;
  onProviderSaved?: () => Promise<void> | void;
  onMcpReloaded?: (summary: McpSummary) => void;
  onClose: () => void;
}

const THEME_OPTIONS: Array<{ value: ThemePreference; label: string }> = [
  { value: 'light', label: '浅色素纸' },
  { value: 'dark', label: '暗夜阅读室' },
  { value: 'system', label: '跟随系统' },
];

const DENSITY_OPTIONS: Array<{ value: UiDensity; label: string }> = [
  { value: 'comfortable', label: '舒适' },
  { value: 'compact', label: '紧凑' },
];

const ACCENT_OPTIONS: Array<{
  value: AccentPreference;
  label: string;
  swatchBackground: string;
  desc: string;
}> = [
  {
    value: 'auto',
    label: '随主题默认',
    swatchBackground: 'linear-gradient(135deg, var(--swatch-blue) 50%, var(--swatch-gold) 50%)',
    desc: '浅色素纸配晴空雾蓝，暗夜阅读室配哑光鎏金',
  },
  {
    value: 'blue',
    label: '晴空雾蓝',
    swatchBackground: 'var(--swatch-blue)',
    desc: '克制蓝墨色调，浅色与暗色均清晰沉静',
  },
  {
    value: 'gold',
    label: '哑光鎏金',
    swatchBackground: 'var(--swatch-gold)',
    desc: '低眩光香槟鎏金，避开临床黄灯语义区',
  },
  {
    value: 'slate',
    label: '黛青石板',
    swatchBackground: 'var(--swatch-slate)',
    desc: '偏冷青墨色，适合长时间读片与审阅',
  },
  {
    value: 'plum',
    label: '烟雾梅紫',
    swatchBackground: 'var(--swatch-plum)',
    desc: '柔和灰紫色调，温润不刺眼',
  },
  {
    value: 'neutral',
    label: '纯净墨色',
    swatchBackground: 'var(--swatch-neutral)',
    desc: '回归纯中性黑白灰素纸风格',
  },
];

interface SettingsNavItem {
  id: SettingsTab;
  label: string;
  title: string;
  desc: string;
  icon: ReactNode;
}

const SETTINGS_NAV_ITEMS: SettingsNavItem[] = [
  {
    id: 'provider',
    label: '模型服务',
    title: '模型服务',
    desc: '配置上游模型接口、API Key，探测可用模型与上下文窗口。',
    icon: <Cpu className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
  {
    id: 'connection',
    label: '服务地址',
    title: '服务地址',
    desc: '指定本机或内网临床核心服务（clinical-os serve）连接端点。',
    icon: <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
  {
    id: 'appearance',
    label: '外观',
    title: '外观与密度',
    desc: '切换素纸浅色/暗夜阅读室主题、界面排版密度，并查看当前机构白标策略。',
    icon: <Palette className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
  {
    id: 'clinician',
    label: '个人偏好',
    title: '个人临床偏好',
    desc: '自由 Markdown，仅用于个人书写风格与协作习惯。',
    icon: <UserCog className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
  {
    id: 'mcp',
    label: 'MCP 工具',
    title: '外部只读工具（MCP）',
    desc: '查看或重载已接入的只读外部工具；输出仅作观察参考，不可替代绿灯核验。',
    icon: <Plug className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
  {
    id: 'doctor',
    label: '系统自检',
    title: '系统自检',
    desc: '对模型连通性、真源挂载、插件、个人偏好与病例目录做 5 区只读体检。',
    icon: <Activity className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />,
  },
];

export function SettingsModal({
  open,
  initialTab = 'provider',
  baseUrl,
  providerConfig,
  providerProfiles = [],
  activeProfileId = null,
  compactProfileId = null,
  initialEditProfileId = null,
  onClearInitialEditProfile,
  onSwitchProfile,
  caseId,
  branch,
  sessionId,
  mcpServers = [],
  mcpDiagnostics = [],
  isDesktop = false,
  managedBackend = null,
  usingManagedBackend = false,
  onUseManagedBackend,
  onRestartLocalBackend,
  onReconnect,
  onProviderSaved,
  onMcpReloaded,
  onClose,
}: SettingsModalProps) {
  const branding = getBrandingConfig();
  const policy = getPolicyConfig();

  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [draftUrl, setDraftUrl] = useState(baseUrl);
  const [themePref, setThemePref] = useState<ThemePreference>(() => getThemePreference());
  const [accentPref, setAccentPref] = useState<AccentPreference>(() => getAccentPreference());
  const [density, setDensity] = useState<UiDensity>(() => getLocalDensity() ?? policy.density);
  const [restartingLocal, setRestartingLocal] = useState(false);
  const [saveCurrentNonce, setSaveCurrentNonce] = useState(0);

  useEffect(() => {
    setDraftUrl(baseUrl);
  }, [baseUrl]);

  useEffect(() => {
    if (!open) {
      setSaveCurrentNonce(0);
      return;
    }
    setActiveTab(initialEditProfileId ? 'provider' : initialTab);
    setThemePref(getThemePreference());
    setAccentPref(getAccentPreference());
    setDensity(getLocalDensity() ?? getPolicyConfig().density);
  }, [open, initialTab, initialEditProfileId]);

  useEffect(() => {
    if (activeTab !== 'provider' && saveCurrentNonce !== 0) {
      setSaveCurrentNonce(0);
    }
  }, [activeTab, saveCurrentNonce]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const insecureHttp = isInsecureRemoteHttp(draftUrl);
  const hasStoredOverride = isDesktop && Boolean(getStoredBaseUrlOverride());

  const handleRestartLocal = async () => {
    if (!onRestartLocalBackend || restartingLocal) return;
    setRestartingLocal(true);
    try {
      await onRestartLocalBackend();
    } finally {
      setRestartingLocal(false);
    }
  };

  const handleThemeChange = (next: ThemePreference) => {
    setThemePreference(next);
    setThemePref(next);
  };

  const handleAccentChange = (next: AccentPreference) => {
    setAccentPreference(next);
    setAccentPref(next);
  };

  const handleDensityChange = (next: UiDensity) => {
    setLocalDensity(next);
    setDensity(next);
  };

  const handleReconnectSubmit = (e: FormEvent) => {
    e.preventDefault();
    onReconnect(draftUrl || DEFAULT_BASE_URL);
  };

  const lockedItems = [
    policy.lockProviderConfig ? '模型服务配置' : null,
    policy.lockSourceMounts ? '知识库挂载' : null,
    policy.lockMcpReload ? 'MCP 重载' : null,
  ].filter((x): x is string => Boolean(x));

  const currentNav: SettingsNavItem =
    SETTINGS_NAV_ITEMS.find((item) => item.id === activeTab) ?? {
      id: 'provider',
      label: '模型服务',
      title: '模型服务',
      desc: '配置上游模型接口、API Key，探测可用模型与上下文窗口。',
      icon: null,
    };

  return (
    <div
      className="infra-scrim"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        className="infra-settings-dialog"
      >
        <header className="infra-dialog-header">
          <div className="infra-dialog-title-group">
            <h2 className="infra-dialog-title">设置</h2>
            <p className="infra-dialog-subtitle">{branding.appName}</p>
          </div>
          <button
            type="button"
            className="infra-icon-btn"
            aria-label="关闭设置"
            onClick={onClose}
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="infra-settings-layout">
          <nav
            role="tablist"
            aria-label="设置分类"
            aria-orientation="vertical"
            className="infra-settings-nav"
          >
            {SETTINGS_NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={activeTab === item.id}
                className="infra-settings-nav-btn"
                onClick={() => setActiveTab(item.id)}
              >
                {item.icon}
                <span>{item.label}</span>
              </button>
            ))}
          </nav>

          <div
            role="tabpanel"
            aria-label={currentNav.title}
            className="infra-settings-content"
          >
            <div className="infra-settings-page-header">
              <h3 className="infra-settings-page-title">{currentNav.title}</h3>
              <p className="infra-settings-page-desc">{currentNav.desc}</p>
            </div>

            {activeTab === 'provider' && (() => {
              const resolvedActiveId = activeProfileId ?? providerConfig?.active_profile_id ?? null;
              const matchedActiveProfile = resolvedActiveId
                ? providerProfiles.find((p) => p.id === resolvedActiveId) ?? null
                : null;
              const canSaveCurrentAsProfile =
                !policy.lockProviderConfig && Boolean(providerConfig) && !matchedActiveProfile;

              return (
                <>
                  <section
                    className="infra-section provider-active-card"
                    aria-label="当前生效模型"
                  >
                    <div className="provider-active-card-head">
                      <div className="provider-active-title-row">
                        <h4 className="infra-section-title">当前生效模型</h4>
                        {matchedActiveProfile ? (
                          <span className="infra-chip">
                            已关联档案：{getProfileLabel(matchedActiveProfile)}
                          </span>
                        ) : (
                          <span className="infra-chip">未关联档案（环境变量/启动参数）</span>
                        )}
                      </div>
                      {canSaveCurrentAsProfile && (
                        <button
                          type="button"
                          className="infra-btn infra-btn--secondary"
                          onClick={() => setSaveCurrentNonce((n) => n + 1)}
                        >
                          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                          另存为模型档案
                        </button>
                      )}
                    </div>

                    {providerConfig ? (
                      <div className="provider-active-meta">
                        <span className="provider-active-key">接口协议</span>
                        <span className="provider-active-value">
                          {formatProviderKindLabel(providerConfig.provider)}
                        </span>
                        <span className="provider-active-key">模型标识</span>
                        <span className="provider-active-value infra-mono">
                          {providerConfig.model || '未设置'}
                        </span>
                        <span className="provider-active-key">服务地址</span>
                        <span className="provider-active-value infra-mono">
                          {providerConfig.base_url || '—'}
                        </span>
                        <span className="provider-active-key">密钥来源</span>
                        <span className="provider-active-value flex flex-wrap items-center gap-1.5">
                          <span className="infra-chip">
                            <KeyRound className="h-3 w-3" aria-hidden="true" />
                            {formatKeySourceSummary(providerConfig)}
                          </span>
                        </span>
                        <span className="provider-active-key">窗口与压缩</span>
                        <span className="provider-active-value">
                          {providerConfig.context_window_tokens
                            ? `窗口 ${Math.round(providerConfig.context_window_tokens / 1000)}k`
                            : '窗口自动'}
                          {` · 自动压缩 ${providerConfig.auto_compact_percent}%`}
                        </span>
                      </div>
                    ) : (
                      <p className="infra-muted">尚未读取到当前模型配置。</p>
                    )}
                  </section>

                  <ProviderProfilesSection
                    baseUrl={baseUrl}
                    profiles={providerProfiles}
                    activeProfileId={resolvedActiveId}
                    compactProfileId={compactProfileId}
                    currentConfig={providerConfig}
                    locked={policy.lockProviderConfig}
                    initialEditProfileId={initialEditProfileId}
                    onClearInitialEdit={onClearInitialEditProfile}
                    createFromConfigNonce={saveCurrentNonce}
                    onProfilesChanged={onProviderSaved}
                    onSwitchProfile={onSwitchProfile}
                  />
                </>
              );
            })()}

            {activeTab === 'connection' && (
              <>
                {isDesktop && (
                  <section className="infra-section" aria-label="本机托管服务状态">
                    <div className="infra-section-header">
                      <h4 className="infra-section-title">本机托管服务</h4>
                      <span className="infra-chip">
                        {managedBackend?.error
                          ? '启动失败'
                          : managedBackend?.url
                            ? usingManagedBackend
                              ? '当前使用中'
                              : '运行中'
                            : '未就绪'}
                      </span>
                    </div>
                    <div className="infra-kv-grid">
                      <span className="infra-kv-key">动态端口端点</span>
                      <span className="infra-kv-value infra-mono">
                        {managedBackend?.url ?? '—'}
                      </span>
                      <span className="infra-kv-key">进程编号（PID）</span>
                      <span className="infra-kv-value infra-mono">
                        {managedBackend?.pid ?? '—'}
                      </span>
                    </div>
                    {managedBackend?.error && (
                      <div className="infra-banner infra-banner--error" role="alert">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>启动失败：{managedBackend.error}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {onUseManagedBackend && (!usingManagedBackend || hasStoredOverride) && (
                        <button
                          type="button"
                          className="infra-btn infra-btn--secondary"
                          onClick={() => void onUseManagedBackend()}
                        >
                          恢复本机托管服务
                        </button>
                      )}
                      {onRestartLocalBackend && (
                        <button
                          type="button"
                          className="infra-btn infra-btn--secondary"
                          disabled={restartingLocal}
                          onClick={() => void handleRestartLocal()}
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${restartingLocal ? 'animate-spin' : ''}`}
                            aria-hidden="true"
                          />
                          {restartingLocal ? '重启中…' : '重启本机服务'}
                        </button>
                      )}
                    </div>
                  </section>
                )}

                <section className="infra-section" aria-label="远程服务地址设置">
                  <form onSubmit={handleReconnectSubmit} className="flex flex-col gap-3">
                    <div className="infra-field">
                      <label htmlFor="settings-base-url" className="infra-label">
                        后端服务地址
                      </label>
                      <input
                        id="settings-base-url"
                        type="url"
                        className="infra-input infra-input--mono"
                        value={draftUrl}
                        onChange={(e) => setDraftUrl(e.target.value)}
                        placeholder={DEFAULT_BASE_URL}
                      />
                    </div>

                    {insecureHttp && (
                      <div className="infra-banner infra-banner--warn" role="alert">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          非本机明文 http:// 地址存在传输暴露风险，建议使用 https:// 或受信任内网。
                        </span>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2">
                      {!isDesktop && draftUrl.trim() !== DEFAULT_BASE_URL ? (
                        <button
                          type="button"
                          className="infra-btn infra-btn--ghost"
                          onClick={() => {
                            setDraftUrl(DEFAULT_BASE_URL);
                            onReconnect(DEFAULT_BASE_URL);
                          }}
                        >
                          恢复本机默认
                        </button>
                      ) : (
                        <span />
                      )}
                      <button type="submit" className="infra-btn infra-btn--primary">
                        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                        重新连接
                      </button>
                    </div>
                  </form>
                </section>
              </>
            )}

            {activeTab === 'appearance' && (
              <>
                <section className="infra-section" aria-label="外观与排版设置">
                  <div className="infra-list-row">
                    <span className="infra-label">主题外观</span>
                    <div className="infra-seg-group" role="group" aria-label="主题外观">
                      {THEME_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className="infra-seg-btn"
                          aria-pressed={themePref === opt.value}
                          onClick={() => handleThemeChange(opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="infra-field">
                    <span className="infra-label">界面强调色</span>
                    <div className="infra-accent-grid" role="group" aria-label="界面强调色">
                      {ACCENT_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className="infra-accent-chip"
                          aria-pressed={accentPref === opt.value}
                          title={opt.desc}
                          onClick={() => handleAccentChange(opt.value)}
                        >
                          <span
                            className="infra-accent-swatch"
                            style={{ background: opt.swatchBackground }}
                            aria-hidden="true"
                          />
                          <span>{opt.label}</span>
                        </button>
                      ))}
                    </div>
                    <p className="infra-muted">
                      {ACCENT_OPTIONS.find((o) => o.value === accentPref)?.desc}（仅点缀用户气泡、思考胶囊与主操作，绝不干扰临床红黄绿三灯）
                    </p>
                  </div>
                  <div className="infra-list-row">
                    <span className="infra-label">界面密度</span>
                    <div className="infra-seg-group" role="group" aria-label="界面密度">
                      {DENSITY_OPTIONS.map((opt) => (
                        <button
                          key={opt.value}
                          type="button"
                          className="infra-seg-btn"
                          aria-pressed={density === opt.value}
                          onClick={() => handleDensityChange(opt.value)}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="infra-section-desc">
                    {density === 'compact'
                      ? '紧凑模式：收窄侧栏并收紧对话轮距、行高、输入坞与抽屉留白，同屏浏览更多病历信息。'
                      : '舒适模式：大留白素纸排版与宽松行距，适合长时间门诊阅读与审阅。'}
                  </p>
                </section>

                <section className="infra-section" aria-label="白标与机构策略摘要">
                  <div className="infra-section-header">
                    <h4 className="infra-section-title">机构白标与策略摘要</h4>
                    {lockedItems.length > 0 && (
                      <span className="infra-chip">
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        受策略托管
                      </span>
                    )}
                  </div>
                  <div className="infra-kv-grid">
                    <span className="infra-kv-key">应用名称</span>
                    <span className="infra-kv-value">{branding.appName}</span>
                    <span className="infra-kv-key">默认密度</span>
                    <span className="infra-kv-value">
                      {policy.density === 'compact' ? '紧凑' : '舒适'}
                    </span>
                    <span className="infra-kv-key">受控锁定项</span>
                    <span className="infra-kv-value">
                      {lockedItems.length > 0 ? lockedItems.join('、') : '无（全部开放个人配置）'}
                    </span>
                    <span className="infra-kv-key">快捷技能芯片</span>
                    <span className="infra-kv-value">{policy.composerSkillChips.length} 项</span>
                    <span className="infra-kv-key">专科卡片槽位</span>
                    <span className="infra-kv-value">{policy.drawerSpecialtyCards.length} 项</span>
                  </div>
                </section>
              </>
            )}

            {activeTab === 'clinician' && (
              <ClinicianPrefsPanel
                active={open && activeTab === 'clinician'}
                baseUrl={baseUrl}
                caseId={caseId}
                branch={branch}
                sessionId={sessionId}
              />
            )}

            {activeTab === 'mcp' && (
              <McpPanel
                baseUrl={baseUrl}
                servers={mcpServers}
                diagnostics={mcpDiagnostics}
                locked={policy.lockMcpReload}
                onReloaded={onMcpReloaded}
              />
            )}

            {activeTab === 'doctor' && (
              <DoctorPanel
                active={open && activeTab === 'doctor'}
                baseUrl={baseUrl}
                caseId={caseId}
                branch={branch}
                sessionId={sessionId}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
