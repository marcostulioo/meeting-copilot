// call-watcher: tells Meeting Copilot which apps are using the microphone and the speakers, so it
// can offer to record a call and stop when the call ends (ticket 31; findings in ticket 30).
//
// Event-driven, no timers: Core Audio calls back when a process connects to or leaves the audio
// HAL, and when one starts or stops input or output. Reading process objects needs no privacy
// permission (macOS 14.4+).
//
//   call-watcher [--exclude-pid PID]... [--exclude-bundle PREFIX]...
//
// --exclude-pid drops every process whose pid, any ancestor or responsible process is PID (the
// app passes its own pid, so its own capture is never reported); --exclude-bundle drops apps
// whose bundle id starts with PREFIX. It writes one JSON object per line on stdout:
//
//   {"event":"ready","input":[App],"output":[App]}   once, with who is already using audio
//   {"event":"audio","input":[App],"output":[App]}   whenever either set of apps changes
//   {"event":"error","message":"..."}                 then exits with status 1
//
// App = {"bundleId":"us.zoom.xos","name":"zoom.us"}: helper processes count as their app (Chrome's
// audio helper is Google Chrome), and processes with no app bundle id are left out. It exits when
// its stdin closes, so it never outlives the app, even one that crashed.
import CoreAudio
import Darwin
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)

// MARK: arguments

var excludedPids: Set<pid_t> = [getpid()]
var excludedBundlePrefixes: [String] = []
var arguments = CommandLine.arguments.dropFirst().makeIterator()
while let argument = arguments.next() {
  switch argument {
  case "--exclude-pid":
    guard let value = arguments.next(), let pid = pid_t(value) else { fail("--exclude-pid needs a pid") }
    excludedPids.insert(pid)
  case "--exclude-bundle":
    guard let value = arguments.next(), !value.isEmpty else { fail("--exclude-bundle needs a prefix") }
    excludedBundlePrefixes.append(value)
  default:
    fail("unknown argument \(argument)")
  }
}

// MARK: output

func emit(_ fields: [String: Any]) {
  guard let data = try? JSONSerialization.data(withJSONObject: fields, options: [.sortedKeys]),
    let line = String(data: data, encoding: .utf8)
  else { return }
  print(line)
}

func fail(_ message: String) -> Never {
  emit(["event": "error", "message": message])
  exit(1)
}

// MARK: Core Audio properties

let system = AudioObjectID(kAudioObjectSystemObject)

func address(
  _ selector: AudioObjectPropertySelector,
  _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal
) -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}

