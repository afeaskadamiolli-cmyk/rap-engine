import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addEvent, createBlankProject, createProjectHistory, editEvent, moveEvents, removeEvent,
  replaceFlowEvents, setBars, setStepPattern, validateProject,
} from "../src/project.mjs";

const eachBeat = [0, 4, 8, 12];
const halfBeat = [0, 2, 4, 6, 8, 10, 12, 14];
const getTrack = (project, trackId = "kick") => project.tracks.find(({ id }) => id === trackId);
const starts = (events) => events.map(({ start_beat }) => start_beat);

test("step loops fill every beat or half beat in each measure", () => {
  const project = setStepPattern(createBlankProject(), "kick", eachBeat);
  const paired = setStepPattern(project, "flow", halfBeat);
  const kick = getTrack(paired).events;
  const flow = getTrack(paired, "flow").events;
  assert.deepEqual(starts(kick), Array.from({ length: 16 }, (_, index) => index));
  assert.deepEqual(starts(flow), Array.from({ length: 32 }, (_, index) => index / 2));
  assert.equal(new Set([...kick, ...flow].map(({ id }) => id)).size, 48);
});

test("extending a saved custom loop fills only new bars and keeps prior IDs, edits and rests", () => {
  const loop = [0, 5, 15];
  const manual = { id: "user-hit", start_beat: 1.25, duration_beats: 0.1, velocity: 75, text: "回" };
  const initial = addEvent(createBlankProject(), "kick", manual);
  const project = setStepPattern(initial, "kick", loop);
  assert.equal(getTrack(project).events.length, 12);
  assert.equal(getTrack(project).events.find(({ id }) => id === manual.id), manual);
  const [first, , third] = getTrack(project).events;
  const edited = editEvent(project, "kick", first.id, { velocity: 99 });
  const moved = moveEvents(edited, new Set([third.id]), -0.25);
  const rested = removeEvent(moved, "kick", getTrack(moved).events.find(({ start_beat }) => start_beat === 4).id);
  const saved = validateProject(JSON.parse(JSON.stringify(rested)));
  const oldEvents = getTrack(saved).events;
  const history = createProjectHistory(saved);
  history.commit(setBars(history.value, 6));
  const expanded = history.value;
  assert.deepEqual(getTrack(expanded).events.slice(0, oldEvents.length), oldEvents);
  assert.deepEqual(starts(getTrack(expanded).events.slice(oldEvents.length)), [16, 17.25, 19.75, 20, 21.25, 23.75]);
  assert.equal(getTrack(expanded, "flow").events.length, 0);
  history.undo();
  assert.deepEqual(history.value, saved);
  history.redo();
  assert.deepEqual(history.value, expanded);
});

test("updating or stopping a loop preserves manual notes and edited generated notes", () => {
  const project = setStepPattern(createBlankProject(), "kick", eachBeat);
  const [first, second] = getTrack(project).events;
  const edited = editEvent(project, "kick", second.id, { velocity: 42 });
  const changed = setStepPattern(edited, "kick", [0, 10]);
  const events = getTrack(changed).events;
  assert.equal(events[0].id, first.id);
  assert.deepEqual(events[1], { id: second.id, start_beat: 1, duration_beats: 0.25, velocity: 42 });
  assert.deepEqual(starts(events).slice(0, 3), [0, 1, 2.5]);
  const stopped = setStepPattern(changed, "kick", []);
  assert.equal(getTrack(stopped).step_pattern, undefined);
  assert.deepEqual(starts(getTrack(setBars(stopped, 5)).events), starts(events));
  assert.ok(getTrack(stopped).events.every(({ pattern_generated }) => pattern_generated === undefined));
});

test("voice replacement preserves and extends other track loops while superseding the Flow loop", () => {
  const project = setStepPattern(setStepPattern(createBlankProject(), "flow", eachBeat), "snare", [4, 12]);
  const oneHit = { id: "voice", start_beat: 16.25, duration_beats: 0.2, velocity: 100 };
  const replaced = replaceFlowEvents(project, [oneHit], 5);
  assert.deepEqual(getTrack(replaced, "flow").events, [oneHit]);
  assert.equal(getTrack(replaced, "flow").step_pattern, undefined);
  assert.deepEqual(starts(getTrack(replaced, "snare").events).slice(-2), [17, 19]);
  assert.deepEqual(getTrack(setBars(replaced, 6), "flow").events, [oneHit]);
});

test("shortening removes generated notes after the new end and protects manual notes", () => {
  const project = setStepPattern(createBlankProject(), "kick", [15]);
  assert.deepEqual(starts(getTrack(setBars(project, 2)).events), [3.75, 7.75]);
  const edited = editEvent(project, "kick", getTrack(project).events.at(-1).id, { velocity: 80 });
  assert.throws(() => setBars(edited, 2), /起点/);
  assert.throws(() => setBars(project, 601), /小节/);
});

test("pattern validation rejects non-integer, out of range, duplicated and malformed saved grids", () => {
  const project = createBlankProject();
  for (const steps of [[16], [-1], [0.5], [4, 4], Array(1), null, "8"]) {
    assert.throws(() => setStepPattern(project, "kick", steps), /步进/);
  }
  project.tracks[0].step_pattern = [];
  assert.throws(() => validateProject(project), /步进/);
});
