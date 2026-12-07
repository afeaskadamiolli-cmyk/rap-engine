import { setStepPattern, STEPS_PER_BAR } from "./project.mjs";
import { STEPS_PER_BEAT } from "./patterns.mjs";

const instruments = { kick: "Kick", hi_hat: "Hi-hat", snare: "Snare" };
const defaultTracks = { kick: "Kick", flow: "Flow", snare: "Snare" };

export function connectPatternPanel(element, getProject, commit) {
  const trackPicker = element("pattern-track");
  const steps = element("pattern-steps");
  const apply = element("apply-pattern");
  const disable = element("pattern-disable");
  const status = element("pattern-status");
  let trackId;
  let saved;
  let draft = new Set();

  function updateButtons() {
    for (const [step, button] of [...steps.children].entries()) {
      button.setAttribute("aria-pressed", String(draft.has(step)));
    }
    const dirty = draft.size !== (saved?.length ?? 0) || saved?.some((step) => !draft.has(step));
    apply.disabled = !draft.size || !dirty;
    disable.disabled = !saved;
    status.textContent = dirty && draft.size
      ? `${draft.size} 格待应用`
      : saved ? `已启用，每小节 ${saved.length} 格` : "续填已关闭";
  }

  function refresh() {
    const { tracks } = getProject();
    const options = new Map(Object.entries(defaultTracks));
    for (const track of tracks) {
      if (!options.has(track.id)) options.set(track.id, `${instruments[track.instrument]} · ${track.id}`);
    }
    const active = trackPicker.value || "kick";
    if (trackPicker.options.length !== options.size || [...trackPicker.options].some((option) =>
      options.get(option.value) !== option.text)) {
      trackPicker.replaceChildren(...Array.from(options, ([id, label]) => new Option(label, id)));
      trackPicker.value = options.has(active) ? active : "kick";
    }
    const nextId = trackPicker.value;
    const pattern = tracks.find(({ id }) => id === nextId)?.step_pattern;
    if (nextId !== trackId || pattern !== saved) {
      trackId = nextId;
      saved = pattern;
      draft = new Set(saved);
    }
    updateButtons();
  }

  for (let step = 0; step < STEPS_PER_BAR; step += 1) {
    const button = document.createElement("button");
    const beat = Math.floor(step / STEPS_PER_BEAT) + 1;
    const subdivision = step % STEPS_PER_BEAT;
    button.type = "button";
    button.className = "pattern-step";
    button.dataset.step = String(step);
    button.dataset.beat = String(subdivision === 0);
    button.textContent = subdivision === 0 ? String(beat) : "·";
    button.setAttribute("aria-label", `第 ${beat} 拍，第 ${subdivision + 1} 格`);
    button.addEventListener("click", () => {
      if (!draft.delete(step)) draft.add(step);
      updateButtons();
    });
    steps.append(button);
  }

  function selectPreset(spacing) {
    draft = new Set(Array.from({ length: STEPS_PER_BAR / spacing }, (_, index) => index * spacing));
    updateButtons();
  }

  trackPicker.addEventListener("change", refresh);
  element("pattern-quarter").addEventListener("click", () => selectPreset(STEPS_PER_BEAT));
  element("pattern-half").addEventListener("click", () => selectPreset(STEPS_PER_BEAT / 2));
  apply.addEventListener("click", () => commit((project) => setStepPattern(project, trackId, [...draft])));
  disable.addEventListener("click", () => commit((project) => setStepPattern(project, trackId, [])));
  return refresh;
}
