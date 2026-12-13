import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { Config, DEFAULT_CONFIG, FAIL_ON_VALUES } from './types';

/** Errors that are reported to the user and mapped to exit code 2. */
export class CliError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode = 2) {
    super(message);
    this.name = 'CliError';
    this.exitCode = exitCode;
  }
}

/** Validate a parsed config object and fill in defaults. */
export function normalizeConfig(raw: unknown, source: string): Config {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new CliError(`配置文件 ${source} 的顶层必须是 JSON 对象`);
  }
  const obj = raw as Record<string, unknown>;
  const config: Config = { ...DEFAULT_CONFIG, allowlist: [] };

  if (obj.allowlist !== undefined) {
    if (!Array.isArray(obj.allowlist) || obj.allowlist.some((entry) => typeof entry !== 'string')) {
      throw new CliError(`配置文件 ${source} 的 allowlist 必须是字符串数组`);
    }
    config.allowlist = (obj.allowlist as string[]).map((entry) => entry.trim()).filter(Boolean);
  }

  if (obj.ignorePermissionsCheck !== undefined) {
    if (typeof obj.ignorePermissionsCheck !== 'boolean') {
      throw new CliError(`配置文件 ${source} 的 ignorePermissionsCheck 必须是布尔值`);
    }
    config.ignorePermissionsCheck = obj.ignorePermissionsCheck;
  }

  if (obj.failOn !== undefined) {
    if (typeof obj.failOn !== 'string' || !FAIL_ON_VALUES.includes(obj.failOn as Config['failOn'])) {
      throw new CliError(`配置文件 ${source} 的 failOn 必须是 ${FAIL_ON_VALUES.join(' / ')} 之一`);
    }
    config.failOn = obj.failOn as Config['failOn'];
  }

  // Unknown keys are ignored on purpose so the config stays forward-compatible.
  return config;
}

function readConfigFile(configPath: string): Config {
  let text: string;
  try {
    text = readFileSync(configPath, 'utf8');
  } catch (error) {
    throw new CliError(`无法读取配置文件 ${configPath}: ${(error as Error).message}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new CliError(`配置文件 ${configPath} 不是合法 JSON: ${(error as Error).message}`);
  }
  return normalizeConfig(parsed, configPath);
}

/**
 * Load config from an explicit path, or from the first existing
 * `.action-pin-guard.json` in `searchDirs` (ordered by priority).
 */
export function loadConfig(explicitPath?: string, searchDirs: string[] = []): Config {
  if (explicitPath !== undefined) {
    const abs = path.resolve(explicitPath);
    if (!existsSync(abs) || !statSync(abs).isFile()) {
      throw new CliError(`配置文件不存在或不是文件: ${explicitPath}`);
    }
    return readConfigFile(abs);
  }

  for (const dir of searchDirs) {
    const candidate = path.join(dir, '.action-pin-guard.json');
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return readConfigFile(candidate);
    }
  }
  return { ...DEFAULT_CONFIG, allowlist: [] };
}
