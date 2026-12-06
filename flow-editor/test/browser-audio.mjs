import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { withBrowser } from "./browser.mjs";

const long = process.argv.includes("--long");
const artifacts = process.argv[2] === "--long" ? undefined : process.argv[2];
const seconds = long ? 300 : 4;

function wav(samples, sampleRate) {
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + samples.length * 2, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(samples.length * 2, 40);
  const content = Buffer.alloc(samples.length * 2);
  samples.forEach((sample, index) => content.writeInt16LE(
    Math.round(32767 * Math.max(-1, Math.min(1, sample))), index * 2,
  ));
  return Buffer.concat([header, content]);
}

const result = await withBrowser(async ({ evaluate }) => {
  await evaluate(`(() => {
  const progress = window.__flowAudioRun = {};
  void (async () => {
    const { createDrumPlayer, createTransport, playbackPlan } = await import('/src/transport.mjs');
    const project = {
      schema_version: 1, bpm: 120, time_signature: [4, 4], bars: 1,
      tracks: [
        { id: "kick", instrument: "kick", events: [
          { id: "k1", start_beat: 0, duration_beats: 0.25, velocity: 120 },
          { id: "k2", start_beat: 2, duration_beats: 0.25, velocity: 60 },
        ] },
        { id: "flow", instrument: "hi_hat", events: [
          { id: "f1", start_beat: 1, duration_beats: 0.25, velocity: 120 },
          { id: "f2", start_beat: 3, duration_beats: 0.25, velocity: 60 },
        ] },
      ],
    };
    const range = { start: 0, end: 4, loop: true };
    const context = new AudioContext();
    await context.resume();
    const duration = ${seconds};
    await context.audioWorklet.addModule('/test/audio-probe.mjs');
    const probe = new AudioWorkletNode(context, 'flow-audio-probe', {
      channelCount: 1, outputChannelCount: [1], processorOptions: {
        captureFrames: ${long ? 0 : "Math.ceil(context.sampleRate * 4.5)"},
      },
    });
    const gate = context.createGain();
    const silent = context.createGain();
    silent.gain.value = 0;
    gate.connect(probe);
    probe.connect(silent);
    silent.connect(context.destination);
    const monitor = context.createMediaStreamDestination();
    probe.connect(monitor);
    const recorder = new MediaRecorder(monitor.stream);
    recorder.start(1000);
    const scheduled = [];
    const missed = [];
    const transport = createTransport(context, {
      output: gate,
      onScheduled: (event) => scheduled.push(event),
      onMiss: (event) => missed.push(event),
    });
    transport.play(project, range);
    const first = scheduled[0].intended;
    const end = first + duration;
    progress.time = () => context.currentTime - first;
    gate.gain.setValueAtTime(0, end);
    await new Promise((done) => {
      const timer = setInterval(() => {
        if (context.currentTime < end + 0.12) return;
        clearInterval(timer);
        done();
      }, 30);
    });
    transport.stop();
    recorder.stop();
    const observed = await new Promise((done) => {
      probe.port.onmessage = ({ data }) => done(data);
      probe.port.postMessage('results');
    });
    const sampleRate = context.sampleRate;
    const hits = observed.hits.filter((hit) => hit.frame / sampleRate < end);
    const starts = scheduled.filter((event) => event.intended < end - 0.00001);
    const liveSamples = observed.samples.slice(
      Math.ceil(first * sampleRate) - observed.firstFrame, Math.ceil(end * sampleRate) - observed.firstFrame,
    );
    await context.close();
    let offlineSamples = [];
    if (!${long}) {
      const offline = new OfflineAudioContext(1, sampleRate * 2, sampleRate);
      const play = createDrumPlayer(offline, offline.destination);
      for (const event of playbackPlan(project, range).events) play(event, event.second);
      offlineSamples = Array.from((await offline.startRendering()).getChannelData(0));
    }
    progress.result = { first, hits, starts, missed, sampleRate, liveSamples, offlineSamples, userAgent: navigator.userAgent };
  })().catch((error) => { progress.error = error.stack || error.message; });
  })()`, { userGesture: true });
  const timeout = Date.now() + (seconds + 75) * 1000;
  let nextProgress = 30;
  while (Date.now() < timeout) {
    const status = await evaluate(`({
      ready: !!window.__flowAudioRun.result, error: window.__flowAudioRun.error,
      elapsed: window.__flowAudioRun.time?.(),
    })`);
    if (status.error) throw new Error(status.error);
    if (status.ready) return evaluate("window.__flowAudioRun.result");
    if (long && status.elapsed >= nextProgress) {
      console.log("AudioContext elapsed: " + status.elapsed.toFixed(1) + " s");
      nextProgress += 30;
    }
    await delay(long ? 2500 : 250);
  }
  throw new Error("Chrome audio did not complete the " + seconds + "-second rendering.");
}, ["--disable-background-timer-throttling", "--disable-renderer-backgrounding"]);

const { first, hits, starts, missed, sampleRate, liveSamples, offlineSamples, userAgent } = result;
const expected = seconds * 2;
assert.equal(starts.length, expected);
assert.equal(hits.length, expected);
assert.equal(missed.length, 0);
assert.equal(new Set(starts.map((entry) => entry.cycle + "/" + entry.id)).size, expected);
const errors = hits.map((hit, index) => 1000 * (hit.frame / sampleRate - first - index * 0.5));
assert.ok(errors.every((error) => error >= -0.1 && error <= 15));
assert.ok(hits[0].peak > hits[2].peak * 1.85);
assert.ok(hits[1].peak > hits[3].peak * 1.85);
const sorted = [...errors].sort((a, b) => a - b);
const report = {
  userAgent, durationSeconds: seconds, sampleRate, expected, scheduled: starts.length,
  graphOnsets: hits.length, misses: missed.length, duplicateScheduleEntries: 0,
  timingP95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
  graphDrift60sMs: long ? errors[120] - errors[0] : null,
  accentPeakRatios: { kick: hits[0].peak / hits[2].peak, hiHat: hits[1].peak / hits[3].peak },
};
if (!long) {
  assert.equal(liveSamples.length, sampleRate * 4);
  assert.ok(liveSamples.some((sample) => Math.abs(sample) > 0.1));
  assert.ok(offlineSamples.some((sample) => Math.abs(sample) > 0.1));
}
if (artifacts) {
  await mkdir(artifacts, { recursive: true });
  await writeFile(join(artifacts, long ? "f2-loop-5min.json" : "f2-audio.json"), JSON.stringify(report, null, 2) + "\n");
  if (!long) {
    await writeFile(join(artifacts, "f2-preview-realtime.wav"), wav(liveSamples, sampleRate));
    await writeFile(join(artifacts, "f2-preview-offline.wav"), wav(offlineSamples, sampleRate));
  }
}
console.log(JSON.stringify(report, null, 2));
