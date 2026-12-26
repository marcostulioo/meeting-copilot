// Memory benchmark (ticket 15): runs the built app through LaunchServices on a throwaway data
// folder and drives it through idle, the history window, a recorded Meeting and its processing,
// sampling every app process's phys_footprint and RSS each second. After the Meeting, it waits
// for search by meaning to index it (ticket 26) and searches it a few times. Writes
// benchmarks/results/memory-live.json and memory-live.md (memory-import.* with an import).
//
//   npm run benchmark:memory                       builds the app first
//   SKIP_BUILD=1 npm run benchmark:memory          reuses out/
//   BENCHMARK_SOURCE=import npm run benchmark:memory
//       imports the clip instead of recording it: no capture permissions needed, and the
//       processing phase (Final Transcript, Speaker separation) is the same pipeline
//   BENCHMARK_SOURCE=seeded npm run benchmark:memory
//       no Meeting at all: writes Meetings straight to the database before launch, then only
//       idle, the history window and the MCP phases (about 3 minutes)
//
// Every run ends with an assistant connecting to the MCP server (ticket 29), started as an
// assistant starts it: Electron's binary running out/main/mcp-server.js as Node, outside the
// app's process tree, so it is sampled by pid next to the app's processes.
//
// It plays a pt-BR clip with `afplay` while recording, so keep the volume up and nobody
// talking; it takes about 10 minutes. The models come from your installed ones. Close other
// heavy work first: the report records the load average and other whisper-server processes.
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { DEV_COMMAND_FILE } from '../../src/recorder/dev-command'
import models from '../../src/shared/models.json'
import {
  checkBudget,
  leftBehind,
  MEMORY_BUDGET,
  renderMemoryMarkdown,
  type BenchmarkPhase,
  summarizePhases,
  type MemoryReport,
  type ProcessSample
} from '../lib/memory-report'
import { runPhases, type Phase } from '../lib/phases'
import {
  appProcessTree,
  parseFootprint,
  parsePs,
  processRole,
  type ProcessRole,
  type PsRow
} from '../lib/processes'
import { writeMeetings, type FixtureMeeting } from '../../tests/support/meeting-database'

const ROOT = process.cwd()
const TMP = process.env.TMPDIR ?? '/tmp'
// Its own app copy and data folder, so it never clashes with check:capture or your own app.
const STAGE = join(TMP, 'meeting-copilot-benchmark-app')
const DATA_DIR = join(TMP, 'meeting-copilot-benchmark')
const DB = join(DATA_DIR, 'meeting-copilot.sqlite')
const LOG = join(STAGE, 'app.log')
/** Matches the app's main process (and no helper, nor the MCP server) in pgrep/pkill. */
const APP_PROCESS = `MacOS/Electron ${STAGE}$`
const ELECTRON_APP =
  process.env.MEETING_COPILOT_ELECTRON_APP || join(ROOT, 'node_modules/electron/dist/Electron.app')
const RESULTS = join(ROOT, 'benchmarks/results')

const SOURCE =
  process.env.BENCHMARK_SOURCE === 'import' || process.env.BENCHMARK_SOURCE === 'seeded'
    ? process.env.BENCHMARK_SOURCE
    : 'live'
/** Meetings written before launch with BENCHMARK_SOURCE=seeded. */
const SEEDED_MEETINGS = 30
const MCP_CONNECTED_MS = 30_000
const IDLE_MS = 30_000
const WINDOW_MS = 20_000
const STARTUP_SETTLE_MS = 15_000
// The engine's whisper-server idle timeout is 3 minutes; give it some slack.
const SIDECAR_TIMEOUT_MS = 4 * 60_000
/** What the searching phase types, a few seconds apart. */
const SEARCHES = ['orçamento', 'quanto dinheiro vamos gastar', 'quem fica com a tarefa', 'prazo']
const SEARCH_GAP_MS = 3_000
// The embedding process's idle timeout is 1 minute; give it some slack.
const EMBEDDER_TIMEOUT_MS = 2 * 60_000

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
const run = (command: string, args: string[]): string =>
  execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
/** Like `run`, but a failing command gives whatever it printed (often a partial answer). */
const tryRun = (command: string, args: string[]): string => {
  try {
    return run(command, args)
  } catch (error) {
    return String((error as { stdout?: string }).stdout ?? '')
  }
}

const loadAverage = (): number[] =>
  tryRun('sysctl', ['-n', 'vm.loadavg']).replace(/[{}]/g, '').trim().split(/\s+/).map(Number)

