import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { withBrowser, poll } from "./browser.mjs";

if (!process.argv[2]) throw new Error("请传入 10 秒的人声和伴奏测试 WAV 的路径。");
const wav = await readFile(process.argv[2]);
const starts = [0.5, 1, 1.5, 2, 4, 4.5, 8.5, 9];

let noiseState = 7;
const noise = Float32Array.from({ length: 48000 * 2 }, (_, index) => {
  noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
  return 0.025 * Math.sin(index / 80) + 0.02 * (noiseState / 2 ** 32 - 0.5);
});

await withBrowser(async ({ evaluate }) => {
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
  await evaluate("document.querySelector('#reference-analyze').click()");
  await poll(async () => {
    const feedback = await evaluate("document.querySelector('#voice-status').textContent");
    assert.doesNotMatch(feedback, /失败|不可用|无法/);
    return evaluate("!document.querySelector('#voice-apply').disabled");
  }, "SCNet song analysis", 45_000);
  assert.equal(await evaluate("document.querySelector('#voice-stem-controls').hidden"), false);
  await evaluate("document.querySelector('#voice-apply').click()");
  const project = await evaluate("JSON.parse(localStorage.getItem('rapengine.flow.project.v1'))");
  const events = project.tracks.find(({ id }) => id === "flow").events;
  assert.equal(project.bars, 5);
  const expected = starts.map((start) => start * 2);
  const matched = expected.filter((beat) => events.some((event) => Math.abs(event.start_beat - beat) <= 0.1));
  assert.ok(matched.length >= 6, "separated vocal hits " + JSON.stringify(events.map(({ start_beat }) => start_beat)));
  assert.ok(events.some((event) => event.start_beat >= 16), "whole song extends past the original project");
  await evaluate("document.querySelector('#undo').click()");
  const restored = await evaluate("JSON.parse(localStorage.getItem('rapengine.flow.project.v1'))");
  assert.equal(restored.bars, 5);
  assert.equal(restored.tracks.find(({ id }) => id === "flow").events.length, 17);
  console.log(JSON.stringify({ noiseResult, bars: project.bars, expectedHits: expected.length, matchedHits: matched.length,
    estimatedHits: events.length, lastBeat: events.at(-1).start_beat, undo: true }));
});
