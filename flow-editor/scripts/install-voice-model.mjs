import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { preferredSeparationModel, separationModels } from "./voice-model.mjs";

const defaultRoot = fileURLToPath(new URL("../../private/flow-models", import.meta.url));
const [argument, localPath, extra] = process.argv.slice(2);
const namedModel = separationModels.get(argument);
if (extra || (!namedModel && localPath)) throw new Error("用法：npm run setup:voice-model -- [scnet-large|scnet] [权重路径]");
// A single path was previously an offline install of the original SCNet model.
const model = namedModel ? argument : argument ? "scnet" : preferredSeparationModel;
const { label, revision, sha256 } = separationModels.get(model);
const filename = model + ".int8.onnx";
const target = resolve(process.env.RAP_FLOW_MODELS || defaultRoot, model, filename);
const existing = await readFile(target).catch(({ code }) => {
  if (code !== "ENOENT") throw new Error("无法读取已有权重");
  return null;
});
const matches = (file) => file && createHash("sha256").update(file).digest("hex") === sha256;
if (matches(existing)) {
  console.log(label + " 权重已就绪", target);
} else {
  const local = namedModel ? localPath : argument;
  let weights;
  if (local) {
    weights = await readFile(local);
  } else {
    const modelPath = `audiojs/${model}/resolve/${revision}/${filename}`;
    const response = await fetch("https://huggingface.co/" + modelPath, { signal: AbortSignal.timeout(180_000) });
    if (!response.ok) throw new Error("权重下载失败，HTTP " + response.status);
    weights = new Uint8Array(await response.arrayBuffer());
  }
  if (!matches(weights)) throw new Error(label + " 权重 SHA-256 不匹配");
  await mkdir(dirname(target), { recursive: true });
  const temporary = target + "." + process.pid + ".tmp";
  await writeFile(temporary, weights);
  await rename(temporary, target);
  console.log(label + " 权重已安装", target);
}
