import {
  clipDuration, createReferenceClip, editReferenceClip, referencePeaks, referenceSelection,
  REFERENCE_MAX_SECONDS, REFERENCE_SAMPLE_RATE,
} from "./reference-audio.mjs";

const maxFileBytes = 64 * 1024 * 1024;

export function connectReferencePanel(element, { onChange, onGain, onAnalyze, onDetectDownbeat }) {
  const player = element("reference-editor");
  const message = element("reference-status");
  const waveform = element("reference-waveform");
  const canvas = element("reference-canvas");
  const start = element("reference-start");
  const end = element("reference-end");
  const downbeat = element("reference-downbeat");
  const volume = element("reference-volume");
  const mute = element("reference-mute");
  const picker = element("voice-song");
  const undo = element("reference-undo");
  const crop = element("reference-crop");
  const remove = element("reference-delete");
  const undoStack = [];
  let clip;
  let fileName;
  let loadRequest = 0;
  let drag;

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

  function draw() {
    const graphics = canvas.getContext("2d");
    const { width, height } = canvas;
    const peaks = referencePeaks(clip, width);
    graphics.clearRect(0, 0, width, height);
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
    drag = undefined;
    clip = next;
    player.hidden = !clip;
    if (clip) {
      const duration = clipDuration(clip);
      for (const input of [start, end, downbeat]) input.max = String(duration);
      start.value = "0";
      end.value = "0";
      undo.disabled = undoStack.length === 0;
      element("reference-name").textContent = fileName;
      element("reference-duration").value = duration.toFixed(2) + " 秒";
      updateAnchor();
      updateSelection();
      draw();
    }
    onChange(true);
  }

  function edit(operation) {
    try {
      const next = editReferenceClip(clip, start.valueAsNumber, end.valueAsNumber, operation);
      if (next === clip) return;
      undoStack.push(clip);
      if (undoStack.length > 50) undoStack.shift();
      setClip(next);
      feedback(operation === "crop" ? "已保留选区。" : "已删除选区并合拢。");
    } catch (invalid) {
      feedback(invalid.message, true);
    }
  }

  function setDownbeat(second) {
    if (!clip) return;
    const frame = Math.round(second * clip.buffer.sampleRate);
    if (!Number.isInteger(frame) || frame < 0 || frame >= clip.length) {
      feedback("首拍位置必须位于原曲波形内。", true);
      updateAnchor();
      return;
    }
    if (frame === clip.downbeat) return;
    clip = { ...clip, downbeat: frame };
    updateAnchor();
    feedback("");
    onChange(false);
  }

  function suggestDownbeat() {
    try {
      const second = onDetectDownbeat?.(clip);
      if (!Number.isFinite(second)) {
        feedback("没有找到稳定的节拍起点，请手动填写首拍秒数。", true);
        return;
      }
      setDownbeat(second);
      feedback(`已建议首拍 ${second.toFixed(2)} 秒，可试听后微调。`);
    } catch (error) {
      feedback(error.message, true);
    }
  }

  function clear() {
    loadRequest += 1;
    drag = undefined;
    undoStack.length = 0;
    if (clip) setClip(undefined);
    feedback("");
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
      undoStack.length = 0;
      fileName = file.name;
      setClip(createReferenceClip(buffer));
      feedback("");
    } catch {
      if (request === loadRequest) feedback("无法解码原曲，请检查文件或改用 WAV。", true);
    }
  });
  for (const input of [start, end]) input.addEventListener("input", updateSelection);
  downbeat.addEventListener("change", () => setDownbeat(downbeat.valueAsNumber));
  volume.addEventListener("input", () => onGain(gain()));
  mute.addEventListener("change", () => onGain(gain()));
  waveform.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || drag) return;
    drag = { id: event.pointerId, first: frameAt(event.clientX) };
    waveform.setPointerCapture(event.pointerId);
    dragSelection(drag.first, drag.first);
  });
  function moveSelection(event) {
    if (drag?.id === event.pointerId && clip) dragSelection(drag.first, frameAt(event.clientX));
  }
  waveform.addEventListener("pointermove", moveSelection);
  waveform.addEventListener("pointerup", (event) => {
    moveSelection(event);
    if (drag?.id === event.pointerId) drag = undefined;
  });
  waveform.addEventListener("lostpointercapture", () => { drag = undefined; });
  crop.addEventListener("click", () => edit("crop"));
  remove.addEventListener("click", () => edit("delete"));
  undo.addEventListener("click", () => {
    if (undoStack.length === 0) return;
    setClip(undoStack.pop());
    feedback("已撤销上一次音频编辑。");
  });
  element("reference-clear").addEventListener("click", clear);
  const analyze = element("reference-analyze");
  analyze.addEventListener("click", () => onAnalyze(clip));
  element("reference-detect-downbeat").addEventListener("click", suggestDownbeat);

  return {
    clear, setDownbeat, get clip() { return clip; },
    playback() { return clip ? { clip, gain: gain() } : undefined; },
    analyzing(active) { analyze.disabled = active; },
    position(second) {
      if (!clip) return;
      const fraction = Math.min(1, (clip.downbeat + second * clip.buffer.sampleRate) / clip.length);
      waveform.style.setProperty("--reference-playhead", fraction * 100 + "%");
    },
  };
}
