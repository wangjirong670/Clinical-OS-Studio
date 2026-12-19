import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createServer } from 'vite';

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

async function stopChildProcess(child) {
  if (!child || child.exitCode !== null || child.killed) {
    return;
  }
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill();
  });
}

async function loadM2Modules(viteServer) {
  const [client, cases, sources, system, sessions, chat] = await Promise.all([
    viteServer.ssrLoadModule('/src/transport/client.ts'),
    viteServer.ssrLoadModule('/src/transport/cases.ts'),
    viteServer.ssrLoadModule('/src/transport/sources.ts'),
    viteServer.ssrLoadModule('/src/transport/system.ts'),
    viteServer.ssrLoadModule('/src/transport/sessions.ts'),
    viteServer.ssrLoadModule('/src/transport/chat.ts'),
  ]);
  return { client, cases, sources, system, sessions, chat };
}

async function commitClinicalRecord(cases, caseId, branch, filePath, content, mergePayload, baseUrl) {
  await cases.createBranch(caseId, branch, baseUrl);
  await cases.writeBranchFile(caseId, branch, { path: filePath, content }, baseUrl);
  const preview = await cases.previewBranch(caseId, branch, true, baseUrl);
  const merged = await cases.mergeBranch(
    caseId,
    branch,
    {
      expected_branch_head: preview.preview.branch_head,
      expected_main_head: preview.preview.main_head,
      delete_branch: true,
      ...mergePayload,
    },
    baseUrl,
  );
  assert.equal(merged.ok, true, `Expected merge ok for ${branch}`);
  return merged.outcome.merge_commit_oid;
}

