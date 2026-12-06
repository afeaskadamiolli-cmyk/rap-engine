import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const contentTypes = {
  ".css": "text/css",
  ".html": "text/html",
  ".json": "application/json",
  ".mjs": "text/javascript",
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, "http://localhost");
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

const port = Number(process.env.RAP_FLOW_PORT || 4174);
server.listen(port, "127.0.0.1", () => {
  console.log("Flow Editor • http://127.0.0.1:" + server.address().port);
});
