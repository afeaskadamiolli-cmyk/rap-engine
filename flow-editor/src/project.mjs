import { trackAudio, voices } from "./sounds.mjs";
import { fillPattern, keepAsManual, STEPS_PER_BEAT } from "./patterns.mjs";

export const BEATS_PER_BAR = 4;
export const MIN_BPM = 40;
export const MAX_BPM = 240;
export const MAX_BARS = 600;

const instruments = new Set(["kick", "hi_hat", "snare"]);
const beatTolerance = 1e-9;
export const STEPS_PER_BAR = BEATS_PER_BAR * STEPS_PER_BEAT;

function validNumber(value, min, max) {
  return typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;
}

function objectValue(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function validateBars(bars) {
  if (!Number.isInteger(bars) || !validNumber(bars, 1, MAX_BARS)) {
    throw new RangeError("小节数必须为 1 至 600 的整数");
  }
}

function validatePattern(steps) {
  if (!Array.isArray(steps) || !steps.length || new Set(steps).size !== steps.length ||
    !Array.from(steps).every((step) => Number.isInteger(step) && validNumber(step, 0, STEPS_PER_BAR - 1))) {
    throw new RangeError("步进循环必须包含有效且不重复的步进格");
  }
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
  validateBars(project.bars);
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
    if (Object.hasOwn(track, "step_pattern")) validatePattern(track.step_pattern);
    if (Object.hasOwn(track, "audio")) {
      if (!objectValue(track.audio)) throw new TypeError("轨道试听配置必须为对象");
      const { volume, muted, voice } = trackAudio(track);
      if (!validNumber(volume, 0, 1) || typeof muted !== "boolean" || !Object.hasOwn(voices[track.instrument], voice)) {
        throw new RangeError("轨道音量、静音或音色无效");
      }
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
      if (Object.hasOwn(event, "pattern_generated") && event.pattern_generated !== true) {
        throw new TypeError("步进事件标记必须为 true");
      }
    }
  }
  return project;
}

export function setBpm(project, bpm) {
  return validateProject({ ...project, bpm });
}

export function createBlankProject() {
  return {
    schema_version: 1,
    bpm: 140,
    time_signature: [4, 4],
    bars: 4,
    tracks: [
      { id: "kick", instrument: "kick", events: [] },
      { id: "flow", instrument: "hi_hat", events: [] },
    ],
  };
}

export function setBars(project, bars) {
  validateBars(bars);
  if (bars === project.bars) return project;
  const tracks = project.tracks.map((track) => {
    if (!track.step_pattern) return track;
    const events = bars > project.bars
      ? fillPattern(track, BEATS_PER_BAR, project.bars, bars, track.step_pattern)
      : track.events.filter((event) => !event.pattern_generated ||
        event.start_beat + event.duration_beats <= bars * BEATS_PER_BAR);
    return { ...track, events };
  });
  return validateProject({ ...project, bars, tracks });
}

export function setStepPattern(project, trackId, steps) {
  const existing = project.tracks.find(({ id }) => id === trackId);
  if (Array.isArray(steps) && steps.length === 0) {
    if (!existing?.step_pattern) return project;
    const { step_pattern, ...manual } = existing;
    const tracks = project.tracks.map((track) => track === existing
      ? { ...manual, events: manual.events.map(keepAsManual) }
      : track);
    return validateProject({ ...project, tracks });
  }
  validatePattern(steps);
  const instrument = trackId === "flow" ? "hi_hat" : trackId;
  if (!existing && !instruments.has(instrument)) throw new TypeError("未找到指定轨道");
  const track = existing ?? { id: trackId, instrument, events: [] };
  const step_pattern = [...steps].sort((first, second) => first - second);
  const events = fillPattern(track, BEATS_PER_BAR, 0, project.bars, step_pattern, true);
  const updated = { ...track, step_pattern, events };
  const tracks = existing
    ? project.tracks.map((entry) => entry === existing ? updated : entry)
    : [...project.tracks, updated];
  return validateProject({ ...project, tracks });
}

export function setTrackAudio(project, trackId, changes) {
  const tracks = project.tracks.map((track) => track.id === trackId ?
    { ...track, audio: { ...trackAudio(track), ...changes } } : track);
  return validateProject({ ...project, tracks });
}

export function addEvent(project, trackId, event) {
  return withEvents(project, trackId, (events) => [...events, event]);
}

export function replaceFlowEvents(project, events, bars = project.bars) {
  const flow = project.tracks.find((track) => track.id === "flow");
  const { step_pattern, ...track } = flow ?? { id: "flow", instrument: "hi_hat" };
  const empty = { ...track, events: [] };
  const tracks = flow ? project.tracks.map((entry) => entry === flow ? empty : entry) : [...project.tracks, empty];
  const resized = setBars({ ...project, tracks }, bars);
  return withEvents(resized, "flow", () => [...events]);
}

export function editEvent(project, trackId, eventId, changes) {
  return withEvents(project, trackId, (events) => events.map((event) =>
    event.id === eventId ? { ...keepAsManual(event), ...changes, id: eventId } : event));
}

export function moveEvents(project, eventIds, delta) {
  return updateSelectedEvents(project, eventIds, (event) => ({
    ...keepAsManual(event), start_beat: Math.max(0, event.start_beat + delta),
  }));
}

export function removeEvents(project, eventIds) {
  return updateSelectedEvents(project, eventIds, () => undefined);
}

function updateSelectedEvents(project, eventIds, update) {
  const tracks = project.tracks.map((track) => {
    if (!track.events.some(({ id }) => eventIds.has(id))) return track;
    const events = track.events.map((event) => eventIds.has(event.id) ? update(event) : event)
      .filter(Boolean)
      .sort((first, second) => first.start_beat - second.start_beat);
    return { ...track, events };
  });
  return validateProject({ ...project, tracks });
}

export function removeEvent(project, trackId, eventId) {
  return withEvents(project, trackId, (events) => events.filter((event) => event.id !== eventId));
}

function withEvents(project, trackId, update) {
  const track = project.tracks.find((entry) => entry.id === trackId);
  if (!track) throw new TypeError("未找到指定轨道");
  const events = update(track.events);
  events.sort((first, second) => first.start_beat - second.start_beat);
  const tracks = project.tracks.map((entry) => entry === track ? { ...track, events } : entry);
  return validateProject({ ...project, tracks });
}

export function createProjectHistory(initial, limit = 50) {
  let current = validateProject(initial);
  const past = [];
  const future = [];
  return {
    get value() { return current; },
    get canUndo() { return past.length > 0; },
    get canRedo() { return future.length > 0; },
    commit(project) {
      if (current === project) return;
      validateProject(project);
      past.push(current);
      if (past.length > limit) past.shift();
      current = project;
      future.length = 0;
    },
    undo() {
      if (past.length === 0) return;
      future.push(current);
      current = past.pop();
    },
    redo() {
      if (future.length === 0) return;
      past.push(current);
      current = future.pop();
    },
  };
}

export function toggleEvent(project, trackId, startBeat, duration, id) {
  const track = project.tracks.find((entry) => entry.id === trackId);
  if (!track) {
    throw new TypeError("未找到指定轨道");
  }
  const matching = track.events.find((event) => Math.abs(event.start_beat - startBeat) < beatTolerance);
  if (matching) return removeEvent(project, trackId, matching.id);
  return addEvent(project, trackId, { id, start_beat: startBeat, duration_beats: duration, velocity: 100 });
}
