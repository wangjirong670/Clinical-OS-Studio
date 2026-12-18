import { AlertTriangle, RefreshCw, Terminal, WifiOff } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { getBrandingConfig } from '../../config/branding';
import { DEFAULT_BASE_URL, isInsecureRemoteHttp } from '../../config/connection';
import type { ManagedBackendStatus } from '../../desktop/bridge';
import type { ProviderConfig } from '../../transport/types';
import { ProviderSetupCard } from '../infra/ProviderSetupCard';
import type { ConnectionErrorInfo } from './useWorkspaceController';

export interface ConnectionCardProps {
  baseUrl: string;
  errorInfo: ConnectionErrorInfo | null;
  connecting?: boolean;
  onReconnect: (nextUrl: string) => void;
  isDesktop?: boolean;
  managedBackend?: ManagedBackendStatus | null;
  onRestartLocalBackend?: () => Promise<unknown> | void;
  onUseManagedBackend?: () => Promise<unknown> | void;
  /** When backend is online but non-mock provider has no API key configured. */
  showProviderSetup?: boolean;
  providerConfig?: ProviderConfig | null;
  providerConfigLocked?: boolean;
  onProviderSaved?: () => Promise<void> | void;
  onOpenSourcesMounts?: () => void;
}

export function ConnectionCard({
  baseUrl,
  errorInfo,
  connecting = false,
  onReconnect,
  isDesktop = false,
  managedBackend = null,
  onRestartLocalBackend,
  onUseManagedBackend,
  showProviderSetup = false,
  providerConfig = null,
  providerConfigLocked = false,
  onProviderSaved,
  onOpenSourcesMounts,
}: ConnectionCardProps) {
  const [draftUrl, setDraftUrl] = useState(baseUrl);
  const [restartingLocal, setRestartingLocal] = useState(false);
  const branding = getBrandingConfig();

  useEffect(() => {
    setDraftUrl(baseUrl);
  }, [baseUrl]);

  if (showProviderSetup) {
    return (
      <main
        className="flex min-h-full items-center justify-center px-6 py-12"
        style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-primary)' }}
      >
        <ProviderSetupCard
          baseUrl={baseUrl}
          providerConfig={providerConfig}
          locked={providerConfigLocked}
          onSaved={onProviderSaved}
          onOpenSourcesMounts={onOpenSourcesMounts}
        />
      </main>
    );
  }

  const insecureHttp = isInsecureRemoteHttp(draftUrl);
  const managedError = isDesktop && managedBackend?.error ? managedBackend.error : null;
  const title = errorInfo?.isIncompatible
    ? '后端接口版本不兼容'
    : managedError
      ? '本机托管服务启动失败'
      : branding.connectionTitle;

  const handleRestartLocal = async () => {
    if (!onRestartLocalBackend || restartingLocal) return;
    setRestartingLocal(true);
    try {
      await onRestartLocalBackend();
    } finally {
      setRestartingLocal(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onReconnect(draftUrl || DEFAULT_BASE_URL);
  };

  return (
    <main
      className="flex min-h-full items-center justify-center px-6 py-12"
      style={{ backgroundColor: 'var(--bg-canvas)', color: 'var(--ink-primary)' }}
    >
      <section
        aria-label="后端服务连接"
        className="w-full max-w-[460px] p-7"
        style={{
          backgroundColor: 'var(--bg-elevated)',
          border: '1px solid var(--border-hairline)',
          borderRadius: 'var(--radius-lg)',
          boxShadow: 'var(--shadow-composer)',
        }}
      >
        <div className="mb-5 flex items-start gap-3">
          <div
            className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
            style={{
              backgroundColor: errorInfo?.isIncompatible
                ? 'var(--color-fail-bg)'
                : 'var(--bg-selection)',
              color: errorInfo?.isIncompatible
                ? 'var(--color-fail)'
                : 'var(--ink-secondary)',
            }}
          >
            <WifiOff className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <p className="text-xs tracking-wide" style={{ color: 'var(--ink-muted)' }}>
              {branding.appName}
            </p>
            <h1 className="text-lg font-medium">{title}</h1>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
              {managedError
                ? '可重试启动本机服务，或直接输入远程核心服务地址连接。'
                : errorInfo?.message ?? branding.connectionSubtitle}
            </p>
          </div>
        </div>

        {isDesktop && onRestartLocalBackend && (
          <div
            className="mb-4 flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
            style={{
              backgroundColor: managedError ? 'var(--color-fail-bg)' : 'var(--bg-surface)',
              border: `1px solid ${managedError ? 'var(--color-fail-border)' : 'var(--border-subtle)'}`,
              borderRadius: 'var(--radius-sm)',
              color: managedError ? 'var(--color-fail)' : 'var(--ink-secondary)',
            }}
          >
            <span className="min-w-0 flex-1 leading-relaxed">
              {managedError
                ? `原因：${managedError}`
                : managedBackend?.url
                  ? `本机托管服务已就绪（${managedBackend.url}）`
                  : '桌面端默认自动托管本机服务，也可直接填写远程服务地址。'}
            </span>
            <button
              type="button"
              disabled={restartingLocal || connecting}
              onClick={() => void handleRestartLocal()}
              className="inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium transition-opacity disabled:opacity-50"
              style={{
                backgroundColor: 'var(--bg-elevated)',
                border: '1px solid var(--border-hairline)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--ink-primary)',
              }}
            >
              <RefreshCw
                className={`h-3 w-3 ${restartingLocal ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {restartingLocal ? '正在启动…' : '重试启动本机服务'}
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="connection-base-url"
              className="block text-xs font-medium"
              style={{ color: 'var(--ink-secondary)' }}
            >
              服务地址
            </label>
            <input
              id="connection-base-url"
              type="url"
              value={draftUrl}
              onChange={(e) => setDraftUrl(e.target.value)}
              placeholder={DEFAULT_BASE_URL}
              className="w-full px-3 py-2 text-sm outline-none transition-colors"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-hairline)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--ink-primary)',
                fontFamily: 'var(--font-mono)',
              }}
            />
          </div>

          {insecureHttp && (
            <div
              role="alert"
              className="flex items-start gap-2.5 px-3 py-2.5 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--color-unverified-bg)',
                border: '1px solid var(--color-unverified-border)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--color-unverified)',
              }}
            >
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                安全提醒：当前填写了非本机明文 http:// 地址，临床病历与模型密钥
                在网络传输中可能暴露，建议改用 https:// 或仅限受信任内网。
              </span>
            </div>
          )}

          <div className="flex items-center gap-2.5">
            <button
              type="submit"
              disabled={connecting}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium transition-opacity disabled:opacity-50"
              style={{
                backgroundColor: 'var(--ink-primary)',
                color: 'var(--bg-elevated)',
                borderRadius: 'var(--radius-sm)',
              }}
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${connecting ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {connecting ? '正在连接…' : '重新连接'}
            </button>

            {isDesktop && onUseManagedBackend && managedBackend?.url && draftUrl.trim() !== managedBackend.url ? (
              <button
                type="button"
                onClick={() => {
                  setDraftUrl(managedBackend.url ?? DEFAULT_BASE_URL);
                  void onUseManagedBackend();
                }}
                className="px-3 py-2 text-xs transition-colors"
                style={{
                  color: 'var(--ink-secondary)',
                  borderRadius: 'var(--radius-sm)',
                }}
              >
                恢复本机托管服务
              </button>
            ) : !isDesktop && draftUrl.trim() !== DEFAULT_BASE_URL ? (
              <button
                type="button"
                onClick={() => {
                  setDraftUrl(DEFAULT_BASE_URL);
                  onReconnect(DEFAULT_BASE_URL);
                }}
                className="px-3 py-2 text-xs transition-colors"
                style={{
                  color: 'var(--ink-secondary)',
                  borderRadius: 'var(--radius-sm)',
                }}
              >
                恢复本机默认
              </button>
            ) : null}
          </div>
        </form>

        <div
          className="mt-6 space-y-2 pt-4"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          <div
            className="flex items-center gap-1.5 text-xs"
            style={{ color: 'var(--ink-muted)' }}
          >
            <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>本机启动提示</span>
          </div>
          <pre
            className="overflow-x-auto px-3 py-2 text-xs"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 'var(--radius-sm)',
              color: 'var(--ink-secondary)',
              fontFamily: 'var(--font-mono)',
            }}
          >
            clinical-os serve --port 3000
          </pre>
        </div>
      </section>
    </main>
  );
}
