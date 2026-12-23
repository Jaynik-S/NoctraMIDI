// Compute sounding ends separately so pedal holds never change exported note lengths.
export function pedalReleases(song) {
  const channels = Array.from({ length: 16 }, () => []);
  for (const track of song._midi.trackEvents) {
    for (const { event, absTick } of track) {
      if (event.type === "controller" && event.controllerType === 64)
        channels[event.channel].push({
          tick: absTick,
          down: event.value >= 64,
        });
    }
  }
  const last = Math.max(0, ...song._midi.trackEnds);
  for (const events of channels) {
    events.sort((a, b) => a.tick - b.tick);
    let release = last;
    for (let i = events.length - 1; i >= 0; i--) {
      if (!events[i].down) release = events[i].tick;
      events[i].release = release;
    }
  }
  return (note) => {
    const end = note.start + note.duration;
    const events = channels[note.channel];
    let lo = 0,
      hi = events.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (events[mid].tick <= end) lo = mid + 1;
      else hi = mid;
    }
    const pedal = events[lo - 1];
    return pedal?.down ? Math.max(end, pedal.release) : end;
  };
}
