import { t, locale, setLanguage, imageName } from "./i18n.js";
import React, { useState, useEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import {
  Aperture,
  Layers,
  Images,
  MessagesSquare,
  X,
  Sparkles,
  Bookmark,
  ArrowUpRight,
  Heart,
  Download,
  Check,
  LoaderCircle,
  HardDrive,
  Settings as SettingsIcon,
} from "lucide-react";
import { api, upload, imageUrl, downloadProps } from "./api.js";
import {
  DEFAULTS,
  finalPrompt,
  snapshot,
  fromSnapshot,
  restoreBuilder,
  changeModel,
  HISTORICAL_NAMES,
  exportType,
} from "./prompt.js";
import "./style.css";
import "./glass.css";
import { StudioSettings } from "./StudioSettings.jsx";
import { Composer } from "./Composer.jsx";
import { Conversations } from "./Conversations.jsx";
import { chatStatus } from "./ChatStats.jsx";
import { Library, PresetPicker } from "./Library.jsx";
import { Results } from "./Results.jsx";
import { refNames, FormatSelect } from "./Settings.jsx";
const pages = () => [
  ["builder", Sparkles, t("Create")],
  ["chat", MessagesSquare, t("Chats")],
  ["gallery", Images, t("History")],
  ["library", Layers, t("Library")],
];
const active = (j) => ["queued", "running", "stopping"].includes(j.status);
const statusName = (value) =>
  ({
    queued: t("Queued"),
    running: t("Generating"),
    stopping: t("Stopping"),
    completed: t("Completed"),
    cancelled: t("Cancelled"),
    failed: t("Failed"),
    interrupted: t("Interrupted"),
  })[value] || value;
const phaseName = (phase) =>
  ({
    Sampling: t("Generating image"),
    "Waiting for ComfyUI": t("Waiting for ComfyUI"),
    CheckpointLoaderSimple: t("Loading model"),
    VAELoader: t("Loading decoder"),
    CLIPTextEncode: t("Preparing prompt"),
    IPAdapterModelLoader: t("Loading reference adapter"),
    CLIPVisionLoader: t("Loading reference encoder"),
    IPAdapterAdvanced: t("Applying reference"),
    KSampler: t("Preparing generation"),
    VAEDecode: t("Decoding image"),
    VAEEncode: t("Preparing initial image"),
    LoadImage: t("Reading reference"),
    ImageScale: t("Resizing reference"),
    SaveImage: t("Saving image"),
    StartLlamaCppServer: t("Loading assistant"),
    ReleaseMuse: t("Freeing GPU memory for images"),
    LlamaCppGenerate: t("Generating suggestion"),
    LlamaCppPromptOutput: t("Finishing suggestion"),
  })[phase] ||
  phase ||
  t("Preparing");

function trapDialogTab(event) {
  if (event.key !== "Tab") return;
  const elements = [
    ...event.currentTarget.querySelectorAll(
      'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]',
    ),
  ].filter((el) => el.getClientRects().length);
  const first = elements[0],
    last = elements[elements.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}
function App() {
  const [settings, setSettings] = useState(null);
  const [, setLocale] = useState(locale);
  function changeLanguage(next) {
    setLocale(setLanguage(next));
    setNotice("");
    setError("");
  }
  function onSaved(next) {
    jobsVersion.current++;
    setCaps(next);
    if (!next.settings[builder.model + "Enabled"]) {
      switchModel(builder.model === "pony" ? "qwen" : "pony");
    } else {
      setNotice(next.connected ? t("Settings saved.") : t("Settings saved. Open Start-Frame.cmd to start ComfyUI."));
    }
  }
  const [loaded, setLoaded] = useState(false),
    [error, setError] = useState(""),
    [libraryError, setLibraryError] = useState(null),
    [notice, setNotice] = useState("");
  const [view, setView] = useState("builder"),
    [presets, setPresets] = useState([]),
    [recipes, setRecipes] = useState([]),
    [builder, setBuilder] = useState({ ...DEFAULTS });
  const [jobs, setJobs] = useState([]),
    [caps, setCaps] = useState({}),
    [favorites, setFavorites] = useState([]),
    [jobId, setJobId] = useState(null);
  const [editor, setEditor] = useState(null),
    [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  function startEditing() {
    setView("builder");
    setRevision((n) => n + 1);
    window.scrollTo(0, 0);
  }
  function onReuseBatch(job) {
    setBuilder(fromSnapshot(job.payload));
    setRecipeId(null);
    startEditing();
    setNotice(t("Settings loaded. Review the prompt before generating."));
  }
  function navigate(next) {
    if (next === view) return;
    setView(next);
    setCompare([]);
    setCompareMode(false);
    setOnlyFavorites(false);
    window.scrollTo(0, 0);
  }
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(""), 5000);
    return () => clearTimeout(timer);
  }, [notice]);
  const [compare, setCompare] = useState([]),
    [compareMode, setCompareMode] = useState(false),
    [onlyFavorites, setOnlyFavorites] = useState(false),
    [textJobId, setTextJobId] = useState(null),
    [changes, setChanges] = useState("");
  const [downloadFormat, setDownloadFormat] = useState("png");
  const [lightbox, setCurrentImage] = useState(null),
    [recipeId, setRecipeId] = useState(null),
    [draftStatus, setDraftStatus] = useState("");
  const [runJobId, setRunJobId] = useState(null);
  const [chatId, setChatId] = useState(null);
  const jobsVersion = useRef(0);
  const presetDialog = useRef(null);
  const executionRegion = useRef(null),
    followRun = useRef(false);
  useEffect(() => {
    if (followRun.current && runJobId) {
      executionRegion.current?.scrollIntoView({ behavior: "instant", block: "start" });
      executionRegion.current?.focus({ preventScroll: true });
      followRun.current = false;
    }
  }, [runJobId]);
  const dialog = useRef(null),
    hydrated = useRef(false);
  const protect = async (fn) => {
    setError("");
    try {
      return await fn();
    } catch (e) {
      setError(e.message);
      return null;
    }
  };
  async function load() {
    await protect(async () => {
      const d = await api("state");
      setPresets(d.presets);
      setLibraryError(d.libraryError || null);
      setRecipes(d.recipes);
      setFavorites(d.favorites);
      setJobs(d.jobs);
      setCaps(d.capabilities);
      if (!d.draft?.value && d.capabilities.settings?.ponyEnabled === false)
        setBuilder(changeModel(DEFAULTS, "qwen"));
      if (!hydrated.current && d.draft?.value) {
        const saved = d.draft.value;
        setBuilder(restoreBuilder(saved.builder));
        if (
          saved.builder?.model === "flux" ||
          saved.builder?.model === "sprite" ||
          saved.builder?.pixelLora
        )
          setNotice(t("The previous model was removed. Check the model and prompt before generating."));
        setView(pages().some(([id]) => id === saved.view) ? saved.view : "builder");
        setJobId(saved.jobId || null);
        setRunJobId(saved.runJobId || null);
        setTextJobId(saved.textJobId || null);
        setChatId(saved.chatId || null);
        setCompare(saved.compare || []);
        setCompareMode(Boolean(saved.compareMode));
        setOnlyFavorites(Boolean(saved.onlyFavorites));
        setRecipeId(saved.recipeId || null);
      }
      hydrated.current = true;
      setLoaded(true);
    });
  }
  useEffect(() => {
    load();
  }, []);
  useEffect(() => {
    if (!loaded) return;
    let disposed = false, polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      const version = jobsVersion.current;
      try {
        const d = await api("status");
        if (!disposed && version === jobsVersion.current) {
          setJobs(d.jobs);
          setFavorites(d.favorites ?? []);
          setCaps(d.capabilities);
          setPresets(d.presets);
          setLibraryError(d.libraryError || null);
        }
      } catch (e) {
        if (!disposed) setCaps((c) => ({ ...c, connected: false }));
      } finally {
        polling = false;
      }
    };
    const timer = setInterval(poll, 1800);
    return () => {
      disposed = true;
      clearInterval(timer);
    };
  }, [loaded]);
  useEffect(() => {
    if (!loaded) return;
    setDraftStatus("Saving…");
    const timer = setTimeout(
      () =>
        api("draft", "PUT", {
          builder,
          view,
          jobId,
          runJobId,
          textJobId,
          chatId,
          compare,
          compareMode,
          onlyFavorites,
          recipeId,
        })
          .then(() => setDraftStatus("Saved on this computer"))
          .catch(() => setDraftStatus("Draft not saved. Check the local service.")),
      600,
    );
    return () => clearTimeout(timer);
  }, [
    builder,
    view,
    jobId,
    runJobId,
    textJobId,
    chatId,
    compare,
    compareMode,
    onlyFavorites,
    recipeId,
    loaded,
  ]);
  function setLightbox(image) {
    setDownloadFormat(image?.exportFormat || "png");
    setCurrentImage(image);
  }
  useEffect(() => {
    if (lightbox) dialog.current?.showModal();
    else dialog.current?.close();
  }, [lightbox]);
  const update = (patch) => setBuilder((b) => ({ ...b, ...patch }));

  function togglePreset(id) {
    update({
      selected: builder.selected.includes(id)
        ? builder.selected.filter((x) => x !== id)
        : [...builder.selected, id],
    });
    setNotice(
      builder.edits?.[builder.model] != null
        ? t("Manual prompt kept. Choose Rebuild to apply presets.")
        : t("Prompt presets updated."),
    );
  }
  function switchModel(model) {
    setNotice(t("Model changed. Check the prompt and references before generating."));
    setBuilder((b) => changeModel(b, model));
  }
  async function savePreset(event) {
    event.preventDefault();
    await protect(async () => {
      const p = await api("presets", "PUT", editor);
      setPresets((ps) =>
        ps.some((x) => x.id === p.id) ? ps.map((x) => (x.id === p.id ? p : x)) : [...ps, p],
      );
      setEditor(null);
      setNotice(t("Preset saved for Pony and Qwen."));
    });
  }
  async function archivePreset(p) {
    await protect(async () => {
      const saved = await api("presets", "PUT", {
        ...p,
        archived: !p.archived,
      });
      setPresets((ps) => ps.map((x) => (x.id === p.id ? saved : x)));
      setNotice(p.archived ? t("Preset restored.") : t("Preset archived. Find it under Archived."));
    });
  }
  async function attach(file, callback) {
    if (!file) return;
    setBusy(true);
    await protect(async () => {
      const a = await upload(file);
      callback(a.id);
      setNotice(t("Image saved to the local library."));
    });
    setBusy(false);
  }
  function setRef(mode, patch) {
    setBuilder((b) => {
      const found = b.references.find((r) => r.mode === mode);
      return {
        ...b,
        references: found
          ? b.references.map((r) => (r.mode === mode ? { ...r, ...patch } : r))
          : [...b.references, { mode, strength: 0.6, enabled: false, ...patch }],
      };
    });
  }
  function enableRef(mode, enabled) {
    setBuilder((b) => ({
      ...b,
      references: b.references.map((r) =>
        r.mode === mode
          ? { ...r, enabled }
          : enabled && (mode === "img2img") !== (r.mode === "img2img")
            ? { ...r, enabled: false }
            : r,
      ),
    }));
  }
  async function generate() {
    setBusy(true);
    await protect(async () => {
      const seed = builder.randomSeed
        ? crypto.getRandomValues(new Uint32Array(1))[0] % 4294967290
        : builder.seed;
      const job = await api("run/batches", "POST", snapshot({ ...builder, seed }, presets));
      setJobs((js) => [job, ...js]);
      setJobId(job.id);
      setCompare([]);
      setOnlyFavorites(false);
      setCompareMode(false);
      followRun.current = true;
      setRunJobId(job.id);
      setNotice(`${t("Batch queued. ")}${builder.qty} ${builder.qty === 1 ? t("image") : t("images")}.`);
    });
    setBusy(false);
  }
  async function refine() {
    setBusy(true);
    await protect(async () => {
      const job = await api("run/prompts", "POST", {
        model: builder.model,
        prompt: finalPrompt(builder, presets),
        changes,
        seed: Number(builder.seed),
      });
      setTextJobId(job.id);
      setJobs((js) => [job, ...js]);
      setNotice(t("Assistant queued. Review the suggestion before applying it."));
    });
    setBusy(false);
  }
  async function saveRecipe() {
    setBusy(true);
    await protect(async () => {
      const r = await api("recipes", "PUT", {
        ...(recipeId ? { id: recipeId } : {}),
        name: imageName(builder.name),
        snapshot: snapshot(builder, presets),
        builder,
      });
      setRecipes((rs) =>
        rs.some((x) => x.id === r.id) ? rs.map((x) => (x.id === r.id ? r : x)) : [r, ...rs],
      );
      setRecipeId(r.id);
      setNotice(t("Recipe saved with its prompt, settings and references."));
    });
    setBusy(false);
  }
  function loadRecipe(r) {
    setBuilder(fromSnapshot(r.snapshot, r.builder));
    setRecipeId(r.id);
    startEditing();
    setNotice(`${t("Loaded recipe “")}${r.name}”.`);
  }
  async function favorite(id) {
    const next = favorites.includes(id) ? favorites.filter((x) => x !== id) : [...favorites, id];
    await protect(async () => {
      await api("favorites", "PUT", { items: next });
      setFavorites(next);
    });
  }
  async function removeHistory(job, image) {
    const suffix = image ? `/images/${image.id}` : "";
    const result = await api(`history/${job.id}${suffix}`, "DELETE", { deleteFiles: true });
    const removed = new Set(result.removedIds);
    setBuilder(current => ({
      ...current,
      references: current.references.filter(ref => !removed.has(ref.assetId)),
    }));
    setRecipes(result.recipes);
    setPresets(result.presets);
    setJobs(items => items.flatMap(item =>
      item.id !== job.id ? [item] : result.job ? [result.job] : []
    ));
    setFavorites(result.favorites);
    setCompare([]);
    setCompareMode(false);
    setOnlyFavorites(false);
    if (!result.job) {
      const index = batchJobs.findIndex(item => item.id === job.id);
      const next = batchJobs[index + 1] || batchJobs[index - 1];
      setJobId(next?.id ?? null);
      setRunJobId(current => current === job.id ? null : current);
    }
    if (result.pendingFiles.length) {
      setError(t("History updated. These files are still on disk: ") + result.pendingFiles.join(", "));
    } else {
      setNotice(removed.size ? t("Files deleted from disk.") : t("Batch removed from history."));
    }
  }
  async function stop(j) {
    await protect(async () => {
      const updated = await api(`jobs/${j.id}/cancel`, "POST", {});
      jobsVersion.current++;
      setJobs((js) => js.map((x) => (x.id === j.id ? { ...x, ...updated } : x)));
      setNotice(
        j.status === "queued"
          ? t("Task cancelled.")
          : j.kind === "batch"
            ? t("The current image will finish. The remaining images will be cancelled.")
            : t("The assistant will stop after this step."),
      );
    });
  }
  const batchJobs = jobs.filter((j) => j.kind === "batch");
  const chats = jobs.filter((j) => j.kind === "chat");
  function updateChat(id, job) {
    jobsVersion.current++;
    setJobs((items) => {
      const rest = items.filter((j) => j.kind !== "chat" || j.payload.conversationId !== id);
      return job ? [job, ...rest] : rest;
    });
  }
  const selectedJob =
    batchJobs.find((j) => j.id === (view === "builder" ? runJobId : jobId)) || batchJobs[0];
  const activeJobs = jobs.filter(active);
  const runningJob = activeJobs.find((j) => j.status !== "queued");
  const textJob = jobs.find((j) => j.id === textJobId && HISTORICAL_NAMES[j.payload.model]);
  const waitingText = textJob && active(textJob);
  const selectedPresets = builder.selected
    .map((id) => presets.find((p) => p.id === id))
    .filter(Boolean);
  function reuseImage(img, asReference = false) {
    const source = batchJobs.find((j) => j.images.some((i) => i.id === img.id));
    if (!source) return;
    const payload = { ...source.payload, seed: img.seed };
    if (asReference) payload.references = [{ assetId: img.id, mode: "img2img", strength: 0.6 }];
    setBuilder(fromSnapshot(payload));
    setRecipeId(null);
    setLightbox(null);
    startEditing();
    setNotice(
      asReference
        ? t("Image set as the initial reference.")
        : t("Settings restored with this image’s seed."),
    );
  }

  if (!loaded)
    return (
      <div className="startup">
        <Aperture size={28} />
        <h1>FRAME</h1>
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button onClick={load}>{t("Try again")}</button>
          </>
        ) : (
          <p>
            <LoaderCircle className="spin" size={16} /> {t("Opening studio…")}
          </p>
        )}
      </div>
    );
  return (
    <div className={"studio product-studio view-" + view}>
      <aside className="sidebar">
        <div className="brand">
          <Aperture size={30} strokeWidth={1.8} />
          FRAME
        </div>
        <nav aria-label={t("Studio")}>
          {pages().map(([id, Icon, label]) => (
            <button
              key={id}
              aria-current={view === id ? "page" : undefined}
              onClick={() => navigate(id)}
            >
              <Icon size={18} />
              {label}
            </button>
          ))}
          <button className="open-settings" aria-label={t("Settings")} aria-haspopup="dialog" onClick={() => setSettings(caps.settings)}
            disabled={!caps.settings}>
            <SettingsIcon size={18} /> <span>{t("Settings")}</span>
          </button>
        </nav>
        {view !== "chat" && recipes.length > 0 && (
          <div className="sidebar-recipes">
            <h2>{t("Saved recipes")}</h2>
            {recipes.slice(0, 6).map((r) => {
              const thumb = batchJobs.find((j) => j.payload.name === r.name && j.images.length)
                ?.images[0]?.id;
              return (
                <button
                  key={r.id}
                  aria-pressed={recipeId === r.id}
                  onClick={() => loadRecipe(r)}
                  title={imageName(r.name)}
                >
                  {thumb ? <img src={imageUrl(thumb)} alt="" /> : <Bookmark size={16} />}
                  <span>{imageName(r.name)}</span>
                </button>
              );
            })}
          </div>
        )}
        <div className="local-status">
          <span className={caps.connected ? "online" : "offline"}>
            {caps.connected ? <Check size={16} /> : <X size={16} />}
            {caps.connected ? t("Engine connected") : t("Engine offline")}
          </span>
          <a
            href={"http://127.0.0.1:" + (caps.settings?.comfyPort ?? 8188)}
            target="_blank"
            rel="noreferrer"
            aria-label={t("Open ComfyUI in a new tab")}
          >
            ComfyUI <ArrowUpRight size={14} />
          </a>
        </div>
      </aside>
      <main className={"workspace workspace-" + view}>
        <header className="page-top">
          <h1>{pages().find(([id]) => id === view)?.[2]}</h1>
          <span className="draft-status" role="status">
            <HardDrive size={16} />
            {t(draftStatus || "Local studio")}
          </span>
        </header>
        {activeJobs.length > 0 &&
          !(view === "chat" && activeJobs.length === 1 && activeJobs[0].kind === "chat" && activeJobs[0].payload.conversationId === chatId) &&
          !(view === "builder" && activeJobs.length === 1 && selectedJob?.id === activeJobs[0].id) && (
            <details className="queue-indicator">
              <summary>
                <LoaderCircle size={15} className="spin" /> {activeJobs.length}{" "}
                {activeJobs.length === 1 ? t("active task") : t("active tasks")} ·{" "}
                {activeJobs.filter((j) => j.status === "queued").length} {t("queued ·")}{" "}
                {runningJob?.kind === "chat" ? chatStatus(runningJob) : phaseName(runningJob?.progress?.phase)}
              </summary>
              <div className="queue-list">
                {activeJobs.map((j) => (
                  <div className="row between" key={j.id}>
                    <span>
                      {j.kind === "batch" ? j.payload.name || t("Images") : j.kind === "chat" ? j.title : t("Local assistant")} ·{" "}
                      {j.status === "queued"
                        ? `${t("Queue position ")}${
                            jobs
                              .filter((x) => x.status === "queued")
                              .slice()
                              .sort((a, b) => a.created - b.created)
                              .findIndex((x) => x.id === j.id) + 1
                          }`
                        : j.status === "stopping"
                          ? t("Stopping after this step")
                          : j.kind === "chat" ? chatStatus(j) : phaseName(j.progress?.phase)}
                    </span>
                    <div className="row">
                      {j.kind === "chat" && (
                        <button onClick={() => {
                          setChatId(j.payload.conversationId);
                          navigate("chat");
                        }}>{t("View chat")}</button>
                      )}
                      {j.kind === "batch" && (
                        <button
                          onClick={() => {
                            setJobId(j.id);
                            navigate("gallery");
                          }}
                        >
                          {t("View batch")}
                        </button>
                      )}
                      <button onClick={() => stop(j)} disabled={j.status === "stopping"}>
                        {j.status === "queued" ? t("Cancel") : t("Stop after this step")}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </details>
          )}
        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button onClick={() => setError("")} aria-label={t("Dismiss error")}>
              <X size={16} />
            </button>
          </div>
        )}
        {!caps.connected && (
          <div className="notice-banner">
            {t("ComfyUI is offline. Check the port in Settings or start ComfyUI.")}
          </div>
        )}
        {view !== "chat" && libraryError && (
          <div className="error-banner" role="alert">
            {libraryError}
          </div>
        )}
        {view === "builder" && (
          <Composer
            key={revision}
            focusPrompt={revision}
            {...{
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
            }}
          />
        )}
        <Conversations
          visible={view === "chat"}
          {...{ chats, chatId, setChatId, updateChat, caps, active, stop,
            setNotice, protect, trapDialogTab }}
        />
        {view === "library" ? (
          <Library
            setView={navigate}
            {...{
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
            }}
          />
        ) : view !== "chat" && (
          <Results
            setView={navigate}
            {...{
              view,
              batchJobs,
              selectedJob,
              setRunJobId,
              setJobId,
              presets,
              compare,
              setCompare,
              compareMode,
              setCompareMode,
              onlyFavorites,
              setOnlyFavorites,
              favorites,
              favorite,
              setLightbox,
              reuseImage,
              executionRegion,
              stop,
              removeHistory,
              statusName,
              phaseName,
              active,
              refNames,
              onReuseBatch,
              trapDialogTab,
            }}
          />
        )}
        <div className="toast" role="status">
          {notice}
        </div>
      </main>
      {settings && <StudioSettings initial={settings} changeLanguage={changeLanguage}
        onSaved={onSaved} close={() => setSettings(null)} active={activeJobs.length > 0} />}
      <PresetPicker {...{ presetDialog, trapDialogTab, presets, builder, togglePreset }} />
      <dialog
        ref={dialog}
        onKeyDown={trapDialogTab}
        className="lightbox"
        aria-label={t("Image preview")}
        onCancel={() => setLightbox(null)}
        onClick={(e) => {
          if (e.target === dialog.current) setLightbox(null);
        }}
      >
        {lightbox && (
          <>
            <div className="row between">
              <h2>Seed {lightbox.seed}</h2>
              <button autoFocus onClick={() => setLightbox(null)} aria-label={t("Close image")}>
                <X size={18} />
              </button>
            </div>
            <img
              className={lightbox.exportFilter === "nearest" ? "pixel-image" : ""}
              src={imageUrl(lightbox.id, false)}
              alt={`${t("Original image, seed ")}${lightbox.seed}`}
            />
            <div className="lightbox-actions">
              <button
                aria-pressed={favorites.includes(lightbox.id)}
                onClick={() => favorite(lightbox.id)}
              >
                <Heart size={16} />
                {t("Favorite")}
              </button>
              <button onClick={() => reuseImage(lightbox)}>{t("Reuse settings")}</button>
              <button onClick={() => reuseImage(lightbox, true)}>{t("Use as reference")}</button>
              <FormatSelect formats={caps.exportFormats} value={downloadFormat}
                onChange={setDownloadFormat} />
              <a className="download-link" {...downloadProps(lightbox, downloadFormat)}>
                <Download size={16} />
                {t("Download")} {exportType(downloadFormat).label}
              </a>
            </div>
            <p className="download-hint">{exportType(downloadFormat).hint}</p>
          </>
        )}
      </dialog>
    </div>
  );
}
createRoot(document.getElementById("root")).render(<App />);
