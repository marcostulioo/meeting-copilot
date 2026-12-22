import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export const EVALS_DIR = join(__dirname, '..')
export const REPO_DIR = join(EVALS_DIR, '..')
export const SYNTHETIC_MEETINGS_DIR = join(EVALS_DIR, 'datasets', 'synthetic-meetings')
export const FLEURS_DIR = join(EVALS_DIR, 'datasets', 'fleurs-pt-br')
export const RESULTS_DIR = join(EVALS_DIR, 'results')

/** e.g. "macOS 26.6.2 (25G83)". */
export async function macOSVersion(): Promise<string> {
  const version = (await run('sw_vers', ['-productVersion'])).stdout.trim()
  const build = (await run('sw_vers', ['-buildVersion'])).stdout.trim()
  return `macOS ${version} (${build})`
}
