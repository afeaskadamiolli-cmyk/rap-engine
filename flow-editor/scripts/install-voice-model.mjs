import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { modelHash, modelPath } from "./voice-model.mjs";

const defaultRoot = fileURLToPath(new URL("../../private/flow-models", import.meta.url));
const target = resolve(process.env.RAP_FLOW_MODELS || defaultRoot, "scnet", "scnet.int8.onnx");
const existing = await readFile(target).catch(({ code }) => {
  if (code !== "ENOENT") throw new Error("无法读取已有权重");
  return null;
});
const matches = (file) => file && createHash("sha256").update(file).digest("hex") === modelHash;
if (matches(existing)) {
  console.log("SCNet 权重已就绪", target);
} else {
  const local = process.argv[2];
  let weights;
  if (local) {
    weights = await readFile(local);
  } else {
    const response = await fetch("https://huggingface.co/" + modelPath, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error("权重下载失败，HTTP " + response.status);
    weights = new Uint8Array(await response.arrayBuffer());
  }
  if (!matches(weights)) throw new Error("SCNet 权重 SHA-256 不匹配");
  await mkdir(dirname(target), { recursive: true });
  const temporary = target + "." + process.pid + ".tmp";
  await writeFile(temporary, weights);
  await rename(temporary, target);
  console.log("SCNet 权重已安装", target);
}
