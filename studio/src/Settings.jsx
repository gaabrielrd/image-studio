import { t, imageName } from "./i18n.js";
import React from "react";
import { Bookmark, ChevronDown, Dices, ImagePlus, X } from "lucide-react";
import { imageUrl } from "./api.js";
import { EXPORT_FORMATS, exportType, OUTPUT_SIZES, finalPrompt, outputIsValid } from "./prompt.js";
import "./settings.css";

export const refNames = {
  get appearance() { return t("Appearance"); },
  get style() { return t("Style and color"); },
  get composition() { return t("Pose and composition"); },
  get img2img() { return t("Initial image"); },
};

const guidance = {
  get appearance() { return t("Guides facial features. The identity may vary."); },
  get style() { return t("Uses the texture and color palette."); },
  get composition() { return t("Guides composition without copying the exact pose."); },
  get img2img() { return t("Higher influence keeps the result closer to the original."); },
};

export function References({ builder, caps, busy, attach, setRef, enableRef }) {
  const pony = builder.model === "pony";
  return (
    <div className="frame-settings ref-settings">
      {pony && (
        <p>
          {t("Combine up to three IPAdapter references. Enabling the initial image disables the others and vice versa.")}
        </p>
      )}
      {pony && !caps.ponyReferences && (
        <p className="error-text" role="alert">
          {t("IPAdapter unavailable. Install the reference models and restart ComfyUI.")}
        </p>
      )}
      <div className={pony ? "ref-grid" : "ref-grid ref-single"}>
        {(pony ? Object.keys(refNames) : ["img2img"]).map((mode) => {
          const {
            assetId,
            strength = 0.6,
            enabled = false,
          } = builder.references.find((ref) => ref.mode === mode) || {};
          const available = mode === "img2img" ? caps.img2img : caps.ponyReferences;
          const percent = Math.round(strength * 100);
          const name = refNames[mode];
          return (
            <section className="ref-source" key={mode} aria-label={name}>
              <div className="ref-description">
                <h3>{name}</h3>
                <p className="muted">{guidance[mode]}</p>
              </div>
              <div className="ref-actions">
                <label className="ref-upload">
                  {assetId ? (
                    <img src={imageUrl(assetId)} alt="" />
                  ) : (
                    <ImagePlus size={18} aria-hidden="true" />
                  )}
                  {assetId ? t("Replace image") : t("Add image")}
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={busy}
                    aria-label={`${assetId ? t("Replace") : t("Add")}${t(" reference image for ")}${name}`}
                    onChange={(e) => {
                      const file = e.target.files[0];
                      e.target.value = "";
                      if (file) attach(file, (id) => setRef(mode, { assetId: id, enabled: false }));
                    }}
                  />
                </label>
                {assetId && (
                  <button
                    type="button"
                    className="quiet"
                    aria-label={`${t("Remove reference for ")}${name}`}
                    title={t("Remove reference")}
                    onClick={() => setRef(mode, { assetId: null, enabled: false })}
                  >
                    <X size={16} />
                  </button>
                )}
              </div>
              <div className="ref-controls">
                {assetId && (
                  <label className="settings-check">
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={!available && !enabled}
                      onChange={(e) => enableRef(mode, e.target.checked)}
                    />
                    {t("Use for this generation")}
                  </label>
                )}
                {!available && <span className="muted">{t("Unavailable in the local engine")}</span>}
                <label className="ref-strength">
                  <span>{t("Influence")}</span>
                  <span>{percent}%</span>
                  <input
                    aria-label={`${t("Influence of ")}${name}`}
                    aria-valuetext={`${percent}%`}
                    type="range"
                    style={{ "--position": ((percent - 5) / 90) * 100 + "%" }}
                    min="5"
                    max="95"
                    step="5"
                    value={percent}
                    onChange={(e) => setRef(mode, { strength: Number(e.target.value) / 100 })}
                  />
                </label>
              </div>
            </section>
          );
        })}
      </div>
      <p className="muted">
        {t("PNG, JPEG or WebP up to 20 MB and 24 MP. References stay on this computer. Only local ComfyUI receives the images. The assistant reads text only.")}
      </p>
    </div>
  );
}

