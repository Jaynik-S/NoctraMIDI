import { chromium } from "playwright";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encode } from "../src/midi.js";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1240, height: 760 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.setDefaultTimeout(10000);
  await page.addInitScript(() => {
    const connect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function (dest, ...args) {
      if (dest instanceof AudioDestinationNode) {
        window.meter = this.context.createAnalyser();
        meter.fftSize = 4096;
        connect.call(this, meter);
      }
      return connect.call(this, dest, ...args);
    };
    window.starts = [];
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      starts.push({
        when: args[0],
        offset: args[1],
        rate: this.playbackRate.value,
      });
      return start.apply(this, args);
    };
    window.measure = async (ms) => {
      const data = new Float32Array(meter.fftSize);
      let peak = 0,
        sum = 0,
        count = 0;
      const end = performance.now() + ms;
      while (performance.now() < end) {
        await new Promise(requestAnimationFrame);
        meter.getFloatTimeDomainData(data);
        for (const x of data) {
          peak = Math.max(peak, Math.abs(x));
          sum += x * x;
          count++;
        }
      }
      return { peak, rms: Math.sqrt(sum / count) };
    };
  });
  await page.goto(pathToFileURL("dist/index.html").href);
  const open = async () => {
    await page.click("#sample");
    await page.waitForSelector("#play:enabled");
  };
  await open();
  assert.equal(await page.inputValue("#sound"), "grand");
  const presets = ["grand", "concert", "modern", "upright", "felt"];
  const choose = (id) => page.selectOption("#sound", id);
  const levels = [];
  const box = await page.locator("canvas").boundingBox();
  for (const id of presets) {
    await choose(id);
    const before = await page.evaluate(() => starts.length);
    await page.mouse.click((box.width * 23.5) / 52, box.y + box.height - 14);
    const level = await page.evaluate(() => measure(430));
    console.log(id, level);
    assert.equal(await page.evaluate(() => starts.length), before + 1);
    assert.ok(level.rms > 0.001 && level.peak < 1);
    levels.push(level.rms);
    await page.waitForTimeout(450);
  }
  assert.ok(Math.max(...levels) / Math.min(...levels) < 2);
  await page.reload();
  await open();
  assert.equal(await page.inputValue("#sound"), "felt");
  await page.click("#play");
  for (const id of presets) {
    await choose(id);
    const t = Number(await page.inputValue("#seek"));
    const before = await page.evaluate(() => starts.length);
    const level = await page.evaluate(() => measure(850));
    assert.ok(level.rms > 0.001 && level.peak < 1);
    assert.ok((await page.evaluate(() => starts.length)) > before);
    assert.ok(Number(await page.inputValue("#seek")) > t);
  }
  for (const speed of ["0.25×", "2×"]) {
    await page.selectOption("#speed", speed);
    await page.locator("#seek").click();
    const t = Number(await page.inputValue("#seek"));
    await page.waitForTimeout(500);
    const elapsed = Number(await page.inputValue("#seek")) - t;
    assert.ok(Math.abs(elapsed - 0.5 * parseFloat(speed)) < 0.2);
  }
  await page.click("#play");
  await choose("grand");
  await page.reload();
  await open();
  assert.equal(await page.inputValue("#sound"), "grand");
  const notes = Array.from({ length: 48 }, (_, i) => ({
    pitch: 36 + i,
    start: 0,
    duration: 3840,
    velocity: 127,
    track: 0,
    channel: 0,
  }));
  await page.setInputFiles("#file", {
    name: "chord.mid",
    mimeType: "audio/midi",
    buffer: Buffer.from(encode({ ppq: 480, tracks: ["Piano"] }, notes)),
  });
  await page.getByText("chord.mid").waitFor();
  await page.click("#play");
  const chord = await page.evaluate(() => measure(550));
  console.log("48-key chord", chord);
  assert.ok(chord.peak < 1 && chord.rms > 0.01);
  await page.click("#play");
  await page.waitForTimeout(1300);
  const tail = await page.evaluate(() => measure(150));
  console.log("Paused", tail);
  assert.ok(tail.peak < 0.003);
  // Seek to a gap after the bass key lifts but before the next arpeggio attack.
  const dry = encode(
    { ppq: 480, tracks: ["Piano"] },
    [48, 55, 60, 64, 67, 64, 60, 55].map((pitch, i) => ({
      pitch,
      start: i * 240,
      duration: 190,
      track: 0,
      channel: 0,
      velocity: 85,
    })),
  );
  await page.setInputFiles("#file", {
    name: "dry.mid",
    mimeType: "audio/midi",
    buffer: Buffer.from(dry),
  });
  await page.getByText("dry.mid").waitFor();
  const sustain = page.locator("#sustain");
  assert.equal(await sustain.getAttribute("aria-pressed"), "false");
  const download = async () => {
    const file = page.waitForEvent("download");
    await page.click("#save");
    return readFileSync(await (await file).path());
  };
  const original = await download();
  const seekGap = () =>
    page.evaluate(() => {
      starts.length = 0;
      const seek = document.querySelector("#seek");
      seek.value = String(215 / 960);
      seek.dispatchEvent(new Event("input"));
    });
  await page.selectOption("#speed", "1×");
  await page.click("#play");
  await seekGap();
  assert.equal(
    await page.evaluate(() => starts.some((s) => s.offset > 0.2)),
    false,
  );
  await sustain.click();
  const position = Number(await page.inputValue("#seek"));
  assert.ok(position > 0.2);
  await seekGap();
  assert.ok(
    await page.evaluate(() => starts.some((s) => s.offset > 0.2)),
    "Expected to resume a held bass sample",
  );
  await page.waitForTimeout(150);
  assert.ok(Number(await page.inputValue("#seek")) > 0.3);
  await page.click("#play");
  assert.deepEqual(await download(), original);
  assert.ok(await page.isDisabled("#undo"));
  await page.reload();
  await open();
  assert.equal(await sustain.getAttribute("aria-pressed"), "true");
  await sustain.click();
  assert.equal(await sustain.getAttribute("aria-pressed"), "false");
  console.log("Auto-Sustain seek, live switch, persistence and export passed");
  assert.deepEqual(errors, []);
  console.log("Piano checks passed");
} finally {
  await browser.close();
}
