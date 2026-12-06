export const BEATS_PER_BAR = 4;
export const MIN_BPM = 40;
export const MAX_BPM = 240;
export const MAX_BARS = 16;

const instruments = new Set(["kick", "hi_hat", "snare"]);
const beatTolerance = 1e-9;

function validNumber(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function objectValue(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

export function projectBeats(project) {
  return project.bars * BEATS_PER_BAR;
}

export function beatsToSeconds(beats, bpm) {
  if (!validNumber(beats, 0, Infinity) || !validNumber(bpm, MIN_BPM, MAX_BPM)) {
    throw new RangeError("拍数或 BPM 超出范围");
  }
  return (beats * 60) / bpm;
}

export function secondsToBeats(seconds, bpm) {
  if (!validNumber(seconds, 0, Infinity) || !validNumber(bpm, MIN_BPM, MAX_BPM)) {
    throw new RangeError("秒数或 BPM 超出范围");
  }
  return (seconds * bpm) / 60;
}

export function validateProject(project) {
  if (!objectValue(project) || project.schema_version !== 1) {
    throw new TypeError("工程必须使用 schema_version 1");
  }
  if (!validNumber(project.bpm, MIN_BPM, MAX_BPM)) {
    throw new RangeError("BPM 必须介于 40 至 240");
  }
  const signature = project.time_signature;
  if (!Array.isArray(signature) || signature.length !== 2 || signature[0] !== 4 || signature[1] !== 4) {
    throw new RangeError("工程拍号必须为 4/4");
  }
  if (!Number.isInteger(project.bars) || !validNumber(project.bars, 1, MAX_BARS)) {
    throw new RangeError("小节数必须为 1 至 16 的整数");
  }
  if (!Array.isArray(project.tracks) || project.tracks.length === 0) {
    throw new TypeError("工程必须包含轨道");
  }
  const trackIds = new Set();
  const eventIds = new Set();
  const totalBeats = projectBeats(project);
  for (const track of project.tracks) {
    if (!objectValue(track) || !nonEmptyString(track.id) || trackIds.has(track.id)) {
      throw new TypeError("轨道 ID 必须存在且唯一");
    }
    trackIds.add(track.id);
    if (!instruments.has(track.instrument) || !Array.isArray(track.events)) {
      throw new TypeError("轨道必须使用已知音色并包含事件数组");
    }
    for (const event of track.events) {
      if (!objectValue(event) || !nonEmptyString(event.id) || eventIds.has(event.id)) {
        throw new TypeError("事件 ID 必须存在且唯一");
      }
      eventIds.add(event.id);
      if (!validNumber(event.start_beat, 0, totalBeats) || event.start_beat === totalBeats) {
        throw new RangeError("事件起点超出工程范围");
      }
      if (!validNumber(event.duration_beats, 0, totalBeats) || event.duration_beats === 0 ||
        event.start_beat + event.duration_beats > totalBeats + beatTolerance) {
        throw new RangeError("事件长度必须为正且在工程范围内");
      }
      if (!Number.isInteger(event.velocity) || !validNumber(event.velocity, 0, 127)) {
        throw new RangeError("事件力度必须为 0 至 127 的整数");
      }
      if (Object.hasOwn(event, "text") && typeof event.text !== "string") {
        throw new TypeError("事件文字必须为字符串");
      }
    }
  }
  return project;
}

export function setBpm(project, bpm) {
  return validateProject({ ...project, bpm });
}

export function toggleEvent(project, trackId, startBeat, duration, id) {
  const track = project.tracks.find((entry) => entry.id === trackId);
  if (!track) {
    throw new TypeError("未找到指定轨道");
  }
  const matching = track.events.find((event) => Math.abs(event.start_beat - startBeat) < beatTolerance);
  const events = matching
    ? track.events.filter((event) => event.id !== matching.id)
    : [...track.events, { id, start_beat: startBeat, duration_beats: duration, velocity: 100 }];
  events.sort((first, second) => first.start_beat - second.start_beat);
  const tracks = project.tracks.map((entry) => entry === track ? { ...track, events } : entry);
  return validateProject({ ...project, tracks });
}
