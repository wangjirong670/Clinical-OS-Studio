import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');
const INDEX_HTML_PATH = path.join(ROOT, 'index.html');
const PACKAGE_JSON_PATH = path.join(ROOT, 'package.json');
const TAURI_DIR = path.join(ROOT, 'src-tauri');
const TAURI_CARGO_TOML_PATH = path.join(TAURI_DIR, 'Cargo.toml');
const TAURI_SRC_DIR = path.join(TAURI_DIR, 'src');
const MAX_RUST_NON_TEST_LOC = 420;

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
  '@tauri-apps/plugin-fs',
];

const ALLOWED_TAURI_PACKAGES = new Set([
  '@tauri-apps/api',
  '@tauri-apps/plugin-dialog',
  '@tauri-apps/cli',
]);

const FORBIDDEN_RUST_CRATES = [
  'tauri-plugin-fs',
  'git2',
  'libgit2',
  'libgit2-sys',
  'portable-pty',
  'whisper',
  'whisper-rs',
  'sentry',
  'reqwest',
];

const RUST_CONTENT_RULES = [
  {
    name: 'forbidden-rust-git-command',
    pattern: /\bCommand::new\s*\(\s*"git(?:\.exe)?"\s*\)/g,
    message: 'Forbidden git CLI invocation in Rust shell. Keep all Git operations inside clinical-os backend.',
    nonTestOnly: false,
  },
  {
    name: 'forbidden-rust-git2',
    pattern: /\bgit2::/g,
    message: 'Forbidden git2 usage in Rust shell. Keep all Git operations inside clinical-os backend.',
    nonTestOnly: false,
  },
  {
    name: 'forbidden-rust-refs-path',
    pattern: /_refs\//g,
    message: 'Forbidden reference to _refs/ directory in Rust shell.',
    nonTestOnly: false,
  },
  {
    name: 'forbidden-ui-term',
    pattern: /(?:实名签核|电子签名)/g,
    message: 'Forbidden legal/signature terminology ("实名签核" or "电子签名"). Use "确认·留痕".',
    nonTestOnly: false,
  },
  {
    name: 'forbidden-rust-direct-record-write',
    pattern: /\b(?:std::fs::write|fs::write|File::create|OpenOptions::new)\b/g,
    message: 'Direct file write detected in non-test Rust shell code. Rust shell must not write clinical records or git files directly.',
    nonTestOnly: true,
  },
  {
    name: 'forbidden-rust-git-metadata-access',
    pattern: /(?:refs\/heads\/|refs\/notes\/|\.git[/\\])/g,
    message: 'Direct Git metadata path access detected in non-test Rust shell code.',
    nonTestOnly: true,
  },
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

function walkFiles(dirPath, extensions = SOURCE_EXTENSIONS, skipTests = true) {
  const results = [];
  if (!fs.existsSync(dirPath)) {
    return results;
  }
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (skipTests && entry.name === '__tests__') continue;
      results.push(...walkFiles(fullPath, extensions, skipTests));
    } else if (entry.isFile() && extensions.has(path.extname(entry.name))) {
      if (skipTests && entry.name.includes('.test.')) continue;
      results.push(fullPath);
    }
  }
  return results;
}

function stripTomlComment(line) {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '\\' && inDouble) {
      i += 1;
      continue;
    }
    if (ch === '\'' && !inDouble) {
      inSingle = !inSingle;
    } else if (ch === '"' && !inSingle) {
      inDouble = !inDouble;
    } else if (ch === '#' && !inSingle && !inDouble) {
      return line.slice(0, i);
    }
  }
  return line;
}

function isCargoDepSection(sectionName) {
  return (
    sectionName === 'dependencies' ||
    sectionName === 'dev-dependencies' ||
    sectionName === 'build-dependencies' ||
    /^(?:target\..+\.)?(?:dependencies|dev-dependencies|build-dependencies)(?:\..+)?$/.test(
      sectionName,
    )
  );
}

