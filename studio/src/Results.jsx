import { t, locale, imageName, presetName } from "./i18n.js";
import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Columns2,
  Download,
  Grid2X2,
  Heart,
  ImagePlus,
  Images,
  Info,
  LoaderCircle,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import { imageUrl, downloadProps } from "./api.js";
import { HISTORICAL_NAMES, exportType } from "./prompt.js";
import "./results.css";
import { LoraSummary } from "./Loras.jsx";

const modelName = (p) => HISTORICAL_NAMES[p.model] || p.model;
const dimensions = (p) => `${p.outputWidth ?? p.width} × ${p.outputHeight ?? p.height} px`;
const dateLabel = (job) =>
  new Date(job.created * 1000).toLocaleString(locale(), {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

function BatchStrip({ jobs, selectedId, select, statusName }) {
  const current = useRef(null);
  useEffect(() => {
    const button = current.current;
    if (!button) return;
    const strip = button.parentElement;
    const left = button.offsetLeft;
    if (left < strip.scrollLeft) strip.scrollLeft = left;
    else if (left + button.offsetWidth > strip.scrollLeft + strip.clientWidth)
      strip.scrollLeft = left + button.offsetWidth - strip.clientWidth;
  }, [selectedId]);

  return (
    <div className="history-list" role="group" aria-label={t("Previous batches")}>
      {jobs.map((job) => (
        <button
          key={job.id}
          ref={selectedId === job.id ? current : null}
          aria-pressed={selectedId === job.id}
          onClick={() => select(job)}
        >
          {job.images[0] ? (
            <img src={imageUrl(job.images[0].id)} alt="" loading="lazy" />
          ) : (
            <Images size={24} />
          )}
          <span>
            <strong title={imageName(job.payload.name)}>{imageName(job.payload.name) || t("Untitled")}</strong>
            <small>{dateLabel(job)}</small>
            <small>
              {statusName(job.status)} · {job.images.length}/{job.payload.qty}
            </small>
          </span>
        </button>
      ))}
    </div>
  );
}

function BatchDetails({ job, presets, refNames, onReuseBatch, trapDialogTab }) {
  const panel = useRef(null);
  const p = job.payload;
  const pieces = (p.presetIds || [])
    .map((id) => presetName(presets.find((item) => item.id === id)))
    .filter(Boolean);
  const facts = [
    [t("Model"), modelName(p)],
    ...Object.values(p.modelFiles || {}).map(file => [t("Model file"), file]),
    [t("Images"), `${job.images.length}${t(" of ")}${p.qty}`],
    [t("Generation"), `${p.width} × ${p.height} px`],
    [`${t("File ")}${exportType(p.exportFormat).label}`, dimensions(p)],
    [t("Starting seed"), p.seed],
    [t("Sampling"), `${p.steps}${t(" steps")}`],
    p.model === "flux" ? ["Guidance", p.guidance] : ["CFG", p.cfg],
  ];
  if (p.pixelLora) facts.push(["LoRA", `${p.pixelLora} · ${p.loraStrength ?? 1}`]);
  return (
    <>
      <button aria-haspopup="dialog" onClick={() => panel.current.showModal()}>
        <Info size={16} /> {t("Batch details")}
      </button>
      <dialog
        ref={panel}
        className="batch-details"
        aria-labelledby="batch-details-title"
        onKeyDown={trapDialogTab}
        onClick={(event) => {
          if (event.target === panel.current) panel.current.close();
        }}
      >
        <div>
          <header>
            <h2 id="batch-details-title">{t("Batch settings")}</h2>
            <button
              className="quiet"
              aria-label={t("Close details")}
              onClick={() => panel.current.close()}
            >
              <X size={18} />
            </button>
          </header>
          <div className="batch-details-body" tabIndex={0}>
            <p>
              {imageName(p.name) || t("Untitled")} · {dateLabel(job)}
            </p>
            <dl>
              {facts.map(([label, value], index) => (
                <div key={index}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
            {!!p.loras?.length && <>
              <h3>LoRAs</h3>
              <LoraSummary items={p.loras} />
            </>}
            <h3>{t("Submitted prompt")}</h3>
            <p>{p.prompt}</p>
            {p.negative && p.model !== "flux" && (
              <>
                <h3>{t("Negative prompt")}</h3>
                <p>{p.negative}</p>
              </>
            )}
            {!!pieces.length && (
              <>
                <h3>Presets</h3>
                <p>{pieces.join(", ")}</p>
              </>
            )}
            {!!p.references?.length && (
              <>
                <h3>{t("References used")}</h3>
                {p.references.map((r) => (
                  <div className="batch-reference" key={r.mode}>
                    {r.missing ? <span>{t("Deleted image ·")} </span> : <img src={imageUrl(r.assetId)} alt="" loading="lazy" />}
                    {refNames[r.mode] || r.mode} {t("· Influence")} {Math.round(r.strength * 100)}%
                  </div>
                ))}
              </>
            )}
          </div>
          <footer>
            <button
              className="primary"
              onClick={() => {
                panel.current.close();
                onReuseBatch(job);
              }}
            >
              <RotateCcw size={16} /> {t("Reuse settings")}
            </button>
          </footer>
        </div>
      </dialog>
    </>
  );
}

function RemoveHistory({ job, image, removeHistory, trapDialogTab }) {
  const dialog = useRef(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const count = image ? 1 : job.images.length;
  const title = image ? t("Remove image from history") : t("Remove batch from history");
  async function confirm() {
    setPending(true);
    try {
      await removeHistory(job, image);
      dialog.current?.close();
    } catch (err) {
      setError(err.message);
    } finally {
      setPending(false);
    }
  }
  return (
    <>
      <button
        className="history-remove"
        aria-label={image ? `${title}${t(" with seed ")}${image.seed}` : title}
        title={title}
        aria-haspopup="dialog"
        onClick={() => {
          setError("");
          dialog.current.showModal();
        }}
      >
        <Trash2 size={16} />
        <span>{image ? t("Remove") : t("Remove batch")}</span>
      </button>
      <dialog
        className="history-confirm"
        ref={dialog}
        aria-label={title}
        onKeyDown={trapDialogTab}
        onCancel={event => { if (pending) event.preventDefault(); }}
      >
        <h2>{title}?</h2>
        <p>
          {image
            ? `${t("Only the image with seed ")}${image.seed}${t(" will be removed from this batch.")}`
            : count === 0
              ? t("This empty batch will be removed from history.")
              : count === 1
                ? t("This batch and its image will be removed from history.")
                : `${t("This batch and all ")}${count}${t(" images will be removed from history, including favorites.")}`}
        </p>
        {count > 0 && (
          <p>
            {t("This permanently deletes")} {count === 1
              ? t("the image, thumbnail and ComfyUI original from disk")
              : t("the images, thumbnails and ComfyUI originals from disk")}.
            {" "}{t("Links to these files will be removed from recipes and the draft. Your downloads will be kept.")}
          </p>
        )}
        {error && <p className="error-text" role="alert">{error}</p>}
        <footer>
          <button autoFocus disabled={pending} onClick={() => dialog.current.close()}>{t("Cancel")}</button>
          <button disabled={pending} className="confirm-remove" onClick={confirm}>
            {pending ? t("Removing…") : count ? t("Delete from disk") : t("Remove from history")}
          </button>
        </footer>
      </dialog>
    </>
  );
}

function Output({
  img,
  name,
  liked,
  favorite,
  setLightbox,
  reuseImage,
  canCompare,
  selected,
  pairFull,
  toggleCompare,
  removal,
}) {
  const seed = `seed ${img.seed}`;
  const blocked = pairFull && !selected;
  return (
    <article className="output">
      <button
        className="image-open"
        aria-label={`${t("Enlarge image with ")}${seed}`}
        onClick={() => setLightbox(img)}
      >
        <img
          className={img.exportFilter === "nearest" ? "pixel-image" : ""}
          src={imageUrl(img.id, false)}
          alt={`${name || t("Image")}, ${seed}`}
          loading="lazy"
        />
      </button>
      <div className="output-info">
        <span>Seed {img.seed}</span>
        <div className="output-actions">
          {canCompare && (
            <button
              aria-label={`${t("Compare image with ")}${seed}`}
              aria-pressed={selected}
              disabled={blocked}
              title={
                blocked
                  ? t("Deselect one of the two images before choosing another")
                  : selected
                    ? t("Remove from comparison")
                    : t("Select to compare")
              }
              onClick={toggleCompare}
            >
              {selected ? <Check size={16} /> : <Columns2 size={16} />}
              <span>{t("Compare")}</span>
            </button>
          )}
          <button
            aria-label={`${t("Favorite image with ")}${seed}`}
            aria-pressed={liked}
            title={liked ? t("Remove from favorites") : t("Favorite")}
            onClick={() => favorite(img.id)}
          >
            <Heart size={16} fill={liked ? "currentColor" : "none"} />
            <span>{liked ? t("Favorited") : t("Favorite")}</span>
          </button>
          <button
            aria-label={`${t("Reuse settings with ")}${seed}`}
            title={t("Reuse settings")}
            onClick={() => reuseImage(img)}
          >
            <RotateCcw size={16} />
            <span>{t("Reuse")}</span>
          </button>
          <button
            aria-label={`${t("Use image with ")}${seed}${t(" as reference")}`}
            title={t("Use as reference")}
            onClick={() => reuseImage(img, true)}
          >
            <ImagePlus size={16} />
            <span>{t("Use as reference")}</span>
          </button>
          <a {...downloadProps(img)}>
            <Download size={16} />
            <span>{t("Download")} {exportType(img.exportFormat).label}</span>
          </a>
          {removal}
        </div>
      </div>
    </article>
  );
}

export function Results({
  view,
  setView,
  batchJobs,
  selectedJob: job,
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
}) {
  const history = view === "gallery";
  if (!job)
    return (
      <section className="results-workspace gallery-empty" aria-label={t("Results")}>
        <Images size={36} strokeWidth={1.5} />
        {history ? (
          <>
            <h2>{t("History is empty")}</h2>
            <button className="primary" onClick={() => setView("builder")}>
              {t("Create image")} <ArrowRight size={16} />
            </button>
          </>
        ) : (
          <p>{t("Your images will appear here.")}</p>
        )}
      </section>
    );

  const p = job.payload;
  const running = active(job);
  const filtered = job.images.filter((img) => !onlyFavorites || favorites.includes(img.id));
  const pair = filtered.filter((img) => compare.includes(img.id)).slice(0, 2);
  const comparing = compareMode && pair.length === 2;
  const visible = comparing ? pair : filtered;
  const pending = running && !onlyFavorites && !comparing ? Math.max(0, p.qty - job.images.length) : 0;
  const count = visible.length + pending;
  const select = (next) => {
    (history ? setJobId : setRunJobId)(next.id);
    setOnlyFavorites(false);
    setCompare([]);
    setCompareMode(false);
    if (!history) {
      executionRegion.current?.scrollIntoView({ block: "start" });
      executionRegion.current?.focus({ preventScroll: true });
    }
  };
  const toggleCompare = (img) => {
    const ids = pair.map((item) => item.id);
    setCompare(ids.includes(img.id) ? ids.filter((id) => id !== img.id) : [...ids, img.id]);
    setCompareMode(false);
  };

  return (
    <section className="results-workspace" aria-label={t("Results and batches")}>
      {history && batchJobs.length > 1 && (
        <BatchStrip jobs={batchJobs} selectedId={job.id} select={select} statusName={statusName} />
      )}
      <div
        className="batch-heading"
        ref={executionRegion}
        tabIndex={-1}
        aria-label={t("Generation progress")}
      >
        <div>
          <h2>{p.name && !["New image", "Nova imagem"].includes(p.name) ? p.name : t("Result")}</h2>
          <p>
            {modelName(p)} · {dimensions(p)} · {job.images.length}/{p.qty} · {statusName(job.status)}
          </p>
        </div>
        <div className="result-toolbar">
          {running && (
            <button onClick={() => stop(job)} disabled={job.status === "stopping"}>
              {job.status === "queued"
                ? t("Cancel batch")
                : job.status === "stopping"
                  ? t("Stopping after this image…")
                  : t("Stop after this image")}
            </button>
          )}
          {pair.length === 1 && filtered.length > 1 && (
            <span role="status" className="muted">
              {t("Select one more image to compare")}
            </span>
          )}
          {pair.length === 2 && (
            <button onClick={() => setCompareMode(!comparing)} className="primary">
              {comparing ? (
                <>
                  <Grid2X2 size={16} /> {t("Back to grid")}
                </>
              ) : (
                <>
                  <Columns2 size={16} /> {t("Compare 2 images")}
                </>
              )}
            </button>
          )}
          {(job.images.length > 1 || onlyFavorites) && (
            <button
              aria-pressed={onlyFavorites}
              onClick={() => {
                setOnlyFavorites(!onlyFavorites);
                setCompare([]);
                setCompareMode(false);
              }}
            >
              <Heart size={16} /> {t("Favorites only")}
            </button>
          )}
          <BatchDetails key={job.id} {...{ job, presets, refNames, onReuseBatch, trapDialogTab }} />
          {history && !running && (
            <RemoveHistory key={`remove-${job.id}`} {...{ job, removeHistory, trapDialogTab }} />
          )}
        </div>
      </div>

      {running && (
        <div className="generation-progress" role="status">
          <LoaderCircle size={16} className="spin" />
          {job.status === "queued"
            ? t("Waiting in the local queue")
            : `${t("Image ")}${job.current || 1}${t(" of ")}${p.qty} · ${phaseName(job.progress?.phase)}`}
          {job.progress?.max > 1 && (
            <>
              <progress
                value={job.progress.value}
                max={job.progress.max}
                aria-label={t("Current step progress")}
              />
              {job.progress.value}/{job.progress.max} {t("steps")}
            </>
          )}
        </div>
      )}
      {job.error && (
        <div className="error-banner" role="alert">
          <span>
            {t(job.error)}
            {job.images.length > 0 && (
              <>
                <br />
                {t("Completed images were kept.")}
              </>
            )}
          </span>
          <button onClick={() => onReuseBatch(job)}>{t("Prepare retry")}</button>
        </div>
      )}

      {!!count && (
        <div className={`image-grid${comparing ? " comparison" : ""}`} data-count={count}>
          {visible.map((img) => (
            <Output
              key={img.id}
              {...{ img, favorite, setLightbox, reuseImage }}
              name={imageName(p.name)}
              liked={favorites.includes(img.id)}
              canCompare={filtered.length > 1}
              selected={pair.includes(img)}
              pairFull={pair.length === 2}
              toggleCompare={() => toggleCompare(img)}
              removal={history && !running && job.images.length > 1 && (
                <RemoveHistory image={img} {...{ job, removeHistory, trapDialogTab }} />
              )}
            />
          ))}
          {Array.from({ length: pending }, (_, i) => (
            <article className="pending-output" key={i}>
              {i === 0 && job.status !== "queued" ? (
                <>
                  <LoaderCircle size={28} className="spin" />
                  <strong>{phaseName(job.progress?.phase)}</strong>
                  {job.images.length === 0 && <p>{t("Loading the model can take a few minutes.")}</p>}
                </>
              ) : (
                <>
                  <Images size={28} />
                  <strong>{t("Queued")}</strong>
                </>
              )}
              <span>
                {t("Image")} {job.images.length + i + 1} {t("of")} {p.qty}
              </span>
            </article>
          ))}
        </div>
      )}
      {!count && onlyFavorites && (
        <div className="result-empty">
          {t("No favorites in this batch.")}
          <button onClick={() => setOnlyFavorites(false)}>{t("Show all")}</button>
        </div>
      )}
      {!count && !onlyFavorites && !job.error && (
        <p className="result-empty">{t("This batch produced no images.")}</p>
      )}

      {!history && batchJobs.length > 1 && (
        <section className="recent-batches" aria-label={t("Other batches")}>
          <div className="row between">
            <h2>{t("Other batches")}</h2>
            <button
              className="quiet"
              onClick={() => {
                setJobId(job.id);
                setView("gallery");
                window.scrollTo(0, 0);
              }}
            >
              {t("View history")} <ArrowRight size={16} />
            </button>
          </div>
          <BatchStrip
            jobs={batchJobs.filter((other) => other.id !== job.id).slice(0, 4)}
            select={select}
            statusName={statusName}
          />
        </section>
      )}
    </section>
  );
}