/** Every process on the machine, with its full command line. */
const readPs = (): PsRow[] => parsePs(run('ps', ['-ww', '-A', '-o', 'pid=,ppid=,rss=,args=']))

/** Processes outside the app's tree to sample too (the MCP server while it runs). */
const extraPids = new Set<number>()
/**
 * What the app's utilityProcess fork is doing: Speaker separation until the Meeting is processed,
 * then search by meaning (the two never run at once; see processRole).
 */
let forkedRole: ProcessRole = 'speaker-separation'

function readProcesses(rootPid: number): ProcessSample[] {
  const rows = readPs()
  const appTree = appProcessTree(rows, rootPid)
  if (appTree.length === 0) throw new Error('the app is no longer running')
  const tree = [...appTree, ...rows.filter((row) => extraPids.has(row.pid))]
  const pidArgs = tree.flatMap((row) => ['-p', String(row.pid)])
  const footprints = parseFootprint(
    tryRun('footprint', ['--noCategories', '-f', 'bytes', ...pidArgs])
  )
  return tree.map((row) => ({
    pid: row.pid,
    role: processRole(row.args, forkedRole),
    rssBytes: row.rssBytes,
    footprintBytes: footprints.get(row.pid) ?? null
  }))
}

/** whisper-server processes on the machine that are not the app's (another app, tests, evals). */
function otherWhisperServers(appPids: Set<number> = new Set()): number {
  return readPs().filter(
    (row) => processRole(row.args) === 'whisper-server' && !appPids.has(row.pid)
  ).length
}

const query = (sql: string, options: string[] = []): string =>
  existsSync(DB) ? tryRun('sqlite3', ['-readonly', ...options, DB, sql]).trim() : ''

async function waitFor<T>(
  what: string,
  timeoutMs: number,
  check: () => T | undefined | false
): Promise<T> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = check()
    if (value) return value
    await sleep(1_000)
  }
  throw new Error(`timed out waiting for ${what}`)
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Meetings of 45 minutes, each with a Summary, as the app would have stored them. All older than
 * search by meaning's 30 days, so idle is measured without backfilling them.
 */
function seededMeetings(): FixtureMeeting[] {
  const script = readFileSync(join(ROOT, 'benchmarks/fixtures/meeting-ptbr.txt'), 'utf8')
    .split(/(?<=[.!?])\s+/)
    .filter(Boolean)
  return Array.from({ length: SEEDED_MEETINGS }, (_, i) => ({
    id: `seeded-${i}`,
    title: `Reunião ${i + 1}`,
    createdAt: new Date(Date.now() - (31 + i) * 86_400_000),
    durationMs: 45 * 60_000,
    segments: Array.from({ length: 540 }, (_, j) => ({
      speaker: `Speaker ${(j % 3) + 1}`,
      startMs: j * 5_000,
      text: script[j % script.length]
    })),
    summary: {
      decisions: [{ text: 'Seguir com o plano do trimestre', evidence: [3] }],
      actionItems: [
        { text: 'Revisar o orçamento', owner: 'Ana', dueDate: 'sexta', evidence: [10] },
        { text: 'Mandar o resumo para o time', owner: 'Bruno', evidence: [20] }
      ]
    }
  }))
}

/** CPU time a process has used so far, from `ps -o time=` ("[hh:]mm:ss.cc"). */
function cpuSeconds(pid: number): number {
  const time = tryRun('ps', ['-o', 'time=', '-p', String(pid)]).trim()
  return time
    .split(/[-:]/)
    .map(Number)
    .reduce((total, part) => total * 60 + part, 0)
}

function appPid(): number | undefined {
  const pid = tryRun('pgrep', ['-f', APP_PROCESS]).trim().split('\n')[0]
  return pid ? Number(pid) : undefined
}

