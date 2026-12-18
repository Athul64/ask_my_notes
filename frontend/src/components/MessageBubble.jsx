import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  CheckIcon,
  ClaudeSparkIcon,
  CloseIcon,
  CopyIcon,
  DocumentIcon,
  PencilIcon,
  RefreshIcon,
} from "./Icons";

export default function MessageBubble({
  message,
  index,
  isLatestBot,
  busy,
  onRegenerate,
  onEditUserMessage,
  onSelectFollowup,
}) {
  const [copied, setCopied] = useState(false);
  const [activeSourceId, setActiveSourceId] = useState(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(message.text || "");

  const isUser = message.role === "user";
  const sources = message.sources || [];
  const activeSource = sources.find((s, idx) => (s.id ?? idx) === activeSourceId);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(message.text || "");
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      // clipboard unavailable
    }
  }

  function submitEdit(e) {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || busy) return;
    setEditing(false);
    onEditUserMessage(index, trimmed);
  }

  if (isUser) {
    return (
      <div className="message-row user">
        {editing ? (
          <form className="edit-message-form" onSubmit={submitEdit}>
            <textarea
              className="edit-message-input"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={2}
              autoFocus
            />
            <div className="edit-message-actions">
              <button
                type="button"
                className="ghost-btn"
                onClick={() => {
                  setEditing(false);
                  setDraft(message.text || "");
                }}
              >
                Cancel
              </button>
              <button type="submit" className="solid-btn" disabled={!draft.trim() || busy}>
                Save & resend
              </button>
            </div>
          </form>
        ) : (
          <div className="user-msg-wrap">
            {!busy && (
              <button
                type="button"
                className="msg-icon-action"
                onClick={() => {
                  setDraft(message.text || "");
                  setEditing(true);
                }}
                title="Edit message"
                aria-label="Edit message"
              >
                <PencilIcon size={13} />
              </button>
            )}
            <div className="msg user">
              <p>{message.text}</p>
            </div>
          </div>
        )}
      </div>
    );
  }

  const waitingFirstToken = message.streaming && !message.text;

  return (
    <div className="message-row bot">
      <div className={`bot-mark ${message.streaming ? "thinking" : ""}`} aria-hidden="true">
        <ClaudeSparkIcon size={18} />
      </div>

      <div className={`msg bot ${message.isError ? "error" : ""}`}>
        {waitingFirstToken ? (
          <div className="thinking-line">
            <span className="thinking-dots">
              <span></span>
              <span></span>
              <span></span>
            </span>
            <span className="thinking-label">Searching notes…</span>
          </div>
        ) : (
          <div className={`markdown-body ${message.streaming ? "streaming" : ""}`}>
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{message.text || ""}</ReactMarkdown>
          </div>
        )}

        {/* Interactive Citations */}
        {sources.length > 0 && (
          <div className="sources-wrap">
            <div className="citation-pills" role="list" aria-label="Note sources">
              {sources.map((src, idx) => {
                const key = src.id ?? idx;
                const isSelected = activeSourceId === key;
                return (
                  <button
                    key={`${src.source}-${src.page}-${key}`}
                    type="button"
                    className={`citation-pill ${isSelected ? "active" : ""}`}
                    onClick={() => setActiveSourceId(isSelected ? null : key)}
                    title="Inspect excerpt from notes"
                  >
                    <DocumentIcon size={12} />
                    <span>{src.source}</span>
                    <span className="citation-page">p.{src.page}</span>
                    {typeof src.relevance === "number" && (
                      <span className="citation-score">{Math.round(src.relevance * 100)}%</span>
                    )}
                  </button>
                );
              })}
            </div>

            {activeSource && (
              <div className="excerpt-drawer">
                <div className="excerpt-header">
                  <strong>
                    {activeSource.source} · Page {activeSource.page}
                  </strong>
                  <button
                    type="button"
                    className="excerpt-close"
                    onClick={() => setActiveSourceId(null)}
                    aria-label="Close excerpt"
                  >
                    <CloseIcon size={14} />
                  </button>
                </div>
                <p className="excerpt-text">{activeSource.excerpt}</p>
              </div>
            )}
          </div>
        )}

        {/* Message actions */}
        {!message.streaming && message.text && (
          <div className="msg-actions">
            <button
              type="button"
              className="icon-text-action"
              onClick={handleCopy}
              title="Copy response"
            >
              {copied ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
              <span>{copied ? "Copied" : "Copy"}</span>
            </button>
            {onRegenerate && (
              <button
                type="button"
                className="icon-text-action"
                onClick={() => onRegenerate(index)}
                disabled={busy}
                title="Retry response"
              >
                <RefreshIcon size={13} />
                <span>Retry</span>
              </button>
            )}
          </div>
        )}

        {/* Follow-up suggestions */}
        {isLatestBot && !message.streaming && message.followups?.length > 0 && (
          <div className="followup-chips">
            {message.followups.map((q) => (
              <button
                key={q}
                type="button"
                className="followup-chip"
                onClick={() => onSelectFollowup(q)}
                disabled={busy}
              >
                {q}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
