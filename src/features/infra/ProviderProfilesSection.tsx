import {
  AlertTriangle,
  Check,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '../../transport/client';
import {
  deleteProviderProfile,
  probeProviderModels,
  upsertProviderProfile,
} from '../../transport/system';
import type {
  ModelMetadata,
  ProviderConfig,
  ProviderKind,
  ProviderProfileView,
  ReasoningEffort,
} from '../../transport/types';

export interface ProviderProfilesSectionProps {
  baseUrl: string;
  profiles: ProviderProfileView[];
  activeProfileId: string | null;
  currentConfig: ProviderConfig | null;
  locked?: boolean;
  initialEditProfileId?: string | null;
  onClearInitialEdit?: () => void;
  onProfilesChanged?: () => Promise<void> | void;
  onSwitchProfile?: (
    profileId: string,
  ) => Promise<{ ok: boolean; error?: string; code?: string }>;
}

const PROVIDER_LABELS: Record<ProviderKind, string> = {
  'openai-chat': 'OpenAI 兼容',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic',
  mock: '演示模式',
};

const PROVIDER_OPTIONS: Array<{ value: ProviderKind; label: string }> = [
  { value: 'openai-chat', label: 'OpenAI 兼容对话' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'anthropic-messages', label: 'Anthropic Messages' },
  { value: 'mock', label: '本地演示模式（Mock）' },
];

const EFFORT_LABELS: Record<ReasoningEffort, string> = {
  off: '关',
  low: '低',
  medium: '中',
  high: '高',
};

const PROFILE_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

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

function defaultApiKeyEnvForProvider(provider: ProviderKind): string {
  switch (provider) {
    case 'anthropic-messages':
      return 'ANTHROPIC_API_KEY';
    case 'mock':
      return '';
    case 'openai-chat':
    case 'openai-responses':
    default:
      return 'OPENAI_API_KEY';
  }
}

export function generateProfileSlug(
  name: string,
  provider: ProviderKind,
  model: string,
): string {
  const slugify = (raw: string) =>
    raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);

  const fromName = slugify(name);
  if (fromName && PROFILE_ID_REGEX.test(fromName)) {
    return fromName;
  }
  const fromModel = slugify(`${provider}-${model}`);
  if (fromModel && PROFILE_ID_REGEX.test(fromModel)) {
    return fromModel;
  }
  return `profile-${Date.now().toString(36).slice(-6)}`;
}

function formatKeyStatusLabel(profile: ProviderProfileView): string {
  if (profile.provider === 'mock') return '演示模式';
  if (profile.api_key_source === 'override') return '已存密钥';
  if (profile.api_key_source === 'env') {
    return profile.api_key_env ? `环境变量 (${profile.api_key_env})` : '环境变量';
  }
  if (profile.has_api_key) return '本机免密钥';
  return '未配置密钥';
}

function normalizeEffort(raw?: string | null): ReasoningEffort | null {
  if (raw === 'off' || raw === 'low' || raw === 'medium' || raw === 'high') {
    return raw;
  }
  return null;
}

interface EditorDraft {
  mode: 'create' | 'edit';
  profileId: string;
  idTouched: boolean;
  name: string;
  provider: ProviderKind;
  baseUrl: string;
  model: string;
  modelDisplayName: string;
  apiKeyEnv: string;
  apiKey: string;
  clearApiKey: boolean;
  hasSavedApiKey: boolean;
  contextWindowTokens: string;
  maxTokens: string;
  autoCompactPercent: string;
  inputModalities: string[];
  reasoningEffort: ReasoningEffort | null;
}

