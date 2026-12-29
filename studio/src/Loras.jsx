import React, { useEffect, useRef, useState } from "react";
import { Check, ExternalLink, Plus, RotateCcw, X, ZoomIn } from "lucide-react";
import catalog from "../qwen-loras.json" with { type: "json" };
import { locale, t } from "./i18n.js";
import "./loras.css";

const styles = new Map(catalog.map(style => [style.id, style]));
const thumb = style => "/loras/" + style.id + ".jpg";
const source = style => "https://civitai.com/models/" + style.modelId + "?modelVersionId=" + style.id;

export function LoraSummary({ items, open }) {
  const Tag = open ? "button" : "span";
  return (
    <div className="lora-summary">
      {items.map(({ id, strength }) => {
        const style = styles.get(id);
        return (
          <Tag key={id} onClick={open} className="lora-chip">
            {style && <img src={thumb(style)} alt="" />}
            {style?.name || id} <b>{strength.toFixed(2)}</b>
          </Tag>
        );
      })}
    </div>
  );
}

function WeightHint({ style }) {
  const initial = style.strength.toLocaleString(locale(), { minimumFractionDigits: 2 });
  return (
    <span className="lora-hint muted">
      {style.guidance ? t(style.guidance) : t("Frame default") + " · " + initial}
    </span>
  );
}

function Preview({ style, close }) {
  const ref = useRef(null);
  useEffect(() => { ref.current.showModal(); }, []);
  return (
    <dialog className="lora-preview" ref={ref} aria-label={style.name}
      onClose={close} onClick={e => { if (e.target === ref.current) ref.current.close(); }}
      onKeyDown={e => e.stopPropagation()}>
      <div className="row between">
        <h2>{style.name}</h2>
        <button className="quiet" aria-label={t("Close image")} onClick={() => ref.current.close()}>
          <X size={18} />
        </button>
      </div>
      <img src={thumb(style)} alt={style.name} />
      <div className="lora-start">{t("Starting strength")} · {style.strength.toLocaleString(locale(), { minimumFractionDigits: 2 })}</div>
      {style.guidance && <WeightHint style={style} />}
      <a target="_blank" rel="noreferrer" href={source(style)}>
        {t("View on Civitai")} <ExternalLink size={14} />
      </a>
    </dialog>
  );
}

export function LoraPanel({ builder, caps, update, switchModel, prompt }) {
  const [preview, setPreview] = useState(null);
  const selected = builder.loras;
  const qwen = builder.model === "qwen";
  const installed = style => !!caps.loras?.[style.id];
  const ordered = [...catalog.filter(installed), ...catalog.filter(style => !installed(style))];

  function remove(id) {
    update({loras: selected.filter(entry => entry.id !== id)});
  }
  function adjust(id, strength) {
    update({loras: selected.map(entry => entry.id === id ? {id, strength} : entry)});
  }
  function addTrigger(word) {
    if (builder.edits?.qwen != null) {
      update({ edits: { ...builder.edits, qwen: word + ". " + prompt } });
    } else {
      update({ extra: word + ". " + builder.extra });
    }
  }

  return (
    <>
      {!qwen && <div className="lora-switch row between">
        <span>{t("These LoRAs require Qwen Image 2.1.")}</span>
        {caps.settings?.qwenEnabled === false
          ? <span>{t("Enable Qwen in Settings.")}</span>
          : <button onClick={() => switchModel("qwen")}>{t("Switch to Qwen")}</button>}
      </div>}
      <div className="lora-layout">
        <div className="lora-gallery">
          <div className="lora-gallery-head row between">
            <h3>{t("Styles")}</h3>
            <span className="muted" role="status">
              {caps.connected ? catalog.filter(installed).length + " / " + catalog.length + " " + t("installed") : t("Engine offline")}
            </span>
          </div>
          <div className="lora-grid">
            {ordered.map(style => {
              const {id, name, strength} = style;
              const active = qwen && selected.some(entry => entry.id === id);
              const available = installed(style);
              return (
                <div key={id} className="lora-tile">
                  <button className="lora-pick" disabled={!qwen || !available} aria-pressed={active}
                    aria-label={name} title={name}
                    onClick={() => active ? remove(id) : update({loras: [...selected, {id, strength}]})}>
                    <img src={thumb(style)} alt="" />
                    {available && qwen && <span className="lora-mark">
                      {active ? <Check size={16} /> : <Plus size={16} />}
                    </span>}
                    <span className="lora-title">{name}</span>
                  </button>
                  <button className="lora-zoom" aria-label={t("Preview") + " " + name}
                    onClick={() => setPreview(style)}><ZoomIn size={16} /></button>
                  {!available && caps.connected &&
                    <a href={source(style)} target="_blank" rel="noreferrer" aria-label={t("View on Civitai") + " · " + name}>
                      {t("Not installed")} <ExternalLink size={12} />
                    </a>}
                </div>
              );
            })}
          </div>
          {caps.connected && catalog.some(style => !installed(style)) && (
            <p className="lora-install muted">
              {t("For missing styles, run Install-Frame-LoRAs.cmd in the Frame folder. It checks Downloads first and can use a Civitai API key.")}
            </p>
          )}
        </div>
        <div className="lora-mix">
          <div className="row between">
            <h3>{t("Selected LoRAs")} · {qwen ? selected.length : 0}</h3>
            {qwen && selected.length > 1 && <button className="quiet" onClick={() => update({loras: []})}>
              {t("Clear all")}
            </button>}
          </div>
          {(!qwen || !selected.length) && <p className="muted">
            {t("Select one or more styles. Use the magnifier to see the full preview.")}
          </p>}
          {qwen && selected.map(({id, strength}) => {
            const style = styles.get(id);
            const name = style?.name || id;
            return (
              <section key={id} className="lora-control" aria-label={name}>
                <div className="lora-heading">
                  {style && <img src={thumb(style)} alt="" />}
                  <strong>{name}</strong>
                  {style && <button className="quiet" aria-label={t("Reset strength") + " · " + name}
                    title={t("Reset strength")} onClick={() => adjust(id, style.strength)}>
                    <RotateCcw size={14} />
                  </button>}
                  <button className="quiet" aria-label={t("Remove ") + name} onClick={() => remove(id)}>
                    <X size={16} />
                  </button>
                </div>
                {(!style || !installed(style)) && <span className="error-text">{t("Unavailable in the local engine")}</span>}
                <div className="ref-strength">
                  <span>{t("Strength")}</span>
                  <output>{strength.toFixed(2)}</output>
                  <input type="range" min="0" max="2" step="0.01" value={strength}
                    aria-label={t("Strength") + " · " + name}
                    style={{"--position": strength * 50 + "%"}}
                    onChange={e => adjust(id, Number(e.target.value))} />
                </div>
                {style && <WeightHint style={style} />}
                {style?.trigger && <button className="trigger-word" disabled={prompt.includes(style.trigger)}
                  onClick={() => addTrigger(style.trigger)}>
                  {prompt.includes(style.trigger) ? <Check size={14} /> : <Plus size={14} />}
                  {t("Trigger")} · {style.trigger}
                </button>}
              </section>
            );
          })}
          {qwen && selected.length > 0 &&
            <p className="muted">{t("0 turns a style off. 1 applies its full weight. Trigger words stay in the prompt until you edit them.")}</p>}
        </div>
      </div>
      {preview && <Preview style={preview} close={() => setPreview(null)} />}
    </>
  );
}