func readUInt32(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> UInt32? {
  var where_ = address(selector)
  var value: UInt32 = 0
  var size = UInt32(MemoryLayout<UInt32>.size)
  return AudioObjectGetPropertyData(object, &where_, 0, nil, &size, &value) == noErr ? value : nil
}

func readString(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector) -> String? {
  var where_ = address(selector)
  var value: Unmanaged<CFString>?
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  guard AudioObjectGetPropertyData(object, &where_, 0, nil, &size, &value) == noErr, let text = value
  else { return nil }
  let string = text.takeRetainedValue() as String
  return string.isEmpty ? nil : string
}

func processObjects() -> [AudioObjectID] {
  var where_ = address(kAudioHardwarePropertyProcessObjectList)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(system, &where_, 0, nil, &size) == noErr else { return [] }
  var objects = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  guard AudioObjectGetPropertyData(system, &where_, 0, nil, &size, &objects) == noErr else { return [] }
  return objects
}

// MARK: which app a process belongs to

typealias ResponsiblePid = @convention(c) (pid_t) -> pid_t
/// libsystem's (private) responsible-process lookup: Chrome's audio helper -> Chrome. Optional.
let responsiblePid: ResponsiblePid? = {
  guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid")
  else { return nil }
  return unsafeBitCast(symbol, to: ResponsiblePid.self)
}()

func executablePath(_ pid: pid_t) -> String? {
  var buffer = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
  return proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 ? String(cString: buffer) : nil
}

func parent(_ pid: pid_t) -> pid_t? {
  var info = proc_bsdinfo()
  let size = Int32(MemoryLayout<proc_bsdinfo>.size)
  return proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size ? pid_t(info.pbi_ppid) : nil
}

/// The outermost .app around an executable (".../Google Chrome.app/.../Chrome Helper" -> Chrome).
func outermostApp(_ path: String) -> App? {
  guard let end = path.range(of: ".app/") else { return nil }
  let appPath = String(path[..<end.lowerBound]) + ".app"
  guard let bundleId = Bundle(path: appPath)?.bundleIdentifier else { return nil }
  let name = ((appPath as NSString).lastPathComponent as NSString).deletingPathExtension
  return App(bundleId: bundleId, name: name)
}

struct App: Hashable, Comparable {
  let bundleId: String
  let name: String
  var json: [String: String] { ["bundleId": bundleId, "name": name] }
  static func < (a: App, b: App) -> Bool { a.bundleId < b.bundleId }
}

struct AudioProcess {
  /// Nil when it belongs to no app with a bundle id, or to Meeting Copilot itself.
  let app: App?
  var input: Bool
  var output: Bool
}

func describe(_ object: AudioObjectID) -> AudioProcess? {
  guard let raw = readUInt32(object, kAudioProcessPropertyPID) else { return nil }
  let pid = pid_t(bitPattern: raw)
  let responsible = responsiblePid.map { $0(pid) }.flatMap { $0 > 0 ? $0 : nil }

  var lineage: [pid_t] = [pid]
  var current = pid
  for _ in 0..<16 {
    guard let next = parent(current), next > 1 else { break }
    lineage.append(next)
    current = next
  }
  if let responsible { lineage.append(responsible) }

  // The responsible process's app first (WebKit's GPU process -> Safari), then its own.
  let app = responsible.flatMap(executablePath).flatMap(outermostApp)
    ?? executablePath(pid).flatMap(outermostApp)
    ?? readString(object, kAudioProcessPropertyBundleID).map { App(bundleId: $0, name: $0) }
  let excluded = lineage.contains(where: excludedPids.contains)
    || app.map { app in excludedBundlePrefixes.contains(where: app.bundleId.hasPrefix) } == true
  var process = AudioProcess(app: excluded ? nil : app, input: false, output: false)
  refresh(object, &process)
  return process
}

func refresh(_ object: AudioObjectID, _ process: inout AudioProcess) {
  process.input = (readUInt32(object, kAudioProcessPropertyIsRunningInput) ?? 0) != 0
  process.output = (readUInt32(object, kAudioProcessPropertyIsRunningOutput) ?? 0) != 0
}

// MARK: state, only touched on `queue`

let queue = DispatchQueue(label: "call-watcher")
var processes: [AudioObjectID: AudioProcess] = [:]
var listeners: [AudioObjectID: AudioObjectPropertyListenerBlock] = [:]
var lastReported: (input: [App], output: [App])?

// On macOS 26.6 a listener on IsRunningInput never fires, although the value reads right; the
// Devices property of the same scope does, by the time IsRunningInput holds the new value (ticket
// 30). Listening to both keeps working if Apple fixes the first.
let watchedProperties = [
  address(kAudioProcessPropertyIsRunningInput),
  address(kAudioProcessPropertyIsRunningOutput),
  address(kAudioProcessPropertyDevices, kAudioObjectPropertyScopeInput),
  address(kAudioProcessPropertyDevices, kAudioObjectPropertyScopeOutput),
]

func apps(_ using: (AudioProcess) -> Bool) -> [App] {
  Set(processes.values.filter(using).compactMap(\.app)).sorted()
}

func report(_ event: String) {
  let now = (input: apps(\.input), output: apps(\.output))
  if event == "audio", let last = lastReported, last.input == now.input, last.output == now.output {
    return
  }
  lastReported = now
  emit(["event": event, "input": now.input.map(\.json), "output": now.output.map(\.json)])
}

func audioChanged(_ object: AudioObjectID) {
  guard var process = processes[object] else { return }
  refresh(object, &process)
  processes[object] = process
  report("audio")
}

func watch(_ object: AudioObjectID) {
  guard processes[object] == nil, let process = describe(object) else { return }
  processes[object] = process
  let block: AudioObjectPropertyListenerBlock = { _, _ in audioChanged(object) }
  for var property in watchedProperties {
    AudioObjectAddPropertyListenerBlock(object, &property, queue, block)
  }
  listeners[object] = block
}

func syncProcesses() {
  let current = Set(processObjects())
  for object in current { watch(object) }
  for object in processes.keys where !current.contains(object) {
    if let block = listeners.removeValue(forKey: object) {
      for var property in watchedProperties {
        AudioObjectRemovePropertyListenerBlock(object, &property, queue, block)
      }
    }
    processes.removeValue(forKey: object)
  }
}

// MARK: main

queue.sync {
  var list = address(kAudioHardwarePropertyProcessObjectList)
  // Process objects arrived in macOS 14.4: without them there is nothing to watch.
  guard AudioObjectHasProperty(system, &list) else {
    fail("This version of macOS can't tell which apps use the microphone (macOS 14.4 or later needed)")
  }
  let status = AudioObjectAddPropertyListenerBlock(system, &list, queue) { _, _ in
    syncProcesses()
    report("audio")
  }
  guard status == noErr else { fail("Core Audio refused to report audio processes (\(status))") }
  syncProcesses()
  report("ready")
}

// The app closes stdin to stop the helper; a crashed app closes it too.
Thread.detachNewThread {
  while readLine() != nil {}
  exit(0)
}
signal(SIGTERM) { _ in exit(0) }
dispatchMain()
