import { describe, expect, it } from 'vitest'
import {
  checkBudget,
  leftBehind,
  MEMORY_BUDGET,
  renderMemoryMarkdown,
  summarizePhase,
  summarizePhases,
  type MemoryReport,
  type ProcessSample,
  type Sample
} from '../../benchmarks/lib/memory-report'
import type { ProcessRole } from '../../benchmarks/lib/processes'

const MB = 1024 * 1024

const proc = (
  role: ProcessRole,
  footprintMb: number | null,
  rssMb: number,
  pid = 1
): ProcessSample => ({
  pid,
  role,
  footprintBytes: footprintMb === null ? null : footprintMb * MB,
  rssBytes: rssMb * MB
})

const sample = (phase: string, ...processes: ProcessSample[]): Sample => ({
  phase,
  atMs: 0,
  processes
})

describe('summarizePhase', () => {
  it('gives each role its peak and median, counting a role as 0 where it was not alive', () => {
    const summary = summarizePhase('recording', [
      sample('recording', proc('main', 40, 120)),
      sample('recording', proc('main', 50, 130), proc('whisper-server', 800, 790, 2)),
      sample('recording', proc('main', 60, 140), proc('whisper-server', 900, 880, 2))
    ])

    expect(summary.samples).toBe(3)
    expect(summary.roles).toEqual([
      {
        role: 'main',
        processes: 1,
        footprint: { peakBytes: 60 * MB, steadyBytes: 50 * MB },
        rss: { peakBytes: 140 * MB, steadyBytes: 130 * MB }
      },
      {
        role: 'whisper-server',
        processes: 1,
        footprint: { peakBytes: 900 * MB, steadyBytes: 800 * MB },
        rss: { peakBytes: 880 * MB, steadyBytes: 790 * MB }
      }
    ])
    expect(summary.electron.footprint).toEqual({ peakBytes: 60 * MB, steadyBytes: 50 * MB })
    expect(summary.total.footprint).toEqual({ peakBytes: 960 * MB, steadyBytes: 850 * MB })
  })

  it('sums the processes of one role and counts the most alive at once', () => {
    const summary = summarizePhase('recording', [
      sample('recording', proc('renderer', 30, 90, 3), proc('renderer', 20, 80, 4)),
      sample('recording', proc('renderer', 30, 90, 3))
    ])
    expect(summary.roles[0]).toMatchObject({
      role: 'renderer',
      processes: 2,
      footprint: { peakBytes: 50 * MB, steadyBytes: 40 * MB }
    })
    expect(summary.atEnd).toEqual({ renderer: 1 })
  })

  it('leaves a sample out of the footprint stats when a process could not be read, but keeps its RSS', () => {
    const summary = summarizePhase('idle', [
      sample('idle', proc('main', 40, 120), proc('gpu', 10, 60, 2)),
      sample('idle', proc('main', 40, 120), proc('gpu', null, 60, 2))
    ])
    expect(summary.total).toEqual({
      footprint: { peakBytes: 50 * MB, steadyBytes: 50 * MB },
      rss: { peakBytes: 180 * MB, steadyBytes: 180 * MB }
    })
    expect(summary.roles.find((role) => role.role === 'main')?.footprint?.steadyBytes).toBe(40 * MB)
  })

  it('has no footprint at all when no sample could be read, and the report says so', () => {
    const summaries = summarizePhases([sample('processing', proc('gpu', null, 60))])
    expect(summaries[0].total.footprint).toBeNull()
    const [, meeting] = checkBudget(summaries, MEMORY_BUDGET)
    expect(meeting.measuredBytes).toBeUndefined()
    expect(meeting.met).toBe(false)
  })

  it('has nothing to report for a phase without samples', () => {
    const summary = summarizePhase('idle', [])
    expect(summary).toMatchObject({ samples: 0, roles: [], atEnd: {} })
    expect(summary.total.footprint).toBeNull()
  })
})

describe('summarizePhases', () => {
  it('summarizes each phase in the order it ran', () => {
    const summaries = summarizePhases([
      sample('idle', proc('main', 40, 120)),
      sample('recording', proc('main', 80, 160)),
      sample('idle', proc('main', 42, 120))
    ])
    expect(summaries.map((s) => [s.phase, s.samples])).toEqual([
      ['idle', 2],
      ['recording', 1]
    ])
  })
})

