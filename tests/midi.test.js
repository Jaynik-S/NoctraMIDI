import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMidi, writeMidi } from "midi-file";
import { parse, encode, sample } from "../src/midi.js";

function toBytes(midiObj, opts) {
  return new Uint8Array(writeMidi(midiObj, opts));
}

function buildMultiTrackFixture() {
  return {
    header: { format: 1, numTracks: 3, ticksPerBeat: 960 },
    tracks: [
      [
        { deltaTime: 0, meta: true, type: "trackName", text: "Conductor" },
        {
          deltaTime: 0,
          meta: true,
          type: "timeSignature",
          numerator: 3,
          denominator: 4,
          metronome: 24,
          thirtyseconds: 8,
        },
        { deltaTime: 0, meta: true, type: "keySignature", key: -2, scale: 0 },
        {
          deltaTime: 0,
          meta: true,
          type: "setTempo",
          microsecondsPerBeat: 600_000,
        }, // 100 BPM
        { deltaTime: 0, meta: true, type: "marker", text: "Intro" },
        {
          deltaTime: 2880,
          meta: true,
          type: "setTempo",
          microsecondsPerBeat: 400_000,
        }, // 150 BPM at bar 2 (3 beats)
        {
          deltaTime: 0,
          meta: true,
          type: "timeSignature",
          numerator: 4,
          denominator: 4,
          metronome: 24,
          thirtyseconds: 8,
        },
        { deltaTime: 0, meta: true, type: "endOfTrack" },
      ],
      [
        { deltaTime: 0, meta: true, type: "trackName", text: "Melody" },
        { deltaTime: 0, type: "programChange", channel: 2, programNumber: 4 },
        {
          deltaTime: 0,
          type: "controller",
          channel: 2,
          controllerType: 7,
          value: 105,
        },
        {
          deltaTime: 0,
          type: "controller",
          channel: 2,
          controllerType: 64,
          value: 127,
        },
        {
          deltaTime: 0,
          type: "noteOn",
          channel: 2,
          noteNumber: 60,
          velocity: 90,
        },
        {
          deltaTime: 960,
          type: "noteOff",
          channel: 2,
          noteNumber: 60,
          velocity: 0,
        },
        // Back-to-back identical pitch
        {
          deltaTime: 0,
          type: "noteOn",
          channel: 2,
          noteNumber: 60,
          velocity: 85,
        },
        {
          deltaTime: 480,
          type: "controller",
          channel: 2,
          controllerType: 64,
          value: 0,
        },
        { deltaTime: 0, type: "pitchBend", channel: 2, value: 1024 },
        {
          deltaTime: 480,
          type: "noteOff",
          channel: 2,
          noteNumber: 60,
          velocity: 0,
        },
        { deltaTime: 0, type: "sysEx", data: [0x7e, 0x7f, 0x09, 0x01, 0xf7] },
        { deltaTime: 0, meta: true, type: "endOfTrack" },
      ],
      [
        { deltaTime: 0, meta: true, type: "trackName", text: "Bass" },
        { deltaTime: 0, type: "programChange", channel: 5, programNumber: 33 },
        {
          deltaTime: 0,
          type: "noteOn",
          channel: 5,
          noteNumber: 36,
          velocity: 100,
        },
        {
          deltaTime: 2880,
          type: "noteOn",
          channel: 5,
          noteNumber: 36,
          velocity: 0,
        }, // velocity 0 noteOff
        {
          deltaTime: 0,
          type: "noteOn",
          channel: 5,
          noteNumber: 43,
          velocity: 95,
        },
        {
          deltaTime: 960,
          type: "noteOff",
          channel: 5,
          noteNumber: 43,
          velocity: 64,
        },
        { deltaTime: 0, meta: true, type: "endOfTrack" },
      ],
    ],
  };
}

