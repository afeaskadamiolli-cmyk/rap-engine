export const voices = {
  kick: { round: "圆润", punch: "硬朗" },
  hi_hat: { tight: "短促", bright: "明亮" },
  snare: { dry: "干声", noise: "沙响" },
};

export function trackAudio(track) {
  return {
    volume: 0.85,
    muted: false,
    voice: Object.keys(voices[track.instrument])[0],
    ...track.audio,
  };
}

export function makeDrumBuffer(context, instrument, voice) {
  const sr = context.sampleRate;
  const longer = voice === "round" || voice === "bright" || voice === "noise";
  const seconds = {
    kick: longer ? 0.21 : 0.16,
    hi_hat: longer ? 0.075 : 0.044,
    snare: longer ? 0.16 : 0.105,
  }[instrument];
  const sample = context.createBuffer(1, Math.ceil(sr * seconds), sr);
  const wave = sample.getChannelData(0);
  let state = 24691;
  let smoothedNoise = 0;
  let phase = 0;
  for (let i = 0; i < wave.length; i += 1) {
    const t = i / sr;
    const attack = Math.min(1, t / 0.0007);
    const tail = Math.min(1, (seconds - t) / 0.009);
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    const noise = state / 2147483648 - 1;
    smoothedNoise += (noise - smoothedNoise) * 0.36;
    let level;
    if (instrument === "kick") {
      const base = longer ? 54 : 62;
      phase += 2 * Math.PI * (base + (longer ? 72 : 119) * Math.exp(-t * 39)) / sr;
      level = Math.sin(phase) * Math.exp(-t * (longer ? 24 : 32)) * 0.88;
      if (!longer) level += noise * Math.exp(-t * 225) * 0.2;
    } else if (instrument === "hi_hat") {
      level = (noise - smoothedNoise) * Math.exp(-t * (longer ? 65 : 125)) * 0.68;
    } else {
      level = noise * Math.exp(-t * (longer ? 31 : 52)) * 0.54 +
        Math.sin(2 * Math.PI * 184 * t) * Math.exp(-t * 53) * 0.19;
    }
    wave[i] = level * attack * tail;
  }
  return sample;
}
