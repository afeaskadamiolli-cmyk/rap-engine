const sampleRate = 16_000;

export const mixedBeats = [0, 0.5, 1, 1.5, 2, 2.25, 2.5, 2.75, 3, 3.25, 3.5, 3.75];
export const tripletBeats = [0, 1 / 3, 2 / 3, 1, 1 + 1 / 3, 1 + 2 / 3];

export function formantSyllables(times, seconds = 2.5) {
  const samples = new Float32Array(Math.round(seconds * sampleRate));
  times.forEach((time, syllable) => {
    const offset = Math.round(time * sampleRate);
    const duration = Math.round(0.085 * sampleRate);
    const pitch = 145 + (syllable % 3) * 9;
    for (let index = 0; index < duration && offset + index < samples.length; index += 1) {
      const shape = Math.min(1, index / 88, (duration - index) / 240);
      const phase = 2 * Math.PI * index / sampleRate;
      const voiced = 0.18 * Math.sin(pitch * phase) + 0.08 * Math.sin(pitch * 3 * phase) +
        0.05 * Math.sin(pitch * 8 * phase);
      samples[offset + index] = shape * voiced;
    }
  });
  return {
    length: samples.length,
    numberOfChannels: 1,
    sampleRate,
    getChannelData: () => samples,
  };
}

export function fixtureWav(buffer) {
  const data = buffer.getChannelData(0);
  const wav = Buffer.alloc(44 + data.length * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(buffer.sampleRate, 24);
  wav.writeUInt32LE(buffer.sampleRate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(data.length * 2, 40);
  data.forEach((sample, index) => wav.writeInt16LE(Math.round(sample * 32767), 44 + index * 2));
  return wav;
}