const MAX_SEED = 2 ** 32 - 6;

function validSeed(value) {
  return value !== "" && Number.isInteger(Number(value)) && value >= 0 && value <= MAX_SEED;
}

export function samplingIsValid({ seed, randomSeed, steps, cfg }) {
  return (
    (randomSeed || validSeed(seed)) &&
    Number.isInteger(Number(steps)) &&
    steps >= 4 &&
    steps <= 50 &&
    cfg >= 1 &&
    cfg <= 12
  );
}

export function Sampling({ builder, update }) {
  const { steps, cfg, seed, randomSeed, qty } = builder;
  return (
    <div className="frame-settings sampling-settings">
      <label className="settings-field">
        {t("Steps")}
        <input
          type="number"
          min="4"
          max="50"
          required
          value={steps}
          onChange={(e) => update({ steps: e.target.value })}
        />
        <span className="muted">{t("4 to 50 steps")}</span>
      </label>
      <label className="settings-field">
        CFG
        <input
          type="number"
          min="1"
          max="12"
          step="0.5"
          required
          value={cfg}
          onChange={(e) => update({ cfg: e.target.value })}
        />
        <span className="muted">{t("Prompt adherence, from 1 to 12")}</span>
      </label>
      <div className="seed-settings">
        <label className="settings-field">
          {t("Starting seed")}
          <input
            type="number"
            min="0"
            max={MAX_SEED}
            required
            value={seed}
            disabled={Boolean(randomSeed)}
            onChange={(e) => update({ seed: e.target.value })}
          />
        </label>
        <button
          type="button"
          title={t("Pick a random seed and lock it")}
          onClick={() =>
            update({
              randomSeed: false,
              seed: crypto.getRandomValues(new Uint32Array(1))[0] % (MAX_SEED + 1),
            })
          }
        >
          <Dices size={16} /> {t("Randomize and lock")}
        </button>
        <label className="settings-check">
          <input
            type="checkbox"
            checked={Boolean(randomSeed)}
            onChange={(e) =>
              update({ randomSeed: e.target.checked, seed: validSeed(seed) ? seed : 42 })
            }
          />
          {t("New seed for each generation")}
        </label>
        <p className="muted">
          {randomSeed
            ? t("A random starting seed will be chosen when you generate.")
            : !validSeed(seed)
              ? `${t("Enter a whole number from 0 to ")}${MAX_SEED}.`
              : qty > 1
                ? `${t("Batch seeds: ")}${Array.from({ length: qty }, (_, i) => Number(seed) + i).join(", ")}`
                : t("Keep the seed to repeat these settings.")}
        </p>
      </div>
    </div>
  );
}

export function FormatSelect({ formats = ["png"], value = "png", onChange }) {
  return (
    <label className="settings-field">
      {t("File format")}
      <span className="settings-select">
        <select value={value} onChange={(e) => onChange(e.target.value)}>
          {formats.map(key => (
            <option value={key} key={key}>{EXPORT_FORMATS[key].label}</option>
          ))}
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </span>
    </label>
  );
}

