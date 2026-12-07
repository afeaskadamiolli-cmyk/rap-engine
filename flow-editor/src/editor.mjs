import {
  BEATS_PER_BAR, addEvent, beatsToSeconds, secondsToBeats, createBlankProject, createProjectHistory,
  editEvent, MAX_BARS, MAX_BPM, MIN_BPM, moveEvents, projectBeats, removeEvent, removeEvents, replaceFlowEvents,
  setBars, setBpm, setTrackAudio, validateProject,
} from "./project.mjs";
import { trackAudio, voices } from "./sounds.mjs";
import { createTransport, playbackPlan } from "./transport.mjs";
import { connectVoicePanel } from "./voice-panel.mjs";
import { connectPatternPanel } from "./pattern-panel.mjs";
import { connectReferencePanel } from "./reference-panel.mjs";
import { analyzeAudio } from "./voice-audio.mjs";
import { referenceStereo } from "./reference-audio.mjs";

const names = { kick: "Kick", hi_hat: "Hi-hat", snare: "Snare" };
const saveKey = "rapengine.flow.project.v1";
const secondsFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
const $ = (id) => document.getElementById(id);
const sequencer = $("sequencer");
const error = $("error");
const bpm = $("bpm");
const bars = $("bars");
const subdivisionInput = $("subdivision");
const snap = $("snap");
const timelineScroll = document.querySelector(".timeline-scroll");
const fields = {
  start_beat: $("event-start"),
  duration_beats: $("event-duration"),
  velocity: $("event-velocity"),
  text: $("event-text"),
};
let history;
let selection = new Set();
let drag;
let marquee;
let rulerDrag;
let referenceSeek;
let context;
let transport;
let frame;
let startingPlayback = false;
let playbackRequest = 0;
let range = { start: 0, end: 16, loop: false };
let cursor = 0;
let cursorOverride = false;
let voicePanel;
let referencePanel;
let refreshPatternPanel;
let timelineZoom = 1;
let gridLayout;
let rulerGrid;
let trackRows = new Map();
let playheads = [];

function updateTimelineZoom() {
  const subdivision = Number(subdivisionInput.value);
  const barWidth = Math.max(160, BEATS_PER_BAR * subdivision * 13) * timelineZoom;
  sequencer.style.minWidth = `${120 + history.value.bars * barWidth}px`;
  $("timeline-zoom").value = `${Math.round(timelineZoom * 100)}%`;
}

