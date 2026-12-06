import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { withBrowser } from "./browser.mjs";

const artifact = process.argv[2];

await withBrowser(async ({ evaluate, send, browserPath }) => {
  const initial = await evaluate(`({
    bars: document.querySelectorAll('.ruler-bar').length,
    beatMarks: document.querySelectorAll('.bar-number, .beat-number').length,
    tracks: Array.from(document.querySelectorAll('[data-track]'), (track) => track.dataset.track),
    eventCount: document.querySelectorAll('.cell[aria-pressed="true"]').length,
    summary: document.querySelector('#summary').textContent,
    userAgent: navigator.userAgent
  })`);
  assert.equal(initial.bars, 4);
  assert.equal(initial.beatMarks, 16);
  assert.deepEqual(initial.tracks, ["kick", "flow"]);
  assert.equal(initial.eventCount, 25);
  assert.match(initial.summary, /6\.86/);

  const selector = '[data-track="flow"] .cell[data-step="1"]';
  const { x, y } = await evaluate(`(() => {
    const { left, top, width, height } = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: left + width / 2, y: top + height / 2 };
  })()`);
  async function clickCell() {
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, clickCount: 1, button: "left" });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, clickCount: 1, button: "left" });
    return evaluate(`document.querySelector(${JSON.stringify(selector)}).getAttribute('aria-pressed')`);
  }
  assert.equal(await clickCell(), "true");
  assert.match(await evaluate("document.querySelector('#summary').textContent"), /26 个事件/);
  assert.equal(await clickCell(), "false");
  assert.match(await evaluate("document.querySelector('#summary').textContent"), /25 个事件/);

  const edited = await evaluate(`(() => {
    const input = document.querySelector('#bpm');
    input.value = '80';
    input.dispatchEvent(new Event('change'));
    return document.querySelector('#summary').textContent;
  })()`);
  assert.match(edited, /25 个事件.*12 秒/);
  const reverted = await evaluate(`(() => {
    const input = document.querySelector('#bpm');
    input.value = '241';
    input.dispatchEvent(new Event('change'));
    return { bpm: input.value, error: document.querySelector('#error').textContent };
  })()`);
  assert.equal(reverted.bpm, "80");
  assert.match(reverted.error, /40 至 240/);
  await evaluate(`(() => {
    document.activeElement?.blur();
    const input = document.querySelector('#bpm');
    input.value = '140';
    input.dispatchEvent(new Event('change'));
  })()`);

  if (artifact) {
    const target = resolve(artifact);
    const screenshot = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, Buffer.from(screenshot.data, "base64"));
  }
  console.log(JSON.stringify({
    browserPath, ...initial, clickToAdd: 26, clickToRemove: 25,
    editedSummary: edited, invalidBpmFeedback: reverted.error,
  }, null, 2));
});
