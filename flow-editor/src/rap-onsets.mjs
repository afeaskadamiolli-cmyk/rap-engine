const frameSeconds = 0.005;
const minSpacingSeconds = 0.028;
const bandEdges = [250, 650, 1400, 2800, 5500];

function spectralFrames(buffer, hop) {
  const rate = buffer.sampleRate;
  const windowLength = Math.round(rate * 0.02);
  const size = 2 ** Math.ceil(Math.log2(windowLength));
  const bits = Math.log2(size);
  const bins = new Uint16Array(size);
  for (let bin = 1; bin < size; bin += 1) {
    bins[bin] = (bins[bin >> 1] >> 1) | ((bin & 1) << (bits - 1));
  }
  const window = Float32Array.from({ length: windowLength }, (_, i) =>
    0.5 - 0.5 * Math.cos(2 * Math.PI * i / (windowLength - 1)));
  const cos = Float32Array.from({ length: size / 2 }, (_, i) => Math.cos(2 * Math.PI * i / size));
  const sin = Float32Array.from({ length: size / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / size));
  const frequencyBand = new Uint8Array(size / 2);
  for (let bin = 1, band = 0; bin < frequencyBand.length; bin += 1) {
    while (bin * rate / size >= bandEdges[band]) band += 1;
    frequencyBand[bin] = band;
  }
  const bandCount = bandEdges.length + 1;
  const frameCount = Math.ceil(buffer.length / hop);
  const energy = new Float32Array(frameCount);
  const spectrum = new Float32Array(frameCount * bandCount);
  const real = new Float32Array(size);
  const imaginary = new Float32Array(size);
  const powers = new Float32Array(bandCount);
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const samples = buffer.getChannelData(channel);
    for (let frame = 0; frame < frameCount; frame += 1) {
      const start = frame * hop - Math.floor(windowLength / 2);
      real.fill(0);
      imaginary.fill(0);
      powers.fill(0);
      let power = 0;
      for (let index = 0; index < windowLength; index += 1) {
        const value = (samples[start + index] ?? 0) * window[index];
        real[bins[index]] = value;
        power += value * value;
      }
      energy[frame] = Math.max(energy[frame], Math.sqrt(power / windowLength));
      for (let length = 2; length <= size; length *= 2) {
        const half = length / 2;
        const stride = size / length;
        for (let group = 0; group < size; group += length) {
          for (let index = 0; index < half; index += 1) {
            const left = group + index;
            const right = left + half;
            const angle = index * stride;
            const x = real[right] * cos[angle] - imaginary[right] * sin[angle];
            const y = real[right] * sin[angle] + imaginary[right] * cos[angle];
            real[right] = real[left] - x;
            imaginary[right] = imaginary[left] - y;
            real[left] += x;
            imaginary[left] += y;
          }
        }
      }
      for (let bin = 1; bin < frequencyBand.length; bin += 1) {
        powers[frequencyBand[bin]] += real[bin] ** 2 + imaginary[bin] ** 2;
      }
      for (let band = 0; band < bandCount; band += 1) {
        const offset = frame * bandCount + band;
        spectrum[offset] = Math.max(spectrum[offset], Math.sqrt(2 * powers[band] / (windowLength * size)));
      }
    }
  }
  return { energy, spectrum };
}

