// Where the evals read and write, and what they record about the machine they ran on.
import { execFile } from 'node:child_process'
import { homedir, totalmem } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

export const run = promisify(execFile)

export const EVALS_DIR = join(__dirname, '..')
export const REPO_DIR = join(EVALS_DIR, '..')
export const SYNTHETIC_MEETINGS_DIR = join(EVALS_DIR, 'datasets', 'synthetic-meetings')
export const FLEURS_DIR = join(EVALS_DIR, 'datasets', 'fleurs-pt-br')
export const RESULTS_DIR = join(EVALS_DIR, 'results')
/** Where `npm run setup:models` puts the models (see scripts/setup-models.mts). */
export const APP_MODELS_DIR = join(
  homedir(),
  'Library',
  'Application Support',
  'Meeting Copilot',
  'models'
)

/** e.g. "macOS 26.6.2 (25G83)". */
export async function macOSVersion(): Promise<string> {
  const version = (await run('sw_vers', ['-productVersion'])).stdout.trim()
  const build = (await run('sw_vers', ['-buildVersion'])).stdout.trim()
  return `macOS ${version} (${build})`
}

/** e.g. "Apple M5, 16 GB". */
export async function machineDescription(): Promise<string> {
  const chip = (await run('sysctl', ['-n', 'machdep.cpu.brand_string'])).stdout.trim()
  return `${chip}, ${Math.round(totalmem() / 2 ** 30)} GB`
}
