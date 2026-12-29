import { t, locale, textModelName } from "./i18n.js";
import React, { useEffect, useRef, useState } from "react";
import {
  ArrowUp, Copy, LoaderCircle, MessageSquare, Plus, Square, Trash2,
} from "lucide-react";
import { api } from "./api.js";
import { ChatStats, chatStatus } from "./ChatStats.jsx";
import "./conversations.css";

const idOf = (job) => job.payload.conversationId;
const timestamp = () => new Intl.DateTimeFormat(locale(), {
  day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit",
});

function Reply({ turn, copy }) {
  return (
    <div className="chat-reply">
      <strong>{textModelName(turn.textModel)}</strong>
      <p>{turn.result}</p>
      <div className="row">
        <button className="quiet" onClick={() => copy(turn.result)}>
          <Copy size={14} /> {t("Copy")}
        </button>
      </div>
    </div>
  );
}

export function Conversations({
  visible, chats, chatId, setChatId, updateChat,
  caps, active, stop, setNotice, protect, trapDialogTab,
}) {
  const [transcript, setTranscript] = useState(null);
  const [drafts, setDrafts] = useState({});
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [retry, setRetry] = useState(0);
  const dialog = useRef(null), input = useRef(null), log = useRef(null);
  const pinned = useRef(true);
  const selected = chats.find((j) => idOf(j) === chatId);
  const id = selected ? chatId : null;
  const key = id ?? "new";
  const message = drafts[key] ?? "";
  const waiting = selected && active(selected);
  const turns = id && transcript?.id === id ? transcript.turns : null;
  const ready = caps.connected && caps.chatModel;

  useEffect(() => {
    if (!visible || !id) return;
    let disposed = false;
    api("conversations/" + id)
      .then((items) => {
        if (!disposed) setTranscript({ id, turns: items });
      })
      .catch((e) => {
        if (!disposed) setTranscript({ id, error: e.message });
      });
    return () => { disposed = true; };
  }, [visible, id, selected?.id, selected?.status, retry]);

  useEffect(() => {
    const area = log.current;
    if (!area) return;
    area.scrollTop = area.scrollHeight;
    pinned.current = true;
    const observer = new ResizeObserver(() => {
      if (pinned.current) area.scrollTop = area.scrollHeight;
    });
    observer.observe(area);
    return () => observer.disconnect();
  }, [visible, id, turns?.length, turns?.at(-1)?.status]);

  useEffect(() => {
    if (removing) dialog.current?.showModal();
  }, [removing]);

  if (!visible) return null;

  function edit(text) {
    setDrafts((all) => ({ ...all, [key]: text }));
  }
  function forget(k) {
    setDrafts((all) => {
      const next = { ...all };
      delete next[k];
      return next;
    });
  }
  function fill(text) {
    edit(text);
    input.current?.focus();
  }
  function select(next) {
    setChatId(next);
    input.current?.focus();
  }
  async function send(event) {
    event.preventDefault();
    if (!ready || busy || waiting || !message.trim() || message.length > 3000) return;
    setBusy(true);
    const job = await protect(() => api("run/chat", "POST", {
      conversationId: id, prompt: message.trim(),
    }));
    if (job) {
      job.title = selected?.title || job.payload.prompt.slice(0, 80);
      updateChat(idOf(job), job);
      forget(key);
      setChatId(idOf(job));
    }
    setBusy(false);
    input.current?.focus();
  }
  async function remove() {
    const removedId = idOf(removing);
    setBusy(true);
    const result = await protect(() => api("conversations/" + removedId, "DELETE"));
    if (result) {
      updateChat(removedId, null);
      forget(removedId);
      if (removedId === id) {
        const next = chats.find((j) => idOf(j) !== removedId);
        setChatId(next ? idOf(next) : null);
        setTranscript(null);
      }
      setNotice(t("Chat deleted."));
    }
    setBusy(false);
    dialog.current?.close();
  }
  async function copy(text) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice(t("Text copied."));
    } catch {
      setNotice(t("Select the text and press Ctrl+C to copy."));
    }
  }

  return (
    <div className="chat-layout">
      <section className="chat-list" aria-label={t("Saved chats")}>
        <button className="new-chat" disabled={busy} onClick={() => select(null)}>
          <Plus size={17} /> {t("New chat")}
        </button>
        {chats.length > 0 && (
          <div className="chat-switch">
            <select aria-label={t("Open chat")} value={id || ""} disabled={busy}
              onChange={(event) => select(event.target.value || null)}>
              {!id && <option value="">{t("Saved chats")}</option>}
              {chats.map((job) => (
                <option key={idOf(job)} value={idOf(job)}>{job.title} · {timestamp().format(job.created * 1000)}</option>
              ))}
            </select>
            {selected && (
              <button className="quiet" disabled={busy || waiting}
                aria-label={t("Delete chat ") + selected.title}
                onClick={() => setRemoving(selected)}><Trash2 size={16} /></button>
            )}
          </div>
        )}
        <div className="chat-items">
          {!chats.length && <p>{t("Your chats will appear here after you send a message.")}</p>}
          {chats.map((job) => (
            <div className="chat-item" key={idOf(job)}>
              <button
                title={job.title} disabled={busy}
                aria-current={id === idOf(job) ? "true" : undefined}
                onClick={() => select(idOf(job))}
              >
                {active(job) ? <LoaderCircle className="spin" size={16} /> : <MessageSquare size={16} />}
                <span><b>{job.title}</b><small>{timestamp().format(job.created * 1000)}</small></span>
              </button>
              <button
                className="quiet" disabled={busy || active(job)}
                title={active(job) ? t("Wait for the reply before deleting") : t("Delete chat")}
                aria-label={t("Delete chat ") + job.title}
                onClick={() => setRemoving(job)}
              ><Trash2 size={15} /></button>
            </div>
          ))}
        </div>
      </section>
      <section className="chat-thread" aria-label={t("Chat with the local model")}>
        <div ref={log} className="chat-log" role="log" aria-label={t("Messages")}
          onScroll={({ currentTarget: area }) => {
            pinned.current = area.scrollHeight - area.clientHeight - area.scrollTop < 12;
          }}>
          {!id ? (
            <div className="chat-welcome">
              <MessageSquare size={30} />
              <h2>{textModelName(caps.settings?.textModel)}</h2>
              <p>{t("What would you like to talk about?")}</p>
            </div>
          ) : !turns ? (
            transcript?.id === id && transcript.error ? (
              <div role="alert">{transcript.error} <button onClick={() => setRetry(retry + 1)}>{t("Try again")}</button></div>
            ) : <p>{t("Loading messages…")}</p>
          ) : turns.map((turn) => (
            <article key={turn.id}>
              <p className="chat-question"><span className="sr-only">{t("You")}</span>{turn.payload.prompt}</p>
              {turn.status === "completed" ? (
                <Reply {...{ turn, copy }} />
              ) : active(turn) ? (
                <div className="row muted">
                  <LoaderCircle className="spin" size={16} />
                  {chatStatus(selected?.id === turn.id ? selected : turn)}…
                  <button className="quiet" disabled={turn.status === "stopping"} onClick={() => stop(turn)}>
                    <Square size={12} /> {t("Cancel")}
                  </button>
                </div>
              ) : (
                <div className="row muted">
                  {turn.status === "cancelled" ? t("Message cancelled.") : turn.status === "interrupted" ? t("Reply interrupted.") : t(turn.error) || t("Could not generate a reply.")}
                  <button disabled={!!message || busy} onClick={() => fill(turn.payload.prompt)}>{t("Review message")}</button>
                </div>
              )}
            </article>
          ))}
        </div>
        <form onSubmit={send} className="chat-compose">
          <textarea
            ref={input} rows={2} readOnly={busy} maxLength={3000}
            aria-label={t("Message for the local model")}
            placeholder={t("Write a message…")} value={message}
            onChange={(e) => edit(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form.requestSubmit();
              }
            }}
          />
          <div className="row">
            <small>{!ready ? t("Text model unavailable") : message.length > 2600
              ? message.length + " / 3000" : t("Shift+Enter for a new line")}</small>
            <button className="primary" disabled={!ready || busy || waiting || !message.trim() || message.length > 3000}>
              <ArrowUp size={17} /> {t("Send")}
            </button>
          </div>
        </form>
      </section>
      <ChatStats model={caps.settings?.textModel} key={selected?.id ?? "new"} latest={selected} turns={turns} active={active} />
      <dialog ref={dialog} className="chat-confirm" aria-labelledby="chat-confirm-title"
        onKeyDown={trapDialogTab} onClose={() => setRemoving(null)}>
        <h2 id="chat-confirm-title">{t("Delete chat?")}</h2>
        <p>{t("All messages in “")}{removing?.title}{t("” will be deleted. This cannot be undone.")}</p>
        <div className="row">
          <button onClick={() => dialog.current.close()} disabled={busy}>{t("Cancel")}</button>
          <button onClick={remove} disabled={busy}>{t("Delete chat")}</button>
        </div>
      </dialog>
    </div>
  );
}
