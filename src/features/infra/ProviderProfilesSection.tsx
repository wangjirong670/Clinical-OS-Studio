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
import { CustomSelect } from '../../components/CustomSelect';
import { ApiError } from '../../transport/client';
import {
  activateProviderProfile,
  deleteProviderProfile,
  normalizeProviderKind,
  probeProviderModels,
  setCompactProfile,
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
  compactProfileId?: string | null;
  currentConfig: ProviderConfig | null;
  locked?: boolean;
  initialEditProfileId?: string | null;
  onClearInitialEdit?: () => void;
  /** 递增时自动打开「新建模型档案」并预填当前生效配置 */
  createFromConfigNonce?: number;
  onProfilesChanged?: () => Promise<void> | void;
  onSwitchProfile?: (
    profileId: string,
  ) => Promise<{ ok: boolean; error?: string; code?: string }>;
}

export const PROVIDER_LABELS: Record<ProviderKind, string> = {
  'openai-chat': 'OpenAI 兼容',
  'openai-responses': 'OpenAI Responses',
  'anthropic-messages': 'Anthropic Messages',
  mock: '演示模式',
};

const PROVIDER_OPTIONS: Array<{ value: ProviderKind; label: string }> = [
  { value: 'openai-chat', label: 'OpenAI 兼容对话' },
  { value: 'openai-responses', label: 'OpenAI Responses' },
  { value: 'anthropic-messages', label: 'Anthropic Messages' },
  { value: 'mock', label: '本地演示模式（Mock）' },
];

const REASONING_EFFORT_OPTIONS: Array<{ value: '' | ReasoningEffort; label: string }> = [
  { value: '', label: '默认（跟随上游模型）' },
  { value: 'off', label: '关闭' },
  { value: 'low', label: '低' },
  { value: 'medium', label: '中' },
  { value: 'high', label: '高' },
];

const EFFORT_LABELS: Record<ReasoningEffort, string> = {
  off: '关',
  low: '低',
  medium: '中',
  high: '高',
};

const PROFILE_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export function getProfileLabel(profile: Pick<ProviderProfileView, 'id' | 'name' | 'label'>): string {
  const label = typeof profile.label === 'string' ? profile.label.trim() : '';
  if (label) return label;
  const name = typeof profile.name === 'string' ? profile.name.trim() : '';
  if (name) return name;
  return profile.id;
}

