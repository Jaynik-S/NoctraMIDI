import { test } from "node:test";
import assert from "node:assert/strict";
import { inferPedal } from "../src/auto-sustain.js";

function makeSong({
  ppq = 480,
  tempos = [{ tick: 0, bpm: 120 }],
  meters = [{ start: 0, numerator: 4, denominator: 4 }],
} = {}) {
  const sorted = [...tempos].sort((a, b) => a.tick - b.tick);
  const segments = [];
  let accSec = 0;
  for (let i = 0; i < sorted.length; i++) {
    const t = sorted[i];
    const usPerBeat = 60_000_000 / t.bpm;
    if (i > 0) {
      const prev = segments[i - 1];
      accSec += ((t.tick - prev.tick) * prev.usPerBeat) / 1_000_000 / ppq;
    }
    segments.push({ tick: t.tick, time: accSec, usPerBeat });
  }
  return {
    ppq,
    meters,
    seconds(tick) {
      if (tick <= 0) return 0;
      let idx = 0;
      while (idx + 1 < segments.length && segments[idx + 1].tick <= tick) idx++;
      const s = segments[idx];
      return s.time + ((tick - s.tick) * s.usPerBeat) / 1_000_000 / ppq;
    },
    tick(sec) {
      if (sec <= 0) return 0;
      let idx = 0;
      while (idx + 1 < segments.length && segments[idx + 1].time <= sec) idx++;
      const s = segments[idx];
      return s.tick + ((sec - s.time) * ppq * 1_000_000) / s.usPerBeat;
    },
  };
}

let nextId = 1;
function note(
  pitch,
  start,
  duration,
  { velocity = 80, track = 0, channel = 0 } = {},
) {
  return { id: nextId++, pitch, start, duration, velocity, track, channel };
}

function assertInvariants(intervals, ordered) {
  let prevEnd = 0;
  let noteIdx = 0;
  for (const iv of intervals) {
    assert.ok(Number.isInteger(iv.start), `start must be integer: ${iv.start}`);
    assert.ok(Number.isInteger(iv.end), `end must be integer: ${iv.end}`);
    assert.ok(iv.start >= 0, `start must be >= 0: ${iv.start}`);
    assert.ok(
      iv.end > iv.start,
      `end must exceed start: ${JSON.stringify(iv)}`,
    );
    assert.ok(
      iv.start >= prevEnd,
      `intervals must be sorted & non-overlapping: prevEnd=${prevEnd}, start=${iv.start}`,
    );
    while (
      noteIdx < ordered.length &&
      ordered[noteIdx].start + ordered[noteIdx].duration < iv.start
    ) {
      noteIdx++;
    }
    let extendsAny = false;
    for (
      let k = noteIdx;
      k < ordered.length && ordered[k].start < iv.end;
      k++
    ) {
      const end = ordered[k].start + ordered[k].duration;
      if (iv.start <= end && end < iv.end) {
        extendsAny = true;
        break;
      }
    }
    assert.ok(
      extendsAny,
      `interval ${JSON.stringify(iv)} must extend at least one released note`,
    );
    prevEnd = iv.end;
  }
}

test("empty input and single note produce no pedal intervals", () => {
  const song = makeSong();
  assert.deepEqual(inferPedal(song, []), []);
  assert.deepEqual(inferPedal(song, [note(60, 0, 480)]), []);
});

test("does not mutate input notes and emits nothing when notes are already held", () => {
  const song = makeSong();
  const ordered = [
    Object.freeze(note(48, 0, 960)),
    Object.freeze(note(52, 0, 960)),
    Object.freeze(note(55, 0, 960)),
    Object.freeze(note(53, 960, 960)),
    Object.freeze(note(57, 960, 960)),
    Object.freeze(note(60, 960, 960)),
  ];
  const intervals = inferPedal(song, ordered);
  assert.deepEqual(intervals, []);
});

test("broken chord lookahead sustains dry arpeggio across both hands and changes on new chord", () => {
  const song = makeSong();
  // Bar 1: C major broken chord split across two tracks/channels (dry 8ths)
  // Bar 2: F major broken chord split across two tracks/channels
  const ordered = [
    note(48, 0, 140, { track: 0, channel: 0 }), // C3 LH
    note(55, 240, 140, { track: 0, channel: 0 }), // G3 LH
    note(64, 480, 140, { track: 1, channel: 1 }), // E4 RH
    note(55, 720, 140, { track: 0, channel: 0 }), // G3 LH
    note(53, 960, 140, { track: 0, channel: 0 }), // F3 LH
    note(60, 1200, 140, { track: 1, channel: 1 }), // C4 RH
    note(69, 1440, 140, { track: 1, channel: 1 }), // A4 RH
    note(60, 1680, 140, { track: 1, channel: 1 }), // C4 RH
  ];
  const intervals = inferPedal(song, ordered);
  assertInvariants(intervals, ordered);
  assert.equal(
    intervals.length,
    2,
    `expected 2 pedal spans, got ${JSON.stringify(intervals)}`,
  );
  assert.ok(intervals[0].start <= 140 && intervals[0].end === 960);
  assert.ok(intervals[1].start >= 960 && intervals[1].start <= 1100);
  assert.equal(intervals[1].end, 1820);
});

