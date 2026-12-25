// PROTOTYPE (ticket 30) diagnostic: wildcard listener on every process object plus a 250 ms poll to compare.
// Showed that only pdv# (Devices, input/output scope) notifies when input starts/stops; piri never notifies.
import CoreAudio
import Foundation
setvbuf(stdout, nil, _IOLBF, 0)
let sys = AudioObjectID(kAudioObjectSystemObject)
func a(_ s: AudioObjectPropertySelector, _ sc: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress { .init(mSelector: s, mScope: sc, mElement: kAudioObjectPropertyElementMain) }
func u32(_ o: AudioObjectID, _ s: AudioObjectPropertySelector) -> UInt32 { var ad = a(s); var v: UInt32 = 99; var sz: UInt32 = 4; AudioObjectGetPropertyData(o, &ad, 0, nil, &sz, &v); return v }
func list() -> [AudioObjectID] { var ad = a(kAudioHardwarePropertyProcessObjectList); var sz: UInt32 = 0; AudioObjectGetPropertyDataSize(sys, &ad, 0, nil, &sz); var ids = [AudioObjectID](repeating: 0, count: Int(sz)/4); AudioObjectGetPropertyData(sys, &ad, 0, nil, &sz, &ids); return ids }
func fourcc(_ v: UInt32) -> String { String(bytes: [24,16,8,0].map { UInt8((v >> $0) & 0xff) }, encoding: .ascii) ?? "\(v)" }
let q = DispatchQueue(label: "d")
var seen = Set<AudioObjectID>()
func t() -> Int { Int(Date().timeIntervalSince1970*1000) % 100000 }
func reg() {
  for o in list() where !seen.contains(o) {
    seen.insert(o)
    var ad = a(kAudioObjectPropertySelectorWildcard, kAudioObjectPropertyScopeWildcard); ad.mElement = kAudioObjectPropertyElementWildcard
    let e = AudioObjectAddPropertyListenerBlock(o, &ad, q) { n, addrs in
      for i in 0..<Int(n) { print(t(), "obj", o, "changed", fourcc(addrs[i].mSelector), fourcc(addrs[i].mScope), "piri", u32(o, kAudioProcessPropertyIsRunningInput), "pir?", u32(o, kAudioProcessPropertyIsRunning)) }
    }
    if e != 0 { print("listen err", o, e) }
  }
}
var la = a(kAudioHardwarePropertyProcessObjectList)
q.sync { reg(); AudioObjectAddPropertyListenerBlock(sys, &la, q) { _, _ in print(t(), "list changed"); reg() } }
// diagnostic poll every 250 ms of new objects
var me = getpid()
Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in
  q.sync { for o in seen.sorted().suffix(3) { let p = u32(o, kAudioProcessPropertyPID); print(t(), "poll", o, "pid", p, "piri", u32(o, kAudioProcessPropertyIsRunningInput), "pir?", u32(o, kAudioProcessPropertyIsRunning)) } }
}
RunLoop.main.run(until: Date().addingTimeInterval(Double(CommandLine.arguments.dropFirst().first ?? "8")!))
