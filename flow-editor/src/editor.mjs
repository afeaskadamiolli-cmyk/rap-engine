import {
  BEATS_PER_BAR, addEvent, beatsToSeconds, createBlankProject, createProjectHistory,
  editEvent, projectBeats, removeEvent, replaceFlowEvents, setBars, setBpm, setTrackAudio, validateProject,
} from "./project.mjs";
import { trackAudio, voices } from "./sounds.mjs";
import { createTransport, playbackPlan } from "./transport.mjs";
import { connectVoicePanel } from "./voice-panel.mjs";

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
const fields = {
  start_beat: $("event-start"),
  duration_beats: $("event-duration"),
  velocity: $("event-velocity"),
  text: $("event-text"),
};
let history;
let selection;
let drag;
let context;
let transport;
let frame;
let startingPlayback = false;
let playbackRequest = 0;
let range = { start: 0, end: 16, loop: false };
let refreshVoicePanel;

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function selectedEvent() {
  return history.value.tracks.find((track) => track.id === selection?.trackId)
    ?.events.find((event) => event.id === selection.eventId);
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
  const event = selectedEvent();
  $("selection-help").hidden = Boolean(event);
  $("event-fields").hidden = !event;
  if (!event) return;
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
  note.setAttribute("aria-pressed", String(event.id === selection?.eventId));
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

function renderGrid() {
  const project = history.value;
  const subdivision = Number(subdivisionInput.value);
  const barSteps = BEATS_PER_BAR * subdivision;
  sequencer.style.setProperty("--bars", project.bars);
  sequencer.style.setProperty("--bar-steps", barSteps);
  const ruler = element("div", "sequence-row");
  ruler.append(element("div", "ruler-label", "轨道"));
  const rulerGrid = element("div", "ruler-grid");
  for (let bar = 0; bar < project.bars; bar += 1) {
    const label = element("div", "ruler-bar");
    label.append(element("strong", "bar-number", String(bar + 1).padStart(2, "0")));
    for (let beat = 1; beat < BEATS_PER_BAR; beat += 1) {
      label.append(element("span", "beat-number", (bar + 1) + "." + (beat + 1)));
    }
    rulerGrid.append(label);
  }
  rulerGrid.append(element("div", "playback-range"));
  rulerGrid.append(element("div", "playhead"));
  ruler.append(rulerGrid);
  sequencer.replaceChildren(ruler);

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
    const laneEnds = [];
    const chronological = [...track.events].sort((a, b) => a.start_beat - b.start_beat);
    for (const event of chronological) {
      const available = laneEnds.findIndex((end) => end <= event.start_beat);
      const lane = available < 0 ? laneEnds.length : available;
      laneEnds[lane] = event.start_beat + event.duration_beats;
      notes.append(makeNote(trackName, event, lane));
    }
    grid.style.setProperty("--note-lanes", Math.max(1, laneEnds.length));
    grid.append(notes);
    grid.append(element("div", "playhead"));
    row.append(grid);
    sequencer.append(row);
  }
  updatePlayhead();
}

function refresh() {
  renderGrid();
  renderSummary();
  renderMixer();
  refreshVoicePanel?.();
}

function commit(update) {
  try {
    const previous = history.value;
    const project = update(previous);
    history.commit(project);
    updateRangeAfterEdit(previous, project);
    error.textContent = "";
    save();
    refresh();
    return true;
  } catch (invalid) {
    error.textContent = invalid.message;
    refresh();
    return false;
  }
}

function updateRangeAfterEdit(previous, current) {
  const oldEnd = projectBeats(previous);
  const newEnd = projectBeats(current);
  if (range.end === oldEnd || range.end > newEnd) range.end = newEnd;
  if (range.end - range.start < 0.125) range.start = 0;
  stopPlayback();
  renderTransport();
}

function updatePlayhead() {
  const beat = transport?.position() ?? range.start;
  const total = projectBeats(history.value);
  sequencer.style.setProperty("--playhead", (100 * beat / total) + "%");
  sequencer.style.setProperty("--range-start", (100 * range.start / total) + "%");
  sequencer.style.setProperty("--range-length", (100 * (range.end - range.start) / total) + "%");
  const bar = Math.min(total - 1e-6, Math.round(beat * 100) / 100);
  $("playback-position").value = (Math.floor(bar / BEATS_PER_BAR) + 1) + "." + (Math.floor(bar % BEATS_PER_BAR) + 1);
}

