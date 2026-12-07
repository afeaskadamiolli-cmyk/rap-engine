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
  async function mouse(target, mode, buttons, button = "left") {
    return send("Input.dispatchMouseEvent", {
      ...target, type: mode, button: mode === "mouseMoved" ? "none" : button, buttons, clickCount: 1,
    });
  }
  async function mouseClick(selector, button = "left") {
    const at = await coordinates(selector);
    await mouse(at, "mousePressed", button === "right" ? 2 : 1, button);
    await mouse(at, "mouseReleased", 0, button);
  }
  async function pressKey(key, code, windowsVirtualKeyCode, modifiers = 0) {
    const params = { key, code, windowsVirtualKeyCode, modifiers };
    await send("Input.dispatchKeyEvent", { type: "keyDown", ...params });
    await send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
  }
  await mouseClick(addedCell);
  const afterPlacement = await save();
  assert.equal(afterPlacement.tracks[1].events.length, 18);
  const placed = afterPlacement.tracks[1].events.find((event) => event.start_beat === 0.25);
  assert.ok(placed);
  const placedNote = '[data-event-id="' + placed.id + '"]';
  const presetNote = '[data-event-id="' + preset.tracks[1].events[0].id + '"]';
  await mouseClick(presetNote);
  assert.deepEqual(await save(), afterPlacement);
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(presetNote)}).getAttribute("aria-pressed")`), "true");
  await evaluate(`document.addEventListener("contextmenu", (event) => {
    window.gridRightClick = { prevented: event.defaultPrevented, trusted: event.isTrusted };
  }, { once: true })`);
  await mouseClick(placedNote, "right");
  assert.deepEqual(await evaluate("window.gridRightClick"), { prevented: true, trusted: true });
  assert.equal(await evaluate(`document.querySelector(${JSON.stringify(presetNote)}).getAttribute("aria-pressed")`), "true");
  assert.deepEqual(await save(), preset);
  await pressKey("z", "KeyZ", 90, 2);
  assert.deepEqual(await save(), afterPlacement);
  await mouseClick(placedNote);
  await pressKey("Delete", "Delete", 46);
  assert.deepEqual(await save(), preset);
  const kickNote = '[data-event-id="' + preset.tracks[0].events[0].id + '"]';
  await mouseClick(kickNote, "right");
  assert.equal((await save()).tracks[0].events.length, preset.tracks[0].events.length - 1);
  assert.deepEqual((await save()).tracks[1], preset.tracks[1]);
  await click("#undo");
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

  await click("#new-project");
  await change("#bpm", 120);
  await change("#subdivision", 4);
  if (!await evaluate("document.querySelector('#snap').checked")) await click("#snap");
  for (const step of [4, 6, 17]) await mouseClick(`[data-track="flow"] .cell[data-step="${step}"]`);
  const beforeMarquee = await save();
  const ids = beforeMarquee.tracks[1].events.map(({ id }) => id);
  const firstMarqueeNote = `[data-event-id="${ids[0]}"]`;
  const thirdMarqueeNote = `[data-event-id="${ids[2]}"]`;
  const selection = () => evaluate(`Array.from(document.querySelectorAll('.note[aria-pressed="true"]'), note => note.dataset.eventId)`);
  async function marquee() {
    const first = await coordinates(firstMarqueeNote, 0.2);
    const last = await coordinates(`[data-event-id="${ids[1]}"]`, 0.9);
    const start = { x: first.x, y: first.y - 4 };
    const finish = { x: last.x + 3, y: last.y + 12 };
    await mouse(start, "mousePressed", 2, "right");
    await mouse(finish, "mouseMoved", 2, "right");
    assert.equal(await evaluate("Boolean(document.querySelector('.selection-box'))"), true);
    await mouse(finish, "mouseReleased", 0, "right");
    assert.equal(await evaluate("Boolean(document.querySelector('.selection-box'))"), false);
    assert.deepEqual(await selection(), ids.slice(0, 2));
  }
  await marquee();
  assert.deepEqual(await save(), beforeMarquee);
  await drag(firstMarqueeNote, 0.55, 0.25);
  const groupMoved = await save();
  assert.deepEqual(groupMoved.tracks[1].events.map(({ start_beat }) => start_beat), [1.5, 2, 4.25]);
  assert.deepEqual(await selection(), ids.slice(0, 2));
  await pressKey("Delete", "Delete", 46);
  assert.deepEqual((await save()).tracks[1].events.map(({ id }) => id), [ids[2]]);
  await pressKey("z", "KeyZ", 90, 2);
  assert.deepEqual(await save(), groupMoved);
  await pressKey("z", "KeyZ", 90, 2);
  assert.deepEqual(await save(), beforeMarquee);
  await mouseClick(thirdMarqueeNote, "right");
  assert.deepEqual((await save()).tracks[1].events.map(({ id }) => id), ids.slice(0, 2));
  await click("#undo");
  assert.deepEqual(await save(), beforeMarquee);

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const status = () => evaluate("document.querySelector('#tap-tempo-status').value");
  const tap = () => pressKey(" ", "Space", 32);
  await click("#tap-tempo");
  assert.equal(await evaluate("document.activeElement.id"), "tap-tempo-mode");
  await tap();
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: " ", code: "Space", windowsVirtualKeyCode: 32, autoRepeat: true });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", code: "Space", windowsVirtualKeyCode: 32 });
  assert.match(await status(), /1 次/);
  await wait(450);
  await tap();
  await wait(450);
  await tap();
  const measured = Number((await status()).split(" ")[0]);
  assert.ok(measured > 110 && measured < 150, String(measured));
  assert.equal((await save()).bpm, 120);
  await pressKey("Delete", "Delete", 46);
  assert.deepEqual(await save(), beforeMarquee);
  await click("#tap-tempo-apply");
  assert.equal((await save()).bpm, measured);
  assert.equal(await evaluate("document.querySelector('#tap-tempo-mode').hidden"), true);
  await click("#tap-tempo");
  await tap();
  await click("#tap-tempo-reset");
  assert.match(await status(), /至少敲击三次/);
  await pressKey("Escape", "Escape", 27);
  assert.equal(await evaluate("document.activeElement.id"), "tap-tempo");
  assert.equal(await evaluate("document.querySelector('#tap-tempo-mode').hidden"), true);

  if (process.argv[2]) {
    await send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 880, deviceScaleFactor: 1, mobile: false });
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
    trustedMousePlacement: true, trustedMouseSelection: true, rightClickDeletesFlowAndKick: true,
    rightClickContextMenuSuppressed: true, keyboardDelete: true, keyboardUndo: true,
    marqueeSelected: 2, groupDrag: true, groupDeleteAndUndo: true,
    tapTempo: measured, ignoredKeyRepeat: true, isolatedTapMode: true,
  }, null, 2));
});
