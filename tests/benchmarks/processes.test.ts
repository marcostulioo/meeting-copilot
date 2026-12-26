import { describe, expect, it } from 'vitest'
import {
  appProcessTree,
  parseFootprint,
  parsePs,
  processRole
} from '../../benchmarks/lib/processes'

const HELPER = '/x/Electron.app/Contents/Frameworks'

describe('processRole', () => {
  it.each([
    ['/x/Electron.app/Contents/MacOS/Electron /tmp/stage', 'main'],
    [
      `${HELPER}/Electron Helper.app/Contents/MacOS/Electron Helper --type=gpu-process --a=b`,
      'gpu'
    ],
    [
      `${HELPER}/Electron Helper.app/Contents/MacOS/Electron Helper --type=utility --utility-sub-type=network.mojom.NetworkService --lang=pt-BR`,
      'network'
    ],
    [
      `${HELPER}/Electron Helper.app/Contents/MacOS/Electron Helper --type=utility --utility-sub-type=audio.mojom.AudioService`,
      'audio'
    ],
    [
      `${HELPER}/Electron Helper.app/Contents/MacOS/Electron Helper --type=utility --utility-sub-type=node.mojom.NodeService --x`,
      'speaker-separation'
    ],
    [
      `${HELPER}/Electron Helper.app/Contents/MacOS/Electron Helper --type=utility --utility-sub-type=video_capture.mojom.VideoCaptureService`,
      'utility'
    ],
    [
      `${HELPER}/Electron Helper (Renderer).app/Contents/MacOS/Electron Helper (Renderer) --type=renderer`,
      'renderer'
    ],
    ['/opt/homebrew/bin/whisper-server --model /m/ggml.bin --port 5000', 'whisper-server'],
    ['/x/Electron.app/Contents/MacOS/Electron /tmp/stage/out/main/mcp-server.js', 'mcp-server'],
    [
      '/Applications/Meeting Copilot.app/Contents/MacOS/Meeting Copilot /Applications/Meeting Copilot.app/Contents/Resources/app.asar/out/main/mcp-server.js',
      'mcp-server'
    ],
    ['node out/main/mcp-server.js', 'mcp-server'],
    [
      '/stage/out/bin/call-watcher --exclude-pid 501 --exclude-bundle io.github.marcostulioo.meetingcopilot',
      'call-watcher'
    ],
    ['/x/chrome_crashpad_handler --monitor-self', 'other']
  ])('%s is %s', (args, role) => {
    expect(processRole(args)).toBe(role)
  })

  it('names the forked process search by meaning while the benchmark knows it is that one', () => {
    // Both are Electron utilityProcess forks with the same command line, never up at once.
    const forked = `${HELPER}/Electron Helper.app/Contents/MacOS/Electron Helper --type=utility --utility-sub-type=node.mojom.NodeService`
    expect(processRole(forked, 'search-by-meaning')).toBe('search-by-meaning')
    expect(processRole('/opt/homebrew/bin/whisper-server --port 5000', 'search-by-meaning')).toBe(
      'whisper-server'
    )
  })
})

describe('parsePs', () => {
  it('reads pid, parent pid, RSS in KB and the full command line', () => {
    const output = [
      '  101     1  204800 /x/Electron.app/Contents/MacOS/Electron /tmp/stage',
      '  102   101   51200 /x/Electron Helper --type=gpu-process',
      ''
    ].join('\n')
    expect(parsePs(output)).toEqual([
      {
        pid: 101,
        ppid: 1,
        rssBytes: 204800 * 1024,
        args: '/x/Electron.app/Contents/MacOS/Electron /tmp/stage'
      },
      { pid: 102, ppid: 101, rssBytes: 51200 * 1024, args: '/x/Electron Helper --type=gpu-process' }
    ])
  })

  it('skips lines that are not processes', () => {
    expect(parsePs('garbage\n')).toEqual([])
  })
})

describe('appProcessTree', () => {
  it('keeps the root and every descendant, whatever the depth', () => {
    const rows = [
      { pid: 1, ppid: 0, rssBytes: 0, args: 'launchd' },
      { pid: 10, ppid: 1, rssBytes: 0, args: 'Electron' },
      { pid: 11, ppid: 10, rssBytes: 0, args: 'helper' },
      { pid: 12, ppid: 11, rssBytes: 0, args: 'grandchild' },
      { pid: 20, ppid: 1, rssBytes: 0, args: 'whisper-server of another app' }
    ]
    expect(appProcessTree(rows, 10).map((row) => row.pid)).toEqual([10, 11, 12])
  })

  it('is empty when the root is gone', () => {
    expect(appProcessTree([{ pid: 2, ppid: 1, rssBytes: 0, args: 'x' }], 10)).toEqual([])
  })
})

describe('parseFootprint', () => {
  it('reads each process phys_footprint from the byte-formatted output', () => {
    const output = `footprint: Unable to find pid for process matching '999'
======================================================================
Electron Helper (GPU) [887]: 64-bit    Footprint: 205751304 B (16384 bytes per page)
======================================================================

Auxiliary data:
    phys_footprint: 205800456 B
    phys_footprint_peak: 297387088 B

======================================================================
Dock [883]: 64-bit    Footprint: 65864400 B (16384 bytes per page)
======================================================================

Auxiliary data:
    phys_footprint: 65897168 B
    phys_footprint_peak: 114410192 B

======================================================================
Summary Footprint: 271337176 B
======================================================================
`
    expect(parseFootprint(output)).toEqual(
      new Map([
        [887, 205800456],
        [883, 65897168]
      ])
    )
  })

  it('falls back to the header when a process has no auxiliary data', () => {
    expect(
      parseFootprint('Dock [883]: 64-bit    Footprint: 1024 B (16384 bytes per page)\n')
    ).toEqual(new Map([[883, 1024]]))
  })
})
