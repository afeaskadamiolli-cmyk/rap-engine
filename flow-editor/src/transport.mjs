import { beatsToSeconds, projectBeats, secondsToBeats } from "./project.mjs";
import { makeDrumBuffer, trackAudio } from "./sounds.mjs";
import { referencePlaybackEvents } from "./reference-audio.mjs";

const lookahead = 0.14;
const startLead = 0.08;
const tickMilliseconds = 25;
const cutoff = 0.06;

export function playbackPlan(project, range = {}) {
  const { start = 0, end = projectBeats(project), loop = false } = range;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end > projectBeats(project) ||
    end - start < 0.125 || typeof loop !== "boolean") {
    throw new RangeError("试听选区至少 1/8 拍，且必须位于工程内");
  }
  const result = { start, end, loop, bpm: project.bpm, period: beatsToSeconds(end - start, project.bpm), events: [] };
  for (const track of project.tracks) {
    const audio = trackAudio(track);
    if (audio.muted || audio.volume === 0) continue;
    for (const event of track.events) {
      if (event.velocity === 0 || event.start_beat < start || event.start_beat >= end) continue;
      result.events.push({
        id: event.id,
        trackId: track.id,
        instrument: track.instrument,
        voice: audio.voice,
        gain: audio.volume * (event.velocity / 127) * 0.54,
        second: beatsToSeconds(event.start_beat - start, project.bpm),
      });
    }
  }
  result.events.sort((a, b) => a.second - b.second);
  return result;
}

export function createDrumPlayer(context, output) {
  const buffers = new Map();
  return function playDrum(event, when, onEnd) {
    const bufferId = event.instrument + "/" + event.voice;
    if (!buffers.has(bufferId)) buffers.set(bufferId, makeDrumBuffer(context, event.instrument, event.voice));
    const source = context.createBufferSource();
    const gain = context.createGain();
    source.buffer = buffers.get(bufferId);
    gain.gain.value = event.gain;
    source.connect(gain);
    gain.connect(output);
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      onEnd?.(source);
    };
    source.start(when);
    return source;
  };
}

export function createTransport(context, {
  output = context.destination, onChange = () => {}, onScheduled, onMiss,
} = {}) {
  const playSound = createDrumPlayer(context, output);
  const active = new Set();
  let plan;
  let state = "stopped";
  let interval;
  let firstAt = 0;
  let offsetSeconds = 0;
  let stoppedAt = 0;
  let cycle = 0;
  let index = 0;
  let referenceBuffer;
  let referenceGain;

  function setReferenceGain(value) {
    if (referenceGain) referenceGain.gain.setTargetAtTime(value, context.currentTime, 0.01);
  }

  function playReference(event, when, now) {
    const delay = Math.max(now - when, 0);
    if (delay >= event.duration) return;
    const source = context.createBufferSource();
    source.buffer = referenceBuffer;
    source.connect(referenceGain);
    source.onended = () => {
      source.disconnect();
      active.delete(source);
    };
    source.start(when + delay, event.offset + delay, event.duration - delay);
    active.add(source);
  }

  function position() {
    if (state !== "playing") return stoppedAt;
    const elapsed = Math.max(0, context.currentTime - firstAt) + offsetSeconds;
    const seconds = plan.loop ? elapsed % plan.period : Math.min(elapsed, plan.period);
    return plan.start + secondsToBeats(seconds, plan.bpm);
  }

  function cancelVoices() {
    for (const source of active) {
      source.stop();
      source.disconnect();
    }
    active.clear();
  }

  function halt(nextState, beat, cancel) {
    clearInterval(interval);
    interval = undefined;
    if (cancel) cancelVoices();
    state = nextState;
    stoppedAt = beat;
    onChange(state);
  }

  function tick() {
    const now = context.currentTime;
    const horizon = now + lookahead;
    if (plan.loop && plan.events.length > 0) {
      const elapsed = now - firstAt + offsetSeconds;
      const earliest = Math.floor((elapsed - cutoff) / plan.period);
      if (cycle < earliest && earliest - cycle > 1) {
        onMiss?.({ skippedCycles: earliest - cycle });
        cycle = earliest;
        index = 0;
      }
    }
    while (index < plan.events.length) {
      const event = plan.events[index];
      const when = firstAt + cycle * plan.period + event.second - offsetSeconds;
      if (when >= horizon) break;
      if (event.kind === "reference") {
        playReference(event, when, Math.max(now, firstAt));
      } else if (cycle === 0 && event.second < offsetSeconds) {
        // A reference slice that spans the seek position may precede already played drum events.
      } else if (when < now - cutoff) {
        onMiss?.({ event, when, now, cycle });
      } else {
        const scheduled = Math.max(now, when);
        const source = playSound(event, scheduled, (ended) => active.delete(ended));
        active.add(source);
        onScheduled?.({ ...event, cycle, scheduled, intended: when });
      }
      index += 1;
      if (plan.loop && index === plan.events.length) {
        index = 0;
        cycle += 1;
      }
    }
    if (!plan.loop && now - firstAt + offsetSeconds >= plan.period) {
      halt("stopped", plan.end, false);
    }
  }

  return {
    get state() { return state; },
    position,
    setReferenceGain,
    play(project, range, from, reference) {
      if (state === "playing") return;
      const fresh = playbackPlan(project, range);
      const candidate = from ?? (state === "paused" ? stoppedAt : fresh.start);
      const resume = candidate >= fresh.start && candidate < fresh.end ? candidate : fresh.start;
      cancelVoices();
      plan = fresh;
      offsetSeconds = beatsToSeconds(resume - plan.start, plan.bpm);
      referenceBuffer = reference?.clip.buffer;
      if (reference) {
        if (!referenceGain) {
          referenceGain = context.createGain();
          referenceGain.connect(output);
        }
        referenceGain.gain.cancelScheduledValues(context.currentTime);
        referenceGain.gain.setValueAtTime(reference.gain, context.currentTime);
        const start = beatsToSeconds(plan.start, plan.bpm);
        for (const event of referencePlaybackEvents(reference.clip, start, plan.period)) {
          plan.events.push(event);
        }
        plan.events.sort((a, b) => a.second - b.second);
      }
      firstAt = context.currentTime + startLead;
      cycle = 0;
      index = plan.events.findIndex((event) => event.second >= offsetSeconds ||
        (event.kind === "reference" && event.second + event.duration > offsetSeconds));
      if (index < 0) {
        index = plan.loop ? 0 : plan.events.length;
        cycle = 1;
      }
      state = "playing";
      onChange(state);
      tick();
      if (state === "playing") interval = setInterval(tick, tickMilliseconds);
      return firstAt;
    },
    pause() {
      if (state === "playing") {
        const beat = position();
        // The clock is still at the point of activation before the first scheduled beat.
        halt("paused", beat, true);
      }
    },
    stop(beat = plan?.start ?? 0) {
      halt("stopped", beat, true);
      referenceBuffer = undefined;
    },
  };
}