test("parse extracts PPQ, tracks indexed by MIDI track, notes, meters, bpm, and time map", () => {
  const bytes = toBytes(buildMultiTrackFixture(), {
    running: true,
    useByte9ForNoteOff: true,
  });
  const song = parse(bytes);

  assert.equal(song.ppq, 960);
  assert.deepEqual(song.tracks, ["Conductor", "Melody", "Bass"]);
  assert.equal(song.bpm, 100);
  assert.deepEqual(song.meters, [
    { start: 0, numerator: 3, denominator: 4 },
    { start: 2880, numerator: 4, denominator: 4 },
  ]);

  assert.equal(song.notes.length, 4);
  const ids = new Set(song.notes.map((n) => n.id));
  assert.equal(ids.size, 4);
  for (const n of song.notes) {
    assert.equal(typeof n.id, "number");
    assert.ok(Number.isInteger(n.start));
    assert.ok(Number.isInteger(n.duration));
    assert.ok(Number.isInteger(n.pitch));
    assert.ok(Number.isInteger(n.velocity));
    assert.ok(Number.isInteger(n.track));
    assert.ok(Number.isInteger(n.channel));
  }

  assert.deepEqual(
    song.notes.map(({ pitch, start, duration, velocity, track, channel }) => ({
      pitch,
      start,
      duration,
      velocity,
      track,
      channel,
    })),
    [
      {
        pitch: 36,
        start: 0,
        duration: 2880,
        velocity: 100,
        track: 2,
        channel: 5,
      },
      {
        pitch: 60,
        start: 0,
        duration: 960,
        velocity: 90,
        track: 1,
        channel: 2,
      },
      {
        pitch: 60,
        start: 960,
        duration: 960,
        velocity: 85,
        track: 1,
        channel: 2,
      },
      {
        pitch: 43,
        start: 2880,
        duration: 960,
        velocity: 95,
        track: 2,
        channel: 5,
      },
    ],
  );

  // Tempo map: ticks 0..2880 @ 100 BPM (0.6s/beat = 1.8s), then 150 BPM (0.4s/beat)
  assert.equal(song.seconds(0), 0);
  assert.ok(Math.abs(song.seconds(960) - 0.6) < 1e-9);
  assert.ok(Math.abs(song.seconds(2880) - 1.8) < 1e-9);
  assert.ok(Math.abs(song.seconds(3840) - 2.2) < 1e-9);

  // Inverse tick(seconds)
  assert.equal(song.tick(0), 0);
  assert.equal(song.tick(0.6), 960);
  assert.equal(song.tick(1.8), 2880);
  assert.equal(song.tick(2.2), 3840);
  assert.equal(song.tick(song.seconds(1920)), 1920);
  assert.equal(song.tick(song.seconds(5000)), 5000);
});

test("encode preserves metadata, PPQ, tracks, channels, controllers, tempo & signature changes", () => {
  const bytes = toBytes(buildMultiTrackFixture());
  const song = parse(bytes);
  const encoded = encode(song, song.notes);
  assert.ok(encoded instanceof Uint8Array);

  const reparsed = parse(encoded);
  assert.equal(reparsed.ppq, song.ppq);
  assert.equal(reparsed.bpm, song.bpm);
  assert.deepEqual(reparsed.tracks, song.tracks);
  assert.deepEqual(reparsed.meters, song.meters);
  assert.deepEqual(
    reparsed.notes.map(({ id, ...rest }) => rest),
    song.notes.map(({ id, ...rest }) => rest),
  );
  assert.ok(Math.abs(reparsed.seconds(4800) - song.seconds(4800)) < 1e-9);

  // Inspect raw MIDI events for preserved non-note metadata.
  const raw = parseMidi(encoded);
  assert.equal(raw.header.format, 1);
  assert.equal(raw.header.ticksPerBeat, 960);
  assert.equal(raw.tracks.length, 3);

  const t0Types = raw.tracks[0].map((e) => e.type);
  assert.ok(t0Types.includes("keySignature"));
  assert.ok(t0Types.includes("marker"));
  assert.equal(raw.tracks[0].filter((e) => e.type === "setTempo").length, 2);
  assert.equal(
    raw.tracks[0].filter((e) => e.type === "timeSignature").length,
    2,
  );

  const t1 = raw.tracks[1];
  assert.ok(
    t1.some(
      (e) =>
        e.type === "programChange" && e.channel === 2 && e.programNumber === 4,
    ),
  );
  assert.ok(
    t1.some(
      (e) =>
        e.type === "controller" &&
        e.channel === 2 &&
        e.controllerType === 7 &&
        e.value === 105,
    ),
  );
  assert.ok(
    t1.some(
      (e) =>
        e.type === "controller" &&
        e.channel === 2 &&
        e.controllerType === 64 &&
        e.value === 127,
    ),
  );
  assert.ok(
    t1.some(
      (e) =>
        e.type === "controller" &&
        e.channel === 2 &&
        e.controllerType === 64 &&
        e.value === 0,
    ),
  );
  assert.ok(
    t1.some(
      (e) => e.type === "pitchBend" && e.channel === 2 && e.value === 1024,
    ),
  );
  assert.ok(t1.some((e) => e.type === "sysEx"));

  // Ensure noteOff sorts before noteOn for back-to-back C4 at tick 960.
  let tick = 0;
  const eventsAt960 = [];
  for (const e of t1) {
    tick += e.deltaTime;
    if (tick === 960 && (e.type === "noteOn" || e.type === "noteOff")) {
      eventsAt960.push(e.type);
    }
  }
  assert.deepEqual(eventsAt960, ["noteOff", "noteOn"]);

  // Ensure programChange & CC at tick 0 precede noteOn at tick 0.
  let t = 0;
  const t1At0 = [];
  for (const e of t1) {
    t += e.deltaTime;
    if (t === 0) t1At0.push(e.type);
  }
  assert.ok(t1At0.indexOf("programChange") < t1At0.indexOf("noteOn"));
  assert.ok(t1At0.indexOf("controller") < t1At0.indexOf("noteOn"));
});

