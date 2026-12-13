import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { isMap, isScalar, LineCounter, parseDocument, visit } from 'yaml';
import { CliError } from './config';
import { checkPermissions, checkUses } from './rules';
import { Config, Finding, ScanResult, SEVERITY_RANK } from './types';

const WORKFLOW_FILE_RE = /\.ya?ml$/i;

/** A path relative to cwd is friendlier in reports; fall back to absolute for outside paths. */
export function displayPath(absolute: string, cwd: string): string {
  const relative = path.relative(cwd, absolute);
  if (relative === '') return absolute;
  if (relative.startsWith('..') || path.isAbsolute(relative)) return absolute;
  return relative;
}

/** Best-effort repository root, used as the first place to look for the config file. */
export function guessRepoRoot(target: string): string {
  const absolute = path.resolve(target);
  let base = absolute;
  try {
    if (statSync(absolute).isFile()) base = path.dirname(absolute);
  } catch {
    // discoverWorkflowFiles reports the missing path with a clearer message.
  }
  if (path.basename(base) === 'workflows' && path.basename(path.dirname(base)) === '.github') {
    return path.dirname(path.dirname(base));
  }
  return base;
}

/**
 * Resolve the scan target to a list of absolute workflow file paths.
 * A directory resolves to `<dir>/.github/workflows` when present, otherwise to
 * the directory itself (so `.github/workflows` can be passed directly).
 */
export function discoverWorkflowFiles(target: string): string[] {
  const absolute = path.resolve(target);
  let stat;
  try {
    stat = statSync(absolute);
  } catch {
    throw new CliError(`路径不存在或无法访问: ${target}`);
  }
  if (stat.isFile()) return [absolute];
  if (!stat.isDirectory()) throw new CliError(`路径既不是文件也不是目录: ${target}`);

  const nested = path.join(absolute, '.github', 'workflows');
  const dir = existsSync(nested) && statSync(nested).isDirectory() ? nested : absolute;
  const files = readdirSync(dir)
    .filter((name) => WORKFLOW_FILE_RE.test(name))
    .map((name) => path.join(dir, name))
    .filter((file) => statSync(file).isFile())
    .sort();
  if (files.length === 0) {
    throw new CliError(`未在 ${displayPath(dir, process.cwd())} 找到 .yml / .yaml workflow 文件`);
  }
  return files;
}

function nodeToJS(node: { toJSON?: () => unknown } | null): unknown {
  return node?.toJSON?.();
}

/** Parse one workflow file and return all findings for it. */
export function scanFile(absolute: string, shown: string, config: Config): Finding[] {
  let text: string;
  try {
    text = readFileSync(absolute, 'utf8');
  } catch (error) {
    throw new CliError(`无法读取文件 ${shown}: ${(error as Error).message}`);
  }

  const lineCounter = new LineCounter();
  // Using the yaml AST keeps line numbers accurate without fragile regex parsing.
  const doc = parseDocument(text, { lineCounter, uniqueKeys: false });
  if (doc.errors.length > 0) {
    throw new CliError(`无法解析 ${shown}: ${doc.errors[0].message}`);
  }

  const lineOf = (offset?: number): number | null =>
    offset === undefined ? null : lineCounter.linePos(offset).line;

  const findings: Finding[] = [];

  visit(doc, {
    Pair(_key, pair) {
      const key = pair.key;
      if (!isScalar(key) || key.value !== 'uses') return;
      const value = pair.value;
      if (!isScalar(value) || typeof value.value !== 'string') return;

      const uses = value.value;
      const issue = checkUses(uses, config.allowlist);
      if (!issue) return;
      findings.push({
        file: shown,
        line: lineOf(value.range?.[0] ?? key.range?.[0]),
        severity: issue.severity,
        rule: issue.rule,
        message: issue.message,
        suggestion: issue.suggestion,
        ref: uses,
      });
    },
  });

  let permissions: unknown;
  let permissionsLine: number | null = null;
  if (isMap(doc.contents)) {
    const pair = doc.contents.items.find((item) => isScalar(item.key) && item.key.value === 'permissions');
    if (pair) {
      permissions = nodeToJS(pair.value as unknown as { toJSON?: () => unknown } | null);
      const keyNode = isScalar(pair.key) ? pair.key : undefined;
      permissionsLine = lineOf(keyNode?.range?.[0]);
    }
  }

  for (const issue of checkPermissions(permissions, config.ignorePermissionsCheck)) {
    findings.push({
      file: shown,
      line: issue.rule === 'missing-permissions' ? null : permissionsLine,
      severity: issue.severity,
      rule: issue.rule,
      message: issue.message,
      suggestion: issue.suggestion,
      ref: null,
    });
  }

  return findings;
}

/** Scan every workflow file of the target and build a stable, sorted result. */
export function scan(target: string, config: Config, cwd: string = process.cwd()): ScanResult {
  const absoluteFiles = discoverWorkflowFiles(target);
  const shown = absoluteFiles.map((file) => displayPath(file, cwd));
  const findings: Finding[] = [];
  absoluteFiles.forEach((file, index) => {
    findings.push(...scanFile(file, shown[index], config));
  });

  findings.sort((a, b) => {
    const byFile = shown.indexOf(a.file) - shown.indexOf(b.file);
    if (byFile !== 0) return byFile;
    const lineA = a.line ?? Number.MAX_SAFE_INTEGER;
    const lineB = b.line ?? Number.MAX_SAFE_INTEGER;
    if (lineA !== lineB) return lineA - lineB;
    return SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
  });

  const counts = { critical: 0, error: 0, warning: 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  return { files: shown, findings, counts };
}
