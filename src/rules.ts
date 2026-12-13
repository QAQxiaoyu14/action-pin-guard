/** Pure check rules. No filesystem or YAML parsing happens here. */

import { RuleId, Severity } from './types';

const FULL_SHA_RE = /^[0-9a-f]{40}$/i;
const SHORT_SHA_RE = /^[0-9a-f]{7,39}$/i;
const DOCKER_DIGEST_RE = /@sha256:[0-9a-f]{64}$/i;
const FLOATING_REFS = new Set(['main', 'master', 'latest', 'head']);
const HIGH_RISK_SCOPES = new Set([
  'contents',
  'actions',
  'packages',
  'id-token',
  'deployments',
  'security-events',
]);

export type UsesKind = 'local' | 'docker' | 'remote';

export interface UseIssue {
  severity: Severity;
  rule: RuleId;
  message: string;
  suggestion: string;
}

export interface ParsedUses {
  kind: UsesKind;
  /** `owner/repo[/subdir]` for remote refs, null otherwise. */
  repo: string | null;
  /** Everything after the last `@` for remote refs, null otherwise. */
  ref: string | null;
  raw: string;
}

/** True only for a complete 40-character hexadecimal commit SHA. */
export function isFullSha(ref: string): boolean {
  return FULL_SHA_RE.test(ref.trim());
}

/** Short (abbreviated) SHAs are not immutable pins. */
export function isShortSha(ref: string): boolean {
  return SHORT_SHA_RE.test(ref.trim());
}

/** Floating branches: main / master / latest / HEAD, optionally refs/heads/ prefixed. */
export function isFloatingRef(ref: string): boolean {
  let value = ref.trim().toLowerCase();
  if (value.startsWith('refs/heads/')) {
    value = value.slice('refs/heads/'.length);
  }
  return FLOATING_REFS.has(value);
}

export function classifyUses(raw: string): UsesKind {
  const value = raw.trim();
  if (value.startsWith('./') || value.startsWith('../')) return 'local';
  if (value.startsWith('docker://')) return 'docker';
  return 'remote';
}

export function parseUses(raw: string): ParsedUses {
  const value = raw.trim();
  const kind = classifyUses(value);
  if (kind !== 'remote') return { kind, repo: null, ref: null, raw: value };

  const at = value.lastIndexOf('@');
  if (at <= 0 || at === value.length - 1) {
    return { kind, repo: at === value.length - 1 ? value.slice(0, at) : value, ref: null, raw: value };
  }
  return { kind, repo: value.slice(0, at), ref: value.slice(at + 1), raw: value };
}

/**
 * Allowlist entries match either the full `uses:` value or the `owner/repo`
 * part (case-insensitive). A trailing `*` enables prefix matching.
 */
export function isAllowlisted(raw: string, allowlist: string[]): boolean {
  const parsed = parseUses(raw);
  const candidates = [parsed.raw.toLowerCase()];
  if (parsed.repo) candidates.push(parsed.repo.toLowerCase());

  return allowlist.some((entry) => {
    const pattern = entry.trim().toLowerCase();
    if (!pattern) return false;
    if (candidates.includes(pattern)) return true;
    if (pattern.endsWith('*')) {
      const prefix = pattern.slice(0, -1);
      return candidates.some((candidate) => candidate.startsWith(prefix));
    }
    return false;
  });
}

export function isDockerDigestPinned(raw: string): boolean {
  return DOCKER_DIGEST_RE.test(raw.trim());
}

