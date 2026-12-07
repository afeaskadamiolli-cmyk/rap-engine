import assert from "node:assert/strict";
import { poll, withBrowser } from "./browser.mjs";
import { fixtureWav, formantSyllables, mixedBeats, tripletBeats } from "./voice-fixture.mjs";

await withBrowser(async ({ evaluate, send }) => {
  await send("Page.addScriptToEvaluateOnNewDocument", { source: `
    const RealContext = window.AudioContext;
    window.AudioContext = class extends RealContext {
      constructor() {
        super();
        const output = this.createGain();
        output.gain.value = 0;
        output.connect(super.destination);
        Object.defineProperty(this, "destination", { value: output });
        window.voiceTestStarts = 0;
      }
      createBufferSource() {
        const source = super.createBufferSource();
        const start = source.start.bind(source);
        source.start = (...args) => {
          window.voiceTestStarts += 1;
          start(...args);
        };
        return source;
      }
    };
  ` });
  await send("Page.reload");
  await poll(() => evaluate("Boolean(document.querySelector('.cell'))"), "voice test editor");
  const click = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`, { userGesture: true });
  const change = (selector, value, type = "change") => evaluate(`(() => {
    const field = document.querySelector(${JSON.stringify(selector)});
    field.value = ${JSON.stringify(value)};
    field.dispatchEvent(new Event(${JSON.stringify(type)}));
  })()`);
  const load = (selector, data, name, mime) => evaluate(`(() => {
    const picker = document.querySelector(${JSON.stringify(selector)});
    const transfer = new DataTransfer();
    const bytes = Uint8Array.from(atob(${JSON.stringify(data.toString("base64"))}), c => c.charCodeAt(0));
    transfer.items.add(new File([bytes], ${JSON.stringify(name)}, {type: ${JSON.stringify(mime)}}));
    picker.files = transfer.files;
    picker.dispatchEvent(new Event("change"));
  })()`);
  const savedProject = () => evaluate("JSON.parse(localStorage.getItem('rapengine.flow.project.v1'))");
  const subdiv = () => evaluate("Array.from(document.querySelectorAll('#voice-preview tr:nth-child(1) td'), td => td.textContent)");
  const status = () => evaluate("document.querySelector('#voice-status').textContent");
  const ready = () => evaluate("!document.querySelector('#voice-apply').disabled");
  const flow = (project) => project.tracks.find(({ id }) => id === "flow").events;
  const downbeat = 0.275;

  await click("#new-project");
  await change("#bpm", "120");
  await change("#bars", "1");
  await change("#voice-downbeat", String(downbeat), "input");
  await click('[data-track="kick"] [data-step="0"]');
  const blank = await savedProject();
  for (const { pattern, names } of [
    { pattern: tripletBeats, names: ["三连音", "三连音", "休止", "休止"] },
    { pattern: mixedBeats, names: ["八分", "八分", "十六分", "十六分"] },
  ]) {
    const wav = fixtureWav(formantSyllables([...pattern.map((beat) => downbeat + beat / 2), 2.4]));
    await load("#voice-file", wav, "syllables.wav", "audio/wav");
    await poll(ready, "decoded WAV");
    assert.deepEqual(await subdiv(), names);
    assert.match(await status(), /1 个起点超出工程范围/);
    assert.deepEqual(await savedProject(), blank);
  }
  await click("#voice-apply");
  const imported = await savedProject();
  assert.deepEqual(flow(imported).map((event) => event.start_beat), mixedBeats);
  assert.deepEqual(imported.tracks[0], blank.tracks[0]);
  await click("#play");
  await poll(() => evaluate("window.voiceTestStarts > 1"), "Flow audition schedules");
  await click("#stop");
  await click('[data-track="flow"] .note');
  await change("#event-velocity", "84");
  assert.equal(flow(await savedProject())[0].velocity, 84);
  await click("#undo");
  assert.deepEqual(await savedProject(), imported);
  await click("#undo");
  assert.deepEqual(await savedProject(), blank);
  await click("#redo");
  assert.deepEqual(await savedProject(), imported);
  const exported = await evaluate(`(async () => {
    let projectFile;
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = (blob) => {
      projectFile = blob;
      return createObjectURL(blob);
    };
    try {
      document.querySelector("#export-project").click();
      return projectFile?.text();
    } finally {
      URL.createObjectURL = createObjectURL;
    }
  })()`);
  assert.deepEqual(JSON.parse(exported), imported);
  await click("#new-project");
  await load("#project-file", Buffer.from(exported), "fixture.json", "application/json");
  await poll(async () => flow(await savedProject()).length === mixedBeats.length, "JSON project restored");
  assert.deepEqual(await savedProject(), imported);

  await load("#voice-file", fixtureWav(formantSyllables([])), "silent.wav", "audio/wav");
  await poll(async () => /没有检测到/.test(await status()), "silence message");
  assert.equal(await ready(), false);
  await load("#voice-file", Buffer.from("bad wav"), "invalid.wav", "audio/wav");
  await poll(async () => /无法解码/.test(await status()), "malformed audio message");
  assert.deepEqual(await savedProject(), imported);
  console.log(JSON.stringify({ triplet: 6, mixed: 12, edited: true, playback: true, undo: true, jsonImport: true, silent: true, badAudio: true }));
});
