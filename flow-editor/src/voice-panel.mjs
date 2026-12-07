import { detectVoiceOnsets, previewVoiceFlow } from "./voice-flow.mjs";

const sampleRate = 16_000;
const maxBytes = 64 * 1024 * 1024;
const maxSeconds = 180;

function addCell(row, tag, label) {
  const cell = document.createElement(tag);
  cell.textContent = label;
  row.append(cell);
  return cell;
}

function previewTable(measures) {
  const table = document.createElement("table");
  table.setAttribute("aria-label", "按拍识别的节奏");
  const headers = table.createTHead().insertRow();
  for (const label of ["小节", "第 1 拍", "第 2 拍", "第 3 拍", "第 4 拍"]) {
    addCell(headers, "th", label).scope = "col";
  }
  const body = table.createTBody();
  measures.forEach((measure, index) => {
    const row = body.insertRow();
    addCell(row, "th", index + 1).scope = "row";
    for (const label of measure) addCell(row, "td", label);
  });
  return table;
}

export function connectVoicePanel(element, getProject, applyEvents) {
  const picker = element("voice-file");
  const downbeat = element("voice-downbeat");
  const snap = element("voice-snap");
  const apply = element("voice-apply");
  const status = element("voice-status");
  const preview = element("voice-preview");
  let request = 0;
  let onsets = [];
  let pending;

  function feedback(text, failed = false) {
    status.textContent = text;
    status.dataset.error = String(failed);
  }

  function refresh() {
    pending = undefined;
    apply.disabled = true;
    preview.hidden = true;
    preview.replaceChildren();
    if (onsets.length === 0) return;
    const project = getProject();
    try {
      pending = previewVoiceFlow(onsets, project, downbeat.valueAsNumber, snap.checked);
    } catch (error) {
      feedback(error.message, true);
      return;
    }
    const { measures, events, outOfRange, uncertain } = pending;
    const existing = project.tracks.find((track) => track.id === "flow")?.events.length ?? 0;
    const messages = [`${project.bpm} BPM · 工程内 ${events.length} 个推测起点`];
    if (outOfRange) messages.push(`${outOfRange} 个起点超出工程范围`);
    if (uncertain) messages.push(`${uncertain} 拍无法匹配常用细分，保留原始时序`);
    if (existing && events.length) messages.push(`应用将替换 Flow 轨的 ${existing} 个事件，可撤销`);
    feedback(messages.join("。") + "。");
    apply.disabled = events.length === 0;
    preview.append(previewTable(measures));
    preview.hidden = false;
  }

  picker.addEventListener("change", async () => {
    const file = picker.files[0];
    const current = ++request;
    onsets = [];
    refresh();
    feedback("");
    if (!file) return;
    if (file.size > maxBytes) {
      feedback("音频文件超过 64 MiB，请先裁剪。", true);
      return;
    }
    feedback("正在分析人声…");
    let decoded;
    try {
      const decoder = new OfflineAudioContext(1, 1, sampleRate);
      decoded = await decoder.decodeAudioData(await file.arrayBuffer());
    } catch {
      if (current === request) feedback("无法解码音频，请检查文件或转成 WAV 后重试。", true);
      return;
    }
    if (current !== request) return;
    if (decoded.duration > maxSeconds) {
      feedback("音频超过 3 分钟，请先裁剪。", true);
      return;
    }
    onsets = detectVoiceOnsets(decoded);
    if (onsets.length === 0) {
      feedback("没有检测到清晰的发声起点。请检查录音音量或重新录制。", true);
      return;
    }
    refresh();
  });
  downbeat.addEventListener("input", refresh);
  snap.addEventListener("change", refresh);
  apply.addEventListener("click", () => {
    if (!pending?.events.length) return;
    const events = pending.events.map((event) => ({ ...event, id: crypto.randomUUID() }));
    if (applyEvents(events)) {
      pending = undefined;
      apply.disabled = true;
      feedback(`已写入 ${events.length} 个 Flow 事件。可播放试听、手动编辑或撤销。`);
    }
  });
  return refresh;
}
