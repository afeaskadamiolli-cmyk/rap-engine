import { BEATS_PER_BAR, beatsToSeconds, projectBeats, setBpm, toggleEvent, validateProject } from "./project.mjs";

const instrumentNames = { kick: "Kick", hi_hat: "Hi-hat", snare: "Snare" };
const secondsFormat = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 2 });
const sequencer = document.querySelector("#sequencer");
const bpmInput = document.querySelector("#bpm");
const summary = document.querySelector("#summary");
const error = document.querySelector("#error");
const subdivision = 4;
let project;

function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderSummary() {
  const totalEvents = project.tracks.reduce((count, track) => count + track.events.length, 0);
  const seconds = secondsFormat.format(beatsToSeconds(projectBeats(project), project.bpm));
  summary.textContent = project.bars + " 小节 · " + totalEvents + " 个事件 · " + seconds + " 秒";
}

function makeCell(track, trackName, step) {
  const start = step / subdivision;
  const bar = Math.floor(start / BEATS_PER_BAR);
  const event = track.events.find((entry) => Math.abs(entry.start_beat - start) < 1e-9);
  const cell = element("button", "cell");
  cell.type = "button";
  cell.dataset.step = String(step);
  cell.classList.toggle("alternate-bar", bar % 2 === 1);
  if (step % (subdivision * BEATS_PER_BAR) === 0) cell.classList.add("bar-start");
  else if (step % subdivision === 0) cell.classList.add("beat-start");
  cell.setAttribute("aria-label", trackName + " 第 " + (bar + 1) +
    " 小节第 " + (step % (subdivision * BEATS_PER_BAR) + 1) + " 格");
  cell.setAttribute("aria-pressed", String(Boolean(event)));
  if (event) {
    cell.style.setProperty("--note-strength", String(0.45 + 0.55 * event.velocity / 127));
  }
  return cell;
}

function renderGrid() {
  const beats = projectBeats(project);
  const steps = beats * subdivision;
  sequencer.style.setProperty("--steps", String(steps));
  const ruler = element("div", "sequence-row");
  ruler.append(element("div", "ruler-label", "轨道"));
  const bars = element("div", "ruler-grid");
  for (let bar = 0; bar < project.bars; bar += 1) {
    const barLabel = element("div", "ruler-bar");
    barLabel.append(element("strong", "bar-number", String(bar + 1).padStart(2, "0")));
    for (let beat = 1; beat < BEATS_PER_BAR; beat += 1) {
      barLabel.append(element("span", "beat-number", String(bar + 1) + "." + (beat + 1)));
    }
    bars.append(barLabel);
  }
  ruler.append(bars);
  sequencer.replaceChildren(ruler);

  for (const track of project.tracks) {
    const trackName = track.id === "flow" ? "Flow" : instrumentNames[track.instrument];
    const row = element("div", "sequence-row");
    row.dataset.track = track.id;
    row.dataset.instrument = track.instrument;
    const label = element("div", "track-label");
    label.append(element("span", "track-dot"), element("strong", "track-name", trackName));
    if (trackName === "Flow") label.append(element("small", "instrument", instrumentNames[track.instrument]));
    row.append(label);
    const grid = element("div", "step-grid");
    for (let step = 0; step < steps; step += 1) grid.append(makeCell(track, trackName, step));
    row.append(grid);
    sequencer.append(row);
  }
}

sequencer.addEventListener("click", (interaction) => {
  const cell = interaction.target.closest(".cell");
  if (!cell) return;
  const step = Number(cell.dataset.step);
  const row = cell.closest("[data-track]");
  try {
    project = toggleEvent(project, row.dataset.track, step / subdivision, 1 / subdivision, crypto.randomUUID());
    const track = project.tracks.find((entry) => entry.id === row.dataset.track);
    const replacement = makeCell(track, row.querySelector(".track-name").textContent, step);
    cell.replaceWith(replacement);
    replacement.focus({ preventScroll: true });
    renderSummary();
    error.textContent = "";
  } catch (invalid) {
    error.textContent = invalid.message;
  }
});

bpmInput.addEventListener("change", () => {
  try {
    project = setBpm(project, bpmInput.valueAsNumber);
    renderSummary();
    error.textContent = "";
  } catch (invalid) {
    bpmInput.value = project.bpm;
    error.textContent = invalid.message;
  }
});

try {
  bpmInput.disabled = true;
  const response = await fetch("/examples/four-bars.json");
  if (!response.ok) throw new Error("预置工程加载失败");
  project = validateProject(await response.json());
  bpmInput.value = project.bpm;
  bpmInput.disabled = false;
  renderGrid();
  renderSummary();
} catch (initialError) {
  summary.textContent = "";
  error.textContent = initialError.message;
}