export function ExportSettings({ builder, update, customOutput, setCustomOutput, formats }) {
  const { width, height, outputWidth, outputHeight, exportFilter } = builder;
  const w = outputWidth ?? width;
  const h = outputHeight ?? height;
  const original = outputWidth == null && outputHeight == null;
  const preset = OUTPUT_SIZES.some(([x, y]) => Number(w) === x && Number(h) === y);
  const size = customOutput ? "custom" : original ? "native" : preset ? `${w}x${h}` : "custom";
  const valid = outputIsValid(builder);
  const resizing = valid && (Number(w) !== width || Number(h) !== height);
  const format = exportType(builder.exportFormat);
  function changeSize(value) {
    setCustomOutput(value === "custom");
    if (value === "native") return update({ outputWidth: null, outputHeight: null });
    if (value === "custom") return update({ outputWidth: w, outputHeight: h });
    const [x, y] = value.split("x").map(Number);
    update({ outputWidth: x, outputHeight: y });
  }
  return (
    <div className="frame-settings export-settings">
      <FormatSelect formats={formats} value={builder.exportFormat}
        onChange={(exportFormat) => update({ exportFormat })} />
      <label className="settings-field">
        {t("Output size")}
        <span className="settings-select">
          <select
            aria-label={t("Output size")}
            value={size}
            onChange={(e) => changeSize(e.target.value)}
          >
            <option value="native">
              Original · {width} × {height} px
            </option>
            {OUTPUT_SIZES.map(([x, y]) => (
              <option key={`${x}x${y}`} value={`${x}x${y}`}>
                {x} × {y} px
              </option>
            ))}
            <option value="custom">{t("Custom")}</option>
          </select>
          <ChevronDown size={16} aria-hidden="true" />
        </span>
      </label>
      {size === "custom" && (
        <>
          <label className="settings-field">
            {t("Width (px)")}
            <input
              type="number"
              min="48"
              max="4096"
              required
              value={w}
              onChange={(e) => update({ outputWidth: e.target.value })}
            />
          </label>
          <label className="settings-field">
            {t("Height (px)")}
            <input
              type="number"
              min="48"
              max="4096"
              required
              value={h}
              onChange={(e) => update({ outputHeight: e.target.value })}
            />
          </label>
        </>
      )}
      {resizing && (
        <label className="settings-field">
          {t("Resizing")}
          <span className="settings-select">
            <select
              value={exportFilter ?? "lanczos"}
              onChange={(e) => update({ exportFilter: e.target.value })}
            >
              <option value="lanczos">{t("Smooth · Lanczos")}</option>
              <option value="nearest">{t("Pixel art · nearest neighbor")}</option>
            </select>
            <ChevronDown size={16} aria-hidden="true" />
          </span>
        </label>
      )}
      {!valid ? (
        <p className="error-text" role="alert">
          {t("Enter whole numbers from 48 to 4096 px per side.")}
        </p>
      ) : (
        <p className="muted">
          {format.label} · {Number(w)} × {Number(h)} px. {format.hint}
          {w * height !== h * width && (builder.exportFormat === "jpeg"
            ? t(" Different aspect ratios add white margins.")
            : t(" Different aspect ratios add transparent margins."))}
        </p>
      )}
    </div>
  );
}

export function SaveRecipe({ builder, update, busy, saveRecipe, recipeId, setRecipeId, presets }) {
  const issue = !finalPrompt(builder, presets).trim()
    ? t("Enter a prompt before saving.")
    : !outputIsValid(builder)
      ? t("Fix the output dimensions before saving.")
      : !samplingIsValid(builder)
        ? t("Check the values in Adjustments before saving.")
        : "";
  const canSave = !busy && !issue && Boolean(builder.name.trim());
  function rename(name) {
    setRecipeId(null);
    update({ name });
  }
  return (
    <form
      className="frame-settings recipe-settings"
      onSubmit={(e) => {
        e.preventDefault();
        if (canSave) saveRecipe();
      }}
    >
      <label className="settings-field">
        {t("Recipe name")}
        <input value={imageName(builder.name)} maxLength={100} required onChange={(e) => rename(e.target.value)} />
      </label>
      <button type="submit" disabled={!canSave}>
        <Bookmark size={16} /> {recipeId ? t("Update recipe") : t("Save recipe")}
      </button>
      {recipeId && (
        <button
          type="button"
          className="quiet"
          disabled={busy}
          onClick={() => rename(`${builder.name.slice(0, 92)}${t(" (copy)")}`)}
        >
          {t("Create copy")}
        </button>
      )}
      <p className="muted" role="status">
        {issue ||
          (recipeId
            ? t("Change the name to save a new recipe.")
            : t("Recipes store the final prompt, settings and active references."))}
      </p>
    </form>
  );
}