function renderTransport() {
  const state = transport?.state ?? "stopped";
  $("play").disabled = startingPlayback || state === "playing";
  $("pause").disabled = state !== "playing";
  $("stop").disabled = !startingPlayback && state === "stopped";
  $("loop-start").value = range.start;
  $("loop-end").value = range.end;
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

function stopPlayback() {
  playbackRequest += 1;
  startingPlayback = false;
  transport?.stop(range.start);
  renderTransport();
}

async function play() {
  if (startingPlayback || transport?.state === "playing") return;
  const request = ++playbackRequest;
  startingPlayback = true;
  renderTransport();
  try {
    context ??= new AudioContext();
    await context.resume();
    if (request !== playbackRequest) return;
    transport ??= createTransport(context, { onChange: reflectPlayback });
    transport.play(history.value, range);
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

function select(trackId, eventId) {
  selection = { trackId, eventId };
  for (const note of sequencer.querySelectorAll(".note")) {
    note.setAttribute("aria-pressed", String(note.dataset.eventId === eventId));
  }
  renderInspector();
}

function moveSelection(project, changes) {
  return editEvent(project, selection.trackId, selection.eventId, changes);
}

function deleteSelection() {
  if (!selectedEvent()) return;
  commit((project) => removeEvent(project, selection.trackId, selection.eventId));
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

sequencer.addEventListener("click", (interaction) => {
  if (interaction.button !== 0) return;
  const row = interaction.target.closest("[data-track]");
  if (!row) return;
  const note = interaction.target.closest(".note");
  if (note) {
    select(row.dataset.track, note.dataset.eventId);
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
  select(row.dataset.track, id);
  if (commit((project) => addEvent(project, row.dataset.track, {
    id, start_beat: start, duration_beats: Math.min(stepSize(), total - start), velocity: 100,
  }))) {
    sequencer.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }
});

sequencer.addEventListener("contextmenu", (interaction) => {
  const note = interaction.target.closest(".note");
  if (!note || interaction.button !== 2) return;
  interaction.preventDefault();
  if (drag) return;
  const { track } = note.closest("[data-track]").dataset;
  commit((project) => removeEvent(project, track, note.dataset.eventId));
});

sequencer.addEventListener("pointerdown", (interaction) => {
  const note = interaction.target.closest(".note");
  if (!note || interaction.button !== 0 || drag) return;
  const row = note.closest("[data-track]");
  select(row.dataset.track, note.dataset.eventId);
  const event = selectedEvent();
  const grid = note.closest(".step-grid");
  drag = {
    note, event, grid, trackId: row.dataset.track, pointerId: interaction.pointerId, x: interaction.clientX,
    width: grid.getBoundingClientRect().width,
    scroll: $("sequencer").parentElement.scrollLeft,
    resize: Boolean(interaction.target.closest(".note-handle")),
  };
  grid.setPointerCapture(interaction.pointerId);
});

sequencer.addEventListener("pointermove", (interaction) => {
  if (drag?.pointerId !== interaction.pointerId) return;
  const pixels = interaction.clientX - drag.x + $("sequencer").parentElement.scrollLeft - drag.scroll;
  if (!drag.changes && Math.abs(pixels) < 3) return;
  const total = projectBeats(history.value);
  const delta = pixels * total / drag.width;
  const { start_beat: start, duration_beats: duration } = drag.event;
  const minLength = 0.015625;
  if (drag.resize) {
    const newEnd = clamp(snapBeat(start + duration + delta), start + minLength, total);
    drag.changes = { duration_beats: newEnd - start };
  } else {
    drag.changes = { start_beat: clamp(snapBeat(start + delta), 0, total - duration) };
  }
  positionNote(drag.note, drag.changes.start_beat ?? start, drag.changes.duration_beats ?? duration);
});

function finishDrag(interaction) {
  if (drag?.pointerId !== interaction.pointerId) return;
  const { changes, event, grid, trackId } = drag;
  drag = undefined;
  if (grid.hasPointerCapture(interaction.pointerId)) grid.releasePointerCapture(interaction.pointerId);
  if (!changes) return;
  if (interaction.type === "pointerup") commit((project) => editEvent(project, trackId, event.id, changes));
  else renderGrid();
}

sequencer.addEventListener("pointerup", finishDrag);
sequencer.addEventListener("pointercancel", finishDrag);
sequencer.addEventListener("lostpointercapture", finishDrag);

function travel(action) {
  const previous = history.value;
  history[action]();
  updateRangeAfterEdit(previous, history.value);
  error.textContent = "";
  save();
  refresh();
}

function listen() {
  $("play").addEventListener("click", play);
  $("pause").addEventListener("click", () => transport?.pause());
  $("stop").addEventListener("click", stopPlayback);
  for (const id of ["loop", "loop-start", "loop-end"]) $(id).addEventListener("change", changeRange);
  bpm.addEventListener("change", () => commit((project) => setBpm(project, bpm.valueAsNumber)));
  bars.addEventListener("change", () => commit((project) => setBars(project, bars.valueAsNumber)));
  subdivisionInput.addEventListener("change", renderGrid);
  $("undo").addEventListener("click", () => travel("undo"));
  $("redo").addEventListener("click", () => travel("redo"));
  $("remove-event").addEventListener("click", deleteSelection);
  for (const [key, input] of Object.entries(fields)) {
    input.addEventListener("change", () => {
      if (!selectedEvent()) return;
      const value = key === "text" ? input.value : input.valueAsNumber;
      commit((project) => moveSelection(project, { [key]: value }));
    });
  }
  $("new-project").addEventListener("click", () => {
    selection = undefined;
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
      selection = undefined;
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
    if (interaction.key === "Delete" && selectedEvent()) {
      interaction.preventDefault();
      deleteSelection();
    }
    if ((interaction.ctrlKey || interaction.metaKey) && interaction.key.toLowerCase() === "z") {
      interaction.preventDefault();
      travel(interaction.shiftKey ? "redo" : "undo");
    }
  });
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
  refreshVoicePanel = connectVoicePanel($, () => history.value, (events) =>
    commit((current) => replaceFlowEvents(current, events)));
  listen();
  refresh();
  renderTransport();
  save();
} catch (initialError) {
  $("summary").textContent = "";
  error.textContent = initialError.message;
}
