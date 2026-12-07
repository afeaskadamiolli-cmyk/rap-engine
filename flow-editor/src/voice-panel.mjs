import { previewVoiceFlow } from "./voice-flow.mjs";
import { analyzeAudio, monoBuffer, processLocally } from "./voice-audio.mjs";
import { BEATS_PER_BAR, MAX_BARS } from "./project.mjs";
import { clipDuration, referenceStereo, REFERENCE_SAMPLE_RATE } from "./reference-audio.mjs";
import { trackAudio } from "./sounds.mjs";
import { createTransport } from "./transport.mjs";

const sampleRate = 16_000;
const maxBytes = 64 * 1024 * 1024;
const maxSeconds = 180;

const metronome = {
  id: "metronome",
  instrument: "kick",
  audio: { voice: "punch" },
  events: Array.from({ length: BEATS_PER_BAR }, (_, beat) => ({
    id: `metronome-${beat}`,
    start_beat: beat,
    duration_beats: 0.125,
    velocity: beat === 0 ? 127 : 82,
  })),
};

function recordingMonitor(project, mode) {
  const kicks = mode === "kick" ? project.tracks.filter((track) => {
    const { muted, volume } = trackAudio(track);
    return track.instrument === "kick" && track.id !== "flow" && !muted && volume > 0 &&
      track.events.some((event) => event.velocity > 0);
  }) : [];
  return kicks.length ? { ...project, tracks: kicks } : { ...project, bars: 1, tracks: [metronome] };
}

function recordingOnsets(clip, onsets) {
  let seconds = 0;
  const rate = clip.buffer.sampleRate;
  return clip.regions.flatMap(({ from, to }) => {
    const start = from / rate;
    const end = to / rate;
    const offset = seconds - start;
    seconds += end - start;
    return onsets.filter(({ time }) => time >= start && time < end)
      .map((onset) => ({ ...onset, time: onset.time + offset }));
  });
}

function addCell(row, tag, label) {
  const cell = document.createElement(tag);
  cell.textContent = label;
  row.append(cell);
  return cell;
}

function previewTable(measures, counts, firstBar) {
  const table = document.createElement("table");
  table.setAttribute("aria-label", "按拍识别的节奏");
  const headers = table.createTHead().insertRow();
  for (const label of ["小节", "第 1 拍", "第 2 拍", "第 3 拍", "第 4 拍"]) {
    addCell(headers, "th", label).scope = "col";
  }
  const body = table.createTBody();
  measures.forEach((measure, index) => {
    const row = body.insertRow();
    addCell(row, "th", firstBar + index + 1).scope = "row";
    measure.forEach((label, beat) => {
      const cell = addCell(row, "td", label);
      if (counts) {
        const count = document.createElement("small");
        count.className = "voice-hit-count";
        count.textContent = ` · ${counts[index * BEATS_PER_BAR + beat]} 声`;
        cell.append(count);
      }
    });
  });
  return table;
}

