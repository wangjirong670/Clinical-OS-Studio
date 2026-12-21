import type { SessionRecord } from '../../transport/types';

export const SESSION_META_STORAGE_KEY = 'clinical_os_studio.session_meta_v1';

export interface SessionMetaEntry {
  title?: string;
  pinned?: boolean;
  pinnedAt?: number;
}

type SessionMetaMap = Record<string, SessionMetaEntry>;

export function makeSessionMetaKey(
  sessionId: string,
  scope?: { caseId: string; branch: string },
): string {
  if (scope) {
    return `case:${scope.caseId}:${scope.branch}:${sessionId}`;
  }
  return `scratch:${sessionId}`;
}

export function loadSessionMetaMap(): SessionMetaMap {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(SESSION_META_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as SessionMetaMap) : {};
  } catch {
    return {};
  }
}

function saveSessionMetaMap(map: SessionMetaMap): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SESSION_META_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function setSessionCustomTitle(
  sessionId: string,
  title: string,
  scope?: { caseId: string; branch: string },
): SessionMetaMap {
  const key = makeSessionMetaKey(sessionId, scope);
  const map = loadSessionMetaMap();
  const trimmed = title.trim();
  const prev = map[key] ?? {};
  if (!trimmed) {
    const next = { ...prev };
    delete next.title;
    if (!next.pinned) {
      delete map[key];
    } else {
      map[key] = next;
    }
  } else {
    map[key] = { ...prev, title: trimmed };
  }
  saveSessionMetaMap(map);
  return map;
}

export function setSessionPinned(
  sessionId: string,
  pinned: boolean,
  scope?: { caseId: string; branch: string },
): SessionMetaMap {
  const key = makeSessionMetaKey(sessionId, scope);
  const map = loadSessionMetaMap();
  const prev = map[key] ?? {};
  if (!pinned) {
    const next = { ...prev };
    delete next.pinned;
    delete next.pinnedAt;
    if (!next.title) {
      delete map[key];
    } else {
      map[key] = next;
    }
  } else {
    map[key] = { ...prev, pinned: true, pinnedAt: Date.now() };
  }
  saveSessionMetaMap(map);
  return map;
}

export function removeSessionMeta(
  sessionId: string,
  scope?: { caseId: string; branch: string },
): SessionMetaMap {
  const key = makeSessionMetaKey(sessionId, scope);
  const map = loadSessionMetaMap();
  if (key in map) {
    delete map[key];
    saveSessionMetaMap(map);
  }
  return map;
}

export function sortSessionsWithPins(
  sessions: string[],
  metaMap: SessionMetaMap,
  scope?: { caseId: string; branch: string },
): string[] {
  return [...sessions].sort((a, b) => {
    const metaA = metaMap[makeSessionMetaKey(a, scope)];
    const metaB = metaMap[makeSessionMetaKey(b, scope)];
    const pinA = metaA?.pinned ? 1 : 0;
    const pinB = metaB?.pinned ? 1 : 0;
    if (pinA !== pinB) return pinB - pinA;
    if (pinA === 1 && pinB === 1) {
      return (metaB?.pinnedAt ?? 0) - (metaA?.pinnedAt ?? 0);
    }
    return 0;
  });
}

export function formatTranscriptToMarkdown(
  title: string,
  sessionId: string,
  records: SessionRecord[],
): string {
  const lines: string[] = [
    `# ${title}`,
    '',
    `- 会话标识：\`${sessionId}\``,
    `- 导出时间：${new Date().toISOString()}`,
    `- 说明：会话记录来自仓外过程轨迹，正式病历请以只读正式病历账本为准。`,
    '',
    '---',
    '',
  ];

  for (const rec of records) {
    if ((rec.type === 'user_message' || rec.type === 'user_msg') && typeof rec.content === 'string') {
      lines.push('## 医生', '', rec.content.trim(), '');
    } else if (rec.type === 'assistant_turn' && typeof rec.content === 'string') {
      lines.push('## 助手', '', rec.content.trim(), '');
    } else if (rec.type === 'compaction_event') {
      const epoch = typeof rec.epoch === 'number' ? rec.epoch : 1;
      const folded = typeof rec.folded_messages === 'number' ? rec.folded_messages : 0;
      const kept = typeof rec.kept_messages === 'number' ? rec.kept_messages : 0;
      lines.push(`> 上下文压缩（第 ${epoch} 轮 · 折叠 ${folded} 条，保留 ${kept} 条）`, '');
      if (typeof rec.summary === 'string' && rec.summary.trim()) {
        lines.push(rec.summary.trim(), '');
      }
    } else if (rec.type === 'merge_event') {
      const subject = typeof rec.subject === 'string' && rec.subject ? rec.subject : '正式病历留痕';
      lines.push(`> 已确认·留痕：${subject}`, '');
    }
  }

  return lines.join('\n');
}
