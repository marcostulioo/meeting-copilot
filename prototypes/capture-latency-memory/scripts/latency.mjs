// PROTOTYPE (throwaway). Measures whisper-server: cold start, RSS idle/peak, per-chunk latency
// (single Channel and two Channels at once) and the full-file (Final Transcript) pass, per model.
//
//   node scripts/latency.mjs [--models=ggml-large-v3-turbo.bin,ggml-small.bin] [--chunks=2,5,10] [--clip=out/clip-ptbr.wav]
// Writes out/latency-<timestamp>.json and prints a summary table.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.join(here, '..');
const arg = (name, def) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? def;
const MODELS_DIR = process.env.MODELS_DIR ?? path.join(os.homedir(), 'Library/Application Support/Meeting Copilot/models');
const MODELS = arg('models', 'ggml-large-v3-turbo.bin,ggml-large-v3-turbo-q5_0.bin,ggml-small.bin').split(',');
const CHUNKS = arg('chunks', '2,5,10').split(',').map(Number);
const CLIP = path.resolve(root, arg('clip', 'out/clip-ptbr.wav'));
const MAX_CHUNKS = Number(arg('max-chunks', 12)); // per size, to keep runs short
const PORT = Number(arg('port', 8178));
const VAD = path.join(MODELS_DIR, 'ggml-silero-v6.2.0.bin');
const REFERENCE = fs.readFileSync(path.join(root, 'fixtures/clip-ptbr.txt'), 'utf8');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rssMB = (pid) => { try { return +(Number(execFileSync('ps', ['-o', 'rss=', '-p', String(pid)], { encoding: 'utf8' }).trim()) / 1024).toFixed(1); } catch { return 0; } };

// phys_footprint (Activity Monitor "Memory"); includes Metal/IOAccelerator buffers that RSS may not show.
const footprintMB = (pid) => { try { const m = execFileSync('footprint', ['-p', String(pid)], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).match(/Footprint:\s*([\d.]+)\s*(KB|MB|GB)/); return m ? +(Number(m[1]) * { KB: 1 / 1024, MB: 1, GB: 1024 }[m[2]]).toFixed(1) : null; } catch { return null; } };

// --- WAV helpers (input is 16 kHz mono Int16 from afconvert; find the data chunk instead of assuming 44 bytes)
function readPcm(file) {
  const b = fs.readFileSync(file);
  let o = 12;
  while (o < b.length) { const id = b.toString('ascii', o, o + 4); const size = b.readUInt32LE(o + 4); if (id === 'data') return b.subarray(o + 8, o + 8 + size); o += 8 + size + (size % 2); }
  throw new Error('no data chunk');
}
function wav(pcm) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVE', 8); h.write('fmt ', 12); h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(16000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}

// --- crude WER (normalized, word-level Levenshtein), only to sanity-check quality between models
const norm = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);
function wer(ref, hyp) {
  const r = norm(ref), h = norm(hyp);
  let prev = Array.from({ length: h.length + 1 }, (_, j) => j);
  for (let i = 1; i <= r.length; i++) {
    const cur = [i];
    for (let j = 1; j <= h.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (r[i - 1] === h[j - 1] ? 0 : 1));
    prev = cur;
  }
  return +(prev[h.length] / r.length).toFixed(3);
}

async function infer(pcm) {
  const form = new FormData();
  form.append('file', new Blob([wav(pcm)], { type: 'audio/wav' }), 'chunk.wav');
  form.append('temperature', '0.0');
  form.append('response_format', 'json');
  const t = performance.now();
  const res = await fetch(`http://127.0.0.1:${PORT}/inference`, { method: 'POST', body: form });
  const body = await res.json();
  return { ms: Math.round(performance.now() - t), text: (body.text ?? JSON.stringify(body)).trim() };
}

// Sample a pid's RSS every 100 ms while fn runs; return fn's result plus the peak.
async function withPeakRss(pid, fn) {
  let peak = rssMB(pid);
  const timer = setInterval(() => { peak = Math.max(peak, rssMB(pid)); }, 100);
  try { const result = await fn(); return { result, peakMB: Math.max(peak, rssMB(pid)) }; } finally { clearInterval(timer); }
}

