import '@testing-library/jest-dom/vitest';
import { cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../../../App';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function sseResponse(events: unknown[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const evt of events) {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(evt)}\n\n`));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

function makeMockHealth() {
  return {
    ok: true,
    abi_version: '0.1.0',
    provider: 'mock',
    model: 'mock-clinical-v1',
    base_url: 'http://127.0.0.1:3000',
    model_display_name: 'Mock Clinical',
    context_window_tokens: 128000,
    auto_compact_percent: 80,
    input_modalities: ['text', 'image'],
  };
}

function makeMockProviderConfig() {
  return {
    has_api_key: true,
    api_key_source: 'env',
    provider: 'mock',
    base_url: 'http://127.0.0.1:3000',
    model: 'mock-clinical-v1',
    model_display_name: 'Mock Clinical',
    context_window_tokens: 128000,
    max_tokens: 4096,
    auto_compact_percent: 80,
    input_modalities: ['text', 'image'],
    persisted: false,
    model_profiles: [],
  };
}

describe('S9 Observation Attachments (single file, paste, folder, failure hygiene)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('uploads via [+] button, enforces 仅作观察参考 · 非绿灯, sends { id, filename } pointer with zero base64, and renders in ChatStream', async () => {
    let sentChatBody: Record<string, unknown> | null = null;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });

      if (url.endsWith('/api/attachments?filename=xray.png') && init?.method === 'POST') {
        return jsonResponse({
          id: 'sha-xray.png',
          filename: 'xray.png',
          mime_type: 'image/png',
          sha256: 'sha-xray',
          bytes: 4,
          kind: 'image',
          url: '/api/attachments/sha-xray.png',
        });
      }

      if (url.endsWith('/api/chat')) {
        sentChatBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return sseResponse([
          { type: 'content_delta', text: '已结合胸片观察参考记录。' },
          { type: 'done' },
        ]);
      }

      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);

    const plusBtn = await screen.findByRole('button', { name: '添加观察附件' });
    fireEvent.click(plusBtn);
    expect(screen.getByRole('menu', { name: '选择观察附件类型' })).toBeInTheDocument();

    const fileInput = screen.getByLabelText('上传文件或图片') as HTMLInputElement;
    const xrayFile = new File([new Uint8Array([137, 80, 78, 71])], 'xray.png', {
      type: 'image/png',
    });
    fireEvent.change(fileInput, { target: { files: [xrayFile] } });

    const strip = await screen.findByLabelText('待发送观察附件');
    await waitFor(() => {
      expect(within(strip).getByAltText('xray.png')).toHaveAttribute(
        'src',
        'http://127.0.0.1:3000/api/attachments/sha-xray.png',
      );
    });
    expect(within(strip).getByText('仅作观察参考 · 非绿灯')).toBeInTheDocument();

    const textarea = screen.getByLabelText('消息输入框');
    fireEvent.change(textarea, { target: { value: '请结合胸片查看' } });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(await screen.findByText('已结合胸片观察参考记录。')).toBeInTheDocument();

    expect(sentChatBody).toEqual({
      message: '请结合胸片查看',
      ledger_id: undefined,
      branch: undefined,
      session_id: undefined,
      attachments: [{ id: 'sha-xray.png', filename: 'xray.png' }],
    });
    expect(JSON.stringify(sentChatBody)).not.toContain('data:image');
    expect(JSON.stringify(sentChatBody)).not.toContain('base64');

    // User message in ChatStream displays attachment chip + permanent warning label
    const viewport = screen.getByTestId('chat-scroll-viewport');
    expect(within(viewport).getByText('xray.png')).toBeInTheDocument();
    expect(within(viewport).getByText('仅作观察参考 · 非绿灯')).toBeInTheDocument();
    expect(within(viewport).getByAltText('xray.png')).toHaveAttribute(
      'src',
      'http://127.0.0.1:3000/api/attachments/sha-xray.png',
    );
  });

  it('uploads pasted images on Ctrl+V without hijacking plain-text paste', async () => {
    const uploadedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });

      if (url.includes('/api/attachments?filename=') && init?.method === 'POST') {
        uploadedUrls.push(url);
        const name = new URL(url).searchParams.get('filename') ?? 'clipboard.png';
        return jsonResponse({
          id: `sha-${name}`,
          filename: name,
          mime_type: 'image/png',
          sha256: 'sha-clip',
          bytes: 3,
          kind: 'image',
          url: `/api/attachments/sha-${name}`,
        });
      }

      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);
    const textarea = await screen.findByLabelText('消息输入框');

    // 1) Plain-text paste MUST NOT call preventDefault
    const textPasteEvent = createEvent.paste(textarea, {
      clipboardData: {
        items: [{ kind: 'string', getAsFile: () => null }],
        files: [],
      },
    });
    fireEvent(textarea, textPasteEvent);
    expect(textPasteEvent.defaultPrevented).toBe(false);
    expect(uploadedUrls).toHaveLength(0);

    // 2) Image paste uploads cleanly with generated clipboard-HHmmss.png name
    const unnamedImg = new File([new Uint8Array([1, 2, 3])], '', { type: 'image/png' });
    const imgPasteEvent = createEvent.paste(textarea, {
      clipboardData: {
        items: [{ kind: 'file', getAsFile: () => unnamedImg }],
        files: [unnamedImg],
      },
    });
    fireEvent(textarea, imgPasteEvent);
    expect(imgPasteEvent.defaultPrevented).toBe(true);

    await waitFor(() => expect(uploadedUrls).toHaveLength(1));
    expect(uploadedUrls[0]).toMatch(/filename=clipboard-\d{6}\.png$/);
    const strip = await screen.findByLabelText('待发送观察附件');
    expect(within(strip).getByText('仅作观察参考 · 非绿灯')).toBeInTheDocument();
  });

  it('executes full 3-step folder upload (create -> upload files with rel_path -> finalize)', async () => {
    const folderSteps: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });

      if (url.endsWith('/api/attachments/folders') && init?.method === 'POST') {
        folderSteps.push(`create:${String(init.body)}`);
        return jsonResponse({ id: 'dir-123', name: 'ct-series' });
      }
      if (url.includes('/api/attachments/folders/dir-123/files?') && init?.method === 'POST') {
        const relPath = new URL(url).searchParams.get('rel_path');
        folderSteps.push(`file:${relPath}`);
        return jsonResponse({
          folder_id: 'dir-123',
          rel_path: relPath,
          sha256: 'sha-f',
          bytes: 5,
          is_image: false,
        });
      }
      if (url.endsWith('/api/attachments/folders/dir-123/finalize') && init?.method === 'POST') {
        folderSteps.push('finalize');
        return jsonResponse({
          id: 'dir-123',
          filename: 'dir-123',
          mime_type: 'inode/directory',
          sha256: 'sha-dir',
          bytes: 10,
          kind: 'folder',
          file_count: 2,
        });
      }

      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);
    const folderInput = (await screen.findByLabelText('上传文件夹')) as HTMLInputElement;

    const f1 = new File(['a'], '01.dcm', { type: 'application/dicom' });
    Object.defineProperty(f1, 'webkitRelativePath', { value: 'ct-series/sub/01.dcm' });
    const f2 = new File(['b'], '02.dcm', { type: 'application/dicom' });
    Object.defineProperty(f2, 'webkitRelativePath', { value: 'ct-series/02.dcm' });

    fireEvent.change(folderInput, { target: { files: [f1, f2] } });

    await waitFor(() => {
      expect(folderSteps).toEqual([
        'create:{"name":"ct-series"}',
        'file:sub/01.dcm',
        'file:02.dcm',
        'finalize',
      ]);
    });

    const strip = await screen.findByLabelText('待发送观察附件');
    expect(within(strip).getByText('ct-series')).toBeInTheDocument();
    expect(within(strip).getByText('仅作观察参考 · 非绿灯')).toBeInTheDocument();
  });

  it('blocks zombie send when upload fails, allows single-item retry or clean removal', async () => {
    let attempt = 0;
    let chatCalled = false;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });

      if (url.endsWith('/api/attachments?filename=lab.pdf') && init?.method === 'POST') {
        attempt += 1;
        if (attempt === 1) {
          return jsonResponse({ ok: false, error: '存储空间不足' }, 500);
        }
        return jsonResponse({
          id: 'sha-lab.pdf',
          filename: 'lab.pdf',
          mime_type: 'application/pdf',
          sha256: 'sha-lab',
          bytes: 8,
          kind: 'file',
          url: '/api/attachments/sha-lab.pdf',
        });
      }

      if (url.endsWith('/api/chat')) {
        chatCalled = true;
        return sseResponse([{ type: 'done' }]);
      }

      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);
    const fileInput = (await screen.findByLabelText('上传文件或图片')) as HTMLInputElement;
    const pdfFile = new File(['pdf-bytes'], 'lab.pdf', { type: 'application/pdf' });
    fireEvent.change(fileInput, { target: { files: [pdfFile] } });

    const strip = await screen.findByLabelText('待发送观察附件');
    expect(await within(strip).findByText('存储空间不足')).toBeInTheDocument();

    const textarea = screen.getByLabelText('消息输入框');
    fireEvent.change(textarea, { target: { value: '请看化验单' } });

    // Send button is disabled and Enter does not submit zombie
    const sendBtn = screen.getByRole('button', { name: '发送' });
    expect(sendBtn).toBeDisabled();
    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(chatCalled).toBe(false);

    // Retry single failed item -> succeeds and unblocks send
    fireEvent.click(within(strip).getByRole('button', { name: '重试 lab.pdf' }));
    await waitFor(() => expect(sendBtn).toBeEnabled());
    expect(attempt).toBe(2);

    // Remove item cleanly leaves empty strip and keeps text draft intact
    fireEvent.click(within(strip).getByRole('button', { name: '移除 lab.pdf' }));
    expect(screen.queryByLabelText('待发送观察附件')).not.toBeInTheDocument();
    expect(textarea).toHaveValue('请看化验单');
  });

  it('allows image uploads without input_modalities lock notice, keeps observation badge, and handles drop errors gracefully', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) {
        return jsonResponse({ ...makeMockHealth(), input_modalities: ['text'] });
      }
      if (url.endsWith('/api/provider/config')) {
        return jsonResponse({ ...makeMockProviderConfig(), input_modalities: ['text'] });
      }
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      if (url.endsWith('/api/attachments?filename=ecg.png') && init?.method === 'POST') {
        return jsonResponse({
          id: 'sha-ecg.png',
          filename: 'ecg.png',
          mime_type: 'image/png',
          sha256: 'sha-ecg',
          bytes: 4,
          kind: 'image',
          url: '/api/attachments/sha-ecg.png',
        });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);
    const fileInput = (await screen.findByLabelText('上传文件或图片')) as HTMLInputElement;
    const ecgFile = new File([new Uint8Array([1, 2, 3, 4])], 'ecg.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [ecgFile] } });

    const strip = await screen.findByLabelText('待发送观察附件');
    expect(
      within(strip).queryByText('当前模型不支持图像输入，图片将仅作占位记录'),
    ).not.toBeInTheDocument();
    expect(within(strip).getByText('仅作观察参考 · 非绿灯')).toBeInTheDocument();

    // Simulate failing drag-and-drop entry read
    const dropZone = strip.parentElement!;
    fireEvent.drop(dropZone, {
      dataTransfer: {
        items: [
          {
            webkitGetAsEntry: () => ({
              isFile: true,
              isDirectory: false,
              name: 'broken.pdf',
              file: (_ok: unknown, errCb: (err: unknown) => void) =>
                errCb(new Error('无法读取本地文件')),
            }),
          },
        ],
        files: [],
      },
    });

    expect(await screen.findByRole('alert')).toHaveTextContent('拖入内容读取失败：无法读取本地文件');
  });

  it('uploads files dropped directly onto the composer and falls back cleanly to dataTransfer.files', async () => {
    const uploadedUrls: string[] = [];

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.endsWith('/api/health')) return jsonResponse(makeMockHealth());
      if (url.endsWith('/api/provider/config')) return jsonResponse(makeMockProviderConfig());
      if (url.endsWith('/api/ledgers')) return jsonResponse({ ok: true, ledgers: [] });
      if (url.endsWith('/api/sessions')) return jsonResponse({ ok: true, sessions: [] });
      if (url.includes('/api/attachments?filename=') && init?.method === 'POST') {
        uploadedUrls.push(url);
        return jsonResponse({
          id: 'sha-drop-report.pdf',
          filename: 'report.pdf',
          mime_type: 'application/pdf',
          sha256: 'sha-drop',
          bytes: 12,
          kind: 'file',
          url: '/api/attachments/sha-drop-report.pdf',
        });
      }
      return jsonResponse({ ok: false, error: `Unexpected ${url}` }, 404);
    });

    render(<App />);
    const textarea = await screen.findByLabelText('消息输入框');
    const dropZone = textarea.parentElement!;
    const droppedFile = new File(['drop-content'], 'report.pdf', { type: 'application/pdf' });

    fireEvent.dragEnter(dropZone, {
      dataTransfer: { types: ['Files'], files: [droppedFile] },
    });
    expect(dropZone).toHaveAttribute('data-dragging', 'true');

    fireEvent.drop(dropZone, {
      dataTransfer: {
        types: ['Files'],
        items: [],
        files: [droppedFile],
      },
    });
    expect(dropZone).toHaveAttribute('data-dragging', 'false');

    await waitFor(() => expect(uploadedUrls).toHaveLength(1));
    expect(uploadedUrls[0]).toMatch(/filename=report\.pdf$/);
    const strip = await screen.findByLabelText('待发送观察附件');
    expect(within(strip).getByText('report.pdf')).toBeInTheDocument();
  });
});
