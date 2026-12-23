import { useCallback, useRef } from 'react';
import { useActiveThread, useAppDispatch } from '../../state/store';
import type { PendingAttachment } from '../../state/types';
import { uploadAttachment } from '../../transport/attachments';

export type RetrySource = {
  kind: 'single';
  file: Blob;
  filename: string;
  contentType?: string;
};

let attachSeq = 0;
function nextLocalAttachmentId(): string {
  attachSeq += 1;
  return `att-${Date.now()}-${attachSeq}`;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function makeClipboardImageFilename(mimeType?: string, now: Date = new Date()): string {
  const hh = pad2(now.getHours());
  const mm = pad2(now.getMinutes());
  const ss = pad2(now.getSeconds());
  const sub = mimeType?.split('/')[1]?.split(';')[0]?.toLowerCase() || 'png';
  const ext = sub === 'jpeg' ? 'jpg' : /^[a-z0-9]{1,8}$/.test(sub) ? sub : 'png';
  return `clipboard-${hh}${mm}${ss}.${ext}`;
}

export function isImageFile(filename: string, mimeType?: string): boolean {
  if (mimeType && mimeType.startsWith('image/')) return true;
  return /\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(filename);
}

export function useAttachmentManager(baseUrl: string) {
  const dispatch = useAppDispatch();
  const activeThread = useActiveThread();
  const retrySourcesRef = useRef<Map<string, RetrySource>>(new Map());

  const runSingleUpload = useCallback(
    async (
      threadKey: string,
      localId: string,
      file: Blob,
      filename: string,
      contentType?: string,
    ) => {
      try {
        const pointer = await uploadAttachment(file, filename, contentType, baseUrl);
        retrySourcesRef.current.delete(localId);
        dispatch({
          type: 'UPDATE_PENDING_ATTACHMENT',
          threadKey,
          localId,
          patch: {
            status: 'ready',
            kind: pointer.kind === 'image' ? 'image' : 'file',
            filename: pointer.filename || filename,
            pointer,
            error: undefined,
          },
        });
      } catch (err) {
        dispatch({
          type: 'UPDATE_PENDING_ATTACHMENT',
          threadKey,
          localId,
          patch: {
            status: 'error',
            error: err instanceof Error ? err.message : '附件上传失败',
          },
        });
      }
    },
    [baseUrl, dispatch],
  );

  const enqueueSingleFile = useCallback(
    (file: Blob, explicitName?: string) => {
      const fileObj = file as File;
      const filename =
        explicitName?.trim() ||
        (typeof fileObj.name === 'string' && fileObj.name.trim()
          ? fileObj.name.trim()
          : makeClipboardImageFilename(file.type));
      const localId = nextLocalAttachmentId();
      const threadKey = activeThread.key;
      const contentType = file.type || undefined;

      retrySourcesRef.current.set(localId, {
        kind: 'single',
        file,
        filename,
        contentType,
      });

      const pending: PendingAttachment = {
        localId,
        kind: isImageFile(filename, contentType) ? 'image' : 'file',
        filename,
        status: 'uploading',
      };

      dispatch({
        type: 'ADD_PENDING_ATTACHMENT',
        threadKey,
        attachment: pending,
      });

      void runSingleUpload(threadKey, localId, file, filename, contentType);
    },
    [activeThread.key, dispatch, runSingleUpload],
  );

  const retryAttachment = useCallback(
    (localId: string) => {
      const source = retrySourcesRef.current.get(localId);
      if (!source) return;
      const threadKey = activeThread.key;

      dispatch({
        type: 'UPDATE_PENDING_ATTACHMENT',
        threadKey,
        localId,
        patch: { status: 'uploading', error: undefined },
      });

      void runSingleUpload(
        threadKey,
        localId,
        source.file,
        source.filename,
        source.contentType,
      );
    },
    [activeThread.key, dispatch, runSingleUpload],
  );

  const removeAttachment = useCallback(
    (localId: string) => {
      retrySourcesRef.current.delete(localId);
      dispatch({
        type: 'REMOVE_PENDING_ATTACHMENT',
        threadKey: activeThread.key,
        localId,
      });
    },
    [activeThread.key, dispatch],
  );

  return {
    pendingAttachments: activeThread.pendingAttachments,
    enqueueSingleFile,
    retryAttachment,
    removeAttachment,
  };
}