async function run() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'clinical-os-m2-live-'));
  const dataDir = path.join(tmpRoot, 'data');
  const sourceDir = path.join(tmpRoot, 'sources');
  const mountDir = path.join(tmpRoot, 'mounted-sop');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(sourceDir, { recursive: true });
  fs.mkdirSync(mountDir, { recursive: true });

  fs.writeFileSync(
    path.join(sourceDir, 'baseline-guide.md'),
    '# 基线诊疗参考\n第2行：常规复诊记录需明确主诉与时间窗。\n第3行：仅作测试真源。\n',
    'utf8',
  );

  const sopLines = [
    '# M2 挂载知识库测试文件',
    '第2行：血压复测前静坐 5 分钟。',
    '第3行：记录袖带位置与双上臂差异。',
    '第4行：发现异常读数应核对原记录。',
    '第5行：随访计划需标注业务发生时间。',
  ];
  const sopContent = `${sopLines.join('\n')}\n`;
  fs.writeFileSync(path.join(mountDir, 'sop.md'), sopContent, 'utf8');
  const expectedSopSha = crypto.createHash('sha256').update(sopContent, 'utf8').digest('hex');
  // Rust counts lines by splitting on '\n' (or includes trailing empty line when ending with '\n')
  const expectedTotalLines = sopContent.split('\n').length;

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

    const { client, cases, sources, system, sessions, chat } = await loadM2Modules(viteServer);

    const health = await client.checkHealth(baseUrl);
    assert.equal(health.ok, true);
    assert.equal(health.provider, 'mock');

    // 1. Timeline ascending by occurred_at + red-line correction bidirectional link
    const createdCase = await cases.createCase('M2 Live Acceptance', baseUrl);
    const caseId = createdCase.case_id;

    const commitA = await commitClinicalRecord(
      cases,
      caseId,
      'work/m2-visit-a',
      'visit-a.md',
      '初诊记录：主诉偶发头晕 1 天。\n',
      {
        kind: 'visit',
        occurred_at: '2026-12-18T09:00:00Z',
        subject: '初诊记录 A',
      },
      baseUrl,
    );

    const commitB = await commitClinicalRecord(
      cases,
      caseId,
      'work/m2-visit-b',
      'visit-b.md',
      '复诊记录：血压 132/82 mmHg。\n',
      {
        kind: 'visit',
        occurred_at: '2026-12-18T11:00:00Z',
        subject: '复诊记录 B',
      },
      baseUrl,
    );

    // Commit correction AFTER B, with occurred_at strictly BETWEEN A and B
    const commitCorr = await commitClinicalRecord(
      cases,
      caseId,
      'work/m2-corr-a',
      'visit-a.md',
      '红字冲正：修正起病时间为 3 天前。\n',
      {
        kind: 'correction',
        corrects_commit: commitA,
        occurred_at: '2026-12-18T10:00:00Z',
        subject: '冲正初诊起病时间',
      },
      baseUrl,
    );

    const timeline = await cases.getCaseTimeline(caseId, baseUrl);
    assert.equal(timeline.ok, true);
    assert.equal(timeline.case_id, caseId);
    assert.ok(Array.isArray(timeline.entries) && timeline.entries.length >= 3);

    const occurredTimes = timeline.entries.map((e) => Date.parse(e.occurred_at));
    for (let i = 1; i < occurredTimes.length; i += 1) {
      assert.ok(
        occurredTimes[i] >= occurredTimes[i - 1],
        `Timeline entries not sorted ascending by occurred_at: ${timeline.entries.map((e) => e.occurred_at).join(', ')}`,
      );
    }

    const entryA = timeline.entries.find((e) => e.commit_oid === commitA);
    const entryB = timeline.entries.find((e) => e.commit_oid === commitB);
    const entryCorr = timeline.entries.find((e) => e.commit_oid === commitCorr);
    assert.ok(entryA && entryB && entryCorr, 'Expected entries A, B, and correction in timeline');
    assert.equal(entryA.effective, false, 'Corrected record A must have effective === false');
    assert.ok(
      Array.isArray(entryA.corrected_by) && entryA.corrected_by.includes(commitCorr),
      `Expected entryA.corrected_by to include ${commitCorr}, got ${JSON.stringify(entryA.corrected_by)}`,
    );
    assert.equal(entryCorr.kind, 'correction');
    assert.equal(entryCorr.effective, true);
    assert.equal(entryCorr.corrects_commit, commitA, 'Correction must link back via corrects_commit');
    assert.equal(entryB.effective, true);

    const idxA = timeline.entries.indexOf(entryA);
    const idxCorr = timeline.entries.indexOf(entryCorr);
    const idxB = timeline.entries.indexOf(entryB);
    assert.ok(
      idxA < idxCorr && idxCorr < idxB,
      `Expected occurred_at order A(${idxA}) < Corr(${idxCorr}) < B(${idxB})`,
    );

    summary.push({
      check: 'Timeline & Red-line Correction',
      status: 'PASS',
      detail: `entries=${timeline.entries.length}, order A<Corr<B, bidirectional link verified`,
    });

    // 2. Export formal main case markdown
    const exported = await cases.exportCaseMain(caseId, baseUrl);
    assert.equal(exported.ok, true);
    assert.equal(exported.case_id, caseId);
    assert.equal(typeof exported.markdown, 'string');
    assert.ok(exported.markdown.includes('红字冲正：修正起病时间为 3 天前。'));
    assert.equal(typeof exported.filename, 'string');
    assert.ok(exported.filename.endsWith('.md'));
    assert.equal(typeof exported.file_count, 'number');
    assert.ok(exported.file_count >= 2);

    summary.push({
      check: 'Export Case Main',
      status: 'PASS',
      detail: `filename=${exported.filename}, files=${exported.file_count}, chars=${exported.markdown.length}`,
    });

    // 3. Source mounts CRUD + getSourceContext 1-based lines + sha256
    const mountAlias = 'm2-qa-sop';
    const addRes = await sources.addSourceMount({ path: mountDir, alias: mountAlias }, baseUrl);
    assert.equal(addRes.ok, true);
    assert.equal(addRes.mount.alias, mountAlias);
    assert.ok(
      Array.isArray(addRes.mounts?.saved_mounts) &&
        addRes.mounts.saved_mounts.some((m) => m.alias === mountAlias),
      `Expected alias ${mountAlias} in addSourceMount.mounts.saved_mounts`,
    );

    const mountsList = await sources.listSourceMounts(baseUrl);
    assert.equal(mountsList.ok, true);
    assert.ok(Array.isArray(mountsList.mounts?.saved_mounts));
    assert.ok(Array.isArray(mountsList.mounts?.plugin_mounts));
    assert.ok(
      mountsList.mounts.saved_mounts.some((m) => m.alias === mountAlias),
      `Expected alias ${mountAlias} in listSourceMounts.mounts.saved_mounts`,
    );

    const allSources = await sources.listSources(baseUrl);
    assert.equal(allSources.ok, true);
    const sopEntry = allSources.files.find((f) => f.rel_path.includes('sop.md'));
    assert.ok(sopEntry, `Expected sop.md in /api/sources, got: ${allSources.files.map((f) => f.rel_path).join(', ')}`);

    const ctx = await sources.getSourceContext(
      { relPath: sopEntry.rel_path, startLine: 2, endLine: 4 },
      baseUrl,
    );
    assert.equal(ctx.ok, true);
    assert.equal(ctx.rel_path, sopEntry.rel_path);
    assert.equal(ctx.start_line, 2);
    assert.equal(ctx.end_line, 4);
    assert.equal(ctx.total_lines, expectedTotalLines);
    assert.match(ctx.sha256, /^[0-9a-f]{64}$/i);
    assert.equal(ctx.sha256.toLowerCase(), expectedSopSha.toLowerCase());
    assert.deepEqual(
      ctx.lines,
      [
        { line_number: 2, text: sopLines[1] },
        { line_number: 3, text: sopLines[2] },
        { line_number: 4, text: sopLines[3] },
      ],
      'Expected exact 1-based { line_number, text }[] objects for lines 2..4',
    );

    const removeRes = await sources.removeSourceMount(mountAlias, baseUrl);
    assert.equal(removeRes.ok, true);
    assert.equal(removeRes.alias, mountAlias);
    assert.ok(
      Array.isArray(removeRes.mounts?.saved_mounts) &&
        !removeRes.mounts.saved_mounts.some((m) => m.alias === mountAlias),
      `Expected alias ${mountAlias} removed from removeSourceMount.mounts.saved_mounts`,
    );

    const mountsAfter = await sources.listSourceMounts(baseUrl);
    assert.ok(
      !mountsAfter.mounts.saved_mounts.some((m) => m.alias === mountAlias),
      `Expected alias ${mountAlias} removed after DELETE`,
    );

    summary.push({
      check: 'Source Mounts + Context 1-based',
      status: 'PASS',
      detail: `rel_path=${sopEntry.rel_path}, lines=2..4, sha256=${ctx.sha256.slice(0, 12)}...`,
    });

    // 4. Clinician instructions GET -> PUT -> GET round-trip
    const initialClinician = await system.getClinicianInstructions(undefined, baseUrl);
    assert.equal(typeof initialClinician.exists, 'boolean');
    assert.equal(typeof initialClinician.clinician_instructions_loaded, 'boolean');
    assert.equal(typeof initialClinician.clinician_instructions_snapshot_taken, 'boolean');

    const prefsText = '# 个人临床协作偏好\n- 使用简明分点表述。\n- 数值保留原始单位。\n';
    const updatedClinician = await system.updateClinicianInstructions(prefsText, baseUrl);
    assert.equal(updatedClinician.ok, true);
    assert.equal(updatedClinician.exists, true);
    assert.equal(updatedClinician.cleared, false);
    assert.ok(updatedClinician.bytes > 0);
    assert.equal(typeof updatedClinician.requires_new_session, 'boolean');

    const reloadedClinician = await system.getClinicianInstructions(undefined, baseUrl);
    assert.equal(reloadedClinician.exists, true);
    assert.equal(reloadedClinician.content, prefsText);

    summary.push({
      check: 'Clinician Instructions (PUT)',
      status: 'PASS',
      detail: `bytes=${updatedClinician.bytes}, requires_new_session=${updatedClinician.requires_new_session}`,
    });

    // 5. Doctor report 5 sections
    const doctor = await system.getDoctorReport(undefined, baseUrl);
    for (const section of ['provider', 'sources', 'plugins', 'clinician', 'cases']) {
      assert.ok(
        doctor && typeof doctor[section] === 'object' && doctor[section] !== null,
        `Missing or invalid doctor section: ${section}`,
      );
    }
    assert.equal(doctor.provider.provider, 'mock');
    assert.ok(Array.isArray(doctor.sources.saved_mounts));
    assert.ok(Array.isArray(doctor.sources.plugin_mounts));
    assert.equal(doctor.clinician.exists, true);
    assert.ok(Array.isArray(doctor.plugins.diagnostics));
    assert.ok(Array.isArray(doctor.cases.cases));
    assert.ok(doctor.cases.cases.some((c) => c.case_id === caseId));

    summary.push({
      check: 'Doctor Report (5 sections)',
      status: 'PASS',
      detail: `provider=${doctor.provider.provider}, cases=${doctor.cases.cases.length}, plugins=${doctor.plugins.plugin_count}`,
    });

    // 6. Reload MCP
    const mcpReload = await system.reloadMcp(baseUrl);
    assert.equal(mcpReload.ok, true);
    assert.ok(mcpReload.mcp && typeof mcpReload.mcp === 'object');
    assert.ok(Array.isArray(mcpReload.mcp.servers));
    assert.ok(Array.isArray(mcpReload.mcp.diagnostics));

    summary.push({
      check: 'MCP Reload',
      status: 'PASS',
      detail: `servers=${mcpReload.mcp.servers.length}, diagnostics=${mcpReload.mcp.diagnostics.length}`,
    });

    // 7. Probe provider models (mock provider)
    const probe = await system.probeProviderModels(
      { provider: 'mock', base_url: baseUrl },
      baseUrl,
    );
    assert.equal(typeof probe.reachable, 'boolean');
    assert.ok(Array.isArray(probe.models));

    summary.push({
      check: 'Provider Probe (mock)',
      status: 'PASS',
      detail: `reachable=${probe.reachable}, models=${probe.models.length}`,
    });

    // 8. Delete sessions (scratch & case work branch) + 404 session_not_found + main ledger untouched
    let scratchSid = null;
    await chat.streamChat(
      { message: '临时纯问答用于删除测试' },
      { onSessionId: (sid) => { scratchSid = sid; }, onEvent: () => {} },
      undefined,
      baseUrl,
    );
    assert.ok(scratchSid, 'Expected scratch session id');
    const scratchBefore = await sessions.listSessions(undefined, baseUrl);
    assert.ok(scratchBefore.includes(scratchSid));

    const delScratch = await sessions.deleteSession(scratchSid, undefined, baseUrl);
    assert.equal(delScratch.ok, true);
    assert.equal(delScratch.deleted, true);

    const scratchAfter = await sessions.listSessions(undefined, baseUrl);
    assert.ok(!scratchAfter.includes(scratchSid));

    let repeatDeleteErr = null;
    try {
      await sessions.deleteSession(scratchSid, undefined, baseUrl);
    } catch (err) {
      repeatDeleteErr = err;
    }
    assert.ok(repeatDeleteErr && repeatDeleteErr.status === 404 && repeatDeleteErr.code === 'session_not_found');

    await cases.createBranch(caseId, 'work/m2-del-sess', baseUrl);
    let branchSid = null;
    await chat.streamChat(
      { message: '病例草稿删除测试', case_id: caseId, branch: 'work/m2-del-sess' },
      { onSessionId: (sid) => { branchSid = sid; }, onEvent: () => {} },
      undefined,
      baseUrl,
    );
    assert.ok(branchSid, 'Expected branch session id');
    const delBranch = await sessions.deleteSession(
      branchSid,
      { case_id: caseId, branch: 'work/m2-del-sess' },
      baseUrl,
    );
    assert.equal(delBranch.ok, true);
    const timelineAfterDelete = await cases.getCaseTimeline(caseId, baseUrl);
    assert.equal(timelineAfterDelete.entries.length, 3, 'Deleting session must never alter main timeline');

    summary.push({
      check: 'Delete Sessions + 404 + Main Safety',
      status: 'PASS',
      detail: `deleted=[scratch:${scratchSid.slice(-4)}, branch:${branchSid.slice(-4)}], repeat=404(session_not_found), timeline=3`,
    });

    // 9. Reasoning effort config persistence + per-turn override
    const cfgBefore = await sources.getProviderConfig(baseUrl);
    await system.updateProviderConfig(
      {
        provider: cfgBefore.provider,
        base_url: cfgBefore.base_url,
        model: cfgBefore.model,
        max_tokens: cfgBefore.max_tokens,
        auto_compact_percent: cfgBefore.auto_compact_percent,
        input_modalities: cfgBefore.input_modalities,
        reasoning_effort: 'high',
      },
      baseUrl,
    );
    const healthHigh = await client.checkHealth(baseUrl);
    assert.equal(healthHigh.reasoning_effort, 'high');
    const cfgHigh = await sources.getProviderConfig(baseUrl);
    assert.equal(cfgHigh.reasoning_effort, 'high');

    // Update max_tokens while passing existing reasoning_effort -> preserved
    await system.updateProviderConfig(
      {
        provider: cfgHigh.provider,
        base_url: cfgHigh.base_url,
        model: cfgHigh.model,
        max_tokens: 4096,
        auto_compact_percent: cfgHigh.auto_compact_percent,
        input_modalities: cfgHigh.input_modalities,
        reasoning_effort: cfgHigh.reasoning_effort,
      },
      baseUrl,
    );
    const cfgPreserved = await sources.getProviderConfig(baseUrl);
    assert.equal(cfgPreserved.reasoning_effort, 'high');

    // Default turn inherits global "high"
    let highReasoning = '';
    await chat.streamChat(
      { message: '测试全局 high 思考' },
      {
        onEvent: (ev) => {
          if (ev.type === 'reasoning_delta') highReasoning += ev.text ?? '';
        },
      },
      undefined,
      baseUrl,
    );
    assert.ok(highReasoning.includes('reasoning_effort=high'), `Expected high effort tag, got: ${highReasoning}`);

    // Single turn override "off" -> no reasoning_delta, global stays "high"
    let offReasoning = '';
    await chat.streamChat(
      { message: '测试单次 off 覆盖', reasoning_effort: 'off' },
      {
        onEvent: (ev) => {
          if (ev.type === 'reasoning_delta') offReasoning += ev.text ?? '';
        },
      },
      undefined,
      baseUrl,
    );
    assert.equal(offReasoning, '', 'Expected zero reasoning_delta when overridden to off');
    const cfgStillHigh = await sources.getProviderConfig(baseUrl);
    assert.equal(cfgStillHigh.reasoning_effort, 'high');

    // Single turn override "low"
    let lowReasoning = '';
    await chat.streamChat(
      { message: '测试单次 low 覆盖', reasoning_effort: 'low' },
      {
        onEvent: (ev) => {
          if (ev.type === 'reasoning_delta') lowReasoning += ev.text ?? '';
        },
      },
      undefined,
      baseUrl,
    );
    assert.ok(lowReasoning.includes('reasoning_effort=low'), `Expected low effort tag, got: ${lowReasoning}`);

    summary.push({
      check: 'Reasoning Effort Config + Override',
      status: 'PASS',
      detail: 'global=high persisted, per-turn off=0 reasoning, per-turn low=[reasoning_effort=low]',
    });

    // 10. Multi-provider profiles CRUD + masked keys + activate + legacy config unbind
    const upsertedDs = await system.upsertProviderProfile(
      'deepseek-daily',
      {
        name: 'DeepSeek 日常',
        provider: 'openai-chat',
        base_url: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        model_display_name: 'DeepSeek Chat',
        api_key_env: 'DEEPSEEK_API_KEY',
        api_key: 'sk-live-secret-should-never-leak',
        context_window_tokens: 131072,
        max_tokens: 8192,
        auto_compact_percent: 80,
        input_modalities: ['text'],
        reasoning_effort: 'medium',
        activate: false,
      },
      baseUrl,
    );
    assert.equal(upsertedDs.ok, true);
    assert.equal(upsertedDs.profile.api_key_source, 'override');
    assert.equal(upsertedDs.profile.has_saved_api_key, true);
    assert.ok(!JSON.stringify(upsertedDs).includes('sk-live-secret-should-never-leak'));

    // Edit non-key fields without api_key -> saved key must be preserved
    const editedDs = await system.upsertProviderProfile(
      'deepseek-daily',
      {
        name: 'DeepSeek 日常(已改名)',
        provider: 'openai-chat',
        base_url: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        max_tokens: 4096,
        auto_compact_percent: 80,
        input_modalities: ['text'],
        reasoning_effort: 'medium',
        activate: false,
      },
      baseUrl,
    );
    assert.equal(editedDs.profile.has_saved_api_key, true);
    assert.equal(editedDs.profile.api_key_source, 'override');

    // Create & activate mock profile -> health and provider/config reflect active_profile_id
    const upsertedMock = await system.upsertProviderProfile(
      'mock-demo',
      {
        name: '本地演练',
        provider: 'mock',
        base_url: baseUrl,
        model: 'mock',
        max_tokens: 4096,
        auto_compact_percent: 80,
        input_modalities: ['text'],
        reasoning_effort: 'low',
        activate: true,
      },
      baseUrl,
    );
    assert.equal(upsertedMock.active_profile_id, 'mock-demo');
    const healthAfterMock = await client.checkHealth(baseUrl);
    assert.equal(healthAfterMock.active_profile_id, 'mock-demo');

    // Non-active missing-key profile saves cleanly, activating it fails with 400 invalid_config
    const noKeySaved = await system.upsertProviderProfile(
      'nokey-check',
      {
        name: '暂缺密钥档案',
        provider: 'openai-chat',
        base_url: 'https://api.openai.com/v1',
        model: 'gpt-4o',
        api_key_env: 'CLINICAL_OS_UNSET_KEY_999',
        max_tokens: 4096,
        auto_compact_percent: 80,
        input_modalities: ['text'],
        activate: false,
      },
      baseUrl,
    );
    assert.equal(noKeySaved.profile.has_api_key, false);
    assert.equal(noKeySaved.profile.api_key_source, 'none');

    let missingKeyErr = null;
    try {
      await system.activateProviderProfile('nokey-check', baseUrl);
    } catch (err) {
      missingKeyErr = err;
    }
    assert.ok(
      missingKeyErr && missingKeyErr.status === 400 && missingKeyErr.code === 'invalid_config',
      `Expected 400 invalid_config, got ${missingKeyErr}`,
    );

    // Activate deepseek-daily, then delete active profile -> runtime config stays usable & active_profile_id=null
    const activatedDs = await system.activateProviderProfile('deepseek-daily', baseUrl);
    assert.equal(activatedDs.active_profile_id, 'deepseek-daily');
    const deletedDs = await system.deleteProviderProfile('deepseek-daily', baseUrl);
    assert.equal(deletedDs.deleted, true);
    assert.equal(deletedDs.active_profile_id, null);

    // Activate mock-demo, then call legacy POST /api/provider/config -> profiles preserved & active_profile_id unbound
    await system.activateProviderProfile('mock-demo', baseUrl);
    const legacyUpdated = await system.updateProviderConfig(
      {
        provider: 'mock',
        base_url: baseUrl,
        model: 'mock',
        max_tokens: 4096,
        auto_compact_percent: 80,
        input_modalities: ['text'],
        reasoning_effort: 'medium',
      },
      baseUrl,
    );
    assert.equal(legacyUpdated.active_profile_id ?? null, null);
    const listedFinal = await system.listProviderProfiles(baseUrl);
    assert.equal(listedFinal.active_profile_id, null);
    assert.ok(listedFinal.profiles.some((p) => p.id === 'mock-demo'));
    assert.ok(!JSON.stringify(listedFinal).includes('sk-live-secret'));

    summary.push({
      check: 'Multi-Provider Profiles (CRUD + Mask + Activate + Legacy Unbind)',
      status: 'PASS',
      detail: `profiles=${listedFinal.profiles.length}, masked=true, missing_key=400(invalid_config), legacy_unbind=ok`,
    });

    console.log('\nClinical-OS Studio M2 Live Acceptance Summary (Real Frontend Transport):');
    console.table(summary);
  } finally {
    if (viteServer) {
      await viteServer.close();
    }
    await stopChildProcess(child);
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('M2 live acceptance failed:', err);
  process.exit(1);
});
