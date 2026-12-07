export const REFERENCE_SAMPLE_RATE = 44100;
export const REFERENCE_MAX_SECONDS = 600;

const beatMinBpm = 40;
const beatMaxBpm = 240;

export function createReferenceClip(buffer) {
  return {
    buffer,
    regions: [{ from: 0, to: buffer.length }],
    length: buffer.length,
    downbeat: 0,
  };
}

export function clipDuration(clip) {
  return clip.length / clip.buffer.sampleRate;
}

function sliceRegions(regions, from, to) {
  let cursor = 0;
  const slices = [];
  for (const region of regions) {
    const length = region.to - region.from;
    const start = Math.max(from, cursor);
    const end = Math.min(to, cursor + length);
    if (end > start) {
      slices.push({ from: region.from + start - cursor, to: region.from + end - cursor });
    }
    cursor += length;
    if (cursor >= to) break;
  }
  return slices;
}

export function referenceSelection(clip, start, end) {
  const rate = clip.buffer.sampleRate;
  const from = Math.round(start * rate);
  const to = Math.round(end * rate);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || from >= to || to > clip.length) {
    throw new RangeError("选区起点必须早于终点，且位于波形范围内。");
  }
  return { from, to };
}

export function editReferenceClip(clip, start, end, operation) {
  const { from, to } = referenceSelection(clip, start, end);
  const keep = operation === "crop";
  const length = keep ? to - from : clip.length - (to - from);
  if (length === 0) throw new RangeError("要删除整段音频，请使用「移除当前音频」。");
  if (length === clip.length) return clip;

  const regions = keep ? sliceRegions(clip.regions, from, to) : [
    ...sliceRegions(clip.regions, 0, from),
    ...sliceRegions(clip.regions, to, clip.length),
  ];
  const anchor = keep ? clip.downbeat - from : clip.downbeat - Math.max(0, Math.min(clip.downbeat, to) - from);
  const downbeat = anchor >= 0 && anchor < length ? anchor : 0;
  return { ...clip, regions, length, downbeat };
}

export function referenceStereo(clip, copy = false) {
  return [0, Math.min(1, clip.buffer.numberOfChannels - 1)].map((channel) => {
    const samples = clip.buffer.getChannelData(channel);
    if (clip.regions.length === 1) {
      const [{ from, to }] = clip.regions;
      return copy ? samples.slice(from, to) : samples.subarray(from, to);
    }
    const result = new Float32Array(clip.length);
    let cursor = 0;
    for (const { from, to } of clip.regions) {
      result.set(samples.subarray(from, to), cursor);
      cursor += to - from;
    }
    return result;
  });
}

export function referenceMono(clip) {
  const channels = referenceStereo(clip);
  const mono = new Float32Array(clip.length);
  for (let index = 0; index < mono.length; index += 1) {
    mono[index] = (channels[0][index] + (channels[1]?.[index] ?? channels[0][index])) * 0.5;
  }
  return {
    length: mono.length,
    sampleRate: clip.buffer.sampleRate,
    numberOfChannels: 1,
    getChannelData: () => mono,
  };
}

export function estimateReferenceDownbeat(clip, bpm, detectAttacks) {
  if (!Number.isFinite(bpm) || bpm < beatMinBpm || bpm > beatMaxBpm) {
    throw new RangeError("BPM 必须介于 40 至 240");
  }
  const onsets = detectAttacks(referenceMono(clip), true);
  if (!onsets.length) return undefined;
  const period = 60 / bpm;
  const tolerance = Math.min(0.09, period * 0.18);
  let best;
  for (const candidate of onsets.slice(0, 48)) {
    let score = 0;
    let matched = 0;
    for (const onset of onsets) {
      const distance = Math.abs((onset.time - candidate.time) / period -
        Math.round((onset.time - candidate.time) / period)) * period;
      if (distance <= tolerance) {
        score += Math.max(0.1, onset.peak ?? 0);
        matched += 1;
      }
    }
    const rank = [matched, score, -candidate.time];
    if (!best || rank[0] > best.rank[0] || rank[0] === best.rank[0] &&
      (rank[1] > best.rank[1] || rank[1] === best.rank[1] && rank[2] > best.rank[2])) {
      best = { time: candidate.time, rank };
    }
  }
  return best?.time;
}

export function referencePeaks(clip, bins) {
  const peaks = new Float32Array(bins);
  const [left, right] = [0, Math.min(1, clip.buffer.numberOfChannels - 1)]
    .map((channel) => clip.buffer.getChannelData(channel));
  let cursor = 0;
  for (const { from, to } of clip.regions) {
    let frame = from;
    while (frame < to) {
      const bin = Math.min(bins - 1, Math.floor(cursor * bins / clip.length));
      const span = Math.min(to - frame, Math.ceil((bin + 1) * clip.length / bins) - cursor);
      const boundary = frame + span;
      let peak = peaks[bin];
      for (; frame < boundary; frame += 1) {
        peak = Math.max(peak, Math.abs(left[frame]), Math.abs(right[frame]));
      }
      peaks[bin] = peak;
      cursor += span;
    }
  }
  return peaks;
}

export function referencePlaybackEvents(clip, startSeconds, period) {
  const rate = clip.buffer.sampleRate;
  const start = clip.downbeat + startSeconds * rate;
  const end = start + period * rate;
  let cursor = 0;
  const events = [];
  for (const region of clip.regions) {
    const length = region.to - region.from;
    const from = Math.max(start, cursor);
    const to = Math.min(end, cursor + length);
    if (to > from) {
      events.push({
        kind: "reference",
        second: (from - start) / rate,
        offset: (region.from + from - cursor) / rate,
        duration: (to - from) / rate,
      });
    }
    cursor += length;
    if (cursor >= end) break;
  }
  return events;
}
