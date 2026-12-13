import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  checkPermissions,
  checkUses,
  classifyUses,
  isAllowlisted,
  isDockerDigestPinned,
  isFloatingRef,
  isFullSha,
  isShortSha,
  parseUses,
} from '../src/rules';

const FULL_SHA = '11bd71901bbe5b1630ceea73d27597364c9af683';
const DIGEST = '6baf43584bcb78f2e5847d1de515f23499913ac9f12bdf834811a3145eb11ca1';

describe('SHA 固定判断', () => {
  it('接受 40 位十六进制完整 SHA（大小写不敏感）', () => {
    assert.equal(isFullSha(FULL_SHA), true);
    assert.equal(isFullSha(FULL_SHA.toUpperCase()), true);
    assert.equal(isFullSha(`  ${FULL_SHA}  `), true);
  });

  it('拒绝短 SHA、tag、分支与 41 位字符串', () => {
    for (const ref of ['v4', 'main', '1bd1e32', 'abcdef0123456789', `${FULL_SHA}0`, '']) {
      assert.equal(isFullSha(ref), false, ref);
    }
  });

  it('短 SHA 能被识别为短 SHA', () => {
    assert.equal(isShortSha('1bd1e32'), true);
    assert.equal(isShortSha('abcdef0123456789'), true);
    assert.equal(isShortSha(FULL_SHA), false);
    assert.equal(isShortSha('v4'), false);
  });

  it('完整 SHA 的 uses 不产生问题', () => {
    assert.equal(checkUses(`actions/checkout@${FULL_SHA}`), null);
    assert.equal(checkUses(`some/sub/dir/action@${FULL_SHA}`), null);
  });

  it('tag、短 SHA、缺少 ref 均报 error', () => {
    for (const uses of ['actions/checkout@v4', 'actions/cache@1bd1e32', 'actions/checkout', 'actions/checkout@']) {
      const issue = checkUses(uses);
      assert.ok(issue, uses);
      assert.equal(issue.severity, 'error', uses);
      assert.equal(issue.rule, 'unpinned-action', uses);
      assert.ok(issue.suggestion.length > 0);
    }
  });

  it('带子路径的 action 也能正确拆解 repo 与 ref', () => {
    assert.deepEqual(parseUses('some/sub/dir/action@v4'), {
      kind: 'remote',
      repo: 'some/sub/dir/action',
      ref: 'v4',
      raw: 'some/sub/dir/action@v4',
    });
  });
});

describe('浮动分支判断', () => {
  it('识别 main/master/latest/HEAD 及 refs/heads 前缀', () => {
    for (const ref of ['main', 'MASTER', 'latest', 'HEAD', 'refs/heads/main', 'refs/heads/HEAD']) {
      assert.equal(isFloatingRef(ref), true, ref);
    }
    for (const ref of ['v4', 'release/v1', 'maine', FULL_SHA]) {
      assert.equal(isFloatingRef(ref), false, ref);
    }
  });

  it('浮动分支是更严重的 CRITICAL', () => {
    for (const uses of ['some/action@main', 'some/action@master', 'some/action@latest', 'some/action@HEAD']) {
      const issue = checkUses(uses);
      assert.ok(issue, uses);
      assert.equal(issue.severity, 'critical', uses);
      assert.equal(issue.rule, 'floating-ref', uses);
      assert.match(issue.message, /浮动分支/);
    }
  });
});

describe('本地 / docker 引用不误报', () => {
  it('正确分类', () => {
    assert.equal(classifyUses('./.github/actions/foo'), 'local');
    assert.equal(classifyUses('../shared/action'), 'local');
    assert.equal(classifyUses('docker://alpine:3.19'), 'docker');
    assert.equal(classifyUses('actions/checkout@v4'), 'remote');
  });

  it('本地 action 永远不报问题', () => {
    for (const uses of ['./.github/actions/foo', '../shared/action', './action']) {
      assert.equal(checkUses(uses), null, uses);
      assert.equal(parseUses(uses).kind, 'local');
    }
  });

  it('固定 digest 的 docker 引用不报问题', () => {
    assert.equal(isDockerDigestPinned(`docker://alpine@sha256:${DIGEST}`), true);
    assert.equal(checkUses(`docker://alpine@sha256:${DIGEST}`), null);
  });

  it('未固定 digest 的 docker 引用只给 warning 提示', () => {
    for (const uses of ['docker://alpine:3.19', `docker://alpine@sha256:${DIGEST.slice(0, 63)}`]) {
      const issue = checkUses(uses);
      assert.ok(issue, uses);
      assert.equal(issue.severity, 'warning', uses);
      assert.equal(issue.rule, 'unpinned-docker', uses);
    }
  });
});

describe('permissions 检查', () => {
  it('缺失声明报 error', () => {
    const issues = checkPermissions(undefined);
    assert.equal(issues.length, 1);
    assert.equal(issues[0].severity, 'error');
    assert.equal(issues[0].rule, 'missing-permissions');
  });

  it('write-all 报 warning 提示', () => {
    const issues = checkPermissions('write-all');
    assert.equal(issues.length, 1);
    assert.equal(issues[0].rule, 'broad-permissions');
    assert.equal(issues[0].severity, 'warning');
  });

  it('过宽写权限报 warning（高风险 scope 或多个 write）', () => {
    assert.equal(checkPermissions({ contents: 'write' }).length, 1);
    assert.match(checkPermissions({ contents: 'write' })[0].message, /高风险/);
    assert.equal(checkPermissions({ issues: 'write', 'pull-requests': 'write' }).length, 1);
  });

  it('最小权限声明通过', () => {
    assert.deepEqual(checkPermissions('read-all'), []);
    assert.deepEqual(checkPermissions({ contents: 'read' }), []);
    assert.deepEqual(checkPermissions({}), []);
    assert.deepEqual(checkPermissions({ issues: 'write' }), []);
  });

  it('ignorePermissionsCheck 跳过全部权限检查', () => {
    assert.deepEqual(checkPermissions(undefined, true), []);
    assert.deepEqual(checkPermissions('write-all', true), []);
  });

  it('异常格式给出 warning 而非崩溃', () => {
    const issues = checkPermissions(['contents']);
    assert.equal(issues[0].rule, 'broad-permissions');
    assert.equal(issues[0].severity, 'warning');
  });
});

describe('allowlist', () => {
  it('按完整 uses 值或 owner/repo 匹配，忽略大小写', () => {
    assert.equal(isAllowlisted('actions/checkout@v4', ['actions/checkout@v4']), true);
    assert.equal(isAllowlisted('actions/checkout@v3', ['actions/checkout']), true);
    assert.equal(isAllowlisted('Actions/Checkout@v4', ['actions/checkout']), true);
    assert.equal(isAllowlisted('other/action@v4', ['actions/checkout']), false);
  });

  it('支持尾部 * 前缀匹配', () => {
    assert.equal(isAllowlisted('actions/checkout@v4', ['actions/*']), true);
    assert.equal(isAllowlisted('actions/setup-node@main', ['actions/*']), true);
    assert.equal(isAllowlisted('other/action@v4', ['actions/*']), false);
  });

  it('被允许的浮动分支与 docker 引用不产生问题', () => {
    assert.equal(checkUses('some/action@main', ['some/action']), null);
    assert.equal(checkUses('docker://alpine:3.19', ['docker://alpine*']), null);
  });

  it('空列表与空字符串不误放行', () => {
    assert.equal(isAllowlisted('actions/checkout@v4', []), false);
    assert.equal(isAllowlisted('actions/checkout@v4', ['']), false);
    assert.ok(checkUses('actions/checkout@v4', ['']));
  });
});