function zoomTimeline(scale, clientX) {
  if (scale === timelineZoom || drag || marquee || rulerDrag) return;
  const before = rulerGrid.getBoundingClientRect();
  const scroll = timelineScroll.getBoundingClientRect();
  const anchor = Math.max(scroll.left + 120, clientX);
  const fraction = clamp((anchor - before.left) / before.width, 0, 1);
  timelineZoom = scale;
  updateTimelineZoom();
  timelineScroll.scrollLeft += fraction * (rulerGrid.getBoundingClientRect().width - before.width);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function selectedEvent() {
  if (selection.size !== 1) return undefined;
  for (const track of history.value.tracks) {
    const event = track.events.find(({ id }) => selection.has(id));
    if (event) return { trackId: track.id, event };
  }
}

function save() {
  const status = $("save-status");
  try {
    localStorage.setItem(saveKey, JSON.stringify(history.value));
    status.textContent = "已保存到此浏览器";
  } catch {
    status.textContent = "浏览器保存失败，请导出 JSON。";
  }
}

function renderInspector() {
  const current = selectedEvent();
  $("selection-help").hidden = Boolean(current);
  $("selection-help").textContent = selection.size > 1 ? `已选中 ${selection.size} 个事件。` : "在时间轴选择一个事件。";
  $("remove-selected").hidden = selection.size < 2;
  $("event-fields").hidden = !current;
  if (!current) return;
  const { event } = current;
  for (const [key, input] of Object.entries(fields)) input.value = event[key] ?? "";
}

function renderSummary() {
  const project = history.value;
  const totalEvents = project.tracks.reduce((count, track) => count + track.events.length, 0);
  const seconds = secondsFormat.format(beatsToSeconds(projectBeats(project), project.bpm));
  $("summary").textContent = project.bars + " 小节 · " + totalEvents + " 个事件 · " + seconds + " 秒";
  bpm.value = project.bpm;
  bars.value = project.bars;
  $("undo").disabled = !history.canUndo;
  $("redo").disabled = !history.canRedo;
  renderInspector();
}

function positionNote(note, start, duration) {
  const beats = projectBeats(history.value);
  note.style.setProperty("--note-start", (100 * start / beats) + "%");
  note.style.setProperty("--note-duration", (100 * duration / beats) + "%");
}

function makeNote(name, event, lane) {
  const note = element("button", "note");
  note.type = "button";
  note.dataset.eventId = event.id;
  note.style.setProperty("--note-lane", lane);
  note.setAttribute("aria-label", name + "，第 " + event.start_beat + " 拍，力度 " + event.velocity +
    (event.text ? "，" + event.text : ""));
  note.setAttribute("aria-pressed", String(selection.has(event.id)));
  note.style.setProperty("--note-strength", String(0.33 + 0.67 * event.velocity / 127));
  positionNote(note, event.start_beat, event.duration_beats);
  note.append(element("span", "note-text", event.text || ""), element("span", "note-handle"));
  return note;
}

function makeBar(count, start, trackName, subdivision) {
  const bar = element("div", "beat-bar");
  for (let step = 0; step < count; step += 1) {
    const kind = step === 0 ? " bar-start" : step % subdivision === 0 ? " beat-start" : "";
    const cell = element("button", "cell" + kind);
    cell.type = "button";
    cell.dataset.step = String(start + step);
    cell.setAttribute("aria-label", trackName + "，第 " + (start / count + 1) + " 小节第 " + (step + 1) + " 格");
    bar.append(cell);
  }
  return bar;
}

function buildGrid(project, subdivision) {
  const barSteps = BEATS_PER_BAR * subdivision;
  sequencer.style.setProperty("--bars", project.bars);
  sequencer.style.setProperty("--bar-steps", barSteps);
  updateTimelineZoom();
  const ruler = element("div", "sequence-row");
  ruler.append(element("div", "ruler-label", "轨道"));
  rulerGrid = element("div", "ruler-grid");
  rulerGrid.tabIndex = 0;
  rulerGrid.setAttribute("role", "slider");
  rulerGrid.setAttribute("aria-label", "播放位置（拍）");
  rulerGrid.setAttribute("aria-valuemin", "0");
  rulerGrid.setAttribute("aria-valuemax", String(projectBeats(project)));
  for (let bar = 0; bar < project.bars; bar += 1) {
    const label = element("div", "ruler-bar");
    label.append(element("strong", "bar-number", String(bar + 1).padStart(2, "0")));
    for (let beat = 1; beat < BEATS_PER_BAR; beat += 1) {
      label.append(element("span", "beat-number", (bar + 1) + "." + (beat + 1)));
    }
    rulerGrid.append(label);
  }
  rulerGrid.append(element("div", "playback-range"));
  playheads = [element("div", "playhead")];
  rulerGrid.append(playheads[0]);
  ruler.append(rulerGrid);
  const rows = document.createDocumentFragment();
  rows.append(ruler);
  trackRows = new Map();

  for (const track of project.tracks) {
    const trackName = track.id === "flow" ? "Flow" : names[track.instrument];
    const row = element("div", "sequence-row");
    row.dataset.track = track.id;
    row.dataset.instrument = track.instrument;
    const label = element("div", "track-label");
    label.append(element("span", "track-dot"), element("strong", "track-name", trackName));
    if (trackName === "Flow") label.append(element("small", "instrument", names[track.instrument]));
    row.append(label);
    const grid = element("div", "step-grid");
    for (let bar = 0; bar < project.bars; bar += 1) {
      grid.append(makeBar(barSteps, bar * barSteps, trackName, subdivision));
    }
    const notes = element("div", "notes");
    const playhead = element("div", "playhead");
    playheads.push(playhead);
    grid.append(notes, playhead);
    row.append(grid);
    rows.append(row);
    trackRows.set(track.id, { trackName, notes, grid });
  }
  sequencer.replaceChildren(rows);
}

function renderGrid(force = false) {
  const project = history.value;
  const subdivision = Number(subdivisionInput.value);
  const layout = JSON.stringify([project.bars, subdivision, project.tracks.map(({ id, instrument }) => [id, instrument])]);
  if (gridLayout !== layout) {
    buildGrid(project, subdivision);
    gridLayout = layout;
  }
  for (const track of project.tracks) {
    const row = trackRows.get(track.id);
    if (!force && row.events === track.events) continue;
    const { trackName, notes, grid } = row;
    const next = document.createDocumentFragment();
    const laneEnds = [];
    const chronological = [...track.events].sort((a, b) => a.start_beat - b.start_beat);
    for (const event of chronological) {
      const available = laneEnds.findIndex((end) => end <= event.start_beat);
      const lane = available < 0 ? laneEnds.length : available;
      laneEnds[lane] = event.start_beat + event.duration_beats;
      next.append(makeNote(trackName, event, lane));
    }
    notes.replaceChildren(next);
    grid.style.setProperty("--note-lanes", Math.max(1, laneEnds.length));
    row.events = track.events;
  }
  updatePlayhead();
}

function refresh(previous) {
  selection = new Set(history.value.tracks.flatMap(({ events }) =>
    events.filter(({ id }) => selection.has(id)).map(({ id }) => id)));
  renderGrid();
  renderSummary();
  const tracks = history.value.tracks;
  if (tracks.length !== previous?.tracks.length || tracks.some((track, index) => {
    const before = previous.tracks[index];
    return track.id !== before.id || track.instrument !== before.instrument || track.audio !== before.audio;
  })) renderMixer();
  const flowCount = (project) => project.tracks.find(({ id }) => id === "flow")?.events.length;
  if (!previous || previous.bpm !== history.value.bpm || previous.bars !== history.value.bars ||
    flowCount(previous) !== flowCount(history.value)) voicePanel?.refresh();
  refreshPatternPanel?.();
}

function commit(update) {
  try {
    const previous = history.value;
    const project = update(previous);
    history.commit(project);
    updateRangeAfterEdit(previous, project);
    error.textContent = "";
    save();
    refresh(previous);
    return true;
  } catch (invalid) {
    error.textContent = invalid.message;
    renderSummary();
    return false;
  }
}

function updateRangeAfterEdit(previous, current) {
  const oldEnd = projectBeats(previous);
  const newEnd = projectBeats(current);
  if (range.end === oldEnd || range.end > newEnd) range.end = newEnd;
  if (range.end - range.start < 0.125) range.start = 0;
  if (cursorOverride) {
    cursor = boundedCursor(cursor);
    haltPlayback(cursor);
  } else {
    stopPlayback();
  }
}

function updatePlayhead() {
  const beat = transport?.position() ?? cursor;
  const total = projectBeats(history.value);
  referencePanel?.position(beatsToSeconds(beat, history.value.bpm));
  const position = (100 * beat / total) + "%";
  for (const head of playheads) head.style.setProperty("--playhead", position);
  const bar = Math.min(total - 1e-6, Math.round(beat * 100) / 100);
  const label = (Math.floor(bar / BEATS_PER_BAR) + 1) + "." + (Math.floor(bar % BEATS_PER_BAR) + 1);
  if ($("playback-position").value !== label) $("playback-position").value = label;
  const spokenPosition = String(Number(beat.toFixed(2)));
  if (rulerGrid?.getAttribute("aria-valuenow") !== spokenPosition) rulerGrid?.setAttribute("aria-valuenow", spokenPosition);
}

function renderTransport() {
  const state = transport?.state ?? "stopped";
  $("play").disabled = startingPlayback || state === "playing" || Boolean(voicePanel?.capturing);
  $("pause").disabled = state !== "playing";
  $("stop").disabled = !startingPlayback && state === "stopped";
  $("loop-start").value = range.start;
  $("loop-end").value = range.end;
  const total = projectBeats(history.value);
  sequencer.style.setProperty("--range-start", (100 * range.start / total) + "%");
  sequencer.style.setProperty("--range-length", (100 * (range.end - range.start) / total) + "%");
  updatePlayhead();
}

function reflectPlayback() {
  cancelAnimationFrame(frame);
  renderTransport();
  if (transport.state === "playing") {
    function advance() {
      updatePlayhead();
      if (transport.state === "playing") frame = requestAnimationFrame(advance);
    }
    frame = requestAnimationFrame(advance);
  }
}

function haltPlayback(beat) {
  playbackRequest += 1;
  startingPlayback = false;
  if (transport) transport.stop(beat);
  else renderTransport();
}

function stopPlayback() {
  cursor = range.start;
  cursorOverride = false;
  haltPlayback(cursor);
}

function boundedCursor(beat) {
  const start = range.loop ? range.start : 0;
  const end = range.loop ? range.end : projectBeats(history.value);
  return clamp(beat, start, end - 0.000001);
}

function seek(beat) {
  cursor = boundedCursor(beat);
  cursorOverride = true;
  haltPlayback(cursor);
}

function seekFromReference(second) {
  referenceSeek ??= { resume: transport?.state === "playing" || startingPlayback };
  seek(secondsToBeats(Math.max(0, second), history.value.bpm));
}

function finishReferenceSeek(restart = true) {
  const resume = referenceSeek?.resume;
  referenceSeek = undefined;
  if (resume && restart) void play();
}

async function play() {
  if (startingPlayback || transport?.state === "playing" || voicePanel?.capturing) return;
  const request = ++playbackRequest;
  startingPlayback = true;
  renderTransport();
  try {
    context ??= new AudioContext();
    await context.resume();
    if (request !== playbackRequest) return;
    transport ??= createTransport(context, { onChange: reflectPlayback });
    const from = transport.state === "paused" ? transport.position() : cursorOverride ? cursor : undefined;
    const outsideSelection = from !== undefined && (from < range.start || from >= range.end);
    const activeRange = outsideSelection ? { start: 0, end: projectBeats(history.value), loop: false } : range;
    transport.play(history.value, activeRange, from, referencePanel.playback());
    error.textContent = "";
  } catch (unavailable) {
    error.textContent = "试听启动失败。 " + unavailable.message;
  } finally {
    if (request === playbackRequest) {
      startingPlayback = false;
      renderTransport();
    }
  }
}

function changeRange() {
  const candidate = {
    start: $("loop-start").valueAsNumber,
    end: $("loop-end").valueAsNumber,
    loop: $("loop").checked,
  };
  try {
    playbackPlan(history.value, candidate);
    range = candidate;
    error.textContent = "";
    stopPlayback();
  } catch (invalid) {
    error.textContent = invalid.message;
    $("loop").checked = range.loop;
    renderTransport();
  }
}

function renderMixer() {
  const mixer = $("mixer");
  mixer.replaceChildren();
  for (const track of history.value.tracks) {
    const audio = trackAudio(track);
    const line = element("div", "mixer-track");
    line.dataset.mixerTrack = track.id;
    const name = track.id === "flow" ? "Flow · " + names[track.instrument] : names[track.instrument];
    line.append(element("strong", "mixer-track-name", name));
    const volume = element("input", "mixer-volume");
    volume.type = "range";
    volume.min = 0;
    volume.max = 100;
    volume.value = audio.volume * 100;
    const muted = element("input", "mixer-mute");
    muted.type = "checkbox";
    muted.checked = audio.muted;
    const voice = element("select", "mixer-voice");
    for (const [id, label] of Object.entries(voices[track.instrument])) {
      const choice = element("option", "", label);
      choice.value = id;
      voice.append(choice);
    }
    voice.value = audio.voice;
    function change(input, changes) {
      const focused = document.activeElement === input;
      commit((project) => setTrackAudio(project, track.id, changes));
      if (focused) {
        const successor = Array.from(mixer.children).find((row) => row.dataset.mixerTrack === track.id);
        successor?.querySelector("." + input.className)?.focus({ preventScroll: true });
      }
    }
    volume.addEventListener("change", () => change(volume, { volume: volume.valueAsNumber / 100 }));
    muted.addEventListener("change", () => change(muted, { muted: muted.checked }));
    voice.addEventListener("change", () => change(voice, { voice: voice.value }));
    for (const [title, input] of [["音量", volume], ["静音", muted], ["音色", voice]]) {
      const label = element("label", "mixer-field", title);
      input.setAttribute("aria-label", name + " " + title);
      label.append(input);
      line.append(label);
    }
    mixer.append(line);
  }
}

function select(eventIds) {
  selection = new Set(eventIds);
  for (const note of sequencer.querySelectorAll(".note")) {
    note.setAttribute("aria-pressed", String(selection.has(note.dataset.eventId)));
  }
  renderInspector();
}

function moveSelection(project, changes) {
  const { trackId, event } = selectedEvent();
  return editEvent(project, trackId, event.id, changes);
}

function deleteSelection() {
  if (!selection.size) return;
  commit((project) => removeEvents(project, selection));
}

function clamp(number, min, max) {
  return Math.min(max, Math.max(min, number));
}

function stepSize() {
  return 1 / Number(subdivisionInput.value);
}

function snapBeat(beat) {
  const subdivision = Number(subdivisionInput.value);
  return snap.checked ? Math.round(beat * subdivision) / subdivision : Number(beat.toFixed(6));
}

function rulerBeat(ruler, clientX) {
  const rect = ruler.getBoundingClientRect();
  return snapBeat(clamp((clientX - rect.left) / rect.width, 0, 1) * projectBeats(history.value));
}

function moveMarquee(interaction) {
  const bounds = sequencer.getBoundingClientRect();
  const x = clamp(interaction.clientX - bounds.left, 0, bounds.width);
  const y = clamp(interaction.clientY - bounds.top, 0, bounds.height);
  const left = Math.min(x, marquee.x);
  const top = Math.min(y, marquee.y);
  const right = Math.max(x, marquee.x);
  const bottom = Math.max(y, marquee.y);
  if (!marquee.box && Math.hypot(x - marquee.x, y - marquee.y) < 4) return;
  if (!marquee.box) {
    marquee.box = element("div", "selection-box");
    marquee.box.setAttribute("aria-hidden", "true");
    sequencer.append(marquee.box);
  }
  Object.assign(marquee.box.style, {
    left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px`,
  });
  const matches = [...sequencer.querySelectorAll(".note")].filter((note) => {
    const rect = note.getBoundingClientRect();
    return rect.left < bounds.left + right && rect.right > bounds.left + left &&
      rect.top < bounds.top + bottom && rect.bottom > bounds.top + top;
  });
  select(matches.map((note) => note.dataset.eventId));
}

sequencer.addEventListener("click", (interaction) => {
  if (interaction.button !== 0) return;
  const row = interaction.target.closest("[data-track]");
  if (!row) return;
  const note = interaction.target.closest(".note");
  if (note) {
    if (!selection.has(note.dataset.eventId)) select([note.dataset.eventId]);
    return;
  }
  const cell = interaction.target.closest(".cell");
  if (!cell) return;
  const total = projectBeats(history.value);
  const bounds = cell.closest(".step-grid").getBoundingClientRect();
  const position = interaction.detail && !snap.checked
    ? snapBeat((interaction.clientX - bounds.left) * total / bounds.width)
    : Number(cell.dataset.step) * stepSize();
  const start = clamp(position, 0, total - 0.015625);
  const id = crypto.randomUUID();
  select([id]);
  if (commit((project) => addEvent(project, row.dataset.track, {
    id, start_beat: start, duration_beats: Math.min(stepSize(), total - start), velocity: 100,
  }))) {
    sequencer.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }
});

sequencer.addEventListener("contextmenu", (interaction) => {
  if (interaction.button === 2 && (marquee || interaction.target.closest(".step-grid"))) interaction.preventDefault();
});

sequencer.addEventListener("pointerdown", (interaction) => {
  if (drag || marquee || rulerDrag) return;
  const ruler = interaction.target.closest(".ruler-grid");
  if (ruler && interaction.button === 0) {
    ruler.focus({ preventScroll: true });
    rulerDrag = { pointerId: interaction.pointerId, ruler, playing: transport?.state === "playing" || startingPlayback };
    ruler.setPointerCapture(interaction.pointerId);
    seek(rulerBeat(ruler, interaction.clientX));
    return;
  }
  const note = interaction.target.closest(".note");
  const grid = interaction.target.closest(".step-grid");
  if (!grid) return;
  const { track } = grid.closest("[data-track]").dataset;
  if (interaction.button === 2) {
    const bounds = sequencer.getBoundingClientRect();
    marquee = {
      pointerId: interaction.pointerId, initiator: selection,
      x: interaction.clientX - bounds.left, y: interaction.clientY - bounds.top,
      eventId: note?.dataset.eventId, track,
    };
    sequencer.focus({ preventScroll: true });
    sequencer.setPointerCapture(interaction.pointerId);
    return;
  }
  if (!note || interaction.button !== 0) return;
  const eventId = note.dataset.eventId;
  const resize = Boolean(interaction.target.closest(".note-handle"));
  if (resize || !selection.has(eventId)) select([eventId]);
  const event = history.value.tracks.find(({ id }) => id === track).events.find(({ id }) => id === eventId);
  const notes = new Map([...sequencer.querySelectorAll('.note[aria-pressed="true"]')]
    .map((item) => [item.dataset.eventId, item]));
  const events = history.value.tracks.flatMap((item) => item.events.filter(({ id }) => notes.has(id)));
  drag = {
    note, event, events, notes, grid, track, pointerId: interaction.pointerId, x: interaction.clientX,
    width: grid.getBoundingClientRect().width,
    scroll: $("sequencer").parentElement.scrollLeft,
    firstBeat: Math.min(...events.map((item) => item.start_beat)),
    lastBeat: Math.max(...events.map((item) => item.start_beat + item.duration_beats)),
    resize,
  };
  grid.setPointerCapture(interaction.pointerId);
});

sequencer.addEventListener("pointermove", (interaction) => {
  if (marquee?.pointerId === interaction.pointerId) {
    moveMarquee(interaction);
    return;
  }
  if (drag?.pointerId !== interaction.pointerId) return;
  const pixels = interaction.clientX - drag.x + $("sequencer").parentElement.scrollLeft - drag.scroll;
  if (drag.delta === undefined && drag.duration === undefined && Math.abs(pixels) < 3) return;
  const total = projectBeats(history.value);
  const delta = pixels * total / drag.width;
  const { start_beat: start, duration_beats: duration } = drag.event;
  const minLength = 0.015625;
  if (drag.resize) {
    const newEnd = clamp(snapBeat(start + duration + delta), Math.min(start + minLength, total), total);
    drag.duration = newEnd - start;
    positionNote(drag.note, start, drag.duration);
    return;
  }
  drag.delta = clamp(snapBeat(start + delta) - start, -drag.firstBeat, total - drag.lastBeat);
  for (const event of drag.events) positionNote(drag.notes.get(event.id), event.start_beat + drag.delta, event.duration_beats);
});

function finishDrag(interaction) {
  const completed = interaction.type === "pointerup";
  if (marquee?.pointerId === interaction.pointerId) {
    const { box, initiator, eventId, track } = marquee;
    marquee = undefined;
    if (sequencer.hasPointerCapture(interaction.pointerId)) sequencer.releasePointerCapture(interaction.pointerId);
    box?.remove();
    if (!completed) select(initiator);
    else if (!box && eventId) commit((project) => removeEvent(project, track, eventId));
    else if (!box) select([]);
    return;
  }
  if (drag?.pointerId !== interaction.pointerId) return;
  const { delta, duration, event, events, grid, track } = drag;
  drag = undefined;
  if (grid.hasPointerCapture(interaction.pointerId)) grid.releasePointerCapture(interaction.pointerId);
  if (!completed) renderGrid(true);
  else if (duration !== undefined && duration !== event.duration_beats) {
    commit((project) => editEvent(project, track, event.id, { duration_beats: duration }));
  } else if (delta) commit((project) => moveEvents(project, new Set(events.map(({ id }) => id)), delta));
}

sequencer.addEventListener("pointerup", finishDrag);
sequencer.addEventListener("pointercancel", finishDrag);
sequencer.addEventListener("lostpointercapture", finishDrag);
sequencer.tabIndex = -1;

window.addEventListener("pointermove", (interaction) => {
  if (rulerDrag?.pointerId === interaction.pointerId) seek(rulerBeat(rulerDrag.ruler, interaction.clientX));
});

function finishRulerDrag(interaction) {
  if (rulerDrag?.pointerId !== interaction.pointerId) return;
  const { ruler, playing } = rulerDrag;
  rulerDrag = undefined;
  if (ruler.hasPointerCapture(interaction.pointerId)) ruler.releasePointerCapture(interaction.pointerId);
  if (interaction.type === "pointerup") seek(rulerBeat(ruler, interaction.clientX));
  if (playing) play();
}

window.addEventListener("pointerup", finishRulerDrag);
window.addEventListener("pointercancel", finishRulerDrag);
window.addEventListener("blur", () => {
  if (!rulerDrag) return;
  finishRulerDrag({ pointerId: rulerDrag.pointerId, type: "blur" });
});

function travel(action) {
  const previous = history.value;
  history[action]();
  updateRangeAfterEdit(previous, history.value);
  error.textContent = "";
  save();
  refresh(previous);
}

function listenTapTempo() {
  const toggle = $("tap-tempo");
  const panel = $("tap-tempo-mode");
  const output = $("tap-tempo-status");
  const apply = $("tap-tempo-apply");
  let taps = [];
  let measured;

  function reset() {
    taps = [];
    measured = undefined;
    apply.disabled = true;
    output.value = "至少敲击三次。";
  }

  function close() {
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    toggle.focus();
  }

  toggle.addEventListener("click", () => {
    if (!panel.hidden) {
      close();
      return;
    }
    reset();
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    panel.focus();
  });
  $("tap-tempo-reset").addEventListener("click", () => {
    reset();
    panel.focus();
  });
  apply.addEventListener("click", () => {
    if (measured !== undefined && commit((project) => fitReference(setBpm(project, measured)))) close();
  });
  panel.addEventListener("keydown", (interaction) => {
    if (interaction.key === "Escape") {
      interaction.preventDefault();
      close();
      return;
    }
    if (interaction.code !== "Space" || interaction.target !== panel) return;
    interaction.preventDefault();
    if (interaction.repeat) return;
    const time = interaction.timeStamp;
    if (time - (taps.at(-1) ?? time) > 2000) reset();
    taps.push(time);
    if (taps.length > 7) taps.shift();
    if (taps.length < 3) {
      output.value = `已敲击 ${taps.length} 次。`;
      return;
    }
    const intervals = taps.slice(1).map((time, index) => time - taps[index]).sort((first, second) => first - second);
    const middle = Math.floor(intervals.length / 2);
    const typical = (intervals[middle] + intervals[Math.floor((intervals.length - 1) / 2)]) / 2;
    const measuredBpm = Math.round(600_000 / typical) / 10;
    if (measuredBpm < MIN_BPM || measuredBpm > MAX_BPM || !Number.isFinite(measuredBpm)) {
      measured = undefined;
      apply.disabled = true;
      output.value = "测得速度超出 40–240 BPM，可重测。";
      return;
    }
    measured = measuredBpm;
    apply.disabled = false;
    output.value = `${measured} BPM`;
  });
}

function listen() {
  $("play").addEventListener("click", play);
  $("pause").addEventListener("click", () => transport?.pause());
  $("stop").addEventListener("click", stopPlayback);
  for (const id of ["loop", "loop-start", "loop-end"]) $(id).addEventListener("change", changeRange);
  bpm.addEventListener("change", () => commit((project) => fitReference(setBpm(project, bpm.valueAsNumber))));
  bars.addEventListener("change", () => commit((project) => setBars(project, bars.valueAsNumber)));
  subdivisionInput.addEventListener("change", () => renderGrid());
  timelineScroll.addEventListener("wheel", (interaction) => {
    if (!interaction.ctrlKey && !interaction.shiftKey) return;
    interaction.preventDefault();
    const delta = interaction.deltaY || interaction.deltaX;
    if (!delta) return;
    const direction = delta < 0 ? 1.12 : 1 / 1.12;
    zoomTimeline(clamp(timelineZoom * direction, 0.5, 4), interaction.clientX);
  }, { passive: false });
  $("timeline-zoom-reset").addEventListener("click", () => {
    timelineZoom = 1;
    updateTimelineZoom();
    timelineScroll.scrollLeft = 0;
  });
  $("undo").addEventListener("click", () => travel("undo"));
  $("redo").addEventListener("click", () => travel("redo"));
  $("remove-event").addEventListener("click", deleteSelection);
  $("remove-selected").addEventListener("click", deleteSelection);
  for (const [key, input] of Object.entries(fields)) {
    input.addEventListener("change", () => {
      if (!selectedEvent()) return;
      const value = key === "text" ? input.value : input.valueAsNumber;
      commit((project) => moveSelection(project, { [key]: value }));
    });
  }
  $("new-project").addEventListener("click", () => {
    voicePanel.reset();
    referencePanel.clear();
    selection.clear();
    cursorOverride = false;
    commit(createBlankProject);
  });
  const picker = $("project-file");
  $("import-project").addEventListener("click", () => picker.click());
  picker.addEventListener("change", async () => {
    const file = picker.files[0];
    picker.value = "";
    if (!file) return;
    try {
      const loaded = validateProject(JSON.parse(await file.text()));
      voicePanel.reset();
      referencePanel.clear();
      selection.clear();
      cursorOverride = false;
      commit(() => loaded);
    } catch (invalid) {
      error.textContent = "导入失败。 " + invalid.message;
    }
  });
  $("export-project").addEventListener("click", () => {
    const contents = JSON.stringify(history.value, null, 2) + "\n";
    const url = URL.createObjectURL(new Blob([contents], { type: "application/json" }));
    const link = element("a", "");
    link.href = url;
    link.download = "rapengine-flow.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  document.addEventListener("keydown", (interaction) => {
    if (interaction.target.closest("input,select,textarea")) return;
    if (interaction.target.closest("#tap-tempo-mode")) return;
    if (interaction.key === "Delete" && selection.size) {
      interaction.preventDefault();
      deleteSelection();
    }
    if ((interaction.ctrlKey || interaction.metaKey) && interaction.key.toLowerCase() === "z") {
      interaction.preventDefault();
      travel(interaction.shiftKey ? "redo" : "undo");
    }
  });
  sequencer.addEventListener("keydown", (interaction) => {
    if (!interaction.target.closest(".ruler-grid")) return;
    const forward = interaction.key === "ArrowRight" || interaction.key === "ArrowUp";
    const backward = interaction.key === "ArrowLeft" || interaction.key === "ArrowDown";
    if (!forward && !backward) return;
    interaction.preventDefault();
    const restart = transport?.state === "playing" || startingPlayback;
    seek((transport?.position() ?? cursor) + (forward ? stepSize() : -stepSize()));
    if (restart) play();
  });
  listenTapTempo();
}

function fitReference(project) {
  const clip = referencePanel?.clip;
  if (!clip) return project;
  const seconds = (clip.length - clip.downbeat) / clip.buffer.sampleRate;
  const bars = Math.min(MAX_BARS, Math.ceil(seconds * project.bpm / (60 * BEATS_PER_BAR) - 1e-9));
  return bars > project.bars ? setBars(project, bars) : project;
}

try {
  let project;
  try {
    const saved = localStorage.getItem(saveKey);
    if (saved !== null) project = validateProject(JSON.parse(saved));
  } catch {
    // Use the bundled project when the saved data cannot be read.
  }
  if (!project) {
    const response = await fetch("/examples/four-bars.json");
    if (!response.ok) throw new Error("预置工程加载失败");
    project = validateProject(await response.json());
  }
  history = createProjectHistory(project);
  range.end = projectBeats(project);
  referencePanel = connectReferencePanel($, {
    onChange(samplesChanged) {
      if (samplesChanged) voicePanel.invalidateSong();
      stopPlayback();
      const current = history.value;
      const expanded = fitReference(current);
      if (expanded !== current) commit(() => expanded);
      else voicePanel.refresh();
    },
    onGain(gain) { transport?.setReferenceGain(gain); },
    onAnalyze(clip, model, label) { void voicePanel.analyzeSong(clip, model, label); },
    onSeek: seekFromReference,
    onSeekEnd: finishReferenceSeek,
    async onDetectDownbeat(clip, signal) {
      const startingBpm = history.value.bpm;
      const { second } = await analyzeAudio("downbeat", referenceStereo(clip, true), clip.buffer.sampleRate,
        { bpm: startingBpm, signal });
      if (startingBpm !== history.value.bpm) throw new Error("BPM 已改变，请重新查找首拍。");
      return second;
    },
  });
  voicePanel = connectVoicePanel($, () => history.value, (events, bars) =>
    commit((current) => replaceFlowEvents(current, events, bars)), referencePanel, {
    prepareMonitor() {
      context ??= new AudioContext();
      void context.resume().catch(() => {});
      return context;
    },
    stopPlayback,
    captureChanged: renderTransport,
  });
  refreshPatternPanel = connectPatternPanel($, () => history.value, commit);
  listen();
  refresh();
  renderTransport();
  save();
} catch (initialError) {
  $("summary").textContent = "";
  error.textContent = initialError.message;
}
