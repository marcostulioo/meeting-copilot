// PROTOTYPE (ticket 30), throwaway. Event-driven watcher of which processes use audio input.
//
// Prints one JSON object per line on stdout:
//   {"event":"ready", "active":[...], "processes":N, ...}
//   {"event":"input-start", "pid":..., "bundleId":..., "app":..., "appBundleId":..., "active":[...]}
//   {"event":"input-stop",  ... , "reason":"flag"|"gone"}
//   {"event":"device-running", "running":true|false, "device":...}   (fallback signal, can't tell who)
// "active" is the set of non-excluded app bundle ids currently using input.
//
// Usage: callwatch [--exclude-pid PID]... [--exclude-bundle PREFIX]... [--all]
//   --exclude-pid     drop processes whose pid, ancestor or responsible pid is PID (the app's main pid)
//   --exclude-bundle  drop processes whose bundle id or app bundle id starts with PREFIX
//   --all             also print excluded processes (flagged "excluded":true) instead of dropping them
// Lifecycle: exits when stdin reaches EOF (parent died or closed the pipe) or on SIGTERM.
import CoreAudio
import Darwin
import Foundation

setvbuf(stdout, nil, _IOLBF, 0)

// MARK: args
var excludePids: [pid_t] = []
var excludeBundles: [String] = []
var printExcluded = false
var argv = CommandLine.arguments.dropFirst().makeIterator()
while let a = argv.next() {
  switch a {
  case "--exclude-pid": if let v = argv.next(), let p = Int32(v) { excludePids.append(p) }
  case "--exclude-bundle": if let v = argv.next() { excludeBundles.append(v) }
  case "--all": printExcluded = true
  default: FileHandle.standardError.write("unknown arg \(a)\n".data(using: .utf8)!); exit(2)
  }
}
excludePids.append(getpid())

let debug = ProcessInfo.processInfo.environment["CALLWATCH_DEBUG"] != nil
let queue = DispatchQueue(label: "callwatch")
let system = AudioObjectID(kAudioObjectSystemObject)

func nowMs() -> Int { Int(Date().timeIntervalSince1970 * 1000) }

func emit(_ fields: [String: Any]) {
  var d = fields
  d["t"] = nowMs()
  if let data = try? JSONSerialization.data(withJSONObject: d, options: [.sortedKeys]),
     let s = String(data: data, encoding: .utf8) { print(s) }
}

