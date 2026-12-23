import { buildQueryString, getTransportBaseUrl, requestJson } from './client';
import type { AttachmentPointer } from './types';

function resolveContentType(file: Blob | ArrayBuffer | Uint8Array, explicit?: string): string {
  if (explicit && explicit.trim().length > 0) {
    return explicit;
  }
  if (typeof Blob !== 'undefined' && file instanceof Blob && file.type) {
    return file.type;
  }
  return 'application/octet-stream';
}

function toBodyInit(file: Blob | ArrayBuffer | Uint8Array): BodyInit {
  if (file instanceof Uint8Array) {
    return new Blob([file as unknown as BlobPart]);
  }
  return file;
}

export async function uploadAttachment(
  file: Blob | ArrayBuffer | Uint8Array,
  filename: string,
  contentType?: string,
  baseUrl?: string,
): Promise<AttachmentPointer> {
  const query = buildQueryString({ filename });
  return requestJson<AttachmentPointer>(`/api/attachments${query}`, {
    method: 'POST',
    headers: {
      'Content-Type': resolveContentType(file, contentType),
    },
    body: toBodyInit(file),
    baseUrl,
  });
}

export function getAttachmentUrl(id: string, baseUrlOverride?: string): string {
  const baseUrl = getTransportBaseUrl(baseUrlOverride);
  return `${baseUrl}/api/attachments/${encodeURIComponent(id)}`;
}
