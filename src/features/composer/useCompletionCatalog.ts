import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getBranchFiles } from '../../transport/ledgers';
import { getWorkspaceStatus, listSourceMounts, listSources } from '../../transport/sources';
import type {
  BranchFile,
  MountsResponse,
  PluginInfo,
  SourceFileInfo,
} from '../../transport/types';

export type CompletionKind = 'mention' | 'command';

export interface MentionCompletionItem {
  kind: 'mention';
  id: string;
  namespace: 'primary' | 'source' | 'plugin' | 'case';
  insertText: string;
  label: string;
  detail: string;
}

export interface CommandCompletionItem {
  kind: 'command';
  id: string;
  source: 'builtin' | 'plugin';
  name: string;
  insertText: string;
  label: string;
  description: string;
  pluginName?: string;
}

export type CompletionItem = MentionCompletionItem | CommandCompletionItem;

const BUILTIN_COMMANDS: CommandCompletionItem[] = [
  {
    kind: 'command',
    id: 'builtin:compact',
    source: 'builtin',
    name: 'compact',
    insertText: '/compact',
    label: '/compact',
    description: '整理压缩较早上下文',
  },
  {
    kind: 'command',
    id: 'builtin:reset',
    source: 'builtin',
    name: 'reset',
    insertText: '/reset',
    label: '/reset',
    description: '重置当前内存会话',
  },
];

export const MAX_COMPLETION_ITEMS = 60;

