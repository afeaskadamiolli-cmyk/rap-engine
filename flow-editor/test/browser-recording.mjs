import assert from "node:assert/strict";
import { writeFile, mkdtemp, unlink, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { poll, withBrowser } from "./browser.mjs";
import { fixtureWav, formantSyllables, mixedBeats } from "./voice-fixture.mjs";

const directory = await mkdtemp(join(tmpdir(), "rap-mic-"));
const wavPath = join(directory, "mic.wav");
const leadIn = 0.7;
const recording = formantSyllables(mixedBeats.map((beat) => leadIn + beat / 2), 3.2);
const samples = recording.getChannelData(0);
const weakHitStart = Math.round((leadIn + 0.25) * recording.sampleRate);
for (let i = weakHitStart; i < weakHitStart + 0.1 * recording.sampleRate; i += 1) samples[i] *= 0.25;

try {
  await writeFile(wavPath, fixtureWav(recording));
  await withBrowser(async ({ evaluate }) => {
    const click = (id) => evaluate("document.getElementById(" + JSON.stringify(id) + ").click()", { userGesture: true });
    const status = () => evaluate("document.querySelector('#voice-status').textContent");
    await click("new-project");
    await evaluate("document.querySelector('#bpm').value = '120'; document.querySelector('#bpm').dispatchEvent(new Event('change'))");
    await click("voice-record");
    await poll(() => evaluate("!document.querySelector('#voice-stop-recording').disabled"), "microphone capture");
    await delay(3100);
    await click("voice-stop-recording");
    await poll(async () => {
      const feedback = await status();
      assert.doesNotMatch(feedback, /无法|没有检测|中断/);
      return evaluate("!document.querySelector('#voice-apply').disabled");
    }, "recording analysis");

    assert.match(await status(), /12 个推测起点.*已对齐录音第一声/);
    const firstBeat = await evaluate("document.querySelector('#voice-downbeat').valueAsNumber");
    assert.ok(Math.abs(firstBeat - leadIn) < 0.10, "estimated first beat " + firstBeat);
    const measures = await evaluate("Array.from(document.querySelectorAll('#voice-preview tbody tr:first-child td'), x => x.textContent)");
    assert.deepEqual(measures, ["八分", "八分", "十六分", "十六分"]);
    assert.equal(await evaluate("document.querySelector('#voice-recorded-audio').hidden"), false);
    await click("voice-apply");
    const flow = await evaluate("JSON.parse(localStorage.getItem('rapengine.flow.project.v1')).tracks.find(x => x.id === 'flow').events");
    assert.deepEqual(flow.map(({ start_beat }) => start_beat), mixedBeats);
    assert.ok(flow[1].velocity < flow[0].velocity - 15);
    await click("undo");
    assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('rapengine.flow.project.v1')).tracks.find(x => x.id === 'flow').events"), []);

    await evaluate("navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('fixture', 'NotAllowedError'))");
    await click("voice-record");
    await poll(async () => /没有麦克风权限/.test(await status()), "permission feedback");
    assert.equal(await evaluate("document.querySelector('#voice-record').disabled"), false);
    console.log(JSON.stringify({ recordedHits: flow.length, firstBeat, measures, velocityRange: [flow[1].velocity, flow[0].velocity], undo: true, denied: true }));
  }, ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + wavPath]);
} finally {
  await unlink(wavPath).catch(() => {});
  await rmdir(directory);
}
