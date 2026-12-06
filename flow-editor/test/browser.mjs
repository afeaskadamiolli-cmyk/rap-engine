import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const appPath = fileURLToPath(new URL("../", import.meta.url));
const localApps = [
  process.env.RAP_FLOW_BROWSER,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].filter(Boolean);

export async function poll(check, label, timeout = 15000) {
  const end = Date.now() + timeout;
  do {
    const result = await check();
    if (result) return result;
    await delay(100);
  } while (Date.now() < end);
  throw new Error("Timed out waiting for " + label);
}

async function stop(process) {
  if (!process?.pid || process.exitCode !== null || process.signalCode !== null) return;
  const exited = once(process, "exit");
  process.kill();
  await Promise.race([exited, delay(2500)]);
}

export async function withBrowser(run, browserFlags = []) {
  const browserPath = localApps.find((path) => existsSync(path));
  if (!browserPath) throw new Error("Set RAP_FLOW_BROWSER to the Chrome, Edge or Chromium executable.");
  const tempRoot = resolve(tmpdir());
  const profile = await mkdtemp(join(tempRoot, "rap-flow-"));
  const server = spawn(process.execPath, ["scripts/server.mjs"], {
    cwd: appPath,
    env: { ...process.env, RAP_FLOW_PORT: "0" },
    windowsHide: true,
  });
  let browser;
  let socket;
  try {
    const lines = createInterface({ input: server.stdout });
    let appUrl;
    lines.on("line", (line) => { appUrl = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0] || appUrl; });
    await poll(() => appUrl, "Flow Editor server");
    browser = spawn(browserPath, [
      "--headless",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-extensions",
      "--disable-sync",
      "--no-first-run",
      "--no-default-browser-check",
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      "--window-size=1440,640",
      ...browserFlags,
      "about:blank",
    ], { windowsHide: true, stdio: "ignore" });
    let browserError;
    browser.on("error", (error) => { browserError = error; });
    const port = await poll(async () => {
      if (browserError) throw browserError;
      if (browser.exitCode !== null) throw new Error("Chromium exited with code " + browser.exitCode);
      const address = await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
      return address.split(/\r?\n/)[0];
    }, "Chromium debugging port");
    const tabs = await fetch("http://127.0.0.1:" + port + "/json/list").then((res) => res.json());
    const page = tabs.find((tab) => tab.type === "page");
    socket = new WebSocket(page.webSocketDebuggerUrl);
    await once(socket, "open");
    const requests = new Map();
    let currentId = 0;
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      const request = requests.get(message.id);
      if (!request) return;
      requests.delete(message.id);
      clearTimeout(request.timeout);
      if (message.error) request.reject(new Error(message.error.message));
      else request.resolve(message.result);
    });
    function send(method, params = {}, timeoutMs = 10000) {
      return new Promise((resolve, reject) => {
        const id = ++currentId;
        const timeout = setTimeout(() => {
          requests.delete(id);
          reject(new Error("Chromium command timed out: " + method));
        }, timeoutMs);
        requests.set(id, { resolve, reject, timeout });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
    async function evaluate(expression, { userGesture = false, timeout = 10000 } = {}) {
      const execution = await send("Runtime.evaluate", {
        expression, returnByValue: true, awaitPromise: true, userGesture,
      }, timeout);
      if (execution.exceptionDetails) {
        throw new Error(execution.exceptionDetails.exception?.description || execution.exceptionDetails.text);
      }
      return execution.result.value;
    }
    await send("Page.enable");
    await send("Emulation.setDeviceMetricsOverride", {
      width: 1440, height: 640, deviceScaleFactor: 1, mobile: false,
    });
    const health = await send("Page.navigate", { url: appUrl });
    if (health.errorText) throw new Error(health.errorText);
    await poll(() => evaluate("Boolean(document.querySelector('.cell'))"), "four-bar timeline");
    return await run({ appUrl, send, evaluate, browserPath });
  } finally {
    socket?.close();
    await Promise.all([stop(browser), stop(server)]);
    const absoluteProfile = resolve(profile);
    if (dirname(absoluteProfile) === tempRoot && absoluteProfile.startsWith(join(tempRoot, "rap-flow-"))) {
      await rm(absoluteProfile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }).catch(() => {});
    }
  }
}
