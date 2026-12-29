import { t, presetName, textModelName } from "./i18n.js";
import React, { useRef, useState } from "react";
import {
  Check,
  X,
  Bookmark,
  ChevronDown,
  Sparkles,
  ImagePlus,
  SlidersHorizontal,
  Palette,
  Plus,
  LoaderCircle,
  FileText,
  CircleOff,
  WandSparkles,
  Undo2,
  Pencil,
} from "lucide-react";
import { finalPrompt, assemble, outputIsValid, exportType, MODEL_NAMES, changeModel } from "./prompt.js";
import { References, Sampling, SaveRecipe, ExportSettings, samplingIsValid } from "./Settings.jsx";
import "./product.css";
import "./loras.css";
import { LoraPanel, LoraSummary } from "./Loras.jsx";

const canvases = () => [
  [512, 512, t("Small square")],
  [768, 768, t("Medium square")],
  [1024, 1024, t("Large square")],
  [832, 1216, t("Portrait")],
  [1216, 832, t("Landscape")],
  [1024, 512, t("4 × 2 sheet")],
  [1024, 256, t("4 × 1 strip")],
  [768, 384, t("2:1 cells")],
];

function FormatPanel({ builder, update, customOutput, setCustomOutput, formats }) {
  return (
    <>
      <div className="canvas-options" role="group" aria-label={t("Generation resolution")}>
        {canvases().map(([w, h, name]) => (
          <button
            key={name}
            aria-pressed={builder.width === w && builder.height === h}
            onClick={() => update({ width: w, height: h })}
          >
            <span className="canvas-icon">
              <span
                style={{
                  width: w === h ? 12 + w / 64 : (28 * w) / Math.max(w, h),
                  height: w === h ? 12 + h / 64 : (28 * h) / Math.max(w, h),
                }}
              />
            </span>
            {name}
            <small>
              {w} × {h}
            </small>
          </button>
        ))}
      </div>
      <ExportSettings {...{ builder, update, customOutput, setCustomOutput, formats }} />
    </>
  );
}

