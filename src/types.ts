/** Shared types and constants for action-pin-guard. */

export const VERSION = '0.1.0';

/** CRITICAL is a more severe subclass of ERROR; both count as errors for exit codes. */
export type Severity = 'critical' | 'error' | 'warning';

export type RuleId =
  | 'floating-ref'
  | 'unpinned-action'
  | 'unpinned-docker'
  | 'missing-permissions'
  | 'broad-permissions';

export type FailOn = 'error' | 'warning' | 'never';
export type OutputFormat = 'text' | 'json' | 'markdown';

export interface Finding {
  /** Path shown to the user (relative to cwd when possible). */
  file: string;
  /** 1-based line number, or null when no precise location exists. */
  line: number | null;
  severity: Severity;
  rule: RuleId;
  message: string;
  suggestion: string;
  /** The original `uses:` value, or null for workflow-level findings. */
  ref: string | null;
}

export interface Config {
  allowlist: string[];
  ignorePermissionsCheck: boolean;
  failOn: FailOn;
}

export const DEFAULT_CONFIG: Config = {
  allowlist: [],
  ignorePermissionsCheck: false,
  failOn: 'error',
};

export interface Counts {
  critical: number;
  error: number;
  warning: number;
}

export interface ScanResult {
  /** Display paths of every workflow file that was parsed. */
  files: string[];
  findings: Finding[];
  counts: Counts;
}

export const RULE_LABELS: Record<RuleId, string> = {
  'floating-ref': '浮动分支引用',
  'unpinned-action': '未固定 action',
  'unpinned-docker': '未固定 docker digest',
  'missing-permissions': '缺少 permissions',
  'broad-permissions': '过宽写权限',
};

export const SEVERITY_RANK: Record<Severity, number> = {
  critical: 0,
  error: 1,
  warning: 2,
};

export const FAIL_ON_VALUES: FailOn[] = ['error', 'warning', 'never'];
export const FORMAT_VALUES: OutputFormat[] = ['text', 'json', 'markdown'];
