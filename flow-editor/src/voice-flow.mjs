import { BEATS_PER_BAR, projectBeats, secondsToBeats } from "./project.mjs";

const silenceFloor = 0.0005;
const subdivisions = [
  { slots: 1, label: "四分位置" },
  { slots: 2, label: "八分" },
  { slots: 3, label: "三连音" },
  { slots: 4, label: "十六分" },
  { slots: 8, label: "三十二分" },
];

export function detectVoiceAttacks(buffer, percussive = false) {
  const rate = buffer.sampleRate;
  const frameSeconds = percussive ? 0.0025 : 0.005;
  const minimumOnsetSpacing = percussive ? 0.034 : 0.055;
  const gapBeforeRestart = percussive ? 0.012 : 0.02;
  const minSoundSeconds = percussive ? 0.01 : 0.02;
  const frameSize = Math.round(rate * frameSeconds);
  const frameTime = frameSize / rate;
  const levels = new Float32Array(Math.ceil(buffer.length / frameSize));
  const accents = new Float32Array(levels.length);
  // Take the loudest channel per frame so inverted stereo channels still work.
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const samples = buffer.getChannelData(channel);
    for (let frame = 0; frame < levels.length; frame += 1) {
      const start = frame * frameSize;
      const end = Math.min(start + frameSize, samples.length);
      let energy = 0;
      let attackEnergy = 0;
      let previous = samples[start - 1] ?? 0;
      for (let index = start; index < end; index += 1) {
        const sample = samples[index];
        const emphasis = sample - 0.92 * previous;
        energy += sample * sample;
        attackEnergy += emphasis * emphasis;
        previous = sample;
      }
      const sampleCount = end - start;
      levels[frame] = Math.max(levels[frame], Math.sqrt(energy / sampleCount));
      accents[frame] = Math.max(accents[frame], Math.sqrt(attackEnergy / sampleCount));
    }
  }
  const sorted = levels.slice().sort();
  const floor = sorted[Math.floor(sorted.length * 0.15)] ?? 0;
  const peak = sorted.at(-1) ?? 0;
  // A fixed relative gate turns continuous room noise into repeated attacks.
  const baselineGate = percussive
    ? Math.max(silenceFloor, floor * 2.8, peak * 0.035)
    : Math.max(silenceFloor, Math.min(floor * 2.8, peak * 0.22), peak * 0.035);
  let gate = baselineGate;
  const noiseWindow = Math.round(0.09 / frameTime);
  const onsets = [];
  let quietFrames = Infinity;
  let lastOnset = -Infinity;
  let previousPeak = 0;
  for (let frame = 0; frame < levels.length; frame += 1) {
    if (percussive && frame % 8 === 0) {
      const neighborhood = levels.slice(Math.max(0, frame - noiseWindow), frame + noiseWindow + 1).sort();
      const localFloor = neighborhood[Math.floor(neighborhood.length * 0.15)];
      gate = Math.max(baselineGate, Math.min(localFloor * 2.5, peak * 0.13));
    }
    const time = frame * frameTime;
    const level = levels[frame];
    if (level < gate) {
      quietFrames += 1;
      continue;
    }
    const restart = quietFrames * frameTime >= gapBeforeRestart;
    if (!percussive || !restart || time - lastOnset < minimumOnsetSpacing) quietFrames = 0;
    if (time - lastOnset < minimumOnsetSpacing) continue;
    const reference = Math.max(accents[frame - 2] ?? 0, accents[frame - 3] ?? 0, gate * 0.2);
    const attack = level > gate * 1.8 && accents[frame] > reference * 2.35 &&
      (accents[frame + 1] ?? 0) > reference * 1.6;
    const valley = percussive && frame >= 4 &&
      Math.max(...levels.subarray(frame - 4, frame)) < Math.min(level / 2.1, previousPeak * 0.32);
    if (!restart && !attack && !valley) continue;
    const requiredFrames = Math.ceil(minSoundSeconds / frameTime);
    const following = levels.subarray(frame, frame + requiredFrames + (percussive ? 2 : 0));
    if (following.filter((volume) => volume >= gate).length < requiredFrames) continue;
    const peakWindow = levels.subarray(frame, frame + Math.ceil(0.032 / frameTime));
    previousPeak = Math.max(...peakWindow);
    let onsetFrame = frame;
    if (percussive) {
      const firstFrame = Math.max(0, frame - Math.round(0.022 / frameTime));
      const localFloor = Math.max(gate * 0.28, previousPeak * 0.045);
      let weakest = levels[frame];
      for (let index = frame - 1; index >= firstFrame; index -= 1) {
        if (levels[index] < localFloor || levels[index] > weakest * 2.8 ||
            index * frameTime - lastOnset < minimumOnsetSpacing) break;
        weakest = Math.min(weakest, levels[index]);
        onsetFrame = index;
      }
    }
    lastOnset = onsetFrame * frameTime;
    onsets.push({ time: lastOnset, peak: previousPeak });
    quietFrames = 0;
  }
  return onsets;
}

