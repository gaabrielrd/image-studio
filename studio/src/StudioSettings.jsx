import React, { useEffect, useRef, useState } from "react";
import { Check, LoaderCircle, RefreshCw, X } from "lucide-react";
import { api } from "./api.js";
import { t, locale } from "./i18n.js";
import "./studio-settings.css";

function NumberField({ label, value, onChange, min = 1024, max = 65535 }) {
  return (
    <label>{label}
      <input type="number" required min={min} max={max} step="1" value={value}
        onChange={e => onChange(e.target.value === "" ? "" : Number(e.target.value))} />
    </label>
  );
}

function ModelGroup({ group, title, fields, config, catalog, update, children }) {
  const flag = group + "Enabled";
  const missing = catalog?.missing[group] || [];
  return (
    <section className="engine-group" aria-label={title}>
      <label className="engine-check">
        <input type="checkbox" checked={config[flag]} onChange={e => update(flag, e.target.checked)} />
        {title}
      </label>
      {config[flag] && <>
        {missing.length > 0 && <p className="error-text">{t("Missing components")} · {missing.join(", ")}</p>}
        {Object.entries(fields).map(([key, label]) => {
          const files = catalog?.models[key] || [];
          const absent = catalog && !files.includes(config[key]);
          return (
            <label key={key} className="engine-file">
              <span>{label}</span>
              <select aria-label={label === "VAE" ? title + " VAE" : label} value={config[key]} disabled={!files.length} title={config[key]}
                aria-invalid={!!absent} onChange={e => update(key, e.target.value)}>
                {!files.includes(config[key]) && (
                  <option disabled value={config[key]}>{absent ? t("Missing") + " · " : ""}{config[key]}</option>
                )}
                {files.map(file => <option key={file}>{file}</option>)}
              </select>
            </label>
          );
        })}
        {children}
      </>}
    </section>
  );
}

