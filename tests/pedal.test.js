import { parse, encode } from "../src/midi.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { pedalReleases } from "../src/pedal.js";
test("pedal follows channel and releases without changing note durations", () => {
  const cc = (absTick, value) => ({
    absTick,
    event: { type: "controller", controllerType: 64, channel: 1, value },
  });
  const { recordedEnd: stop } = pedalReleases({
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

test("auto preserves authored pedal and dry passages while filling a reset-only channel", () => {
  const song = parse(
    encode(
      { ppq: 480, tracks: ["Piano"] },
      [48, 55, 60, 64, 67, 64, 60, 55].map((pitch, i) => ({
        pitch,
        start: i * 240,
        duration: 190,
        track: 0,
        channel: 0,
        velocity: 80,
      })),
    ),
  );
  const cc = (channel, absTick, value) => ({
    absTick,
    order: 0,
    event: { type: "controller", controllerType: 64, channel, value },
  });
  song._midi.trackEvents[0].push(cc(0, 0, 0), cc(1, 0, 127), cc(1, 500, 0));
  const before = encode(song, song.notes);
  const pedal = pedalReleases(song);
  const auto = pedal.withAuto(song.notes);
  const first = song.notes[0];
  assert.equal(pedal.recordedEnd(first), 190);
  assert.ok(auto(first) > 240);
  assert.equal(auto({ ...first, channel: 1 }), 500);
  assert.equal(auto({ ...first, channel: 1, start: 600 }), 790);
  assert.equal(auto({ ...first, channel: 9 }), 190);
  assert.equal(auto({ ...first, pitch: 15 }), 190);
  assert.deepEqual(encode(song, song.notes), before);
  const edited = song.notes.map((n, i) => ({ ...n, start: i * 2400 }));
  assert.equal(pedal.withAuto(edited)(edited[0]), 190);
  assert.equal(pedal.withAuto(song.notes)(first), auto(first));
});
