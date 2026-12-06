class FlowAudioProbe extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.capture = new Float32Array(options.processorOptions.captureFrames);
    this.written = 0;
    this.firstFrame = null;
    this.silence = sampleRate;
    this.hits = [];
    this.results = null;
    this.port.onmessage = ({ data }) => {
      if (data !== "results") return;
      this.results ??= Array.from(this.capture.subarray(0, this.written));
      this.port.postMessage({ samples: this.results, hits: this.hits, firstFrame: this.firstFrame });
    };
  }

  process(inputs, outputs) {
    const source = inputs[0][0];
    const output = outputs[0][0];
    this.firstFrame ??= currentFrame;
    if (source) output.set(source);
    for (let offset = 0; offset < output.length; offset += 1) {
      const sample = output[offset];
      if (this.written < this.capture.length) this.capture[this.written++] = sample;
      const magnitude = Math.abs(sample);
      if (magnitude > 0.002) {
        if (this.silence >= sampleRate * 0.025) {
          this.hits.push({ frame: currentFrame + offset, peak: 0 });
        }
        const hit = this.hits.at(-1);
        hit.peak = Math.max(hit.peak, magnitude);
        this.silence = 0;
      } else {
        this.silence += 1;
      }
    }
    return true;
  }
}

registerProcessor("flow-audio-probe", FlowAudioProbe);
