import assert from "node:assert/strict";
import test from "node:test";
import { addEvent, createBlankProject, setBpm, setTrackAudio } from "../src/project.mjs";
import { playbackPlan } from "../src/transport.mjs";

const event = (id, start, velocity) => ({
  id, start_beat: start, duration_beats: 0.1, velocity,
});

test("a playback selection includes its first beat and excludes its end and silent events", () => {
  let project = createBlankProject();
  project = setBpm(project, 120);
  project = addEvent(project, "kick", event("start", 0, 100));
  project = addEvent(project, "kick", event("end", 2, 100));
  project = addEvent(project, "flow", event("tap", 1, 120));
  project = addEvent(project, "flow", event("ghost", 1.5, 0));
  const plan = playbackPlan(project, { start: 0, end: 2, loop: true });
  assert.deepEqual(plan.events.map(({ id, second }) => [id, second]), [["start", 0], ["tap", 0.5]]);
  assert.equal(plan.period, 1);
  assert.equal(plan.loop, true);
  assert.throws(() => playbackPlan(project, { start: 2, end: 1 }), /试听选区/);
  assert.throws(() => playbackPlan(project, { start: 0, end: 17 }), /试听选区/);
});

test("track audio configuration is independent and retrocompatible with version 1", () => {
  let project = createBlankProject();
  project = addEvent(project, "kick", event("k1", 0, 80));
  project = addEvent(project, "flow", event("f1", 2, 127));
  assert.deepEqual(playbackPlan(project).events.map(({ voice }) => voice), ["round", "tight"]);
  project = setTrackAudio(project, "kick", { muted: true });
  project = setTrackAudio(project, "flow", { voice: "bright", volume: 0.5 });
  const plan = playbackPlan(project);
  assert.deepEqual(plan.events.map(({ id, voice, gain }) => [id, voice, gain]), [["f1", "bright", 0.27]]);
  assert.throws(() => setTrackAudio(project, "kick", { voice: "bright" }), /音色/);
  assert.throws(() => setTrackAudio(project, "flow", { volume: -1 }), /音量/);
});