test("encode applies note edits accurately without mutating source song", () => {
  const song = parse(toBytes(buildMultiTrackFixture()));
  const originalSnapshot = JSON.stringify(song.notes);

  const edited = song.notes
    .filter((n) => n.pitch !== 43) // delete bass G2
    .map((n) =>
      n.pitch === 60 && n.start === 960
        ? { ...n, pitch: 64, start: 1200, duration: 720, velocity: 112 } // move/transpose/resize
        : { ...n },
    );
  edited.push({
    id: 999,
    pitch: 72,
    start: 1920,
    duration: 480,
    velocity: 77,
    track: 1,
    channel: 2,
  });

  const encoded = encode(song, edited);
  assert.equal(JSON.stringify(song.notes), originalSnapshot);

  const reparsed = parse(encoded);
  assert.deepEqual(
    reparsed.notes.map(({ id, ...rest }) => rest),
    [
      {
        pitch: 36,
        start: 0,
        duration: 2880,
        velocity: 100,
        track: 2,
        channel: 5,
      },
      {
        pitch: 60,
        start: 0,
        duration: 960,
        velocity: 90,
        track: 1,
        channel: 2,
      },
      {
        pitch: 64,
        start: 1200,
        duration: 720,
        velocity: 112,
        track: 1,
        channel: 2,
      },
      {
        pitch: 72,
        start: 1920,
        duration: 480,
        velocity: 77,
        track: 1,
        channel: 2,
      },
    ],
  );
  // Preserved metadata still intact after edits.
  assert.deepEqual(reparsed.tracks, song.tracks);
  assert.deepEqual(reparsed.meters, song.meters);
  assert.equal(reparsed.bpm, 100);
});