/** Check a single `uses:` value. Returns null when the reference is acceptable. */
export function checkUses(raw: string, allowlist: string[] = []): UseIssue | null {
  const parsed = parseUses(raw);

  // Local composite / JS actions live in the repository and cannot be hijacked
  // by moving an upstream tag, so they are never reported.
  if (parsed.kind === 'local') return null;
  if (isAllowlisted(parsed.raw, allowlist)) return null;

  if (parsed.kind === 'docker') {
    if (isDockerDigestPinned(parsed.raw)) return null;
    return {
      severity: 'warning',
      rule: 'unpinned-docker',
      message: `Docker 镜像引用未固定 digest: ${parsed.raw}`,
      suggestion:
        '改为 docker://<image>@sha256:<64 位 digest>（可用 docker buildx imagetools inspect 获取 digest），避免 tag 被重新推送',
    };
  }

  const repo = parsed.repo ?? parsed.raw;
  if (parsed.ref === null) {
    return {
      severity: 'error',
      rule: 'unpinned-action',
      message: `action 引用缺少版本 ref: ${parsed.raw}`,
      suggestion: `用 git ls-remote https://github.com/${repo}.git 找到目标 commit，再写成 ${repo}@<40 位 commit SHA>`,
    };
  }

  if (isFullSha(parsed.ref)) return null;

  if (isFloatingRef(parsed.ref)) {
    return {
      severity: 'critical',
      rule: 'floating-ref',
      message: `引用浮动分支，上游可随时改写代码: ${parsed.raw}`,
      suggestion: `立即固定：git ls-remote https://github.com/${repo}.git refs/heads/${parsed.ref} 取当前 commit，改成 ${repo}@<40 位 commit SHA> 并加行尾注释记录来源`,
    };
  }

  const reason = isShortSha(parsed.ref)
    ? '短 SHA 可被歧义或替换，不是固定引用'
    : 'tag / 分支可以被上游移动或重写';
  return {
    severity: 'error',
    rule: 'unpinned-action',
    message: `未固定到完整 commit SHA（${reason}）: ${parsed.raw}`,
    suggestion: `用 git ls-remote https://github.com/${repo}.git 解析 ${parsed.ref} 对应的 commit，改成 ${repo}@<40 位 commit SHA>，并在行尾用 # 注释保留原 tag 便于升级`,
  };
}

/** Check the workflow-level `permissions` declaration. */
export function checkPermissions(permissions: unknown, ignorePermissionsCheck = false): UseIssue[] {
  if (ignorePermissionsCheck) return [];

  if (permissions === undefined || permissions === null) {
    return [
      {
        severity: 'error',
        rule: 'missing-permissions',
        message: 'workflow 缺少顶层 permissions 声明，会沿用仓库/组织默认权限，可能过宽',
        suggestion: '在工作流顶层添加 permissions: contents: read，仅为确实需要写权限的 job 单独放宽',
      },
    ];
  }

  if (typeof permissions === 'string') {
    const value = permissions.toLowerCase();
    if (value === 'write-all') {
      return [
        {
          severity: 'warning',
          rule: 'broad-permissions',
          message: 'permissions: write-all 授予所有 scope 写权限',
          suggestion: '改为显式列出最小 scope，例如 permissions: contents: read；需要写的 job 单独声明',
        },
      ];
    }
    if (value === 'read-all') return [];
    return [
      {
        severity: 'warning',
        rule: 'broad-permissions',
        message: `permissions 取值无法识别: ${permissions}`,
        suggestion: '使用 permissions: read-all、write-all 或显式的 scope 映射',
      },
    ];
  }

  if (typeof permissions === 'object' && !Array.isArray(permissions)) {
    const writes = Object.entries(permissions as Record<string, unknown>)
      .filter(([, value]) => typeof value === 'string' && value.toLowerCase() === 'write')
      .map(([scope]) => scope);
    const highRisk = writes.filter((scope) => HIGH_RISK_SCOPES.has(scope.toLowerCase()));

    if (highRisk.length > 0 || writes.length >= 2) {
      return [
        {
          severity: 'warning',
          rule: 'broad-permissions',
          message: `过宽的写权限: ${writes.join(', ')}${highRisk.length > 0 ? `（含高风险 scope: ${highRisk.join(', ')}）` : ''}`,
          suggestion: '把写权限收敛到真正需要的 job 级 permissions，工作流顶层保持 contents: read',
        },
      ];
    }
    return [];
  }

  return [
    {
      severity: 'warning',
      rule: 'broad-permissions',
      message: 'permissions 声明格式异常（应为字符串或 scope 映射）',
      suggestion: '改为 permissions: contents: read 或显式的 scope 映射',
    },
  ];
}
