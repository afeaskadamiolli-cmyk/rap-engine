import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { poll, withBrowser } from "./browser.mjs";

await withBrowser(async ({ evaluate, send }) => {
  const save = () => evaluate("JSON.parse(localStorage.getItem('rapengine.flow.project.v1'))");
  const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const change = (selector, value) => evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event("change"));
  })()`);
  const selectFile = async (file) => {
    const document = await send("DOM.getDocument");
    const input = await send("DOM.querySelector", { nodeId: document.root.nodeId, selector: "#project-file" });
    await send("DOM.setFileInputFiles", { nodeId: input.nodeId, files: [file] });
  };
  const example = (name) => fileURLToPath(new URL("../examples/" + name, import.meta.url));

  assert.equal(await evaluate("document.querySelectorAll('.ruler-bar').length"), 4);
  assert.equal(await evaluate("document.querySelectorAll('.bar-number,.beat-number').length"), 16);
  assert.deepEqual(await evaluate("Array.from(document.querySelectorAll('[data-track]'), x => x.dataset.track)"), ["kick", "flow"]);
  const preset = await save();
  assert.equal(preset.tracks[1].events.length, 17);
  const addedCell = '[data-track="flow"] .cell[data-step="1"]';
  async function coordinates(selector, xRatio = 0.5) {
    return evaluate(`(() => {
      const rect = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: rect.left + rect.width * ${xRatio}, y: rect.top + rect.height / 2 };
    })()`);
  }
  async function mouse(target, mode, buttons) {
    return send("Input.dispatchMouseEvent", {
      ...target, type: mode, button: mode === "mouseMoved" ? "none" : "left", buttons, clickCount: 1,
    });
  }
  async function mouseClick(selector) {
    const at = await coordinates(selector);
    await mouse(at, "mousePressed", 1);
    await mouse(at, "mouseReleased", 0);
  }
  await mouseClick(addedCell);
  assert.equal((await save()).tracks[1].events.length, 18);
  await click("#remove-event");
  assert.deepEqual(await save(), preset);

  await change("#bars", 16);
  assert.equal(await evaluate("document.querySelectorAll('.ruler-bar').length"), 16);
  await change("#bpm", 40);
  assert.equal((await save()).bpm, 40);
  await change("#bpm", 240);
  assert.equal((await save()).bpm, 240);
  await change("#bpm", 241);
  assert.equal((await save()).bpm, 240);
  assert.match(await evaluate("document.querySelector('#error').textContent"), /40 至 240/);

  await selectFile(example("editing-demo.json"));
  await poll(async () => (await save()).bpm === 108, "JSON import");
  const before = await save();
  const subdivisionCounts = [];
  for (const subdivision of [2, 4, 8, 3]) {
    await change("#subdivision", subdivision);
    const count = await evaluate("document.querySelector('[data-track=flow] .beat-bar').children.length");
    assert.equal(count, subdivision * 4);
    subdivisionCounts.push(count);
    assert.deepEqual(await save(), before);
  }

  await click("#snap");
  async function drag(selector, beatDelta, xRatio) {
    const start = await coordinates(selector, xRatio);
    const scale = await evaluate("document.querySelector('[data-track=flow] .step-grid').getBoundingClientRect().width / 16");
    const finish = { x: start.x + beatDelta * scale, y: start.y };
    await mouse(start, "mousePressed", 1);
    await mouse(finish, "mouseMoved", 1);
    await mouse(finish, "mouseReleased", 0);
  }
  const first = '[data-event-id="d-f1"]';
  const firstNote = async () => (await save()).tracks[1].events.find((event) => event.id === "d-f1");
  await drag(first, 0.59, 0.25);
  const start = (await firstNote()).start_beat;
  assert.ok(Math.abs(start - (1 / 3 + 0.59)) < 0.03);
  assert.ok(Math.abs(start * 3 - Math.round(start * 3)) > 0.1);
  await drag(first + " .note-handle", 0.71, 0.75);
  const duration = (await firstNote()).duration_beats;
  assert.ok(Math.abs(duration - (1 / 3 + 0.71)) < 0.03);
  await change("#event-velocity", 120);
  await change("#event-text", "向前");
  assert.deepEqual(await firstNote(), {
    id: "d-f1", start_beat: start, duration_beats: duration, velocity: 120, text: "向前",
  });
  await change("#event-duration", -1);
  assert.match(await evaluate("document.querySelector('#error').textContent"), /长度/);
  assert.equal((await firstNote()).duration_beats, duration);

  await click("#snap");
  await drag(first, 0.61, 0.25);
  const snappedStart = (await firstNote()).start_beat;
  assert.equal(snappedStart * 3, Math.round(snappedStart * 3));

  for (let index = 0; index <= 50; index += 1) await change("#bpm", 81 + index);
  assert.equal((await save()).bpm, 131);
  for (let index = 0; index < 50; index += 1) await click("#undo");
  assert.equal((await save()).bpm, 81);
  assert.equal(await evaluate("document.querySelector('#undo').disabled"), true);
  for (let index = 0; index < 50; index += 1) await click("#redo");
  assert.equal((await save()).bpm, 131);
  assert.equal(await evaluate("document.querySelector('#redo').disabled"), true);

  const edited = await save();
  const exportText = await evaluate(`(() => {
    const createObjectURL = URL.createObjectURL;
    let contents;
    URL.createObjectURL = (object) => {
      contents = object.text();
      return createObjectURL(object);
    };
    try { document.querySelector('#export-project').click(); } finally {
      URL.createObjectURL = createObjectURL;
    }
    return contents;
  })()`);
  assert.deepEqual(JSON.parse(exportText), edited);
  await selectFile(fileURLToPath(new URL("../package.json", import.meta.url)));
  await poll(() => evaluate("document.querySelector('#error').textContent.includes('导入失败')"), "invalid file feedback");
  assert.deepEqual(await save(), edited);

  await send("Page.reload");
  await poll(() => evaluate("Boolean(document.querySelector('.cell'))"), "reloaded editor");
  assert.deepEqual(await save(), edited);
  assert.equal(await evaluate("document.querySelector('#bpm').valueAsNumber"), 131);
  assert.equal(await evaluate("document.querySelector('[data-event-id=d-f1] .note-text').textContent"), "向前");
  await selectFile(example("four-bars.json"));
  await poll(async () => (await save()).bpm === 140, "F0 preset import");
  assert.deepEqual(await save(), preset);
  await click("#new-project");
  assert.equal((await save()).tracks.reduce((count, track) => count + track.events.length, 0), 0);
  await selectFile(example("editing-demo.json"));
  await poll(async () => (await save()).bpm === 108, "demo import");
  await change("#subdivision", 3);
  await click("#snap");
  await mouseClick('[data-event-id="d-f2"]');

  if (process.argv[2]) {
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 768, deviceScaleFactor: 1, mobile: false });
    const target = resolve(process.argv[2]);
    const shot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(shot.data, "base64"));
  }
  console.log(JSON.stringify({
    userAgent: await evaluate("navigator.userAgent"),
    bars: 16, bpmBounds: [40, 240], subdivisionCounts,
    freeDrag: { start, duration }, snappedStart, velocity: 120, text: "向前",
    undoSteps: 50, redoSteps: 50, exportRoundTrip: true, rejectedInvalidFile: true,
    refreshRestored: true, v1Import: true, blankProject: true,
  }, null, 2));
});
