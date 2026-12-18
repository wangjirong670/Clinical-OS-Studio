import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

function utf8Hex(str) {
  return Buffer.from(str, 'utf8').toString('hex');
}

function writeProposalSeed(dataDir, caseName, branchName, payload) {
  const propDir = path.join(dataDir, 'cases', caseName, '.git', 'clinical-proposals');
  fs.mkdirSync(propDir, { recursive: true });
  const target = path.join(propDir, `${utf8Hex(branchName)}.json`);
  fs.writeFileSync(target, JSON.stringify(payload, null, 2), 'utf8');
}

function startClinicalOsServer(dataDir, sourceDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      'clinical-os',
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
      const match = /Clinical-OS listening on (http:\/\/127\.0\.0\.1:\d+)/.exec(stdoutBuf);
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
  const [client, sources, cases, chat, sessions, attachments, reducer, gate, stateTypes, usage] =
    await Promise.all([
      viteServer.ssrLoadModule('/src/transport/client.ts'),
      viteServer.ssrLoadModule('/src/transport/sources.ts'),
      viteServer.ssrLoadModule('/src/transport/cases.ts'),
      viteServer.ssrLoadModule('/src/transport/chat.ts'),
      viteServer.ssrLoadModule('/src/transport/sessions.ts'),
      viteServer.ssrLoadModule('/src/transport/attachments.ts'),
      viteServer.ssrLoadModule('/src/state/reducer.ts'),
      viteServer.ssrLoadModule('/src/state/gate.ts'),
      viteServer.ssrLoadModule('/src/state/types.ts'),
      viteServer.ssrLoadModule('/src/state/usage.ts'),
    ]);

  return { client, sources, cases, chat, sessions, attachments, reducer, gate, stateTypes, usage };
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

    const { client, sources, cases, chat, sessions, attachments, reducer, gate, stateTypes, usage } =
      await loadFrontendModules(viteServer);

    // 0. Health / Workspace / Provider / Sources via real transport modules
    const health = await client.checkHealth(baseUrl);
    assert.equal(health.ok, true);
    assert.equal(health.provider, 'mock');

    const workspace = await sources.getWorkspaceStatus(baseUrl);
    assert.equal(workspace.ok, true);
    assert.equal(workspace.provider, 'mock');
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
      detail: `${health.provider}/${health.model} via src/transport/*`,
    });

    // Create case via real transport
    const createdCase = await cases.createCase('M1 Live Acceptance', baseUrl);
    const caseId = createdCase.case_id;
    const caseName = createdCase.name;

    let appState = reducer.createInitialAppState();

    // 1. PASS branch -> real preview -> deriveGateState + extractAckBinding -> merge 200 -> reducer receipt
    const passBranch = 'work/pass-case';
    await cases.createBranch(caseId, passBranch, baseUrl);
    const passWrite = await cases.writeBranchFile(
      caseId,
      passBranch,
      { path: 'visit-pass.md', content: '一般高血压患者降压目标为 < 140/90 mmHg。\n' },
      baseUrl,
    );
    writeProposalSeed(dataDir, caseName, passBranch, {
      declared_at_head: passWrite.new_head_oid,
      kind: 'visit',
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
      updated_at: '2026-12-18T10:00:00Z',
    });

    const passPreview = await cases.previewBranch(caseId, passBranch, true, baseUrl);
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

    const passKey = stateTypes.makeCaseThreadKey(caseId, passBranch, null);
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

    const passMerge = await cases.mergeBranch(
      caseId,
      passBranch,
      {
        expected_branch_head: passPreview.preview.branch_head,
        expected_main_head: passPreview.preview.main_head,
        kind: 'visit',
        occurred_at: '2026-12-18T10:00:00Z',
        subject: 'PASS 引文核验病程',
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
      clinicalKind: 'visit',
      occurredAt: '2026-12-18T10:00:00Z',
      mergeCommitOid: passMerge.outcome.merge_commit_oid,
      mergedBranchOid: passMerge.outcome.merged_branch_oid,
      previousMainOid: passMerge.outcome.previous_main_oid,
      reportSha256: passMerge.outcome.report.report_sha256,
      branchName: passBranch,
    });
    assert.ok(appState.threads[passKey]?.messages.some((m) => m.kind === 'system_receipt'));
    summary.push({ check: 'PASS (green)', status: 'PASS', detail: 'gate=PASS + context_excerpt + 200 merge + receipt' });

    // 2. FAIL branch -> deriveGateState=FAIL -> ApiError(422) even with acknowledge_unverified=true
    const failBranch = 'work/fail-case';
    await cases.createBranch(caseId, failBranch, baseUrl);
    const failWrite = await cases.writeBranchFile(
      caseId,
      failBranch,
      { path: 'visit-fail.md', content: '错误引用 < 120/70 mmHg\n' },
      baseUrl,
    );
    writeProposalSeed(dataDir, caseName, failBranch, {
      declared_at_head: failWrite.new_head_oid,
      kind: 'visit',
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
      updated_at: '2026-12-18T10:05:00Z',
    });

    const failPreview = await cases.previewBranch(caseId, failBranch, true, baseUrl);
    const failGate = gate.deriveGateState(failPreview.report ?? failPreview.preview.verify_report);
    assert.equal(failGate.state, 'FAIL');
    assert.equal(failGate.canMerge, false);

    await expectApiError(
      () =>
        cases.mergeBranch(
          caseId,
          failBranch,
          {
            expected_branch_head: failPreview.preview.branch_head,
            expected_main_head: failPreview.preview.main_head,
            kind: 'visit',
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
    await cases.createBranch(caseId, yellowBranch, baseUrl);
    const yellowWrite = await cases.writeBranchFile(
      caseId,
      yellowBranch,
      { path: 'visit-yellow.md', content: '缺失真源引文记录\n' },
      baseUrl,
    );
    writeProposalSeed(dataDir, caseName, yellowBranch, {
      declared_at_head: yellowWrite.new_head_oid,
      kind: 'visit',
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
      updated_at: '2026-12-18T10:10:00Z',
    });

    const yellowPreview = await cases.previewBranch(caseId, yellowBranch, true, baseUrl);
    const yellowGate = gate.deriveGateState(yellowPreview.report ?? yellowPreview.preview.verify_report);
    assert.equal(yellowGate.state, 'UNVERIFIED');
    assert.equal(yellowGate.canMerge, false);
    assert.equal(yellowGate.requiresAck, true);

    const yellowKey = stateTypes.makeCaseThreadKey(caseId, yellowBranch, null);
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
        cases.mergeBranch(
          caseId,
          yellowBranch,
          {
            expected_branch_head: yellowPreview.preview.branch_head,
            expected_main_head: yellowPreview.preview.main_head,
            kind: 'visit',
            occurred_at: '2026-12-18T10:10:00Z',
            subject: 'UNVERIFIED 测试',
          },
          baseUrl,
        ),
      428,
      'unverified_requires_ack',
      'UNVERIFIED merge without ack',
    );

    const yellow200 = await cases.mergeBranch(
      caseId,
      yellowBranch,
      {
        expected_branch_head: yellowPreview.preview.branch_head,
        expected_main_head: yellowPreview.preview.main_head,
        kind: 'visit',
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

    // 4. PURE_CLINICAL (0/0/0) -> gate=PURE_CLINICAL -> 200 -> correction merge -> case detail check
    const pureBranch = 'work/pure-case';
    await cases.createBranch(caseId, pureBranch, baseUrl);
    await cases.writeBranchFile(
      caseId,
      pureBranch,
      { path: 'pure.md', content: '患者主诉偶发头晕，嘱复查。\n' },
      baseUrl,
    );
    const purePreview = await cases.previewBranch(caseId, pureBranch, true, baseUrl);
    const pureGate = gate.deriveGateState(purePreview.report ?? purePreview.preview.verify_report);
    assert.equal(pureGate.state, 'PURE_CLINICAL');
    assert.equal(pureGate.canMerge, true);
    assert.equal(pureGate.requiresAck, false);

    const pureMerge = await cases.mergeBranch(
      caseId,
      pureBranch,
      {
        expected_branch_head: purePreview.preview.branch_head,
        expected_main_head: purePreview.preview.main_head,
        kind: 'visit',
        occurred_at: '2026-12-18T10:15:00Z',
        subject: '纯临床记录病程',
        delete_branch: true,
      },
      baseUrl,
    );
    const pureCommitOid = pureMerge.outcome.merge_commit_oid;

    const corrBranch = 'work/corr-case';
    await cases.createBranch(caseId, corrBranch, baseUrl);
    await cases.writeBranchFile(
      caseId,
      corrBranch,
      { path: 'pure.md', content: '红字冲正：修正头晕起病时间为 3 天前。\n' },
      baseUrl,
    );
    const corrPreview = await cases.previewBranch(caseId, corrBranch, true, baseUrl);
    const corrMerge = await cases.mergeBranch(
      caseId,
      corrBranch,
      {
        expected_branch_head: corrPreview.preview.branch_head,
        expected_main_head: corrPreview.preview.main_head,
        kind: 'correction',
        corrects_commit: pureCommitOid,
        occurred_at: '2026-12-18T10:20:00Z',
        subject: '冲正纯临床记录时间',
        delete_branch: true,
      },
      baseUrl,
    );
    assert.equal(corrMerge.ok, true);

    const caseDetail = await cases.getCase(caseId, baseUrl);
    const corrHistory = caseDetail.main_history.find(
      (h) => h.commit_oid === corrMerge.outcome.merge_commit_oid,
    );
    assert.equal(corrHistory?.trailers?.corrects_commit, pureCommitOid);
    assert.ok(
      ['unchecked', 'monotonic', 'external_rewrite_detected'].includes(caseDetail.main_monotonicity.status),
      `Unexpected main_monotonicity.status: ${caseDetail.main_monotonicity.status}`,
    );
    assert.ok(Array.isArray(caseDetail.stale_locks));
    summary.push({
      check: 'PURE_CLINICAL + correction',
      status: 'PASS',
      detail: `gate=PURE_CLINICAL + corrects_commit + monotonicity=${caseDetail.main_monotonicity.status}`,
    });

    // 5. Real streamChat SSE -> appReducer + usage.ts + scoped restore + compact + attachments
    const chatBranch = 'work/chat-1';
    await cases.createBranch(caseId, chatBranch, baseUrl);
    const chatKey = stateTypes.makeCaseThreadKey(caseId, chatBranch, null);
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
      { message: '请整理本次随访要点', case_id: caseId, branch: chatBranch },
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

    assert.ok(sid, 'Expected x-clinical-session-id header from real /api/chat');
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

    const scopedList = await sessions.listSessions({ case_id: caseId, branch: chatBranch }, baseUrl);
    assert.ok(scopedList.includes(sid));

    const scopedGet = await sessions.getSession(sid, { case_id: caseId, branch: chatBranch }, baseUrl);
    assert.ok(scopedGet.records.some((r) => r.type === 'user_msg'));
    assert.ok(scopedGet.records.some((r) => r.type === 'assistant_turn'));

    const scopedRestore = await sessions.restoreSession(sid, { case_id: caseId, branch: chatBranch }, baseUrl);
    assert.ok(scopedRestore.records.length >= 2);

    const restoredKey = stateTypes.makeCaseThreadKey(caseId, chatBranch, sid);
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
      { case_id: caseId, branch: chatBranch, session_id: sid },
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

    summary.push({
      check: 'SSE/Reducer/Restore/Compact/Attachments',
      status: 'PASS',
      detail: `events=[${[...new Set(receivedEventTypes)].join(',')}] compacted=${compactRes.compacted}`,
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
