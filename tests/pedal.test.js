import { test } from "node:test";
import assert from "node:assert/strict";
import { pedalReleases } from "../src/pedal.js";
test("pedal follows channel and releases without changing note durations", () => {
  const cc = (absTick, value) => ({
    absTick,
    event: { type: "controller", controllerType: 64, channel: 1, value },
  });
  const stop = pedalReleases({
    _midi: {
      trackEnds: [600],
      trackEvents: [[cc(20, 127), cc(50, 90), cc(150, 0), cc(400, 127)]],
    },
  });
  const note = Object.freeze({ channel: 1, start: 0, duration: 40 });
  assert.equal(stop(note), 150);
  assert.equal(stop({ ...note, channel: 0 }), 40);
  assert.equal(stop({ ...note, duration: 150 }), 150);
  assert.equal(stop({ ...note, duration: 300 }), 300);
  assert.equal(stop({ ...note, duration: 410 }), 600);
});
