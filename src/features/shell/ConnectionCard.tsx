import { AlertTriangle, Download, ExternalLink, FolderOpen, RefreshCw, ShieldCheck, Terminal, WifiOff } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { getBrandingConfig } from '../../config/branding';
import { DEFAULT_BASE_URL, isInsecureRemoteHttp } from '../../config/connection';
import {
  CORE_LICENSE_URL,
  CORE_RELEASE_VERSION,
  CORE_REPO_URL,
  type ManagedBackendStatus,
} from '../../desktop/bridge';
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
  onInstallLocalBackend?: () => Promise<ManagedBackendStatus | null> | void;
  onSelectLocalBackendBinary?: () => Promise<ManagedBackendStatus | null> | void;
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
  onInstallLocalBackend,
  onSelectLocalBackendBinary,
  onUseManagedBackend,
  showProviderSetup = false,
  providerConfig = null,
  providerConfigLocked = false,
  onProviderSaved,
  onOpenSourcesMounts,
}: ConnectionCardProps) {
  const [draftUrl, setDraftUrl] = useState(baseUrl);
  const [restartingLocal, setRestartingLocal] = useState(false);
  const [installingCore, setInstallingCore] = useState(false);
  const [pickingLocalBin, setPickingLocalBin] = useState(false);
  const [installError, setInstallError] = useState<string | null>(null);
  const [consentDismissed, setConsentDismissed] = useState(false);
  const branding = getBrandingConfig();

  useEffect(() => {
    setDraftUrl(baseUrl);
  }, [baseUrl]);

  const isCoreMissing = Boolean(
    isDesktop &&
      onInstallLocalBackend &&
      managedBackend &&
      !managedBackend.managed &&
      !managedBackend.url &&
      !managedBackend.bin_path &&
      managedBackend.error,
  );
  const showConsentModal =
    (isCoreMissing || (Boolean(errorInfo?.isIncompatible) && isDesktop && Boolean(onInstallLocalBackend))) &&
    !consentDismissed;

  const handleInstallCore = async () => {
    if (!onInstallLocalBackend || installingCore) return;
    setInstallingCore(true);
    setInstallError(null);
    try {
      const result = await onInstallLocalBackend();
      if (result && !result.url) {
        setInstallError(result.error || '下载或启动核心失败，请检查网络后重试。');
      }
    } finally {
      setInstallingCore(false);
    }
  };

  const handlePickLocalBin = async () => {
    if (!onSelectLocalBackendBinary || pickingLocalBin) return;
    setPickingLocalBin(true);
    setInstallError(null);
    try {
      const result = await onSelectLocalBackendBinary();
      if (result && !result.url) {
        setInstallError(result.error || '所选文件未能正常启动核心服务。');
      }
    } finally {
      setPickingLocalBin(false);
    }
  };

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
    ? `核心版本不兼容（需要 Clinical-OS ${CORE_RELEASE_VERSION}+）`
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
            {(isCoreMissing || (errorInfo?.isIncompatible && isDesktop && onInstallLocalBackend)) && (
              <button
                type="button"
                disabled={installingCore}
                onClick={() => setConsentDismissed(false)}
                className="inline-flex shrink-0 items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium transition-opacity disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--ink-primary)',
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--bg-elevated)',
                }}
              >
                <Download className="h-3 w-3" aria-hidden="true" />
                {errorInfo?.isIncompatible
                  ? `下载并升级至 ${CORE_RELEASE_VERSION}（AGPL-3.0）`
                  : '下载官方核心（AGPL-3.0）'}
              </button>
            )}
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

      {showConsentModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="首次运行：下载 Clinical-OS 核心引擎"
          className="fixed inset-0 z-50 flex items-center justify-center px-4 py-6"
          style={{ backgroundColor: 'var(--bg-overlay, var(--bg-canvas))' }}
        >
          <div
            className="w-full max-w-[480px] p-6"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-hairline)',
              borderRadius: 'var(--radius-lg)',
              boxShadow: 'var(--shadow-composer)',
              color: 'var(--ink-primary)',
            }}
          >
            <div className="mb-4 flex items-start gap-3">
              <div
                className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full"
                style={{
                  backgroundColor: 'var(--bg-selection)',
                  color: 'var(--ink-primary)',
                }}
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-1">
                <p className="text-xs tracking-wide" style={{ color: 'var(--ink-muted)' }}>
                  {branding.appName} · 首次运行引导
                </p>
                <h2 className="text-base font-medium">
                  下载 Clinical-OS 核心引擎（{CORE_RELEASE_VERSION}）
                </h2>
                <p className="text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
                  {branding.appName}（Apache-2.0）默认不捆绑后端核心二进制。确认同意后，将从官方
                  GitHub Release 下载对应平台的 {CORE_RELEASE_VERSION} 核心并校验 SHA-256，安装到本机
                  <code className="mx-1" style={{ fontFamily: 'var(--font-mono)' }}>
                    ~/.clinical-os/bin/
                  </code>
                  后自动启动。
                </p>
              </div>
            </div>

            <div
              className="mb-4 space-y-2 p-3.5 text-xs leading-relaxed"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
                borderRadius: 'var(--radius-sm)',
                color: 'var(--ink-secondary)',
              }}
            >
              <p className="font-medium" style={{ color: 'var(--ink-primary)' }}>
                核心运行时开源协议提示（AGPL-3.0-only）
              </p>
              <p>
                即将下载的 <strong>Clinical-OS Core</strong> 独立采用{' '}
                <strong>GNU Affero General Public License v3.0 only（AGPL-3.0-only）</strong>
                开源：个人/研究本地使用免费；若对其进行修改或作为网络服务对外提供交互，须遵守
                AGPL-3.0 开源义务或另行取得维护者商业授权。
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-0.5">
                <a
                  href={CORE_LICENSE_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 underline"
                  style={{ color: 'var(--ink-primary)' }}
                >
                  查看 AGPL-3.0 全文
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
                <a
                  href={CORE_REPO_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 underline"
                  style={{ color: 'var(--ink-primary)' }}
                >
                  官方核心仓库
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            </div>

            {installError && (
              <p
                role="alert"
                className="mb-4 px-3 py-2 text-xs leading-relaxed"
                style={{
                  backgroundColor: 'var(--color-fail-bg)',
                  border: '1px solid var(--color-fail-border)',
                  borderRadius: 'var(--radius-sm)',
                  color: 'var(--color-fail)',
                }}
              >
                {installError}
              </p>
            )}

            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                disabled={installingCore || pickingLocalBin}
                onClick={() => void handleInstallCore()}
                className="inline-flex w-full items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium transition-opacity disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--ink-primary)',
                  color: 'var(--bg-elevated)',
                  borderRadius: 'var(--radius-sm)',
                }}
              >
                {installingCore ? (
                  <RefreshCw className="h-4 w-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Download className="h-4 w-4" aria-hidden="true" />
                )}
                {installingCore
                  ? `正在下载并校验 ${CORE_RELEASE_VERSION} 核心…`
                  : `同意 AGPL-3.0 并自动下载核心（${CORE_RELEASE_VERSION}）`}
              </button>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                {onSelectLocalBackendBinary && (
                  <button
                    type="button"
                    disabled={installingCore || pickingLocalBin}
                    onClick={() => void handlePickLocalBin()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 transition-opacity disabled:opacity-50"
                    style={{ color: 'var(--ink-secondary)' }}
                  >
                    <FolderOpen className="h-3.5 w-3.5" aria-hidden="true" />
                    {pickingLocalBin ? '正在启动所选文件…' : '选择本机已有 clinical-os 文件'}
                  </button>
                )}
                <button
                  type="button"
                  disabled={installingCore}
                  onClick={() => setConsentDismissed(true)}
                  className="ml-auto px-2.5 py-1.5 transition-opacity disabled:opacity-50"
                  style={{ color: 'var(--ink-muted)' }}
                >
                  连接远程服务地址
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