export function detectRapAttacks(buffer) {
  const hop = Math.max(1, Math.round(buffer.sampleRate * frameSeconds));
  const step = hop / buffer.sampleRate;
  const { energy, spectrum } = spectralFrames(buffer, hop);
  const bandCount = bandEdges.length + 1;
  const sorted = energy.slice().sort();
  const floor = sorted[Math.floor(sorted.length * 0.2)] ?? 0;
  const maximum = sorted.at(-1) ?? 0;
  const gate = Math.max(0.0007, maximum * 0.012, Math.min(floor * 2.6, maximum * 0.09));
  const raw = new Float32Array(energy.length);
  for (let frame = 0; frame < energy.length; frame += 1) {
    if (energy[frame] < gate) continue;
    const previousFrame = frame - 2;
    const baseline = Math.max(gate, energy[previousFrame] ?? 0);
    let flux = 0;
    for (let band = 0; band < bandCount; band += 1) {
      const offset = frame * bandCount + band;
      const previous = previousFrame * bandCount + band;
      // In quiet bands the floor limits amplification of residual noise.
      flux += Math.max(0, Math.log((spectrum[offset] + baseline * 0.14) /
        ((spectrum[previous] ?? 0) + baseline * 0.14)));
    }
    raw[frame] = flux / bandCount + 0.4 * Math.max(0, Math.log(energy[frame] / baseline));
  }
  const onsets = [];
  const historyFrames = Math.ceil(0.12 / step);
  const spacing = Math.ceil(minSpacingSeconds / step);
  const articulationFrames = Math.ceil(0.075 / step);
  const voice = new Float32Array(energy.length);
  for (let frame = 0; frame < voice.length; frame += 1) {
    const offset = frame * bandCount;
    voice[frame] = Math.hypot(spectrum[offset], spectrum[offset + 1], spectrum[offset + 2]);
  }
  let lastFrame = -spacing;
  let consonantFrame = -Infinity;
  let vowelFrame = -Infinity;
  for (let frame = 0; frame < raw.length; frame += 1) {
    const score = raw[frame];
    if (score < 0.07 || score <= (raw[frame - 1] ?? 0) || score < (raw[frame + 1] ?? 0)) continue;
    let baseline = 0;
    let peak = energy[frame];
    const historyStart = Math.max(0, frame - historyFrames);
    // A loud entry should not push quiet syllables that follow below the threshold.
    for (let recent = historyStart; recent < frame - 3; recent += 1) {
      baseline += Math.min(raw[recent], 0.06);
    }
    baseline /= Math.max(1, frame - 3 - historyStart);
    if (score < 0.07 + 0.8 * baseline) continue;
    for (let ahead = frame + 1; ahead < Math.min(raw.length, frame + 4); ahead += 1) {
      peak = Math.max(peak, energy[ahead]);
    }
    if (peak < gate * 1.35 || frame - lastFrame < spacing) continue;
    const before = Math.max(0, frame - 2) * bandCount;
    const current = frame * bandCount;
    let consonantRise = 0;
    for (let band = 3; band < bandCount; band += 1) {
      consonantRise = Math.max(consonantRise, spectrum[current + band] - spectrum[before + band]);
    }
    const priorEnergy = energy[frame - 2] ?? 0;
    const priorVoice = voice[frame - 2] ?? 0;
    const nextVoice = voice[frame + 2] ?? 0;
    const nextEnergy = energy[frame + 2] ?? 0;
    const currentVoice = voice[frame];
    const voicedRise = nextVoice > Math.max(priorVoice * 1.35, gate * 1.5) &&
      (voice[frame + 4] ?? 0) > Math.max(priorVoice * 1.4, gate * 1.5);
    const voicedDip = nextVoice < priorVoice * 0.6 && nextVoice < nextEnergy * 0.75;
    const fallingVoice = currentVoice < priorVoice * 0.65 && currentVoice < energy[frame] * 0.8;
    const consonant = (currentVoice < energy[frame] * 0.65 || voicedDip || fallingVoice) &&
      consonantRise > gate * 0.3;
    if (score < 0.29 && consonantRise < priorEnergy * 0.095 && !voicedRise) continue;
    const distance = frame - lastFrame;
    // Frication and the following vowel are two changes within one syllable.
    const vowelEntry = voicedRise || currentVoice > Math.max(priorVoice * 2, gate * 0.75);
    const stillUnvoiced = currentVoice < energy[frame] * 0.65;
    const joiningVowel = frame - consonantFrame <= articulationFrames &&
      (consonant || stillUnvoiced || vowelEntry);
    const vowelSwell = frame - vowelFrame < spacing && !consonant && score < 0.32 &&
      consonantRise < priorVoice * 0.1;
    if (joiningVowel || vowelSwell) {
      onsets.at(-1).peak = Math.max(onsets.at(-1).peak, peak);
      if (joiningVowel && vowelEntry && !consonant && !stillUnvoiced) {
        consonantFrame = -Infinity;
        vowelFrame = frame;
      }
      continue;
    }
    const steadyVoice = voice[frame] >= priorVoice * 0.9 && voice[frame] <= priorVoice * 1.2;
    const lingeringConsonant = Math.hypot(spectrum[before + 3], spectrum[before + 4], spectrum[before + 5]) > priorVoice * 0.35;
    if (distance <= articulationFrames * 1.5 && !consonant && !voicedRise && steadyVoice && score < 0.17 &&
      (consonantRise < priorVoice * 0.145 || lingeringConsonant)) continue;
    const time = Math.max(0, frame - 1) * step;
    onsets.push({ time, peak });
    lastFrame = frame;
    consonantFrame = consonant ? frame : -Infinity;
    vowelFrame = -Infinity;
  }
  return onsets;
}
