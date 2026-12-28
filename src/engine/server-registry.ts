import { execFileSync } from 'node:child_process'
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** A whisper-server the app started: enough to find it again and to be sure it is that one. */
export interface RecordedServer {
  pid: number
  serverPath: string
  port: number
}

/**
 * Keeps one small file per whisper-server the app has running, removed when it exits. A file
 * still there when the app starts means the last run ended without stopping its server (force
 * quit, crash): macOS does not stop a child with its parent, so that server would stay up,
 * holding its model, until the Mac restarts. `stopOrphans` stops it.
 */
export class ServerRegistry {
  constructor(private readonly dir: string) {}

  add(server: RecordedServer): void {
    mkdirSync(this.dir, { recursive: true })
    writeFileSync(this.fileOf(server.pid), JSON.stringify(server))
  }

  remove(pid: number): void {
    rmSync(this.fileOf(pid), { force: true })
  }

  recorded(): RecordedServer[] {
    let files: string[]
    try {
      files = readdirSync(this.dir).filter((file) => file.endsWith('.json'))
    } catch {
      return []
    }
    return files.flatMap((file) => {
      try {
        return [JSON.parse(readFileSync(join(this.dir, file), 'utf8')) as RecordedServer]
      } catch {
        rmSync(join(this.dir, file), { force: true })
        return []
      }
    })
  }

  /**
   * Stops every recorded whisper-server left orphaned and forgets it, and forgets those that are
   * gone. Call it before starting any server of this run. A process is stopped only if it is still that server (a
   * process ID can be reused: its command line must still have the server's path and port) and
   * its app is gone (macOS gives an orphan to launchd, process 1).
   */
  stopOrphans(): void {
    for (const server of this.recorded()) {
      const running = processInfo(server.pid)
      const stillThatServer =
        running !== undefined &&
        running.command.includes(server.serverPath) &&
        running.command.includes(`--port ${server.port}`)
      // Its app still runs it, and removes this record when it stops it.
      if (stillThatServer && running.parentPid !== LAUNCHD_PID) continue
      if (stillThatServer) {
        try {
          process.kill(server.pid, 'SIGKILL')
        } catch {
          // Exited meanwhile.
        }
      }
      this.remove(server.pid)
    }
  }

  private fileOf(pid: number): string {
    return join(this.dir, `${pid}.json`)
  }
}

const LAUNCHD_PID = 1

/** A running process's parent and command line, or undefined when there is none with that ID. */
function processInfo(pid: number): { parentPid: number; command: string } | undefined {
  let line: string
  try {
    line = execFileSync('ps', ['-o', 'ppid=,command=', '-p', String(pid)], { encoding: 'utf8' })
  } catch {
    return undefined
  }
  const match = /^\s*(\d+)\s+(.*)$/s.exec(line.trim())
  return match ? { parentPid: Number(match[1]), command: match[2] } : undefined
}
