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
  await withBrowser(async ({ evaluate, send }) => {
    await send("Page.addScriptToEvaluateOnNewDocument", { source: `
      const sourcePrototype = AudioBufferSourceNode.prototype;
      const start = sourcePrototype.start;
      const stop = sourcePrototype.stop;
      const schedules = window.recordingSchedules = [];
      const entries = new WeakMap();
      sourcePrototype.start = function (when) {
        const entry = { when, duration: this.buffer.duration, stopped: false };
        schedules.push(entry);
        entries.set(this, entry);
        return start.call(this, when);
      };
      sourcePrototype.stop = function () {
        entries.get(this).stopped = true;
        return stop.call(this);
      };
      const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (options) => {
        window.testMicrophone = await getUserMedia(options);
        return window.testMicrophone;
      };
      window.MediaRecorder = class extends MediaRecorder {
        constructor(stream) {
          super(stream);
          window.recordsOnlyMicrophone = stream === window.testMicrophone;
        }
      };
    ` });
    await send("Page.reload");
    await poll(() => evaluate("Boolean(window.recordingSchedules && document.querySelector('.cell'))"), "capture test setup");
    const click = (id) => evaluate("document.getElementById(" + JSON.stringify(id) + ").click()", { userGesture: true });
    const status = () => evaluate("document.querySelector('#voice-status').textContent");
    const change = (id, value) => evaluate(`(() => {
      const input = document.getElementById(${JSON.stringify(id)});
      input.value = ${JSON.stringify(value)};
      input.dispatchEvent(new Event('change'));
    })()`);
    const schedules = (start = 0) => evaluate(`window.recordingSchedules.slice(${start})`);
    const capture = async () => {
      await click("voice-record");
      await poll(() => evaluate("!document.querySelector('#voice-stop-recording').disabled"), "microphone capture");
      assert.equal(await evaluate("window.recordsOnlyMicrophone"), true);
      assert.equal(await evaluate("document.querySelector('#play').disabled"), true);
    };
    const waitForPreview = () => poll(async () => {
      const feedback = await status();
      assert.doesNotMatch(feedback, /无法|没有检测|中断/);
      return evaluate("!document.querySelector('#voice-apply').disabled");
    }, "recording analysis");
    await click("new-project");
    await change("bpm", 120);
    assert.equal(await evaluate("document.querySelector('#voice-monitor').value"), "metronome");
    await change("voice-monitor", "off");
    await capture();
    await delay(3100);
    await click("voice-stop-recording");
    await waitForPreview();
    assert.deepEqual(await schedules(), []);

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

    await change("voice-monitor", "metronome");
    await capture();
    assert.match(await status(), /120 BPM · BPM 节拍器/);
    await delay(3100);
    await click("voice-stop-recording");
    const metronome = await schedules();
    assert.ok(metronome.length >= 6);
    assert.ok(metronome.slice(1).every((hit, i) => Math.abs(hit.when - metronome[i].when - 0.5) < 0.01));
    assert.ok(metronome.some(({ stopped }) => stopped));
    await waitForPreview();
    assert.match(await status(), /12 个推测起点.*按监听首拍/);
    const monitorDownbeat = await evaluate("document.querySelector('#voice-downbeat').valueAsNumber");
    assert.ok(monitorDownbeat >= 0.07 && monitorDownbeat <= 0.15, `monitor downbeat ${monitorDownbeat}`);
    await delay(550);
    assert.deepEqual(await schedules(), metronome);

    await change("bars", 1);
    await change("bpm", 240);
    await evaluate(`
      document.querySelector('[data-track="kick"] [data-step="0"]').click();
      document.querySelector('[data-track="flow"] [data-step="1"]').click();
      document.querySelector('[data-track="kick"] [data-step="6"]').click();
    `);
    await change("voice-monitor", "kick");
    await capture();
    assert.match(await status(), /240 BPM · 循环 Kick 轨/);
    const kickStart = metronome.length;
    await poll(async () => (await schedules(kickStart)).length >= 3, "looping Kick events");
    await click("voice-stop-recording");
    const kick = await schedules(kickStart);
    const kickIntervals = kick.slice(1, 3).map((hit, i) => hit.when - kick[i].when);
    assert.ok(Math.abs(kickIntervals[0] - 0.375) < 0.01 && Math.abs(kickIntervals[1] - 0.625) < 0.01);
    assert.ok(kick.every(({ duration }) => Math.abs(duration - 0.21) < 0.001));
    assert.equal(kick[2].stopped, true);
    await poll(() => evaluate("!document.querySelector('#voice-record').disabled"), "Kick recording finished");
    await delay(450);
    assert.deepEqual(await schedules(kickStart), kick);

    const fallbackStart = metronome.length + kick.length;
    await evaluate(`document.querySelector('[data-mixer-track="kick"] .mixer-mute').click()`);
    await capture();
    assert.match(await status(), /Kick 轨没有可播放的事件，已切换节拍器/);
    await evaluate("window.dispatchEvent(new PageTransitionEvent('pagehide'))");
    const fallback = await schedules(fallbackStart);
    assert.ok(fallback.length > 0 && fallback.every(({ stopped }) => stopped));
    assert.equal(await evaluate("window.testMicrophone.getAudioTracks()[0].readyState"), "ended");
    await delay(350);
    assert.deepEqual(await schedules(fallbackStart), fallback);

    await evaluate("navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('fixture', 'NotAllowedError'))");
    await click("voice-record");
    await poll(async () => /没有麦克风权限/.test(await status()), "permission feedback");
    assert.equal(await evaluate("document.querySelector('#voice-record').disabled"), false);
    assert.deepEqual(await schedules(fallbackStart), fallback);
    console.log(JSON.stringify({
      recordedHits: flow.length, firstBeat, measures, velocityRange: [flow[1].velocity, flow[0].velocity],
      undo: true, denied: true, monitorDownbeat, metronomeHits: metronome.length, kickIntervals,
      cancelledOnStop: true, mutedKickFallback: true, pagehideStoppedTracks: true, recorderUsesOnlyMicrophone: true,
    }));
  }, ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + wavPath]);
} finally {
  await unlink(wavPath).catch(() => {});
  await rmdir(directory);
}
