import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');
const INDEX_HTML_PATH = path.join(ROOT, 'index.html');
const PACKAGE_JSON_PATH = path.join(ROOT, 'package.json');

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.css', '.html']);
const UI_DIRS = ['src/features', 'src/components'];

const FORBIDDEN_DEPENDENCIES = [
  'antd',
  '@ant-design/icons',
  '@mui/material',
  '@mui/icons-material',
  'element-plus',
  'element-ui',
  '@xterm/xterm',
  '@sentry/browser',
  '@sentry/react',
  'simple-git',
  'isomorphic-git',
];

const GLOBAL_CONTENT_RULES = [
  {
    name: 'forbidden-ui-term',
    pattern: /(?:实名签核|电子签名)/g,
    message: 'Forbidden legal/signature terminology ("实名签核" or "电子签名"). Use "确认·留痕".',
  },
  {
    name: 'forbidden-refs-import',
    // Full-file match to catch multi-line import/export/require/dynamic import from _refs/
    pattern:
      /(?:\b(?:import|export)\s[\s\S]*?\bfrom\s*['"][^'"]*_refs\/|\brequire\s*\(\s*['"][^'"]*_refs\/|\bimport\s*\(\s*['"][^'"]*_refs\/)/g,
    message: 'Forbidden import from _refs/ reference directory.',
  },
  {
    name: 'forbidden-node-git-import',
    pattern:
      /(?:\b(?:import|export)\s[\s\S]*?\bfrom\s*['"](?:node:)?(?:child_process|fs|fs\/promises|simple-git|isomorphic-git|execa)['"]|\brequire\s*\(\s*['"](?:node:)?(?:child_process|fs|fs\/promises|simple-git|isomorphic-git|execa)['"]|\bimport\s*\(\s*['"](?:node:)?(?:child_process|fs|fs\/promises|simple-git|isomorphic-git|execa)['"])/g,
    message:
      'Forbidden Node/Git/subprocess import in frontend source. Clinical-OS Studio must remain a pure HTTP/SSE protocol client.',
  },
];

const UI_LINE_RULES = [
  {
    name: 'hardcoded-color',
    pattern: /(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\brgba?\s*\(|\bhsla?\s*\()/g,
    message: 'Hardcoded color detected in feature/component file. Use CSS Design Tokens from tokens.css.',
  },
  {
    name: 'hardcoded-brand-name',
    pattern: /Clinical-OS Studio/g,
    message: 'Hardcoded brand name "Clinical-OS Studio" in UI file. Read it from getBrandingConfig().',
  },
];

function walkFiles(dirPath) {
  const results = [];
  if (!fs.existsSync(dirPath)) {
    return results;
  }
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '__tests__') continue;
      results.push(...walkFiles(fullPath));
    } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name))) {
      if (entry.name.includes('.test.')) continue;
      results.push(fullPath);
    }
  }
  return results;
}

function normalizeRel(filePath) {
  return path.relative(ROOT, filePath).split(path.sep).join('/');
}

function indexToLine(content, index) {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (content.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function extractSnippet(content, index, lines) {
  const lineNo = indexToLine(content, index);
  const raw = lines[lineNo - 1] ?? '';
  return { line: lineNo, snippet: raw.trim() };
}

function isInUiDirs(relPath) {
  return UI_DIRS.some((dir) => relPath === dir || relPath.startsWith(`${dir}/`));
}

const violations = [];
const filesToScan = [...walkFiles(SRC_DIR)];
if (fs.existsSync(INDEX_HTML_PATH)) {
  filesToScan.push(INDEX_HTML_PATH);
}

for (const filePath of filesToScan) {
  const relPath = normalizeRel(filePath);
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split(/\r?\n/);

  // 1. Full-file rules across all src/ (excluding tests) and index.html
  for (const rule of GLOBAL_CONTENT_RULES) {
    rule.pattern.lastIndex = 0;
    let match;
    while ((match = rule.pattern.exec(content)) !== null) {
      const { line, snippet } = extractSnippet(content, match.index, lines);
      violations.push({
        file: relPath,
        line,
        rule: rule.name,
        message: rule.message,
        snippet,
      });
    }
  }

  // 2. UI-only line rules (hardcoded color + hardcoded brand name)
  if (isInUiDirs(relPath)) {
    lines.forEach((rawLine, idx) => {
      for (const rule of UI_LINE_RULES) {
        rule.pattern.lastIndex = 0;
        if (rule.pattern.test(rawLine)) {
          violations.push({
            file: relPath,
            line: idx + 1,
            rule: rule.name,
            message: rule.message,
            snippet: rawLine.trim(),
          });
        }
      }
    });
  }
}

// 3. package.json forbidden dependency audit
if (fs.existsSync(PACKAGE_JSON_PATH)) {
  const pkg = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, 'utf8'));
  const depSections = [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
  ];
  for (const section of depSections) {
    const deps = pkg[section];
    if (!deps || typeof deps !== 'object') continue;
    for (const forbidden of FORBIDDEN_DEPENDENCIES) {
      if (Object.prototype.hasOwnProperty.call(deps, forbidden)) {
        violations.push({
          file: 'package.json',
          line: 1,
          rule: 'forbidden-dependency',
          message: `Forbidden dependency "${forbidden}" found in ${section} ("明确不抄清单").`,
          snippet: `"${forbidden}": "${deps[forbidden]}"`,
        });
      }
    }
  }
} else {
  violations.push({
    file: 'package.json',
    line: 1,
    rule: 'missing-package-json',
    message: 'package.json not found for forbidden dependency audit.',
    snippet: '',
  });
}

if (violations.length > 0) {
  console.error(
    `Redline check failed (${violations.length} violation(s) across ${filesToScan.length} file(s) + package.json):`,
  );
  for (const v of violations) {
    console.error(`  - ${v.file}:${v.line} [${v.rule}] ${v.message}`);
    if (v.snippet) {
      console.error(`    ${v.snippet}`);
    }
  }
  process.exit(1);
}

const scannedRels = filesToScan.map(normalizeRel);
const hasArchiveDir = scannedRels.some((r) => r.startsWith('src/features/archive/'));
const hasInfraDir = scannedRels.some((r) => r.startsWith('src/features/infra/'));
const hasPolicyFile = scannedRels.includes('src/config/policy.ts');

console.log(
  `Redline check passed (${filesToScan.length} file(s) scanned across src/ & index.html + package.json dependency audit; M2 coverage: archive=${hasArchiveDir ? 'yes' : 'pending'}, infra=${hasInfraDir ? 'yes' : 'pending'}, policy=${hasPolicyFile ? 'yes' : 'pending'}).`,
);
