import { utilityProcess } from 'electron'
import type { StartEmbeddingProcess } from '../engine'

/**
 * Starts the engine's embedding worker (search by meaning) as an Electron utilityProcess, so ONNX
 * Runtime and the model never load into the main process (ADR 0006). Thin adapter; the engine
 * owns the protocol, the queue, the idle timeout and the failure handling.
 */
export const startEmbeddingUtilityProcess: StartEmbeddingProcess = (workerPath) => {
  const child = utilityProcess.fork(workerPath, [], {
    serviceName: 'Meeting Copilot search by meaning',
    stdio: 'ignore',
    // The worker collects garbage after each batch (see embedding-worker.ts).
    execArgv: ['--expose-gc'],
    // A signed, hardened app may only load the unsigned native addon from this helper.
    allowLoadingUnsignedLibraries: true
  })
  return {
    send: (request) => child.postMessage(request),
    onReply: (listener) => child.on('message', listener),
    onExit: (listener) => child.once('exit', (code) => listener(`exit code ${code}`)),
    kill: () => void child.kill(),
    pid: child.pid
  }
}
