import { inferPedal } from "./auto-sustain.js";

// Both recorded events and virtual holds are ordered by start tick.
function lastAt(events, tick) {
  let lo = 0,
    hi = events.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (events[mid].start <= tick) lo = mid + 1;
    else hi = mid;
  }
  return events[lo - 1];
}

// Compute sounding ends separately so pedal holds never change exported note lengths.
export function pedalReleases(song) {
  const channels = Array.from({ length: 16 }, () => []);
  for (const track of song._midi.trackEvents) {
    for (const { event, absTick } of track) {
      if (event.type === "controller" && event.controllerType === 64)
        channels[event.channel].push({
          start: absTick,
          down: event.value >= 64,
        });
    }
  }
  const last = Math.max(0, ...song._midi.trackEnds);
  for (const events of channels) {
    events.sort((a, b) => a.start - b.start);
    let release = last;
    for (let i = events.length - 1; i >= 0; i--) {
      if (!events[i].down) release = events[i].start;
      events[i].release = release;
    }
  }
  function recordedEnd(note) {
    const end = note.start + note.duration;
    const pedal = lastAt(channels[note.channel], end);
    return pedal?.down ? Math.max(end, pedal.release) : end;
  }

  // A pedal-down anywhere on a channel reserves its whole performance, including
  // intentional dry passages. A lone reset (CC64 = 0) is not recorded pedaling.
  const recorded = channels.map((events) => events.some((event) => event.down));
  const piano = (note) =>
    note.channel !== 9 && note.pitch >= 21 && note.pitch <= 108;
  const eligible = (note) => piano(note) && !recorded[note.channel];

  function withAuto(ordered) {
    if (!ordered.some(eligible)) return recordedEnd;
    // Both hands supply harmonic context, even if one has its own pedal track.
    const spans = inferPedal(song, ordered.filter(piano));
    return (note) => {
      if (!eligible(note)) return recordedEnd(note);
      const end = note.start + note.duration;
      return Math.max(end, lastAt(spans, end)?.end ?? end);
    };
  }

  return { recordedEnd, withAuto, eligible };
}
