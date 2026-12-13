import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { render, renderJson, renderMarkdown, renderText } from '../src/report';
import { ScanResult } from '../src/types';

const result: ScanResult = {
  files: ['examples/bad.yml'],
  findings: [
    {
      file: 'examples/bad.yml',
      line: 12,
      severity: 'critical',
      rule: 'floating-ref',
      message: '引用浮动分支 | 上游可改写',
      suggestion: '固定为完整 SHA | 并加行尾注释',
      ref: 'some/action@main',
    },
    {
      file: 'examples/bad.yml',
      line: null,
      severity: 'error',
      rule: 'missing-permissions',
      message: 'workflow 缺少顶层 permissions 声明',
      suggestion: '添加 permissions: contents: read',
      ref: null,
    },
  ],
  counts: { critical: 1, error: 1, warning: 0 },
};

const clean: ScanResult = { files: ['examples/fixed.yml'], findings: [], counts: { critical: 0, error: 0, warning: 0 } };

describe('text 输出', () => {
  it('带文件:行号、严重级别、修复建议与摘要', () => {
    const out = renderText(result);
    assert.match(out, /examples\/bad\.yml:12/);
    assert.match(out, /\[CRITICAL\]/);
    assert.match(out, /\[ERROR\]/);
    assert.match(out, /问题: 引用浮动分支/);
    assert.match(out, /建议: 固定为完整 SHA/);
    assert.match(out, /摘要: CRITICAL 1 · ERROR 1 · WARNING 0（共 2 项）/);
  });

  it('无行号时至少给出文件与 uses 值', () => {
    const noLine: ScanResult = {
      files: ['w.yml'],
      findings: [
        {
          file: 'w.yml',
          line: null,
          severity: 'error',
          rule: 'unpinned-action',
          message: '未固定到完整 commit SHA: actions/checkout@v4',
          suggestion: '固定为完整 commit SHA',
          ref: 'actions/checkout@v4',
        },
      ],
      counts: { critical: 0, error: 1, warning: 0 },
    };
    const out = renderText(noLine);
    assert.match(out, /\[ERROR\]\s+w\.yml\s+unpinned-action/);
    assert.match(out, /引用: actions\/checkout@v4/);
    assert.match(out, /actions\/checkout@v4/);
  });

  it('干净结果给出通过提示', () => {
    assert.match(renderText(clean), /✅ 未发现问题/);
  });
});

describe('json 输出', () => {
  it('结构稳定可解析，failOn 可覆盖，line 为 null 时保留 null', () => {
    const parsed = JSON.parse(renderJson(result, 'warning'));
    assert.equal(parsed.tool, 'action-pin-guard');
    assert.equal(parsed.version, '0.1.0');
    assert.equal(parsed.failOn, 'warning');
    assert.deepEqual(parsed.filesScanned, ['examples/bad.yml']);
    assert.deepEqual(parsed.summary, { critical: 1, error: 1, warning: 0, total: 2 });
    assert.equal(parsed.findings[0].line, 12);
    assert.equal(parsed.findings[0].rule, 'floating-ref');
    assert.equal(parsed.findings[0].ref, 'some/action@main');
    assert.equal(parsed.findings[1].line, null);
    assert.equal(parsed.findings[1].ref, null);
  });

  it('干净结果 findings 为空数组', () => {
    assert.deepEqual(JSON.parse(renderJson(clean)).findings, []);
  });
});

describe('markdown 输出', () => {
  it('适合 PR 评论：标题、表格、级别标记、修复建议、文件清单', () => {
    const out = renderMarkdown(result);
    assert.match(out, /^## 🛡️ action-pin-guard 报告/);
    assert.match(out, /\| 严重级别 \| 文件:行 \| 检查项 \| 问题 \| 修复建议 \|/);
    assert.match(out, /🔴 CRITICAL/);
    assert.match(out, /🟠 ERROR/);
    assert.match(out, /`examples\/bad\.yml:12`/);
    assert.match(out, /`floating-ref`/);
    assert.match(out, /固定为完整 SHA/);
    assert.match(out, /<details><summary>扫描的文件<\/summary>/);
  });

  it('表格单元格转义竖线', () => {
    assert.match(renderMarkdown(result), /引用浮动分支 \\\| 上游可改写/);
  });

  it('干净结果给出 ✅ 且无表格', () => {
    const out = renderMarkdown(clean);
    assert.match(out, /✅/);
    assert.doesNotMatch(out, /\| 严重级别 \|/);
  });
});

describe('render 分派', () => {
  it('三种格式与对应渲染函数一致', () => {
    assert.equal(render(result, 'text'), renderText(result));
    assert.equal(render(result, 'json', 'never'), renderJson(result, 'never'));
    assert.equal(render(result, 'markdown'), renderMarkdown(result));
  });
});
