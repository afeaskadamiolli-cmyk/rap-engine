import { detectVoiceAttacks } from "./voice-flow.mjs";
import { detectRapAttacks } from "./rap-onsets.mjs";
import { createReferenceClip, estimateReferenceDownbeat, referencePeaks } from "./reference-audio.mjs";
import { waveBlob } from "./voice-audio.mjs";

self.onmessage = ({ data }) => {
  const { kind, channels, sampleRate, bpm, bins } = data;
  const buffer = {
    sampleRate, length: channels[0].length, numberOfChannels: channels.length,
    getChannelData: (channel) => channels[channel],
  };
  try {
    if (kind === "peaks") {
      const peaks = referencePeaks(createReferenceClip(buffer), bins);
      self.postMessage({ peaks }, [peaks.buffer]);
    } else if (kind === "downbeat") {
      self.postMessage({ second: estimateReferenceDownbeat(createReferenceClip(buffer), bpm, detectVoiceAttacks) });
    } else if (kind === "rap") {
      const onsets = detectRapAttacks(buffer);
      self.postMessage({ onsets, wav: waveBlob(channels[0], sampleRate) });
    } else {
      self.postMessage({ onsets: detectVoiceAttacks(buffer, kind === "microphone") });
    }
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
