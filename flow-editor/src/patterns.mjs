export const STEPS_PER_BEAT = 4;

const hitSettings = {
  kick: { duration_beats: 0.25, velocity: 110 },
  hi_hat: { duration_beats: 0.12, velocity: 100 },
  snare: { duration_beats: 0.18, velocity: 106 },
};

function positionOnGrid(beat) {
  const step = Math.round(beat * STEPS_PER_BEAT);
  return Math.abs(step / STEPS_PER_BEAT - beat) < 1e-9 ? step : undefined;
}

export function keepAsManual(event) {
  if (!event.pattern_generated) return event;
  const { pattern_generated, ...manual } = event;
  return manual;
}

export function fillPattern(track, beatsPerBar, firstBar, endBar, steps, replaceGenerated = false) {
  const occupied = new Set();
  const generated = new Map();
  const events = track.events.filter((event) => {
    const position = positionOnGrid(event.start_beat);
    if (replaceGenerated && event.pattern_generated) {
      generated.set(position, event);
      return false;
    }
    occupied.add(position);
    return true;
  });
  const stepsPerBar = beatsPerBar * STEPS_PER_BEAT;
  for (let bar = firstBar; bar < endBar; bar += 1) {
    for (const step of steps) {
      const position = bar * stepsPerBar + step;
      if (occupied.has(position)) continue;
      events.push(generated.get(position) ?? {
        id: crypto.randomUUID(),
        start_beat: position / STEPS_PER_BEAT,
        ...hitSettings[track.instrument],
        pattern_generated: true,
      });
    }
  }
  return events.sort((first, second) => first.start_beat - second.start_beat);
}
