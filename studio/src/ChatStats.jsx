import { t, locale, textModelName } from "./i18n.js";
import React, { useEffect, useState } from "react";
import { Activity, Check, ChevronDown, LoaderCircle } from "lucide-react";

const stages = {
  get queue() { return [t("Local queue"), t("In the local queue")]; },
  get dispatch() { return ["ComfyUI", t("Waiting for ComfyUI")]; },
  get load() { return [t("GPU setup"), t("Preparing the model")]; },
  get history() { return [t("History"), t("Retrieving history")]; },
  get context() { return [t("Message"), t("Preparing the message")]; },
  get input() { return [t("Chat input"), t("Reading the chat")]; },
  get reasoning() { return [t("Reasoning"), t("Thinking")]; },
  get generate() { return [t("Text generation"), t("Generating text")]; },
  get release() { return [t("Memory release"), t("Freeing memory")]; },
  get finalize() { return [t("Finalization"), t("Finishing the reply")]; },
};

export function chatStatus(job) {
  const label = {
    queued: t("In the local queue"), stopping: t("Stopping"), cancelled: t("Cancelled"),
    completed: t("Completed"), failed: t("Failed"), interrupted: t("Interrupted"),
  }[job.status];
  return label || stages[job.stats?.stages.at(-1)?.name]?.[1] || t("Preparing");
}

const rate = () => new Intl.NumberFormat(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const count = (n) => n == null ? "—" : n.toLocaleString(locale());
function duration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—";
  if (seconds < 0.1) return t("< 0.1 s");
  if (seconds < 60) return seconds.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " s";
  return Math.floor(seconds / 60) + " min " + String(Math.floor(seconds % 60)).padStart(2, "0") + " s";
}

export function ChatStats({ latest, turns, active, model }) {
  const [selected, setSelected] = useState("");
  const [expanded, setExpanded] = useState(false);
  const [now, setNow] = useState(() => Date.now() / 1000);
  const previous = turns?.filter((turn) => turn.id !== latest?.id) ?? [];
  const job = previous.find((turn) => turn.id === selected) || latest;
  const running = job && active(job);
  useEffect(() => {
    if (!running) return;
    setNow(Date.now() / 1000);
    const clock = setInterval(() => setNow(Date.now() / 1000), 500);
    return () => clearInterval(clock);
  }, [running, job?.id]);

  const stats = job?.stats;
  const steps = stats?.stages || [];
  const end = running ? now : job?.finished;
  const speed = stats?.tokensPerSecond;
  const first = steps.find((step) => ["reasoning", "generate"].includes(step.name));
  const title = job ? chatStatus(job) : t("Performance");
  return (
    <aside className="chat-stats" aria-label={t("Model performance")}>
      <h2><Activity size={18} /> {t("Performance")}</h2>
      <button className="stats-toggle" aria-expanded={expanded} aria-controls="stats-details"
        onClick={() => setExpanded(!expanded)} aria-label={t("Model performance")}>
        <Activity size={16} /> {title}
        {speed != null && <span>{rate().format(speed)} tokens/s</span>}
        <ChevronDown size={16} />
      </button>
      <div id="stats-details" className="stats-details">
        {previous.length > 0 && (
          <select aria-label={t("Reply statistics")} value={job === latest ? "" : selected}
            onChange={(e) => setSelected(e.target.value)}>
            <option value="">{t("Latest reply")}</option>
            {previous.map((turn, index) => (
              <option key={turn.id} value={turn.id}>
                {index + 1} · {turn.payload.prompt.slice(0, 48)}
              </option>
            )).reverse()}
          </select>
        )}
        <p className="stats-model">{textModelName(job ? job.textModel : model)}</p>
        {!job ? (
          <p className="muted">{t("Send a message to see generation stages and speed.")}</p>
        ) : (
          <>
            <div className={"stats-status " + job.status} role="status">
              {running && <LoaderCircle className="spin" size={15} />}
              {job.status === "completed" && <Check size={16} />}
              {title}
            </div>
            <div className="stats-speed" title={t("Average sampling speed during reasoning and text generation")}>
              <strong>{speed == null ? "—" : rate().format(speed)}</strong> tokens/s
            </div>
            <dl className="stats-values">
              <div><dt>{t("Total time")}</dt><dd>{duration(end - job.created)}</dd></div>
              <div><dt>{t("Time to generation")}</dt><dd>{duration(first?.start - job.created)}</dd></div>
              <div><dt>{t("Input tokens")}</dt><dd>{count(stats?.inputTokens)}</dd></div>
              <div><dt>{t("Generated tokens")}</dt><dd>{count(stats?.outputTokens)}</dd></div>
            </dl>
            {steps.length ? (
              <>
                <h3>{t("Time by stage")}</h3>
                <ol className="stats-steps">
                  {steps.map(({ name, start }, index) => {
                    const current = running && index === steps.length - 1;
                    const stop = steps[index + 1]?.start ?? end;
                    return (
                      <li key={index} aria-current={current ? "step" : undefined}>
                        <span>{stages[name]?.[0] ?? name}</span>
                        <span>{duration(stop - start)}</span>
                        {current && name === "input" && stats.inputTokens > 0 && stats.processedTokens != null &&
                          <small>{count(stats.processedTokens)} {t("of")} {count(stats.inputTokens)} tokens</small>}
                      </li>
                    );
                  })}
                </ol>
                <small>{t("Average during reasoning and writing.")}</small>
              </>
            ) : <small>{t("No stage data for this reply.")}</small>}
          </>
        )}
      </div>
    </aside>
  );
}
