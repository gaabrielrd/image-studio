import test from "node:test";
import assert from "node:assert/strict";
import { assemble, DEFAULTS, fromSnapshot, snapshot, finalPrompt, MODEL_NAMES, restoreBuilder, changeModel, restoreOutput } from "../src/prompt.js";
import { outputIsValid } from "../src/prompt.js";
const presets = [
  { id: "rowan", pony: "solo, fox, score_9", qwen: "One red fox." },
];
test("only installed models are selectable and Qwen uses natural language", () => {
  assert.deepEqual(Object.keys(MODEL_NAMES), ["pony", "qwen"]);
  const b = changeModel({...DEFAULTS, selected:["rowan"], extra:"Autumn light."}, "qwen");
  const s = snapshot(b, presets);
  assert.equal(s.steps, 35);
  assert.equal(s.cfg, 5);
  assert.equal(s.prompt, "One red fox. Autumn light.");
  assert.equal(finalPrompt(fromSnapshot(s), presets), s.prompt);
  assert.equal("pixelLora" in s, false);
});
test("retired models migrate on reuse without editing the archived payload", () => {
  for (const [model, target] of [["flux","qwen"], ["sprite","pony"]]) {
    const old = {...snapshot(DEFAULTS, []), model, prompt:"A fox.", pixelLora:"pixel-xl"};
    const b = fromSnapshot(old);
    assert.equal(b.model, target);
    assert.equal(finalPrompt(b, []), "A fox.");
    assert.equal(old.model, model);
    assert.equal("pixelLora" in b, false);
  }
});
test("restored draft keeps edits and drops retired triggers and references", () => {
  const b = restoreBuilder({model:"flux", edits:{flux:"dvr-pixel-flux, A fox."}, pixelLora:"pixel-flux",
    references:[{enabled:true, mode:"appearance", assetId:"a"}]});
  assert.equal(b.model, "qwen");
  assert.equal(finalPrompt(b, []), "A fox.");
  assert.equal(b.references[0].enabled, false);
});
test("Pony prefix appears once and Qwen does not inherit tags", () => {
  const b = { ...DEFAULTS, selected: ["rowan"], extra: "Autumn light." };
  assert.equal(assemble(b, presets).match(/score_9/g).length, 1);
  assert.equal(
    assemble({ ...b, model: "qwen" }, presets),
    "One red fox. Autumn light.",
  );
});
test("batch snapshots retain edited prompt and exclude disabled references", () => {
  const b = {
    ...DEFAULTS,
    edits: { pony: "A final frozen prompt" },
    references: [
      { assetId: "a", mode: "style", strength: 0.4, enabled: true },
      { assetId: "b", mode: "appearance", strength: 0.6, enabled: false },
    ],
  };
  const s = snapshot(b, presets);
  b.extra = "Changed later";
  b.selected.push("new");
  assert.equal(s.prompt, "A final frozen prompt");
  assert.equal(s.references.length, 1);
  assert.ok(!s.presetIds.includes("new"));
  assert.equal(fromSnapshot(s).edits.pony, s.prompt);
});
test("small and custom output settings survive recipe round trips", () => {
  const b = {
    ...DEFAULTS,
    selected: [],
    outputWidth: 49,
    outputHeight: 73,
    exportFilter: "nearest",
  };
  const s = snapshot(b, []);
  const restored = fromSnapshot(s);
  assert.equal(restored.outputWidth, 49);
  assert.equal(restored.outputHeight, 73);
  assert.equal(restored.exportFilter, "nearest");
  assert.ok(outputIsValid(restored));
  assert.equal(
    fromSnapshot({
      model: "pony",
      prompt: "old",
      width: 1024,
      height: 1024,
      references: [],
    }).width,
    1024,
  );
  assert.equal(outputIsValid({ ...b, outputWidth: 47 }), false);
  assert.equal(outputIsValid({ ...b, outputWidth: 48.5 }), false);
});
test("default export follows the generation canvas without a fixed reduction", () => {
  for (const [width, height] of [[512,512], [768,768], [1216,832]]) {
    const s = snapshot({...DEFAULTS, selected: [], width, height}, []);
    assert.equal(s.outputWidth, width);
    assert.equal(s.outputHeight, height);
    assert.equal(fromSnapshot(s).outputWidth, null);
  }
});
test("old 96px drafts and recipes resume at native resolution", () => {
  const legacy = {...DEFAULTS, width:768, height:768, outputWidth:96, outputHeight:96};
  assert.equal(restoreOutput(legacy).outputWidth, null);
  const restored = fromSnapshot({...snapshot(legacy, []), references: []});
  assert.equal(snapshot(restored, []).outputWidth, 768);
  assert.equal(restoreOutput({...legacy, outputWidth:49, outputHeight:73}).outputWidth, 49);
});

test("format is frozen for the batch and restored with the recipe", () => {
  const builder = {...DEFAULTS, model: "qwen", exportFormat: "webp"};
  const saved = snapshot(builder, []);
  builder.exportFormat = "jpeg";
  assert.equal(fromSnapshot(saved, builder).exportFormat, "webp");
  delete saved.exportFormat;
  assert.equal(fromSnapshot(saved, builder).exportFormat, "png");
  assert.equal(DEFAULTS.exportFilter, "lanczos");
});

test("downloads use the right extension and legacy PNGs remain available", async () => {
  const {downloadProps} = await import("../src/api.js");
  const img = {id:"fixture", seed:42};
  assert.equal(downloadProps(img).href, "/media/fixture");
  for (const format of ["jpeg","webp","avif"]) {
    const props = downloadProps({...img, exportFormat:format});
    assert.equal(props.href, "/media/fixture?format=" + format);
    assert.equal(props.download, "frame-42." + (format === "jpeg" ? "jpg" : format));
  }
});

test("old default does not pixelate native images or override a custom resize", () => {
  const old = {exportFilter:"nearest", width:768, height:768};
  assert.equal(restoreBuilder(old).exportFilter, "lanczos");
  assert.equal(restoreBuilder({...old, outputWidth:128, outputHeight:128}).exportFilter, "nearest");
  assert.equal(snapshot({...DEFAULTS, ...old}, []).exportFilter, "lanczos");
});

test("reusing a batch skips deleted references without altering history", () => {
  const payload = {...snapshot(DEFAULTS, []), references:[
    {assetId:"old",mode:"style",missing:true}, {assetId:"kept",mode:"composition"},
  ]};
  assert.deepEqual(fromSnapshot(payload).references.map(r=>r.assetId),["kept"]);
  assert.equal(payload.references.length,2);
});

test("Qwen LoRAs are frozen per batch, kept in drafts, and excluded from Pony", () => {
  const loras = [{id: "3400689", strength: 0.72}, {id: "3350056", strength: 0.35}];
  const b = restoreBuilder({...DEFAULTS, extra: "Temple", model: "qwen", loras});
  const frozen = snapshot(b, []);
  assert.deepEqual(snapshot(changeModel(b, "pony"), []).loras, []);
  assert.deepEqual(changeModel(changeModel(b, "pony"), "qwen").loras, loras);
  b.loras[0].strength = 1.2;
  assert.deepEqual(frozen.loras, loras);
  const restored = fromSnapshot(frozen, b);
  restored.loras[1].strength = 0;
  assert.deepEqual(frozen.loras, loras);
  assert.deepEqual(restoreBuilder({model: "qwen"}).loras, []);
  assert.deepEqual(restoreBuilder({loras: [null, {id:"bad",strength:"NaN"}]}).loras, []);
});
