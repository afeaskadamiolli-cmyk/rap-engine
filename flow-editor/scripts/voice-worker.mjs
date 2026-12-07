import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parentPort, workerData } from "node:worker_threads";

import { modelHash } from "./voice-model.mjs";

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

async function separateVocals(input, weights) {
  const file = await readFile(join(weights, "scnet", "scnet.int8.onnx"));
  if (createHash("sha256").update(file).digest("hex") !== modelHash) {
    throw new Error("SCNet 权重校验失败");
  }
  const { default: separate } = await import("@audio/neural-separate");
  const samples = input.length / 2;
  const { stems } = await separate([input.subarray(0, samples), input.subarray(samples)], {
    model: "scnet", weights: pathToFileURL(weights).href, targets: ["vocals"], sampleRate: 44100, device: "node",
  });
  const output = new Float32Array(samples);
  const [left, right] = stems.vocals;
  for (let i = 0; i < output.length; i += 1) output[i] = (left[i] + right[i]) * 0.5;
  return output;
}

try {
  const { audio, mode, weights } = workerData;
  const input = new Float32Array(audio);
  const output = mode === "denoise" ? await denoise(input) : await separateVocals(input, weights);
  parentPort.postMessage({ audio: output.buffer }, [output.buffer]);
} catch (error) {
  parentPort.postMessage({ error: error.code === "ENOENT" ? "本机音频模型或运行依赖缺失" : "本机音频处理失败" });
}
