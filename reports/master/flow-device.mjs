import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

const [moduleRoot = "flow-editor", output = "test-results/flow-device.json"] = process.argv.slice(2);
const { withBrowser } = await import(pathToFileURL(resolve(moduleRoot, "test/browser.mjs")));
const report = await withBrowser(async ({ evaluate, browserPath }) => {
  const capture = spawn("python", [
    "-B", "reports/master/wasapi_loopback.py", "--seconds", "66", "--threshold", "0.04",
  ], { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  const finished = once(capture, "exit");
  const lines = createInterface({ input: capture.stdout });
  const [device] = await Promise.race([
    once(lines, "line"), finished.then(([code]) => { throw new Error(`WASAPI exited early: ${code}`); }),
  ]);
  assert.match(device, /^READY /);
  const detected = [];
  let timestampErrors = 0;
  lines.on("line", (line) => {
    if (line.startsWith("ONSET ")) detected.push(Number(line.slice(6)));
    if (line === "TIMESTAMP_ERROR") timestampErrors += 1;
  });
  const plan = await evaluate(`(async () => {
    const { createTransport, playbackPlan } = await import('/src/transport.mjs');
    const context = new AudioContext();
    await context.resume();
    const event = (id, start_beat) => ({ id, start_beat, duration_beats: 0.25, velocity: 118 });
    const project = { schema_version: 1, bpm: 120, time_signature: [4, 4], bars: 4, tracks: [
      { id: 'kick', instrument: 'kick', events: [event('reference', 0)] },
      { id: 'flow', instrument: 'hi_hat', events: [event('accent', 1), event('syncopation', 2.5)] },
    ] };
    const range = { start: 0, end: 4, loop: true };
    const plan = playbackPlan(project, range);
    const transport = createTransport(context);
    transport.play(project, range);
    const stopAt = context.currentTime + 63.70;
    const stopWatcher = setInterval(() => {
      if (context.currentTime < stopAt) return;
      clearInterval(stopWatcher);
      transport.stop();
    }, 10);
    return { period: plan.period, offsets: plan.events.map(({ second }) => second),
             sampleRate: context.sampleRate, userAgent: navigator.userAgent };
  })()`, { userGesture: true });
  const [exitCode] = await finished;
  assert.equal(exitCode, 0);
  const expected = Array.from({ length: 32 }, (_, cycle) => (
    plan.offsets.map((offset) => cycle * plan.period + offset)
  )).flat();
  const errors = expected.map((target, index) => (detected[index] - detected[0] - target) * 1000);
  const magnitudes = errors.map(Math.abs).sort((a, b) => a - b);
  return {
    browserPath, device, timestampErrors, plan, detected,
    expectedCount: expected.length,
    detectedCount: detected.length,
    p95RelativeErrorMs: magnitudes[Math.ceil(errors.length * .95) - 1],
    driftAt60SecondsMs: errors[30 * plan.offsets.length],
  };
});
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify({ ...report, detected: undefined }, null, 2));
assert.equal(report.detectedCount, report.expectedCount, "physical onset count");
assert.equal(report.timestampErrors, 0);
assert.ok(report.p95RelativeErrorMs <= 10, "P95 relative onset error");
assert.ok(Math.abs(report.driftAt60SecondsMs) <= 20, "60-second absolute drift");
