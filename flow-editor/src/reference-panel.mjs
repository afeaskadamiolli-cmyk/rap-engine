import {
  clipDuration, createReferenceClip, editReferenceClip, referenceSelection, referenceStereo,
  REFERENCE_MAX_SECONDS, REFERENCE_SAMPLE_RATE,
} from "./reference-audio.mjs";
import { analyzeAudio } from "./voice-audio.mjs";

const maxFileBytes = 64 * 1024 * 1024;

export function connectReferencePanel(element, { onChange, onGain, onAnalyze, onDetectDownbeat, onSeek, onSeekEnd }) {
  const player = element("reference-editor");
  const message = element("reference-status");
  const waveform = element("reference-waveform");
  const playhead = waveform.querySelector(".reference-playhead");
  const position = element("reference-position");
  const canvas = element("reference-canvas");
  const start = element("reference-start");
  const end = element("reference-end");
  const downbeat = element("reference-downbeat");
  const volume = element("reference-volume");
  const mute = element("reference-mute");
  const picker = element("voice-song");
  const sourcePicker = element("reference-source");
  const analysis = element("reference-analysis");
  const detect = element("reference-detect-downbeat");
  const undo = element("reference-undo");
  const crop = element("reference-crop");
  const remove = element("reference-delete");
  const sources = {};
  let clip;
  let activeSource;
  let loadRequest = 0;
  let drag;
  let scrubbing = false;
  let peakJob;
  let downbeatJob;

  function feedback(text, failed = false) {
    message.textContent = text;
    message.dataset.error = String(failed);
  }

  function updateSelection() {
    let from = 0;
    let to = 0;
    try {
      ({ from, to } = referenceSelection(clip, start.valueAsNumber, end.valueAsNumber));
    } catch {
      // An empty or unfinished range leaves the edit buttons disabled.
    }
    waveform.style.setProperty("--selection-start", from / clip.length * 100 + "%");
    waveform.style.setProperty("--selection-width", (to - from) / clip.length * 100 + "%");
    crop.disabled = to <= from || to - from === clip.length;
    remove.disabled = crop.disabled;
  }

  async function draw(current) {
    const graphics = canvas.getContext("2d");
    const { width, height } = canvas;
    graphics.clearRect(0, 0, width, height);
    const job = new AbortController();
    peakJob = job;
    let peaks;
    try {
      ({ peaks } = await analyzeAudio("peaks", referenceStereo(current, true), current.buffer.sampleRate,
        { bins: width, signal: job.signal }));
    } catch {
      if (!job.signal.aborted) feedback("无法绘制波形，仍可使用时间轴试听。", true);
      return;
    } finally {
      if (peakJob === job) peakJob = undefined;
    }
    graphics.fillStyle = "#4f655f";
    graphics.fillRect(0, height / 2 - 0.5, width, 1);
    graphics.fillStyle = "#95dfc2";
    for (let x = 0; x < width; x += 1) {
      const h = Math.min(peaks[x], 1) * (height - 6);
      if (h > 0) graphics.fillRect(x, (height - h) / 2, 1, Math.max(h, 1));
    }
  }

  function updateAnchor() {
    downbeat.value = String(clip.downbeat / clip.buffer.sampleRate);
    waveform.style.setProperty("--downbeat", clip.downbeat / clip.length * 100 + "%");
  }

  function setClip(next) {
    peakJob?.abort();
    downbeatJob?.abort();
    drag = undefined;
    if (scrubbing) {
      scrubbing = false;
      onSeekEnd(false);
    }
    clip = next;
    player.hidden = !clip;
    if (clip) {
      const duration = clipDuration(clip);
      for (const input of [start, end, downbeat]) input.max = String(duration);
      position.max = String(duration);
      start.value = "0";
      end.value = "0";
      undo.disabled = sources[activeSource].undoStack.length === 0;
      element("reference-name").textContent = sources[activeSource].name;
      element("reference-duration").value = duration.toFixed(2) + " 秒";
      updateAnchor();
      updateSelection();
      void draw(clip);
    }
    onChange(true);
  }

  function selectSource(source) {
    activeSource = source;
    sourcePicker.hidden = !(sources.song && sources.recording);
    for (const option of sourcePicker.options) option.disabled = !sources[option.value];
    sourcePicker.value = source ?? "";
    analysis.hidden = source !== "song";
    detect.hidden = source !== "song";
    element("reference-song-hint").hidden = source !== "song";
    feedback("");
    setClip(sources[source]?.clip);
  }

  function loadSource(source, name, next) {
    sources[source] = { name, clip: next, undoStack: [] };
    selectSource(source);
  }

  function edit(operation) {
    try {
      const next = editReferenceClip(clip, start.valueAsNumber, end.valueAsNumber, operation);
      if (next === clip) return;
      const entry = sources[activeSource];
      const { undoStack } = entry;
      undoStack.push(clip);
      if (undoStack.length > 50) undoStack.shift();
      entry.clip = next;
      setClip(next);
      feedback(operation === "crop" ? "已保留选区。" : "已删除选区并合拢。");
    } catch (invalid) {
      feedback(invalid.message, true);
    }
  }

  function setDownbeat(second, source = activeSource) {
    const entry = sources[source];
    if (!entry) return false;
    const current = entry.clip;
    const frame = Math.round(second * current.buffer.sampleRate);
    if (!Number.isInteger(frame) || frame < 0 || frame >= current.length) {
      if (source === activeSource) {
        feedback("首拍位置必须位于对照音频内。", true);
        updateAnchor();
      }
      return false;
    }
    if (frame !== current.downbeat) {
      entry.clip = { ...current, downbeat: frame };
      if (source === activeSource) {
        clip = entry.clip;
        updateAnchor();
        feedback("");
        onChange(false);
      }
    } else if (source === activeSource) {
      updateAnchor();
    }
    return true;
  }

  async function suggestDownbeat() {
    if (!clip) return;
    const current = clip;
    const job = new AbortController();
    downbeatJob = job;
    detect.disabled = true;
    try {
      const second = await onDetectDownbeat(current, job.signal);
      if (current !== clip) return;
      if (!Number.isFinite(second)) {
        feedback("没有找到稳定的节拍起点，请手动填写首拍秒数。", true);
        return;
      }
      setDownbeat(second);
      feedback(`已建议首拍 ${second.toFixed(2)} 秒，可试听后微调。`);
    } catch (error) {
      if (current === clip) feedback(error.message, true);
    } finally {
      downbeatJob = undefined;
      detect.disabled = false;
    }
  }

  function clear() {
    loadRequest += 1;
    delete sources.song;
    delete sources.recording;
    selectSource();
  }

  function gain() {
    return mute.checked ? 0 : volume.valueAsNumber / 100;
  }

  function frameAt(x) {
    const rect = waveform.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (x - rect.left) / rect.width)) * clip.length);
  }

  function dragSelection(a, b) {
    const rate = clip.buffer.sampleRate;
    start.value = String(Math.min(a, b) / rate);
    end.value = String(Math.max(a, b) / rate);
    updateSelection();
  }

  picker.addEventListener("change", async () => {
    const file = picker.files[0];
    picker.value = "";
    if (!file) return;
    const request = ++loadRequest;
    if (file.size > maxFileBytes) {
      feedback("歌曲文件超过 64 MiB。", true);
      return;
    }
    feedback("正在解码原曲…");
    try {
      const decoder = new OfflineAudioContext(1, 1, REFERENCE_SAMPLE_RATE);
      const buffer = await decoder.decodeAudioData(await file.arrayBuffer());
      if (request !== loadRequest) return;
      if (buffer.duration > REFERENCE_MAX_SECONDS) {
        feedback("歌曲超过 10 分钟。", true);
        return;
      }
      loadSource("song", file.name, createReferenceClip(buffer));
    } catch {
      if (request === loadRequest) feedback("无法解码原曲，请检查文件或改用 WAV。", true);
    }
  });
  sourcePicker.addEventListener("change", () => selectSource(sourcePicker.value));
  for (const input of [start, end]) input.addEventListener("input", updateSelection);
  downbeat.addEventListener("change", () => setDownbeat(downbeat.valueAsNumber));
  volume.addEventListener("input", () => onGain(gain()));
  mute.addEventListener("change", () => onGain(gain()));
  function scrubTo(time) {
    if (!clip) return;
    onSeek(time - clip.downbeat / clip.buffer.sampleRate);
    if (!scrubbing) onSeekEnd();
  }
  position.addEventListener("pointerdown", (event) => {
    if (event.button === 0) scrubbing = true;
  });
  position.addEventListener("input", () => scrubTo(position.valueAsNumber));
  function finishSeek() {
    if (!scrubbing) return;
    scrubbing = false;
    onSeekEnd();
  }
  window.addEventListener("pointerup", finishSeek);
  window.addEventListener("pointercancel", finishSeek);
  window.addEventListener("blur", finishSeek);
  waveform.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || drag || !clip) return;
    const seeking = event.target.classList.contains("reference-playhead");
    drag = { id: event.pointerId, first: frameAt(event.clientX), seeking };
    waveform.setPointerCapture(event.pointerId);
    if (seeking) scrubbing = true;
    else dragSelection(drag.first, drag.first);
  });
  function moveSelection(event) {
    if (drag?.id !== event.pointerId || !clip) return;
    const frame = frameAt(event.clientX);
    if (drag.seeking) scrubTo(frame / clip.buffer.sampleRate);
    else dragSelection(drag.first, frame);
  }
  waveform.addEventListener("pointermove", moveSelection);
  waveform.addEventListener("pointerup", (event) => {
    moveSelection(event);
    if (drag?.id === event.pointerId) drag = undefined;
  });
  waveform.addEventListener("lostpointercapture", () => {
    if (drag?.seeking) finishSeek();
    drag = undefined;
  });
  crop.addEventListener("click", () => edit("crop"));
  remove.addEventListener("click", () => edit("delete"));
  undo.addEventListener("click", () => {
    const entry = sources[activeSource];
    const { undoStack } = entry;
    if (undoStack.length === 0) return;
    entry.clip = undoStack.pop();
    setClip(entry.clip);
    feedback("已撤销上一次音频编辑。");
  });
  element("reference-clear").addEventListener("click", () => {
    if (activeSource === "song") loadRequest += 1;
    delete sources[activeSource];
    selectSource(sources.song ? "song" : sources.recording ? "recording" : undefined);
  });
  const analyze = element("reference-analyze");
  const model = element("reference-model");
  analyze.addEventListener("click", () => onAnalyze(clip, model.value, model.selectedOptions[0].textContent));
  element("reference-detect-downbeat").addEventListener("click", suggestDownbeat);

  return {
    clear, setDownbeat, get clip() { return clip; },
    get recordingClip() { return sources.recording?.clip; },
    setRecording(buffer, firstBeat) {
      loadRequest += 1;
      const next = createReferenceClip(buffer);
      next.downbeat = Math.min(next.length - 1, Math.max(0, Math.round(firstBeat * buffer.sampleRate)));
      loadSource("recording", "本次录音", next);
    },
    showRecording() {
      if (sources.recording && activeSource !== "recording") selectSource("recording");
    },
    playback() { return clip ? { clip, gain: gain() } : undefined; },
    analyzing(active) {
      analyze.disabled = active;
      model.disabled = active;
    },
    position(second) {
      if (!clip) return;
      const time = Math.min(clipDuration(clip), clip.downbeat / clip.buffer.sampleRate + second);
      if (position.valueAsNumber !== time) position.valueAsNumber = time;
      const fraction = time / clipDuration(clip);
      playhead.style.setProperty("--reference-playhead", fraction * 100 + "%");
    },
  };
}
