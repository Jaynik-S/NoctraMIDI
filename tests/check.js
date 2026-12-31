import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { parse, encode } from "../src/midi.js";
import { readFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const browser = await chromium.launch();
try {
  const p = await browser.newPage({ viewport: { width: 1240, height: 760 } });
  const errors = [];
  p.on("pageerror", (e) => {
    errors.push(e);
    console.error(e);
  });
  p.setDefaultTimeout(3000);
  await p.goto(pathToFileURL("dist/index.html").href);
  await p.waitForTimeout(180);
  await p.screenshot({ path: "artifacts/empty.png" });
  await p.click("#sample");
  await p.waitForSelector("#play:enabled", { timeout: 10000 });
  await p.screenshot({ path: "artifacts/loaded.png" });
  await p.click("#help");
  assert.equal(await p.locator("dialog dt").count(), 12);
  await p.keyboard.press("Escape");
  assert.equal(await p.getAttribute("#hands", "aria-pressed"), "false");
  assert.equal(await p.getAttribute("#labels", "aria-pressed"), "false");
  assert.equal(await p.locator("#hand-legend").isVisible(), false);
  await p.click("#hands");
  await p.click("#labels");
  assert.equal(await p.getAttribute("#hands", "aria-pressed"), "true");
  assert.equal(await p.getAttribute("#labels", "aria-pressed"), "true");
  assert.equal(await p.locator("#hand-legend").isVisible(), true);
  assert.match(await p.innerText("#summary"), /0 deleted · 0 moved · 0 added/);
  assert.ok(await p.isDisabled("#undo"));
  for (const width of [360, 430, 600, 681, 768, 900, 961, 1024, 1240]) {
    await p.setViewportSize({ width, height: 760 });
    const clipped = await p.evaluate(() =>
      [
        ...document.querySelectorAll(
          "header, nav, footer, .timeline, .tools, .transport",
        ),
      ]
        .filter((el) => el.scrollWidth > el.clientWidth + 1)
        .map((el) => el.className || el.tagName),
    );
    assert.deepEqual(
      clipped,
      [],
      "Controls overflow at " + width + "px: " + clipped,
    );
    assert.ok((await p.locator("#seek").boundingBox()).width >= 60);
  }
  await p.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  const box = await p.locator("canvas").boundingBox();
  console.log(box, await p.locator("#summary").innerText());
  const strike =
    box.y + box.height - Math.min(96, box.height * 0.19, box.width * 0.073);
  const summary = () => p.innerText("#summary");
  const mouse = p.mouse;
  const x = (box.width * 30.5) / 52,
    y = strike - 225;
  await p.click("#snap");
  await mouse.dblclick(x, y);
  await p.click("#snap");
  assert.match(await summary(), /1 added/);
  await p.keyboard.press("Delete");
  assert.match(await summary(), /0 added/);
  await p.keyboard.press("Control+z");

  assert.match(await summary(), /1 added/);
  async function move(x, y, dx, dy) {
    await mouse.move(x, y);
    await mouse.down();
    await mouse.move(x + dx, y + dy, { steps: 4 });
    await mouse.up();
  }
  const bass = (1240 * 11.5) / 52,
    mid = strike - 120,
    key = 1240 / 52;
  await move(bass, mid, key, -30);
  assert.match(await summary(), /1 moved/);
  await move(bass + key, mid - 30, -key, 29);
  assert.match(await summary(), /0 moved/);
  await move(bass, strike - 5, 0, -35);
  assert.match(await summary(), /1 moved/);
  await move(bass, strike - 40, 0, 34);
  assert.match(await summary(), /0 moved/);
  await move(bass, strike - 329, 0, -28);
  assert.match(await summary(), /1 moved/);
  await mouse.click(bass, mid, { button: "right" });
  await p.click("[value=ok]");
  assert.match(await summary(), /0 moved/);
  await mouse.click(bass, mid);
  await p.keyboard.press("Backspace");
  assert.match(await summary(), /1 deleted/);
  await mouse.click(bass, mid, { button: "right" });
  await p.click("[value=cancel]");
  assert.match(await summary(), /1 deleted/);
  await mouse.click(bass, mid, { button: "right" });
  await p.click("[value=ok]");
  assert.match(await summary(), /0 deleted/);
  await p.keyboard.press("Control+z");
  await p.keyboard.press("Control+y");
  await move(bass - 20, strike - 135, 135, 113);
  assert.match(await p.innerText("#count"), /^2 selected/);
  await p.locator("#velocity").focus();
  await p.keyboard.press("End");
  await p.click("#next");
  await p.waitForTimeout(310);
  await p.click("#diff");
  await p.click("#diff");
  const dl = p.waitForEvent("download");
  await p.click("#save");
  const path = await (await dl).path();
  const exportedMidi = readFileSync(path);
  const result = parse(exportedMidi);
  assert.equal(result.notes.length, 181);
  assert.ok(
    result.notes.some(
      (n) => n.pitch === 72 && n.start === 1320 && n.duration === 120,
    ),
  );
  assert.equal(result.notes.filter((n) => n.velocity === 127).length, 2);
  const expectedSummary = await summary();
  const htmlDlEvent = p.waitForEvent("download");
  await p.click("#save-html");
  const htmlDl = await htmlDlEvent;
  assert.equal(htmlDl.suggestedFilename(), "Nocturne in E minor-review.html");
  const htmlPath = join(tmpdir(), `noctramidi-check-${Date.now()}.html`);
  await htmlDl.saveAs(htmlPath);
  const reviewSource = readFileSync(htmlPath, "utf8");
  assert.equal(
    reviewSource.match(/id="noctra-snapshot"/g)?.length,
    1,
    "Exported HTML should contain exactly one embedded snapshot",
  );
  const reviewPage = await browser.newPage({
    viewport: { width: 1240, height: 760 },
  });
  const reviewErrors = [];
  reviewPage.on("pageerror", (e) => {
    reviewErrors.push(e);
    console.error(e);
  });
  reviewPage.setDefaultTimeout(3000);
  await reviewPage.goto(pathToFileURL(htmlPath).href);
  await reviewPage.waitForSelector("#play:enabled", { timeout: 10000 });
  assert.equal(
    await reviewPage.title(),
    "Nocturne in E minor.mid — NoctraMIDI",
  );
  assert.equal(
    await reviewPage.innerText("#filename"),
    "Nocturne in E minor.mid",
  );
  assert.equal(await reviewPage.getAttribute("#diff", "aria-pressed"), "true");
  assert.equal(await reviewPage.innerText("#summary"), expectedSummary);
  assert.equal(await reviewPage.locator("#inspector").isVisible(), false);
  assert.equal(await reviewPage.isDisabled("#undo"), false);
  const reviewMidiDl = reviewPage.waitForEvent("download");
  await reviewPage.click("#save");
  assert.deepEqual(
    readFileSync(await (await reviewMidiDl).path()),
    exportedMidi,
    "MIDI exported from standalone HTML review must match original export",
  );
  await reviewPage.keyboard.press("Control+z");
  assert.match(
    await reviewPage.innerText("#summary"),
    /0 deleted · 0 moved · 0 added/,
  );
  await reviewPage.keyboard.press("Control+y");
  assert.equal(await reviewPage.innerText("#summary"), expectedSummary);
  const reExportDlEvent = reviewPage.waitForEvent("download");
  await reviewPage.click("#save-html");
  const reExportSource = readFileSync(
    await (await reExportDlEvent).path(),
    "utf8",
  );
  assert.equal(
    reExportSource.match(/id="noctra-snapshot"/g)?.length,
    1,
    "Re-exported HTML should replace snapshot cleanly without duplicating it",
  );
  assert.deepEqual(reviewErrors, []);
  await reviewPage.close();
  unlinkSync(htmlPath);
  await p.setInputFiles("#file", path);
  await p.click("[value=ok]");
  assert.match(await summary(), /0 added/);
  await p.click("#tracks");
  await p.locator("#layers input").first().uncheck();
  await p.keyboard.press("Escape");
  await p.click("#plus");
  await p.selectOption("#speed", "1.5×");
  await p.keyboard.press("Space");
  await p.waitForTimeout(450);
  await p.keyboard.press("Space");
  assert.ok(Number(await p.inputValue("#seek")) > 0.2);
  await p.click("#home");
  assert.equal(+(await p.inputValue("#seek")), 0);
  // Verify hand separation and note letters render distinctly on a single-track
  // MIDI without mutating export or undo history, and persist across reload.
  const singleTrack = encode({ ppq: 480, tracks: ["Single Piano"] }, [
    { pitch: 36, start: 0, duration: 960, velocity: 88, track: 0, channel: 0 },
    {
      pitch: 48,
      start: 240,
      duration: 480,
      velocity: 82,
      track: 0,
      channel: 0,
    },
    { pitch: 72, start: 0, duration: 960, velocity: 96, track: 0, channel: 0 },
    {
      pitch: 76,
      start: 480,
      duration: 480,
      velocity: 92,
      track: 0,
      channel: 0,
    },
  ]);
  await p.setInputFiles("#file", {
    name: "single-hand-test.mid",
    mimeType: "audio/midi",
    buffer: Buffer.from(singleTrack),
  });
  await p.getByText("single-hand-test.mid").waitFor();
  const canvasFrame = () =>
    p.evaluate(() => document.querySelector("canvas").toDataURL());
  const withBoth = await canvasFrame();
  await p.click("#labels");
  const handsOnly = await canvasFrame();
  assert.notEqual(
    withBoth,
    handsOnly,
    "Toggling note letters should change canvas",
  );
  await p.click("#hands");
  const plainSingle = await canvasFrame();
  assert.notEqual(
    handsOnly,
    plainSingle,
    "Toggling hand separation should change canvas",
  );
  const dlSingle = p.waitForEvent("download");
  await p.click("#save");
  const plainExport = readFileSync(await (await dlSingle).path());
  await p.click("#hands");
  await p.click("#labels");
  const dlBoth = p.waitForEvent("download");
  await p.click("#save");
  const bothExport = readFileSync(await (await dlBoth).path());
  assert.deepEqual(bothExport, plainExport);
  assert.ok(await p.isDisabled("#undo"));
  await p.reload();
  await p.click("#sample");
  await p.waitForSelector("#play:enabled", { timeout: 10000 });
  assert.equal(await p.getAttribute("#hands", "aria-pressed"), "true");
  assert.equal(await p.getAttribute("#labels", "aria-pressed"), "true");
  await p.click("#hands");
  await p.click("#labels");
  assert.equal(await p.getAttribute("#hands", "aria-pressed"), "false");
  assert.equal(await p.getAttribute("#labels", "aria-pressed"), "false");
  const dense = encode(
    { ppq: 480, tracks: ["Dense"] },
    Array.from({ length: 12000 }, (_, i) => ({
      pitch: 36 + (i % 48),
      start: Math.floor(i / 4) * 120,
      duration: 180,
      velocity: 65,
      track: 0,
      channel: 0,
    })),
  );
  await p.evaluate((bytes) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([Uint8Array.from(bytes)], "Dense.midi"));
    window.dispatchEvent(new DragEvent("drop", { dataTransfer }));
  }, Array.from(dense));
  await p.getByText("Dense.midi").waitFor();
  await p.click("#sustain");
  await p.locator("#seek").click();
  assert.ok(Number(await p.inputValue("#seek")) > 0);
  await p.click("#play");
  const fps = await p.evaluate(async () => {
    const start = performance.now();
    let now = start,
      count = 0;
    while (now - start < 2000) {
      now = await new Promise(requestAnimationFrame);
      count++;
    }
    return (count * 1000) / (now - start);
  });
  console.log("12k notes, headless animation frames/s:", fps.toFixed(1));
  await p.click("#play");
  assert.deepEqual(errors, []);
  console.log("Browser checks passed");
} finally {
  await browser.close();
}
