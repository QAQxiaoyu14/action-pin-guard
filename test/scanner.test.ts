import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { CliError } from '../src/config';
import { discoverWorkflowFiles, displayPath, guessRepoRoot, scan, scanFile } from '../src/scanner';
import { DEFAULT_CONFIG } from '../src/types';

const FULL_SHA = '11bd71901bbe5b1630ceea73d27597364c9af683';
let tmp: string;

before(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'apg-scan-'));
});
after(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function write(dir: string, name: string, content: string): string {
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  writeFileSync(file, content, 'utf8');
  return file;
}

describe('scanFile 行号与识别能力', () => {
  it('uses 与 permissions 的行号来自 YAML AST，精确到行', () => {
    const file = path.join(tmp, 'line-test.yml');
    const text = [
      'name: Demo', // 1
      'on: push', // 2
      'permissions: write-all', // 3
      'jobs:', // 4
      '  build:', // 5
      '    runs-on: ubuntu-latest', // 6
      '    steps:', // 7
      '      - uses: actions/checkout@v4', // 8
      '      - uses: ./local', // 9
      `      - uses: actions/setup-node@${FULL_SHA}`, // 10
      '      - uses: some/action@main', // 11
      '      - uses: docker://alpine:3.19', // 12
    ].join('\n');
    writeFileSync(file, text, 'utf8');

    const findings = scanFile(file, 'line-test.yml', DEFAULT_CONFIG);
    const byRef = new Map(findings.filter((f) => f.ref).map((f) => [f.ref, f]));
    assert.equal(byRef.get('actions/checkout@v4')?.line, 8);
    assert.equal(byRef.get('some/action@main')?.line, 11);
    assert.equal(byRef.get('docker://alpine:3.19')?.line, 12);
    assert.equal(byRef.has('./local'), false);
    assert.equal(byRef.has(`actions/setup-node@${FULL_SHA}`), false);
    assert.equal(byRef.size, 3);

    const broad = findings.find((f) => f.rule === 'broad-permissions');
    assert.ok(broad);
    assert.equal(broad.line, 3);
    assert.equal(findings.find((f) => f.rule === 'missing-permissions'), undefined);
  });

  it('缺失 permissions 的 finding 无行号但仍带文件与 uses 值', () => {
    const file = write(tmp, 'no-perm.yml', 'jobs:\n  build:\n    steps:\n      - uses: actions/checkout@v4\n');
    const findings = scanFile(file, 'no-perm.yml', DEFAULT_CONFIG);
    const missing = findings.find((f) => f.rule === 'missing-permissions');
    assert.ok(missing);
    assert.equal(missing.line, null);
    assert.equal(missing.file, 'no-perm.yml');
    assert.equal(findings.find((f) => f.rule === 'unpinned-action')?.ref, 'actions/checkout@v4');
  });

  it('job 级 permissions 不会被当成顶层声明', () => {
    const file = write(
      tmp,
      'job-perm.yml',
      'jobs:\n  build:\n    permissions:\n      contents: read\n    steps:\n      - run: echo ok\n',
    );
    const findings = scanFile(file, 'job-perm.yml', DEFAULT_CONFIG);
    assert.deepEqual(findings.map((f) => f.rule), ['missing-permissions']);
  });

  it('YAML 解析错误作为文件错误抛 CliError(2)', () => {
    const file = write(tmp, 'broken.yml', 'jobs:\n  build: [1\n');
    assert.throws(() => scanFile(file, 'broken.yml', DEFAULT_CONFIG), (error: unknown) => {
      assert.ok(error instanceof CliError);
      assert.equal(error.exitCode, 2);
      return true;
    });
  });
});

describe('discoverWorkflowFiles', () => {
  it('仓库根目录优先扫描 .github/workflows 下的 yml/yaml', () => {
    const repo = path.join(tmp, 'repo');
    const wf = path.join(repo, '.github', 'workflows');
    write(wf, 'a.yml', 'name: a\n');
    write(wf, 'b.yaml', 'name: b\n');
    write(wf, 'notes.txt', 'ignored');
    write(repo, 'root.yml', 'name: root\n');
    assert.deepEqual(discoverWorkflowFiles(repo), [path.join(wf, 'a.yml'), path.join(wf, 'b.yaml')]);
  });

  it('可直接传 .github/workflows 目录', () => {
    const repo = path.join(tmp, 'repo');
    assert.equal(discoverWorkflowFiles(path.join(repo, '.github', 'workflows')).length, 2);
  });

  it('单文件路径直接返回', () => {
    assert.deepEqual(discoverWorkflowFiles(path.join(tmp, 'no-perm.yml')), [path.join(tmp, 'no-perm.yml')]);
  });

  it('路径不存在或目录内无 workflow 时报 CliError(2)', () => {
    const empty = path.join(tmp, 'empty');
    mkdirSync(empty, { recursive: true });
    for (const target of [path.join(tmp, 'nope'), empty]) {
      assert.throws(() => discoverWorkflowFiles(target), (error: unknown) => {
        assert.ok(error instanceof CliError);
        assert.equal(error.exitCode, 2);
        return true;
      });
    }
  });
});

describe('guessRepoRoot / displayPath', () => {
  it('从 workflows 目录推断仓库根', () => {
    const repo = path.join(tmp, 'repo');
    assert.equal(guessRepoRoot(path.join(repo, '.github', 'workflows')), repo);
    assert.equal(guessRepoRoot(repo), repo);
    assert.equal(guessRepoRoot(path.join(tmp, 'no-perm.yml')), tmp);
  });

  it('cwd 内用相对路径，cwd 外用绝对路径', () => {
    assert.equal(displayPath(path.join(tmp, 'a.yml'), tmp), 'a.yml');
    assert.equal(displayPath('/etc/hosts', tmp), '/etc/hosts');
  });
});

describe('scan 集成', () => {
  it('汇总文件、计数、排序并应用 allowlist / ignorePermissionsCheck', () => {
    const repo = path.join(tmp, 'repo');
    const result = scan(repo, DEFAULT_CONFIG, repo);
    assert.equal(result.files.length, 2);
    assert.ok(result.counts.critical + result.counts.error + result.counts.warning > 0);
    assert.equal(result.findings.length, result.counts.critical + result.counts.error + result.counts.warning);
    for (const finding of result.findings) {
      assert.ok(result.files.includes(finding.file));
    }

    const relaxed = scan(repo, { allowlist: ['*'], ignorePermissionsCheck: true, failOn: 'error' }, repo);
    assert.equal(relaxed.findings.length, 0);
    assert.deepEqual(relaxed.counts, { critical: 0, error: 0, warning: 0 });
  });
});
