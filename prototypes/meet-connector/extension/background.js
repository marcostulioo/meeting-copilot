// PROTOTYPE: passes each event from the Meet page to the native host on this Mac
// (native messaging: Chrome starts the host and talks to it over stdin/stdout; no network).
const HOST = 'io.github.marcostulioo.meetingcopilot.meet'
let port = null
let lastError = ''

function connect() {
  try {
    port = chrome.runtime.connectNative(HOST)
    port.onDisconnect.addListener(() => {
      lastError = chrome.runtime.lastError?.message || 'host disconnected'
      port = null
    })
  } catch (error) {
    lastError = String(error)
    port = null
  }
}

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (!port) connect()
  if (!port) return reply({ ok: false, error: lastError })
  try {
    port.postMessage(message)
    reply({ ok: true })
  } catch (error) {
    port = null
    reply({ ok: false, error: String(error) })
  }
})