describe('checkBudget', () => {
  const summaries = summarizePhases([
    sample('idle', proc('main', 40, 120), proc('gpu', 20, 60, 2)),
    sample('history-closed', proc('main', 70, 150), proc('gpu', 20, 60, 2)),
    sample('recording', proc('main', 90, 200), proc('whisper-server', 900, 800, 3)),
    sample('processing', proc('main', 90, 200), proc('whisper-server', 1_000, 900, 3))
  ])

  it('checks each rule against the worst of its phases', () => {
    const [idle, meeting] = checkBudget(summaries, MEMORY_BUDGET)
    expect(idle).toMatchObject({ measuredBytes: 90 * MB, worstPhase: 'history-closed', met: true })
    expect(meeting).toMatchObject({
      measuredBytes: 1_090 * MB,
      worstPhase: 'processing',
      met: true
    })
  })

  it('budgets the call detection helper under 10 MB', () => {
    expect(MEMORY_BUDGET).toContainEqual(
      expect.objectContaining({ roles: ['call-watcher'], limitBytes: 10 * MB })
    )
  })

  it('fails a rule over its limit, or with none of its phases measured', () => {
    const [over, missing] = checkBudget(summaries, [
      { name: 'tight', phases: ['idle'], measure: 'steady', limitBytes: 50 * MB },
      { name: 'unmeasured', phases: ['idle-after-meeting'], measure: 'peak', limitBytes: MB }
    ])
    expect(over).toMatchObject({ measuredBytes: 60 * MB, met: false })
    expect(missing.met).toBe(false)
    expect(missing.measuredBytes).toBeUndefined()
  })
})

describe('the search by meaning budget', () => {
  it("takes the embedding process's peak while it indexes and searches", () => {
    const summaries = summarizePhases([
      sample('indexing', proc('main', 60, 120), proc('search-by-meaning', 150, 200)),
      sample('indexing', proc('main', 60, 120), proc('search-by-meaning', 190, 240)),
      sample('searching', proc('main', 60, 120), proc('search-by-meaning', 170, 220))
    ])
    const rule = checkBudget(summaries, MEMORY_BUDGET).find((check) =>
      check.name.startsWith('Search by meaning')
    )
    expect(rule).toMatchObject({ measuredBytes: 190 * MB, worstPhase: 'indexing', met: true })
  })
})

describe('the MCP server budget', () => {
  it("measures only the server's own process while an assistant is connected", () => {
    const summaries = summarizePhases([
      sample('mcp-connected', proc('main', 40, 120), proc('mcp-server', 30, 90)),
      sample('mcp-connected', proc('main', 40, 120), proc('mcp-server', 34, 95))
    ])
    const rule = checkBudget(summaries, MEMORY_BUDGET).find((check) =>
      check.name.startsWith('MCP server')
    )
    expect(rule).toMatchObject({ measuredBytes: 32 * MB, worstPhase: 'mcp-connected', met: true })
  })

  it('adds up the roles a rule names, and fails when none of them ran', () => {
    const summaries = summarizePhases([
      sample('idle', proc('main', 40, 120), proc('gpu', 20, 60), proc('network', 6, 30))
    ])
    const [both, absent] = checkBudget(summaries, [
      {
        name: 'main+gpu',
        phases: ['idle'],
        roles: ['main', 'gpu'],
        measure: 'peak',
        limitBytes: 100 * MB
      },
      { name: 'server', phases: ['idle'], roles: ['mcp-server'], measure: 'steady', limitBytes: MB }
    ])
    expect(both).toMatchObject({ measuredBytes: 60 * MB, met: true })
    expect(absent).toMatchObject({ met: false })
    expect(absent.measuredBytes).toBeUndefined()
  })
})

describe('leftBehind', () => {
  it('lists the processes alive at the end of a phase that were not at the end of the one before', () => {
    const [before, after] = summarizePhases([
      sample('idle', proc('main', 40, 120), proc('gpu', 20, 60, 2)),
      sample(
        'idle-after-meeting',
        proc('main', 50, 130),
        proc('gpu', 20, 60, 2),
        proc('audio', 5, 40, 4)
      )
    ])
    expect(leftBehind(before, after)).toEqual({ audio: 1 })
    expect(leftBehind(after, before)).toEqual({})
  })
})

