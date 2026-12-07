import assert from "node:assert/strict";
import { poll, withBrowser } from "./browser.mjs";

await withBrowser(async ({ evaluate, send }) => {
  const select = (id) => `document.getElementById(${JSON.stringify(id)})`;
  const click = (id) => evaluate(`${select(id)}.click()`);
  const change = (id, value) => evaluate(`(() => {
    const input = ${select(id)};
    input.value = ${JSON.stringify(value)};
    input.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  const getProject = () => evaluate("JSON.parse(localStorage.getItem('rapengine.flow.project.v1'))");
  const kick = ({ tracks }) => tracks.find(({ id }) => id === "kick");
  const getKick = async () => kick(await getProject());
  const pressed = () => evaluate("Array.from(document.querySelectorAll('#pattern-steps [aria-pressed=true]'), button => Number(button.dataset.step))");

  await click("new-project");
  await click("pattern-quarter");
  assert.deepEqual(await pressed(), [0, 4, 8, 12]);
  await click("pattern-half");
  assert.deepEqual(await pressed(), [0, 2, 4, 6, 8, 10, 12, 14]);
  await evaluate("document.querySelector('#pattern-steps [data-step=\"3\"]').click()");
  const custom = [0, 2, 3, 4, 6, 8, 10, 12, 14];
  assert.deepEqual(await pressed(), custom);
  await click("apply-pattern");
  assert.equal((await getKick()).events.length, 36);
  assert.deepEqual((await getKick()).step_pattern, custom);

  const first = (await getKick()).events[0].id;
  await evaluate(`document.querySelector('[data-event-id=${JSON.stringify(first)}]').click()`);
  await change("event-velocity", 59);
  const fourBars = await getProject();
  assert.equal(kick(fourBars).events[0].velocity, 59);
  await change("bars", 6);
  const sixBars = await getProject();
  assert.equal(sixBars.bars, 6);
  assert.equal(kick(sixBars).events.length, 54);
  assert.deepEqual(kick(sixBars).events.slice(0, 36), kick(fourBars).events);
  await click("undo");
  assert.deepEqual(await getProject(), fourBars);
  await click("redo");
  assert.deepEqual(await getProject(), sixBars);

  await send("Page.reload");
  await poll(async () => (await pressed()).length === custom.length, "saved step loop");
  assert.deepEqual(await getProject(), sixBars);
  assert.deepEqual(await pressed(), custom);
  await change("bars", 7);
  assert.equal((await getKick()).events.length, 63);
  await click("pattern-disable");
  assert.equal((await getKick()).step_pattern, undefined);
  await change("bars", 8);
  assert.equal((await getKick()).events.length, 63);
  console.log(JSON.stringify({ custom, eventsAtFourBars: 36, eventsAtSixBars: 54, eventsAtSevenBars: 63,
    preservedEarlierEvents: true, adjustedVelocity: 59, undo: true, reloaded: true, stoppedExtension: true }));
});
