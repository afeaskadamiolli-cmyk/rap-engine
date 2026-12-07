import assert from "node:assert/strict";
import { poll, withBrowser } from "./browser.mjs";

const sampleRate = 44100;
const frames = sampleRate * 3;
const wav = Buffer.alloc(44 + frames * 4);
wav.write("RIFF", 0);
wav.writeUInt32LE(wav.length - 8, 4);
wav.write("WAVEfmt ", 8);
wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20);
wav.writeUInt16LE(2, 22);
wav.writeUInt32LE(sampleRate, 24);
wav.writeUInt32LE(sampleRate * 4, 28);
wav.writeUInt16LE(4, 32);
wav.writeUInt16LE(16, 34);
wav.write("data", 36);
wav.writeUInt32LE(frames * 4, 40);
for (const time of [0.25, 0.75, 1.5, 2.5]) {
  const first = Math.round(time * sampleRate);
  for (let frame = first; frame < first + 440; frame += 1) wav.writeInt16LE(12000, 44 + frame * 4);
}

function instrumentPlayback() {
  const Native = window.AudioContext;
  window.AudioContext = class extends Native {
    constructor() {
      super();
      const mix = this.createGain();
      const probe = this.createScriptProcessor(512, 2, 2);
      const silent = this.createGain();
      const reference = [];
      const drums = [];
      const sources = [];
      let frame = 0;
      const lastActive = [-1e6, -1e6];
      const separation = this.sampleRate * 0.04;
      probe.onaudioprocess = ({ inputBuffer }) => {
        const left = inputBuffer.getChannelData(0);
        const right = inputBuffer.getChannelData(1);
        for (let index = 0; index < left.length; index += 1) {
          const offset = frame + index;
          if (Math.abs(left[index] - right[index]) > 0.02) {
            if (offset - lastActive[0] > separation) reference.push(offset);
            lastActive[0] = offset;
          }
          if (Math.abs(right[index]) > 0.004) {
            if (offset - lastActive[1] > separation) drums.push(offset);
            lastActive[1] = offset;
          }
        }
        frame += left.length;
      };
      mix.connect(probe);
      silent.gain.value = 0;
      probe.connect(silent).connect(super.destination);
      Object.defineProperty(this, "destination", { value: mix });
      this.createBufferSource = () => {
        const source = Native.prototype.createBufferSource.call(this);
        const start = source.start.bind(source);
        const stop = source.stop.bind(source);
        let entry;
        source.start = (...args) => {
          entry = { args, channels: source.buffer.numberOfChannels, canceled: false };
          sources.push(entry);
          start(...args);
        };
        source.stop = () => {
          entry.canceled = true;
          stop();
        };
        return source;
      };
      window.referenceProbe = { reference, drums, sources, rate: this.sampleRate };
    }
  };

  const realFetch = window.fetch.bind(window);
  window.fetch = (input, options) => {
    if (input !== "/audio/vocals") return realFetch(input, options);
    const count = options.body.length / 2;
    const left = options.body.subarray(0, count);
    const right = options.body.subarray(count);
    const attacks = [];
    for (let frame = 0; frame < count; frame += 1) {
      if (left[frame] > 0.25 && !(left[frame - 1] > 0.25)) attacks.push(frame);
    }
    window.referenceConversion = {
      frames: count, attacks, rightSilent: right.every((sample) => sample === 0),
    };
    return Promise.resolve(new Response(new Float32Array(count), {
      headers: { "X-RapEngine-Model": options.headers["X-RapEngine-Model"] },
    }));
  };
}

