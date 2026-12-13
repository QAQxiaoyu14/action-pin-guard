import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { parseArgs } from '../src/cli';
import { CliError } from '../src/config';
import { determineExitCode } from '../src/exit';
import { ScanResult } from '../src/types';

const projectRoot = path.resolve(__dirname, '../..');
const cliPath = path.join(projectRoot, 'dist', 'src', 'cli.js');
let tmp: string;

before(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'apg-cli-'));
});
after(() => {
  rmSync(tmp, { recursive: true, force: true });
});

interface RunResult {
  status: number | null;
  stdout: string;
  stderr: string;
}

function run(args: string[], env: Record<string, string> = {}): RunResult {
  const result = spawnSync(process.execPath, [cliPath, ...args], {
    cwd: projectRoot,
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

describe('parseArgs', () => {
  it('默认值与位置参数', () => {
    const args = parseArgs([]);
    assert.equal(args.target, '.');
    assert.equal(args.format, 'text');
    assert.equal(args.help, false);
    assert.equal(parseArgs(['examples/bad.yml']).target, 'examples/bad.yml');
  });

  it('支持 --flag value 与 --flag=value', () => {
    assert.equal(parseArgs(['--format=json']).format, 'json');
    assert.equal(parseArgs(['--format', 'markdown']).format, 'markdown');
    assert.equal(parseArgs(['--fail-on=warning']).failOn, 'warning');
    assert.equal(parseArgs(['--config', 'cfg.json']).configPath, 'cfg.json');
    assert.equal(parseArgs(['--step-summary']).stepSummary, 'env');
    assert.equal(parseArgs(['--step-summary', 'out.md']).stepSummary, 'out.md');
    assert.equal(parseArgs(['--help']).help, true);
  });

  it('非法参数抛 CliError(2)', () => {
    for (const argv of [
      ['--format', 'xml'],
      ['--fail-on', 'critical'],
      ['--format'],
      ['--unknown'],
      ['a.yml', 'b.yml'],
    ]) {
      assert.throws(() => parseArgs(argv), (error: unknown) => {
        assert.ok(error instanceof CliError);
        assert.equal(error.exitCode, 2);
        return true;
      });
    }
  });
});

describe('determineExitCode 纯函数', () => {
  const make = (critical: number, error: number, warning: number): ScanResult => ({
    files: [],
    findings: [],
    counts: { critical, error, warning },
  });

  it('默认 failOn=error：CRITICAL/ERROR 返回 1，仅 warning 返回 0', () => {
    assert.equal(determineExitCode(make(0, 0, 0)), 0);
    assert.equal(determineExitCode(make(0, 0, 1)), 0);
    assert.equal(determineExitCode(make(0, 1, 0)), 1);
    assert.equal(determineExitCode(make(1, 0, 0)), 1);
  });

  it('failOn=warning：任意问题返回 1', () => {
    assert.equal(determineExitCode(make(0, 0, 0), 'warning'), 0);
    assert.equal(determineExitCode(make(0, 0, 1), 'warning'), 1);
    assert.equal(determineExitCode(make(1, 0, 0), 'warning'), 1);
  });

  it('failOn=never：始终返回 0', () => {
    assert.equal(determineExitCode(make(3, 3, 3), 'never'), 0);
  });
});

describe('CLI 真实子进程退出码', () => {
  it('--version / --help 返回 0', () => {
    const version = run(['--version']);
    assert.equal(version.status, 0);
    assert.match(version.stdout, /action-pin-guard v0\.1\.0/);
    const help = run(['--help']);
    assert.equal(help.status, 0);
    assert.match(help.stdout, /用法:/);
  });

  it('参数错误一律返回 2 且写 stderr', () => {
    for (const args of [
      ['--format', 'xml'],
      ['--format'],
      ['--unknown'],
      ['a.yml', 'b.yml'],
      ['--config', path.join(tmp, 'missing.json')],
    ]) {
      const result = run(args);
      assert.equal(result.status, 2, args.join(' '));
      assert.match(result.stderr, /action-pin-guard:/);
    }
  });

  it('路径不存在返回 2', () => {
    const result = run([path.join(tmp, 'no-such-file.yml')]);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /路径不存在/);
  });

  it('有问题示例：报出未固定引用并返回 1', () => {
    const result = run(['examples/bad.yml']);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /actions\/checkout@v4/);
    assert.match(result.stdout, /some-org\/some-action@main/);
    assert.match(result.stdout, /\[CRITICAL\]/);
    assert.match(result.stdout, /missing-permissions/);
    assert.match(result.stdout, /摘要: CRITICAL 2 · ERROR 4 · WARNING 1（共 7 项）/);
  });

  it('已修复示例：无问题并返回 0', () => {
    const result = run(['examples/fixed.yml']);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /✅ 未发现问题/);
  });

  it('json 格式返回可解析报告且退出码一致', () => {
    const result = run(['examples/bad.yml', '--format=json']);
    assert.equal(result.status, 1);
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.summary.critical, 2);
    assert.equal(parsed.summary.error, 4);
    assert.equal(parsed.summary.warning, 1);
    assert.equal(parsed.summary.total, 7);
    assert.equal(parsed.failOn, 'error');
    assert.ok(parsed.findings.some((f: { rule: string }) => f.rule === 'floating-ref'));
  });

  it('markdown 格式输出表格且退出码一致', () => {
    const result = run(['examples/bad.yml', '--format', 'markdown']);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /^## 🛡️ action-pin-guard 报告/m);
    assert.match(result.stdout, /\| 严重级别 \|/);
  });

  it('failOn=warning 让 warning 也失败，failOn=never 始终通过', () => {
    assert.equal(run(['examples/fixed.yml', '--fail-on', 'warning']).status, 0);
    assert.equal(run(['examples/bad.yml', '--fail-on', 'warning']).status, 1);
    assert.equal(run(['examples/bad.yml', '--fail-on', 'never']).status, 0);
  });

  it('配置文件里的 failOn 生效', () => {
    const configPath = path.join(tmp, 'guard.json');
    writeFileSync(configPath, JSON.stringify({ failOn: 'never' }), 'utf8');
    assert.equal(run(['examples/bad.yml', '--config', configPath]).status, 0);
    assert.equal(run(['examples/bad.yml', '--config', configPath, '--fail-on', 'error']).status, 1);
  });

  it('allowlist 与 ignorePermissionsCheck 通过配置文件生效', () => {
    const configPath = path.join(tmp, 'allow.json');
    writeFileSync(
      configPath,
      JSON.stringify({ allowlist: ['actions/*', 'some-org/*', 'docker://*'], ignorePermissionsCheck: true }),
      'utf8',
    );
    const result = run(['examples/bad.yml', '--config', configPath, '--format', 'json']);
    assert.equal(result.status, 0);
    assert.equal(JSON.parse(result.stdout).summary.total, 0);
  });

  it('--step-summary 追加 markdown 报告到指定文件', () => {
    const summary = path.join(tmp, 'summary.md');
    writeFileSync(summary, '# existing\n', 'utf8');
    const first = run(['examples/fixed.yml', '--step-summary', summary]);
    assert.equal(first.status, 0);
    const content = readFileSync(summary, 'utf8');
    assert.match(content, /^# existing/m);
    assert.match(content, /## 🛡️ action-pin-guard 报告/);
    run(['examples/bad.yml', '--step-summary', summary]);
    assert.equal((readFileSync(summary, 'utf8').match(/## 🛡️ action-pin-guard 报告/g) ?? []).length, 2);
  });

  it('--step-summary 省略取值时读取 GITHUB_STEP_SUMMARY', () => {
    const summary = path.join(tmp, 'env-summary.md');
    const result = run(['examples/fixed.yml', '--step-summary'], { GITHUB_STEP_SUMMARY: summary });
    assert.equal(result.status, 0);
    assert.match(readFileSync(summary, 'utf8'), /✅/);
  });

  it('默认路径扫描当前目录的 .github/workflows', () => {
    const result = run([]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /\.github\/workflows\/ci\.yml/);
    assert.match(result.stdout, /✅ 未发现问题/);
  });
});
