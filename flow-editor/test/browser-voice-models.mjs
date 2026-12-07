import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { withBrowser, poll } from "./browser.mjs";

if (!process.argv[2]) throw new Error("请传入 10 秒的人声和伴奏测试 WAV 的路径。");
const wav = await readFile(process.argv[2]);
const model = process.argv[3] ?? "scnet-large";
const starts = [0.5, 1, 1.5, 2, 4, 4.5, 8.5, 9];

let noiseState = 7;
const noise = Float32Array.from({ length: 48000 * 2 }, (_, index) => {
  noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
  return 0.025 * Math.sin(index / 80) + 0.02 * (noiseState / 2 ** 32 - 0.5);
});

await withBrowser(async ({ evaluate, send }) => {
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    const NativeAudio = window.AudioContext;
    window.AudioContext = class extends NativeAudio {
      constructor() {
        super();
        const hatStarts = window.hatStarts = [];
        this.createBufferSource = () => {
          const source = NativeAudio.prototype.createBufferSource.call(this);
          const start = source.start.bind(source);
          source.start = (...args) => {
            if (Math.abs(source.buffer.duration - 0.044) < 0.001) hatStarts.push(args[0]);
            start(...args);
          };
          return source;
        };
      }
    };
  ` });
  await send("Page.reload");
  await poll(() => evaluate("Boolean(document.querySelector('.cell'))"), "Flow editor");
  const noiseResult = await evaluate("(async () => {" +
    "const { monoBuffer, processLocally } = await import('/src/voice-audio.mjs');" +
    "const { detectVoiceAttacks } = await import('/src/voice-flow.mjs');" +
    "const bytes = Uint8Array.from(atob(" + JSON.stringify(Buffer.from(noise.buffer).toString("base64")) + "), c => c.charCodeAt(0));" +
    "const pcm = new Float32Array(bytes.buffer);" +
    "const output = await processLocally('denoise', [pcm]);" +
    "return { prior: detectVoiceAttacks(monoBuffer(pcm, 48000), false).length," +
    "after: detectVoiceAttacks(monoBuffer(output, 48000), true).length };" +
    "})()", { timeout: 30000 });
  assert.equal(noiseResult.after, 0);
  await evaluate("document.querySelector('#bpm').value = 120; document.querySelector('#bpm').dispatchEvent(new Event('change'));");
  await evaluate("(() => {" +
    "const bytes = Uint8Array.from(atob(" + JSON.stringify(wav.toString("base64")) + "), c => c.charCodeAt(0));" +
    "const transfer = new DataTransfer();" +
    "transfer.items.add(new File([bytes], 'voice-and-bass.wav', {type: 'audio/wav'}));" +
    "const input = document.querySelector('#voice-song'); input.files = transfer.files;" +
    "input.dispatchEvent(new Event('change'));" +
    "})()");
  await poll(() => evaluate("!document.querySelector('#reference-editor').hidden"), "original song waveform");
  assert.equal(await evaluate("document.querySelector('#voice-stem-controls').hidden"), true);
  if (process.argv[3]) {
    await evaluate("document.querySelector('#reference-model').value = " + JSON.stringify(model));
  } else {
    assert.equal(await evaluate("document.querySelector('#reference-model').value"), model);
  }
  await evaluate("document.querySelector('#reference-analyze').click()");
  await poll(async () => {
    const feedback = await evaluate("document.querySelector('#voice-status').textContent");
    if (await evaluate("document.querySelector('#voice-status').dataset.error === 'true'")) throw new Error(feedback);
    return evaluate("!document.querySelector('#voice-apply').disabled");
  }, "SCNet song analysis", 45_000);
  assert.equal(await evaluate("document.querySelector('#voice-stem-controls').hidden"), false);
  assert.equal(await evaluate("document.querySelector('#voice-snap').checked"), false);
  const previewHits = await evaluate(`Array.from(document.querySelectorAll('.voice-hit-count'), element =>
    Number(element.textContent.match(/\\d+/)[0])).reduce((sum, hits) => sum + hits, 0)`);
  assert.equal(previewHits, starts.length);
  await evaluate("document.querySelector('#voice-apply').click()");
  const project = await evaluate("JSON.parse(localStorage.getItem('rapengine.flow.project.v1'))");
  const events = project.tracks.find(({ id }) => id === "flow").events;
  assert.equal(project.bars, 5);
  assert.equal(events.length, starts.length);
  const errors = events.map(({ start_beat }, index) => Math.abs(start_beat / 2 - starts[index]));
  assert.ok(errors.every((seconds) => seconds < 0.02), JSON.stringify(errors));
  assert.ok(events.some((event) => event.start_beat >= 16), "whole song extends past the original project");
  await evaluate("document.querySelector('#play').click()", { userGesture: true });
  await poll(() => evaluate("window.hatStarts?.length >= 8"), "one scheduled Hi-hat per onset", 15_000);
  assert.equal(await evaluate("window.hatStarts.length"), starts.length);
  await evaluate("document.querySelector('#stop').click()");
  await evaluate("document.querySelector('#undo').click()");
  const restored = await evaluate("JSON.parse(localStorage.getItem('rapengine.flow.project.v1'))");
  assert.equal(restored.bars, 5);
  assert.equal(restored.tracks.find(({ id }) => id === "flow").events.length, 17);
  console.log(JSON.stringify({ model, noiseResult, bars: project.bars, expectedHits: starts.length, matchedHits: events.length,
    previewHits, scheduledHiHats: events.length, maxOnsetErrorMs: Math.max(...errors) * 1000,
    lastBeat: events.at(-1).start_beat, undo: true }));
});
