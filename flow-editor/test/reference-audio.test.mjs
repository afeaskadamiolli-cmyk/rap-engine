import assert from "node:assert/strict";
import test from "node:test";
import {
  createReferenceClip, editReferenceClip, estimateReferenceDownbeat, referencePeaks,
  referencePlaybackEvents, referenceStereo,
} from "../src/reference-audio.mjs";

function sampleClip() {
  const pcm = [Float32Array.from([1, 0, -2, 3, 4, 0, 6, 0]), Float32Array.from([0, 0, 5, 0, 1, 2, 0, 7])];
  const buffer = { length: 8, sampleRate: 4, numberOfChannels: 2, getChannelData: (channel) => pcm[channel] };
  return { ...createReferenceClip(buffer), downbeat: 3 };
}

test("crop and ripple-delete slice stereo PCM, preserve the source and carry the first-beat position", () => {
  const clip = sampleClip();
  const cropped = editReferenceClip(clip, 0.5, 1.75, "crop");
  assert.equal(cropped.downbeat, 1);
  assert.deepEqual(referenceStereo(cropped).map((channel) => [...channel]), [[-2, 3, 4, 0, 6], [5, 0, 1, 2, 0]]);
  const deleted = editReferenceClip(clip, 0.5, 1.25, "delete");
  assert.equal(deleted.downbeat, 2);
  assert.deepEqual(referenceStereo(deleted).map((channel) => [...channel]), [[1, 0, 0, 6, 0], [0, 0, 2, 0, 7]]);
  assert.deepEqual([...referencePeaks(deleted, 2)], [2, 7]);
  assert.deepEqual([...referenceStereo(clip)[0]], [1, 0, -2, 3, 4, 0, 6, 0]);
  assert.throws(() => editReferenceClip(clip, 0, 2, "delete"), /移除当前音频/);
  assert.throws(() => editReferenceClip(clip, 1, 0, "crop"), /选区/);
});

test("reference slices align to the downbeat and the selected beat range across an edit seam", () => {
  const clip = { ...editReferenceClip(sampleClip(), 0.5, 1.25, "delete"), downbeat: 0 };
  assert.deepEqual(referencePlaybackEvents(clip, 0.25, 0.75), [
    { kind: "reference", second: 0, offset: 0.25, duration: 0.25 },
    { kind: "reference", second: 0.25, offset: 1.25, duration: 0.5 },
  ]);
  assert.deepEqual(referencePlaybackEvents({ ...clip, downbeat: 2 }, 0.25, 1), [
    { kind: "reference", second: 0, offset: 1.5, duration: 0.5 },
  ]);
  assert.deepEqual(referencePlaybackEvents(clip, 2, 0.5), []);
});

test("downbeat assistance chooses the strongest repeating phase at the configured BPM", () => {
  const clip = sampleClip();
  const onsets = [0.25, 0.75, 1.25, 1.75, 2.25].map((time, index) => ({
    time, peak: index === 2 ? 2 : 1,
  }));
  assert.equal(estimateReferenceDownbeat(clip, 120, () => onsets), 0.25);
  assert.throws(() => estimateReferenceDownbeat(clip, 300, () => onsets), /BPM/);
});