function parseCargoDependencyNames(content) {
  const found = [];
  const lines = content.split(/\r?\n/);
  let currentSection = '';

  lines.forEach((rawLine, idx) => {
    const cleaned = stripTomlComment(rawLine).trim();
    if (!cleaned) return;

    const sectionMatch = cleaned.match(/^\[([^\]]+)\]$/);
    if (sectionMatch) {
      currentSection = sectionMatch[1].trim();
      const subDepMatch = currentSection.match(
        /^(?:target\..+\.)?(?:dependencies|dev-dependencies|build-dependencies)\.([A-Za-z0-9_-]+)$/,
      );
      if (subDepMatch) {
        found.push({ name: subDepMatch[1], line: idx + 1, section: currentSection, snippet: rawLine.trim() });
      }
      return;
    }

    if (!isCargoDepSection(currentSection)) return;

    const kvMatch = cleaned.match(/^["']?([A-Za-z0-9_-]+)["']?\s*=\s*(.+)$/);
    if (!kvMatch) return;

    const key = kvMatch[1];
    const value = kvMatch[2];
    const isSubTable = /\.(?:[A-Za-z0-9_-]+)$/.test(currentSection) && !/^(?:dependencies|dev-dependencies|build-dependencies)$/.test(currentSection.split('.').pop() ?? '');

    if (!isSubTable) {
      found.push({ name: key, line: idx + 1, section: currentSection, snippet: rawLine.trim() });
    }

    const pkgAliasMatch = value.match(/\bpackage\s*=\s*["']([^"']+)["']/);
    if (pkgAliasMatch) {
      found.push({ name: pkgAliasMatch[1], line: idx + 1, section: currentSection, snippet: rawLine.trim() });
    } else if (isSubTable && key === 'package') {
      const strVal = value.match(/^["']([^"']+)["']/);
      if (strVal) {
        found.push({ name: strVal[1], line: idx + 1, section: currentSection, snippet: rawLine.trim() });
      }
    }
  });

  return found;
}

/**
 * Strip `#[cfg(test)]` items (modules/functions/use blocks) from Rust source while
 * preserving line numbers for remaining code so rule checks and LOC counting stay exact.
 */
function stripRustTestBlocks(content) {
  const len = content.length;
  const out = [];
  let i = 0;

  function scanCodeChar() {
    const ch = content[i];
    const next = content[i + 1];

    // Line comment
    if (ch === '/' && next === '/') {
      const start = i;
      while (i < len && content[i] !== '\n') i += 1;
      return { type: 'comment', text: content.slice(start, i) };
    }
    // Block comment (supports nesting)
    if (ch === '/' && next === '*') {
      const start = i;
      i += 2;
      let depth = 1;
      while (i < len && depth > 0) {
        if (content[i] === '/' && content[i + 1] === '*') {
          depth += 1;
          i += 2;
        } else if (content[i] === '*' && content[i + 1] === '/') {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      return { type: 'block-comment', text: content.slice(start, i) };
    }
    // Raw string r#"..."#
    if (ch === 'r' && (next === '"' || next === '#')) {
      const start = i;
      let j = i + 1;
      let hashes = 0;
      while (j < len && content[j] === '#') {
        hashes += 1;
        j += 1;
      }
      if (content[j] === '"') {
        i = j + 1;
        const closeSeq = `"${'#'.repeat(hashes)}`;
        const closeIdx = content.indexOf(closeSeq, i);
        i = closeIdx === -1 ? len : closeIdx + closeSeq.length;
        return { type: 'string', text: content.slice(start, i) };
      }
    }
    // Normal string "..."
    if (ch === '"') {
      const start = i;
      i += 1;
      while (i < len) {
        if (content[i] === '\\') {
          i += 2;
          continue;
        }
        if (content[i] === '"') {
          i += 1;
          break;
        }
        i += 1;
      }
      return { type: 'string', text: content.slice(start, i) };
    }
    // Char literal '.'
    if (ch === '\'') {
      // Only consume as char literal when it closes cleanly within 1-2 chars (avoids lifetimes like 'a)
      if (content[i + 1] === '\\' && i + 3 < len && content[i + 3] === '\'') {
        const text = content.slice(i, i + 4);
        i += 4;
        return { type: 'char', text };
      }
      if (i + 2 < len && content[i + 2] === '\'') {
        const text = content.slice(i, i + 3);
        i += 3;
        return { type: 'char', text };
      }
    }
    i += 1;
    return { type: 'code', text: ch };
  }

  let skippingTest = false;
  let awaitingBlockOrSemi = false;
  let braceDepth = 0;

  while (i < len) {
    if (!skippingTest && content.startsWith('#[cfg(test)]', i)) {
      const markerEnd = i + '#[cfg(test)]'.length;
      skippingTest = true;
      awaitingBlockOrSemi = true;
      braceDepth = 0;
      i = markerEnd;
      continue;
    }

    const tok = scanCodeChar();
    if (skippingTest) {
      // Preserve newlines so line numbers remain aligned
      for (let k = 0; k < tok.text.length; k += 1) {
        if (tok.text[k] === '\n') out.push('\n');
      }
      if (tok.type === 'code') {
        if (tok.text === '{') {
          braceDepth += 1;
          awaitingBlockOrSemi = false;
        } else if (tok.text === '}') {
          if (braceDepth > 0) {
            braceDepth -= 1;
            if (braceDepth === 0 && !awaitingBlockOrSemi) {
              skippingTest = false;
            }
          }
        } else if (tok.text === ';' && awaitingBlockOrSemi && braceDepth === 0) {
          skippingTest = false;
          awaitingBlockOrSemi = false;
        }
      }
      continue;
    }

    out.push(tok.text);
  }

  return out.join('');
}

function countRustNonTestLoc(nonTestContent) {
  const lines = nonTestContent.split(/\r?\n/);
  let count = 0;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('//')) continue;
    count += 1;
  }
  return count;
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
    for (const depName of Object.keys(deps)) {
      if (depName.startsWith('@tauri-apps/') && !ALLOWED_TAURI_PACKAGES.has(depName)) {
        violations.push({
          file: 'package.json',
          line: 1,
          rule: 'disallowed-tauri-package',
          message: `Disallowed Tauri npm package "${depName}" in ${section}. Allowed whitelist: ${[...ALLOWED_TAURI_PACKAGES].join(', ')}.`,
          snippet: `"${depName}": "${deps[depName]}"`,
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

// 4. Tauri 2 Rust shell audit (Cargo.toml + src-tauri/src/**/*.rs + LOC <= 300)
let rustNonTestLoc = 0;
let rustFiles = [];

if (!fs.existsSync(TAURI_CARGO_TOML_PATH)) {
  violations.push({
    file: 'src-tauri/Cargo.toml',
    line: 1,
    rule: 'missing-tauri-cargo-toml',
    message: 'src-tauri/Cargo.toml not found for Tauri shell redline audit.',
    snippet: '',
  });
} else {
  const cargoContent = fs.readFileSync(TAURI_CARGO_TOML_PATH, 'utf8');
  const cargoDeps = parseCargoDependencyNames(cargoContent);
  for (const dep of cargoDeps) {
    if (
      FORBIDDEN_RUST_CRATES.includes(dep.name) ||
      dep.name.startsWith('whisper') ||
      dep.name.startsWith('sentry') ||
      dep.name.startsWith('libgit2')
    ) {
      violations.push({
        file: 'src-tauri/Cargo.toml',
        line: dep.line,
        rule: 'forbidden-rust-crate',
        message: `Forbidden crate "${dep.name}" found in [${dep.section}].`,
        snippet: dep.snippet,
      });
    }
  }
}

rustFiles = walkFiles(TAURI_SRC_DIR, new Set(['.rs']), false);
if (rustFiles.length === 0) {
  violations.push({
    file: 'src-tauri/src',
    line: 1,
    rule: 'missing-tauri-rust-src',
    message: 'No Rust source files found under src-tauri/src/.',
    snippet: '',
  });
} else {
  for (const rustFile of rustFiles) {
    const relPath = normalizeRel(rustFile);
    const content = fs.readFileSync(rustFile, 'utf8');
    const lines = content.split(/\r?\n/);
    const nonTestContent = stripRustTestBlocks(content);
    const nonTestLines = nonTestContent.split(/\r?\n/);

    rustNonTestLoc += countRustNonTestLoc(nonTestContent);

    for (const rule of RUST_CONTENT_RULES) {
      const targetContent = rule.nonTestOnly ? nonTestContent : content;
      const targetLines = rule.nonTestOnly ? nonTestLines : lines;
      rule.pattern.lastIndex = 0;
      let match;
      while ((match = rule.pattern.exec(targetContent)) !== null) {
        const { line, snippet } = extractSnippet(targetContent, match.index, targetLines);
        violations.push({
          file: relPath,
          line,
          rule: rule.name,
          message: rule.message,
          snippet,
        });
      }
    }
  }

  if (rustNonTestLoc > MAX_RUST_NON_TEST_LOC) {
    violations.push({
      file: 'src-tauri/src',
      line: 1,
      rule: 'rust-shell-loc-exceeded',
      message: `Rust non-test LOC is ${rustNonTestLoc}, exceeding hard ceiling ${MAX_RUST_NON_TEST_LOC}.`,
      snippet: `Rust non-test LOC: ${rustNonTestLoc}/${MAX_RUST_NON_TEST_LOC}`,
    });
  }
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
  `Redline check passed (${filesToScan.length} file(s) scanned across src/ & index.html + ${rustFiles.length} Rust file(s) + Cargo.toml + package.json; Rust non-test LOC: ${rustNonTestLoc}/${MAX_RUST_NON_TEST_LOC}; M2 coverage: archive=${hasArchiveDir ? 'yes' : 'pending'}, infra=${hasInfraDir ? 'yes' : 'pending'}, policy=${hasPolicyFile ? 'yes' : 'pending'}).`,
);