function createDraftFromProfile(profile: ProviderProfileView): EditorDraft {
  return {
    mode: 'edit',
    profileId: profile.id,
    idTouched: true,
    name: profile.name,
    provider: profile.provider,
    baseUrl: profile.base_url || defaultBaseUrlForProvider(profile.provider),
    model: profile.model,
    modelDisplayName: profile.model_display_name ?? '',
    apiKeyEnv: profile.api_key_env ?? '',
    apiKey: '',
    clearApiKey: false,
    hasSavedApiKey: Boolean(profile.has_saved_api_key),
    contextWindowTokens: profile.context_window_tokens ? String(profile.context_window_tokens) : '',
    maxTokens: String(profile.max_tokens || 8192),
    autoCompactPercent: String(profile.auto_compact_percent || 80),
    inputModalities:
      Array.isArray(profile.input_modalities) && profile.input_modalities.length > 0
        ? profile.input_modalities
        : ['text'],
    reasoningEffort: normalizeEffort(profile.reasoning_effort),
  };
}

function createNewDraft(seedConfig?: ProviderConfig | null): EditorDraft {
  const provider: ProviderKind = seedConfig?.provider ?? 'openai-chat';
  return {
    mode: 'create',
    profileId: '',
    idTouched: false,
    name: '',
    provider,
    baseUrl: seedConfig?.base_url || defaultBaseUrlForProvider(provider),
    model: seedConfig?.model ?? '',
    modelDisplayName: seedConfig?.model_display_name ?? '',
    apiKeyEnv: seedConfig?.api_key_env || defaultApiKeyEnvForProvider(provider),
    apiKey: '',
    clearApiKey: false,
    hasSavedApiKey: false,
    contextWindowTokens: seedConfig?.context_window_tokens
      ? String(seedConfig.context_window_tokens)
      : '',
    maxTokens: String(seedConfig?.max_tokens || 8192),
    autoCompactPercent: String(seedConfig?.auto_compact_percent || 80),
    inputModalities:
      Array.isArray(seedConfig?.input_modalities) && seedConfig.input_modalities.length > 0
        ? seedConfig.input_modalities
        : ['text'],
    reasoningEffort: normalizeEffort(seedConfig?.reasoning_effort),
  };
}

