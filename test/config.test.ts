import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { CliError, loadConfig, normalizeConfig } from '../src/config';

let tmp: string;

before(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'apg-config-'));
});
after(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe('normalizeConfig', () => {
  it('空对象得到默认值', () => {
    assert.deepEqual(normalizeConfig({}, 'x'), {
      allowlist: [],
      ignorePermissionsCheck: false,
      failOn: 'error',
    });
  });

  it('接受完整合法配置', () => {
    assert.deepEqual(
      normalizeConfig(
        { allowlist: ['actions/checkout'], ignorePermissionsCheck: true, failOn: 'warning', extra: 'ignored' },
        'x',
      ),
      { allowlist: ['actions/checkout'], ignorePermissionsCheck: true, failOn: 'warning' },
    );
  });

  it('非法字段抛 CliError 且退出码为 2', () => {
    const bad = [
      null,
      [],
      { allowlist: 'actions/checkout' },
      { allowlist: [1] },
      { ignorePermissionsCheck: 'yes' },
      { failOn: 'critical' },
    ];
    for (const value of bad) {
      assert.throws(() => normalizeConfig(value, 'x'), (error: unknown) => {
        assert.ok(error instanceof CliError);
        assert.equal(error.exitCode, 2);
        return true;
      });
    }
  });
});

describe('loadConfig', () => {
  it('显式路径读取配置', () => {
    const file = path.join(tmp, 'custom.json');
    writeFileSync(file, JSON.stringify({ allowlist: ['some/action@main'], failOn: 'never' }), 'utf8');
    const config = loadConfig(file);
    assert.deepEqual(config.allowlist, ['some/action@main']);
    assert.equal(config.failOn, 'never');
  });

  it('显式路径不存在 -> CliError(2)', () => {
    assert.throws(() => loadConfig(path.join(tmp, 'missing.json')), CliError);
  });

  it('非法 JSON -> CliError(2)', () => {
    const file = path.join(tmp, 'broken.json');
    writeFileSync(file, '{ not json', 'utf8');
    assert.throws(() => loadConfig(file), CliError);
  });

  it('按 searchDirs 优先级自动发现 .action-pin-guard.json', () => {
    const first = path.join(tmp, 'first');
    const second = path.join(tmp, 'second');
    for (const dir of [first, second]) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(path.join(first, '.action-pin-guard.json'), JSON.stringify({ failOn: 'never' }), 'utf8');
    writeFileSync(path.join(second, '.action-pin-guard.json'), JSON.stringify({ failOn: 'warning' }), 'utf8');
    assert.equal(loadConfig(undefined, [first, second]).failOn, 'never');
    assert.equal(loadConfig(undefined, [second, first]).failOn, 'warning');
  });

  it('找不到配置返回默认值', () => {
    assert.deepEqual(loadConfig(undefined, [path.join(tmp, 'nothing-here')]), {
      allowlist: [],
      ignorePermissionsCheck: false,
      failOn: 'error',
    });
  });
});
