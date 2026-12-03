import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { catalog } from "./evidence-store.js";
import { loadQualitySuites } from "./project-quality.js";
import { readdir, stat } from "node:fs/promises";
export { catalog, projectRun } from "./evidence-store.js";

const assets = fileURLToPath(new URL("../studio/", import.meta.url));
const bundled = fileURLToPath(new URL("../sample-run/", import.meta.url));
export type StudioOptions = {
  root?: string;
  samples?: boolean;
  port?: number;
  output?: string;
  quality?: string;
  label?: string;
};
export async function studioPage(options: StudioOptions) {
  const root = options.samples
    ? bundled
    : resolve(options.root ?? ".invariantlab/runs");
  const label = options.label ?? (options.samples
    ? "Bundled samples"
    : options.root
      ? root
      : ".invariantlab/runs");
  let data = await catalog(root, label, !options.samples && !options.root).catch((err) => {
    if (options.root && ["ENOENT", "ENOTDIR"].includes(err.code))
      throw Object.assign(new Error("History directory not found: " + root + ". Restore the saved runs from backup, or open bundled examples with: invariantlab studio --samples (from source: npm run studio -- --samples)"), {code: "ENOENT"});
    throw err;
  });
  if (
    !options.samples &&
    !options.root &&
    !data.runs.length &&
    !data.issues.length
  )
    data = await catalog(bundled, "Bundled samples");
  const qualityFiles: string[] = [];
  if (options.quality) qualityFiles.push(resolve(options.quality));
  else {
    qualityFiles.push(
      fileURLToPath(
        new URL("../examples/quality.inventory.json", import.meta.url),
      ),
    );
    if (!options.samples && !options.root) {
      const folder = resolve(".invariantlab/quality-suites");
      const files = await readdir(folder).catch(() => [] as string[]);
      const candidates = await Promise.all(
        files
          .filter((f) => f.endsWith(".json"))
          .map(async (f) => ({
            file: join(folder, f),
            modified: (await stat(join(folder, f))).mtimeMs,
          })),
      );
      candidates.sort((a, b) => b.modified - a.modified);
      if (candidates[0]) qualityFiles.push(candidates[0].file);
    }
  }
  const suites: Awaited<ReturnType<typeof loadQualitySuites>> = [];
  for (const path of qualityFiles) {
    try {
      suites.push(...(await loadQualitySuites([path], data.runs)));
    } catch (error) {
      if (options.quality) throw error;
      data.issues.push(
        "Quality suite " +
          basename(path) +
          " could not be loaded; check its referenced run IDs and format",
      );
    }
  }
  const [shell, css, js] = await Promise.all(
    ["index.html", "studio.css", "studio.js"].map((file) =>
      readFile(join(assets, file), "utf8"),
    ),
  );
  // The browser and Node tests use the same pure comparison implementation.
  const comparison = (
    await readFile(new URL("./comparison.js", import.meta.url), "utf8")
  ).replace(/^export /gm, "");
  const evaluator = (
    await readFile(new URL("./evaluator.js", import.meta.url), "utf8")
  ).replace(/^export /gm, "");
  const reducer = (
    await readFile(new URL("./reducer.js", import.meta.url), "utf8")
  )
    .replace(/^import .*\n/gm, "")
    .replace(/^export /gm, "");
  const nonce = randomBytes(18).toString("base64");
  const slots: Record<string, string> = {
    NONCE: nonce,
    CSS: css!,
    JS: comparison + "\n" + evaluator + "\n" + reducer + "\n" + js!,
    DATA: JSON.stringify({ ...data, suites, live: !options.output }).replaceAll(
      "<",
      "\\u003c",
    ),
  };
  return shell!.replace(
    /@@(NONCE|CSS|JS|DATA)@@/g,
    (_, key: string) => slots[key]!,
  );
}

export async function serveStudio(options: StudioOptions) {
  // Validate directory and resources before advertising the listening address.
  await studioPage(options);
  const server = createServer(async (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") {
      res.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    if (
      req.headers.host !==
      `127.0.0.1:${(server.address() as { port: number }).port}`
    ) {
      res.writeHead(403).end();
      return;
    }
    if (req.url !== "/") {
      res.writeHead(404).end();
      return;
    }
    try {
      const page = await studioPage(options);
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Frame-Options": "DENY",
      });
      res.end(req.method === "HEAD" ? undefined : page);
    } catch {
      res
        .writeHead(500, { "Content-Type": "text/plain" })
        .end("Could not open the run directory. Check the path and refresh.");
    }
  });
  await new Promise<void>((ok, fail) => {
    server.once("error", fail);
    server.listen(options.port ?? 0, "127.0.0.1", ok);
  });
  return server;
}
export async function startStudio(options: StudioOptions) {
  if (options.output) {
    const path = resolve(options.output);
    await writeFile(path, await studioPage(options), { flag: "wx" });
    console.log("Studio snapshot saved to", path);
    return;
  }
  const server = await serveStudio(options);
  console.log(
    "Open InvariantLab Studio at http://127.0.0.1:" +
      (server.address() as { port: number }).port +
      "/",
  );
  console.log("Press Ctrl+C to stop Studio.");
}
