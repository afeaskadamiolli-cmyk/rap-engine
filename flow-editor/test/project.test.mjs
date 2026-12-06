import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  addEvent, beatsToSeconds, createBlankProject, createProjectHistory, editEvent, projectBeats,
  secondsToBeats, setBars, setBpm, toggleEvent, validateProject,
} from "../src/project.mjs";

const demo = JSON.parse(await readFile(new URL("../examples/four-bars.json", import.meta.url), "utf8"));

test("the preset has four 4/4 bars, eight kicks, and seventeen Flow events", () => {
  assert.equal(validateProject(demo), demo);
  assert.equal(projectBeats(demo), 16);
  assert.deepEqual(demo.tracks.map((track) => [track.id, track.events.length]), [
    ["kick", 8],
    ["flow", 17],
  ]);
});

test("beat and time conversion preserves a triplet and accepts BPM bounds", () => {
  assert.equal(beatsToSeconds(16, 120), 8);
  assert.equal(beatsToSeconds(4, 40), 6);
  assert.equal(beatsToSeconds(4, 240), 1);
  assert.ok(Math.abs(secondsToBeats(beatsToSeconds(1 / 3, 140), 140) - 1 / 3) < 1e-12);
  assert.throws(() => secondsToBeats(-1, 120), /秒数/);
});

test("editing tempo preserves event beat positions and changes playback duration", () => {
  const slower = setBpm(demo, 80);
  assert.deepEqual(slower.tracks, demo.tracks);
  assert.equal(demo.bpm, 140);
  assert.equal(slower.bpm, 80);
  assert.equal(beatsToSeconds(projectBeats(slower), slower.bpm), 12);
  for (const invalid of [39, 241, NaN, "140"]) {
    assert.throws(() => setBpm(demo, invalid), /BPM/);
  }
});

test("toggling an empty and occupied grid location updates just that track", () => {
  const added = toggleEvent(demo, "flow", 0.25, 0.25, "test-note");
  assert.equal(added.tracks[0], demo.tracks[0]);
  assert.deepEqual(added.tracks[1].events[0], {
    id: "test-note", start_beat: 0.25, duration_beats: 0.25, velocity: 100,
  });
  const removed = toggleEvent(added, "flow", 0.25, 0.25, "unused");
  assert.deepEqual(removed, demo);
});

test("validation rejects invalid version, meter, range, track IDs and event IDs", () => {
  assert.throws(() => validateProject({ ...demo, schema_version: 2 }), /schema_version/);
  assert.throws(() => validateProject({ ...demo, time_signature: [3, 4] }), /4\/4/);
  assert.throws(() => validateProject({ ...demo, bars: 0 }), /小节数/);
  assert.throws(() => validateProject({ ...demo, tracks: [demo.tracks[0], demo.tracks[0]] }), /轨道 ID/);
  assert.throws(() => toggleEvent(demo, "flow", 0.25, 0.25, "k1"), /事件 ID/);
  assert.throws(() => toggleEvent(demo, "flow", -1, 0.25, "bad"), /起点/);
  assert.throws(() => toggleEvent(demo, "flow", 16, 0.25, "bad"), /起点/);
  assert.throws(() => toggleEvent(demo, "flow", 15.75, 0.5, "bad"), /长度/);
  assert.throws(() => toggleEvent(demo, "flow", 0.25, 0, "bad"), /长度/);
});

test("triplet timing, optional text and zero velocity survive JSON round trips", () => {
  const project = structuredClone(demo);
  project.tracks[1].events.push({
    id: "triplet",
    start_beat: 15 + 2 / 3,
    duration_beats: 1 / 3,
    velocity: 0,
    text: "停",
  });
  assert.deepEqual(validateProject(JSON.parse(JSON.stringify(project))), project);
  project.tracks[1].events.at(-1).velocity = 128;
  assert.throws(() => validateProject(project), /力度/);
});

test("events retain extension fields and boundaries when edited", () => {
  const project = setBars(createBlankProject(), 16);
  const event = { id: "late", start_beat: 63, duration_beats: 1, velocity: 82, user_tag: "preserved" };
  const added = addEvent(project, "flow", event);
  assert.deepEqual(added.tracks[1].events, [event]);
  const modified = editEvent(added, "flow", event.id, { start_beat: 60.33, text: "回" });
  assert.deepEqual(modified.tracks[1].events, [{ ...event, start_beat: 60.33, text: "回" }]);
  assert.throws(() => setBars(modified, 15), /起点/);
  assert.throws(() => editEvent(modified, "flow", event.id, { duration_beats: -0.2 }), /长度/);
  assert.deepEqual(added.tracks[1].events, [event]);
});

test("undo and redo preserve 50 edits and discard redo on a new edit", () => {
  const history = createProjectHistory(demo);
  for (let index = 80; index <= 130; index += 1) history.commit(setBpm(history.value, index));
  for (let index = 0; index < 50; index += 1) history.undo();
  assert.equal(history.value.bpm, 80);
  assert.equal(history.canUndo, false);
  for (let index = 0; index < 50; index += 1) history.redo();
  assert.equal(history.value.bpm, 130);
  assert.equal(history.canRedo, false);
  history.undo();
  history.commit(setBpm(history.value, 117));
  assert.equal(history.canRedo, false);
  assert.equal(history.value.bpm, 117);
});
