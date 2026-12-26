// Starts the ask eval (evals/commands/ask.eval.ts). Its retrieval part is free; its answer part
// calls OpenRouter and spends money, so it asks for an explicit flag:
//
//   npm run eval:ask              runs the free part, prints the answer part's estimated cost
//   npm run eval:ask -- --yes     runs both, with OPENROUTER_API_KEY (from the shell or .env)
//
// Vitest refuses flags it does not know, so --yes reaches the eval as EVAL_ASK_CONFIRMED.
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
delete env.EVAL_ASK_CONFIRMED
if (args.includes('--yes')) env.EVAL_ASK_CONFIRMED = 'yes'

const result = spawnSync(
  'npx',
  ['vitest', 'run', '--config', 'vitest.evals.config.mts', 'evals/commands/ask.eval.ts'],
  { stdio: 'inherit', env }
)
process.exit(result.status ?? 1)
