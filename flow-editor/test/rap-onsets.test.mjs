import assert from "node:assert/strict";
import { test } from "node:test";
import { detectRapAttacks } from "../src/rap-onsets.mjs";
import { detectVoiceAttacks } from "../src/voice-flow.mjs";

const rate = 16_000;

function makeAudio(samples) {
  return { length: samples.length, sampleRate: rate, numberOfChannels: 1, getChannelData: () => samples };
}

function rapPhrase(times) {
  const samples = new Float32Array(Math.ceil((times.at(-1) + 0.38) * rate));
  let syllable = 0;
  for (let frame = Math.ceil(times[0] * rate); frame < samples.length; frame += 1) {
    const second = frame / rate;
    while (second >= times[syllable + 1]) syllable += 1;
    const elapsed = second - times[syllable];
    const blend = Math.min(1, elapsed / 0.012);
    const phase = 2 * Math.PI * second * 151;
    const formant = (phone) => {
      const choice = (phone + 3) % 3;
      return 0.11 * Math.sin(phase) + 0.05 * Math.sin((choice + 3) * phase) +
        0.025 * Math.sin((choice + 8) * phase);
    };
    const weak = syllable % 5 === 2;
    const target = formant(syllable) * (weak ? 0.53 : 1);
    const prior = syllable > 0 ? formant(syllable - 1) * (syllable % 5 === 3 ? 0.53 : 1) : 0;
    const consonant = (weak ? 0.024 : 0.046) * Math.sin(2 * Math.PI * second * (1800 + syllable % 3 * 510)) *
      Math.max(0, Math.min(1, elapsed / 0.003, (0.017 - elapsed) / 0.009));
    const release = syllable === times.length - 1 ? Math.min(1, Math.max(0, (0.36 - elapsed) / 0.08)) : 1;
    samples[frame] = (prior * (1 - blend) + target * blend + consonant) * release;
  }
  return makeAudio(samples);
}

const starts = (attacks) => attacks.map(({ time }) => time);

for (const { description, beats, bpm } of [
  { description: "connected triplets", bpm: 160, beats: [0, 1 / 3, 2 / 3, 1, 4 / 3, 5 / 3, 2, 7 / 3, 8 / 3] },
  { description: "linked eighths followed by sixteenths", bpm: 150, beats: [0, 0.5, 1, 1.5, 2, 2.25, 2.5, 2.75] },
  { description: "fast connected weak syllables", bpm: 200, beats: Array.from({ length: 12 }, (_, index) => index * 0.125) },
]) {
  test(`preserves one attack per syllable in ${description}`, () => {
    const times = beats.map((beat) => 0.225 + beat * 60 / bpm);
    const audio = rapPhrase(times);
    const previous = starts(detectVoiceAttacks(audio));
    const actual = starts(detectRapAttacks(audio));
    const details = JSON.stringify({ times, previous, actual });
    assert.ok(previous.filter((start) => times.some((time) => Math.abs(start - time) <= 0.018)).length < times.length, details);
    assert.equal(actual.length, times.length, details);
    assert.ok(actual.every((start, index) => Math.abs(start - times[index]) <= 0.018), details);
  });
}

test("keeps a sustained vowel as one onset and ignores low residual noise", () => {
  let phase = 0;
  let noiseState = 11;
  const vowel = Float32Array.from({ length: 2 * rate }, (_, frame) => {
    const second = frame / rate - 0.25;
    if (second < 0 || second > 1.5) return 0;
    const tremolo = Math.sin(2 * Math.PI * second * 6);
    phase += 2 * Math.PI * 141 * 2 ** (tremolo * 0.8 / 12) / rate;
    const envelope = Math.min(1, second / 0.012, (1.5 - second) / 0.1) * (0.8 + 0.12 * tremolo);
    noiseState = (Math.imul(noiseState, 1664525) + 1013904223) >>> 0;
    return (0.1 * Math.sin(phase) + 0.06 * Math.sin(5 * phase) + 0.04 * Math.sin(9 * phase)) * envelope +
      (noiseState / 2 ** 32 - 0.5) * 0.004;
  });
  const detected = detectRapAttacks(makeAudio(vowel));
  assert.equal(detected.length, 1);
  assert.ok(Math.abs(detected[0].time - 0.25) <= 0.018);
  const noise = Float32Array.from({ length: rate / 2 }, (_, i) => 0.001 * Math.sin(i * 1.27) + 0.0003 * Math.sin(i * 0.13));
  assert.deepEqual(detectRapAttacks(makeAudio(noise)), []);
});

test("uses a single Hi-hat onset for a sibilant and the vowel that follows", () => {
  const onset = 0.2;
  const vowelDelay = 0.055;
  const samples = Float32Array.from({ length: rate }, (_, frame) => {
    const time = frame / rate - onset;
    const vowelTime = time - vowelDelay;
    const hissEnvelope = Math.max(0, Math.min(1, time / 0.004, (vowelDelay + 0.012 - time) / 0.018));
    const vowelEnvelope = Math.max(0, Math.min(1, vowelTime / 0.011, (0.2 - vowelTime) / 0.02));
    const hiss = 0.035 * Math.sin(2 * Math.PI * 3200 * time) * hissEnvelope;
    const vowel = (0.13 * Math.sin(2 * Math.PI * 170 * time) + 0.05 * Math.sin(2 * Math.PI * 510 * time)) * vowelEnvelope;
    return hiss + vowel;
  });
  const attacks = detectRapAttacks(makeAudio(samples));
  assert.equal(attacks.length, 1);
  assert.ok(Math.abs(attacks[0].time - onset) < 0.015);
  assert.ok(attacks[0].peak > 0.05, "the detected syllable retains the vowel's strength");
});