export function ProviderProfilesSection({
  baseUrl,
  profiles,
  activeProfileId,
  currentConfig,
  locked = false,
  initialEditProfileId = null,
  onClearInitialEdit,
  onProfilesChanged,
  onSwitchProfile,
}: ProviderProfilesSectionProps) {
  const [editor, setEditor] = useState<EditorDraft | null>(null);
  const [activatingId, setActivatingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{
    kind: 'neutral' | 'error';
    text: string;
    fixProfileId?: string;
  } | null>(null);

  const [probing, setProbing] = useState(false);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [probedModels, setProbedModels] = useState<ModelMetadata[]>([]);
  const [probeDone, setProbeDone] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (!initialEditProfileId) return;
    const target = profiles.find((p) => p.id === initialEditProfileId);
    if (target) {
      setEditor(createDraftFromProfile(target));
      setFormError(null);
      setProbeError(null);
      setProbedModels([]);
      setProbeDone(false);
    }
    onClearInitialEdit?.();
  }, [initialEditProfileId, onClearInitialEdit, profiles]);

  const activeProfile = activeProfileId
    ? profiles.find((p) => p.id === activeProfileId) ?? null
    : null;

  const openCreateEditor = (seed?: ProviderConfig | null) => {
    setEditor(createNewDraft(seed));
    setFormError(null);
    setProbeError(null);
    setProbedModels([]);
    setProbeDone(false);
    setBanner(null);
  };

  const openEditEditor = (profile: ProviderProfileView) => {
    setEditor(createDraftFromProfile(profile));
    setFormError(null);
    setProbeError(null);
    setProbedModels([]);
    setProbeDone(false);
    setBanner(null);
  };

  const handleActivate = async (profile: ProviderProfileView) => {
    if (locked || activatingId) return;
    setActivatingId(profile.id);
    setBanner(null);
    try {
      if (onSwitchProfile) {
        const res = await onSwitchProfile(profile.id);
        if (!res.ok) {
          const needsKeyEdit = res.code === 'invalid_config';
          setBanner({
            kind: 'error',
            text: needsKeyEdit
              ? `无法启用「${profile.name}」：${res.error || '缺少有效 API Key 或配置不完整'}。请编辑补填密钥或配置环境变量。`
              : res.error || `启用「${profile.name}」失败`,
            fixProfileId: needsKeyEdit ? profile.id : undefined,
          });
          return;
        }
        setBanner({
          kind: 'neutral',
          text: `已切换至档案「${profile.name}」（${profile.model_display_name || profile.model}）。`,
        });
      }
    } finally {
      setActivatingId(null);
    }
  };

  const handleDelete = async (profile: ProviderProfileView) => {
    if (locked || deletingId) return;
    setDeletingId(profile.id);
    setBanner(null);
    try {
      const wasActive = profile.id === activeProfileId;
      await deleteProviderProfile(profile.id, baseUrl);
      setConfirmDeleteId(null);
      if (editor?.mode === 'edit' && editor.profileId === profile.id) {
        setEditor(null);
      }
      await onProfilesChanged?.();
      setBanner({
        kind: 'neutral',
        text: wasActive
          ? `已删除档案「${profile.name}」；当前生效配置将继续正常运行（未绑定档案）。`
          : `已删除档案「${profile.name}」。`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : '删除档案失败',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const handleProbe = async () => {
    if (!editor || locked || probing) return;
    setProbing(true);
    setProbeError(null);
    setProbeDone(false);
    try {
      const res = await probeProviderModels(
        {
          provider: editor.provider,
          base_url: editor.baseUrl.trim(),
          model: editor.model.trim() || undefined,
          api_key: !editor.clearApiKey && editor.apiKey.trim() ? editor.apiKey.trim() : undefined,
          api_key_env: editor.apiKeyEnv.trim() || undefined,
          profile_id:
            editor.mode === 'edit' && !editor.clearApiKey && editor.profileId.trim()
              ? editor.profileId.trim()
              : undefined,
        },
        baseUrl,
      );
      setProbedModels(res.models ?? []);
      setProbeDone(true);
      if (!res.reachable) {
        setProbeError(res.error || '探测失败，请检查地址与密钥设置');
      } else if (res.matched_model) {
        applyProbedModel(res.matched_model);
      }
    } catch (err) {
      setProbeError(err instanceof Error ? err.message : '探测请求失败');
    } finally {
      setProbing(false);
    }
  };

  const applyProbedModel = (meta: ModelMetadata) => {
    setEditor((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        model: meta.id,
        modelDisplayName: meta.display_name ?? meta.id,
        contextWindowTokens:
          typeof meta.context_window === 'number' && meta.context_window > 0
            ? String(meta.context_window)
            : prev.contextWindowTokens,
        maxTokens:
          typeof meta.max_output_tokens === 'number' && meta.max_output_tokens > 0
            ? String(meta.max_output_tokens)
            : prev.maxTokens,
        inputModalities:
          Array.isArray(meta.input_modalities) && meta.input_modalities.length > 0
            ? meta.input_modalities
            : ['text'],
      };
    });
  };

  const submitEditor = async (activate: boolean) => {
    if (!editor || locked || saving) return;
    setFormError(null);

    const trimmedName = editor.name.trim();
    if (!trimmedName || trimmedName.length > 128) {
      setFormError('请填写 1~128 字的档案名称');
      return;
    }

    const resolvedId =
      editor.mode === 'edit'
        ? editor.profileId
        : (editor.profileId.trim() || generateProfileSlug(trimmedName, editor.provider, editor.model));
    if (!PROFILE_ID_REGEX.test(resolvedId)) {
      setFormError('档案标识仅支持 1~64 位字母、数字、连字符 (-) 或下划线 (_)');
      return;
    }

    if (editor.provider !== 'mock' && !editor.model.trim()) {
      setFormError('请填写模型标识（Model ID）');
      return;
    }

    const parsedMaxTokens = Number(editor.maxTokens);
    if (!Number.isFinite(parsedMaxTokens) || parsedMaxTokens < 1) {
      setFormError('最大输出长度必须为大于 0 的整数');
      return;
    }

    const parsedCompact = Number(editor.autoCompactPercent);
    if (!Number.isFinite(parsedCompact) || parsedCompact < 10 || parsedCompact > 95) {
      setFormError('自动压缩阈值须在 10% ~ 95% 之间');
      return;
    }

    let parsedContext: number | null = null;
    if (editor.contextWindowTokens.trim().length > 0) {
      const n = Number(editor.contextWindowTokens);
      if (!Number.isFinite(n) || n < 1024) {
        setFormError('上下文窗口大小须不小于 1024');
        return;
      }
      parsedContext = Math.round(n);
    }

    setSaving(true);
    try {
      const res = await upsertProviderProfile(
        resolvedId,
        {
          name: trimmedName,
          provider: editor.provider,
          base_url: editor.baseUrl.trim(),
          model: editor.provider === 'mock' ? editor.model.trim() || 'mock' : editor.model.trim(),
          model_display_name: editor.modelDisplayName.trim() || null,
          api_key_env: editor.apiKeyEnv.trim() || null,
          ...(editor.clearApiKey
            ? { clear_api_key: true }
            : editor.apiKey.trim()
              ? { api_key: editor.apiKey.trim() }
              : {}),
          context_window_tokens: parsedContext,
          max_tokens: Math.round(parsedMaxTokens),
          auto_compact_percent: Math.round(parsedCompact),
          input_modalities: editor.inputModalities.length > 0 ? editor.inputModalities : ['text'],
          reasoning_effort: editor.reasoningEffort,
          activate,
        },
        baseUrl,
      );
      setEditor(null);
      await onProfilesChanged?.();
      setBanner({
        kind: 'neutral',
        text: activate
          ? `已保存并启用档案「${res.profile.name}」。`
          : `已保存档案「${res.profile.name}」。`,
      });
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined;
      const msg = err instanceof Error ? err.message : '保存档案失败';
      setFormError(code === 'invalid_config' ? `${msg}（启用需确保密钥或环境变量有效）` : msg);
    } finally {
      setSaving(false);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitEditor(false);
  };

  return (
    <section className="infra-section" aria-label="多模型档案管理">
      <div className="infra-section-header">
        <div className="flex flex-wrap items-center gap-2">
          <h4 className="infra-section-title">已保存的模型</h4>
          {activeProfile && (
            <span className="infra-chip">当前使用：{activeProfile.name}</span>
          )}
        </div>
        {!locked && (
          <div className="flex items-center gap-1.5">
            {currentConfig && (
              <button
                type="button"
                className="infra-btn"
                onClick={() => openCreateEditor(currentConfig)}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                保存当前配置
              </button>
            )}
            <button
              type="button"
              className="infra-btn infra-btn--primary"
              onClick={() => openCreateEditor(null)}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              新增模型
            </button>
          </div>
        )}
      </div>

      {locked && (
        <div className="infra-banner infra-banner--neutral" role="status">
          <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>当前部署策略已锁定模型服务配置，多档案管理为只读状态。</span>
        </div>
      )}

      {banner && (
        <div
          className={`infra-banner ${banner.kind === 'error' ? 'infra-banner--error' : 'infra-banner--neutral'}`}
          role={banner.kind === 'error' ? 'alert' : 'status'}
        >
          {banner.kind === 'error' ? (
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
            <span>{banner.text}</span>
            {banner.fixProfileId && !locked && (
              <button
                type="button"
                className="infra-btn"
                onClick={() => {
                  const p = profiles.find((item) => item.id === banner.fixProfileId);
                  if (p) openEditEditor(p);
                }}
              >
                编辑补填
              </button>
            )}
          </div>
        </div>
      )}

      {profiles.length === 0 ? (
        <p className="infra-muted">
          尚未保存其他模型配置。添加多个供应商模型后，可在对话框左下角一键切换，密钥仅由本机后端托管。
        </p>
      ) : (
        <ul className="infra-list" aria-label="已保存模型档案列表">
          {profiles.map((profile) => {
            const isActive = profile.id === activeProfileId;
            const isConfirmingDelete = confirmDeleteId === profile.id;
            const keyStatusLabel = formatKeyStatusLabel(profile);

            return (
              <li
                key={profile.id}
                className="infra-list-item"
                data-profile-id={profile.id}
                data-active-profile={isActive ? 'true' : 'false'}
                style={
                  isActive
                    ? { borderColor: 'var(--border-strong)', backgroundColor: 'var(--bg-surface)' }
                    : undefined
                }
              >
                <div className="infra-list-row">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="text-[13px] font-medium">{profile.name}</span>
                    {isActive && <span className="infra-chip">当前使用中</span>}
                    <span className="infra-chip">{PROVIDER_LABELS[profile.provider]}</span>
                    {profile.reasoning_effort && (
                      <span className="infra-chip">
                        思考：{EFFORT_LABELS[profile.reasoning_effort]}
                      </span>
                    )}
                    <span className="infra-chip">
                      <KeyRound className="h-3 w-3" aria-hidden="true" />
                      {keyStatusLabel}
                    </span>
                  </div>

                  {!locked && (
                    <div className="flex shrink-0 items-center gap-1.5">
                      {!isActive && (
                        <button
                          type="button"
                          className="infra-btn infra-btn--primary"
                          disabled={activatingId === profile.id}
                          onClick={() => void handleActivate(profile)}
                        >
                          {activatingId === profile.id ? '切换中…' : '启用'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="infra-btn"
                        aria-label={`编辑档案 ${profile.name}`}
                        onClick={() => openEditEditor(profile)}
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                        编辑
                      </button>
                      {!isConfirmingDelete ? (
                        <button
                          type="button"
                          className="infra-btn"
                          aria-label={`删除档案 ${profile.name}`}
                          onClick={() => setConfirmDeleteId(profile.id)}
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          删除
                        </button>
                      ) : (
                        <>
                          <button
                            type="button"
                            className="infra-btn infra-btn--primary"
                            disabled={deletingId === profile.id}
                            onClick={() => void handleDelete(profile)}
                          >
                            {deletingId === profile.id ? '删除中…' : '确认删除'}
                          </button>
                          <button
                            type="button"
                            className="infra-btn"
                            onClick={() => setConfirmDeleteId(null)}
                          >
                            取消
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </div>

                <div className="infra-muted flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  <span className="infra-mono">
                    {profile.model_display_name && profile.model_display_name !== profile.model
                      ? `${profile.model_display_name} (${profile.model})`
                      : profile.model}
                  </span>
                  {profile.base_url && <span className="infra-mono">{profile.base_url}</span>}
                  {profile.context_window_tokens ? (
                    <span>窗口 {Math.round(profile.context_window_tokens / 1000)}k</span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {editor && !locked && (
        <form
          onSubmit={handleFormSubmit}
          aria-label={editor.mode === 'create' ? '新建模型档案' : `编辑模型档案 ${editor.name}`}
          className="infra-list-item space-y-3"
          style={{ borderColor: 'var(--border-strong)' }}
        >
          <div className="infra-list-row">
            <h5 className="text-[13px] font-medium">
              {editor.mode === 'create' ? '新建模型档案' : `编辑档案：${editor.profileId}`}
            </h5>
            <button type="button" className="infra-btn" onClick={() => setEditor(null)}>
              取消
            </button>
          </div>

          <div className="infra-grid-2">
            <div className="infra-field">
              <label htmlFor="profile-editor-name" className="infra-label">
                档案名称
              </label>
              <input
                id="profile-editor-name"
                type="text"
                className="infra-input"
                value={editor.name}
                onChange={(e) => {
                  const nextName = e.target.value;
                  setEditor((prev) => {
                    if (!prev) return prev;
                    return {
                      ...prev,
                      name: nextName,
                      profileId:
                        prev.mode === 'create' && !prev.idTouched
                          ? generateProfileSlug(nextName, prev.provider, prev.model)
                          : prev.profileId,
                    };
                  });
                }}
                placeholder="例如：DeepSeek 日常 / 院内私有模型"
              />
            </div>

            <div className="infra-field">
              <label htmlFor="profile-editor-id" className="infra-label">
                档案标识（ID）
              </label>
              <input
                id="profile-editor-id"
                type="text"
                className="infra-input infra-mono"
                value={editor.profileId}
                disabled={editor.mode === 'edit'}
                onChange={(e) =>
                  setEditor((prev) =>
                    prev ? { ...prev, profileId: e.target.value, idTouched: true } : prev,
                  )
                }
                placeholder="字母/数字/-/_，如 deepseek-main"
              />
            </div>
          </div>

          <div className="infra-grid-2">
            <div className="infra-field">
              <label htmlFor="profile-editor-provider" className="infra-label">
                供应商协议
              </label>
              <select
                id="profile-editor-provider"
                className="infra-select"
                value={editor.provider}
                onChange={(e) => {
                  const nextProvider = e.target.value as ProviderKind;
                  setEditor((prev) => {
                    if (!prev) return prev;
                    const prevDefault = defaultBaseUrlForProvider(prev.provider);
                    const nextBaseUrl =
                      !prev.baseUrl.trim() || prev.baseUrl.trim() === prevDefault
                        ? defaultBaseUrlForProvider(nextProvider)
                        : prev.baseUrl;
                    return {
                      ...prev,
                      provider: nextProvider,
                      baseUrl: nextBaseUrl,
                      apiKeyEnv:
                        !prev.apiKeyEnv.trim() ||
                        prev.apiKeyEnv === defaultApiKeyEnvForProvider(prev.provider)
                          ? defaultApiKeyEnvForProvider(nextProvider)
                          : prev.apiKeyEnv,
                      model: nextProvider === 'mock' && !prev.model ? 'mock' : prev.model,
                    };
                  });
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
              <label htmlFor="profile-editor-base-url" className="infra-label">
                接口地址（Base URL）
              </label>
              <input
                id="profile-editor-base-url"
                type="url"
                className="infra-input infra-mono"
                value={editor.baseUrl}
                onChange={(e) =>
                  setEditor((prev) => (prev ? { ...prev, baseUrl: e.target.value } : prev))
                }
                placeholder="https://api.deepseek.com/v1"
              />
            </div>
          </div>

          {editor.provider !== 'mock' && (
            <div className="infra-grid-2">
              <div className="infra-field">
                <label htmlFor="profile-editor-api-key" className="infra-label">
                  API Key（可选）
                </label>
                <input
                  id="profile-editor-api-key"
                  type="password"
                  autoComplete="off"
                  className="infra-input infra-mono"
                  disabled={editor.clearApiKey}
                  value={editor.apiKey}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, apiKey: e.target.value } : prev))
                  }
                  placeholder={
                    editor.hasSavedApiKey
                      ? '已保存密钥，留空保持不变'
                      : '留空则改用下方环境变量（非激活档案可暂缺）'
                  }
                />
                {editor.hasSavedApiKey && (
                  <label className="mt-1 inline-flex items-center gap-1.5 text-[11px]">
                    <input
                      type="checkbox"
                      checked={editor.clearApiKey}
                      onChange={(e) =>
                        setEditor((prev) =>
                          prev
                            ? {
                                ...prev,
                                clearApiKey: e.target.checked,
                                apiKey: e.target.checked ? '' : prev.apiKey,
                              }
                            : prev,
                        )
                      }
                    />
                    <span>清除已保存密钥（回退到环境变量）</span>
                  </label>
                )}
              </div>

              <div className="infra-field">
                <label htmlFor="profile-editor-api-key-env" className="infra-label">
                  密钥环境变量名
                </label>
                <input
                  id="profile-editor-api-key-env"
                  type="text"
                  className="infra-input infra-mono"
                  value={editor.apiKeyEnv}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, apiKeyEnv: e.target.value } : prev))
                  }
                  placeholder="例如 DEEPSEEK_API_KEY"
                />
              </div>
            </div>
          )}

          <div className="infra-field">
            <div className="infra-list-row">
              <label htmlFor="profile-editor-model" className="infra-label">
                模型标识（Model ID）
              </label>
              <button
                type="button"
                className="infra-btn"
                disabled={probing}
                onClick={() => void handleProbe()}
              >
                {probing ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {probing ? '探测中…' : '探测可用模型'}
              </button>
            </div>
            <input
              id="profile-editor-model"
              type="text"
              className="infra-input infra-mono"
              value={editor.model}
              onChange={(e) =>
                setEditor((prev) => (prev ? { ...prev, model: e.target.value } : prev))
              }
              placeholder={editor.provider === 'mock' ? 'mock' : '例如 deepseek-chat / gpt-4o'}
            />
          </div>

          {probeError && (
            <div className="infra-banner infra-banner--error" role="alert">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{probeError}</span>
            </div>
          )}

          {probeDone && probedModels.length > 0 && (
            <div className="infra-model-list" role="listbox" aria-label="档案探测到的可用模型">
              {probedModels.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={editor.model === item.id}
                  className="infra-model-option"
                  onClick={() => applyProbedModel(item)}
                >
                  <span className="infra-mono truncate">{item.display_name || item.id}</span>
                  {item.context_window ? (
                    <span className="infra-muted">
                      {Math.round(item.context_window / 1000)}k
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          )}

          <div className="infra-grid-2">
            <div className="infra-field">
              <label htmlFor="profile-editor-context" className="infra-label">
                上下文窗口（tokens）
              </label>
              <input
                id="profile-editor-context"
                type="number"
                min={1024}
                className="infra-input infra-mono"
                value={editor.contextWindowTokens}
                onChange={(e) =>
                  setEditor((prev) =>
                    prev ? { ...prev, contextWindowTokens: e.target.value } : prev,
                  )
                }
                placeholder="自动或 >= 1024"
              />
            </div>

            <div className="infra-field">
              <label htmlFor="profile-editor-max-tokens" className="infra-label">
                最大输出长度（tokens）
              </label>
              <input
                id="profile-editor-max-tokens"
                type="number"
                min={1}
                className="infra-input infra-mono"
                value={editor.maxTokens}
                onChange={(e) =>
                  setEditor((prev) => (prev ? { ...prev, maxTokens: e.target.value } : prev))
                }
              />
            </div>
          </div>

          <div className="infra-field">
            <label htmlFor="profile-editor-reasoning" className="infra-label">
              默认思考强度
            </label>
            <select
              id="profile-editor-reasoning"
              className="infra-select"
              value={editor.reasoningEffort ?? ''}
              disabled={editor.provider === 'anthropic-messages'}
              onChange={(e) =>
                setEditor((prev) =>
                  prev ? { ...prev, reasoningEffort: normalizeEffort(e.target.value) } : prev,
                )
              }
            >
              <option value="">默认（跟随上游模型）</option>
              <option value="off">关闭</option>
              <option value="low">低</option>
              <option value="medium">中</option>
              <option value="high">高</option>
            </select>
            {editor.provider === 'anthropic-messages' && (
              <p className="infra-muted">
                当前协议（Anthropic Messages）安全忽略思考强度设置。
              </p>
            )}
          </div>

          {formError && (
            <div className="infra-banner infra-banner--error" role="alert">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <button type="submit" className="infra-btn" disabled={saving}>
              {saving ? '保存中…' : '保存档案'}
            </button>
            <button
              type="button"
              className="infra-btn infra-btn--primary"
              disabled={saving}
              onClick={() => void submitEditor(true)}
            >
              {saving ? '处理中…' : '保存并立即启用'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
