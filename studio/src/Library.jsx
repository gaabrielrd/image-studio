import { t, presetName, imageName } from "./i18n.js";
import React, { useRef, useState } from "react";
import {
  Archive,
  ArrowRight,
  Bookmark,
  Check,
  Clapperboard,
  Ellipsis,
  Palette,
  Pencil,
  PersonStanding,
  Plus,
  RotateCcw,
  Search,
  Shirt,
  Sun,
  Trees,
  UserRound,
  X,
} from "lucide-react";
import { imageUrl } from "./api.js";
import { CATEGORIES, HISTORICAL_NAMES } from "./prompt.js";
import "./library.css";

const categories = {
  get All() { return [t("All")]; },
  get Characters() { return [t("Characters"), UserRound]; },
  get Clothing() { return [t("Clothing"), Shirt]; },
  get Poses() { return ["Poses", PersonStanding]; },
  get Animations() { return [t("Animations"), Clapperboard]; },
  get Scenery() { return [t("Scenery"), Trees]; },
  get Lighting() { return [t("Lighting"), Sun]; },
  get Styles() { return [t("Styles"), Palette]; },
};
const blankPreset = { name: "", category: "Characters", pony: "", qwen: "", imageId: null };
const normalize = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

function SearchField({ query, onChange, label }) {
  return (
    <label className="catalog-search">
      <Search size={17} aria-hidden="true" />
      <input
        type="search"
        aria-label={label}
        value={query}
        placeholder={label}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

function PresetActions({ preset, setEditor, archivePreset }) {
  const [position, setPosition] = useState(null);
  const trigger = useRef(null);
  const Action = preset.archived ? RotateCcw : Archive;
  return (
    <div
      className="preset-options"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setPosition(null);
      }}
      onKeyDown={(e) => {
        if (position && e.key === "Escape") {
          setPosition(null);
          trigger.current.focus();
        }
      }}
    >
      <button
        className="quiet"
        aria-label={`${t("Actions for ")}${presetName(preset)}`}
        aria-expanded={!!position}
        ref={trigger}
        onClick={(e) => {
          const space = window.innerHeight - e.currentTarget.getBoundingClientRect().bottom;
          setPosition(position ? null : space < 150 ? "above" : "below");
        }}
      >
        <Ellipsis size={18} />
      </button>
      {position && (
        <div className={`preset-popover ${position}`}>
          <button
            onClick={() => {
              setPosition(null);
              setEditor({ ...preset });
            }}
          >
            <Pencil size={15} /> {t("Edit")}
          </button>
          <button
            onClick={() => {
              setPosition(null);
              archivePreset(preset);
            }}
          >
            <Action size={15} /> {preset.archived ? t("Restore") : t("Archive")}
          </button>
        </div>
      )}
    </div>
  );
}

