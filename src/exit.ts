import { FailOn, ScanResult } from './types';

/**
 * Exit code for a successful run:
 * - `never`: always 0
 * - `warning`: 1 when any finding exists
 * - `error` (default): 1 when a CRITICAL or ERROR finding exists
 * Argument/file errors are handled separately by CliError (exit code 2).
 */
export function determineExitCode(result: ScanResult, failOn: FailOn = 'error'): 0 | 1 {
  if (failOn === 'never') return 0;
  const { critical, error, warning } = result.counts;
  if (failOn === 'warning') return critical + error + warning > 0 ? 1 : 0;
  return critical + error > 0 ? 1 : 0;
}
