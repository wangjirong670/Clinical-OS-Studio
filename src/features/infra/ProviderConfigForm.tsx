import { AlertTriangle, Check, Lock, RefreshCw, Sparkles } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { probeProviderModels, updateProviderConfig } from '../../transport/system';
import type {
  ModelMetadata,
  ProviderConfig,
  ProviderKind,
  ReasoningEffort,
} from '../../transport/types';

export interface ProviderConfigFormProps {
  baseUrl: string;
  initialConfig: ProviderConfig | null;
  locked?: boolean;
  submitLabel?: string;
  onSaved?: (config?: ProviderConfig) => Promise<void> | void;
}

const PROVIDER_OPTIONS: Array<{ value: ProviderKind; label: string; hint: string }> = [
  { value: 'openai-chat', label: 'OpenAI 兼容对话', hint: 'DeepSeek / Qwen / OpenAI Chat Completions' },
  { value: 'openai-responses', label: 'OpenAI Responses', hint: 'OpenAI Responses 接口' },
  { value: 'anthropic-messages', label: 'Anthropic Messages', hint: 'Claude 系列原生接口' },
  { value: 'mock', label: '本地演示模式（Mock）', hint: '无需密钥，仅用于界面体验与演练' },
];

const REASONING_EFFORT_OPTIONS: Array<{ value: '' | ReasoningEffort; label: string }> = [
  { value: '', label: '默认（跟随上游模型）' },
  { value: 'off', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
];

function normalizeReasoningEffort(raw?: string | null): ReasoningEffort | null {
  if (raw === 'off' || raw === 'low' || raw === 'medium' || raw === 'high') {
    return raw;
  }
  return null;
}

function normalizeProviderKind(raw?: string | null): ProviderKind {
  if (
    raw === 'openai-chat' ||
    raw === 'openai-responses' ||
    raw === 'anthropic-messages' ||
    raw === 'mock'
  ) {
    return raw;
  }
  return 'openai-chat';
}

function defaultBaseUrlForProvider(provider: ProviderKind): string {
  switch (provider) {
    case 'anthropic-messages':
      return 'https://api.anthropic.com';
    case 'mock':
      return 'http://127.0.0.1:3000';
    case 'openai-chat':
    case 'openai-responses':
    default:
      return 'https://api.openai.com/v1';
  }
}

export function ProviderConfigForm({
  baseUrl,
  initialConfig,
  locked = false,
  submitLabel = '保存配置',
  onSaved,
}: ProviderConfigFormProps) {
  const [provider, setProvider] = useState<ProviderKind>(() =>
    normalizeProviderKind(initialConfig?.provider),
  );
  const [serviceBaseUrl, setServiceBaseUrl] = useState<string>(
    () => initialConfig?.base_url || defaultBaseUrlForProvider(normalizeProviderKind(initialConfig?.provider)),
  );
  const [apiKeyMode, setApiKeyMode] = useState<'key' | 'env'>(() =>
    initialConfig?.api_key_source === 'override'
      ? 'key'
      : initialConfig?.api_key_env
        ? 'env'
        : 'key',
  );
  const [apiKey, setApiKey] = useState('');
  const [apiKeyEnv, setApiKeyEnv] = useState(() => initialConfig?.api_key_env ?? '');
  const [model, setModel] = useState(() => initialConfig?.model ?? '');
  const [modelDisplayName, setModelDisplayName] = useState(
    () => initialConfig?.model_display_name ?? '',
  );
  const [contextWindowTokens, setContextWindowTokens] = useState<string>(() =>
    initialConfig?.context_window_tokens ? String(initialConfig.context_window_tokens) : '',
  );
  const [maxTokens, setMaxTokens] = useState<string>(() =>
    initialConfig?.max_tokens ? String(initialConfig.max_tokens) : '4096',
  );
  const [autoCompactPercent, setAutoCompactPercent] = useState<string>(() =>
    String(initialConfig?.auto_compact_percent ?? 80),
  );
  const [inputModalities, setInputModalities] = useState<string[]>(() =>
    Array.isArray(initialConfig?.input_modalities) && initialConfig.input_modalities.length > 0
      ? initialConfig.input_modalities
      : ['text'],
  );
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort | null>(() =>
    normalizeReasoningEffort(initialConfig?.reasoning_effort),
  );

  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probedModels, setProbedModels] = useState<ModelMetadata[]>([]);
  const [probeDone, setProbeDone] = useState(false);

  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saveSuccess, setSaveSuccess] = useState<string | null>(null);

  useEffect(() => {
    if (!initialConfig) return;
    const normalized = normalizeProviderKind(initialConfig.provider);
    setProvider(normalized);
    setServiceBaseUrl(initialConfig.base_url || defaultBaseUrlForProvider(normalized));
    setModel(initialConfig.model || '');
    setModelDisplayName(initialConfig.model_display_name ?? '');
    setContextWindowTokens(
      initialConfig.context_window_tokens ? String(initialConfig.context_window_tokens) : '',
    );
    setMaxTokens(initialConfig.max_tokens ? String(initialConfig.max_tokens) : '4096');
    setAutoCompactPercent(String(initialConfig.auto_compact_percent ?? 80));
    setInputModalities(
      Array.isArray(initialConfig.input_modalities) && initialConfig.input_modalities.length > 0
        ? initialConfig.input_modalities
        : ['text'],
    );
    setReasoningEffort(normalizeReasoningEffort(initialConfig.reasoning_effort));
    if (initialConfig.api_key_source === 'override') {
      setApiKeyMode('key');
    } else if (initialConfig.api_key_env) {
      setApiKeyMode('env');
    }
    if (initialConfig.api_key_env) {
      setApiKeyEnv(initialConfig.api_key_env);
    }
  }, [initialConfig]);

  const applyModelMetadata = (meta: ModelMetadata) => {
    setModel(meta.id);
    setModelDisplayName(meta.display_name ?? meta.id);
    if (typeof meta.context_window === 'number' && meta.context_window > 0) {
      setContextWindowTokens(String(meta.context_window));
    }
    if (typeof meta.max_output_tokens === 'number' && meta.max_output_tokens > 0) {
      setMaxTokens(String(meta.max_output_tokens));
    }
    if (Array.isArray(meta.input_modalities) && meta.input_modalities.length > 0) {
      setInputModalities(meta.input_modalities);
    } else {
      setInputModalities(['text']);
    }
    setSaveSuccess(null);
  };

  const handleProbe = async () => {
    if (locked || probing) return;
    setProbing(true);
    setProbeError(null);
    setProbeDone(false);
    setSaveSuccess(null);

    try {
      const result = await probeProviderModels(
        {
          provider,
          base_url: serviceBaseUrl.trim(),
          model: model.trim() || undefined,
          api_key: apiKeyMode === 'key' && apiKey.trim() ? apiKey.trim() : undefined,
          api_key_env: apiKeyMode === 'env' && apiKeyEnv.trim() ? apiKeyEnv.trim() : undefined,
        },
        baseUrl,
      );

      setProbeDone(true);
      if (!result.reachable) {
        setProbedModels([]);
        setProbeError(result.error || '无法连接到该模型服务，请检查服务地址或密钥。');
        return;
      }

      const list = Array.isArray(result.models) ? result.models : [];
      setProbedModels(list);
      if (result.matched_model) {
        applyModelMetadata(result.matched_model);
      } else if (list.length === 1 && list[0]) {
        applyModelMetadata(list[0]);
      }
      if (result.error) {
        setProbeError(result.error);
      }
    } catch (err) {
      setProbedModels([]);
      setProbeError(err instanceof Error ? err.message : '探测可用模型失败');
    } finally {
      setProbing(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (locked || saving) return;

    const trimmedModel = model.trim();
    const trimmedUrl = serviceBaseUrl.trim();
    if (!trimmedUrl) {
      setSaveError('请填写模型服务地址');
      return;
    }
    if (!trimmedModel) {
      setSaveError('请填写或探测并选择模型名称');
      return;
    }

    const parsedMaxTokens = Number(maxTokens);
    const parsedCompactPct = Number(autoCompactPercent);
    const parsedContextWindow = contextWindowTokens.trim()
      ? Number(contextWindowTokens)
      : undefined;

    if (!Number.isFinite(parsedMaxTokens) || parsedMaxTokens <= 0) {
      setSaveError('最大输出长度必须为正整数');
      return;
    }
    if (!Number.isFinite(parsedCompactPct) || parsedCompactPct < 10 || parsedCompactPct > 95) {
      setSaveError('自动压缩阈值必须在 10 到 95 之间');
      return;
    }
    if (
      parsedContextWindow !== undefined &&
      (!Number.isFinite(parsedContextWindow) || parsedContextWindow < 1024)
    ) {
      setSaveError('上下文窗口长度不能小于 1024 tokens');
      return;
    }

    setSaving(true);
    setSaveError(null);
    setSaveSuccess(null);

    try {
      await updateProviderConfig(
        {
          provider,
          base_url: trimmedUrl,
          model: trimmedModel,
          model_display_name: modelDisplayName.trim() || undefined,
          api_key: apiKeyMode === 'key' && apiKey.trim() ? apiKey.trim() : undefined,
          api_key_env: apiKeyMode === 'env' && apiKeyEnv.trim() ? apiKeyEnv.trim() : undefined,
          context_window_tokens: parsedContextWindow,
          max_tokens: Math.round(parsedMaxTokens),
          auto_compact_percent: Math.round(parsedCompactPct),
          input_modalities: inputModalities.length > 0 ? inputModalities : ['text'],
          reasoning_effort: reasoningEffort,
        },
        baseUrl,
      );
      setApiKey('');
      setSaveSuccess('模型服务配置已保存并生效。');
      await onSaved?.();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : '保存模型配置失败');
    } finally {
      setSaving(false);
    }
  };

  const supportsImage = inputModalities.includes('image');

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="flex flex-col gap-3">
      {locked && (
        <div className="infra-banner infra-banner--neutral" role="status">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>当前模型服务由机构策略统一托管，仅供只读查看，不可在此修改。</span>
        </div>
      )}

      <div className="infra-grid-2">
        <div className="infra-field">
          <label htmlFor="provider-kind-select" className="infra-label">
            接口类型
          </label>
          <select
            id="provider-kind-select"
            className="infra-select"
            value={provider}
            disabled={locked}
            onChange={(e) => {
              const next = normalizeProviderKind(e.target.value);
              setProvider(next);
              if (!initialConfig || initialConfig.provider !== next) {
                setServiceBaseUrl(defaultBaseUrlForProvider(next));
              }
              setProbedModels([]);
              setProbeDone(false);
              setProbeError(null);
            }}
          >
            {PROVIDER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <div className="infra-field">
          <label htmlFor="provider-base-url" className="infra-label">
            模型服务地址
          </label>
          <input
            id="provider-base-url"
            type="url"
            className="infra-input infra-input--mono"
            value={serviceBaseUrl}
            disabled={locked}
            onChange={(e) => setServiceBaseUrl(e.target.value)}
            placeholder="https://api.openai.com/v1"
          />
        </div>
      </div>

      {provider !== 'mock' && (
        <div className="infra-field">
          <div className="infra-list-row">
            <span className="infra-label">密钥来源</span>
            <div className="infra-seg-group" role="group" aria-label="密钥来源方式">
              <button
                type="button"
                className="infra-seg-btn"
                aria-pressed={apiKeyMode === 'key'}
                disabled={locked}
                onClick={() => setApiKeyMode('key')}
              >
                直接填写 API Key
              </button>
              <button
                type="button"
                className="infra-seg-btn"
                aria-pressed={apiKeyMode === 'env'}
                disabled={locked}
                onClick={() => setApiKeyMode('env')}
              >
                读取环境变量名
              </button>
            </div>
          </div>

          {apiKeyMode === 'key' ? (
            <input
              id="provider-api-key"
              type="password"
              className="infra-input infra-input--mono"
              value={apiKey}
              disabled={locked}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder={
                initialConfig?.has_api_key
                  ? '已配置密钥（留空保持不变）'
                  : '粘贴 API Key（仅提交给本机服务保存）'
              }
              autoComplete="off"
            />
          ) : (
            <input
              id="provider-api-key-env"
              type="text"
              className="infra-input infra-input--mono"
              value={apiKeyEnv}
              disabled={locked}
              onChange={(e) => setApiKeyEnv(e.target.value)}
              placeholder="例如 OPENAI_API_KEY 或 DEEPSEEK_API_KEY"
            />
          )}
        </div>
      )}

      <div className="infra-field">
        <div className="infra-list-row">
          <label htmlFor="provider-model-id" className="infra-label">
            模型名称
          </label>
          <button
            type="button"
            className="infra-btn infra-btn--secondary"
            disabled={locked || probing}
            onClick={() => void handleProbe()}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${probing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {probing ? '探测中…' : '探测可用模型'}
          </button>
        </div>
        <input
          id="provider-model-id"
          type="text"
          className="infra-input infra-input--mono"
          value={model}
          disabled={locked}
          onChange={(e) => setModel(e.target.value)}
          placeholder="点击「探测可用模型」或手动输入模型 ID"
        />
      </div>

      {probeError && (
        <div className="infra-banner infra-banner--warn" role="alert">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{probeError}</span>
        </div>
      )}

      {probeDone && probedModels.length > 0 && (
        <div className="infra-field">
          <span className="infra-muted">已探测到 {probedModels.length} 个模型，点选自动回填参数：</span>
          <div className="infra-model-list" role="listbox" aria-label="探测到的可用模型">
            {probedModels.map((item) => {
              const selected = item.id === model;
              const hasVision = item.input_modalities?.includes('image');
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  disabled={locked}
                  className="infra-model-option"
                  onClick={() => applyModelMetadata(item)}
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    {selected && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                    <span className="truncate infra-mono">{item.id}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-1">
                    {item.context_window ? (
                      <span className="infra-chip">
                        {Math.round(item.context_window / 1000)}k
                      </span>
                    ) : null}
                    {hasVision && <span className="infra-chip">视觉</span>}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="infra-grid-2">
        <div className="infra-field">
          <label htmlFor="provider-context-window" className="infra-label">
            上下文窗口（tokens）
          </label>
          <input
            id="provider-context-window"
            type="number"
            min={1024}
            className="infra-input infra-input--mono"
            value={contextWindowTokens}
            disabled={locked}
            onChange={(e) => setContextWindowTokens(e.target.value)}
            placeholder="自动或如 128000"
          />
        </div>

        <div className="infra-field">
          <label htmlFor="provider-max-tokens" className="infra-label">
            最大输出长度（tokens）
          </label>
          <input
            id="provider-max-tokens"
            type="number"
            min={1}
            className="infra-input infra-input--mono"
            value={maxTokens}
            disabled={locked}
            onChange={(e) => setMaxTokens(e.target.value)}
          />
        </div>
      </div>

      <div className="infra-grid-2">
        <div className="infra-field">
          <label htmlFor="provider-compact-pct" className="infra-label">
            自动压缩阈值（%）
          </label>
          <input
            id="provider-compact-pct"
            type="number"
            min={10}
            max={99}
            className="infra-input infra-input--mono"
            value={autoCompactPercent}
            disabled={locked}
            onChange={(e) => setAutoCompactPercent(e.target.value)}
          />
        </div>

        <div className="infra-field">
          <span className="infra-label">输入模态</span>
          <div className="flex flex-wrap items-center gap-1.5 pt-1">
            <span className="infra-chip">文本</span>
            <label className="inline-flex cursor-pointer items-center gap-1 text-xs" style={{ color: 'var(--ink-secondary)' }}>
              <input
                type="checkbox"
                checked={supportsImage}
                disabled={locked}
                onChange={(e) => {
                  setInputModalities(e.target.checked ? ['text', 'image'] : ['text']);
                }}
              />
              <span>支持图片视觉输入</span>
            </label>
          </div>
        </div>
      </div>

      <div className="infra-field">
        <label htmlFor="provider-reasoning-effort" className="infra-label">
          默认思考强度
        </label>
        <select
          id="provider-reasoning-effort"
          className="infra-select"
          value={reasoningEffort ?? ''}
          disabled={locked || provider === 'anthropic-messages'}
          onChange={(e) => setReasoningEffort(normalizeReasoningEffort(e.target.value))}
        >
          {REASONING_EFFORT_OPTIONS.map((opt) => (
            <option key={opt.value || 'default'} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {provider === 'anthropic-messages' && (
          <p className="infra-muted">
            当前协议（Anthropic Messages）安全忽略思考强度设置，避免多步工具调用异常。
          </p>
        )}
      </div>

      {saveError && (
        <div className="infra-banner infra-banner--error" role="alert">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{saveError}</span>
        </div>
      )}

      {saveSuccess && (
        <div className="infra-banner infra-banner--neutral" role="status">
          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{saveSuccess}</span>
        </div>
      )}

      {!locked && (
        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="submit"
            className="infra-btn infra-btn--primary"
            disabled={saving}
          >
            {saving ? '保存中…' : submitLabel}
          </button>
        </div>
      )}
    </form>
  );
}
