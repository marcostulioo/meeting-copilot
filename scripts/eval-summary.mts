// Starts the summary eval (evals/commands/summary.eval.ts), which calls OpenRouter (or Groq) and spends
// money, so it asks for an explicit flag:
//
//   npm run eval:summary              prints the estimated cost and stops; nothing is sent
//   npm run eval:summary -- --yes     runs it with OPENROUTER_API_KEY (from the shell or .env)
//   EVAL_SUMMARY_PROVIDER=groq …      through Groq instead, with GROQ_API_KEY (and
//                                     EVAL_GROQ_ZDR_CONFIRMED=yes once ZDR is on in the console)
//
// Vitest refuses flags it does not know, so --yes reaches the eval as EVAL_SUMMARY_CONFIRMED.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'

const args = process.argv.slice(2)
const unknown = args.filter((arg) => arg !== '--yes')
if (unknown.length > 0) {
  console.error(`Unknown argument(s): ${unknown.join(' ')}. The only one is --yes.`)
  process.exit(2)
}
if (existsSync('.env')) process.loadEnvFile('.env')

const env = { ...process.env }
delete env.EVAL_SUMMARY_CONFIRMED
if (args.includes('--yes')) env.EVAL_SUMMARY_CONFIRMED = 'yes'

const result = spawnSync(
  'npx',
  ['vitest', 'run', '--config', 'vitest.evals.config.mts', 'evals/commands/summary.eval.ts'],
  { stdio: 'inherit', env }
)
process.exit(result.status ?? 1)
