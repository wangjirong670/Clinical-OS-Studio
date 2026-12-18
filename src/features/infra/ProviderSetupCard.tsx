import { BookOpen, Sparkles } from 'lucide-react';
import type { ProviderConfig } from '../../transport/types';
import { ProviderConfigForm } from './ProviderConfigForm';
import './infra.css';

export interface ProviderSetupCardProps {
  baseUrl: string;
  providerConfig: ProviderConfig | null;
  locked?: boolean;
  onSaved?: () => Promise<void> | void;
  onOpenSourcesMounts?: () => void;
}

export function ProviderSetupCard({
  baseUrl,
  providerConfig,
  locked = false,
  onSaved,
  onOpenSourcesMounts,
}: ProviderSetupCardProps) {
  return (
    <section className="infra-setup-card" aria-label="配置模型服务">
      <div className="flex items-start gap-3">
        <div
          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
          style={{
            backgroundColor: 'var(--bg-selection)',
            color: 'var(--ink-secondary)',
          }}
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <h2 className="text-sm font-semibold" style={{ color: 'var(--ink-primary)' }}>
            配置模型服务
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed" style={{ color: 'var(--ink-secondary)' }}>
            {locked
              ? '当前尚未检测到可用模型密钥；由于机构策略锁定，请联系管理员统一配置。'
              : '后端已就绪，尚未检测到模型 API Key。填写服务地址与密钥并探测模型后，即可开始临床协作对话。'}
          </p>
        </div>
      </div>

      <ProviderConfigForm
        baseUrl={baseUrl}
        initialConfig={providerConfig}
        locked={locked}
        submitLabel="保存配置"
        onSaved={onSaved}
      />

      {onOpenSourcesMounts && (
        <div
          className="flex items-center justify-between gap-2 pt-3"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          <span className="infra-muted">可选下一步：为引文校验挂载只读指南或教材目录</span>
          <button
            type="button"
            className="infra-btn infra-btn--secondary"
            onClick={onOpenSourcesMounts}
          >
            <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
            挂载只读资料目录（指南/教材）
          </button>
        </div>
      )}
    </section>
  );
}