test("handles format 0 upgrade, defaults, overlapping/dangling notes, and clamping", () => {
  const fmt0 = toBytes({
    header: { format: 0, numTracks: 1, ticksPerBeat: 480 },
    tracks: [
      [
        // No trackName, no setTempo (default 120 BPM), no timeSignature (default 4/4)
        {
          deltaTime: 0,
          type: "noteOn",
          channel: 0,
          noteNumber: 64,
          velocity: 80,
        },
        {
          deltaTime: 240,
          type: "noteOn",
          channel: 0,
          noteNumber: 64,
          velocity: 70,
        },
        {
          deltaTime: 240,
          type: "noteOff",
          channel: 0,
          noteNumber: 64,
          velocity: 0,
        },
        {
          deltaTime: 480,
          type: "noteOff",
          channel: 0,
          noteNumber: 64,
          velocity: 0,
        },
        // Dangling noteOn closed at endOfTrack
        {
          deltaTime: 0,
          type: "noteOn",
          channel: 0,
          noteNumber: 67,
          velocity: 65,
        },
        { deltaTime: 480, meta: true, type: "endOfTrack" },
      ],
    ],
  });

  const song = parse(fmt0);
  assert.equal(song.bpm, 120);
  assert.deepEqual(song.meters, [{ start: 0, numerator: 4, denominator: 4 }]);
  assert.deepEqual(song.tracks, ["Track 1"]);
  assert.equal(song.notes.length, 3);
  assert.deepEqual(
    song.notes.map(({ pitch, start, duration }) => [pitch, start, duration]),
    [
      [64, 0, 480], // FIFO paired
      [64, 240, 720],
      [67, 960, 480], // dangling note closed at track end (1440)
    ],
  );
  assert.equal(song.seconds(480), 0.5);
  assert.equal(song.tick(0.5), 480);

  // Format 0 stays 0 when single track, upgrades to 1 when note targets track 1.
  const sameFmt = parseMidi(encode(song, song.notes));
  assert.equal(sameFmt.header.format, 0);

  const upgraded = encode(song, [
    ...song.notes,
    {
      id: 10,
      pitch: 200,
      start: -50,
      duration: 0,
      velocity: 0,
      track: 1,
      channel: 99,
    },
  ]);
  const upgradedMidi = parseMidi(upgraded);
  assert.equal(upgradedMidi.header.format, 1);
  assert.equal(upgradedMidi.tracks.length, 2);
  const reparsed = parse(upgraded);
  const clamped = reparsed.notes.find((n) => n.track === 1);
  assert.deepEqual(
    {
      pitch: clamped.pitch,
      start: clamped.start,
      duration: clamped.duration,
      velocity: clamped.velocity,
      channel: clamped.channel,
    },
    { pitch: 127, start: 0, duration: 1, velocity: 1, channel: 15 },
  );
});

test("handles duplicate same-tick tempo/meter events and SMPTE division", () => {
  const dupBytes = toBytes({
    header: { format: 1, numTracks: 1, ticksPerBeat: 480 },
    tracks: [
      [
        {
          deltaTime: 0,
          meta: true,
          type: "setTempo",
          microsecondsPerBeat: 500_000,
        },
        {
          deltaTime: 0,
          meta: true,
          type: "setTempo",
          microsecondsPerBeat: 750_000,
        }, // 80 BPM wins
        {
          deltaTime: 0,
          meta: true,
          type: "timeSignature",
          numerator: 4,
          denominator: 4,
          metronome: 24,
          thirtyseconds: 8,
        },
        {
          deltaTime: 0,
          meta: true,
          type: "timeSignature",
          numerator: 6,
          denominator: 8,
          metronome: 24,
          thirtyseconds: 8,
        },
        { deltaTime: 0, meta: true, type: "endOfTrack" },
      ],
    ],
  });
  const dupSong = parse(dupBytes);
  assert.equal(dupSong.bpm, 80);
  assert.deepEqual(dupSong.meters, [
    { start: 0, numerator: 6, denominator: 8 },
  ]);

  const smpteBytes = toBytes({
    header: { format: 1, numTracks: 1, framesPerSecond: 25, ticksPerFrame: 40 },
    tracks: [
      [
        {
          deltaTime: 0,
          type: "noteOn",
          channel: 0,
          noteNumber: 60,
          velocity: 80,
        },
        {
          deltaTime: 1000,
          type: "noteOff",
          channel: 0,
          noteNumber: 60,
          velocity: 0,
        },
        { deltaTime: 0, meta: true, type: "endOfTrack" },
      ],
    ],
  });
  const smpteSong = parse(smpteBytes);
  assert.equal(smpteSong.ppq, 1000);
  assert.ok(Math.abs(smpteSong.seconds(1000) - 1.0) < 1e-9);
  assert.equal(smpteSong.tick(1.0), 1000);
});

