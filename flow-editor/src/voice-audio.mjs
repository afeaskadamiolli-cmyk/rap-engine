export async function processLocally(mode, channelData, signal, model) {
  const body = new Float32Array(channelData.length * channelData[0].length);
  channelData.forEach((channel, index) => body.set(channel, index * channel.length));
  const headers = { "Content-Type": "application/octet-stream", "X-RapEngine-Audio": "pcm-f32" };
  if (model) headers["X-RapEngine-Model"] = model;
  const response = await fetch("/audio/" + mode, {
    method: "POST", body, signal,
    headers,
  });
  if (!response.ok) {
    if (response.status === 503) throw new Error(await response.text() || "本机音频模型处理失败。");
    if (response.status === 409) throw new Error("本机正在处理另一段音频，请稍后重试。");
    throw new Error("本机音频服务不可用，请重启 Flow Editor。");
  }
  if (model && response.headers.get("X-RapEngine-Model") !== model) {
    throw new Error("请重启 Flow Editor 本机服务后重新分析，以使用选定的模型。");
  }
  const result = new Float32Array(await response.arrayBuffer());
  if (result.length !== channelData[0].length) throw new Error("本机音频服务返回了不完整的音频。");
  return result;
}

export function monoBuffer(samples, rate) {
  return { length: samples.length, sampleRate: rate, numberOfChannels: 1, getChannelData: () => samples };
}

export function analyzeAudio(kind, channels, sampleRate, { signal, ...options } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL("./audio-analysis-worker.mjs", import.meta.url), { type: "module" });
    function finish(error, result) {
      worker.terminate();
      signal?.removeEventListener("abort", cancel);
      if (error) reject(error);
      else resolve(result);
    }
    function cancel() { finish(signal.reason); }
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onmessage = ({ data }) => finish(data.error && new Error(data.error), data);
    worker.onerror = () => finish(new Error("后台音频分析无法运行。"));
    worker.onmessageerror = () => finish(new Error("无法读取后台音频分析结果。"));
    try {
      worker.postMessage({ kind, channels, sampleRate, ...options }, channels.map((channel) => channel.buffer));
    } catch (error) {
      finish(error);
    }
  });
}

export function waveBlob(samples, rate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const data = new DataView(buffer);
  data.setUint32(0, 0x52494646);
  data.setUint32(4, buffer.byteLength - 8, true);
  data.setUint32(8, 0x57415645);
  data.setUint32(12, 0x666d7420);
  data.setUint32(16, 16, true);
  data.setUint16(20, 1, true);
  data.setUint16(22, 1, true);
  data.setUint32(24, rate, true);
  data.setUint32(28, rate * 2, true);
  data.setUint16(32, 2, true);
  data.setUint16(34, 16, true);
  data.setUint32(36, 0x64617461);
  data.setUint32(40, buffer.byteLength - 44, true);
  const pcm = new Int16Array(buffer, 44);
  for (let index = 0; index < pcm.length; index += 1) {
    pcm[index] = Math.round(Math.max(-1, Math.min(1, samples[index])) * 32767);
  }
  return new Blob([buffer], { type: "audio/wav" });
}