export function StudioSettings({ initial, changeLanguage, onSaved, close, active }) {
  const dialog = useRef(null);
  const [config, setConfig] = useState(initial);
  const [catalog, setCatalog] = useState(null);
  const [offline, setOffline] = useState(false);
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const dirty = Object.keys(initial).some(key => config[key] !== initial[key]);
  const saving = pending === "save";
  const busy = !!pending;
  const conflict = config.comfyPort === config.textPort;
  const noImages = !config.ponyEnabled && !config.qwenEnabled;

  function update(key, value) {
    setConfig(current => ({ ...current, [key]: value }));
    setError("");
    if (key === "comfyPort") {
      setCatalog(null);
      setOffline(false);
    }
  }
  async function test() {
    setPending("test");
    setError("");
    setCatalog(null);
    setOffline(false);
    try {
      const result = await api("settings/test", "POST", { comfyPort: config.comfyPort });
      if (result.offline) setOffline(true);
      else setCatalog(result);
    } catch (err) {
      setError(err.message);
    } finally {
      setPending("");
    }
  }
  useEffect(() => {
    dialog.current.showModal();
    test();
  }, []);

  async function save(event) {
    event.preventDefault();
    if (!dirty) return dialog.current.close();
    setPending("save");
    setError("");
    try {
      const caps = await api("settings", "PUT", { settings: config, previous: initial, allowOffline: offline && config.autoStart });
      onSaved(caps);
      dialog.current.close();
    } catch (err) {
      setError(err.message);
    } finally {
      setPending("");
    }
  }

  const warning = conflict ? t("ComfyUI and llama.cpp need different ports.")
    : noImages ? t("Enable at least one image workflow.")
    : active && dirty ? t("Wait for the queue to finish before changing models or ports.") : "";
  const groupProps = { config, update, catalog };

  return (
    <dialog className="studio-settings" ref={dialog} aria-labelledby="studio-settings-title"
      onClose={close} onCancel={e => { if (saving) e.preventDefault(); }}>
      <form onSubmit={save} onKeyDown={e => { if (busy && e.key === "Enter") e.preventDefault(); }}>
        <header className="row between">
          <h2 id="studio-settings-title">{t("Settings")}</h2>
          <button className="quiet" type="button" aria-label={t("Close settings")} disabled={saving}
            onClick={() => dialog.current.close()}><X size={18} /></button>
        </header>
        <div className="engine-scroll">
          <label className="engine-language">
            <span><strong>{t("Language")}</strong><small>{t("Applies immediately in this browser.")}</small></span>
            <select value={locale()} onChange={e => changeLanguage(e.target.value)} aria-label={t("Language")}>
              <option value="en" lang="en">English</option>
              <option value="pt-BR" lang="pt-BR">Português (Brasil)</option>
            </select>
          </label>
          <fieldset disabled={busy}>
            <legend>ComfyUI</legend>
            <div className="engine-port">
              <NumberField label={t("Local port")} value={config.comfyPort} onChange={v => update("comfyPort", v)} />
              <button type="button" onClick={test} disabled={busy}>
                {pending === "test" ? <LoaderCircle className="spin" size={15} /> : <RefreshCw size={15} />}
                {t("Test connection")}
              </button>
              <span className="engine-state" role="status">
                {catalog && <><Check size={16} /> {t("Connected")}</>}
                {pending === "test" && t("Checking…")}
                {offline && <span className="error-text">{t("Offline")}</span>}
              </span>
            </div>
            <label className="engine-check">
              <input type="checkbox" checked={config.autoStart} onChange={e => update("autoStart", e.target.checked)} />
              {t("Start ComfyUI with Frame")}
            </label>
            <p className="muted">{offline
              ? config.autoStart
                ? t("Nothing is listening here. Save this port and open Start-Frame.cmd to start ComfyUI.")
                : t("Start ComfyUI on this port and test again.")
              : t("Both services run on 127.0.0.1. Test the connection to refresh installed models.")}</p>
          </fieldset>
          <fieldset disabled={saving}>
            <legend>{t("Image models")}</legend>
            <p className="muted">{t("Choose files compatible with each workflow. Both use the ComfyUI port.")}</p>
            <ModelGroup {...groupProps} group="pony" title="Pony · SDXL"
              fields={{ checkpoint: "Checkpoint", ponyVae: "VAE" }} />
            <ModelGroup {...groupProps} group="qwen" title="Qwen Image 2.1"
              fields={{ diffusion: t("Diffusion model"), encoder: t("Text encoder"), qwenVae: "VAE" }} />
          </fieldset>
          <fieldset disabled={saving}>
            <legend>{t("Text model")}</legend>
            <ModelGroup {...groupProps} group="text" title={t("Chat and prompt assistant")}
              fields={{ textModel: "GGUF" }}>
              <div className="engine-runtime">
                <NumberField label={t("llama.cpp port")} value={config.textPort} onChange={v => update("textPort", v)} />
                <NumberField label={t("GPU layers")} value={config.gpuLayers} min={-1} max={256}
                  onChange={v => update("gpuLayers", v)} />
                <NumberField label={t("CPU threads")} value={config.threads} min={1} max={256}
                  onChange={v => update("threads", v)} />
              </div>
              <p className="muted">{t("Use −1 for all GPU layers or 0 for CPU only. The model loads on the next request.")}</p>
              {catalog && !catalog.messages && <p className="error-text">{t("Chat requires LlamaCppMessages.")}</p>}
            </ModelGroup>
          </fieldset>
        </div>
        <footer>
          {(error || warning) && <p role="alert" className="error-text">{error || warning}</p>}
          <div className="row">
            <small>{t("Engine settings apply to this installation.")}</small>
            <button type="button" className="quiet" disabled={saving} onClick={() => dialog.current.close()}>
              {t("Cancel")}
            </button>
            <button className="primary" disabled={busy || !!warning}>
              {saving ? t("Saving…") : dirty ? (offline && config.autoStart ? t("Save offline") : t("Save changes")) : t("Done")}
            </button>
          </div>
        </footer>
      </form>
    </dialog>
  );
}