export function Composer({
  builder,
  setBuilder,
  update,
  switchModel,
  selectedPresets,
  presets,
  togglePreset,
  presetDialog,
  generate,
  busy,
  caps,
  changes,
  setChanges,
  refine,
  textJob,
  waitingText,
  setTextJobId,
  setNotice,
  statusName,
  phaseName,
  attach,
  setRef,
  enableRef,
  recipeId,
  setRecipeId,
  saveRecipe,
  focusPrompt,
}) {
  const [panel, setPanel] = useState(null);
  const [customOutput, setCustomOutput] = useState(false);
  const [undo, setUndo] = useState({});
  const promptInput = useRef(null);
  const openButton = useRef(null);
  const { model, qty, width, height } = builder;
  const isManual = builder.edits?.[model] != null;
  const prompt = finalPrompt(builder, presets);
  const automatic = assemble(builder, presets);
  const refCount = builder.references.filter((r) => r.enabled).length;
  const canvas = canvases().find(([w, h]) => width === w && height === h);
  const format = exportType(builder.exportFormat).label;
  const outputValid = outputIsValid(builder);
  const validSampling = samplingIsValid(builder);
  const enabled = (key) => caps.settings?.[key + "Enabled"] !== false;
  const missingModel = !enabled(model) || caps[model] === false || (model === "qwen" && !caps.qwen);
  const loras = model === "qwen" ? builder.loras : [];
  const missingLora = loras.some(item => !caps.loras?.[item.id]);
  const canGenerate =
    caps.connected && !missingModel && !missingLora && outputValid && validSampling && prompt.trim() && !busy;
  const tools = [
    ["loras", Palette, "LoRAs", loras.length || null],
    ["references", ImagePlus, t("References"), refCount || null],
    ["assistant", WandSparkles, t("Assistant"), waitingText ? "…" : textJob?.result ? "1" : null],
    ["negative", CircleOff, t("Avoid"), builder.negative?.trim() ? <Check size={14} /> : null],
    ["prompt", FileText, t("Final prompt")],
    ["sampling", SlidersHorizontal, t("Adjustments")],
  ];
  React.useEffect(() => {
    if (focusPrompt) promptInput.current?.focus();
  }, [focusPrompt]);
  function toolProps(key) {
    return {
      "aria-expanded": panel === key,
      "aria-controls": panel === key ? "composer-panel" : undefined,
      onClick: (e) => {
        openButton.current = e.currentTarget;
        setPanel(panel === key ? null : key);
      },
    };
  }
  function closePanel() {
    setPanel(null);
    openButton.current?.focus();
  }
  function manual(text) {
    update({ edits: { ...builder.edits, [model]: text } });
    setUndo({ ...undo, [model]: null });
    setPanel(null);
    promptInput.current?.focus();
  }
  function rebuild() {
    const edits = { ...builder.edits };
    setUndo({ ...undo, [model]: edits[model] });
    delete edits[model];
    update({ edits });
    setPanel(null);
    promptInput.current?.focus();
  }
  return (
    <section
      className="creation-composer"
      aria-label={t("Prepare next generation")}
      onKeyDown={(e) => {
        if (panel && e.key === "Escape") {
          e.stopPropagation();
          closePanel();
        }
      }}
    >
      <div className="editor-head">
        <label htmlFor="prompt-idea">{isManual ? t("Manual prompt") : "Prompt"}</label>
        {isManual ? (
          <button className="mode-action" onClick={rebuild}>
            <Undo2 size={14} />
            {t("Rebuild with presets")}
          </button>
        ) : (
          undo[model] != null && (
            <button className="mode-action" onClick={() => manual(undo[model])}>
              <Undo2 size={14} />
              {t("Undo rebuild")}
            </button>
          )
        )}
        <button className="quiet recipe-trigger" {...toolProps("recipe")}>
          <Bookmark size={16} />
          {recipeId ? t("Recipe loaded") : t("Save recipe")}
        </button>
      </div>
      {selectedPresets.length > 0 && (
        <div className="prompt-pieces">
          {selectedPresets.map((p) => (
            <button key={p.id} aria-label={t("Remove ") + presetName(p)} onClick={() => togglePreset(p.id)}>
              {presetName(p)}
              <X size={14} />
            </button>
          ))}
        </div>
      )}
      <textarea
        ref={promptInput}
        id="prompt-idea"
        className="idea"
        rows={2}
        value={isManual ? prompt : builder.extra}
        placeholder={
          model === "qwen"
            ? t("Describe your image, for example a lakeside cabin at sunrise…")
            : t("Enter comma-separated tags, for example pixel art, cabin, lake, sunrise…")
        }
        onChange={(e) =>
          update(
            isManual
              ? { edits: { ...builder.edits, [model]: e.target.value } }
              : { extra: e.target.value },
          )
        }
      />
      {isManual && (
        <p className="manual-note">
          {t("This text will be sent as written.")}{" "}
          {automatic.trim()
            ? t("Rebuild replaces the manual prompt with your idea and presets.")
            : t("Without an idea or presets, Rebuild clears the text.")}
        </p>
      )}
      <div className="tool-row">
        <button onClick={() => presetDialog.current?.showModal()}>
          <Plus size={17} />
          {t("Add preset")}
        </button>
        {tools.map(([key, Icon, label, count]) => (
          <button key={key} {...toolProps(key)}>
            <Icon size={16} />
            {label}
            {count != null && <span>{count}</span>}
          </button>
        ))}
      </div>
      {loras.length > 0 && panel !== "loras" && (
        <LoraSummary items={loras} open={toolProps("loras").onClick} />
      )}
      <div className="compose-actions">
        <div className="model-choices" role="group" aria-label={t("Model")}>
          {["qwen", "pony"].filter(enabled).map((key) => (
            <button
              key={key}
              aria-pressed={key === model}
              onClick={() => {
                if (model !== key) switchModel(key);
              }}
            >
              <strong>{MODEL_NAMES[key]}</strong>
              <small>{key === "qwen" ? t("Natural language") : "Tags"}</small>
            </button>
          ))}
        </div>
        <button
          className="format-trigger"
          {...toolProps("format")}
          aria-label={
            t("Format and export, generation size ") +
            width +
            " × " +
            height +
            ", " + format + " " +
            (builder.outputWidth ?? width) +
            " × " +
            (builder.outputHeight ?? height)
          }
        >
          <span className="canvas-icon">
            <span
              style={{
                width: (22 * width) / Math.max(width, height),
                height: (22 * height) / Math.max(width, height),
              }}
            />
          </span>
          <span>
            <strong>
              {width} × {height}
            </strong>
            <small>
              {builder.outputWidth == null && builder.outputHeight == null
                ? (canvas?.[2] || "Original") + " · " + format
                : format + " " + (builder.outputWidth ?? width) + " × " + (builder.outputHeight ?? height)}
            </small>
          </span>
          <ChevronDown size={16} />
        </button>
        <div className="quantity-group" role="group" aria-label={t("Image count")}>
          {[1, 2, 4, 6].map((n) => (
            <button
              key={n}
              aria-pressed={qty === n}
              aria-label={n + (n === 1 ? t(" image") : t(" images"))}
              onClick={() => update({ qty: n })}
            >
              {n}
            </button>
          ))}
        </div>
        <button className="primary generate" disabled={!canGenerate} onClick={generate}>
          {busy ? <LoaderCircle size={18} className="spin" /> : <Sparkles size={18} />}
          {busy ? t("Please wait…") : t("Generate ") + qty + (qty === 1 ? t(" image") : t(" images"))}
        </button>
      </div>
      {caps.connected && missingModel && (
        <p role="alert" className="error-text">
          {t("This model is unavailable. Check Settings or select another model.")}
        </p>
      )}
      {caps.connected && missingLora && (
        <button className="error-text" {...toolProps("loras")}>
          {t("A selected LoRA is missing. Remove it or install it in ComfyUI.")}
        </button>
      )}
      {!outputValid && (
        <button className="error-text" {...toolProps("format")}>
          {t("Fix the output size. Use whole numbers from 48 to 4096 px.")}
        </button>
      )}
      {!validSampling && (
        <button className="error-text" {...toolProps("sampling")}>
          {t("Check the seed, steps and CFG in Adjustments.")}
        </button>
      )}
      {panel && (
        <div id="composer-panel" className={"extra-tools extra-" + panel}>
          <div className="row between">
            <h2>
              {panel === "format"
                ? t("Format and export")
                : panel === "recipe"
                  ? t("Save recipe")
                  : tools.find(([key]) => key === panel)?.[2]}
            </h2>
            <button className="quiet" onClick={closePanel} aria-label={t("Close panel")}>
              <X size={16} />
            </button>
          </div>
          {panel === "format" && (
            <FormatPanel formats={caps.exportFormats} {...{ builder, update, customOutput, setCustomOutput }} />
          )}
          {panel === "loras" && <LoraPanel {...{builder, caps, switchModel, update, prompt}} />}
          {panel === "sampling" && <Sampling {...{ builder, update }} />}
          {panel === "references" && (
            <References {...{ builder, caps, busy, attach, setRef, enableRef }} />
          )}
          {panel === "recipe" && (
            <SaveRecipe {...{ builder, update, busy, saveRecipe, recipeId, setRecipeId, presets }} />
          )}
          {panel === "negative" && (
            <label>
              {t("What should the image avoid?")}
              <textarea
                rows={2}
                placeholder={t("For example, watermarks or illegible text…")}
                value={builder.negative ?? ""}
                onChange={(e) => update({ negative: e.target.value })}
              />
            </label>
          )}
          {panel === "prompt" && (
            <>
              <p className="actual-prompt">
                {prompt || t("Enter an idea or add a preset to build the prompt.")}
              </p>
              {isManual ? (
                <>
                  <p className="muted">{t("Rebuilding will replace the text with")}</p>
                  <p className="actual-prompt">{automatic || t("Empty prompt")}</p>
                  <button onClick={rebuild}>{t("Rebuild with presets")}</button>
                </>
              ) : (
                <button disabled={!prompt} onClick={() => manual(prompt)}>
                  <Pencil size={15} />
                  {t("Edit manually")}
                </button>
              )}
            </>
          )}
          {panel === "assistant" && (
            <div className="assistant-panel">
              {" "}
              <label className="spaced">
                {t("What would you like to change?")}
                <textarea
                  rows={2}
                  value={changes}
                  onChange={(e) => setChanges(e.target.value)}
                  placeholder={t("Simplify the background and light the scene with moonlight.")}
                />
              </label>
              <button
                className="spaced"
                onClick={refine}
                disabled={
                  !caps.connected ||
                  !caps.promptModel ||
                  busy ||
                  waitingText ||
                  !finalPrompt(builder, presets).trim()
                }
              >
                {waitingText ? <LoaderCircle size={16} className="spin" /> : <Sparkles size={16} />}{" "}
                {waitingText
                  ? t("Assistant working…")
                  : changes
                    ? t("Refine prompt")
                    : t("Expand this idea")}
              </button>
              <p className="muted tiny spaced">
                {textModelName(caps.settings?.textModel)} ·{" "}
                {caps.promptModel ? t("Review the suggestion before applying it.") : t("Assistant unavailable.")}
              </p>
              {textJob && (
                <section className="suggestion spaced" aria-live="polite">
                  <div className="row between">
                    <h3>{t("Suggestion ·")} {MODEL_NAMES[textJob.payload.model]}</h3>
                    <span className="badge">{statusName(textJob.status)}</span>
                  </div>
                  {textJob.error && <p className="error-text">{t(textJob.error)}</p>}
                  {textJob.result && (
                    <>
                      <p className="suggestion-text">{textJob.result}</p>
                      <div className="row">
                        <button
                          className="primary"
                          onClick={() => {
                            setBuilder((b) => ({
                              ...(b.model === textJob.payload.model
                                ? b
                                : changeModel(b, textJob.payload.model)),
                              edits: { ...b.edits, [textJob.payload.model]: textJob.result },
                            }));
                            setTextJobId(null);
                            setPanel(null);
                            setNotice(t("Suggestion applied to the manual prompt."));
                          }}
                        >
                          {t("Apply suggestion")}
                        </button>
                        <button onClick={() => setTextJobId(null)}>{t("Discard")}</button>
                      </div>
                    </>
                  )}
                  {waitingText && (
                    <p className="muted">
                      {textJob.status === "queued"
                        ? t("Waiting in the local queue…")
                        : phaseName(textJob.progress?.phase)}
                    </p>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