function PresetList({ presets, builder, togglePreset, setEditor, archivePreset, picker = false }) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("All");
  const [archived, setArchived] = useState(false);
  const search = normalize(query);
  const matches = presets.filter(
    (p) =>
      Boolean(p.archived) === archived &&
      (category === "All" || p.category === category) &&
      normalize([presetName(p), p.name, categories[p.category]?.[0], p.pony, p.qwen].join(" ")).includes(search),
  );
  return (
    <>
      <div className="catalog-tools">
        <SearchField label={t("Search presets by name or description")} query={query} onChange={setQuery} />
        {!picker && (
          <>
            <button className="quiet" aria-pressed={archived} onClick={() => setArchived(!archived)}>
              <Archive size={16} /> {t("Archived")}
            </button>
            <button onClick={() => setEditor({ ...blankPreset })}>
              <Plus size={16} /> {t("New preset")}
            </button>
          </>
        )}
      </div>
      <div role="group" aria-label={t("Preset categories")} className="catalog-filters">
        {["All", ...CATEGORIES].map((id) => (
          <button
            className="quiet"
            key={id}
            aria-pressed={category === id}
            onClick={() => setCategory(id)}
          >
            {categories[id][0]}
          </button>
        ))}
      </div>
      <div
        className={picker ? "catalog-content picker-list" : "catalog-content"}
        key={category + query + archived}
      >
        {CATEGORIES.map((id) => {
          const group = matches.filter((p) => p.category === id);
          if (!group.length) return null;
          const [label, Icon] = categories[id];
          return (
            <section className="catalog-group" key={id} aria-label={label}>
              <h3>
                <Icon size={16} /> {label} <span>{group.length}</span>
              </h3>
              <div className="catalog-list">
                {group.map((p) => {
                  const selected = builder.selected.includes(p.id);
                  const Mark = selected ? Check : Plus;
                  const description = p[builder.model] || p.qwen || p.pony;
                  return (
                    <div className={`catalog-entry${selected ? " is-selected" : ""}`} key={p.id}>
                      <button
                        className="catalog-pick"
                        aria-pressed={selected}
                        onClick={() => togglePreset(p.id)}
                        title={description}
                      >
                        {p.imageId && <img src={imageUrl(p.imageId)} alt="" loading="lazy" />}
                        <span className="catalog-copy">
                          <strong>{presetName(p)}</strong>
                          <span>{description}</span>
                        </span>
                        <Mark size={17} aria-hidden="true" />
                      </button>
                      {!picker && (
                        <PresetActions preset={p} setEditor={setEditor} archivePreset={archivePreset} />
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
        {!matches.length && (
          <p className="catalog-empty" role="status">
            {archived ? t("No archived presets.") : t("No presets found.")}
            {(query || category !== "All") && (
              <button
                className="quiet"
                onClick={() => {
                  setCategory("All");
                  setQuery("");
                }}
              >
                {t("Clear filters")}
              </button>
            )}
          </p>
        )}
      </div>
    </>
  );
}

function PresetEditor({ editor, setEditor, savePreset, attach, busy }) {
  const update = (key) => (e) => setEditor({ ...editor, [key]: e.target.value });
  return (
    <form className="catalog-editor" onSubmit={savePreset}>
      <h2>{editor.id ? t("Edit preset") : t("New preset")}</h2>
      <div className="catalog-fields">
        <label>
          {t("Name")}
          <input autoFocus required maxLength={100} value={presetName(editor)} onChange={update("name")} />
        </label>
        <label>
          {t("Category")}
          <select value={editor.category} onChange={update("category")}>
            {CATEGORIES.map((id) => (
              <option key={id} value={id}>
                {categories[id][0]}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t("Pony tags")}
          <textarea rows={4} value={editor.pony} onChange={update("pony")} />
        </label>
        <label>
          {t("Qwen description")}
          <textarea rows={4} value={editor.qwen} onChange={update("qwen")} />
        </label>
      </div>
      <div className="catalog-tools">
        {editor.imageId && <img src={imageUrl(editor.imageId)} alt={t("Preset thumbnail")} />}
        <label>
          {t("Optional thumbnail")}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            disabled={busy}
            onChange={(e) =>
              attach(e.target.files[0], (imageId) => setEditor((p) => ({ ...p, imageId })))
            }
          />
        </label>
        <button disabled={busy} type="button" onClick={() => setEditor(null)}>
          {t("Cancel")}
        </button>
        <button disabled={busy} type="submit" className="primary">
          {t("Save preset")}
        </button>
      </div>
    </form>
  );
}

function Recipes({ recipes, batchJobs, loadRecipe }) {
  const [query, setQuery] = useState("");
  const matches = recipes.filter((r) => normalize(imageName(r.name)).includes(normalize(query)));
  return (
    <>
      <SearchField label={t("Search recipes by name")} query={query} onChange={setQuery} />
      <div className="recipe-catalog">
        {matches.map((recipe) => {
          const { model, width, height, qty } = recipe.snapshot;
          const thumb = batchJobs.find((j) => j.payload.name === recipe.name && j.images.length)
            ?.images[0];
          return (
            <button key={recipe.id} onClick={() => loadRecipe(recipe)}>
              {thumb ? <img src={imageUrl(thumb.id)} alt="" /> : <Bookmark size={18} />}
              <span className="catalog-copy">
                <strong>{imageName(recipe.name)}</strong>
                <span>
                  {HISTORICAL_NAMES[model] || model} · {width} × {height} · {qty}{" "}
                  {qty === 1 ? t("image") : t("images")}
                </span>
              </span>
              {t("Open in Create")} <ArrowRight size={16} />
            </button>
          );
        })}
        {!matches.length && (
          <p role="status" className="catalog-empty">
            {recipes.length
              ? t("No recipes match that name.")
              : t("Save a recipe in Create to reuse it here.")}
          </p>
        )}
      </div>
    </>
  );
}

function SelectionBar({ builder, presets, children }) {
  const count = presets.filter((p) => builder.selected.includes(p.id)).length;
  const manual = builder.edits?.[builder.model] != null;
  return (
    <div className="catalog-selection">
      <span role="status">
        {count === 1 ? t("1 preset selected") : `${count}${t(" presets selected")}`}
        <span>
          {manual
            ? t("Rebuild replaces the manual text with your idea and presets.")
            : `${t("Text preview for ")}${builder.model === "qwen" ? "Qwen" : "Pony"}`}
        </span>
      </span>
      {children}
    </div>
  );
}

export function Library({
  presets,
  recipes,
  batchJobs,
  loadRecipe,
  builder,
  togglePreset,
  editor,
  setEditor,
  savePreset,
  archivePreset,
  attach,
  busy,
  setView,
}) {
  const [tab, setTab] = useState("presets");
  const tabs = [
    ["presets", "Presets", presets.filter((p) => !p.archived).length],
    ["recipes", t("Recipes"), recipes.length],
  ];
  return (
    <div className="frame-library">
      <div role="tablist" aria-label={t("Library")} className="catalog-tabs">
        {tabs.map(([id, text, count]) => (
          <button
            key={id}
            role="tab"
            id={`tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`catalog-${id}`}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            onKeyDown={(e) => {
              if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
              e.preventDefault();
              const next =
                e.key === "Home"
                  ? "presets"
                  : e.key === "End"
                    ? "recipes"
                    : tab === "presets"
                      ? "recipes"
                      : "presets";
              setTab(next);
              document.getElementById(`tab-${next}`).focus();
            }}
          >
            {text} <span>{count}</span>
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="catalog-presets"
        aria-labelledby="tab-presets"
        hidden={tab !== "presets"}
      >
        {editor && <PresetEditor {...{ editor, setEditor, savePreset, attach, busy }} />}
        <div hidden={!!editor}>
          <PresetList {...{ presets, builder, togglePreset, setEditor, archivePreset }} />
          <SelectionBar {...{ builder, presets }}>
            <button className="primary" onClick={() => setView("builder")}>
              {t("Continue in Create")} <ArrowRight size={16} />
            </button>
          </SelectionBar>
        </div>
      </div>
      <div
        role="tabpanel"
        id="catalog-recipes"
        aria-labelledby="tab-recipes"
        hidden={tab !== "recipes"}
      >
        <Recipes {...{ recipes, batchJobs, loadRecipe }} />
      </div>
    </div>
  );
}

export function PresetPicker({ presetDialog, trapDialogTab, presets, builder, togglePreset }) {
  const close = () => presetDialog.current.close();
  function onKeyDown(e) {
    if (e.key !== "Escape") return trapDialogTab(e);
    e.preventDefault();
    close();
  }
  return (
    <dialog
      className="preset-drawer"
      ref={presetDialog}
      onKeyDown={onKeyDown}
      aria-labelledby="preset-picker-title"
    >
      <div className="row between">
        <h2 id="preset-picker-title">{t("Add presets")}</h2>
        <button className="quiet" onClick={close} aria-label={t("Close presets")}>
          <X size={18} />
        </button>
      </div>
      <PresetList picker {...{ presets, builder, togglePreset }} />
      <SelectionBar {...{ builder, presets }}>
        <button className="primary" onClick={close}>
          {t("Done")}
        </button>
      </SelectionBar>
    </dialog>
  );
}
