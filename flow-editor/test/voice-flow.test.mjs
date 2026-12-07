import assert from "node:assert/strict";
import { test } from "node:test";
import { createBlankProject, createProjectHistory, projectBeats, replaceFlowEvents, validateProject } from "../src/project.mjs";
import { detectVoiceAttacks, detectVoiceOnsets, previewVoiceFlow } from "../src/voice-flow.mjs";
import { formantSyllables, mixedBeats, tripletBeats } from "./voice-fixture.mjs";

const project = { ...createBlankProject(), bars: 1, bpm: 120 };
const starts = (preview) => preview.events.map(({ start_beat }) => start_beat);

for (const { pattern, labels } of [
  { pattern: mixedBeats, labels: ["八分", "八分", "十六分", "十六分"] },
  { pattern: tripletBeats, labels: ["三连音", "三连音", "休止", "休止"] },
]) {
  test(`detects formant syllables and classifies ${labels.join(" / ")}`, () => {
    const times = pattern.map((beat) => 0.275 + beat / 2);
    const onsets = detectVoiceOnsets(formantSyllables(times));
    assert.equal(onsets.length, times.length);
    assert.ok(onsets.every((time, index) => Math.abs(time - times[index]) < 0.015));
    const preview = previewVoiceFlow(onsets, project, 0.275, true);
    assert.deepEqual(preview.measures, [labels]);
    assert.deepEqual(starts(preview), pattern);
    assert.equal(preview.uncertain, 0);
  });
}

test("distinguishes silence, out-of-range onsets, near-boundary attacks and off-grid timing", () => {
  assert.deepEqual(detectVoiceOnsets(formantSyllables([])), []);
  const exact = previewVoiceFlow([0.05, 0.24, 0.622, 2.5], project, 0.25, false);
  assert.deepEqual(starts(exact), [0, 0.744]);
  assert.equal(exact.outOfRange, 2);
  assert.equal(exact.uncertain, 0);
  const offGrid = previewVoiceFlow([0.116, 0.158], project, 0, true);
  assert.deepEqual(starts(offGrid), [0.232, 0.316]);
  assert.equal(offGrid.measures[0][0], "自由节奏");
  assert.equal(offGrid.uncertain, 1);
  const nearBeat = previewVoiceFlow([0.496, 0.745], project, 0, true);
  assert.deepEqual(starts(nearBeat), [1, 1.5]);
  assert.throws(() => previewVoiceFlow([], project, NaN, false), /第一拍/);
});

test("trims the lead-in and preserves dense hits, pauses, and relative strength", () => {
  const bpm = 180;
  const beats = [0, 1 / 3, 2 / 3, 1.5, 2, 2.25, 2.5, 2.75, 3, 3.25];
  const times = beats.map((beat) => 0.63 + beat * 60 / bpm);
  const recording = formantSyllables(times);
  const samples = recording.getChannelData(0);
  for (let i = 0; i < samples.length; i += 1) samples[i] += Math.sin(i * 1.31) * 0.001;
  for (let i = Math.round(times[1] * recording.sampleRate); i < Math.round(times[2] * recording.sampleRate); i += 1) {
    samples[i] *= 0.28;
  }
  const attacks = detectVoiceAttacks(recording, true);
  assert.equal(attacks.length, beats.length);
  assert.ok(attacks.every(({ time }, index) => Math.abs(time - times[index]) < 0.015));
  const result = previewVoiceFlow(attacks, { ...project, bpm }, attacks[0].time, true);
  assert.deepEqual(starts(result), beats);
  assert.equal(result.measures[0][0], "三连音");
  assert.equal(result.measures[0][2], "十六分");
  assert.ok(result.events[1].velocity < result.events[0].velocity - 20);
});

test("imports one undoable Flow replacement with valid serialized event data", () => {
  const endTime = projectBeats(project) / 2 - 0.02;
  const { events } = previewVoiceFlow([0, endTime], project, 0, true);
  const identified = events.map((event, index) => ({ ...event, id: String(index) }));
  const history = createProjectHistory(project);
  history.commit(replaceFlowEvents(project, identified));
  assert.deepEqual(history.value.tracks[0], project.tracks[0]);
  const roundTrip = validateProject(JSON.parse(JSON.stringify(history.value)));
  assert.deepEqual(roundTrip.tracks[1].events, identified);
  history.undo();
  assert.deepEqual(history.value, project);
  history.redo();
  assert.deepEqual(history.value, roundTrip);
  const kickOnly = { ...project, tracks: [project.tracks[0]] };
  assert.equal(replaceFlowEvents(kickOnly, identified).tracks[1].instrument, "hi_hat");
});
