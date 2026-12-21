import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

const CLINICAL_OS_BIN = process.env.CLINICAL_OS_BIN || 'clinical-os';

function startClinicalOsServer(dataDir, sourceDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      CLINICAL_OS_BIN,
      ['--data-dir', dataDir, '--source-dir', sourceDir, '--provider', 'mock', 'serve', '--port', '0'],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    let settled = false;
    let stderrBuf = '';
    let stdoutBuf = '';

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error(`Timed out waiting for clinical-os startup. stdout=${stdoutBuf} stderr=${stderrBuf}`));
      }
    }, 15000);

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      const match = /clinical-os listening on (http:\/\/127\.0\.0\.1:\d+)/i.exec(stdoutBuf);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, baseUrl: match[1] });
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });

    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`clinical-os exited early with code ${code}: ${stderrBuf}`));
      }
    });
  });
}

async function expectApiError(fn, expectedStatus, expectedCode, label) {
  try {
    await fn();
  } catch (err) {
    assert.equal(err?.name, 'ApiError', `${label}: expected ApiError, got ${err?.name}`);
    assert.equal(err.status, expectedStatus, `${label}: unexpected HTTP status`);
    if (expectedCode) {
      assert.equal(err.code, expectedCode, `${label}: unexpected error code`);
    }
    return err;
  }
  assert.fail(`${label}: expected ApiError(${expectedStatus}, ${expectedCode ?? 'any'}) but request succeeded`);
}

async function loadFrontendModules(viteServer) {
  const [client, sources, ledgers, chat, sessions, attachments, reducer, gate, stateTypes, usage] =
    await Promise.all([
      viteServer.ssrLoadModule('/src/transport/client.ts'),
      viteServer.ssrLoadModule('/src/transport/sources.ts'),
      viteServer.ssrLoadModule('/src/transport/ledgers.ts'),
      viteServer.ssrLoadModule('/src/transport/chat.ts'),
      viteServer.ssrLoadModule('/src/transport/sessions.ts'),
      viteServer.ssrLoadModule('/src/transport/attachments.ts'),
      viteServer.ssrLoadModule('/src/state/reducer.ts'),
      viteServer.ssrLoadModule('/src/state/gate.ts'),
      viteServer.ssrLoadModule('/src/state/types.ts'),
      viteServer.ssrLoadModule('/src/state/usage.ts'),
    ]);

  return { client, sources, ledgers, chat, sessions, attachments, reducer, gate, stateTypes, usage };
}

