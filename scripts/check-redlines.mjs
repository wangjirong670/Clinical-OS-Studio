import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const TARGET_DIRS = ['src/features', 'src/components'];
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.css']);

const RULES = [
  {
    name: 'forbidden-ui-term',
    pattern: /(?:实名签核|电子签名)/g,
    message: 'Forbidden legal/signature terminology ("实名签核" or "电子签名"). Use "确认·留痕".',
  },
  {
    name: 'forbidden-refs-import',
    pattern: /(?:from\s+['"][^'"]*_refs\/|require\(\s*['"][^'"]*_refs\/|import\(\s*['"][^'"]*_refs\/)/g,
    message: 'Forbidden import from _refs/ reference directory.',
  },
  {
    name: 'hardcoded-color',
    pattern: /(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\brgba?\s*\(|\bhsla?\s*\()/g,
    message: 'Hardcoded color detected in feature/component file. Use CSS Design Tokens from tokens.css.',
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

const violations = [];
let scannedFiles = 0;

for (const relDir of TARGET_DIRS) {
  const absDir = path.join(ROOT, relDir);
  const files = walkFiles(absDir);
  for (const filePath of files) {
    scannedFiles += 1;
    const content = fs.readFileSync(filePath, 'utf8');
    const lines = content.split(/\r?\n/);
    lines.forEach((line, idx) => {
      for (const rule of RULES) {
        rule.pattern.lastIndex = 0;
        if (rule.pattern.test(line)) {
          violations.push({
            file: path.relative(ROOT, filePath),
            line: idx + 1,
            rule: rule.name,
            message: rule.message,
            snippet: line.trim(),
          });
        }
      }
    });
  }
}

if (violations.length > 0) {
  console.error(`Redline check failed (${violations.length} violation(s) across ${scannedFiles} file(s)):`);
  for (const v of violations) {
    console.error(`  - ${v.file}:${v.line} [${v.rule}] ${v.message}`);
    console.error(`    ${v.snippet}`);
  }
  process.exit(1);
}

console.log(`Redline check passed (${scannedFiles} file(s) scanned in ${TARGET_DIRS.join(', ')}).`);
