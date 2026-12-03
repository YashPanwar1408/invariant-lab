import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import { chromium } from "playwright-core";
import { serveStudio } from "../dist/studio.js";

const candidates =
  process.platform === "win32"
    ? [
        "C:/Program Files/Google/Chrome/Application/chrome.exe",
        "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
      ]
    : [
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
      ];
const executablePath =
  process.env.INVARIANTLAB_BROWSER ??
  (
    await Promise.all(
      candidates.map(async (p) =>
        access(p).then(
          () => p,
          () => null,
        ),
      ),
    )
  ).find(Boolean);
if (!executablePath)
  throw new Error(
    "Set INVARIANTLAB_BROWSER to a local Chromium-family executable",
  );
const server = await serveStudio({ port: 0 });
await mkdir(resolve(".invariantlab"), { recursive: true });
const profile = await mkdtemp(
  join(resolve(".invariantlab"), "browser-profile-"),
);
let browser;
try {
  browser = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    viewport: { width: 1280, height: 800 },
    args: ["--disable-gpu-shader-disk-cache", "--disk-cache-size=1"],
  });
  const page = browser.pages()[0] ?? (await browser.newPage());
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("http://127.0.0.1:" + server.address().port + "/");
  assert.match(
    await page.getByRole("heading", { name: "Run history" }).textContent(),
    /Run history/,
  );
  const quality = page.getByRole("link", { name: "Rule quality" });
  await quality.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("heading", { name: "Case-by-rule matrix" }).waitFor();
  const contentSuite = await page
    .locator("#suite option")
    .filter({ hasText: "Content ingestion" })
    .getAttribute("value");
  await page
    .getByRole("combobox", { name: "Quality suite" })
    .selectOption(contentSuite);
  const cell = page.getByRole("button", {
    name: "Retry double-counted, content.completed-once: Failed",
  });
  await cell.focus();
  await page.keyboard.press("Enter");
  assert.match(
    await page
      .getByRole("heading", { name: "Selected case and rule" })
      .locator("../..")
      .textContent(),
    /jobsCompleted = uniqueLogicalImports/,
  );
  await page.getByRole("link", { name: "Run inspector" }).click();
  const faultyRun = await page
    .locator("#pick option")
    .filter({ hasText: "local-incorrect · content-api" })
    .first()
    .getAttribute("value");
  await page
    .getByRole("combobox", { name: "Selected run" })
    .selectOption(faultyRun);
  await page.getByRole("button", { name: "Minimal failure" }).click();
  await page.getByRole("heading", { name: "Minimal saved failure" }).waitFor();
  assert.match(
    await page.locator("#evidence").textContent(),
    /jobsCompleted=3/,
  );
  await page.setViewportSize({ width: 390, height: 780 });
  const measure = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth,
    width: window.innerWidth,
    matrix: [...document.querySelectorAll(".scroll")].some(
      (el) => el.scrollWidth >= el.clientWidth,
    ),
  }));
  assert.ok(
    measure.page <= measure.width + 2,
    `Narrow layout overflowed: ${JSON.stringify(measure)}`,
  );
  await page.getByRole("link", { name: "Rule quality" }).click();
  await page.getByRole("heading", { name: "Case-by-rule matrix" }).waitFor();
  assert.equal(
    await page.getByRole("heading", { name: "Case-by-rule matrix" }).count(),
    1,
  );
  assert.deepEqual(errors, []);
  console.log(
    "PASS: Chrome history, keyboard-operated quality cell, minimal evidence, 390px layout and no page errors.",
  );
} finally {
  await browser?.close();
  await rm(profile, { recursive: true, force: true, maxRetries: 3 });
  await new Promise((ok) => {
    server.close(ok);
    server.closeAllConnections();
  });
}
