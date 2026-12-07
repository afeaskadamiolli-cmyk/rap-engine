import { BEATS_PER_BAR, projectBeats, secondsToBeats } from "./project.mjs";

const frameSeconds = 0.005;
const minimumOnsetSpacing = 0.055;
const gapBeforeRestart = 0.02;
const minSoundSeconds = 0.02;
const silenceFloor = 0.0005;
const subdivisions = [
  { slots: 1, label: "四分位置" },
  { slots: 2, label: "八分" },
  { slots: 3, label: "三连音" },
  { slots: 4, label: "十六分" },
  { slots: 8, label: "三十二分" },
];

export function detectVoiceOnsets(buffer) {
  const rate = buffer.sampleRate;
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
  const gate = Math.max(silenceFloor, Math.min(floor * 2.8, peak * 0.22), peak * 0.035);
  const onsets = [];
  let quietFrames = Infinity;
  let lastOnset = -Infinity;
  for (let frame = 0; frame < levels.length; frame += 1) {
    const time = frame * frameTime;
    const level = levels[frame];
    if (level < gate) {
      quietFrames += 1;
      continue;
    }
    const restart = quietFrames * frameTime >= gapBeforeRestart;
    quietFrames = 0;
    if (time - lastOnset < minimumOnsetSpacing) continue;
    const reference = Math.max(accents[frame - 2] ?? 0, accents[frame - 3] ?? 0, gate * 0.2);
    const attack = level > gate * 1.8 && accents[frame] > reference * 2.35 &&
      (accents[frame + 1] ?? 0) > reference * 1.6;
    if (!restart && !attack) continue;
    const following = levels.subarray(frame, frame + Math.ceil(minSoundSeconds / frameTime));
    if (following.length * frameTime < minSoundSeconds || following.some((volume) => volume < gate)) continue;
    onsets.push(time);
    lastOnset = time;
  }
  return onsets;
}

function classifyBeat(onsets, beat, tolerance) {
  if (!onsets.length) return { label: "休止", slots: 0, positions: [] };
  for (const { slots, label } of subdivisions) {
    const gridTolerance = Math.min(tolerance, 0.32 / slots);
    const positions = onsets.map((onset) => Math.round((onset - beat) * slots));
    const fits = positions.every((position, index) =>
      position >= 0 && position < slots && Math.abs(onsets[index] - beat - position / slots) <= gridTolerance &&
      (index === 0 || position > positions[index - 1]));
    if (fits) {
      const display = onsets.length < slots ? label + "（有空位）" : label;
      return { label: display, slots, positions: positions.map((position) => beat + position / slots) };
    }
  }
  return { label: "自由节奏", slots: null, positions: onsets };
}

export function previewVoiceFlow(onsets, project, downbeatSeconds, snapToGrid) {
  if (!Number.isFinite(downbeatSeconds)) throw new RangeError("请输入有效的第一拍位置。");
  const totalBeats = projectBeats(project);
  const tolerance = Math.min(0.085, secondsToBeats(0.04, project.bpm));
  const beats = Array.from({ length: totalBeats }, () => []);
  let outOfRange = 0;
  for (const onset of onsets) {
    const relativeTime = onset - downbeatSeconds;
    const rawBeat = Math.sign(relativeTime) * secondsToBeats(Math.abs(relativeTime), project.bpm);
    if (rawBeat < -tolerance || rawBeat >= totalBeats) {
      outOfRange += 1;
      continue;
    }
    const position = Math.max(0, rawBeat);
    const boundary = Math.round(position);
    const nearBeat = boundary < totalBeats && Math.abs(position - boundary) <= tolerance;
    const bucket = nearBeat ? boundary : Math.floor(position);
    beats[bucket].push(position);
  }
  const classified = beats.map((positions, beat) => classifyBeat(positions, beat, tolerance));
  const uncertain = classified.filter(({ slots }) => slots === null).length;
  const positions = classified.flatMap((result, beat) => snapToGrid ? result.positions : beats[beat])
    .sort((first, second) => first - second);
  const events = positions.map((position, index) => {
    const next = positions[index + 1] ?? totalBeats;
    return {
      start_beat: position,
      duration_beats: Math.min(0.12, next - position),
      velocity: 100,
    };
  });
  const measures = [];
  for (let index = 0; index < classified.length; index += BEATS_PER_BAR) {
    measures.push(classified.slice(index, index + BEATS_PER_BAR).map(({ label }) => label));
  }
  return { events, measures, outOfRange, uncertain };
}
