import { BEATS_PER_BAR } from "./project.mjs";

export const patternPresets = {
  kick: [
    { id: "quarter", label: "每拍 Kick", step: 1, duration: 0.25, velocity: 110 },
    { id: "half", label: "每半拍 Kick", step: 0.5, duration: 0.2, velocity: 105 },
  ],
  flow: [
    { id: "quarter", label: "每拍 Flow", step: 1, duration: 0.12, velocity: 100 },
    { id: "half", label: "每半拍 Flow", step: 0.5, duration: 0.1, velocity: 95 },
  ],
};

export function patternEvents(pattern, bars, makeId = () => crypto.randomUUID()) {
  if (!Number.isInteger(bars) || bars < 1 || bars > 600) throw new RangeError("小节数超出范围");
  const events = [];
  for (let beat = 0; beat < bars * BEATS_PER_BAR; beat += pattern.step) {
    events.push({ id: makeId(), start_beat: beat, duration_beats: pattern.duration, velocity: pattern.velocity });
  }
  return events;
}
