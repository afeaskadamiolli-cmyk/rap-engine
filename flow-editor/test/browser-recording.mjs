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
      sourcePrototype.start = function (when, ...args) {
        const entry = { when, duration: this.buffer.duration, offset: args[0], stopped: false };
        schedules.push(entry);
        entries.set(this, entry);
        return start.call(this, when, ...args);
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
    const field = (id, key) => evaluate(`document.getElementById(${JSON.stringify(id)})[${JSON.stringify(key)}]`);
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
    await evaluate(`(() => {
      const wav = Uint8Array.from(atob(${JSON.stringify(fixtureWav(formantSyllables([0.5], 3)).toString("base64"))}), c => c.charCodeAt(0));
      const transfer = new DataTransfer();
      transfer.items.add(new File([wav], 'song.wav', {type: 'audio/wav'}));
      const picker = document.querySelector('#voice-song');
      picker.files = transfer.files;
      picker.dispatchEvent(new Event('change'));
    })()`);
    await poll(async () => (await field("reference-name", "textContent")) === "song.wav", "loaded song");
    await change("reference-downbeat", 0.25);
    await change("reference-start", 0);
    await change("reference-end", 2);
    await evaluate("document.querySelector('#reference-end').dispatchEvent(new Event('input'))");
    await click("reference-crop");
    assert.equal(await field("reference-duration", "value"), "2.00 秒");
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
    assert.equal(await field("reference-source", "value"), "recording");
    assert.equal(await field("reference-name", "textContent"), "本次录音");
    assert.equal(await field("reference-downbeat", "valueAsNumber"), firstBeat);
    assert.equal(await field("reference-position", "valueAsNumber"), firstBeat);
    await poll(() => evaluate(`(() => {
      const canvas = document.querySelector('#reference-canvas');
      const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, 49).data;
      return pixels.some((value, index) => index % 4 === 3 && value > 0);
    })()`), "visible recorded waveform");
    await change("reference-downbeat", firstBeat - 0.125);
    assert.equal(await field("voice-downbeat", "valueAsNumber"), firstBeat - 0.125);
    await change("voice-downbeat", firstBeat);
    assert.equal(await field("reference-downbeat", "valueAsNumber"), firstBeat);
    await evaluate(`(() => {
      const progress = document.querySelector('#reference-position');
      progress.valueAsNumber = ${firstBeat + 0.5};
      progress.dispatchEvent(new Event('input'));
    })()`);
    assert.equal(await evaluate("document.querySelector('.ruler-grid').getAttribute('aria-valuenow')"), "1");
    const measures = await evaluate("Array.from(document.querySelectorAll('#voice-preview tbody tr:first-child td'), x => x.textContent)");
    assert.deepEqual(measures, ["八分", "八分", "十六分", "十六分"]);
    assert.equal(await evaluate("document.querySelector('#voice-recorded-audio').hidden"), false);
    await change("reference-source", "song");
    assert.equal(await field("reference-name", "textContent"), "song.wav");
    assert.equal(await field("reference-duration", "value"), "2.00 秒");
    assert.equal(await field("reference-downbeat", "valueAsNumber"), 0.25);
    assert.equal(await field("reference-undo", "disabled"), false);
    await click("voice-apply");
    assert.equal(await field("reference-source", "value"), "recording");
    const flow = await evaluate("JSON.parse(localStorage.getItem('rapengine.flow.project.v1')).tracks.find(x => x.id === 'flow').events");
    assert.deepEqual(flow.map(({ start_beat }) => start_beat), mixedBeats);
    assert.ok(flow[1].velocity < flow[0].velocity - 15);
    await evaluate(`document.querySelector('[data-track="kick"] [data-step="0"]').click()`);
    await click("play");
    await poll(async () => (await schedules()).length >= 3, "recording, Kick and Flow playback");
    await click("stop");
    const comparison = await schedules();
    const reference = comparison.find(({ offset }) => offset !== undefined);
    const kickHit = comparison.find(({ duration }) => Math.abs(duration - 0.21) < 0.001);
    const flowHit = comparison.find(({ duration }) => Math.abs(duration - 0.044) < 0.001);
    assert.ok(reference && kickHit && flowHit, JSON.stringify(comparison));
    assert.ok(Math.abs(reference.offset - firstBeat) < 0.001);
    assert.equal(reference.when, kickHit.when);
    assert.equal(reference.when, flowHit.when);
    await click("undo");
    await click("undo");
    assert.deepEqual(await evaluate("JSON.parse(localStorage.getItem('rapengine.flow.project.v1')).tracks.find(x => x.id === 'flow').events"), []);

    await change("voice-monitor", "metronome");
    await capture();
    assert.match(await status(), /120 BPM · BPM 节拍器/);
    await delay(3100);
    await click("voice-stop-recording");
    const metronome = await schedules(comparison.length);
    assert.ok(metronome.length >= 6);
    assert.ok(metronome.slice(1).every((hit, i) => Math.abs(hit.when - metronome[i].when - 0.5) < 0.01));
    assert.ok(metronome.some(({ stopped }) => stopped));
    await waitForPreview();
    assert.match(await status(), /12 个推测起点.*按监听首拍/);
    const monitorDownbeat = await evaluate("document.querySelector('#voice-downbeat').valueAsNumber");
    assert.ok(monitorDownbeat >= 0.07 && monitorDownbeat <= 0.15, `monitor downbeat ${monitorDownbeat}`);
    assert.equal(await field("reference-downbeat", "valueAsNumber"), monitorDownbeat);
    await delay(550);
    assert.deepEqual(await schedules(comparison.length), metronome);

    await change("bpm", 240);
    await change("bars", 1);
    await evaluate(`
      document.querySelector('[data-track="kick"] [data-step="0"]').click();
      document.querySelector('[data-track="flow"] [data-step="1"]').click();
      document.querySelector('[data-track="kick"] [data-step="6"]').click();
    `);
    await change("voice-monitor", "kick");
    await capture();
    assert.match(await status(), /240 BPM · 循环 Kick 轨/);
    const kickStart = comparison.length + metronome.length;
    await poll(async () => (await schedules(kickStart)).length >= 3, "looping Kick events");
    await click("voice-stop-recording");
    const kick = await schedules(kickStart);
    const kickIntervals = kick.slice(1, 3).map((hit, i) => hit.when - kick[i].when);
    assert.ok(Math.abs(kickIntervals[0] - 0.375) < 0.01 && Math.abs(kickIntervals[1] - 0.625) < 0.01,
      JSON.stringify(kickIntervals));
    assert.ok(kick.every(({ duration }) => Math.abs(duration - 0.21) < 0.001));
    assert.equal(kick[2].stopped, true);
    await poll(() => evaluate("!document.querySelector('#voice-record').disabled"), "Kick recording finished");
    await delay(450);
    assert.deepEqual(await schedules(kickStart), kick);

    const fallbackStart = kickStart + kick.length;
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
    await click("reference-clear");
    assert.equal(await field("voice-recording-reference", "hidden"), true);
    assert.equal(await field("reference-name", "textContent"), "song.wav");
    await click("new-project");
    assert.equal(await field("reference-editor", "hidden"), true);
    console.log(JSON.stringify({
      recordedHits: flow.length, firstBeat, measures, velocityRange: [flow[1].velocity, flow[0].velocity],
      undo: true, denied: true, monitorDownbeat, metronomeHits: metronome.length, kickIntervals,
      cancelledOnStop: true, mutedKickFallback: true, pagehideStoppedTracks: true, recorderUsesOnlyMicrophone: true,
      recordingWaveform: true, referenceOffset: reference.offset, recordingKickFlowStart: reference.when,
      seekBeat: 1, synchronizedAnchors: true, originalCropRestored: true, clearAndNewProject: true,
    }));
  }, ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-audio-capture=" + wavPath]);
} finally {
  await unlink(wavPath).catch(() => {});
  await rmdir(directory);
}