export function useCompletionCatalog(params: {
  baseUrl: string;
  activeCaseId: string | null;
  activeBranch: string | null;
  branchHead: string | null;
  refreshNonce?: number;
}) {
  const { baseUrl, activeCaseId, activeBranch, branchHead, refreshNonce = 0 } = params;

  const [sourceFiles, setSourceFiles] = useState<SourceFileInfo[]>([]);
  const [mounts, setMounts] = useState<MountsResponse['mounts'] | null>(null);
  const [plugins, setPlugins] = useState<PluginInfo[]>([]);
  const [caseFiles, setCaseFiles] = useState<BranchFile[]>([]);
  const [loadingGlobal, setLoadingGlobal] = useState(false);
  const [loadingCaseFiles, setLoadingCaseFiles] = useState(false);

  const loadedBaseUrlRef = useRef<string | null>(null);
  const loadedCaseKeyRef = useRef<string | null>(null);

  useEffect(() => {
    loadedBaseUrlRef.current = null;
    setSourceFiles([]);
    setMounts(null);
    setPlugins([]);
  }, [baseUrl, refreshNonce]);

  useEffect(() => {
    loadedCaseKeyRef.current = null;
    setCaseFiles([]);
  }, [baseUrl, activeCaseId, activeBranch, branchHead]);

  const ensureLoaded = useCallback(
    async (kind: CompletionKind) => {
      const promises: Promise<void>[] = [];

      if (loadedBaseUrlRef.current !== baseUrl) {
        loadedBaseUrlRef.current = baseUrl;
        setLoadingGlobal(true);
        promises.push(
          Promise.allSettled([
            listSources(baseUrl),
            listSourceMounts(baseUrl),
            getWorkspaceStatus(baseUrl),
          ])
            .then(([sourcesRes, mountsRes, statusRes]) => {
              if (loadedBaseUrlRef.current !== baseUrl) return;
              if (sourcesRes.status === 'fulfilled') {
                setSourceFiles(sourcesRes.value.files ?? []);
              }
              if (mountsRes.status === 'fulfilled') {
                setMounts(mountsRes.value.mounts ?? null);
              }
              if (statusRes.status === 'fulfilled') {
                setPlugins(statusRes.value.plugins ?? []);
              }
            })
            .finally(() => {
              setLoadingGlobal(false);
            }),
        );
      }

      if (kind === 'mention' && activeCaseId) {
        const targetBranch = activeBranch || 'main';
        const caseKey = `${baseUrl}::${activeCaseId}::${targetBranch}::${branchHead ?? ''}`;
        if (loadedCaseKeyRef.current !== caseKey) {
          loadedCaseKeyRef.current = caseKey;
          setLoadingCaseFiles(true);
          promises.push(
            getBranchFiles(activeCaseId, targetBranch, baseUrl)
              .then((res) => {
                if (loadedCaseKeyRef.current !== caseKey) return;
                setCaseFiles(res.files ?? []);
              })
              .catch(() => {
                if (loadedCaseKeyRef.current !== caseKey) return;
                setCaseFiles([]);
              })
              .finally(() => {
                setLoadingCaseFiles(false);
              }),
          );
        }
      }

      if (promises.length > 0) {
        await Promise.all(promises);
      }
    },
    [activeBranch, activeCaseId, baseUrl, branchHead],
  );

  const mentionItems = useMemo<MentionCompletionItem[]>(() => {
    const items: MentionCompletionItem[] = [];
    const seenTokens = new Set<string>();

    // 1. Active case branch files (@case:<path>)
    if (activeCaseId) {
      const branchDesc = !activeBranch || activeBranch === 'main' ? '正式病历' : '当前草稿';
      for (const file of caseFiles) {
        const token = `@case:${file.path}`;
        if (seenTokens.has(token)) continue;
        seenTokens.add(token);
        items.push({
          kind: 'mention',
          id: `case:${file.path}`,
          namespace: 'case',
          insertText: token,
          label: token,
          detail: branchDesc,
        });
      }
    }

    // 2. Saved mounts (@source:<alias>)
    if (mounts?.saved_mounts) {
      for (const mount of mounts.saved_mounts) {
        const token = `@source:${mount.alias}`;
        if (seenTokens.has(token)) continue;
        seenTokens.add(token);
        items.push({
          kind: 'mention',
          id: `source:${mount.alias}`,
          namespace: 'source',
          insertText: token,
          label: token,
          detail: mount.path || '挂载真源',
        });
      }
    }

    // 3. Plugins & plugin mounts (@plugin:<name>)
    for (const plugin of plugins) {
      const token = `@plugin:${plugin.name}`;
      if (!seenTokens.has(token)) {
        seenTokens.add(token);
        items.push({
          kind: 'mention',
          id: `plugin:${plugin.name}`,
          namespace: 'plugin',
          insertText: token,
          label: token,
          detail: plugin.description || '专科插件',
        });
      }
    }
    if (mounts?.plugin_mounts) {
      for (const pm of mounts.plugin_mounts) {
        const token = `@plugin:${pm.alias}`;
        if (!seenTokens.has(token)) {
          seenTokens.add(token);
          items.push({
            kind: 'mention',
            id: `plugin-mount:${pm.alias}`,
            namespace: 'plugin',
            insertText: token,
            label: token,
            detail: pm.path || '插件真源',
          });
        }
      }
    }

    // 4. Route /api/sources entries by backend prefix (source:, plugin:, or primary)
    for (const file of sourceFiles) {
      const rel = file.rel_path;
      let namespace: MentionCompletionItem['namespace'] = 'primary';
      let token = `@primary:${rel}`;
      let detail = '主真源';

      if (rel.startsWith('source:')) {
        namespace = 'source';
        token = `@source:${rel.slice('source:'.length)}`;
        detail = '挂载真源';
      } else if (rel.startsWith('plugin:')) {
        namespace = 'plugin';
        token = `@plugin:${rel.slice('plugin:'.length)}`;
        detail = '插件真源';
      }

      if (seenTokens.has(token)) continue;
      seenTokens.add(token);
      items.push({
        kind: 'mention',
        id: `${namespace}:${rel}`,
        namespace,
        insertText: token,
        label: token,
        detail,
      });
    }

    return items;
  }, [activeBranch, activeCaseId, caseFiles, mounts, plugins, sourceFiles]);

  const commandItems = useMemo<CommandCompletionItem[]>(() => {
    const items: CommandCompletionItem[] = [...BUILTIN_COMMANDS];

    for (const plugin of plugins) {
      if (!Array.isArray(plugin.skills)) continue;
      for (const skill of plugin.skills) {
        let skillName = '';
        let description = '';
        if (typeof skill === 'string') {
          skillName = skill.trim();
          description = `来自插件 ${plugin.name}`;
        } else if (skill && typeof skill.name === 'string') {
          skillName = skill.name.trim();
          description = skill.description?.trim() || `来自插件 ${plugin.name}`;
        }
        if (!skillName) continue;
        items.push({
          kind: 'command',
          id: `plugin:${plugin.name}:${skillName}`,
          source: 'plugin',
          name: skillName,
          insertText: `/${skillName}`,
          label: `/${skillName}`,
          description,
          pluginName: plugin.name,
        });
      }
    }

    return items;
  }, [plugins]);

  return {
    ensureLoaded,
    mentionItems,
    commandItems,
    loading: loadingGlobal || loadingCaseFiles,
  };
}