export function detectVoiceOnsets(buffer) {
  return detectVoiceAttacks(buffer).map(({ time }) => time);
}

function classifyBeat(onsets, beat, tolerance) {
  if (!onsets.length) return { label: "休止", slots: 0, positions: [] };
  let best;
  for (const { slots, label } of subdivisions) {
    const gridTolerance = Math.min(tolerance, 0.32 / slots);
    const positions = onsets.map((onset) => Math.round((onset - beat) * slots));
    const fits = positions.every((position, index) =>
      position >= 0 && position < slots && Math.abs(onsets[index] - beat - position / slots) <= gridTolerance &&
      (index === 0 || position > positions[index - 1]));
    if (fits) {
      const display = onsets.length < slots ? label + "（有空位）" : label;
      const snapped = positions.map((position) => beat + position / slots);
      const error = onsets.reduce((sum, onset, index) => sum + Math.abs(onset - snapped[index]), 0) / onsets.length;
      // Keep the simpler grid unless a denser grid is meaningfully closer.
      if (!best || error < best.error - 0.014) best = { label: display, slots, positions: snapped, error };
    }
  }
  return best ?? { label: "自由节奏", slots: null, positions: onsets };
}

export function previewVoiceFlow(onsets, project, downbeatSeconds, snapToGrid, { strictStart = false } = {}) {
  if (!Number.isFinite(downbeatSeconds)) throw new RangeError("请输入有效的第一拍位置。");
  const totalBeats = projectBeats(project);
  const tolerance = Math.min(0.085, secondsToBeats(0.04, project.bpm));
  const beats = Array.from({ length: totalBeats }, () => []);
  const strengths = Array.from({ length: totalBeats }, () => []);
  const peak = onsets.reduce((maximum, onset) => Math.max(maximum, onset.peak ?? 0), 0);
  let outOfRange = 0;
  for (const onset of onsets) {
    const time = typeof onset === "number" ? onset : onset.time;
    const relativeTime = time - downbeatSeconds;
    const rawBeat = Math.sign(relativeTime) * secondsToBeats(Math.abs(relativeTime), project.bpm);
    if (rawBeat < (strictStart ? 0 : -tolerance) || rawBeat >= totalBeats) {
      outOfRange += 1;
      continue;
    }
    const position = Math.max(0, rawBeat);
    const boundary = Math.round(position);
    const nearBeat = boundary < totalBeats && Math.abs(position - boundary) <= tolerance;
    const bucket = nearBeat ? boundary : Math.floor(position);
    beats[bucket].push(position);
    strengths[bucket].push(peak && onset.peak != null ? Math.round(45 + 82 * Math.sqrt(onset.peak / peak)) : 100);
  }
  const classified = beats.map((positions, beat) => classifyBeat(positions, beat, tolerance));
  const uncertain = classified.filter(({ slots }) => slots === null).length;
  const hits = classified.flatMap((result, beat) => (snapToGrid ? result.positions : beats[beat])
    .map((position, index) => ({ position, velocity: strengths[beat][index] })))
    .sort((first, second) => first.position - second.position)
    .filter((hit, index, sorted) => hit.position !== sorted[index + 1]?.position);
  const events = hits.map(({ position, velocity }, index) => {
    const next = hits[index + 1]?.position ?? totalBeats;
    return {
      start_beat: position,
      duration_beats: Math.min(0.12, next - position),
      velocity,
    };
  });
  const measures = [];
  for (let index = 0; index < classified.length; index += BEATS_PER_BAR) {
    measures.push(classified.slice(index, index + BEATS_PER_BAR).map(({ label }) => label));
  }
  return { events, measures, hitCounts: beats.map((positions) => positions.length), outOfRange, uncertain };
}
