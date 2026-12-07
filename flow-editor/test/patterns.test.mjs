import assert from "node:assert/strict";
import { test } from "node:test";
import { patternEvents, patternPresets } from "../src/patterns.mjs";

test("step templates fill every beat or half beat of every bar", () => {
  assert.equal(patternEvents(patternPresets.kick[0], 4, (() => { let id = 0; return () => String(id++); })()).length, 16);
  assert.equal(patternEvents(patternPresets.flow[1], 4, (() => { let id = 0; return () => String(id++); })()).length, 32);
});