test("rejects invalid inputs and supports synthetic song encode", () => {
  assert.throws(() => parse(null), TypeError);
  assert.throws(() => parse(new Uint8Array([1, 2, 3])));
  assert.throws(() => encode(null), TypeError);

  const synthetic = {
    ppq: 480,
    bpm: 120,
    meters: [{ start: 0, numerator: 4, denominator: 4 }],
    tracks: ["Synth"],
    notes: [
      {
        id: 1,
        pitch: 69,
        start: 0,
        duration: 480,
        velocity: 100,
        track: 0,
        channel: 0,
      },
    ],
  };
  const reparsed = parse(encode(synthetic));
  assert.equal(reparsed.ppq, 480);
  assert.equal(reparsed.bpm, 120);
  assert.deepEqual(reparsed.tracks, ["Synth"]);
  assert.equal(reparsed.notes.length, 1);
  assert.equal(reparsed.notes[0].pitch, 69);
});

test("sample() produces a ~45s 2-hand piano song via parse() starting at tick 0", () => {
  const s = sample();
  assert.equal(s.ppq, 480);
  assert.equal(s.tracks.length, 3);
  assert.deepEqual(s.tracks, [
    "Nocturne in E Minor",
    "Right Hand",
    "Left Hand",
  ]);
  assert.deepEqual(s.meters, [{ start: 0, numerator: 4, denominator: 4 }]);
  assert.equal(s.bpm, 80);

  assert.ok(
    s.notes.length >= 120,
    `expected rich note count, got ${s.notes.length}`,
  );
  const minStart = Math.min(...s.notes.map((n) => n.start));
  const maxEnd = Math.max(...s.notes.map((n) => n.start + n.duration));
  assert.equal(minStart, 0);

  const totalSec = s.seconds(maxEnd);
  assert.ok(
    totalSec >= 43 && totalSec <= 48,
    `expected sample duration ~45s, got ${totalSec.toFixed(2)}s`,
  );

  // Two distinct hands on separate tracks & channels.
  const rhNotes = s.notes.filter((n) => n.track === 1 && n.channel === 0);
  const lhNotes = s.notes.filter((n) => n.track === 2 && n.channel === 1);
  assert.ok(rhNotes.length >= 45);
  assert.ok(lhNotes.length >= 100);
  assert.ok(rhNotes.some((n) => n.start === 0));
  assert.ok(lhNotes.some((n) => n.start === 0));

  // Verify dynamic velocity variety (not robotic flat velocity).
  const rhVels = new Set(rhNotes.map((n) => n.velocity));
  const lhVels = new Set(lhNotes.map((n) => n.velocity));
  assert.ok(rhVels.size >= 8);
  assert.ok(lhVels.size >= 8);

  // Verify valid MIDI ranges and unique IDs.
  const ids = new Set();
  for (const n of s.notes) {
    assert.ok(!ids.has(n.id));
    ids.add(n.id);
    assert.ok(n.pitch >= 21 && n.pitch <= 108);
    assert.ok(n.velocity >= 1 && n.velocity <= 127);
    assert.ok(n.duration >= 1);
  }

  // Round-trip encode -> parse preserves full sample fidelity including tempo changes & CC 64 pedal.
  const encoded = encode(s, s.notes);
  const reparsed = parse(encoded);
  assert.equal(reparsed.ppq, s.ppq);
  assert.equal(reparsed.bpm, s.bpm);
  assert.deepEqual(reparsed.tracks, s.tracks);
  assert.deepEqual(reparsed.meters, s.meters);
  assert.equal(reparsed.notes.length, s.notes.length);
  assert.ok(Math.abs(reparsed.seconds(maxEnd) - totalSec) < 1e-9);

  const raw = parseMidi(encoded);
  assert.ok(raw.tracks[0].filter((e) => e.type === "setTempo").length >= 4);
  assert.ok(
    raw.tracks[2].filter(
      (e) => e.type === "controller" && e.controllerType === 64,
    ).length >= 10,
  );
});
test("preserves trailing silence when the last note is removed", () => {
  const input = toBytes({
    header: { format: 0, ticksPerBeat: 480 },
    tracks: [
      [
        {
          deltaTime: 0,
          type: "noteOn",
          channel: 0,
          noteNumber: 60,
          velocity: 80,
        },
        {
          deltaTime: 240,
          type: "noteOff",
          channel: 0,
          noteNumber: 60,
          velocity: 0,
        },
        { deltaTime: 720, type: "endOfTrack", meta: true },
      ],
    ],
  });
  assert.equal(parseMidi(encode(parse(input), [])).tracks[0][0].deltaTime, 960);
});

