// PROTOTYPE: throwaway. Answers one question: can we read, in today's Google Meet, who is
// speaking and when, well enough to name the Speakers that diarization finds in the same call?
//
// It watches three signals and sends each as an event to the background worker, which passes it
// to the native host on the Mac (see ../host). Nothing goes over the network.
//   1. captions: Meet's own captions (CC button), one block per Speaker turn: "Name\ntext"
//   2. activity: which participant tile is changing, a guess at Meet's "is speaking" animation
//   3. participants / meeting: the names on the tiles, the meeting code and the tab title
// A small panel in the corner of the Meet page (only you see it) shows what it reads live.
// Meet's class names are obfuscated and change, so this only relies on roles, aria labels,
// data attributes and text layout. "Copy DOM sample" copies the structure (no text) for debugging.

const ICON_WORD = /^[a-z_]+$/ // Material icon ligatures render as text: "mic_off", "more_vert"
const CAPTION_LABEL = /caption|legenda|subt[ií]tulo/i
const SELF_NAMES = /^(you|voc[eê]|t[uú])$/i

const state = {
  sent: 0,
  hostOk: null,
  hostError: '',
  captionsFound: false,
  captionSpeaker: '',
  activeTile: '',
  participants: [],
  lastCaption: ''
}

function send(event) {
  const message = { ...event, t: event.t ?? Date.now(), url: location.pathname }
  try {
    chrome.runtime.sendMessage(message, (reply) => {
      if (chrome.runtime.lastError) {
        state.hostOk = false
        state.hostError = chrome.runtime.lastError.message
      } else if (reply) {
        state.hostOk = reply.ok
        state.hostError = reply.error || ''
      }
    })
    state.sent++
  } catch (error) {
    state.hostOk = false
    state.hostError = String(error)
  }
}

