// The memory benchmark's results: per phase and per process role, peak and steady memory in
// phys_footprint and RSS, the budget check and the Markdown summary committed next to the JSON.
import { ELECTRON_ROLES, PROCESS_ROLES, type ProcessRole } from './processes'

const MB = 1024 * 1024

/** One process at one moment. */
export interface ProcessSample {
  pid: number
  role: ProcessRole
  rssBytes: number
  /** phys_footprint; null when `footprint` could not read the process (e.g. it just exited). */
  footprintBytes: number | null
}

/** Every app process at one moment of a phase. */
export interface Sample {
  phase: string
  /** Milliseconds since the benchmark started. */
  atMs: number
  processes: ProcessSample[]
}

/** Over a phase's samples: the highest value and the median (what the phase settles at). */
export interface Stat {
  peakBytes: number
  steadyBytes: number
}

export interface Usage {
  /** null when `footprint` could read no sample of the phase in full. */
  footprint: Stat | null
  rss: Stat
}

export interface RoleSummary extends Usage {
  role: ProcessRole
  /** Most processes of this role alive at once. */
  processes: number
}

export interface PhaseSummary {
  phase: string
  samples: number
  roles: RoleSummary[]
  /** Electron's own processes (main, GPU, network, audio, renderers, utilities). */
  electron: Usage
  /** Every app process, sidecars included. */
  total: Usage
  /** How many processes of each role were alive in the phase's last sample. */
  atEnd: Partial<Record<ProcessRole, number>>
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

const stat = (values: number[]): Stat => ({
  peakBytes: values.length ? Math.max(...values) : 0,
  steadyBytes: median(values)
})

/**
 * Sums of the processes `keep` selects, one per sample. A sample where `footprint` could not
 * read one of them (it exited in between) is left out of the footprint stats rather than
 * counted short.
 */
function usage(samples: Sample[], keep: (process: ProcessSample) => boolean): Usage {
  const footprints: number[] = []
  const rss: number[] = []
  for (const sample of samples) {
    const kept = sample.processes.filter(keep)
    rss.push(kept.reduce((sum, process) => sum + process.rssBytes, 0))
    if (kept.every((process) => process.footprintBytes !== null)) {
      footprints.push(kept.reduce((sum, process) => sum + (process.footprintBytes ?? 0), 0))
    }
  }
  return { footprint: footprints.length ? stat(footprints) : null, rss: stat(rss) }
}

/**
 * Summarizes one phase. A role that is alive for part of the phase counts as 0 in the other
 * samples, so its steady value is what the phase costs over its length.
 */
export function summarizePhase(phase: string, samples: Sample[]): PhaseSummary {
  const roles: RoleSummary[] = []
  for (const role of PROCESS_ROLES) {
    const counts = samples.map((s) => s.processes.filter((p) => p.role === role).length)
    const processes = Math.max(0, ...counts)
    if (processes === 0) continue
    roles.push({ role, processes, ...usage(samples, (p) => p.role === role) })
  }
  const atEnd: Partial<Record<ProcessRole, number>> = {}
  for (const process of samples.at(-1)?.processes ?? []) {
    atEnd[process.role] = (atEnd[process.role] ?? 0) + 1
  }
  return {
    phase,
    samples: samples.length,
    roles,
    electron: usage(samples, (p) => ELECTRON_ROLES.has(p.role)),
    total: usage(samples, () => true),
    atEnd
  }
}

/** Summarizes every phase, in the order the phases ran. */
export function summarizePhases(samples: Sample[]): PhaseSummary[] {
  const phases = [...new Set(samples.map((sample) => sample.phase))]
  return phases.map((phase) =>
    summarizePhase(
      phase,
      samples.filter((sample) => sample.phase === phase)
    )
  )
}

/** The benchmark's phases, in the order they run. */
export type BenchmarkPhase =
  | 'startup'
  | 'idle'
  | 'history-open'
  | 'history-closed'
  | 'recording'
  | 'processing'
  | 'sidecar-idle-timeout'
  | 'idle-after-meeting'
  | 'indexing'
  | 'searching'
  | 'mcp-connected'
  | 'mcp-disconnected'
  | 'call-detection'

/**
 * A budget line: the footprint over some phases must stay under a limit; the app's total, or
 * only the processes of `roles` (their steady or peak values added up).
 */
export interface BudgetRule {
  name: string
  phases: BenchmarkPhase[]
  roles?: ProcessRole[]
  /** `steady` for states the app sits in, `peak` for work that comes and goes. */
  measure: 'peak' | 'steady'
  limitBytes: number
}

export interface BudgetCheck extends BudgetRule {
  /** The worst of the rule's phases; undefined when none of them was measured. */
  measuredBytes?: number
  worstPhase?: string
  met: boolean
}

/** The ticket-15 budget, in phys_footprint (what Activity Monitor shows). */
export const MEMORY_BUDGET: BudgetRule[] = [
  {
    name: 'Idle (menu bar only)',
    phases: ['idle', 'history-closed', 'idle-after-meeting', 'call-detection'],
    measure: 'steady',
    limitBytes: 150 * MB
  },
  {
    name: 'During a Meeting (all processes)',
    phases: ['recording', 'processing'],
    measure: 'peak',
    limitBytes: 2560 * MB
  },
  {
    // Ticket 26: the embedding process, started after the Meeting (never beside whisper-server).
    name: 'Search by meaning (embedding process)',
    phases: ['indexing', 'searching'],
    roles: ['search-by-meaning'],
    measure: 'peak',
    limitBytes: 300 * MB
  },
  {
    // Ticket 29: the process an assistant starts; the app itself is unchanged.
    name: 'MCP server, assistant connected',
    phases: ['mcp-connected'],
    roles: ['mcp-server'],
    measure: 'steady',
    limitBytes: 80 * MB
  },
  {
    // AGENTS.md › Resource budget: an opt-in native helper may stay up while its Setting is on.
    name: 'Call detection helper',
    phases: ['call-detection'],
    measure: 'peak',
    roles: ['call-watcher'],
    limitBytes: 10 * MB
  }
]

export function checkBudget(summaries: PhaseSummary[], rules: BudgetRule[]): BudgetCheck[] {
  return rules.map((rule) => {
    let worst: PhaseSummary | undefined
    const pick = (stat: Stat | null | undefined): number | undefined =>
      rule.measure === 'peak' ? stat?.peakBytes : stat?.steadyBytes
    const value = (summary: PhaseSummary): number | undefined => {
      if (!rule.roles) return pick(summary.total.footprint)
      const values = summary.roles
        .filter((role) => rule.roles!.includes(role.role))
        .map((role) => pick(role.footprint))
      if (values.length === 0 || values.some((bytes) => bytes === undefined)) return undefined
      return values.reduce<number>((sum, bytes) => sum + bytes!, 0)
    }
    let measuredBytes: number | undefined
    for (const summary of summaries) {
      if (!(rule.phases as string[]).includes(summary.phase)) continue
      const bytes = value(summary)
      if (bytes === undefined) continue
      if (measuredBytes === undefined || bytes > measuredBytes) {
        worst = summary
        measuredBytes = bytes
      }
    }
    if (!worst || measuredBytes === undefined) return { ...rule, met: false }
    return { ...rule, measuredBytes, worstPhase: worst.phase, met: measuredBytes < rule.limitBytes }
  })
}

/**
 * Processes still alive at the end of `after` that were not at the end of `before`: what a
 * closed window or an idle sidecar left behind.
 */
export function leftBehind(
  before: PhaseSummary,
  after: PhaseSummary
): Partial<Record<ProcessRole, number>> {
  const extra: Partial<Record<ProcessRole, number>> = {}
  for (const role of PROCESS_ROLES) {
    const more = (after.atEnd[role] ?? 0) - (before.atEnd[role] ?? 0)
    if (more > 0) extra[role] = more
  }
  return extra
}

/** Everything one benchmark run measured, as stored in benchmarks/results/memory.json. */
export interface MemoryReport {
  date: string
  machine: { chip: string; memoryGb: number; macos: string }
  versions: Record<string, string>
  /** Load averages (1, 5, 15 min) and other whisper-server processes, before and after. */
  load: {
    before: number[]
    after: number[]
    otherWhisperServersBefore: number
    otherWhisperServersAfter: number
  }
  clipSeconds: number
  /**
   * How the clip became a Meeting: recorded live through the capture, or imported as a file;
   * or no clip, with Meetings written straight to the database before launch (`seeded`).
   */
  source: 'live' | 'import' | 'seeded'
  /** How many Meetings were written before launch, when `seeded`. */
  meetingsSeeded?: number
  phases: { name: string; description: string; startedAtMs: number; endedAtMs: number }[]
  summaries: PhaseSummary[]
  budget: BudgetCheck[]
  /** What each phase left alive compared with the phase before it. */
  leftBehind: {
    phase: string
    comparedWith: string
    processes: Partial<Record<ProcessRole, number>>
  }[]
  meeting?: { stage: string; failure?: string; summaryFailure?: string }
  /** What made this run differ from a normal one (e.g. capture blocked), without stopping it. */
  notes?: string[]
  error?: string
}

const mb = (bytes: number): string => String(Math.round(bytes / MB))
const pair = (stat: Stat | null): string =>
  stat ? `${mb(stat.steadyBytes)} / ${mb(stat.peakBytes)}` : 'n/a'
const describeRoles = (roles: Partial<Record<ProcessRole, number>>): string =>
  Object.entries(roles)
    .map(([role, count]) => `${count} ${role}`)
    .join(', ') || 'nothing'

/** The Markdown summary: phase totals, the per-process table, the budget and the leftovers. */
export function renderMemoryMarkdown(report: MemoryReport): string {
  const lines: string[] = []
  const { machine, load } = report
  lines.push('# Memory benchmark', '')
  lines.push(
    `${report.date}, ${machine.chip}, ${machine.memoryGb} GB, macOS ${machine.macos}. ` +
      Object.entries(report.versions)
        .map(([name, version]) => `${name} ${version}`)
        .join(', ') +
      '.'
  )
  lines.push(
    `Load average before/after: ${load.before.join(' ')} / ${load.after.join(' ')}; ` +
      `other whisper-server processes on the machine: ${load.otherWhisperServersBefore} / ${load.otherWhisperServersAfter}. ` +
      (report.source === 'live'
        ? `Meeting: ${report.clipSeconds} s clip recorded live as system audio.`
        : report.source === 'import'
          ? `Meeting: ${report.clipSeconds} s clip imported as a file (no live recording).`
          : `Meetings: ${report.meetingsSeeded ?? 0} written to the database before launch (no recording or import).`),
    ''
  )
  lines.push(
    'Values are MB, **steady (median) / peak** over each phase, sampled every second. ' +
      'phys_footprint is what Activity Monitor shows; RSS counts the shared Electron framework once per process.',
    ''
  )

  lines.push('## Totals per phase', '')
  lines.push(
    '| Phase | What happens | Footprint, Electron | Footprint, all | RSS, Electron | RSS, all |',
    '| --- | --- | --- | --- | --- | --- |'
  )
  for (const summary of report.summaries) {
    const description = report.phases.find((p) => p.name === summary.phase)?.description ?? ''
    lines.push(
      `| ${summary.phase} | ${description} | ${pair(summary.electron.footprint)} | ${pair(summary.total.footprint)} | ${pair(summary.electron.rss)} | ${pair(summary.total.rss)} |`
    )
  }
  lines.push('')

  lines.push('## Per process', '')
  lines.push('| Phase | Process (count) | Footprint | RSS |', '| --- | --- | --- | --- |')
  for (const summary of report.summaries) {
    for (const role of summary.roles) {
      lines.push(
        `| ${summary.phase} | ${role.role} (${role.processes}) | ${pair(role.footprint)} | ${pair(role.rss)} |`
      )
    }
  }
  lines.push('')

  lines.push('## Budget (phys_footprint)', '')
  lines.push('| Budget | Measured | Limit | Met |', '| --- | --- | --- | --- |')
  for (const check of report.budget) {
    const measured =
      check.measuredBytes === undefined
        ? 'not measured'
        : `${mb(check.measuredBytes)} MB ${check.measure} (${check.worstPhase})`
    lines.push(
      `| ${check.name} | ${measured} | ${mb(check.limitBytes)} MB | ${check.met ? 'yes' : 'no'} |`
    )
  }
  lines.push('')

  lines.push('## Left behind', '')
  for (const entry of report.leftBehind) {
    lines.push(
      `- End of ${entry.phase} vs. end of ${entry.comparedWith}: ${describeRoles(entry.processes)}`
    )
  }
  if (report.meeting) {
    const { stage, failure, summaryFailure } = report.meeting
    lines.push(
      '',
      `Meeting reached \`${stage}\`${failure ? ` (failure: ${failure})` : ''}${summaryFailure ? ` (Summary failed: ${summaryFailure})` : ''}.`
    )
  }
  for (const note of report.notes ?? []) lines.push('', `**Note:** ${note}`)
  if (report.error) lines.push('', `**The run stopped early:** ${report.error}`)
  return lines.join('\n') + '\n'
}