test("adaptive near-simultaneous grouping unifies slightly rolled chords across hands", () => {
  const song = makeSong();
  // Rolled C major chord across 30ms (~29 ticks at 120 BPM, 480 PPQ)
  const ordered = [
    note(48, 0, 160, { track: 0, channel: 0 }),
    note(55, 10, 160, { track: 0, channel: 0 }),
    note(64, 20, 460, { track: 1, channel: 1 }), // held longer
    note(72, 28, 452, { track: 1, channel: 1 }),
  ];
  const intervals = inferPedal(song, ordered);
  assertInvariants(intervals, ordered);
  assert.equal(intervals.length, 1);
  assert.ok(intervals[0].start <= 160 && intervals[0].end === 480);
});

test("bass change cuts pedal even when upper notes share chord tones (C -> Am7)", () => {
  const song = makeSong();
  const ordered = [
    // C major broken chord
    note(48, 0, 180), // C3
    note(55, 240, 180), // G3
    note(64, 480, 180), // E4
    note(60, 720, 180), // C4
    // Lower bass A2 arrives with shared tones
    note(45, 960, 180), // A2
    note(52, 1200, 180), // E3
    note(60, 1440, 180), // C4
    note(69, 1680, 180), // A4
  ];
  const intervals = inferPedal(song, ordered);
  assertInvariants(intervals, ordered);
  assert.equal(intervals.length, 2, `got ${JSON.stringify(intervals)}`);
  assert.equal(intervals[0].end, 960);
  assert.ok(intervals[1].start >= 960);
});

test("sharp dissonance triggers pedal change", () => {
  const song = makeSong();
  const ordered = [
    note(48, 0, 180), // C3
    note(55, 240, 180), // G3
    note(64, 480, 180), // E4
    // Dissonant C#4 + F#4 chord enters
    note(61, 720, 220), // C#4
    note(66, 720, 220), // F#4
    note(73, 960, 220), // C#5
  ];
  const intervals = inferPedal(song, ordered);
  assertInvariants(intervals, ordered);
  assert.ok(intervals.length >= 1);
  assert.ok(
    intervals[0].end <= 720,
    `expected lift by 720, got ${JSON.stringify(intervals)}`,
  );
});

test("phrase gaps lift pedal cleanly and leave silence unpedaled", () => {
  const song = makeSong();
  const ordered = [
    // Phrase 1 ends at 620
    note(48, 0, 140),
    note(52, 240, 140),
    note(55, 480, 140),
    // Large rest: 620..1920 (~1.35s)
    // Phrase 2 begins at 1920
    note(53, 1920, 140),
    note(57, 2160, 140),
    note(60, 2400, 140),
  ];
  const intervals = inferPedal(song, ordered);
  assertInvariants(intervals, ordered);
  assert.equal(intervals.length, 2, `got ${JSON.stringify(intervals)}`);
  assert.equal(intervals[0].end, 620);
  assert.equal(intervals[1].start, 1920);
  assert.equal(intervals[1].end, 2540);
});

test("preserves detached staccato notes and chords without pedaling", () => {
  const song = makeSong();
  // Crisp staccato melody (dur=70 ticks ~73ms, ioi=240 ticks ~250ms)
  const staccatoMelody = [
    note(60, 0, 70),
    note(64, 240, 70),
    note(67, 480, 70),
    note(72, 720, 70),
    note(67, 960, 70),
    note(64, 1200, 70),
  ];
  assert.deepEqual(inferPedal(song, staccatoMelody), []);

  // Detached staccato chords (dur=110 ticks ~115ms, ioi=480 ticks ~500ms)
  const staccatoChords = [
    note(60, 0, 110),
    note(64, 0, 110),
    note(67, 0, 110),
    note(65, 480, 110),
    note(69, 480, 110),
    note(72, 480, 110),
    note(67, 960, 110),
    note(71, 960, 110),
    note(74, 960, 110),
  ];
  assert.deepEqual(inferPedal(song, staccatoChords), []);
});

test("preserves chromatic runs dry without smearing semitones", () => {
  const song = makeSong();
  const ordered = [
    note(60, 0, 190),
    note(61, 240, 190),
    note(62, 480, 190),
    note(63, 720, 190),
    note(64, 960, 190),
    note(65, 1200, 190),
    note(66, 1440, 190),
  ];
  assert.deepEqual(inferPedal(song, ordered), []);
});