// Text lines of an element. Icon ligatures are dropped only on tiles: in captions a lowercase
// one-word line ("sim") is speech.
function lines(element, dropIcons = false) {
  return (element.innerText || '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !(dropIcons && ICON_WORD.test(line)))
}

// 1. Captions ---------------------------------------------------------------------------------

function findCaptionRegion() {
  for (const element of document.querySelectorAll('[role="region"][aria-label], [aria-live]')) {
    if (CAPTION_LABEL.test(element.getAttribute('aria-label') || '')) return element
  }
  return null
}

const blockIds = new WeakMap()
const blockState = new Map() // id -> { name, text, firstSeen }
let nextBlockId = 1

function readCaptions(region) {
  // A caption block is a direct child with at least two lines: the name, then the words.
  for (const block of region.children) {
    const blockLines = lines(block)
    if (blockLines.length < 2) continue
    const name = blockLines[0]
    const text = blockLines.slice(1).join(' ')
    if (!blockIds.has(block)) blockIds.set(block, nextBlockId++)
    const id = blockIds.get(block)
    const previous = blockState.get(id)
    if (previous && previous.text === text && previous.name === name) continue
    const now = Date.now()
    const firstSeen = previous?.firstSeen ?? now
    blockState.set(id, { name, text, firstSeen })
    send({ type: 'caption', id, name, self: SELF_NAMES.test(name), text, firstSeen })
    state.lastCaption = `${name}: ${text.slice(-60)}`
    if (name !== state.captionSpeaker) {
      state.captionSpeaker = name
      send({ type: 'speaker', source: 'captions', name, self: SELF_NAMES.test(name) })
    }
  }
}

// 2 and 3. Participant tiles ----------------------------------------------------------------

function tileName(tile) {
  const named = tile.querySelector('[data-self-name]')
  if (named?.getAttribute('data-self-name')) return named.getAttribute('data-self-name')
  // Otherwise the shortest text line on the tile, which is usually the name label.
  const candidates = lines(tile, true).filter((line) => line.length <= 40)
  candidates.sort((a, b) => a.length - b.length)
  return candidates[0] || tile.getAttribute('data-participant-id') || '?'
}

const tileActivity = new Map() // participant id -> { name, lastChange }

function watchTiles() {
  const tiles = document.querySelectorAll('[data-participant-id]')
  const names = []
  for (const tile of tiles) {
    const id = tile.getAttribute('data-participant-id')
    const name = tileName(tile)
    names.push(name)
    if (!tileActivity.has(id)) tileActivity.set(id, { name, lastChange: 0 })
    tileActivity.get(id).name = name
  }
  const unique = [...new Set(names)].sort()
  if (unique.join('|') !== state.participants.join('|')) {
    state.participants = unique
    send({ type: 'participants', names: unique })
  }
}

// Class or style changes inside a tile, which the speaking animation causes. Emitted at most every
// 300 ms per tile, so the match script can see "tile X was busy around time t".
const tileObserver = new MutationObserver((mutations) => {
  const now = Date.now()
  for (const mutation of mutations) {
    const tile = mutation.target.closest?.('[data-participant-id]')
    if (!tile) continue
    const id = tile.getAttribute('data-participant-id')
    const activity = tileActivity.get(id)
    if (!activity || now - activity.lastChange < 300) continue
    activity.lastChange = now
    state.activeTile = activity.name
    send({ type: 'activity', name: activity.name, tileId: id })
  }
})

// Meeting identity -----------------------------------------------------------------------------

let lastMeeting = ''
function watchMeeting() {
  const code = location.pathname.match(/[a-z]{3}-[a-z]{4}-[a-z]{3}/)?.[0] || ''
  const title = document.title
  const key = `${code}|${title}`
  if (code && key !== lastMeeting) {
    lastMeeting = key
    send({ type: 'meeting', code, title })
  }
}

// Debug panel ---------------------------------------------------------------------------------

function structure(element, depth = 0) {
  if (!element || depth > 6) return null
  const attributes = {}
  for (const attribute of element.attributes) {
    if (/^(role|aria-|data-|jsname|class)/.test(attribute.name)) {
      attributes[attribute.name] = attribute.name.startsWith('aria-label')
        ? attribute.value.slice(0, 40)
        : attribute.value.slice(0, 80)
    }
  }
  return {
    tag: element.tagName.toLowerCase(),
    attributes,
    textLength: (element.innerText || '').length,
    children: [...element.children].slice(0, 6).map((child) => structure(child, depth + 1))
  }
}

const panel = document.createElement('div')
panel.style.cssText =
  'position:fixed;left:12px;bottom:84px;z-index:2147483647;width:300px;padding:10px 12px;' +
  'border-radius:12px;background:rgba(28,28,30,.92);color:#f2f2f7;font:12px/1.4 system-ui;' +
  'box-shadow:0 4px 16px rgba(0,0,0,.3);white-space:pre-wrap'
const output = document.createElement('div')
const copyButton = document.createElement('button')
copyButton.textContent = 'Copy DOM sample'
const hideButton = document.createElement('button')
hideButton.textContent = 'Hide'
for (const button of [copyButton, hideButton]) {
  button.style.cssText = 'margin:8px 6px 0 0;font:12px system-ui;padding:2px 8px;border-radius:6px'
}
copyButton.onclick = async () => {
  const sample = {
    captionRegion: structure(findCaptionRegion()),
    firstTile: structure(document.querySelector('[data-participant-id]')),
    regions: [...document.querySelectorAll('[role="region"], [aria-live]')].map((element) => ({
      role: element.getAttribute('role'),
      ariaLabel: (element.getAttribute('aria-label') || '').slice(0, 40),
      ariaLive: element.getAttribute('aria-live')
    }))
  }
  await navigator.clipboard.writeText(JSON.stringify(sample, null, 1))
  copyButton.textContent = 'Copied'
}
hideButton.onclick = () => panel.remove()
panel.append(output, copyButton, hideButton)

function render() {
  const host = state.hostOk === null ? '…' : state.hostOk ? 'connected' : `NOT connected: ${state.hostError}`
  output.textContent = [
    'Meeting Copilot · Meet connector (PROTOTYPE)',
    `App: ${host}`,
    `Captions: ${state.captionsFound ? 'reading' : 'not found (turn on CC)'}`,
    `Speaking (captions): ${state.captionSpeaker || '-'}`,
    `Busy tile: ${state.activeTile || '-'}`,
    `Participants: ${state.participants.join(', ') || '-'}`,
    `Last caption: ${state.lastCaption || '-'}`,
    `Events sent: ${state.sent}`
  ].join('\n')
}

// Main loop: the observers do the work; one light pass every 500 ms finds new regions and tiles.
let observedRegion = null
let captionObserver = null
const observedTiles = new WeakSet()

function tick() {
  watchMeeting()
  const region = findCaptionRegion()
  state.captionsFound = Boolean(region)
  if (region && region !== observedRegion) {
    captionObserver?.disconnect()
    observedRegion = region
    captionObserver = new MutationObserver(() => readCaptions(region))
    captionObserver.observe(region, { childList: true, subtree: true, characterData: true })
    readCaptions(region)
  }
  watchTiles()
  for (const tile of document.querySelectorAll('[data-participant-id]')) {
    if (observedTiles.has(tile)) continue
    observedTiles.add(tile)
    tileObserver.observe(tile, { attributes: true, attributeFilter: ['class', 'style'], subtree: true })
  }
  render()
}

document.body.append(panel)
send({ type: 'hello', userAgent: navigator.userAgent })
setInterval(tick, 500)
