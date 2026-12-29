import { t } from "./i18n.js";
export const PREFIX =
  "score_9, score_8_up, score_7_up, score_6_up, score_5_up, score_4_up";
export const MODEL_NAMES = {pony: "Pony V6 XL", qwen: "Qwen Image 2.1 Omni"};
export const HISTORICAL_NAMES = {...MODEL_NAMES, flux: "FLUX.1-dev", sprite: "Sprite Shaper · SDXL"};

export function changeModel(builder, model) {
  return {
    ...builder, model,
    steps: model === "qwen" ? 35 : 25,
    cfg: model === "qwen" ? 5 : 7,
    references: builder.references.map(r => ({
      ...r, enabled: r.enabled && (model === "pony" || r.mode === "img2img"),
    })),
  };
}

export function restoreBuilder(saved) {
  const {pixelLora, loraStrength, guidance, ...builder} = {...DEFAULTS, ...saved};
  const edits = {...builder.edits};
  if (builder.model === "flux" || builder.model === "sprite") {
    const model = builder.model === "flux" ? "qwen" : "pony";
    if (edits[builder.model] != null) edits[model] = edits[builder.model];
    Object.assign(builder, changeModel(builder, model));
  }
  delete edits.flux;
  delete edits.sprite;
  if (edits.pony && pixelLora === "pixel-pony") edits.pony = edits.pony.replace(/^c0ne, pixel art, /, "");
  if (edits.qwen && pixelLora === "pixel-flux") edits.qwen = edits.qwen.replace(/^dvr-pixel-flux, /, "");
  builder.loras = Array.isArray(builder.loras) ? builder.loras.filter(item =>
    item && typeof item.id === "string" && Number.isFinite(item.strength) &&
    item.strength >= 0 && item.strength <= 2
  ).map(({id, strength}) => ({id, strength})) : [];
  const restored = restoreOutput({...builder, edits});
  // Legacy drafts used nearest by default even at native resolution.
  if (!saved?.exportFormat && restored.outputWidth == null && restored.outputHeight == null)
    restored.exportFilter = "lanczos";
  return restored;
}

export const EXPORT_FORMATS = {
  png: { label: "PNG", ext: "png", get hint() { return t("Lossless with transparency and generation metadata."); } },
  jpeg: { label: "JPEG", ext: "jpg", get hint() { return t("High quality for photos. Transparent areas become white."); } },
  webp: { label: "WebP", ext: "webp", get hint() { return t("Lossless with transparency, ideal for the web."); } },
  avif: { label: "AVIF", ext: "avif", get hint() { return t("High compression with transparency. Downloads may take longer."); } },
};

export function exportType(format) {
  return Object.hasOwn(EXPORT_FORMATS, format) ? EXPORT_FORMATS[format] : EXPORT_FORMATS.png;
}

export const OUTPUT_SIZES = [
  [48, 48],
  [64, 64],
  [128, 128],
  [192, 192],
  [256, 256],
  [384, 384],
  [512, 512],
  [768, 768],
  [1024, 1024],
  [192, 48],
  [384, 192],
  [288, 192],
];
export function outputIsValid(builder) {
  return [
    builder.outputWidth ?? builder.width,
    builder.outputHeight ?? builder.height,
  ].every(
    (value) =>
      Number.isInteger(Number(value)) &&
      Number(value) >= 48 &&
      Number(value) <= 4096,
  );
}
export function restoreOutput(builder) {
  const width = Number(builder.outputWidth), height = Number(builder.outputHeight);
  return (width === 96 && height === 96) || (width === builder.width && height === builder.height)
    ? {...builder, outputWidth: null, outputHeight: null}
    : builder;
}
export const CATEGORIES = [
  "Characters",
  "Clothing",
  "Poses",
  "Animations",
  "Scenery",
  "Lighting",
  "Styles",
];
export const DEFAULTS = {
  model: "pony",
  selected: [],
  loras: [],
  extra: "",
  edits: {},
  negative: "",
  qty: 1,
  seed: 42,
  width: 768,
  height: 768,
  outputWidth: null,
  outputHeight: null,
  exportFormat: "png",
  exportFilter: "lanczos",
  steps: 25,
  cfg: 7,
  references: [],
  get name() { return t("New image"); },
};
export function assemble(builder, presets) {
  const pieces = builder.selected
    .map((id) => presets.find((p) => p.id === id)?.[builder.model])
    .filter(Boolean);
  if (!pieces.length && !builder.extra.trim()) return "";
  if (builder.model === "pony") {
    const tags = [PREFIX, ...pieces, builder.extra]
      .join(", ")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return [...new Set(tags)].join(", ");
  }
  return [...pieces, builder.extra.trim()].filter(Boolean).join(" ");
}
export function finalPrompt(builder, presets) {
  return builder.edits?.[builder.model] ?? assemble(builder, presets);
}
export function snapshot(builder, presets) {
  return {
    model: builder.model,
    name: builder.name,
    prompt: finalPrompt(builder, presets),
    negative: builder.negative,
    qty: builder.qty,
    seed: Number(builder.seed),
    width: builder.width,
    height: builder.height,
    outputWidth: Number(builder.outputWidth ?? builder.width),
    outputHeight: Number(builder.outputHeight ?? builder.height),
    exportFormat: builder.exportFormat ?? "png",
    exportFilter: Number(builder.outputWidth ?? builder.width) === builder.width &&
      Number(builder.outputHeight ?? builder.height) === builder.height
      ? "lanczos" : builder.exportFilter ?? "lanczos",
    steps: Number(builder.steps),
    cfg: Number(builder.cfg),
    references: builder.references
      .filter((r) => r.enabled && r.assetId)
      .map(({ assetId, mode, strength }) => ({ assetId, mode, strength })),
    presetIds: [...builder.selected],
    loras: builder.model === "qwen"
      ? (builder.loras ?? []).map(({id, strength}) => ({id, strength})) : [],
  };
}
export function fromSnapshot(s, builder = {}) {
  return restoreBuilder({
    ...DEFAULTS,
    ...builder,
    model: s.model,
    pixelLora: s.pixelLora || "",
    name: s.name,
    selected: s.presetIds || [],
    loras: s.loras ?? [],
    edits: { [s.model]: s.prompt },
    negative: s.negative,
    qty: s.qty,
    seed: s.seed,
    width: s.width,
    height: s.height,
    outputWidth: s.outputWidth ?? null,
    outputHeight: s.outputHeight ?? null,
    exportFormat: s.exportFormat ?? "png",
    exportFilter: s.exportFilter ?? "lanczos",
    steps: s.steps,
    cfg: s.cfg,
    references: s.references.filter(r => !r.missing).map((r) => ({ ...r, enabled: true })),
  });
}
