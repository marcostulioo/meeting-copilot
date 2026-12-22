import { utilityProcess } from 'electron'
import type { StartDiarizationProcess } from '../engine'

/**
 * Starts the engine's Speaker separation worker as an Electron utilityProcess: a Node process
 * Electron manages, so sherpa-onnx's native addon and its models never load into the main
 * process (ADR 0002). Thin adapter; the engine owns the protocol and its failure handling.
 */
export const startDiarizationUtilityProcess: StartDiarizationProcess = (workerPath) => {
  const child = utilityProcess.fork(workerPath, [], {
    serviceName: 'Meeting Copilot Speaker separation',
    stdio: 'ignore',
    // A signed, hardened app may only load the unsigned native addon from this helper.
    allowLoadingUnsignedLibraries: true
  })
  return {
    send: (request) => child.postMessage(request),
    onReply: (listener) => child.on('message', listener),
    onExit: (listener) => child.once('exit', (code) => listener(`exit code ${code}`)),
    kill: () => void child.kill()
  }
}