describe('renderMemoryMarkdown', () => {
  const summaries = summarizePhases([
    sample('idle', proc('main', 40, 120)),
    sample('recording', proc('main', 80, 160), proc('whisper-server', 800, 790, 2))
  ])
  const report: MemoryReport = {
    date: '2026-12-23',
    machine: { chip: 'Apple M5', memoryGb: 16, macos: '26.6.2' },
    versions: { Electron: '45.8.2', 'whisper.cpp': '1.9.6' },
    load: {
      before: [2.1, 3, 4],
      after: [5, 4, 3],
      otherWhisperServersBefore: 0,
      otherWhisperServersAfter: 1
    },
    clipSeconds: 150,
    source: 'live',
    phases: [
      { name: 'idle', description: 'menu bar only', startedAtMs: 0, endedAtMs: 30_000 },
      { name: 'recording', description: 'afplay clip', startedAtMs: 30_000, endedAtMs: 180_000 }
    ],
    summaries,
    budget: checkBudget(summaries, MEMORY_BUDGET),
    leftBehind: [{ phase: 'recording', comparedWith: 'idle', processes: { 'whisper-server': 1 } }],
    meeting: { stage: 'ready', summaryFailure: 'no API key' }
  }

  it('shows the machine, the load, the totals, every process and the budget', () => {
    const markdown = renderMemoryMarkdown(report)
    expect(markdown).toContain(
      '2026-12-23, Apple M5, 16 GB, macOS 26.6.2. Electron 45.8.2, whisper.cpp 1.9.6.'
    )
    expect(markdown).toContain('Load average before/after: 2.1 3 4 / 5 4 3')
    expect(markdown).toContain('Meeting: 150 s clip recorded live as system audio.')
    expect(markdown).toContain(
      '| idle | menu bar only | 40 / 40 | 40 / 40 | 120 / 120 | 120 / 120 |'
    )
    expect(markdown).toContain('| recording | whisper-server (1) | 800 / 800 | 790 / 790 |')
    expect(markdown).toContain('| Idle (menu bar only) | 40 MB steady (idle) | 150 MB | yes |')
    expect(markdown).toContain(
      '| During a Meeting (all processes) | 880 MB peak (recording) | 2560 MB | yes |'
    )
    expect(markdown).toContain('- End of recording vs. end of idle: 1 whisper-server')
    expect(markdown).toContain('Meeting reached `ready` (Summary failed: no API key).')
    expect(markdown).not.toContain('stopped early')
    expect(markdown).not.toContain('**Note:**')
  })

  it('says when a budget was not measured, nothing was left behind or the run stopped early', () => {
    const markdown = renderMemoryMarkdown({
      ...report,
      summaries: summarizePhases([sample('processing', proc('main', null, 0))]),
      phases: [],
      budget: checkBudget([], MEMORY_BUDGET),
      leftBehind: [{ phase: 'history-closed', comparedWith: 'idle', processes: {} }],
      meeting: { stage: 'failed', failure: 'no audio' },
      error: 'recording: the Meeting did not start',
      notes: ['both Channels stayed pending'],
      source: 'import'
    })
    expect(markdown).toContain('| Idle (menu bar only) | not measured | 150 MB | no |')
    expect(markdown).toContain('Meeting: 150 s clip imported as a file (no live recording).')
    expect(markdown).toContain('- End of history-closed vs. end of idle: nothing')
    expect(markdown).toContain('Meeting reached `failed` (failure: no audio).')
    expect(markdown).toContain('**Note:** both Channels stayed pending')
    expect(markdown).toContain('| processing |  | n/a | n/a | 0 / 0 | 0 / 0 |')
    expect(markdown).toContain('**The run stopped early:** recording: the Meeting did not start')
  })

  it('says when the Meetings were written straight to the database instead', () => {
    const markdown = renderMemoryMarkdown({ ...report, source: 'seeded', meetingsSeeded: 30 })
    expect(markdown).toContain(
      'Meetings: 30 written to the database before launch (no recording or import).'
    )
  })
})