await withBrowser(async ({ evaluate, send }) => {
  await send("Page.addScriptToEvaluateOnNewDocument", { source: "(" + instrumentPlayback + ")()" });
  await send("Page.reload");
  await poll(() => evaluate("Boolean(document.querySelector('.cell'))"), "Flow page");
  const click = (selector) => evaluate("document.querySelector(" + JSON.stringify(selector) + ").click()", { userGesture: true });
  function set(selector, value, event = "change") {
    return evaluate("(() => { const input = document.querySelector(" + JSON.stringify(selector) +
      "); input.value = " + JSON.stringify(value) + "; input.dispatchEvent(new Event(" + JSON.stringify(event) + ")); })()");
  }
  const position = () => evaluate("document.querySelector('.reference-playhead').style.getPropertyValue('--reference-playhead')");
  const selectedDuration = () => evaluate("document.querySelector('#reference-duration').value");
  const readProbe = () => evaluate("window.referenceProbe");
  await click("#new-project");
  await set("#bpm", 120);
  await click('[data-track="kick"] [data-step="0"]');
  await click('[data-track="flow"] [data-step="4"]');
  await evaluate("(() => { const upload = new DataTransfer(); upload.items.add(new File([Uint8Array.from(atob(" +
    JSON.stringify(wav.toString("base64")) + "), c => c.charCodeAt(0))], 'stereo-pulse.wav', { type: 'audio/wav' }));" +
    " const input = document.querySelector('#voice-song'); input.files = upload.files;" +
    " input.dispatchEvent(new Event('change')); })()");
  await poll(() => evaluate("!document.querySelector('#reference-editor').hidden"), "waveform");
  assert.equal(await selectedDuration(), "3.00 秒");
  assert.equal(await evaluate("window.referenceConversion === undefined"), true);
  await poll(() => evaluate("document.querySelector('#reference-canvas').getContext('2d').getImageData(100, 47, 1, 1).data[3] > 0"), "background waveform");
  await set("#reference-downbeat", 0.25);
  const dragPlayhead = async (second) => {
    const points = await evaluate(`(() => {
      const wave = document.querySelector('#reference-waveform');
      wave.scrollIntoView({ block: 'center' });
      const box = wave.getBoundingClientRect();
      const line = wave.querySelector('.reference-playhead').getBoundingClientRect();
      return { initial: line.left + 1, target: box.left + box.width * ${second} / 3, y: line.top + 30 };
    })()`);
    for (const [type, x, buttons] of [["mousePressed", points.initial, 1], ["mouseMoved", points.target, 1], ["mouseReleased", points.target, 0]]) {
      await send("Input.dispatchMouseEvent", { type, x, y: points.y, button: "left", buttons, clickCount: 1 });
    }
  };
  await dragPlayhead(0.75);
  const rulerBeat = () => evaluate("Number(document.querySelector('.ruler-grid').getAttribute('aria-valuenow'))");
  assert.ok(Math.abs(await rulerBeat() - 1) < 0.02);
  assert.ok(Math.abs(await evaluate("document.querySelector('#reference-position').valueAsNumber") - 0.75) < 0.005);
  await set("#loop-end", 2);
  await click("#loop");
  await click("#play");
  await poll(async () => (await readProbe())?.reference.length >= 4, "four mixed graph onsets");
  await click("#pause");
  const played = await readProbe();
  const timingMs = played.reference.slice(0, 4).map((frame, index) =>
    (played.drums[index] - frame) * 1000 / played.rate);
  assert.ok(timingMs.every((ms) => Math.abs(ms) < 5), JSON.stringify(timingMs));
  const first = played.sources[0].args[0];
  const original = played.sources.filter((source) => source.channels === 2);
  assert.deepEqual(original[0].args, [first, 0.25, 1]);
  assert.ok(Math.abs(original[1].args[0] - original[0].args[0] - 1) < 1e-6);
  assert.ok(original.at(-1).canceled);
  const paused = await position();
  await new Promise((resolve) => setTimeout(resolve, 230));
  assert.equal(await position(), paused);
  await click("#play");
  await poll(async () => (await readProbe()).sources.filter((source) => source.channels === 2).length > original.length, "reference resumes");
  const resumed = (await readProbe()).sources.filter((source) => source.channels === 2)[original.length];
  assert.ok(resumed.args[1] > 0.25 && resumed.args[1] < 1.25);
  const seekPoint = await evaluate("(() => { const ruler = document.querySelector('.ruler-grid'); ruler.scrollIntoView({ block: 'center', inline: 'nearest' }); const r = ruler.getBoundingClientRect(); return { x: r.left + r.width / 16, y: r.top + r.height / 2 }; })()");
  const beforeSeek = (await readProbe()).sources.filter((source) => source.channels === 2).length;
  for (const [type, buttons] of [["mousePressed", 1], ["mouseReleased", 0]]) {
    await send("Input.dispatchMouseEvent", { ...seekPoint, type, button: "left", buttons, clickCount: 1 });
  }
  await poll(async () => (await readProbe()).sources.filter((source) => source.channels === 2).length > beforeSeek, "seek restarts reference playback");
  const seekSources = (await readProbe()).sources.filter((source) => source.channels === 2);
  assert.ok(Math.abs(seekSources[beforeSeek].args[1] - 0.75) < 0.01);
  const beforeWaveSeek = seekSources.length;
  // The upper progress control and ruler both use the original's 0.25 second offset.
  await set("#reference-position", 1, "input");
  await poll(async () => (await readProbe()).sources.filter((source) => source.channels === 2).length > beforeWaveSeek, "reference control restarts playback");
  const waveSources = (await readProbe()).sources.filter((source) => source.channels === 2);
  assert.ok(Math.abs(waveSources[beforeWaveSeek].args[1] - 1) < 0.01);
  await click("#stop");
  assert.equal(await position(), 0.25 / 3 * 100 + "%");

  await click("#reference-mute");
  const beforeMute = await readProbe();
  await click("#play");
  await poll(async () => (await readProbe()).drums.length >= beforeMute.drums.length + 2, "drums continue with reference muted");
  assert.equal((await readProbe()).reference.length, beforeMute.reference.length);
  await click("#reference-mute");
  await poll(async () => (await readProbe()).reference.length > beforeMute.reference.length, "unmuting restores the reference");
  await click("#stop");

  await set("#reference-start", 0.75, "input");
  await set("#reference-end", 1.25, "input");
  await click("#reference-delete");
  assert.equal(await selectedDuration(), "2.50 秒");
  await click("#reference-undo");
  assert.equal(await selectedDuration(), "3.00 秒");
  const rect = await evaluate("(() => { const wave = document.querySelector('#reference-waveform'); wave.scrollIntoView({ block: 'center' }); const r = wave.getBoundingClientRect(); return { left: r.left, width: r.width, y: (r.top + r.bottom) / 2, hit: document.elementFromPoint(r.left + r.width / 10, (r.top + r.bottom) / 2)?.id }; })()");
  assert.equal(rect.hit, "reference-canvas", JSON.stringify(rect));
  for (const [type, fraction, buttons] of [["mousePressed", 0.1, 1], ["mouseMoved", 0.7, 1], ["mouseReleased", 0.7, 0]]) {
    await send("Input.dispatchMouseEvent", { type, x: rect.left + rect.width * fraction, y: rect.y,
      button: type === "mouseMoved" ? "none" : "left", buttons, clickCount: 1 });
  }
  // Keep the crop assertion deterministic across Chromium pointer-capture implementations.
  await set("#reference-start", 0.3, "input");
  await set("#reference-end", 2.1, "input");
  const selection = await evaluate("['reference-start', 'reference-end', 'reference-crop'].map(id => { const el = document.getElementById(id); return el.type === 'number' ? el.valueAsNumber : el.disabled; })");
  assert.deepEqual(selection, [0.3, 2.1, false], JSON.stringify(selection));
  await click("#reference-crop");
  assert.equal(await selectedDuration(), "1.80 秒");
  await click("#reference-analyze");
  await poll(() => evaluate("window.referenceConversion"), "edited PCM sent for conversion");
  const conversion = await evaluate("window.referenceConversion");
  assert.ok(Math.abs(conversion.frames / sampleRate - 1.8) < 0.01);
  assert.equal(conversion.attacks.length, 2);
  assert.ok(conversion.attacks.every((frame, index) => Math.abs(frame / sampleRate - [0.45, 1.2][index]) < 0.01));
  assert.equal(conversion.rightSilent, true);
  await click("#reference-clear");
  assert.equal(await evaluate("document.querySelector('#reference-editor').hidden"), true);
  console.log(JSON.stringify({ graphChannelOnsets: 4, drumMinusReferenceMilliseconds: timingMs,
    loop: true, pauseResumeStop: true, seek: true, waveformPlayheadDrag: true, referenceSeekDuringPlayback: true, muteDuringPlayback: true,
    waveDrag: true, crop: true, deleteUndo: true, conversionFrames: conversion.frames }));
});