test("avoids flutter on brief upper-register passing notes", () => {
  const song = makeSong();
  const ordered = [
    // C major accompaniment + melody with brief D4 passing note and brief F4 neighbor
    note(48, 0, 180),
    note(55, 0, 180),
    note(64, 0, 180), // E4
    note(62, 240, 150), // D4 brief passing note
    note(60, 480, 180), // C4 returns to chord
    note(65, 720, 150), // F4 brief upper neighbor
    note(64, 960, 180), // E4 returns to chord
    note(55, 1200, 180), // G3 chord tone
    // New chord at 1440
    note(53, 1440, 180), // F3
    note(60, 1680, 180), // C4
    note(69, 1920, 180), // A4
  ];
  const intervals = inferPedal(song, ordered);
  assertInvariants(intervals, ordered);
  assert.equal(
    intervals.length,
    2,
    `passing notes should not cause flutter: ${JSON.stringify(intervals)}`,
  );
  assert.equal(intervals[0].end, 1440);
});

test("bounds pedal buildup during long single-chord arpeggio stream", () => {
  const song = makeSong();
  const pitches = [48, 52, 55, 60, 64, 67, 72, 67, 64, 60, 55, 52];
  const ordered = [];
  // 16 seconds worth of 8th-note C major arpeggios
  for (let i = 0; i < 64; i++) {
    ordered.push(note(pitches[i % pitches.length], i * 240, 180));
  }
  const intervals = inferPedal(song, ordered);
  assertInvariants(intervals, ordered);
  assert.ok(
    intervals.length >= 3,
    `expected bounded splits, got ${intervals.length}`,
  );
  for (const iv of intervals) {
    const durSec = song.seconds(iv.end) - song.seconds(iv.start);
    assert.ok(
      durSec <= 5.05,
      `interval too long (${durSec.toFixed(2)}s): ${JSON.stringify(iv)}`,
    );
  }
});

test("adapts timing under rubato tempo changes", () => {
  // Fast bar 1 (160 BPM, beat = 0.375s), slow rubato bar 2 (50 BPM, beat = 1.2s)
  const song = makeSong({
    tempos: [
      { tick: 0, bpm: 160 },
      { tick: 1920, bpm: 50 },
    ],
  });
  // Bar 1: fast C major broken chord
  // Bar 2: slow F major broken chord with 0.35s gap between notes (not a phrase gap at 50 BPM!)
  const ordered = [
    note(48, 0, 180),
    note(55, 240, 180),
    note(64, 480, 180),
    note(55, 720, 180),
    // Phrase gap in bar 1 (900..1920 = 1.06s at 160 BPM)
    note(53, 1920, 340), // 0.85s at 50 BPM
    note(60, 2400, 340), // 0.35s silence before this note (<< 0.78s rubato phrase gap)
    note(69, 2880, 340),
  ];
  const intervals = inferPedal(song, ordered);
  assertInvariants(intervals, ordered);
  assert.equal(intervals.length, 2, `got ${JSON.stringify(intervals)}`);
  assert.equal(intervals[0].end, 900);
  assert.equal(intervals[1].start, 1920);
  assert.equal(intervals[1].end, 3220);
});

test("handles non-4/4 meters and runs quickly on large input without quadratic blowup", () => {
  const song = makeSong({
    meters: [{ start: 0, numerator: 3, denominator: 4 }],
  });
  const ordered = [];
  const chords = [
    [48, 52, 55, 60],
    [53, 57, 60, 65],
    [55, 59, 62, 67],
    [48, 52, 55, 60],
  ];
  for (let bar = 0; bar < 1000; bar++) {
    const chord = chords[bar % chords.length];
    const base = bar * 1440;
    for (let k = 0; k < 6; k++) {
      ordered.push(note(chord[k % chord.length], base + k * 240, 180));
    }
  }
  const t0 = performance.now();
  const intervals = inferPedal(song, ordered);
  const elapsedMs = performance.now() - t0;
  assertInvariants(intervals, ordered);
  assert.ok(intervals.length >= 250);
  assert.ok(
    elapsedMs < 500,
    `expected linear speed, took ${elapsedMs.toFixed(1)}ms`,
  );
});

test("connects played-out block chords but clears opposing harmonies", () => {
  const notes = [
    [48, 60, 64, 67],
    [42, 58, 61, 66],
    [50, 62, 66, 69],
  ].flatMap((ps, i) => ps.map((pitch) => note(pitch, 960 * i, 740)));
  const spans = inferPedal(makeSong(), notes);
  assert.deepEqual(
    spans.map((s) => s.end),
    [960, 1920],
  );
  assert.ok(spans[1].start > 960 && spans[1].start < 1050);
});

test("a long held bass does not trap released notes indefinitely", () => {
  const spans = inferPedal(makeSong(), [note(36, 0, 24000), note(60, 0, 300)]);
  assert.ok(spans.length === 1 && spans[0].end <= 4800);
});