export function connectVoicePanel(element, getProject, applyEvents, reference, playback) {
  const picker = element("voice-file");
  const downbeat = element("voice-downbeat");
  const snap = element("voice-snap");
  const apply = element("voice-apply");
  const status = element("voice-status");
  const preview = element("voice-preview");
  const record = element("voice-record");
  const stop = element("voice-stop-recording");
  const monitor = element("voice-monitor");
  const monitorVolume = element("voice-monitor-volume");
  const recordingAudio = element("voice-recorded-audio");
  const recordingLink = element("voice-recording-reference");
  const song = element("voice-song");
  const stemControls = element("voice-stem-controls");
  const stem = element("voice-stem");
  const previewBar = element("voice-preview-bar");
  const previewControls = element("voice-preview-controls");
  let request = 0;
  let onsets = [];
  let pending;
  let recorder;
  let recordingState = "idle";
  let monitorTransport;
  let monitorGain;
  let takeUrl;
  let stemUrl;
  let analyzingSong = false;
  let job;
  let recordingSnap;
  let recordingPreview = false;
  let recordingAlignment;

  function showPreview() {
    const { measures, hitCounts } = pending;
    const lastPage = Math.max(1, measures.length - 15);
    previewBar.max = String(lastPage);
    const first = Math.min(lastPage - 1, Math.max(0, Math.round(previewBar.valueAsNumber || 1) - 1));
    previewBar.value = String(first + 1);
    previewControls.hidden = !stemUrl || measures.length <= 16;
    preview.replaceChildren(previewTable(measures.slice(first, first + 16),
      stemUrl ? hitCounts.slice(first * BEATS_PER_BAR, (first + 16) * BEATS_PER_BAR) : undefined, first));
    preview.hidden = false;
  }

  function feedback(text, failed = false) {
    status.textContent = text;
    status.dataset.error = String(failed);
  }

  function refresh() {
    pending = undefined;
    apply.disabled = true;
    preview.hidden = true;
    previewControls.hidden = true;
    preview.replaceChildren();
    const recording = reference.recordingClip;
    recordingLink.hidden = !recording;
    if (recordingPreview) {
      downbeat.disabled = !recording;
      if (recording) downbeat.value = String(recording.downbeat / recording.buffer.sampleRate);
    }
    if (onsets.length === 0) return;
    if (recordingPreview && !recording) {
      feedback("录音已从对照区移除。");
      return;
    }
    const project = getProject();
    const clip = reference.clip;
    if (stemUrl && !clip) {
      feedback("请先导入原曲，再分析人声。", true);
      return;
    }
    try {
      const source = stemUrl ? clip : recordingPreview ? recording : undefined;
      const start = source ? source.downbeat / source.buffer.sampleRate : downbeat.valueAsNumber;
      const sourceBars = source ? Math.ceil((clipDuration(source) - start) * project.bpm / (60 * BEATS_PER_BAR) - 1e-9) : 0;
      const bars = Math.max(project.bars, Math.min(MAX_BARS, sourceBars));
      const attacks = recordingPreview ? recordingOnsets(recording, onsets) : onsets;
      pending = { ...previewVoiceFlow(attacks, { ...project, bars }, start, snap.checked, { strictStart: Boolean(stemUrl) }), bars };
    } catch (error) {
      feedback(error.message, true);
      return;
    }
    const { events, outOfRange, uncertain } = pending;
    const existing = project.tracks.find((track) => track.id === "flow")?.events.length ?? 0;
    const messages = [`${project.bpm} BPM · 工程内 ${events.length} 个推测起点`];
    if (outOfRange) messages.push(`${outOfRange} 个起点超出工程范围`);
    if (uncertain) messages.push(`${uncertain} 拍无法匹配常用细分，保留原始时序`);
    if (existing && events.length) messages.push(`应用将替换 Flow 轨的 ${existing} 个事件，可撤销`);
    if (recordingAlignment && recording &&
      Math.round(recordingAlignment.firstBeat * recording.buffer.sampleRate) === recording.downbeat) {
      messages.push(recordingAlignment.monitored
        ? "已按监听首拍估算位置，可手动调整首拍"
        : "已对齐录音第一声，可手动调整首拍");
    }
    if (stemUrl) {
      messages.push(`首个检测起点位于当前原曲 ${onsets[0].time.toFixed(2)} 秒`);
      if (pending.bars > project.bars) messages.push(`应用后工程扩展至 ${pending.bars} 小节`);
    }
    if (!stemUrl && pending.measures.length > 16) messages.push("表格显示前 16 小节");
    feedback(messages.join("。") + "。");
    apply.disabled = events.length === 0;
    showPreview();
  }

  function clearPreview() {
    onsets = [];
    recordingPreview = false;
    recordingAlignment = undefined;
    downbeat.disabled = false;
    previewBar.value = "1";
    refresh();
  }

  function clearAudio() {
    job?.abort();
    analyzingSong = false;
    reference.analyzing(false);
    if (stemUrl) {
      stem.pause();
      stem.removeAttribute("src");
      stem.load();
      stemControls.hidden = true;
      downbeat.disabled = false;
      snap.checked = recordingSnap;
      URL.revokeObjectURL(stemUrl);
      stemUrl = undefined;
    }
    if (!takeUrl) return;
    recordingAudio.pause();
    recordingAudio.removeAttribute("src");
    recordingAudio.load();
    recordingAudio.hidden = true;
    URL.revokeObjectURL(takeUrl);
    takeUrl = undefined;
  }

  async function analyze(blob, current, fromMicrophone, monitorDownbeat) {
    if (!blob.size) {
      feedback("没有音频数据，请重新录制或选择文件。", true);
      return;
    }
    if (blob.size > maxBytes) {
      feedback("音频文件超过 64 MiB，请先裁剪。", true);
      return;
    }
    feedback("正在分析人声…");
    let decoded;
    const rate = fromMicrophone ? 48000 : sampleRate;
    try {
      const decoder = new OfflineAudioContext(1, 1, rate);
      decoded = await decoder.decodeAudioData(await blob.arrayBuffer());
    } catch {
      if (current === request) feedback("无法解码音频，请检查文件或转成 WAV 后重试。", true);
      return;
    }
    if (current !== request) return;
    if (decoded.duration > maxSeconds) {
      feedback("音频超过 3 分钟，请先裁剪。", true);
      return;
    }
    const controller = new AbortController();
    job = controller;
    const original = decoded;
    let analysisError;
    try {
      if (fromMicrophone) {
        const left = original.getChannelData(0);
        const right = original.getChannelData(Math.min(1, original.numberOfChannels - 1));
        const mono = left.map((value, index) => (value + right[index]) * 0.5);
        feedback("正在本机降噪并识别起音…");
        const samples = await processLocally("denoise", [mono], controller.signal);
        if (current !== request) return;
        decoded = monoBuffer(samples, rate);
      }
      const channels = Array.from({ length: decoded.numberOfChannels }, (_, index) => decoded.getChannelData(index).slice());
      const result = await analyzeAudio(fromMicrophone ? "microphone" : "voice", channels, rate, { signal: controller.signal });
      if (current !== request) return;
      onsets = result.onsets;
    } catch (error) {
      if (current !== request) return;
      analysisError = error;
    } finally {
      if (job === controller) job = undefined;
    }
    if (fromMicrophone) {
      recordingPreview = true;
      const monitored = monitorDownbeat >= 0 && monitorDownbeat < original.duration;
      const firstBeat = monitored ? monitorDownbeat : onsets[0]?.time ?? 0;
      recordingAlignment = { firstBeat, monitored };
      reference.setRecording(original, firstBeat);
    }
    if (analysisError) {
      feedback(analysisError.message, true);
      return;
    }
    if (onsets.length === 0) {
      feedback("没有检测到清晰的发声起点。请检查录音音量或重新录制。", true);
      return;
    }
    if (!fromMicrophone) refresh();
  }

  picker.addEventListener("change", () => {
    const current = ++request;
    if (takeUrl) downbeat.value = "0";
    clearAudio();
    clearPreview();
    feedback("");
    if (picker.files[0]) void analyze(picker.files[0], current, false);
  });
  async function analyzeSong(clip, model, label) {
    const current = ++request;
    clearAudio();
    clearPreview();
    picker.value = "";
    analyzingSong = true;
    reference.analyzing(true);
    const controller = new AbortController();
    job = controller;
    feedback(`正在本机使用 ${label} 分离人声。整曲处理可能需要数分钟。`);
    try {
      const samples = await processLocally("vocals", referenceStereo(clip), controller.signal, model);
      if (current !== request) return;
      feedback("正在后台检测人声起点…");
      const { onsets: detected, wav } = await analyzeAudio("rap", [samples], REFERENCE_SAMPLE_RATE, { signal: controller.signal });
      if (current !== request) return;
      stemUrl = URL.createObjectURL(wav);
      stem.src = stemUrl;
      stemControls.hidden = false;
      downbeat.disabled = true;
      recordingSnap = snap.checked;
      snap.checked = false;
      onsets = detected;
      if (onsets.length) {
        const firstBeat = Math.max(0, (onsets[0].time - reference.clip.downbeat / REFERENCE_SAMPLE_RATE) * getProject().bpm / 60);
        previewBar.value = String(Math.floor(firstBeat / BEATS_PER_BAR) + 1);
        refresh();
      }
      else feedback("没有检测到清晰的发声起点。", true);
    } catch (error) {
      if (current === request) feedback(error.message, true);
    } finally {
      if (job === controller) job = undefined;
      if (current === request) reference.analyzing(false);
    }
  }

  function invalidateSong() {
    if (!analyzingSong) return;
    request += 1;
    clearAudio();
    clearPreview();
    feedback("原曲已更改，可重新分离人声。");
  }

  element("voice-stem-position").addEventListener("click", () => reference.setDownbeat(stem.currentTime));
  recordingLink.addEventListener("click", () => reference.showRecording());

  function setRecordingState(state) {
    recordingState = state;
    record.disabled = state !== "idle";
    picker.disabled = state !== "idle";
    song.disabled = state !== "idle";
    element("reference-analysis").disabled = state !== "idle";
    monitor.disabled = state === "starting" || state === "recording";
    stop.disabled = state !== "recording";
    playback.captureChanged();
  }

  function stopMonitor() {
    monitorTransport?.stop();
    monitorGain?.disconnect();
    monitorTransport = undefined;
    monitorGain = undefined;
  }

  function startMonitor(context, project) {
    monitorGain = context.createGain();
    monitorGain.gain.value = monitorVolume.valueAsNumber / 100;
    monitorGain.connect(context.destination);
    monitorTransport = createTransport(context, { output: monitorGain });
    return monitorTransport.play(project, { loop: true });
  }

  function syncMonitorVolume() {
    monitorVolume.disabled = monitor.value === "off";
    if (monitorGain) {
      monitorGain.gain.setTargetAtTime(monitorVolume.valueAsNumber / 100, monitorGain.context.currentTime, 0.015);
    }
  }

  monitor.addEventListener("change", syncMonitorVolume);
  monitorVolume.addEventListener("input", syncMonitorVolume);
  syncMonitorVolume();

  record.addEventListener("click", async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      feedback("此页面无法使用麦克风。请在本机浏览器打开，或导入录音。", true);
      return;
    }
    const current = ++request;
    clearAudio();
    clearPreview();
    picker.value = "";
    downbeat.value = "0";
    const mode = monitor.value;
    setRecordingState("starting");
    playback.stopPlayback();
    feedback("正在请求麦克风权限…");
    let stream;
    let monitorContext;
    if (mode !== "off") {
      try { monitorContext = playback.prepareMonitor(); } catch { /* Microphone capture can still start. */ }
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (current !== request) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      const active = new MediaRecorder(stream);
      recorder = active;
      const chunks = [];
      let failed = false;
      let limit;
      let monitorDownbeat;
      active.addEventListener("dataavailable", ({ data }) => {
        if (data.size) chunks.push(data);
      });
      active.addEventListener("error", () => {
        failed = true;
        if (recorder === active) stopMonitor();
      });
      active.addEventListener("stop", async () => {
        clearTimeout(limit);
        if (recorder === active) {
          stopMonitor();
          recorder = undefined;
        }
        stream.getTracks().forEach((track) => track.stop());
        if (current !== request) return;
        setRecordingState("processing");
        try {
          if (failed) {
            feedback("录音中断，请重新录制。", true);
            return;
          }
          const take = new Blob(chunks, { type: active.mimeType });
          if (take.size) {
            takeUrl = URL.createObjectURL(take);
            recordingAudio.src = takeUrl;
            recordingAudio.hidden = false;
          }
          await analyze(take, current, true, monitorDownbeat);
        } finally {
          if (current === request) setRecordingState("idle");
        }
      });
      const captureStart = monitorContext?.currentTime;
      active.start();
      let message = "正在录音。念完后点击「停止并识别」。";
      if (mode !== "off") {
        message = "未能开启监听，麦克风正在录音。";
        if (monitorContext?.state === "running") {
          try {
            const project = recordingMonitor(getProject(), mode);
            monitorDownbeat = startMonitor(monitorContext, project) - captureStart;
            const playingKick = project.tracks[0] !== metronome;
            const title = playingKick ? "循环 Kick 轨" : "BPM 节拍器";
            const fallback = mode === "kick" && !playingKick ? "Kick 轨没有可播放的事件，已切换节拍器。" : "";
            message = `${fallback}正在录音 · ${project.bpm} BPM · ${title}。`;
          } catch {
            stopMonitor();
          }
        }
      }
      limit = setTimeout(() => {
        if (recorder !== active || active.state !== "recording") return;
        stopMonitor();
        active.stop();
      }, maxSeconds * 1000);
      setRecordingState("recording");
      feedback(message);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      if (current !== request) return;
      stopMonitor();
      recorder = undefined;
      setRecordingState("idle");
      const message = error.name === "NotAllowedError" ? "没有麦克风权限。请在浏览器允许后重试，或导入录音。"
        : error.name === "NotFoundError" ? "没有找到麦克风，请连接麦克风后重试。"
          : "无法开始录音，请检查麦克风是否可用。";
      feedback(message, true);
    }
  });
  stop.addEventListener("click", () => {
    if (recorder?.state !== "recording") return;
    stopMonitor();
    setRecordingState("processing");
    feedback("正在结束录音…");
    recorder.stop();
  });
  function reset() {
    request += 1;
    stopMonitor();
    recorder?.stream.getTracks().forEach((track) => track.stop());
    recorder = undefined;
    clearAudio();
    clearPreview();
    downbeat.value = "0";
    feedback("");
    setRecordingState("idle");
  }
  window.addEventListener("pagehide", reset);
  downbeat.addEventListener("input", () => {
    if (recordingPreview) return;
    refresh();
  });
  downbeat.addEventListener("change", () => {
    if (!recordingPreview) return;
    const changed = reference.setDownbeat(downbeat.valueAsNumber, "recording");
    refresh();
    if (!changed) feedback("首拍位置必须位于录音内。", true);
  });
  snap.addEventListener("change", refresh);
  previewBar.addEventListener("change", () => { if (pending) showPreview(); });
  apply.addEventListener("click", () => {
    if (!pending?.events.length) return;
    const { bars } = pending;
    const events = pending.events.map((event) => ({ ...event, id: crypto.randomUUID() }));
    if (recordingPreview) reference.showRecording();
    if (applyEvents(events, bars)) {
      pending = undefined;
      apply.disabled = true;
      feedback(recordingPreview
        ? `已写入 ${events.length} 个 Flow 事件。点「播放」可同步对照本次录音。`
        : `已写入 ${events.length} 个 Flow 事件。可播放试听、手动编辑或撤销。`);
    }
  });
  return {
    refresh, analyzeSong, invalidateSong, reset,
    get capturing() { return recordingState === "starting" || recordingState === "recording"; },
  };
}
