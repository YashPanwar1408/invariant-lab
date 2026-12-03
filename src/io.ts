import { mkdir, open, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { z } from "zod";
import { html, junit } from "./reports.js";
import { results } from "./run.js";
import type { Artifact } from "./run.js";

export class InputError extends Error {}
export async function load<T>(file: string, schema: z.ZodType<T>) {
  try {
    const handle = await open(file, "r");
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > 3_000_000)
        throw new Error("Expected a file under 3 MB");
      const data = await handle.readFile("utf8");
      return schema.parse(
        file.endsWith(".json")
          ? JSON.parse(data)
          : parse(data, { maxAliasCount: 0, uniqueKeys: true }),
      );
    } finally {
      await handle.close();
    }
  } catch (err) {
    throw new InputError(
      file + " — " + (err instanceof Error ? err.message : "invalid input"),
    );
  }
}

export async function save(a: Artifact, root: string) {
  const parent = resolve(root);
  await mkdir(parent, { recursive: true });
  const dir = join(parent, a.id);
  await mkdir(dir);
  try {
    const json = (o: unknown) => JSON.stringify(o, null, 2) + "\n";
    await writeFile(join(dir, "run.json"), json(a));
    await writeFile(join(dir, "results.json"), json(results(a)));
    await writeFile(
      join(dir, "observations.json"),
      json({
        version: 1,
        rules: a.scenario.rules,
        observations: a.observations,
      }),
    );
    await writeFile(join(dir, "report.html"), html(a));
    await writeFile(join(dir, "junit.xml"), junit(a));
    return dir;
  } catch (err) {
    await rm(dir, { recursive: true, force: true });
    throw err;
  }
}
