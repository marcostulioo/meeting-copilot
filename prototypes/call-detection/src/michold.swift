// PROTOTYPE (ticket 30), throwaway. Opens the microphone like a call app would, to drive callwatch.
// Usage: michold [--cycles N] [--on SECONDS] [--off SECONDS] [--vp]
//   --vp  enable voice processing (VPIO, echo cancellation), as FaceTime/Zoom/Meet do
// Prints JSON lines: mic-opening / mic-open / mic-closing / mic-closed with ms timestamps and
// how many non-zero samples arrived (0 means TCC denied: the HAL still runs but delivers silence).
import AVFoundation
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)
var cycles = 1, on = 3.0, off = 2.0, vp = false, pauseMid = false
var it = CommandLine.arguments.dropFirst().makeIterator()
while let a = it.next() {
  switch a {
  case "--cycles": cycles = Int(it.next() ?? "1") ?? 1
  case "--on": on = Double(it.next() ?? "3") ?? 3
  case "--off": off = Double(it.next() ?? "2") ?? 2
  case "--vp": vp = true
  case "--pause-mid": pauseMid = true  // pause the engine (keep the device) for 2 s mid-cycle
  default: break
  }
}
func nowMs() -> Int { Int(Date().timeIntervalSince1970 * 1000) }
func emit(_ d: [String: Any]) {
  var d = d; d["t"] = nowMs(); d["src"] = "michold"
  print(String(data: try! JSONSerialization.data(withJSONObject: d, options: [.sortedKeys]), encoding: .utf8)!)
}

emit(["event": "tcc", "status": AVCaptureDevice.authorizationStatus(for: .audio).rawValue])
for i in 0..<cycles {
  let engine = AVAudioEngine()
  let input = engine.inputNode
  if vp { try? input.setVoiceProcessingEnabled(true) }
  var nonZero = 0, total = 0
  let lock = NSLock()
  input.installTap(onBus: 0, bufferSize: 4096, format: input.outputFormat(forBus: 0)) { buf, _ in
    guard let ch = buf.floatChannelData?[0] else { return }
    var nz = 0
    for k in 0..<Int(buf.frameLength) where ch[k] != 0 { nz += 1 }
    lock.lock(); nonZero += nz; total += Int(buf.frameLength); lock.unlock()
  }
  emit(["event": "mic-opening", "cycle": i])
  do { try engine.start() } catch { emit(["event": "error", "error": "\(error)"]); exit(1) }
  emit(["event": "mic-open", "cycle": i])
  if pauseMid {
    Thread.sleep(forTimeInterval: on / 2)
    emit(["event": "mic-pausing", "cycle": i]); engine.pause(); emit(["event": "mic-paused", "cycle": i])
    Thread.sleep(forTimeInterval: 2)
    emit(["event": "mic-resuming", "cycle": i]); try? engine.start(); emit(["event": "mic-resumed", "cycle": i])
    Thread.sleep(forTimeInterval: on / 2)
  } else {
    Thread.sleep(forTimeInterval: on)
  }
  emit(["event": "mic-closing", "cycle": i])
  engine.stop()
  input.removeTap(onBus: 0)
  lock.lock(); let nz = nonZero, tot = total; lock.unlock()
  emit(["event": "mic-closed", "cycle": i, "frames": tot, "nonZeroFrames": nz])
  if i < cycles - 1 { Thread.sleep(forTimeInterval: off) }
}
