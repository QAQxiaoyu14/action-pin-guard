import { FailOn, OutputFormat, RULE_LABELS, ScanResult, VERSION } from './types';

const SEVERITY_TAG: Record<string, string> = {
  critical: '[CRITICAL]',
  error: '[ERROR]  ',
  warning: '[WARNING]',
};

const SEVERITY_MARK: Record<string, string> = {
  critical: '🔴 CRITICAL',
  error: '🟠 ERROR',
  warning: '🟡 WARNING',
};

function location(file: string, line: number | null): string {
  return line === null ? file : `${file}:${line}`;
}

/** Human readable output with file:line, severity and a fix suggestion. */
export function renderText(result: ScanResult): string {
  const lines: string[] = [];
  lines.push(`action-pin-guard v${VERSION}`);
  lines.push(`扫描文件 (${result.files.length}):`);
  for (const file of result.files) lines.push(`  - ${file}`);
  lines.push('');

  if (result.findings.length === 0) {
    lines.push('✅ 未发现问题：所有 action 引用均已固定，permissions 声明符合最小权限原则。');
  } else {
    for (const finding of result.findings) {
      const where = location(finding.file, finding.line);
      lines.push(`${SEVERITY_TAG[finding.severity]} ${where}  ${finding.rule} (${RULE_LABELS[finding.rule]})`);
      lines.push(`  问题: ${finding.message}`);
      lines.push(`  建议: ${finding.suggestion}`);
      if (finding.line === null && finding.ref !== null) {
        lines.push(`  引用: ${finding.ref}`);
      }
    }
  }

  lines.push('');
  lines.push(
    `摘要: CRITICAL ${result.counts.critical} · ERROR ${result.counts.error} · WARNING ${result.counts.warning}` +
      `（共 ${result.findings.length} 项）`,
  );
  return lines.join('\n');
}

/** Stable machine-readable output. */
export function renderJson(result: ScanResult, failOn: FailOn = 'error'): string {
  return JSON.stringify(
    {
      tool: 'action-pin-guard',
      version: VERSION,
      failOn,
      filesScanned: result.files,
      summary: {
        critical: result.counts.critical,
        error: result.counts.error,
        warning: result.counts.warning,
        total: result.findings.length,
      },
      findings: result.findings.map((finding) => ({
        file: finding.file,
        line: finding.line,
        severity: finding.severity,
        rule: finding.rule,
        message: finding.message,
        suggestion: finding.suggestion,
        ref: finding.ref,
      })),
    },
    null,
    2,
  );
}

function mdCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

/** Markdown report meant for PR comments and GITHUB_STEP_SUMMARY. */
export function renderMarkdown(result: ScanResult): string {
  const lines: string[] = [];
  lines.push('## 🛡️ action-pin-guard 报告');
  lines.push('');
  lines.push(
    `扫描 **${result.files.length}** 个 workflow 文件，发现 **${result.findings.length}** 项问题` +
      `（CRITICAL ${result.counts.critical} · ERROR ${result.counts.error} · WARNING ${result.counts.warning}）。`,
  );
  lines.push('');

  if (result.findings.length === 0) {
    lines.push('✅ 所有 action 引用均已固定到完整 commit SHA，且 permissions 声明符合最小权限原则。');
    return lines.join('\n');
  }

  lines.push('| 严重级别 | 文件:行 | 检查项 | 问题 | 修复建议 |');
  lines.push('| --- | --- | --- | --- | --- |');
  for (const finding of result.findings) {
    const where = location(finding.file, finding.line);
    lines.push(
      `| ${SEVERITY_MARK[finding.severity]} | \`${mdCell(where)}\` | \`${finding.rule}\` | ` +
        `${mdCell(finding.message)} | ${mdCell(finding.suggestion)} |`,
    );
  }
  lines.push('');
  lines.push('<details><summary>扫描的文件</summary>');
  lines.push('');
  for (const file of result.files) lines.push(`- \`${file}\``);
  lines.push('');
  lines.push('</details>');
  return lines.join('\n');
}

export function render(result: ScanResult, format: OutputFormat, failOn: FailOn = 'error'): string {
  switch (format) {
    case 'json':
      return renderJson(result, failOn);
    case 'markdown':
      return renderMarkdown(result);
    case 'text':
    default:
      return renderText(result);
  }
}