test('memory benchmark', async () => {
  if (appPid()) throw new Error(`The app is already running from ${STAGE}; quit it first.`)
  rmSync(DATA_DIR, { recursive: true, force: true })
  mkdirSync(DATA_DIR, { recursive: true })

  if (SOURCE === 'seeded') await writeMeetings(seededMeetings(), DATA_DIR)
  const clip = join(DATA_DIR, 'meeting-ptbr.aiff')
  run('say', [
    '-v',
    'Luciana',
    '-o',
    clip,
    '-f',
    join(ROOT, 'benchmarks/fixtures/meeting-ptbr.txt')
  ])
  const clipSeconds = Math.round(
    Number(/estimated duration: ([\d.]+)/.exec(run('afinfo', [clip]))?.[1])
  )

  const loadBefore = loadAverage()
  const whisperBefore = otherWhisperServers()

  console.info(`Starting the app from ${STAGE} (log: ${LOG})`)
  const app: ChildProcess = spawn('bash', ['scripts/start-macos.sh'], {
    cwd: ROOT,
    env: { ...process.env, MEETING_COPILOT_DATA_DIR: DATA_DIR, MEETING_COPILOT_STAGE: STAGE },
    stdio: 'ignore'
  })
  // Quits the app (it stops whisper-server and closes the database first), then makes sure.
  const quit = async (): Promise<void> => {
    tryRun('pkill', ['-f', APP_PROCESS])
    await waitFor('the app to quit', 15_000, () => !appPid()).catch(() =>
      tryRun('pkill', ['-KILL', '-f', APP_PROCESS])
    )
  }
  let pid = 0
  try {
    pid = await waitFor('the menu bar (see app.log)', 10 * 60_000, () => {
      const ready = existsSync(LOG) && readFileSync(LOG, 'utf8').includes('[menu bar] ready')
      return ready && appPid()
    })

    const signal = (command?: string): void => {
      const file = join(DATA_DIR, DEV_COMMAND_FILE)
      if (command) writeFileSync(file, command)
      else rmSync(file, { force: true })
      process.kill(pid, 'SIGUSR2')
    }
    const appRoles = (): string[] => readProcesses(pid).map((p) => p.role)
    let meetingId = ''
    const notes: string[] = []
    let captureBlocked = false
    const started = new Date().toISOString().slice(0, 19)

    const descriptions: Record<BenchmarkPhase, string> = {
      startup: 'launch, until the app settles',
      idle: 'menu bar only',
      'history-open': 'history window open',
      'history-closed': 'history window closed',
      recording: `recording ${clipSeconds} s of system audio (\`afplay\`), Provisional Transcript on`,
      processing:
        SOURCE === 'live'
          ? 'Final Transcript, Speaker separation, Summary'
          : `importing the ${clipSeconds} s clip: Final Transcript, Speaker separation, Summary`,
      'sidecar-idle-timeout': "waiting for whisper-server's idle timeout",
      'idle-after-meeting': 'menu bar only again, sidecars gone',
      indexing: 'search by meaning embeds the Meeting, once whisper-server has stopped',
      searching: `${SEARCHES.length} searches by words and meaning, then the embedding process's idle timeout`,
      'mcp-connected': `an assistant connected to the MCP server, calling its tools, for ${MCP_CONNECTED_MS / 1000} s`,
      'mcp-disconnected': 'the assistant disconnected: the MCP server exits',
      'call-detection': `menu bar only with "Offer to record calls" on: its helper waits for calls`
    }
    const recording: Phase = {
      name: 'recording',
      run: async () => {
        const logBefore = readFileSync(LOG, 'utf8').length
        signal()
        meetingId = await waitFor('the Meeting to start recording', 20_000, () =>
          query(
            `SELECT id FROM meetings WHERE source = 'live' AND stage = 'recording' AND created_at >= '${started}' LIMIT 1`
          )
        )
        // Both Channels must open; a pending macOS permission prompt leaves them waiting. Then
        // the Meeting still records (silence) and stops, so the teardown is measured anyway.
        const opened = await waitFor('both Channels to open', 20_000, () => {
          const log = readFileSync(LOG, 'utf8').slice(logBefore)
          return (
            log.includes('[capture] system opened') && log.includes('[capture] microphone opened')
          )
        }).then(
          () => true,
          () => false
        )
        if (!opened) {
          captureBlocked = true
          notes.push(
            'the capture never opened (a macOS permission prompt was waiting), so the Meeting recorded ' +
              'no audio: the recording phase has no provisional transcription and processing had nothing ' +
              'to transcribe. Window and sidecar teardown were still measured.'
          )
          await sleep(30_000)
          signal()
          return
        }
        await sleep(2_000)
        run('afplay', [clip])
        await sleep(2_000)
        signal()
      }
    }
    // The call detection helper: started by its Setting, idle (no app touches the mic), and gone
    // once the Setting is off. Its CPU time over the phase goes into the notes.
    const callDetection: Phase = {
      name: 'call-detection',
      run: async () => {
        signal('call-detection on')
        const helper = await waitFor('the call detection helper', 20_000, () =>
          readProcesses(pid).find((p) => p.role === 'call-watcher')
        )
        const cpuBefore = cpuSeconds(helper.pid)
        const started = Date.now()
        await sleep(IDLE_MS)
        const cpu = cpuSeconds(helper.pid) - cpuBefore
        const seconds = (Date.now() - started) / 1_000
        notes.push(
          `call detection helper: ${cpu.toFixed(2)} s of CPU over ${Math.round(seconds)} s idle ` +
            `(${((cpu / seconds) * 100).toFixed(2)}%).`
        )
        signal('call-detection off')
        await waitFor('the call detection helper to exit', 10_000, () =>
          appRoles().every((role) => role !== 'call-watcher')
        ).catch(() =>
          notes.push('the call detection helper was still running after it was turned off.')
        )
      }
    }
    const phases: Phase[] = [
      { name: 'startup', run: () => sleep(STARTUP_SETTLE_MS) },
      { name: 'idle', run: () => sleep(IDLE_MS) },
      {
        name: 'history-open',
        run: async () => {
          signal('open-history')
          await sleep(WINDOW_MS)
        }
      },
      {
        name: 'history-closed',
        run: async () => {
          signal('close-windows')
          await sleep(WINDOW_MS)
        }
      },
      callDetection,
      ...(SOURCE === 'live' ? [recording] : []),
      {
        name: 'processing',
        run: async () => {
          if (SOURCE === 'import') {
            const wav = join(DATA_DIR, 'meeting-ptbr.wav')
            run('afconvert', ['-f', 'WAVE', '-d', 'LEI16@16000', '-c', '1', clip, wav])
            signal(`import ${wav}`)
            meetingId = await waitFor('the import to start', 20_000, () =>
              query(
                `SELECT id FROM meetings WHERE source = 'imported' AND created_at >= '${started}' LIMIT 1`
              )
            )
          }
          await waitFor('the Meeting to be processed', 15 * 60_000, () =>
            ['ready', 'failed'].includes(
              query(`SELECT stage FROM meetings WHERE id = '${meetingId}'`)
            )
          )
        }
      },
      {
        name: 'sidecar-idle-timeout',
        run: async () => {
          // Speaker separation is done; a forked process from now on embeds.
          forkedRole = 'search-by-meaning'
          await waitFor('whisper-server and Speaker separation to stop', SIDECAR_TIMEOUT_MS, () =>
            appRoles().every((role) => role !== 'whisper-server' && role !== 'speaker-separation')
          )
        }
      },
      {
        name: 'indexing',
        run: async () => {
          await waitFor('search by meaning to index the Meeting', SIDECAR_TIMEOUT_MS, () =>
            Number(query(`SELECT COUNT(*) FROM segment_vectors WHERE meeting_id = '${meetingId}'`))
          )
        }
      },
      {
        name: 'searching',
        run: async () => {
          for (const text of SEARCHES) {
            signal(`search ${text}`)
            await sleep(SEARCH_GAP_MS)
          }
          await waitFor('the embedding process to stop', EMBEDDER_TIMEOUT_MS, () =>
            appRoles().every((role) => role !== 'search-by-meaning')
          )
        }
      },
      { name: 'idle-after-meeting', run: () => sleep(IDLE_MS) }
    ]
    let mcpPid = 0
    const mcpPhases: Phase[] = [
      {
        name: 'mcp-connected',
        run: async () => {
          const transport = new StdioClientTransport({
            command: join(ELECTRON_APP, 'Contents/MacOS/Electron'),
            args: [join(STAGE, 'out/main/mcp-server.js')],
            env: { ELECTRON_RUN_AS_NODE: '1', MEETING_COPILOT_DATA_DIR: DATA_DIR },
            stderr: 'ignore'
          })
          const client = new Client({ name: 'memory-benchmark', version: '1.0.0' })
          await client.connect(transport)
          mcpPid = transport.pid ?? 0
          extraPids.add(mcpPid)
          const deadline = Date.now() + MCP_CONNECTED_MS
          try {
            // What an assistant does: search, read the Meetings it found, list Action Items.
            while (Date.now() < deadline) {
              const found = await client.callTool({ name: 'search_meetings', arguments: {} })
              const { meetings } = JSON.parse(
                (found.content as { text?: string }[]).map((block) => block.text ?? '').join('')
              ) as { meetings: { id: string }[] }
              const ids = meetings.map((meeting) => meeting.id)
              for (const id of ids.slice(0, 5)) {
                await client.callTool({ name: 'get_meeting', arguments: { meetingId: id } })
              }
              await client.callTool({ name: 'search_meetings', arguments: { query: 'orçamento' } })
              await client.callTool({ name: 'list_action_items', arguments: {} })
              await sleep(3_000)
            }
          } finally {
            await client.close()
          }
        }
      },
      {
        name: 'mcp-disconnected',
        run: async () => {
          await waitFor('the MCP server to exit', 10_000, () => !isRunning(mcpPid))
          await sleep(5_000)
        }
      }
    ]

    // Seeded Meetings are already in the database: nothing records, processes or wakes the sidecar.
    const SEEDED_PHASES: string[] = ['startup', 'idle', 'history-open', 'history-closed']
    const meetingPhases =
      SOURCE === 'seeded' ? phases.filter((phase) => SEEDED_PHASES.includes(phase.name)) : phases
    const result = await runPhases([...meetingPhases, ...mcpPhases], {
      intervalMs: 1_000,
      sample: async () => readProcesses(pid)
    })
    const appPids = new Set(result.samples.flatMap((s) => s.processes.map((p) => p.pid)))
    const summaries = summarizePhases(result.samples)
    const byPhase = (name: BenchmarkPhase) => summaries.find((s) => s.phase === name)
    const compare = (phase: BenchmarkPhase, comparedWith: BenchmarkPhase) => {
      const after = byPhase(phase)
      const before = byPhase(comparedWith)
      return after && before ? [{ phase, comparedWith, processes: leftBehind(before, after) }] : []
    }
    // One row, fields separated by a unit separator so reasons may hold any punctuation.
    const [stage = '', failure, summaryFailure] = meetingId
      ? query(
          `SELECT stage, COALESCE(failure_reason, ''), COALESCE(summary_failure_reason, '') FROM meetings WHERE id = '${meetingId}'`,
          ['-separator', '\x1f']
        ).split('\x1f')
      : []
    const electron = JSON.parse(
      readFileSync(join(ROOT, 'node_modules/electron/package.json'), 'utf8')
    ) as { version: string }

    const report: MemoryReport = {
      date: new Date().toISOString().slice(0, 10),
      machine: {
        chip: tryRun('sysctl', ['-n', 'machdep.cpu.brand_string']).trim(),
        memoryGb: Math.round(Number(tryRun('sysctl', ['-n', 'hw.memsize'])) / 1024 ** 3),
        macos: tryRun('sw_vers', ['-productVersion']).trim()
      },
      versions: {
        Electron: electron.version,
        'whisper.cpp':
          tryRun('brew', ['list', '--versions', 'whisper-cpp']).trim().split(' ')[1] ?? '?',
        'Whisper model': models.whisper.file
      },
      load: {
        before: loadBefore,
        after: loadAverage(),
        otherWhisperServersBefore: whisperBefore,
        otherWhisperServersAfter: otherWhisperServers(appPids)
      },
      clipSeconds,
      source: SOURCE,
      ...(SOURCE === 'seeded' ? { meetingsSeeded: SEEDED_MEETINGS } : {}),
      phases: result.phases.map((p) => ({
        ...p,
        description:
          (descriptions[p.name as BenchmarkPhase] ?? '') +
          (p.name === result.failedPhase ? ' (**stopped early**, see below)' : '') +
          (p.name === 'recording' && captureBlocked ? ' (**capture blocked**, see below)' : '')
      })),
      summaries,
      // Only the rules this run can measure (a seeded run has no Meeting to measure).
      budget: checkBudget(
        summaries,
        MEMORY_BUDGET.filter((rule) =>
          rule.phases.some((phase) => result.phases.some((ran) => ran.name === phase))
        )
      ),
      leftBehind: [
        ...compare('history-closed', 'idle'),
        ...compare('call-detection', 'idle'),
        ...compare('idle-after-meeting', 'idle'),
        ...compare(
          'mcp-disconnected',
          SOURCE === 'seeded' ? 'history-closed' : 'idle-after-meeting'
        )
      ],
      meeting: stage
        ? { stage, failure: failure || undefined, summaryFailure: summaryFailure || undefined }
        : undefined,
      notes: notes.length ? notes : undefined,
      error: result.error
    }

    mkdirSync(RESULTS, { recursive: true })
    writeFileSync(join(RESULTS, `memory-${SOURCE}.json`), JSON.stringify(report, null, 2) + '\n')
    const markdown = renderMemoryMarkdown(report)
    writeFileSync(join(RESULTS, `memory-${SOURCE}.md`), markdown)
    // Every sample, for digging into a phase; too big and noisy to commit.
    const samplesFile = join(DATA_DIR, 'samples.json')
    writeFileSync(samplesFile, JSON.stringify(result.samples))
    console.info(`${markdown}\nEvery sample: ${samplesFile}`)
    expect(result.error).toBeUndefined()
  } finally {
    await quit()
    app.kill()
  }
})
