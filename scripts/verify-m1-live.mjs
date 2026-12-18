import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function utf8Hex(str) {
  return Buffer.from(str, 'utf8').toString('hex');
}

function writeProposalSeed(dataDir, caseName, branchName, payload) {
  const propDir = path.join(dataDir, 'cases', caseName, '.git', 'clinical-proposals');
  fs.mkdirSync(propDir, { recursive: true });
  const target = path.join(propDir, `${utf8Hex(branchName)}.json`);
  fs.writeFileSync(target, JSON.stringify(payload, null, 2), 'utf8');
}

async function apiJson(baseUrl, reqPath, init = {}) {
  const res = await fetch(`${baseUrl}${reqPath}`, init);
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, json, raw: text };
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

  try {
    const started = await startClinicalOsServer(dataDir, sourceDir);
    child = started.child;
    const baseUrl = started.baseUrl;

    // 0. Health check
    const health = await apiJson(baseUrl, '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json?.ok, true);
    assert.equal(health.json?.provider, 'mock');
    summary.push({ check: 'Health', status: 'PASS', detail: `${health.json.provider}/${health.json.model}` });

    // Create case
    const caseRes = await apiJson(baseUrl, '/api/cases', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'M1 Live Acceptance' }),
    });
    assert.equal(caseRes.status, 201);
    const caseId = caseRes.json.case.case_id;
    const caseName = caseRes.json.case.name;

    // 1. PASS branch -> preview + merge 200 without ack
    const passBranch = 'work/pass-case';
    await apiJson(baseUrl, `/api/cases/${caseId}/branches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: passBranch }),
    });
    const passWrite = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(passBranch)}/files`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          path: 'visit-pass.md',
          content: '一般高血压患者降压目标为 < 140/90 mmHg。\n',
        }),
      },
    );
    assert.equal(passWrite.status, 200);
    writeProposalSeed(dataDir, caseName, passBranch, {
      declared_at_head: passWrite.json.new_head_oid,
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

    const passPreview = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(passBranch)}/preview`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ run_verification: true }),
      },
    );
    assert.equal(passPreview.status, 200);
    assert.equal(passPreview.json.report.overall_status, 'PASS');
    assert.ok(passPreview.json.report.pass_count > 0);
    assert.ok(passPreview.json.report.results[0].context_excerpt.includes('> '));
    assert.ok(passPreview.json.preview.branch_head);
    assert.ok(passPreview.json.preview.main_head);
    assert.ok(passPreview.json.report.report_sha256);

    const passMerge = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(passBranch)}/merge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expected_branch_head: passPreview.json.preview.branch_head,
          expected_main_head: passPreview.json.preview.main_head,
          kind: 'visit',
          occurred_at: '2026-12-18T10:00:00Z',
          subject: 'PASS 引文核验病程',
          delete_branch: true,
        }),
      },
    );
    assert.equal(passMerge.status, 200);
    assert.equal(passMerge.json.outcome.branch_deleted, true);
    summary.push({ check: 'PASS (green)', status: 'PASS', detail: 'context_excerpt > anchor + 200 merge' });

    // 2. FAIL branch -> merge even with acknowledge_unverified: true returns 422
    const failBranch = 'work/fail-case';
    await apiJson(baseUrl, `/api/cases/${caseId}/branches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: failBranch }),
    });
    const failWrite = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(failBranch)}/files`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: 'visit-fail.md', content: '错误引用 < 120/70 mmHg\n' }),
      },
    );
    writeProposalSeed(dataDir, caseName, failBranch, {
      declared_at_head: failWrite.json.new_head_oid,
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

    const failPreview = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(failBranch)}/preview`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ run_verification: true }),
      },
    );
    assert.equal(failPreview.json.report.overall_status, 'FAIL');
    assert.ok(failPreview.json.report.fail_count > 0);

    const failMerge = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(failBranch)}/merge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expected_branch_head: failPreview.json.preview.branch_head,
          expected_main_head: failPreview.json.preview.main_head,
          kind: 'visit',
          occurred_at: '2026-12-18T10:05:00Z',
          subject: 'FAIL 阻断测试',
          acknowledge_unverified: true,
        }),
      },
    );
    assert.equal(failMerge.status, 422);
    assert.equal(failMerge.json.code, 'verification_failed_blocked');
    summary.push({ check: 'FAIL (red)', status: 'PASS', detail: '422 verification_failed_blocked even with ack=true' });

    // 3. UNVERIFIED branch -> 428 without ack -> 200 with ack
    const yellowBranch = 'work/yellow-case';
    await apiJson(baseUrl, `/api/cases/${caseId}/branches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: yellowBranch }),
    });
    const yellowWrite = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(yellowBranch)}/files`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: 'visit-yellow.md', content: '缺失真源引文记录\n' }),
      },
    );
    writeProposalSeed(dataDir, caseName, yellowBranch, {
      declared_at_head: yellowWrite.json.new_head_oid,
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

    const yellowPreview = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(yellowBranch)}/preview`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ run_verification: true }),
      },
    );
    assert.equal(yellowPreview.json.report.overall_status, 'UNVERIFIED');
    assert.ok(yellowPreview.json.report.unverified_count > 0);

    const yellow428 = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(yellowBranch)}/merge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expected_branch_head: yellowPreview.json.preview.branch_head,
          expected_main_head: yellowPreview.json.preview.main_head,
          kind: 'visit',
          occurred_at: '2026-12-18T10:10:00Z',
          subject: 'UNVERIFIED 测试',
        }),
      },
    );
    assert.equal(yellow428.status, 428);
    assert.equal(yellow428.json.code, 'unverified_requires_ack');

    const yellow200 = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(yellowBranch)}/merge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expected_branch_head: yellowPreview.json.preview.branch_head,
          expected_main_head: yellowPreview.json.preview.main_head,
          kind: 'visit',
          occurred_at: '2026-12-18T10:10:00Z',
          subject: 'UNVERIFIED 测试',
          acknowledge_unverified: true,
          delete_branch: true,
        }),
      },
    );
    assert.equal(yellow200.status, 200);
    summary.push({ check: 'UNVERIFIED (yellow)', status: 'PASS', detail: '428 without ack -> 200 with ack' });

    // 4. PURE_CLINICAL (0/0/0) -> 200 without ack, then correction merge referencing corrects_commit
    const pureBranch = 'work/pure-case';
    await apiJson(baseUrl, `/api/cases/${caseId}/branches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: pureBranch }),
    });
    await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(pureBranch)}/files`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: 'pure.md', content: '患者主诉偶发头晕，嘱复查。\n' }),
      },
    );
    const purePreview = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(pureBranch)}/preview`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ run_verification: true }),
      },
    );
    assert.equal(purePreview.json.report.overall_status, 'UNVERIFIED');
    assert.equal(purePreview.json.report.pass_count, 0);
    assert.equal(purePreview.json.report.unverified_count, 0);
    assert.equal(purePreview.json.report.fail_count, 0);
    assert.equal(purePreview.json.report.claims_stale, false);

    const pureMerge = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(pureBranch)}/merge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expected_branch_head: purePreview.json.preview.branch_head,
          expected_main_head: purePreview.json.preview.main_head,
          kind: 'visit',
          occurred_at: '2026-12-18T10:15:00Z',
          subject: '纯临床记录病程',
          delete_branch: true,
        }),
      },
    );
    assert.equal(pureMerge.status, 200);
    const pureCommitOid = pureMerge.json.outcome.merge_commit_oid;

    const corrBranch = 'work/corr-case';
    await apiJson(baseUrl, `/api/cases/${caseId}/branches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: corrBranch }),
    });
    await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(corrBranch)}/files`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: 'pure.md', content: '红字冲正：修正头晕起病时间为 3 天前。\n' }),
      },
    );
    const corrPreview = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(corrBranch)}/preview`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ run_verification: true }),
      },
    );
    const corrMerge = await apiJson(
      baseUrl,
      `/api/cases/${caseId}/branches/${encodeURIComponent(corrBranch)}/merge`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          expected_branch_head: corrPreview.json.preview.branch_head,
          expected_main_head: corrPreview.json.preview.main_head,
          kind: 'correction',
          corrects_commit: pureCommitOid,
          occurred_at: '2026-12-18T10:20:00Z',
          subject: '冲正纯临床记录时间',
          delete_branch: true,
        }),
      },
    );
    assert.equal(corrMerge.status, 200);

    const caseDetail = await apiJson(baseUrl, `/api/cases/${caseId}`);
    assert.equal(caseDetail.status, 200);
    const corrHistory = caseDetail.json.case.main_history.find(
      (h) => h.commit_oid === corrMerge.json.outcome.merge_commit_oid,
    );
    assert.equal(corrHistory?.trailers?.corrects_commit, pureCommitOid);
    summary.push({ check: 'PURE_CLINICAL + correction', status: 'PASS', detail: '0/0/0 merge 200 + corrects_commit trailer verified' });

    // 5. SSE chat + Probe D scoped session restore + compact + attachments + folder 3-step
    const chatBranch = 'work/chat-1';
    await apiJson(baseUrl, `/api/cases/${caseId}/branches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: chatBranch }),
    });
    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ message: '请整理本次随访要点', case_id: caseId, branch: chatBranch }),
    });
    assert.equal(chatRes.status, 200);
    const sid = chatRes.headers.get('x-clinical-session-id');
    assert.ok(sid);
    const sseText = await chatRes.text();
    assert.ok(sseText.includes('"type":"done"'));

    const scopedList = await apiJson(
      baseUrl,
      `/api/sessions?case_id=${encodeURIComponent(caseId)}&branch=${encodeURIComponent(chatBranch)}`,
    );
    assert.ok(scopedList.json.sessions.includes(sid));

    const scopedGet = await apiJson(
      baseUrl,
      `/api/sessions/${encodeURIComponent(sid)}?case_id=${encodeURIComponent(caseId)}&branch=${encodeURIComponent(chatBranch)}`,
    );
    assert.ok(scopedGet.json.records.some((r) => r.type === 'user_msg'));
    assert.ok(scopedGet.json.records.some((r) => r.type === 'assistant_turn'));

    const scopedRestore = await apiJson(
      baseUrl,
      `/api/sessions/${encodeURIComponent(sid)}/restore?case_id=${encodeURIComponent(caseId)}&branch=${encodeURIComponent(chatBranch)}`,
      { method: 'POST' },
    );
    assert.equal(scopedRestore.status, 200);
    assert.ok(scopedRestore.json.records.length >= 2);

    const compactRes = await apiJson(baseUrl, '/api/sessions/compact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ case_id: caseId, branch: chatBranch, session_id: sid }),
    });
    assert.equal(compactRes.status, 200);
    assert.equal(compactRes.json.ok, true);

    const tinyPng = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const attUpload = await apiJson(baseUrl, '/api/attachments?filename=xray.png', {
      method: 'POST',
      headers: { 'Content-Type': 'image/png' },
      body: tinyPng,
    });
    assert.equal(attUpload.status, 200);
    assert.equal(attUpload.json.filename, 'xray.png');
    assert.equal(attUpload.json.kind, 'image');

    const attRead = await fetch(`${baseUrl}/api/attachments/${encodeURIComponent(attUpload.json.id)}`);
    assert.equal(attRead.status, 200);
    assert.equal(attRead.headers.get('content-type'), 'image/png');
    const readBuf = Buffer.from(await attRead.arrayBuffer());
    assert.equal(Buffer.compare(readBuf, tinyPng), 0);

    const folderCreate = await apiJson(baseUrl, '/api/attachments/folders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'labs' }),
    });
    assert.equal(folderCreate.status, 200);
    const folderId = folderCreate.json.id;

    const folderFile = await apiJson(
      baseUrl,
      `/api/attachments/folders/${encodeURIComponent(folderId)}/files?rel_path=${encodeURIComponent('sub/lab.txt')}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: 'WBC 6.4',
      },
    );
    assert.equal(folderFile.status, 200);
    assert.equal(folderFile.json.rel_path, 'sub/lab.txt');

    const folderFinal = await apiJson(
      baseUrl,
      `/api/attachments/folders/${encodeURIComponent(folderId)}/finalize`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    assert.equal(folderFinal.status, 200);
    assert.equal(folderFinal.json.kind, 'folder');
    assert.equal(folderFinal.json.file_count, 1);
    summary.push({
      check: 'Chat/Session/Attachments',
      status: 'PASS',
      detail: 'SSE + scoped restore + compact + ?filename= + folder 3-step',
    });

    console.log('\nClinical-OS Studio M1 Live Acceptance Summary:');
    console.table(summary);
  } finally {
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
