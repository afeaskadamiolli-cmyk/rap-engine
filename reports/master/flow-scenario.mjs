import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const [moduleRoot = "flow-editor", evidenceDir = "test-results/flow-scenario"] = process.argv.slice(2);
const { poll, withBrowser } = await import(pathToFileURL(resolve(moduleRoot, "test/browser.mjs")));
await mkdir(evidenceDir, { recursive: true });

await withBrowser(async ({ evaluate, send, browserPath }) => {
  const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.rapTriggers = [];
      const nativeStart = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (when, ...rest) {
        window.rapTriggers.push(when);
        return nativeStart.call(this, when, ...rest);
      };`,
  });
  await send("Page.reload");
  await poll(() => evaluate("Boolean(document.querySelector('.cell') && window.rapTriggers)"), "scenario page");
  const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`, {
    userGesture: true,
  });
  const change = (selector, value) => evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('change'));
  })()`);
  const loadSaved = () => evaluate("JSON.parse(localStorage.getItem('rapengine.flow.project.v1'))");
  const playing = () => evaluate("!document.querySelector('#pause').disabled");
  const triggerTimes = () => evaluate("window.rapTriggers.slice()");
  const clearTriggers = () => evaluate("window.rapTriggers.length = 0");
  const asTimes = (project) => project.tracks.flatMap((track) => (
    track.events.map(({ start_beat }) => start_beat * 60 / project.bpm)
  )).sort((a, b) => a - b);
  const compareTimes = (observed, expected) => {
    assert.equal(observed.length, expected.length);
    const origin = observed[0] - expected[0];
    const maxErrorMs = Math.max(...expected.map((value, i) => Math.abs(observed[i] - origin - value) * 1000));
    assert.ok(maxErrorMs <= 10, `scheduling error was ${maxErrorMs} ms`);
    return maxErrorMs;
  };

  await click("#new-project");
  assert.deepEqual((await loadSaved()).tracks.map((track) => track.events.length), [0, 0]);
  await change("#bpm", 144);
  await change("#subdivision", 3);
  for (const step of [0, 6, 12, 18, 24, 30, 36, 42]) {
    await click(`[data-track=kick] .cell[data-step="${step}"]`);
  }
  for (const step of [1, 5, 10, 13, 16, 23, 37, 41, 45]) {
    await click(`[data-track=flow] .cell[data-step="${step}"]`);
  }
  const last = (await loadSaved()).tracks[1].events.at(-1);
  await change("#event-velocity", 120);
  await change("#event-text", "这里落重音");
  await change('[data-mixer-track=flow] .mixer-volume', 78);
  const first = await loadSaved();
  assert.equal(first.bars, 4);
  assert.equal(first.tracks[1].events[0].start_beat, 1 / 3);
  assert.ok(first.tracks[1].events.every(({ start_beat }) => start_beat < 8 || start_beat >= 12));
  assert.equal(first.tracks[1].events.at(-1).velocity, 120);
  assert.equal(first.tracks[1].audio.volume, .78);

  await click("#play");
  await poll(playing, "first playback");
  await poll(async () => !(await playing()), "complete four bars");
  const initialTriggers = await triggerTimes();
  const initialError = compareTimes(initialTriggers, asTimes(first));

  await change("#bpm", 120);
  await evaluate(`document.querySelector('[data-event-id="${last.id}"]').focus();
    document.querySelector('[data-event-id="${last.id}"]').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    document.querySelector('[data-event-id="${last.id}"]').dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));`);
  await change("#event-velocity", 102);
  const edited = await loadSaved();
  assert.equal(edited.tracks[1].events.at(-1).velocity, 102);
  await change("#loop-end", 4);
  await click("#loop");
  await clearTriggers();
  await click("#play");
  await poll(playing, "selected loop");
  const loopOffsets = asTimes(edited).filter((offset) => offset < 2);
  await poll(async () => (await triggerTimes()).length >= loopOffsets.length * 2, "two complete cycles");
  await click("#stop");
  const loopTriggers = await triggerTimes();
  const loopError = compareTimes(loopTriggers.slice(0, loopOffsets.length * 2), [
    ...loopOffsets, ...loopOffsets.map((offset) => offset + 2),
  ]);
  const frozen = await triggerTimes();
  await delay(250);
  assert.deepEqual(await triggerTimes(), frozen);

  const projectFile = resolve(evidenceDir, "four-bar-session.json");
  await writeFile(projectFile, JSON.stringify(edited, null, 2) + "\n");
  await send("Page.reload");
  await poll(() => evaluate("Boolean(document.querySelector('.cell') && window.rapTriggers)"), "restored view");
  assert.deepEqual(await loadSaved(), edited);
  await click("#new-project");
  const doc = await send("DOM.getDocument");
  const input = await send("DOM.querySelector", { nodeId: doc.root.nodeId, selector: "#project-file" });
  await send("DOM.setFileInputFiles", { nodeId: input.nodeId, files: [projectFile] });
  await poll(async () => (await loadSaved()).bpm === 120, "imported project");
  assert.deepEqual(await loadSaved(), edited);
  await click("#play");
  await poll(playing, "play restored project");
  await poll(async () => !(await playing()), "complete restored project");
  const restoredTriggers = await triggerTimes();
  const restoredError = compareTimes(restoredTriggers, asTimes(edited));
  const screenshot = await send("Page.captureScreenshot", { format: "png" });
  await writeFile(resolve(evidenceDir, "four-bar-session.png"), Buffer.from(screenshot.data, "base64"));
  const report = {
    browserPath, firstBpm: first.bpm, editedBpm: edited.bpm, triggers: {
      initial: initialTriggers.length, loop: loopTriggers.length, restored: restoredTriggers.length,
    },
    scheduleErrorMs: { initial: initialError, loop: loopError, restored: restoredError },
    triplet: 1 / 3, silence: [8, 12], roundTrip: true,
  };
  await writeFile(resolve(evidenceDir, "scenario.json"), JSON.stringify(report, null, 2) + "\n");
  await send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  console.log(report);
}, ["--mute-audio"]);