func addr(_ sel: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal)
  -> AudioObjectPropertyAddress {
  AudioObjectPropertyAddress(mSelector: sel, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}

func getU32(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector,
            _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> UInt32? {
  var a = addr(sel, scope)
  var v: UInt32 = 0
  var size = UInt32(MemoryLayout<UInt32>.size)
  return AudioObjectGetPropertyData(obj, &a, 0, nil, &size, &v) == noErr ? v : nil
}

func getString(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> String? {
  var a = addr(sel)
  var v: Unmanaged<CFString>?
  var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
  guard AudioObjectGetPropertyData(obj, &a, 0, nil, &size, &v) == noErr, let s = v else { return nil }
  return s.takeRetainedValue() as String
}

func processObjects() -> [AudioObjectID] {
  var a = addr(kAudioHardwarePropertyProcessObjectList)
  var size: UInt32 = 0
  guard AudioObjectGetPropertyDataSize(system, &a, 0, nil, &size) == noErr else { return [] }
  var ids = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
  guard AudioObjectGetPropertyData(system, &a, 0, nil, &size, &ids) == noErr else { return [] }
  return ids
}

// MARK: process identity (pid -> path, parent, responsible app)
typealias RespFn = @convention(c) (pid_t) -> pid_t
// SPI exported by libsystem (used by Activity Monitor-like tools); nil if missing.
let responsibleFor: RespFn? = {
  guard let s = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid")
  else { return nil }
  return unsafeBitCast(s, to: RespFn.self)
}()

func pathOf(_ pid: pid_t) -> String? {
  var buf = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
  return proc_pidpath(pid, &buf, UInt32(buf.count)) > 0 ? String(cString: buf) : nil
}

func parentOf(_ pid: pid_t) -> pid_t? {
  var info = proc_bsdinfo()
  let n = proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, Int32(MemoryLayout<proc_bsdinfo>.size))
  return n == Int32(MemoryLayout<proc_bsdinfo>.size) ? pid_t(info.pbi_ppid) : nil
}

/// Outermost .app in the executable path (Chrome Helper -> Google Chrome.app).
func outerApp(_ path: String) -> (name: String, bundleId: String?)? {
  guard let r = path.range(of: ".app/") else { return nil }
  let appPath = String(path[..<r.lowerBound]) + ".app"
  let name = (appPath as NSString).lastPathComponent.replacingOccurrences(of: ".app", with: "")
  return (name, Bundle(path: appPath)?.bundleIdentifier)
}

struct Proc {
  let obj: AudioObjectID
  let pid: pid_t
  let bundleId: String?
  let responsiblePid: pid_t?
  let app: String?
  let appBundleId: String?
  let excluded: Bool
  var runningInput: Bool

  var json: [String: Any] {
    var d: [String: Any] = ["pid": pid, "obj": obj]
    if let b = bundleId { d["bundleId"] = b }
    if let r = responsiblePid { d["responsiblePid"] = r }
    if let a = app { d["app"] = a }
    if let b = appBundleId { d["appBundleId"] = b }
    if excluded { d["excluded"] = true }
    return d
  }
}

func describe(_ obj: AudioObjectID) -> Proc? {
  guard let raw = getU32(obj, kAudioProcessPropertyPID) else { return nil }
  let pid = pid_t(bitPattern: raw)
  let bundleId = getString(obj, kAudioProcessPropertyBundleID)
  let resp = responsibleFor.map { $0(pid) }.flatMap { $0 > 0 ? $0 : nil }
  // App = outer .app of the responsible process if any (WebKit GPU -> Safari), else of the process itself.
  var app: (name: String, bundleId: String?)?
  if let r = resp, let p = pathOf(r) { app = outerApp(p) }
  if app == nil, let p = pathOf(pid) { app = outerApp(p) }
  var chain: [pid_t] = [pid]
  var cur = pid
  for _ in 0..<16 { guard let pp = parentOf(cur), pp > 1 else { break }; chain.append(pp); cur = pp }
  if let r = resp { chain.append(r) }
  let ids = [bundleId, app?.bundleId].compactMap { $0 }
  let excluded = chain.contains(where: excludePids.contains)
    || ids.contains(where: { id in excludeBundles.contains(where: { id.hasPrefix($0) }) })
  let running = (getU32(obj, kAudioProcessPropertyIsRunningInput) ?? 0) != 0
  return Proc(obj: obj, pid: pid, bundleId: bundleId, responsiblePid: resp, app: app?.name,
              appBundleId: app?.bundleId ?? bundleId, excluded: excluded, runningInput: running)
}

// MARK: state (only touched on `queue`)
var procs: [AudioObjectID: Proc] = [:]
var inputListeners: [AudioObjectID: AudioObjectPropertyListenerBlock] = [:]

func activeApps() -> [String] {
  Array(Set(procs.values.filter { $0.runningInput && !$0.excluded }.compactMap { $0.appBundleId ?? $0.bundleId })).sorted()
}

func report(_ event: String, _ p: Proc, extra: [String: Any] = [:]) {
  if p.excluded && !printExcluded { return }
  var d = p.json
  d["event"] = event
  d["active"] = activeApps()
  for (k, v) in extra { d[k] = v }
  emit(d)
}

func inputChanged(_ obj: AudioObjectID) {
  if debug { emit(["event": "debug-input-callback", "obj": obj, "value": getU32(obj, kAudioProcessPropertyIsRunningInput) ?? 99]) }
  guard var p = procs[obj] else { return }
  let running = (getU32(obj, kAudioProcessPropertyIsRunningInput) ?? 0) != 0
  guard running != p.runningInput else { return }
  p.runningInput = running
  procs[obj] = p
  report(running ? "input-start" : "input-stop", p, extra: ["reason": "flag"])
}

let watchedAddrs = [addr(kAudioProcessPropertyIsRunningInput),
                    addr(kAudioProcessPropertyDevices, kAudioObjectPropertyScopeInput)]

func watch(_ obj: AudioObjectID) {
  guard procs[obj] == nil, let p = describe(obj) else { return }
  procs[obj] = p
  // On macOS 26.6 a listener on IsRunningInput ('piri') never fires; the input-scope Devices
  // property ('pdv#') does fire when input starts/stops, and piri is correct by then. Listen to both.
  let block: AudioObjectPropertyListenerBlock = { _, _ in inputChanged(obj) }
  var err: OSStatus = noErr
  for var a in watchedAddrs { err |= AudioObjectAddPropertyListenerBlock(obj, &a, queue, block) }
  if err == noErr { inputListeners[obj] = block }
  if debug && readyEmitted { var d = p.json; d["event"] = "debug-process-added"; d["listenErr"] = err; d["runningInput"] = p.runningInput; emit(d) }
  if p.runningInput && readyEmitted { report("input-start", p, extra: ["reason": "new-process"]) }
}

func syncProcessList() {
  let current = Set(processObjects())
  for obj in current { watch(obj) }
  for (obj, p) in procs where !current.contains(obj) {
    if let block = inputListeners.removeValue(forKey: obj) {
      for var a in watchedAddrs { AudioObjectRemovePropertyListenerBlock(obj, &a, queue, block) }
    }
    procs.removeValue(forKey: obj)
    if debug { var d = p.json; d["event"] = "debug-process-removed"; emit(d) }
    if p.runningInput { report("input-stop", p, extra: ["reason": "gone"]) }
  }
}

// MARK: fallback: default input device "running somewhere"
var watchedDevice: AudioObjectID = 0
func emitDevice() {
  let running = (getU32(watchedDevice, kAudioDevicePropertyDeviceIsRunningSomewhere) ?? 0) != 0
  emit(["event": "device-running", "running": running, "device": watchedDevice])
}
let deviceBlock: AudioObjectPropertyListenerBlock = { _, _ in emitDevice() }

func watchDefaultInput() {
  var a = addr(kAudioDevicePropertyDeviceIsRunningSomewhere)
  if watchedDevice != 0 { AudioObjectRemovePropertyListenerBlock(watchedDevice, &a, queue, deviceBlock) }
  watchedDevice = getU32(system, kAudioHardwarePropertyDefaultInputDevice) ?? 0
  if watchedDevice != 0 { AudioObjectAddPropertyListenerBlock(watchedDevice, &a, queue, deviceBlock) }
}

// MARK: main
var readyEmitted = false
queue.sync {
  var listAddr = addr(kAudioHardwarePropertyProcessObjectList)
  AudioObjectAddPropertyListenerBlock(system, &listAddr, queue) { _, _ in syncProcessList() }
  var defAddr = addr(kAudioHardwarePropertyDefaultInputDevice)
  AudioObjectAddPropertyListenerBlock(system, &defAddr, queue) { _, _ in watchDefaultInput(); emitDevice() }
  syncProcessList()
  watchDefaultInput()
  readyEmitted = true
  var d: [String: Any] = ["event": "ready", "processes": procs.count, "active": activeApps(),
                          "excludePids": excludePids, "responsibleSPI": responsibleFor != nil,
                          "defaultInputDevice": watchedDevice,
                          "deviceRunning": (getU32(watchedDevice, kAudioDevicePropertyDeviceIsRunningSomewhere) ?? 0) != 0]
  d["users"] = procs.values.filter { $0.runningInput && (printExcluded || !$0.excluded) }.map { $0.json }
  emit(d)
}

// Exit when the parent closes stdin (helper must never outlive the app).
Thread.detachNewThread {
  while let _ = readLine(strippingNewline: true) {}
  emit(["event": "bye", "reason": "stdin-eof"])
  exit(0)
}
signal(SIGTERM) { _ in exit(0) }
dispatchMain()
