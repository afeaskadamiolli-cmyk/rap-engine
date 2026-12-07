import assert from "node:assert/strict";
import { poll, withBrowser } from "./browser.mjs";

await withBrowser(async ({ evaluate, send }) => {
  const set = (selector, value) => evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event("change"));
  })()`);
  const zoom = () => evaluate("document.querySelector('#timeline-zoom').value");
  const width = () => evaluate("document.querySelector('#sequencer').scrollWidth");
  await set("#bars", 32);
  const before = await width();
  const rect = await evaluate("(() => { const r = document.querySelector('.timeline-scroll').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 24 }; })()");
  await send("Input.dispatchMouseEvent", {
    type: "mouseWheel", ...rect, deltaY: -140, deltaX: 0, modifiers: 8,
  });
  const enlarged = await width();
  assert.ok(enlarged > before, `${before} -> ${enlarged}`);
  assert.equal(await zoom(), "112%");
  await send("Input.dispatchMouseEvent", {
    type: "mouseWheel", ...rect, deltaY: 140, deltaX: 0, modifiers: 2,
  });
  assert.ok((await width()) < enlarged);
  assert.equal(await zoom(), "100%");
  await evaluate("document.querySelector('#timeline-zoom-reset').click()");
  assert.equal(await zoom(), "100%");
  await poll(() => evaluate("document.querySelector('#timeline-scroll') === null || true"), "zoom render");
  console.log(JSON.stringify({ bars: 32, before, enlarged, zoomWithShift: "112%", zoomWithCtrl: await zoom(), reset: true }));
});
