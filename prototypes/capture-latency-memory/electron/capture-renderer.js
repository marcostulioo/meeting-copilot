// PROTOTYPE (throwaway). Hidden capture renderer: opens the microphone and loopback system audio,
// runs one AudioWorklet per Channel (downmix + resample to 16 kHz mono Int16) and hands each worklet
// a MessagePort whose other end lives in the main process.
const { ipcRenderer } = require('electron');

const report = (where, e) => ipcRenderer.send('renderer-error', { where, message: String(e?.message || e) });

function describeTrack(channel, track) {
  const s = track.getSettings();
  return { channel, kind: track.kind, label: track.label, readyState: track.readyState, muted: track.muted, enabled: track.enabled, sampleRate: s.sampleRate, channelCount: s.channelCount };
}

function watchTrack(channel, track) {
  const send = (why) => ipcRenderer.send('track', { ...describeTrack(channel, track), why });
  send('initial');
  track.addEventListener('ended', () => send('ended'));
  track.addEventListener('mute', () => send('mute'));
  track.addEventListener('unmute', () => send('unmute'));
}

async function wire(ctx, channel, stream) {
  const [track] = stream.getAudioTracks();
  if (!track) return report(channel, 'no audio track in stream');
  watchTrack(channel, track);
  const source = ctx.createMediaStreamSource(new MediaStream([track]));
  const node = new AudioWorkletNode(ctx, 'pcm16k', { numberOfOutputs: 1, outputChannelCount: [1] });
  const { port1, port2 } = new MessageChannel();
  node.port.postMessage({ port: port1 }, [port1]); // worklet -> main directly
  ipcRenderer.postMessage('pcm-port', { channel }, [port2]);
  const mute = ctx.createGain();
  mute.gain.value = 0; // keep the node pulled by the graph without playing anything back
  source.connect(node).connect(mute).connect(ctx.destination);
}

(async () => {
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule('pcm16k-worklet.js');
  await ctx.resume();
  console.log(`AudioContext sampleRate=${ctx.sampleRate} state=${ctx.state}`);

  // Open both Channels in parallel so one stuck permission/device cannot block the other; flag calls still pending.
  const pending = (name, promise) => {
    const timer = setTimeout(() => report(name, 'still pending after 5 s (waiting on a macOS permission prompt?)'), 5000);
    return promise.finally(() => clearTimeout(timer));
  };
  console.log('devices: ' + JSON.stringify((await navigator.mediaDevices.enumerateDevices()).map((d) => `${d.kind}:${d.label || '(no label)'}`)));
  await Promise.all([
    pending('microphone getUserMedia', navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }))
      .then((mic) => wire(ctx, 'microphone', mic))
      .catch((e) => report('microphone getUserMedia', e)),
    // getDisplayMedia requires video:true; the handler in main decides which video source is granted.
    pending('system getDisplayMedia', navigator.mediaDevices.getDisplayMedia({ audio: true, video: true }))
      .then((sys) => {
        sys.getVideoTracks().forEach((t) => { console.log(`dropping video track ${t.label}`); t.stop(); });
        return wire(ctx, 'system', sys);
      })
      .catch((e) => report('system getDisplayMedia', e)),
  ]);
})().catch((e) => report('renderer', e));
