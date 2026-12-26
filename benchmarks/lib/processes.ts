// Which processes belong to the app and how much memory each one holds, read from `ps` and
// macOS's `footprint` tool. Parsing only: the benchmark command runs the tools.

/** Every role, in the order the report lists them. */
export const PROCESS_ROLES = [
  'main',
  'gpu',
  'network',
  'audio',
  'renderer',
  'utility',
  'speaker-separation',
  'search-by-meaning',
  'whisper-server',
  // Started by an assistant, not by the app; the benchmark samples it next to the app's tree.
  'mcp-server',
  'call-watcher',
  'other'
] as const

/** What a process does for the app, told apart by its command line. */
export type ProcessRole = (typeof PROCESS_ROLES)[number]

/** The roles that run Electron itself; the others are the app's sidecars. */
export const ELECTRON_ROLES: ReadonlySet<ProcessRole> = new Set([
  'main',
  'gpu',
  'network',
  'audio',
  'renderer',
  'utility'
])

export interface PsRow {
  pid: number
  ppid: number
  rssBytes: number
  args: string
}

const UTILITY_ROLES: Record<string, ProcessRole> = {
  'network.mojom.NetworkService': 'network',
  'audio.mojom.AudioService': 'audio'
}
/** Electron's utilityProcess.fork: what the app forks Node processes for. */
const FORKED = 'node.mojom.NodeService'

/**
 * `forkedRole`: what a utilityProcess fork is doing. The app forks one for Speaker separation and
 * one for search by meaning, with the same command line but never at the same time (indexing waits
 * for processing to end), so the benchmark says which one its current phase runs.
 */
export function processRole(
  args: string,
  forkedRole: ProcessRole = 'speaker-separation'
): ProcessRole {
  if (/(^|\/)whisper-server( |$)/.test(args)) return 'whisper-server'
  // Electron's binary (or Node) running the server entry: before 'main', whose binary it shares.
  if (/(^|\/)mcp-server\.js( |$)/.test(args)) return 'mcp-server'
  if (/(^|\/)call-watcher( |$)/.test(args)) return 'call-watcher'
  const type = /--type=(\S+)/.exec(args)?.[1]
  if (type === 'gpu-process') return 'gpu'
  if (type === 'renderer') return 'renderer'
  if (type === 'utility') {
    const subType = /--utility-sub-type=(\S+)/.exec(args)?.[1] ?? ''
    if (subType === FORKED) return forkedRole
    return UTILITY_ROLES[subType] ?? 'utility'
  }
  if (type === undefined && /\/MacOS\/Electron( |$)/.test(args)) return 'main'
  return 'other'
}

/** Parses `ps -A -o pid=,ppid=,rss=,args=` (RSS in KB). */
export function parsePs(output: string): PsRow[] {
  const rows: PsRow[] = []
  for (const line of output.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/.exec(line)
    if (!match) continue
    rows.push({
      pid: Number(match[1]),
      ppid: Number(match[2]),
      rssBytes: Number(match[3]) * 1024,
      args: match[4]
    })
  }
  return rows
}

/**
 * The app's processes: its main process and everything it started, at any depth (Electron
 * helpers, whisper-server, the Speaker separation utilityProcess).
 */
export function appProcessTree(rows: PsRow[], rootPid: number): PsRow[] {
  const inTree = new Set<number>()
  if (rows.some((row) => row.pid === rootPid)) inTree.add(rootPid)
  let grew = inTree.size > 0
  while (grew) {
    grew = false
    for (const row of rows) {
      if (!inTree.has(row.pid) && inTree.has(row.ppid)) {
        inTree.add(row.pid)
        grew = true
      }
    }
  }
  return rows.filter((row) => inTree.has(row.pid))
}

/**
 * Parses `footprint --noCategories -f bytes -p <pid> …`: each process's phys_footprint (what
 * Activity Monitor shows as Memory), keyed by pid. Processes that exited in between are missing.
 */
export function parseFootprint(output: string): Map<number, number> {
  const footprints = new Map<number, number>()
  let current: number | undefined
  for (const line of output.split('\n')) {
    const header = /\[(\d+)\]: \d+-bit\s+Footprint: (\d+) B/.exec(line)
    if (header) {
      current = Number(header[1])
      footprints.set(current, Number(header[2]))
      continue
    }
    const physical = /^\s*phys_footprint: (\d+) B/.exec(line)
    if (physical && current !== undefined) footprints.set(current, Number(physical[1]))
  }
  return footprints
}
