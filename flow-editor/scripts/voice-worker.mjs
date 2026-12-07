import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";

import { preferredSeparationModel, separationModels } from "./voice-model.mjs";

async function denoise(input) {
  const { default: createRNNoise } = await import("@echogarden/rnnoise-wasm");
  const wasmPath = fileURLToPath(import.meta.resolve("@echogarden/rnnoise-wasm"));
  const module = await createRNNoise({ wasmBinary: await readFile(new URL("rnnoise.wasm", pathToFileURL(wasmPath))) });
  const frameSize = module._rnnoise_get_frame_size();
  const inputFrame = module._malloc(frameSize * 4);
  const outputFrame = module._malloc(frameSize * 4);
  const state = module._rnnoise_create(0);
  const output = new Float32Array(input.length);
  const raw = new Float32Array(frameSize);
  try {
    // RNNoise introduces a frame of delay. Flush one trailing frame and align the result.
    for (let start = 0; start < input.length + frameSize; start += frameSize) {
      for (let i = 0; i < frameSize; i += 1) raw[i] = (input[start + i] ?? 0) * 32768;
      module.HEAPF32.set(raw, inputFrame / 4);
      module._rnnoise_process_frame(state, outputFrame, inputFrame);
      if (start < frameSize) continue;
      const base = start - frameSize;
      for (let i = 0; i < frameSize && base + i < output.length; i += 1) {
        output[base + i] = module.HEAPF32[outputFrame / 4 + i] / 32768;
      }
    }
    return output;
  } finally {
    module._rnnoise_destroy(state);
    module._free(inputFrame);
    module._free(outputFrame);
  }
}

async function separateVocals(input, weights, model) {
  const { label, sha256 } = separationModels.get(model);
  let file;
  try {
    file = await readFile(join(weights, model, model + ".int8.onnx"));
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`缺少 ${label} 权重。请在 flow-editor 运行 npm run setup:voice-model -- ${model}。`);
    throw error;
  }
  if (createHash("sha256").update(file).digest("hex") !== sha256) {
    throw new Error(label + " 权重校验失败，请重新安装。");
  }
  const { default: separate } = await import("@audio/neural-separate");
  const samples = input.length / 2;
  const { stems } = await separate([input.subarray(0, samples), input.subarray(samples)], {
    model, weights: pathToFileURL(weights).href, targets: ["vocals"], sampleRate: 44100, device: "node",
  });
  const output = new Float32Array(samples);
  const [left, right] = stems.vocals;
  for (let i = 0; i < output.length; i += 1) output[i] = (left[i] + right[i]) * 0.5;
  return output;
}

try {
  const { audio, mode, weights, model = preferredSeparationModel } = workerData;
  const input = new Float32Array(audio);
  const output = mode === "denoise" ? await denoise(input) : await separateVocals(input, weights, model);
  parentPort.postMessage({ audio: output.buffer }, [output.buffer]);
} catch (error) {
  const detail = /^(缺少 SCNet|SCNet(-large)? 权重校验失败)/.test(error.message);
  parentPort.postMessage({ error: detail ? error.message : "本机音频处理失败，请检查运行依赖。" });
}
