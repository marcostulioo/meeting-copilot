// PROTOTYPE (throwaway). Answers: does Electron loopback (Core Audio Tap) deliver real system-audio
// samples alongside the microphone on macOS 26, and what does Electron cost in RSS (idle vs capturing)?
//
// Modes:
//   electron . --idle --duration=20      tray icon only, no windows; prints RSS of all Electron processes
//   electron . --capture --duration=20   hidden capture renderer; prints per-Channel state every second
// Extra flags: --video (grant a screen source alongside loopback audio), --out=<dir> (write 16 kHz WAVs + report.json)
const { app, BrowserWindow, Tray, nativeImage, session, desktopCapturer, ipcMain, systemPreferences } = require('electron');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const arg = (name, def) => {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`));
  if (!hit) return def;
  return hit.includes('=') ? hit.split('=').slice(1).join('=') : true;
};
const MODE = arg('idle') ? 'idle' : 'capture';
const DURATION_S = Number(arg('duration', 20));
// Chromium rejects a loopback-only grant ("Video was requested, but no video stream was provided"), so a video
// source is mandatory. 'frame' grants the requesting (hidden) frame itself: no Screen Recording permission needed.
// 'screen' grants a desktopCapturer screen source, which needs Screen Recording. 'none' reproduces the rejection.
const VIDEO = String(arg('video', 'frame'));
const WITH_VIDEO = VIDEO;
const OUT_DIR = arg('out', path.join(__dirname, '..', 'out', `${MODE}-${Date.now()}`));
const t0 = Date.now();
if (arg('no-gpu')) app.disableHardwareAcceleration(); // idle-memory experiment
const log = (event, data = {}) => console.log(JSON.stringify({ t: +((Date.now() - t0) / 1000).toFixed(1), event, ...data }));

// ---------- memory: sum `ps -o rss` over every Electron process (main, GPU, utility/audio, renderers) ----------
function electronRss() {
  const metrics = app.getAppMetrics();
  const pids = metrics.map((m) => m.pid);
  const out = execFileSync('ps', ['-o', 'pid=,rss=', '-p', pids.join(',')], { encoding: 'utf8' });
  const rssByPid = Object.fromEntries(out.trim().split('\n').map((l) => l.trim().split(/\s+/).map(Number)));
  const perProcess = metrics.map((m) => ({ pid: m.pid, type: m.type, name: m.name || m.serviceName || '', rssMB: +((rssByPid[m.pid] || 0) / 1024).toFixed(1) }));
  const totalMB = +perProcess.reduce((s, p) => s + p.rssMB, 0).toFixed(1);
  // phys_footprint (what Activity Monitor shows as "Memory"); RSS double-counts shared framework pages per process.
  for (const p of process.env.NO_FOOTPRINT ? [] : perProcess) {
    try {
      const m = execFileSync('footprint', ['-p', String(p.pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/Footprint:\s*([\d.]+)\s*(KB|MB|GB)/);
      p.footprintMB = m ? +(Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2]]).toFixed(1) : null;
    } catch { p.footprintMB = null; }
  }
  const footprintMB = +perProcess.reduce((s, p) => s + (p.footprintMB || 0), 0).toFixed(1);
  return { totalMB, footprintMB, perProcess };
}

// ---------- per-Channel state (filled from 16 kHz Int16 frames that arrive in main) ----------
const channels = {};
function channelState(name) {
  return (channels[name] ??= { frames: 0, samples: 0, nonZeroSamples: 0, sumSq: 0, windowSumSq: 0, windowN: 0, rmsPerSecond: [], pcm: [], track: null });
}
function toInt16(data) {
  if (data instanceof Int16Array) return data;
  if (ArrayBuffer.isView(data)) return new Int16Array(data.buffer, data.byteOffset, data.byteLength / 2);
  return new Int16Array(data);
}
function onFrame(name, int16) {
  const c = channelState(name);
  c.frames++;
  c.samples += int16.length;
  for (let i = 0; i < int16.length; i++) {
    const v = int16[i];
    if (v !== 0) c.nonZeroSamples++;
    const f = v / 32768;
    c.sumSq += f * f;
    c.windowSumSq += f * f;
  }
  c.windowN += int16.length;
  c.pcm.push(Buffer.from(int16.buffer, int16.byteOffset, int16.byteLength));
}

function wav16kMono(buffers) {
  const data = Buffer.concat(buffers);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

const memorySamples = [];
function sampleMemory(label) {
  const m = electronRss();
  memorySamples.push({ t: (Date.now() - t0) / 1000, label, ...m });
  log('memory', { label, totalMB: m.totalMB, footprintMB: m.footprintMB, perProcess: m.perProcess.map((p) => `${p.type}${p.name ? `(${p.name})` : ''}:${p.rssMB}`).join(' ') });
}

function finish() {
  const verdict = {};
  for (const [name, c] of Object.entries(channels)) {
    const seconds = c.samples / 16000;
    const rms = c.samples ? Math.sqrt(c.sumSq / c.samples) : 0;
    const realAudio = c.nonZeroSamples > 0 && Math.max(0, ...c.rmsPerSecond) > 0.001;
    verdict[name] = {
      track: c.track,
      framesToMain: c.frames,
      secondsOfPcm16k: +seconds.toFixed(2),
      nonZeroRatio: c.samples ? +(c.nonZeroSamples / c.samples).toFixed(3) : 0,
      overallRms: +rms.toFixed(5),
      peakRmsPerSecond: +Math.max(0, ...c.rmsPerSecond).toFixed(5),
      result: c.track?.readyState === 'ended' ? 'ENDED_TRACK (permission missing?)' : !c.samples ? 'NO_FRAMES' : realAudio ? 'REAL_AUDIO' : 'SILENT (all zero / near zero)',
    };
  }
  if (MODE === 'capture') {
    fs.mkdirSync(OUT_DIR, { recursive: true });
    for (const [name, c] of Object.entries(channels)) if (c.pcm.length) fs.writeFileSync(path.join(OUT_DIR, `${name}.wav`), wav16kMono(c.pcm));
  }
  const memory = {
    peakTotalMB: Math.max(0, ...memorySamples.map((m) => m.totalMB)),
    lastTotalMB: memorySamples.at(-1)?.totalMB,
    lastFootprintMB: memorySamples.at(-1)?.footprintMB,
    last: memorySamples.at(-1)?.perProcess,
  };
  const report = { mode: MODE, withVideo: WITH_VIDEO, electron: process.versions.electron, macos: process.getSystemVersion(), permissions: permissionStatus(), channels: verdict, memory, errors };
  if (MODE === 'capture') fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
  log('report', report);
  app.exit(0);
}

const errors = [];
function permissionStatus() {
  return {
    microphone: systemPreferences.getMediaAccessStatus('microphone'),
    screen: systemPreferences.getMediaAccessStatus('screen'),
  };
}

app.whenReady().then(async () => {
  app.dock?.hide();
  log('start', { mode: MODE, durationS: DURATION_S, electron: process.versions.electron, macos: process.getSystemVersion(), permissions: permissionStatus() });

  // A tray icon is the only UI in both modes (idle == menu bar only).
  const tray = new Tray(nativeImage.createEmpty());
  tray.setTitle('MC');

  setInterval(() => sampleMemory(MODE), 2000);
  setTimeout(finish, DURATION_S * 1000);
  if (MODE === 'idle') return;

  // System audio: grant loopback audio for getDisplayMedia. Optionally also a screen source (--video).
  session.defaultSession.setDisplayMediaRequestHandler(async (request, callback) => {
    log('display-media-request', { videoRequested: request.videoRequested, audioRequested: request.audioRequested });
    try {
      if (VIDEO === 'screen') {
        const sources = await desktopCapturer.getSources({ types: ['screen'] });
        log('screen-sources', { count: sources.length });
        if (!sources.length) throw new Error('desktopCapturer returned no screen sources (Screen Recording permission?)');
        callback({ video: sources[0], audio: 'loopback' });
      } else if (VIDEO === 'frame') {
        callback({ video: request.frame, audio: 'loopback' });
      } else {
        callback({ audio: 'loopback' });
      }
    } catch (e) {
      errors.push(`display handler: ${e?.message ?? e}`);
      log('error', { where: 'display handler', message: e.message });
      callback(null);
    }
  });
  // Prototype: grant every web permission (media, display-capture, ...) and log what was asked.
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb, details) => { log('permission-request', { permission, mediaTypes: details?.mediaTypes }); cb(true); });
  session.defaultSession.setPermissionCheckHandler(() => true);

  // Frames arrive on a MessagePortMain whose other end lives in the AudioWorklet (no renderer relay).
  ipcMain.on('pcm-port', (event, { channel }) => {
    const port = event.ports[0];
    let firstLogged = false;
    port.on('message', ({ data }) => {
      if (!firstLogged) { firstLogged = true; log('first-frame', { channel, type: Object.prototype.toString.call(data), ctor: data?.constructor?.name, byteLength: data?.byteLength, length: data?.length }); }
      onFrame(channel, toInt16(data));
    });
    port.start();
    log('port-connected', { channel });
  });
  ipcMain.on('track', (_e, info) => {
    channelState(info.channel).track = info;
    log('track', info);
  });
  ipcMain.on('renderer-error', (_e, info) => {
    errors.push(`${info.where}: ${info.message}`);
    log('error', info);
  });

  setInterval(() => {
    const snapshot = {};
    for (const [name, c] of Object.entries(channels)) {
      const rms = c.windowN ? Math.sqrt(c.windowSumSq / c.windowN) : 0;
      c.rmsPerSecond.push(rms);
      c.windowSumSq = 0;
      c.windowN = 0;
      snapshot[name] = { readyState: c.track?.readyState, frames: c.frames, rms: +rms.toFixed(4), silentWarning: rms < 0.0005 };
    }
    log('channels', snapshot);
  }, 1000);

  const win = new BrowserWindow({
    show: false,
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  win.webContents.on('console-message', (e) => log('renderer-console', { message: e.message }));
  win.loadFile(path.join(__dirname, 'capture.html'));
});