export function formatProviderKindLabel(raw?: string | null): string {
  const kind = normalizeProviderKind(raw);
  return PROVIDER_LABELS[kind];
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

export function formatKeySourceSummary(input: {
  provider?: string | null;
  api_key_source?: string | null;
  api_key_env?: string | null;
  has_api_key?: boolean;
}): string {
  const kind = normalizeProviderKind(input.provider);
  if (kind === 'mock') return '演示模式';
  if (input.api_key_source === 'override') return '已存密钥';
  if (input.api_key_source === 'env') {
    return input.api_key_env ? `环境变量 (${input.api_key_env})` : '环境变量';
  }
  if (input.has_api_key) return '本机免密钥';
  return '未配置密钥';
}

function normalizeEffortSelect(raw?: string | null): '' | ReasoningEffort {
  if (raw === 'off' || raw === 'low' || raw === 'medium' || raw === 'high') {
    return raw;
  }
  return '';
}

interface EditorDraft {
  mode: 'create' | 'edit';
  profileId: string;
  idTouched: boolean;
  label: string;
  provider: ProviderKind;
  baseUrl: string;
  model: string;
  apiKeyMode: 'key' | 'env';
  apiKeyEnv: string;
  apiKey: string;
  clearApiKey: boolean;
  hasSavedApiKey: boolean;
  contextWindowTokens: string;
  maxTokens: string;
  autoCompactPercent: string;
  reasoningEffort: '' | ReasoningEffort;
}

function createDraftFromProfile(profile: ProviderProfileView): EditorDraft {
  const provider = normalizeProviderKind(profile.provider);
  const hasSavedApiKey = Boolean(profile.has_saved_api_key);
  const apiKeyMode: 'key' | 'env' =
    hasSavedApiKey || profile.api_key_source === 'override'
      ? 'key'
      : profile.api_key_env?.trim()
        ? 'env'
        : 'key';

  return {
    mode: 'edit',
    profileId: profile.id,
    idTouched: true,
    label: getProfileLabel(profile),
    provider,
    baseUrl: profile.base_url || defaultBaseUrlForProvider(provider),
    model: profile.model,
    apiKeyMode,
    apiKeyEnv: profile.api_key_env ?? '',
    apiKey: '',
    clearApiKey: false,
    hasSavedApiKey,
    contextWindowTokens: profile.context_window_tokens ? String(profile.context_window_tokens) : '',
    maxTokens: String(profile.max_tokens || 8192),
    autoCompactPercent: String(profile.auto_compact_percent || 80),
    reasoningEffort: normalizeEffortSelect(profile.reasoning_effort),
  };
}

function createNewDraft(seedConfig?: ProviderConfig | null): EditorDraft {
  const provider: ProviderKind = normalizeProviderKind(seedConfig?.provider ?? 'openai-chat');
  const apiKeyMode: 'key' | 'env' =
    seedConfig?.api_key_source === 'override'
      ? 'key'
      : seedConfig?.api_key_env?.trim()
        ? 'env'
        : 'key';

  return {
    mode: 'create',
    profileId: '',
    idTouched: false,
    label: seedConfig?.model ? `${PROVIDER_LABELS[provider]} · ${seedConfig.model}`.slice(0, 64) : '',
    provider,
    baseUrl: seedConfig?.base_url || defaultBaseUrlForProvider(provider),
    model: seedConfig?.model ?? '',
    apiKeyMode,
    apiKeyEnv: seedConfig?.api_key_env || defaultApiKeyEnvForProvider(provider),
    apiKey: '',
    clearApiKey: false,
    hasSavedApiKey: false,
    contextWindowTokens: seedConfig?.context_window_tokens
      ? String(seedConfig.context_window_tokens)
      : '',
    maxTokens: String(seedConfig?.max_tokens || 8192),
    autoCompactPercent: String(seedConfig?.auto_compact_percent || 80),
    reasoningEffort: normalizeEffortSelect(seedConfig?.reasoning_effort),
  };
}

export function ProviderProfilesSection({
  baseUrl,
  profiles,
  activeProfileId,
  compactProfileId = null,
  currentConfig,
  locked = false,
  initialEditProfileId = null,
  onClearInitialEdit,
  createFromConfigNonce = 0,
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
  const [savingCompactProfile, setSavingCompactProfile] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const handleCompactProfileChange = async (nextId: string) => {
    if (locked || savingCompactProfile) return;
    const normalized = nextId.trim().length > 0 ? nextId.trim() : null;
    setSavingCompactProfile(true);
    setBanner(null);
    try {
      await setCompactProfile(normalized, baseUrl);
      await onProfilesChanged?.();
      const target = normalized ? profiles.find((p) => p.id === normalized) : null;
      setBanner({
        kind: 'neutral',
        text: target
          ? `上下文压缩辅助模型已设为「${getProfileLabel(target)}」（长对话压缩时将优先调用该模型）。`
          : '已恢复默认压缩策略（本地确定性折叠，不额外消耗模型额度）。',
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : '更新压缩辅助模型失败',
      });
    } finally {
      setSavingCompactProfile(false);
    }
  };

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

  useEffect(() => {
    if (!createFromConfigNonce || locked) return;
    setEditor(createNewDraft(currentConfig));
    setFormError(null);
    setProbeError(null);
    setProbedModels([]);
    setProbeDone(false);
    setBanner(null);
    // 仅在外部 nonce 递增时打开预填弹窗，避免 currentConfig 变化重置用户草稿
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [createFromConfigNonce, locked]);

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

  const runActivate = async (
    profileId: string,
  ): Promise<{ ok: boolean; error?: string; code?: string }> => {
    if (onSwitchProfile) {
      return onSwitchProfile(profileId);
    }
    try {
      await activateProviderProfile(profileId, baseUrl);
      await onProfilesChanged?.();
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        code: err instanceof ApiError ? err.code : undefined,
        error: err instanceof Error ? err.message : '启用模型档案失败',
      };
    }
  };

  const handleActivate = async (profile: ProviderProfileView) => {
    if (locked || activatingId) return;
    const label = getProfileLabel(profile);
    setActivatingId(profile.id);
    setBanner(null);
    try {
      const res = await runActivate(profile.id);
      if (!res.ok) {
        const needsKeyEdit = res.code === 'invalid_config';
        setBanner({
          kind: 'error',
          text: needsKeyEdit
            ? `无法启用「${label}」：${res.error || '缺少有效 API Key 或配置不完整'}。请编辑补填密钥或配置环境变量。`
            : res.error || `启用「${label}」失败`,
          fixProfileId: needsKeyEdit ? profile.id : undefined,
        });
        return;
      }
      setBanner({
        kind: 'neutral',
        text: `已切换至档案「${label}」（${profile.model}）。`,
      });
    } finally {
      setActivatingId(null);
    }
  };

  const handleDelete = async (profile: ProviderProfileView) => {
    if (locked || deletingId) return;
    const label = getProfileLabel(profile);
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
          ? `已删除档案「${label}」；当前生效配置将继续正常运行（未绑定档案）。`
          : `已删除档案「${label}」。`,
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
      const kind = normalizeProviderKind(editor.provider);
      const trimmedEnv = editor.apiKeyEnv.trim();
      const trimmedKey = editor.apiKey.trim();
      const isKeyMode = editor.apiKeyMode === 'key';
      const isEnvMode = editor.apiKeyMode === 'env';
      const res = await probeProviderModels(
        {
          kind,
          provider: kind,
          base_url: editor.baseUrl.trim(),
          model: editor.model.trim() || undefined,
          ...(isKeyMode && !editor.clearApiKey && trimmedKey ? { api_key: trimmedKey } : {}),
          ...(isEnvMode && trimmedEnv ? { api_key_env: trimmedEnv } : {}),
          ...(editor.mode === 'edit' && isKeyMode && !editor.clearApiKey && editor.profileId.trim()
            ? { profile_id: editor.profileId.trim() }
            : {}),
        },
        baseUrl,
      );
      setProbedModels(res.models ?? []);
      setProbeDone(true);
      if (!res.reachable) {
        setProbeError(res.error || '探测失败，请检查地址与密钥设置');
      } else if (res.matched_model) {
        applyProbedModel(res.matched_model);
      } else if ((res.models?.length ?? 0) === 1 && res.models[0]) {
        applyProbedModel(res.models[0]);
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
        contextWindowTokens:
          typeof meta.context_window === 'number' && meta.context_window > 0
            ? String(meta.context_window)
            : prev.contextWindowTokens,
        maxTokens:
          typeof meta.max_output_tokens === 'number' && meta.max_output_tokens > 0
            ? String(meta.max_output_tokens)
            : prev.maxTokens,
      };
    });
  };

  const submitEditor = async (activate: boolean) => {
    if (!editor || locked || saving) return;
    setFormError(null);

    const trimmedLabel = editor.label.trim();
    if (!trimmedLabel || trimmedLabel.length > 128) {
      setFormError('请填写 1~128 字的档案名称');
      return;
    }

    const kind = normalizeProviderKind(editor.provider);
    const resolvedId =
      editor.mode === 'edit'
        ? editor.profileId
        : editor.profileId.trim() || generateProfileSlug(trimmedLabel, kind, editor.model);
    if (!PROFILE_ID_REGEX.test(resolvedId)) {
      setFormError('档案标识仅支持 1~64 位字母、数字、连字符 (-) 或下划线 (_)');
      return;
    }

    if (kind !== 'mock' && !editor.model.trim()) {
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

    const shouldClearContext = editor.contextWindowTokens.trim().length === 0;
    let parsedContext: number | null = null;
    if (!shouldClearContext) {
      const n = Number(editor.contextWindowTokens);
      if (!Number.isFinite(n) || n < 1024) {
        setFormError('上下文窗口大小须不小于 1024');
        return;
      }
      parsedContext = Math.round(n);
    }

    const shouldClearEffort = editor.reasoningEffort === '' || editor.reasoningEffort === 'off';
    const isKeyMode = editor.apiKeyMode === 'key';
    const isEnvMode = editor.apiKeyMode === 'env';
    const trimmedKey = editor.apiKey.trim();
    const trimmedEnv = editor.apiKeyEnv.trim();
    const shouldClearSavedKey = editor.clearApiKey || (isEnvMode && editor.hasSavedApiKey);

    setSaving(true);
    try {
      const res = await upsertProviderProfile(
        resolvedId,
        {
          name: trimmedLabel,
          label: trimmedLabel,
          provider: kind,
          base_url: editor.baseUrl.trim(),
          model: kind === 'mock' ? editor.model.trim() || 'mock' : editor.model.trim(),
          api_key_env: isEnvMode ? trimmedEnv || null : null,
          ...(shouldClearSavedKey
            ? { clear_api_key: true }
            : isKeyMode && trimmedKey
              ? { api_key: trimmedKey }
              : {}),
          context_window_tokens: shouldClearContext ? null : parsedContext,
          ...(shouldClearContext ? { clear_context_window: true } : {}),
          max_tokens: Math.round(parsedMaxTokens),
          auto_compact_percent: Math.round(parsedCompact),
          reasoning_effort: shouldClearEffort ? null : editor.reasoningEffort,
          ...(shouldClearEffort ? { clear_reasoning_effort: true } : {}),
          activate: false,
        },
        baseUrl,
      );

      const savedLabel = getProfileLabel(res.profile);

      if (activate) {
        const actRes = await runActivate(resolvedId);
        if (!actRes.ok) {
          await onProfilesChanged?.();
          setEditor((prev) =>
            prev
              ? {
                  ...prev,
                  mode: 'edit',
                  profileId: resolvedId,
                  idTouched: true,
                  apiKey: '',
                  clearApiKey: false,
                  hasSavedApiKey: Boolean(res.profile.has_saved_api_key),
                }
              : null,
          );
          setFormError(
            actRes.code === 'invalid_config'
              ? `档案已保存，但启用失败：${actRes.error || '缺少有效 API Key 或环境变量'}（请补填后重试）`
              : `档案已保存，但启用失败：${actRes.error || '未知错误'}`,
          );
          return;
        }
        setEditor(null);
        await onProfilesChanged?.();
        setBanner({
          kind: 'neutral',
          text: `已保存并启用档案「${savedLabel}」。`,
        });
        return;
      }

      setEditor(null);
      await onProfilesChanged?.();
      setBanner({
        kind: 'neutral',
        text: `已保存档案「${savedLabel}」。`,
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
          <h4 className="infra-section-title">已保存的模型档案</h4>
          {activeProfile && (
            <span className="infra-chip">当前使用：{getProfileLabel(activeProfile)}</span>
          )}
        </div>
        {!locked && (
          <button
            type="button"
            className="infra-btn infra-btn--primary"
            onClick={() => openCreateEditor(null)}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            新增模型
          </button>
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
          尚未保存任何模型档案。添加后可在对话输入坞左下角一键切换，API Key 仅由本机后端托管。
        </p>
      ) : (
        <ul className="infra-list" aria-label="已保存模型档案列表">
          {profiles.map((profile) => {
            const isActive = profile.id === activeProfileId;
            const isConfirmingDelete = confirmDeleteId === profile.id;
            const label = getProfileLabel(profile);
            const keyStatusLabel = formatKeySourceSummary(profile);
            const effort =
              profile.reasoning_effort && profile.reasoning_effort in EFFORT_LABELS
                ? EFFORT_LABELS[profile.reasoning_effort]
                : null;

            return (
              <li
                key={profile.id}
                className={`infra-list-item${isActive ? ' provider-profile-active' : ''}`}
                data-profile-id={profile.id}
                data-active-profile={isActive ? 'true' : 'false'}
              >
                <div className="infra-list-row">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="text-[13px] font-medium">{label}</span>
                    {isActive && <span className="infra-chip">当前使用中</span>}
                    <span className="infra-chip">{formatProviderKindLabel(profile.provider)}</span>
                    {effort && <span className="infra-chip">思考：{effort}</span>}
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
                        aria-label={`编辑档案 ${label}`}
                        onClick={() => openEditEditor(profile)}
                      >
                        <Pencil className="h-3 w-3" aria-hidden="true" />
                        编辑
                      </button>
                      {!isConfirmingDelete ? (
                        <button
                          type="button"
                          className="infra-btn"
                          aria-label={`删除档案 ${label}`}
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
                  <span className="infra-mono">{profile.model}</span>
                  {profile.base_url && <span className="infra-mono">{profile.base_url}</span>}
                  {profile.context_window_tokens ? (
                    <span>窗口 {Math.round(profile.context_window_tokens / 1000)}k</span>
                  ) : null}
                  <span>压缩 {profile.auto_compact_percent}%</span>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {profiles.length > 0 && (
        <div
          className="infra-list-item space-y-2"
          data-testid="compact-profile-setting"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <label htmlFor="compact-profile-select" className="infra-label">
                上下文压缩辅助模型（可选）
              </label>
              <p className="provider-hint-inline">
                触发长对话压缩时单独调用廉价/快速模型生成摘要；默认走本地确定性折叠，零额度消耗。
              </p>
            </div>
          </div>
          <CustomSelect<string>
            id="compact-profile-select"
            value={compactProfileId ?? ''}
            disabled={locked || savingCompactProfile}
            options={[
              { value: '', label: '默认（本地确定性折叠，不消耗模型额度）' },
              ...profiles.map((profile) => ({
                value: profile.id,
                label: `${getProfileLabel(profile)} · ${profile.model}`,
              })),
            ]}
            onChange={(nextValue) => void handleCompactProfileChange(nextValue)}
          />
        </div>
      )}

      {editor && !locked && (
        <form
          onSubmit={handleFormSubmit}
          aria-label={editor.mode === 'create' ? '新建模型档案' : `编辑模型档案 ${editor.label}`}
          className="infra-list-item provider-editor-card"
        >
          <div className="provider-editor-header">
            <h5 className="text-[13px] font-medium">
              {editor.mode === 'create' ? '新建模型档案' : `编辑档案：${editor.profileId}`}
            </h5>
            <button type="button" className="infra-btn" onClick={() => setEditor(null)}>
              取消
            </button>
          </div>

          <div className="provider-form-grid">
            <div className="infra-field">
              <label htmlFor="profile-editor-name" className="infra-label">
                档案名称
              </label>
              <input
                id="profile-editor-name"
                type="text"
                className="infra-input"
                value={editor.label}
                onChange={(e) => {
                  const nextLabel = e.target.value;
                  setEditor((prev) => {
                    if (!prev) return prev;
                    return {
                      ...prev,
                      label: nextLabel,
                      profileId:
                        prev.mode === 'create' && !prev.idTouched
                          ? generateProfileSlug(nextLabel, prev.provider, prev.model)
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

          <div className="provider-form-grid">
            <div className="infra-field">
              <label htmlFor="profile-editor-provider" className="infra-label">
                接口类型
              </label>
              <CustomSelect<ProviderKind>
                id="profile-editor-provider"
                value={editor.provider}
                options={PROVIDER_OPTIONS}
                onChange={(nextRaw) => {
                  const nextProvider = normalizeProviderKind(nextRaw);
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
              />
            </div>

            <div className="infra-field">
              <label htmlFor="profile-editor-base-url" className="infra-label">
                服务地址（Base URL）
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
            <div className="infra-field">
              <div className="provider-field-head">
                <span className="infra-label">密钥模式</span>
                <div className="infra-seg-group" role="group" aria-label="档案密钥模式">
                  <button
                    type="button"
                    className="infra-seg-btn"
                    aria-pressed={editor.apiKeyMode === 'key'}
                    onClick={() =>
                      setEditor((prev) => (prev ? { ...prev, apiKeyMode: 'key' } : prev))
                    }
                  >
                    直接填写 API Key
                  </button>
                  <button
                    type="button"
                    className="infra-seg-btn"
                    aria-pressed={editor.apiKeyMode === 'env'}
                    onClick={() =>
                      setEditor((prev) => (prev ? { ...prev, apiKeyMode: 'env' } : prev))
                    }
                  >
                    引用环境变量
                  </button>
                </div>
              </div>

              {editor.apiKeyMode === 'key' ? (
                <input
                  id="profile-editor-api-key"
                  aria-label="API Key（可选）"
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
                      : '粘贴 API Key（仅提交给本机后端托管）'
                  }
                />
              ) : (
                <input
                  id="profile-editor-api-key-env"
                  aria-label="密钥环境变量名"
                  type="text"
                  className="infra-input infra-mono"
                  value={editor.apiKeyEnv}
                  onChange={(e) =>
                    setEditor((prev) => (prev ? { ...prev, apiKeyEnv: e.target.value } : prev))
                  }
                  placeholder="例如 DEEPSEEK_API_KEY"
                />
              )}

              {editor.hasSavedApiKey && (
                <label className="provider-clear-key-toggle">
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
          )}

          <div className="infra-field">
            <div className="provider-field-head">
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
                  <span className="infra-mono truncate">{item.id}</span>
                  {item.context_window ? (
                    <span className="infra-muted">
                      {Math.round(item.context_window / 1000)}k
                    </span>
                  ) : null}
                </button>
              ))}
            </div>
          )}

          <div className="provider-form-grid">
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
                placeholder="留空自动推断（>= 1024）"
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

          <div className="provider-form-grid">
            <div className="infra-field">
              <label htmlFor="profile-editor-compact-pct" className="infra-label">
                自动压缩阈值（%）
              </label>
              <input
                id="profile-editor-compact-pct"
                type="number"
                min={10}
                max={95}
                className="infra-input infra-mono"
                value={editor.autoCompactPercent}
                onChange={(e) =>
                  setEditor((prev) =>
                    prev ? { ...prev, autoCompactPercent: e.target.value } : prev,
                  )
                }
              />
              <span className="provider-hint-inline">联动输入坞上下文圆环预警阈值（10~95%）</span>
            </div>

            <div className="infra-field">
              <label htmlFor="profile-editor-reasoning" className="infra-label">
                推理强度
              </label>
              <CustomSelect<'' | ReasoningEffort>
                id="profile-editor-reasoning"
                value={editor.reasoningEffort}
                options={REASONING_EFFORT_OPTIONS}
                disabled={editor.provider === 'anthropic-messages'}
                onChange={(nextEffort) =>
                  setEditor((prev) =>
                    prev ? { ...prev, reasoningEffort: normalizeEffortSelect(nextEffort) } : prev,
                  )
                }
              />
              {editor.provider === 'anthropic-messages' && (
                <p className="provider-hint-inline">
                  Anthropic Messages 协议安全忽略思考强度设置。
                </p>
              )}
            </div>
          </div>

          {formError && (
            <div className="infra-banner infra-banner--error" role="alert">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          <div className="provider-editor-footer">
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
