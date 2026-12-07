import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { preferredSeparationModel, separationModels } from "./voice-model.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const weights = resolve(process.env.RAP_FLOW_MODELS || resolve(root, "..", "private", "flow-models"));
const audioLimits = { denoise: 180 * 48000 * 4, vocals: 600 * 44100 * 8 };
const audioTimeout = { denoise: 900_000, vocals: 3_600_000 };
let busy = false;

async function processAudio(request, response, mode) {
  if (request.headers.origin && request.headers.origin !== localOrigin) {
    response.writeHead(403).end();
    return;
  }
  const length = Number(request.headers["content-length"]);
  const alignment = mode === "denoise" ? 4 : 8;
  const model = request.headers["x-rapengine-model"] ?? preferredSeparationModel;
  if (mode === "vocals" && !separationModels.has(model)) {
    response.writeHead(400).end();
    return;
  }
  if (request.headers["content-type"] !== "application/octet-stream" ||
      request.headers["x-rapengine-audio"] !== "pcm-f32") {
    response.writeHead(415).end("需要本地编辑器发送的 PCM 音频");
    return;
  }
  if (!Number.isInteger(length) || length <= 0 || length > audioLimits[mode] || length % alignment !== 0) {
    response.writeHead(413).end("音频长度超出限制或 PCM 格式不正确");
    return;
  }
  if (busy) {
    response.writeHead(409).end("正在处理另一段音频，请稍后再试");
    return;
  }
  busy = true;
  let worker;
  let timeout;
  try {
    const audio = new ArrayBuffer(length);
    const bytes = new Uint8Array(audio);
    let offset = 0;
    for await (const chunk of request) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    if (offset !== length) throw new Error("partial PCM");
    if (response.destroyed) return;
    worker = new Worker(new URL("voice-worker.mjs", import.meta.url), {
      workerData: { audio, mode, weights, model }, transferList: [audio],
    });
    const result = await new Promise((resolveJob, rejectJob) => {
      worker.once("message", resolveJob);
      worker.once("error", rejectJob);
      worker.once("exit", () => rejectJob(new Error("audio worker exited")));
      response.once("close", () => rejectJob(new Error("audio client disconnected")));
      timeout = setTimeout(() => rejectJob(new Error("audio processing timed out")), audioTimeout[mode]);
    });
    if (result.error) {
      response.writeHead(503, { "Content-Type": "text/plain; charset=utf-8" }).end(result.error);
      return;
    }
    const headers = { "Content-Type": "application/octet-stream", "Cache-Control": "no-store" };
    if (mode === "vocals") headers["X-RapEngine-Model"] = model;
    response.writeHead(200, headers)
      .end(Buffer.from(result.audio));
  } catch (error) {
    if (!response.destroyed) response.writeHead(500).end("本机音频处理失败");
  } finally {
    clearTimeout(timeout);
    if (worker) await worker.terminate();
    busy = false;
  }
}
const contentTypes = {
  ".css": "text/css",
  ".html": "text/html",
  ".json": "application/json",
  ".mjs": "text/javascript",
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://localhost");
    if (request.method === "POST" && ["/audio/denoise", "/audio/vocals"].includes(url.pathname)) {
      await processAudio(request, response, url.pathname.split("/").at(-1));
      return;
    }
    const path = resolve(root, "." + decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname));
    const filePath = relative(root, path);
    const contentType = contentTypes[extname(path)];
    if (!contentType || filePath === ".." || filePath.startsWith(".." + sep)) {
      response.writeHead(404).end();
      return;
    }
    const content = await readFile(path);
    response.writeHead(200, { "Content-Type": contentType + "; charset=utf-8" }).end(content);
  } catch (error) {
    const status = error instanceof URIError ? 400 : error.code === "ENOENT" ? 404 : 500;
    response.writeHead(status).end();
  }
});

let localOrigin;
const port = Number(process.env.RAP_FLOW_PORT || 4174);
server.listen(port, "127.0.0.1", () => {
  localOrigin = "http://127.0.0.1:" + server.address().port;
  console.log("Flow Editor • " + localOrigin);
});
