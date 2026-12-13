#!/usr/bin/env node
import { appendFileSync } from 'node:fs';
import { CliError, loadConfig } from './config';
import { determineExitCode } from './exit';
import { render, renderMarkdown } from './report';
import { guessRepoRoot, scan } from './scanner';
import { FailOn, FAIL_ON_VALUES, FORMAT_VALUES, OutputFormat, VERSION } from './types';

const HELP = `action-pin-guard v${VERSION} - 扫描 GitHub Actions workflow 的供应链风险

用法:
  action-pin-guard [路径] [选项]

路径:
  默认为 "."，扫描当前目录 .github/workflows/ 下的 *.yml 与 *.yaml
  也可以是 .github/workflows 目录，或单个 workflow 文件路径

选项:
  --format <text|json|markdown>    输出格式，默认 text
  --fail-on <error|warning|never>  覆盖配置文件中的 failOn
  --config <文件>                  指定 .action-pin-guard.json 路径
  --step-summary [文件]            追加 Markdown 报告（省略取值时用 \$GITHUB_STEP_SUMMARY）
  -h, --help                       显示帮助
  -V, --version                    显示版本

退出码:
  0  无问题，或问题未达到 failOn 阈值
  1  存在达到 failOn 阈值的问题
  2  参数错误、路径/配置文件错误或 YAML 解析错误`;

export interface CliArgs {
  target: string;
  format: OutputFormat;
  failOn?: FailOn;
  configPath?: string;
  /** A file path, or 'env' meaning "read GITHUB_STEP_SUMMARY". */
  stepSummary?: string | 'env';
  help: boolean;
  version: boolean;
}

function validateFormat(value: string): OutputFormat {
  if (!FORMAT_VALUES.includes(value as OutputFormat)) {
    throw new CliError(`--format 必须是 ${FORMAT_VALUES.join(' / ')} 之一，收到: ${value}`);
  }
  return value as OutputFormat;
}

function validateFailOn(value: string): FailOn {
  if (!FAIL_ON_VALUES.includes(value as FailOn)) {
    throw new CliError(`--fail-on 必须是 ${FAIL_ON_VALUES.join(' / ')} 之一，收到: ${value}`);
  }
  return value as FailOn;
}

/** Parse argv. Throws CliError (exit code 2) on invalid input. */
export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { target: '.', format: 'text', help: false, version: false };
  const positional: string[] = [];
  let i = 0;

  const takeValue = (flag: string, inline: string | undefined): string => {
    if (inline !== undefined) return inline;
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) throw new CliError(`参数 ${flag} 缺少取值`);
    i += 1;
    return next;
  };

  while (i < argv.length) {
    const token = argv[i];
    if (token === '--help' || token === '-h') {
      args.help = true;
      i += 1;
      continue;
    }
    if (token === '--version' || token === '-V') {
      args.version = true;
      i += 1;
      continue;
    }

    const eq = token.startsWith('--') ? token.indexOf('=') : -1;
    const flag = eq > 0 ? token.slice(0, eq) : token;
    const inline = eq > 0 ? token.slice(eq + 1) : undefined;

    switch (flag) {
      case '--format':
        args.format = validateFormat(takeValue(flag, inline));
        break;
      case '--fail-on':
        args.failOn = validateFailOn(takeValue(flag, inline));
        break;
      case '--config':
        args.configPath = takeValue(flag, inline);
        break;
      case '--step-summary': {
        if (inline !== undefined) {
          args.stepSummary = inline;
        } else {
          const next = argv[i + 1];
          if (next !== undefined && !next.startsWith('--')) {
            args.stepSummary = next;
            i += 1;
          } else {
            args.stepSummary = 'env';
          }
        }
        break;
      }
      default:
        if (token.startsWith('-')) throw new CliError(`未知参数: ${token}`);
        positional.push(token);
    }
    i += 1;
  }

  if (positional.length > 1) {
    throw new CliError(`只能指定一个路径参数，收到: ${positional.join(', ')}`);
  }
  if (positional.length === 1) args.target = positional[0];
  return args;
}

/** Run the CLI; returns the process exit code. */
export function main(argv: string[] = process.argv.slice(2)): number {
  try {
    const args = parseArgs(argv);
    if (args.version) {
      process.stdout.write(`action-pin-guard v${VERSION}\n`);
      return 0;
    }
    if (args.help) {
      process.stdout.write(`${HELP}\n`);
      return 0;
    }

    const config = loadConfig(args.configPath, [guessRepoRoot(args.target), process.cwd()]);
    if (args.failOn !== undefined) config.failOn = args.failOn;

    const result = scan(args.target, config);
    process.stdout.write(`${render(result, args.format, config.failOn)}\n`);

    const summaryPath = args.stepSummary === 'env' ? process.env.GITHUB_STEP_SUMMARY : args.stepSummary;
    if (summaryPath) {
      try {
        appendFileSync(summaryPath, `${renderMarkdown(result)}\n`, 'utf8');
      } catch (error) {
        throw new CliError(`无法写入 step summary ${summaryPath}: ${(error as Error).message}`);
      }
    }

    return determineExitCode(result, config.failOn);
  } catch (error) {
    if (error instanceof CliError) {
      process.stderr.write(`action-pin-guard: ${error.message}\n`);
      return error.exitCode;
    }
    process.stderr.write(`action-pin-guard: 未预期错误: ${(error as Error).message}\n`);
    return 2;
  }
}

if (require.main === module) {
  process.exitCode = main();
}
