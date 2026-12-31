import { test } from "node:test";
import assert from "node:assert/strict";
import { separateHands, HAND_COLORS } from "../src/hands.js";
import { sample } from "../src/midi.js";

const song = { ppq: 480, seconds: (t) => (Math.max(0, t) * 0.5) / 480 };

function makeNotes(specs) {
  return specs.map(([pitch, start, duration = 240, extra = {}], i) => ({
    id: i + 1,
    pitch,
    start,
    duration,
    velocity: 80,
    track: 0,
    channel: 0,
    ...extra,
  }));
}

function assign(notes, targetSong = song) {
  const map = separateHands(targetSong, notes);
  return notes.map((n) => map.get(n.id));
}

test("empty input, single notes, and immutability", () => {
  assert.equal(separateHands(song, []).size, 0);
  assert.equal(separateHands(song, null).size, 0);
  assert.ok(HAND_COLORS.L && HAND_COLORS.R && HAND_COLORS.L !== HAND_COLORS.R);

  const singleLow = makeNotes([[48, 0, 480]]);
  const singleHigh = makeNotes([[72, 0, 480]]);
  assert.deepEqual(assign(singleLow), ["L"]);
  assert.deepEqual(assign(singleHigh), ["R"]);

  const frozen = Object.freeze(
    makeNotes([
      [48, 0, 480],
      [72, 0, 480],
    ]).map((n) => Object.freeze(n)),
  );
  const map = separateHands(song, frozen);
  assert.equal(map.get(1), "L");
  assert.equal(map.get(2), "R");
});

test("separates built-in two-hand Nocturne sample accurately from note geometry", () => {
  const s = sample();
  const map = separateHands(s, s.notes);
  assert.equal(map.size, s.notes.length);
  let matches = 0;
  for (const n of s.notes) {
    const expected = n.track === 1 ? "R" : "L";
    if (map.get(n.id) === expected) matches++;
  }
  assert.equal(matches, s.notes.length);
});

test("splits wide chords by hand span while keeping tight chords in one hand", () => {
  // Wide C-major chord across two hands: C2, G2 | E4, G4, C5
  const wide = makeNotes([
    [36, 0, 480],
    [43, 0, 480],
    [64, 0, 480],
    [67, 0, 480],
    [72, 0, 480],
  ]);
  assert.deepEqual(assign(wide), ["L", "L", "R", "R", "R"]);

  // Tight F3-A3-C4 chord straddling middle C stays all Left Hand
  const tightLeft = makeNotes([
    [53, 0, 480],
    [57, 0, 480],
    [60, 0, 480],
  ]);
  assert.deepEqual(assign(tightLeft), ["L", "L", "L"]);

  // C4-E4-G4-C5 octave chord stays all Right Hand
  const tightRight = makeNotes([
    [60, 0, 480],
    [64, 0, 480],
    [67, 0, 480],
    [72, 0, 480],
  ]);
  assert.deepEqual(assign(tightRight), ["R", "R", "R", "R"]);
});

test("tracks melody dipping below middle C and accompaniment rising to/above middle C", () => {
  // RH melody dips down to B3(59) and A3(57) while LH holds C2(36)
  const dip = makeNotes([
    [36, 0, 1920],
    [64, 0, 240],
    [62, 240, 240],
    [60, 480, 240],
    [59, 720, 240],
    [57, 960, 240],
    [59, 1200, 240],
    [60, 1440, 480],
  ]);
  assert.deepEqual(assign(dip), ["L", "R", "R", "R", "R", "R", "R", "R"]);

  // LH arpeggio rises through C4(60) and E4(64) while RH holds G5(79)
  const rise = makeNotes([
    [79, 0, 1920],
    [48, 0, 240],
    [55, 240, 240],
    [60, 480, 240],
    [64, 720, 240],
    [60, 960, 240],
    [55, 1200, 240],
    [48, 1440, 480],
  ]);
  assert.deepEqual(assign(rise), ["R", "L", "L", "L", "L", "L", "L", "L"]);

  // Simultaneous onset where LH peaks at C4(60) while RH steps to Bb4(70)
  const peak = makeNotes([
    [41, 0, 1900],
    [65, 0, 940],
    [69, 0, 940],
    [72, 0, 940],
    [48, 240, 320],
    [53, 480, 320],
    [57, 720, 320],
    [60, 960, 320],
    [70, 960, 460],
    [57, 1200, 320],
    [69, 1440, 460],
  ]);
  assert.deepEqual(assign(peak), [
    "L",
    "R",
    "R",
    "R",
    "L",
    "L",
    "L",
    "L",
    "R",
    "L",
    "R",
  ]);
});

test("separates rapid alternating hands and ignores percussion channel 9", () => {
  const alternating = makeNotes([
    [36, 0, 200],
    [72, 120, 200],
    [43, 240, 200],
    [76, 360, 200],
    [36, 480, 200],
    [79, 600, 200],
    [42, 0, 120, { channel: 9 }],
  ]);
  const map = separateHands(song, alternating);
  assert.deepEqual(
    alternating.slice(0, 6).map((n) => map.get(n.id)),
    ["L", "R", "L", "R", "L", "R"],
  );
  assert.equal(map.has(7), false);
});

test("handles 48-note chord and 12,000-note sequence quickly without blowup", () => {
  const chord48 = Array.from({ length: 48 }, (_, i) => ({
    id: i + 1,
    pitch: 36 + i,
    start: 0,
    duration: 480,
    velocity: 90,
    track: 0,
    channel: 0,
  }));
  const c48 = separateHands(song, chord48);
  assert.equal(c48.size, 48);
  assert.equal(c48.get(1), "L");
  assert.equal(c48.get(48), "R");

  const dense = Array.from({ length: 12000 }, (_, i) => ({
    id: i + 1,
    pitch: 36 + (i % 48),
    start: Math.floor(i / 4) * 120,
    duration: 180,
    velocity: 65,
    track: 0,
    channel: 0,
  }));
  const t0 = performance.now();
  const map = separateHands(song, dense);
  const elapsed = performance.now() - t0;
  assert.equal(map.size, 12000);
  assert.ok(elapsed < 500, `Expected <500ms for 12k notes, got ${elapsed}ms`);
});