async function run() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'clinical-os-m1-live-'));
  const dataDir = path.join(tmpRoot, 'data');
  const sourceDir = path.join(tmpRoot, 'sources');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(sourceDir, { recursive: true });

  fs.writeFileSync(
    path.join(sourceDir, 'hypertension-guideline.md'),
    [
      '# 成人高血压基层诊疗指南',
      '一般高血压患者降压目标为 < 140/90 mmHg。',
      '合并糖尿病或慢性肾病患者建议在耐受前提下进一步控制。',
      '随访频率：血压达标后每 3 个月随访一次。',
      '',
    ].join('\n'),
    'utf8',
  );

  const summary = [];
  let child = null;
  let viteServer = null;

  try {
    const started = await startClinicalOsServer(dataDir, sourceDir);
    child = started.child;
    const baseUrl = started.baseUrl;

    viteServer = await createServer({
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'error',
    });

    const { client, sources, ledgers, chat, sessions, attachments, reducer, gate, stateTypes, usage } =
      await loadFrontendModules(viteServer);

    // 0. Health / Workspace / Provider / Sources via real transport modules
    const health = await client.checkHealth(baseUrl);
    assert.equal(health.ok, true);
    assert.ok(health.abi_version, 'Expected abi_version in /api/health');
    assert.equal(health.provider, 'mock');

    const workspace = await sources.getWorkspaceStatus(baseUrl);
    assert.equal(workspace.ok, true);
    assert.ok(Array.isArray(workspace.plugins));

    const providerCfg = await sources.getProviderConfig(baseUrl);
    assert.equal(providerCfg.provider, 'mock');
    assert.ok(Array.isArray(providerCfg.input_modalities));

    const sourcesRes = await sources.listSources(baseUrl);
    assert.equal(sourcesRes.ok, true);
    assert.ok(sourcesRes.files.some((f) => f.rel_path === 'hypertension-guideline.md'));

    summary.push({
      check: 'Health/Workspace/Sources',
      status: 'PASS',
      detail: `${health.provider}/${health.model} (abi=${health.abi_version}) via src/transport/*`,
    });

    // Create ledger via real transport
    const createdLedger = await ledgers.createLedger('M1 Live Acceptance', baseUrl);
    const ledgerId = createdLedger.ledger_id;

    let appState = reducer.createInitialAppState();

    // 1. PASS branch -> PUT proposal -> real preview -> deriveGateState + extractAckBinding -> merge 200 -> reducer receipt
    const passBranch = 'work/pass-case';
    await ledgers.createBranch(ledgerId, passBranch, baseUrl);
    await ledgers.writeBranchFile(
      ledgerId,
      passBranch,
      { path: 'visit-pass.md', content: '一般高血压患者降压目标为 < 140/90 mmHg。\n' },
      baseUrl,
    );
    await ledgers.saveBranchProposal(
      ledgerId,
      passBranch,
      {
        kind: 'entry',
        occurred_at: '2026-12-18T10:00:00Z',
        summary: 'PASS 引文核验病程',
        claims: [
          {
            id: 'q-pass',
            kind: 'verify_quote',
            rel_path: 'hypertension-guideline.md',
            quote: '一般高血压患者降压目标为 < 140/90 mmHg。',
          },
        ],
      },
      baseUrl,
    );

    const passPreview = await ledgers.previewBranch(ledgerId, passBranch, true, baseUrl);
    const passReport = passPreview.report ?? passPreview.preview.verify_report;
    const passGate = gate.deriveGateState(passReport);
    assert.equal(passGate.state, 'PASS');
    assert.equal(passGate.canMerge, true);
    assert.equal(passGate.requiresAck, false);
    assert.ok(passReport.results[0].context_excerpt.includes('> '));

    const passBinding = gate.extractAckBinding(passPreview);
    assert.ok(passBinding);
    assert.equal(passBinding.branchHead, passPreview.preview.branch_head);
    assert.equal(passBinding.mainHead, passPreview.preview.main_head);
    assert.equal(passBinding.reportSha256, passReport.report_sha256);

    const passKey = stateTypes.makeCaseThreadKey(ledgerId, passBranch, null);
    appState = reducer.appReducer(appState, {
      type: 'SET_PREVIEW',
      threadKey: passKey,
      preview: passPreview,
    });
    assert.equal(appState.threads[passKey]?.preview?.preview.branch_head, passPreview.preview.branch_head);
    assert.equal(
      gate.extractAckBinding(appState.threads[passKey]?.preview)?.reportSha256,
      passReport.report_sha256,
    );

    const passMerge = await ledgers.mergeBranch(
      ledgerId,
      passBranch,
      {
        expected_branch_head: passPreview.preview.branch_head,
        expected_main_head: passPreview.preview.main_head,
        kind: 'entry',
        occurred_at: '2026-12-18T10:00:00Z',
        subject: 'PASS 引文核验病程',
        extra_trailers: [['X-Clinical-Encounter', 'outpatient']],
        delete_branch: true,
      },
      baseUrl,
    );
    assert.equal(passMerge.outcome.branch_deleted, true);

    appState = reducer.appReducer(appState, {
      type: 'RECORD_MERGE_SUCCESS',
      threadKey: passKey,
      receiptId: 'rcpt-pass',
      subject: 'PASS 引文核验病程',
      clinicalKind: 'entry',
      occurredAt: '2026-12-18T10:00:00Z',
      mergeCommitOid: passMerge.outcome.merge_commit_oid,
      mergedBranchOid: passMerge.outcome.merged_branch_oid,
      previousMainOid: passMerge.outcome.previous_main_oid,
      reportSha256: passMerge.outcome.report.report_sha256,
      branchName: passBranch,
    });
    assert.ok(appState.threads[passKey]?.messages.some((m) => m.kind === 'system_receipt'));
    summary.push({ check: 'PASS (green)', status: 'PASS', detail: 'PUT proposal + gate=PASS + X-Clinical-Encounter + 200 merge' });

    // 2. FAIL branch -> deriveGateState=FAIL -> ApiError(422) even with acknowledge_unverified=true
    const failBranch = 'work/fail-case';
    await ledgers.createBranch(ledgerId, failBranch, baseUrl);
    await ledgers.writeBranchFile(
      ledgerId,
      failBranch,
      { path: 'visit-fail.md', content: '错误引用 < 120/70 mmHg\n' },
      baseUrl,
    );
    await ledgers.saveBranchProposal(
      ledgerId,
      failBranch,
      {
        kind: 'entry',
        occurred_at: '2026-12-18T10:05:00Z',
        summary: 'FAIL 阻断测试',
        claims: [
          {
            id: 'q-fail',
            kind: 'verify_quote',
            rel_path: 'hypertension-guideline.md',
            quote: '一般高血压患者降压目标为 < 120/70 mmHg。',
          },
        ],
      },
      baseUrl,
    );

    const failPreview = await ledgers.previewBranch(ledgerId, failBranch, true, baseUrl);
    const failGate = gate.deriveGateState(failPreview.report ?? failPreview.preview.verify_report);
    assert.equal(failGate.state, 'FAIL');
    assert.equal(failGate.canMerge, false);

    await expectApiError(
      () =>
        ledgers.mergeBranch(
          ledgerId,
          failBranch,
          {
            expected_branch_head: failPreview.preview.branch_head,
            expected_main_head: failPreview.preview.main_head,
            kind: 'entry',
            occurred_at: '2026-12-18T10:05:00Z',
            subject: 'FAIL 阻断测试',
            acknowledge_unverified: true,
          },
          baseUrl,
        ),
      422,
      'verification_failed_blocked',
      'FAIL branch merge',
    );
    summary.push({ check: 'FAIL (red)', status: 'PASS', detail: 'gate=FAIL + ApiError 422 even with ack=true' });

    // 3. UNVERIFIED branch -> gate=UNVERIFIED -> 428 without ack -> 200 with ack + stale preview clearing
    const yellowBranch = 'work/yellow-case';
    await ledgers.createBranch(ledgerId, yellowBranch, baseUrl);
    await ledgers.writeBranchFile(
      ledgerId,
      yellowBranch,
      { path: 'visit-yellow.md', content: '缺失真源引文记录\n' },
      baseUrl,
    );
    await ledgers.saveBranchProposal(
      ledgerId,
      yellowBranch,
      {
        kind: 'entry',
        occurred_at: '2026-12-18T10:10:00Z',
        summary: 'UNVERIFIED 测试',
        claims: [
          {
            id: 'q-missing',
            kind: 'verify_quote',
            rel_path: 'nonexistent-source.md',
            quote: '缺失引用',
          },
        ],
      },
      baseUrl,
    );

    const yellowPreview = await ledgers.previewBranch(ledgerId, yellowBranch, true, baseUrl);
    const yellowGate = gate.deriveGateState(yellowPreview.report ?? yellowPreview.preview.verify_report);
    assert.equal(yellowGate.state, 'UNVERIFIED');
    assert.equal(yellowGate.canMerge, false);
    assert.equal(yellowGate.requiresAck, true);

    const yellowKey = stateTypes.makeCaseThreadKey(ledgerId, yellowBranch, null);
    appState = reducer.appReducer(appState, {
      type: 'SET_PREVIEW',
      threadKey: yellowKey,
      preview: yellowPreview,
    });
    appState = reducer.appReducer(appState, {
      type: 'SET_ACK_BINDING',
      threadKey: yellowKey,
      acknowledged: true,
    });
    assert.ok(appState.threads[yellowKey]?.preview);
    assert.ok(appState.threads[yellowKey]?.ackBinding);

    // Verify MARK_DRAFT_SAVED with a new HEAD clears stale preview & ackBinding immediately
    appState = reducer.appReducer(appState, {
      type: 'MARK_DRAFT_SAVED',
      threadKey: yellowKey,
      newHeadOid: `${yellowPreview.preview.branch_head}-stale-check`,
    });
    assert.equal(appState.threads[yellowKey]?.preview, null);
    assert.equal(appState.threads[yellowKey]?.ackBinding, null);

    await expectApiError(
      () =>
        ledgers.mergeBranch(
          ledgerId,
          yellowBranch,
          {
            expected_branch_head: yellowPreview.preview.branch_head,
            expected_main_head: yellowPreview.preview.main_head,
            kind: 'entry',
            occurred_at: '2026-12-18T10:10:00Z',
            subject: 'UNVERIFIED 测试',
          },
          baseUrl,
        ),
      428,
      'unverified_requires_ack',
      'UNVERIFIED merge without ack',
    );

    const yellow200 = await ledgers.mergeBranch(
      ledgerId,
      yellowBranch,
      {
        expected_branch_head: yellowPreview.preview.branch_head,
        expected_main_head: yellowPreview.preview.main_head,
        kind: 'entry',
        occurred_at: '2026-12-18T10:10:00Z',
        subject: 'UNVERIFIED 测试',
        acknowledge_unverified: true,
        delete_branch: true,
      },
      baseUrl,
    );
    assert.equal(yellow200.ok, true);
    summary.push({
      check: 'UNVERIFIED (yellow)',
      status: 'PASS',
      detail: 'gate=UNVERIFIED + stale preview clear + 428->200',
    });

    // 4. PURE_CLINICAL (0/0/0) -> gate=PURE_CLINICAL -> 200 -> empty-body correction 403 policy_denied -> with-body correction 200
    const pureBranch = 'work/pure-case';
    await ledgers.createBranch(ledgerId, pureBranch, baseUrl);
    await ledgers.writeBranchFile(
      ledgerId,
      pureBranch,
      { path: 'pure.md', content: '患者主诉偶发头晕，嘱复查。\n' },
      baseUrl,
    );
    const purePreview = await ledgers.previewBranch(ledgerId, pureBranch, true, baseUrl);
    const pureGate = gate.deriveGateState(purePreview.report ?? purePreview.preview.verify_report);
    assert.equal(pureGate.state, 'PURE_CLINICAL');
    assert.equal(pureGate.canMerge, true);
    assert.equal(pureGate.requiresAck, false);

    const pureMerge = await ledgers.mergeBranch(
      ledgerId,
      pureBranch,
      {
        expected_branch_head: purePreview.preview.branch_head,
        expected_main_head: purePreview.preview.main_head,
        kind: 'entry',
        occurred_at: '2026-12-18T10:15:00Z',
        subject: '纯临床记录病程',
        delete_branch: true,
      },
      baseUrl,
    );
    const pureCommitOid = pureMerge.outcome.merge_commit_oid;

    const corrBranch = 'work/corr-case';
    await ledgers.createBranch(ledgerId, corrBranch, baseUrl);
    await ledgers.writeBranchFile(
      ledgerId,
      corrBranch,
      { path: 'pure.md', content: '红字冲正：修正头晕起病时间为 3 天前。\n' },
      baseUrl,
    );
    const corrPreview = await ledgers.previewBranch(ledgerId, corrBranch, true, baseUrl);

    // Slot 2 ClinicalGatePolicy: empty body on correction must be blocked with 403 policy_denied
    await expectApiError(
      () =>
        ledgers.mergeBranch(
          ledgerId,
          corrBranch,
          {
            expected_branch_head: corrPreview.preview.branch_head,
            expected_main_head: corrPreview.preview.main_head,
            kind: 'correction',
            corrects_commit: pureCommitOid,
            occurred_at: '2026-12-18T10:20:00Z',
            subject: '冲正纯临床记录时间',
            body: '',
            delete_branch: false,
          },
          baseUrl,
        ),
      403,
      'policy_denied',
      'Correction merge without body',
    );

    const corrMerge = await ledgers.mergeBranch(
      ledgerId,
      corrBranch,
      {
        expected_branch_head: corrPreview.preview.branch_head,
        expected_main_head: corrPreview.preview.main_head,
        kind: 'correction',
        corrects_commit: pureCommitOid,
        occurred_at: '2026-12-18T10:20:00Z',
        subject: '冲正纯临床记录时间',
        body: '追问病史核实起病时间为 3 天前',
        delete_branch: true,
      },
      baseUrl,
    );
    assert.equal(corrMerge.ok, true);

    const ledgerDetail = await ledgers.getLedger(ledgerId, baseUrl);
    assert.ok(
      ['unchecked', 'monotonic', 'external_rewrite_detected'].includes(ledgerDetail.main_monotonicity.status),
      `Unexpected main_monotonicity.status: ${ledgerDetail.main_monotonicity.status}`,
    );
    assert.ok(Array.isArray(ledgerDetail.stale_locks));
    summary.push({
      check: 'PURE_CLINICAL + Slot 2 correction',
      status: 'PASS',
      detail: `gate=PURE_CLINICAL + empty-body 403 policy_denied + with-body 200`,
    });

    // 5. Real streamChat SSE -> appReducer + usage.ts + scoped restore + compact + attachments
    const chatBranch = 'work/chat-1';
    await ledgers.createBranch(ledgerId, chatBranch, baseUrl);
    const chatKey = stateTypes.makeCaseThreadKey(ledgerId, chatBranch, null);
    const turnId = 'live-turn-1';
    appState = reducer.appReducer(appState, {
      type: 'START_TURN',
      threadKey: chatKey,
      turnId,
      userMessageId: 'live-user-1',
      content: '请整理本次随访要点',
      baselineBranchHead: null,
      startedAt: Date.now(),
    });

    const receivedEventTypes = [];
    const { sessionId: sid } = await chat.streamChat(
      { message: '请整理本次随访要点', ledger_id: ledgerId, branch: chatBranch },
      {
        onSessionId: (id) => {
          appState = reducer.appReducer(appState, {
            type: 'SET_THREAD_SESSION_ID',
            threadKey: chatKey,
            sessionId: id,
          });
        },
        onEvent: (event) => {
          receivedEventTypes.push(event.type);
          appState = reducer.appReducer(appState, {
            type: 'STREAM_EVENT',
            threadKey: chatKey,
            turnId,
            event,
          });
        },
        onParseError: (raw, err) => {
          throw new Error(`SSE parse error on real backend payload: ${raw} (${String(err)})`);
        },
      },
      undefined,
      baseUrl,
    );

    assert.ok(sid, 'Expected x-luoyin-session-id header from real /api/chat');
    assert.ok(receivedEventTypes.includes('done'), `Expected done event, got: ${receivedEventTypes.join(', ')}`);

    const streamedThread = appState.threads[chatKey];
    const assistantMsg = streamedThread?.messages.find((m) => m.kind === 'assistant');
    assert.ok(assistantMsg && assistantMsg.kind === 'assistant');
    assert.equal(assistantMsg.status, 'done');
    assert.ok(
      assistantMsg.steps.every((s) => typeof s.toolName === 'string' && s.toolName.length > 0),
      'Detected ghost tool step with empty/undefined toolName from real SSE stream',
    );
    if (streamedThread.usage) {
      const effectiveCtx = usage.computeEffectiveContextTokens(streamedThread.usage, health.provider);
      const hitPct = usage.computeCacheHitPercent(streamedThread.usage, health.provider);
      assert.ok(effectiveCtx === null || (Number.isFinite(effectiveCtx) && effectiveCtx >= 0));
      assert.ok(hitPct === null || (Number.isFinite(hitPct) && hitPct >= 0 && hitPct <= 100));
    }

    const scopedList = await sessions.listSessions({ ledger_id: ledgerId, branch: chatBranch }, baseUrl);
    assert.ok(scopedList.includes(sid));

    const scopedGet = await sessions.getSession(sid, { ledger_id: ledgerId, branch: chatBranch }, baseUrl);
    assert.ok(scopedGet.records.some((r) => r.type === 'user_message' || r.type === 'user_msg'));
    assert.ok(scopedGet.records.some((r) => r.type === 'assistant_turn'));

    const scopedRestore = await sessions.restoreSession(sid, { ledger_id: ledgerId, branch: chatBranch }, baseUrl);
    assert.ok(scopedRestore.records.length >= 2);

    const restoredKey = stateTypes.makeCaseThreadKey(ledgerId, chatBranch, sid);
    appState = reducer.appReducer(appState, {
      type: 'HYDRATE_RESTORED_SESSION',
      threadKey: restoredKey,
      sessionId: sid,
      records: scopedRestore.records,
    });
    const restoredMessages = appState.threads[restoredKey]?.messages ?? [];
    assert.ok(restoredMessages.some((m) => m.kind === 'user'));
    assert.ok(restoredMessages.some((m) => m.kind === 'assistant'));

    const compactRes = await sessions.compactSession(
      { ledger_id: ledgerId, branch: chatBranch, session_id: sid },
      baseUrl,
    );
    assert.equal(compactRes.ok, true);
    assert.equal(typeof compactRes.compacted, 'boolean');

    // Attachments & 3-step folder upload via real transport
    const tinyPng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const attUpload = await attachments.uploadAttachment(tinyPng, 'xray.png', 'image/png', baseUrl);
    assert.equal(attUpload.filename, 'xray.png');
    assert.equal(attUpload.kind, 'image');

    const attRead = await fetch(attachments.getAttachmentUrl(attUpload.id, baseUrl));
    assert.equal(attRead.status, 200);
    assert.equal(attRead.headers.get('content-type'), 'image/png');
    const readBuf = new Uint8Array(await attRead.arrayBuffer());
    assert.equal(Buffer.compare(Buffer.from(readBuf), Buffer.from(tinyPng)), 0);

    let folderDetail = 'folder=skipped(405)';
    try {
      const folderCreate = await attachments.createAttachmentFolder('labs', baseUrl);
      const folderFile = await attachments.uploadFolderFile(
        folderCreate.id,
        'sub/lab.txt',
        new TextEncoder().encode('WBC 6.4'),
        'text/plain',
        baseUrl,
      );
      assert.equal(folderFile.rel_path, 'sub/lab.txt');

      const folderFinal = await attachments.finalizeAttachmentFolder(folderCreate.id, baseUrl);
      assert.equal(folderFinal.kind, 'folder');
      assert.equal(folderFinal.file_count, 1);
      folderDetail = 'folder=PASS';
    } catch (err) {
      if (!(err?.name === 'ApiError' && err.status === 405)) {
        throw err;
      }
    }

    summary.push({
      check: 'SSE/Reducer/Restore/Compact/Attachments',
      status: 'PASS',
      detail: `events=[${[...new Set(receivedEventTypes)].join(',')}] compacted=${compactRes.compacted} ${folderDetail}`,
    });

    console.log('\nClinical-OS Studio M1 Live Acceptance Summary (Real Frontend Transport + State):');
    console.table(summary);
  } finally {
    if (viteServer) {
      await viteServer.close();
    }
    if (child && !child.killed) {
      child.kill();
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('Live acceptance failed:', err);
  process.exit(1);
});