async function startServer(model) {
  const args = ['-m', path.join(MODELS_DIR, model), '-l', 'auto', '--vad', '-vm', VAD, '--port', String(PORT), '-t', '4'];
  const t = performance.now();
  const proc = spawn('/opt/homebrew/bin/whisper-server', args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let logTail = '';
  const keep = (d) => { logTail = (logTail + d).slice(-4000); };
  proc.stdout.on('data', keep); proc.stderr.on('data', keep);
  for (;;) {
    if (proc.exitCode !== null) throw new Error(`whisper-server exited: ${logTail}`);
    try { const r = await fetch(`http://127.0.0.1:${PORT}/`); if (r.ok) break; } catch {}
    await sleep(50);
  }
  return { proc, coldStartMs: Math.round(performance.now() - t) };
}

async function stopServer(proc) {
  proc.kill('SIGTERM');
  await new Promise((r) => proc.once('exit', r));
}

const pcm = readPcm(CLIP);
const clipSeconds = pcm.length / 32000;
const results = { date: new Date().toISOString(), host: `${os.cpus()[0].model}, ${Math.round(os.totalmem() / 2 ** 30)} GB`, clip: path.basename(CLIP), clipSeconds, models: [] };
console.log(`clip ${clipSeconds.toFixed(1)} s; models ${MODELS.join(', ')}; chunks ${CHUNKS.join(', ')} s`);

for (const model of MODELS) {
  if (!fs.existsSync(path.join(MODELS_DIR, model))) { console.log(`skip ${model}: not downloaded`); continue; }
  const r = { model, chunks: {} };
  const { proc, coldStartMs } = await startServer(model);
  r.coldStartMs = coldStartMs;
  await sleep(1000);
  r.idleRssMB = rssMB(proc.pid);
  r.idleFootprintMB = footprintMB(proc.pid);
  console.log(`\n== ${model}: cold start ${coldStartMs} ms, idle RSS ${r.idleRssMB} MB, footprint ${r.idleFootprintMB} MB`);

  // The first request pays one-off warm-up costs; measure it separately.
  const first = await infer(pcm.subarray(0, 5 * 32000));
  r.firstRequestMs = first.ms;
  r.afterFirstRssMB = rssMB(proc.pid);
  console.log(`first request (5 s) ${first.ms} ms, RSS after ${r.afterFirstRssMB} MB`);

  let peak = r.afterFirstRssMB;
  for (const size of CHUNKS) {
    const bytes = size * 32000;
    const single = [];
    const dual = [];
    const texts = [];
    const n = Math.min(MAX_CHUNKS, Math.floor(pcm.length / bytes));
    const run = await withPeakRss(proc.pid, async () => {
      for (let i = 0; i < n; i++) {
        const chunk = pcm.subarray(i * bytes, (i + 1) * bytes);
        const s = await infer(chunk);
        single.push(s.ms); texts.push(s.text);
        // Two Channels finishing a chunk at the same moment: both requests in flight together.
        const t = performance.now();
        await Promise.all([infer(chunk), infer(chunk)]);
        dual.push(Math.round(performance.now() - t));
      }
    });
    peak = Math.max(peak, run.peakMB);
    const stats = (a) => ({ n: a.length, medianMs: [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)], maxMs: Math.max(...a), meanMs: Math.round(a.reduce((s, x) => s + x, 0) / a.length) });
    const covered = REFERENCE.split(/\s+/).slice(0, Math.round((n * size / clipSeconds) * norm(REFERENCE).length)).join(' ');
    r.chunks[size] = { single: stats(single), bothChannels: stats(dual), rtfSingle: +(stats(single).meanMs / 1000 / size).toFixed(3), werApprox: wer(covered, texts.join(' ')), sampleText: texts.slice(0, 3) };
    console.log(`${size}s chunks x${n}: single median ${r.chunks[size].single.medianMs} ms (max ${r.chunks[size].single.maxMs}), both Channels median ${r.chunks[size].bothChannels.medianMs} ms, RTF ${r.chunks[size].rtfSingle}, WER~${r.chunks[size].werApprox}`);
  }

  const full = await withPeakRss(proc.pid, () => infer(pcm));
  peak = Math.max(peak, full.peakMB);
  r.fullFile = { seconds: +clipSeconds.toFixed(1), ms: full.result.ms, rtf: +(full.result.ms / 1000 / clipSeconds).toFixed(3), wer: wer(REFERENCE, full.result.text), text: full.result.text };
  r.peakRssMB = peak;
  r.afterFullFootprintMB = footprintMB(proc.pid);
  console.log(`full file ${clipSeconds.toFixed(0)} s: ${full.result.ms} ms (RTF ${r.fullFile.rtf}), WER ${r.fullFile.wer}; peak RSS ${peak} MB, footprint after ${r.afterFullFootprintMB} MB`);
  await stopServer(proc);
  results.models.push(r);
}

// Cold start again for the first model, now that the Metal shader cache is warm.
if (fs.existsSync(path.join(MODELS_DIR, MODELS[0]))) {
  const { proc, coldStartMs } = await startServer(MODELS[0]);
  results.warmCacheColdStartMs = { model: MODELS[0], ms: coldStartMs };
  console.log(`\nrestart ${MODELS[0]}: ${coldStartMs} ms`);
  await stopServer(proc);
}

fs.mkdirSync(path.join(root, 'out'), { recursive: true });
const outFile = path.join(root, 'out', `latency-${Date.now()}.json`);
fs.writeFileSync(outFile, JSON.stringify(results, null, 2));
console.log(`\nwrote ${outFile}`);
