// Where the evals read and write, and what they record about the machine they ran on.
import { execFile } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import { homedir, totalmem } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { parseGroundTruth, type MeetingGroundTruth } from '../lib/ground-truth'

export const run = promisify(execFile)

export const EVALS_DIR = join(__dirname, '..')
export const REPO_DIR = join(EVALS_DIR, '..')
export const SYNTHETIC_MEETINGS_DIR = join(EVALS_DIR, 'datasets', 'synthetic-meetings')
/** Meetings full of rare names, with the Vocabulary a User would register for each. */
export const VOCABULARY_MEETINGS_DIR = join(EVALS_DIR, 'datasets', 'vocabulary-meetings')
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

/** The ground truth of every synthetic meeting, in file-name order. */
export async function loadSyntheticMeetings(): Promise<MeetingGroundTruth[]> {
  const files = (await readdir(SYNTHETIC_MEETINGS_DIR))
    .filter((f) => f.endsWith('.ground-truth.json'))
    .sort()
  return Promise.all(
    files.map(async (file) =>
      parseGroundTruth(JSON.parse(await readFile(join(SYNTHETIC_MEETINGS_DIR, file), 'utf8')))
    )
  )
}
