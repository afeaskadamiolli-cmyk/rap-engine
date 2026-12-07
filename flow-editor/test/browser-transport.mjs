import assert from "node:assert/strict";
import { poll, withBrowser } from "./browser.mjs";

await withBrowser(async ({ evaluate, send }) => {
  const appScript = `
    const NativeAudioContext = window.AudioContext;
    window.AudioContext = class extends NativeAudioContext {
      constructor() {
        super();
        const physicalOutput = super.destination;
        const silent = this.createGain();
        silent.gain.value = 0;
        silent.connect(physicalOutput);
        Object.defineProperty(this, "destination", { value: silent });
        const schedules = [];
        this.createBufferSource = () => {
          const source = NativeAudioContext.prototype.createBufferSource.call(this);
          const start = source.start.bind(source);
          const stop = source.stop.bind(source);
          let entry;
          source.start = (when) => {
            entry = { when, duration: source.buffer.duration, stopped: false };
            schedules.push(entry);
            start(when);
          };
          source.stop = () => {
            entry.stopped = true;
            stop();
          };
          return source;
        };
        window.__flowAudio = { context: this, schedules };
      }
    };
  `;
  await send("Page.addScriptToEvaluateOnNewDocument", { source: appScript });
  await send("Page.reload");
  await poll(() => evaluate("Boolean(document.querySelector('.cell'))"), "Flow page");
  const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`, { userGesture: true });
  const change = (selector, value) => evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event("change"));
  })()`);
  const schedules = (from = 0) => evaluate("window.__flowAudio?.schedules.slice(" + from + ") || []");
  const position = () => evaluate("Number.parseFloat(document.querySelector('.ruler-grid .playhead').style.getPropertyValue('--playhead'))");
  const atBeat = (beat) => evaluate(`(() => {
    const rect = document.querySelector(".ruler-grid").getBoundingClientRect();
    return { x: rect.left + rect.width * ${beat} / 16, y: rect.top + rect.height / 2 };
  })()`);
  const mouse = (at, type, buttons) => send("Input.dispatchMouseEvent", {
    ...at, type, buttons, button: type === "mouseMoved" ? "none" : "left", clickCount: 1,
  });
  async function seek(start, end = start) {
    await mouse(await atBeat(start), "mousePressed", 1);
    if (end !== start) await mouse(await atBeat(end), "mouseMoved", 1);
    await mouse(await atBeat(end), "mouseReleased", 0);
  }

  await click("#new-project");
  await change("#bpm", 120);
  await click('[data-track="kick"] [data-step="0"]');
  await click('[data-track="flow"] [data-step="4"]');
  await click('[data-track="kick"] [data-step="8"]');
  await change('[data-mixer-track="kick"] .mixer-voice', "punch");
  await change('[data-mixer-track="flow"] .mixer-voice', "bright");
  await change('[data-mixer-track="flow"] .mixer-volume', 48);
  await change("#loop-end", 2);
  await click("#loop");
  await click("#play");
  await poll(async () => (await schedules()).length >= 3, "three scheduled sounds");
  const initial = (await schedules()).slice(0, 3);
  assert.ok(Math.abs(initial[1].when - initial[0].when - 0.5) < 0.01);
  assert.ok(Math.abs(initial[2].when - initial[0].when - 1.0) < 0.01);
  assert.ok(Math.abs(initial[0].duration - 0.16) < 0.001);
  assert.ok(Math.abs(initial[1].duration - 0.075) < 0.001);
  const now = await evaluate("window.__flowAudio.context.currentTime");
  const expectedPercent = ((now - initial[0].when) % 1) * (2 / 16) * 100;
  assert.ok(Math.abs(await position() - expectedPercent) < 1.2);

  await click("#pause");
  const pausedPosition = await position();
  assert.ok(pausedPosition > 0);
  const paused = await schedules();
  assert.ok(paused.some((row) => row.stopped));
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(await position(), pausedPosition);
  assert.deepEqual(await schedules(), paused);

  await click("#play");
  await poll(async () => (await schedules(paused.length)).length > 0, "resumed schedule");
  await click("#stop");
  const stopped = await schedules();
  assert.equal(await position(), 0);
  assert.ok(stopped.slice(paused.length).every((row) => row.stopped));
  await new Promise((resolve) => setTimeout(resolve, 630));
  assert.deepEqual(await schedules(), stopped);

  await change("#bpm", 60);
  await click('[data-mixer-track="kick"] .mixer-mute');
  await click('[data-track="flow"] [data-step="6"]');
  await click("#loop");
  await click("#play");
  await poll(async () => (await schedules(stopped.length)).length >= 2, "edited tempo playback");
  const edited = await schedules(stopped.length);
  assert.equal(edited.length, 2);
  assert.ok(Math.abs(edited[1].when - edited[0].when - 0.5) < 0.01);
  assert.ok(edited.every((row) => Math.abs(row.duration - 0.075) < 0.001));
  await click("#stop");
  await change("#loop-end", -1);
  const invalid = await evaluate("document.querySelector('#error').textContent");
  assert.match(invalid, /试听选区/);

  await click("#new-project");
  await change("#bpm", 120);
  for (const step of [0, 4, 8, 12, 16]) await click('[data-track="kick"] [data-step="' + step + '"]');
  const seekStart = (await schedules()).length;
  await seek(2);
  assert.equal(await position(), 12.5);
  await click("#play");
  await poll(async () => (await schedules(seekStart)).length === 1, "play from clicked ruler cursor");
  await seek(2, 4);
  await poll(async () => (await schedules(seekStart)).length === 2, "playing ruler seek restarted playback");
  assert.equal((await schedules(seekStart))[0].stopped, true);
  const currentPosition = await position();
  assert.ok(currentPosition >= 25 && currentPosition < 28, String(currentPosition));
  await click("#stop");
  assert.equal(await position(), 0);
  await change("#loop-end", 2);
  await click("#loop");
  await seek(1);
  assert.equal(await position(), 6.25);
  const loopStart = (await schedules()).length;
  await click("#play");
  await poll(async () => (await schedules(loopStart)).length >= 3, "loop uses original start after seek");
  const loopTimes = (await schedules(loopStart)).slice(0, 3).map(({ when }) => when);
  assert.ok(Math.abs(loopTimes[1] - loopTimes[0] - 0.5) < 0.01);
  assert.ok(Math.abs(loopTimes[2] - loopTimes[1] - 0.5) < 0.01);
  await click("#stop");

  console.log(JSON.stringify({
    selectedBeats: [0, 2], repeatSeconds: initial[2].when - initial[0].when,
    playheadExpectedPercent: expectedPercent, pausedPosition, resume: true, stopPosition: 0,
    stopCancelledPending: true, editedBpm: 60, editedHatCount: edited.length, mutedKickCount: 0,
    invalidLoopFeedback: invalid,
    rulerClickBeat: 2, playingRulerDragBeat: 4, loopSeekBeat: 1, loopTimes,
  }, null, 2));
});
