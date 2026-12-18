import { useRef, useState } from "react";
import {
  ChatBubbleIcon,
  ClaudeSparkIcon,
  CloseIcon,
  DocumentIcon,
  PlusIcon,
  SidebarToggleIcon,
} from "./Icons";

function formatSize(bytes) {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function Sidebar({
  isOpen,
  onClose,
  sessions,
  activeSessionId,
  onSelectSession,
  onNewChat,
  onDeleteSession,
  documents,
  selectedSources,
  onToggleSource,
  onClearScope,
  onUploadFiles,
  onDeleteDocument,
  uploading,
  busy,
  docsError,
  backendOnline,
  totalPieces,
}) {
  const [dragActive, setDragActive] = useState(false);
  const [confirmDeleteDoc, setConfirmDeleteDoc] = useState(null);
  const fileInputRef = useRef(null);

  function handleDrop(e) {
    e.preventDefault();
    setDragActive(false);
    if (uploading || busy) return;
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) {
      onUploadFiles(files);
    }
  }

  function handleFileChange(e) {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      onUploadFiles(files);
    }
    e.target.value = "";
  }

  return (
    <>
      {isOpen && <div className="sidebar-backdrop" onClick={onClose} aria-hidden="true" />}
      <aside className={`sidebar ${isOpen ? "open" : "collapsed"}`} aria-label="Workspace sidebar">
        <div className="sidebar-header">
          <div className="sidebar-brand">
            <span className="sidebar-brand-mark">
              <ClaudeSparkIcon size={17} />
            </span>
            <span className="sidebar-brand-name">Ask My Notes</span>
          </div>
          <button
            type="button"
            className="sidebar-icon-btn"
            onClick={onClose}
            aria-label="Collapse sidebar"
            title="Close sidebar"
          >
            <SidebarToggleIcon size={17} />
          </button>
        </div>

        <div className="sidebar-primary-action">
          <button
            type="button"
            className="new-chat-row-btn"
            onClick={onNewChat}
            disabled={busy}
          >
            <span className="new-chat-badge">
              <PlusIcon size={14} />
            </span>
            <span>New chat</span>
          </button>
        </div>

        <div className="sidebar-scroll">
          {/* Recents */}
          <section className="sidebar-section">
            <div className="sidebar-section-label">
              <span>Recents</span>
            </div>

            <div className="session-list">
              {sessions.map((session) => {
                const isActive = session.id === activeSessionId;
                return (
                  <div
                    key={session.id}
                    className={`session-row ${isActive ? "active" : ""}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectSession(session.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        onSelectSession(session.id);
                      }
                    }}
                  >
                    <span className="session-icon">
                      <ChatBubbleIcon size={14} />
                    </span>
                    <span className="session-title">{session.title || "New chat"}</span>
                    {sessions.length > 1 && (
                      <button
                        type="button"
                        className="row-action-btn"
                        aria-label={`Delete conversation ${session.title}`}
                        title="Delete chat"
                        disabled={busy && isActive}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteSession(session.id);
                        }}
                      >
                        <CloseIcon size={13} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Notes library */}
          <section
            className={`sidebar-section notes-section ${dragActive ? "drag-active" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={handleDrop}
          >
            <div className="sidebar-section-label">
              <span>Notes ({documents.length})</span>
              <div className="sidebar-label-actions">
                {selectedSources.length > 0 && (
                  <button type="button" className="text-link-btn" onClick={onClearScope}>
                    All
                  </button>
                )}
                <button
                  type="button"
                  className="text-link-btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading || busy}
                >
                  {uploading ? "Adding..." : "+ Add PDF"}
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,application/pdf"
                multiple
                onChange={handleFileChange}
                disabled={uploading || busy}
                style={{ display: "none" }}
              />
            </div>

            {docsError && <div className="sidebar-alert">{docsError}</div>}

            <div className="doc-list">
              {documents.length === 0 ? (
                <button
                  type="button"
                  className="empty-docs-btn"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={uploading || busy}
                >
                  Drop or upload a PDF to begin
                </button>
              ) : (
                documents.map((doc) => {
                  const checked = selectedSources.includes(doc.source);
                  const isConfirming = confirmDeleteDoc === doc.source;
                  return (
                    <div key={doc.source} className={`doc-row ${checked ? "scoped" : ""}`}>
                      <label className="doc-check-label" title="Toggle to focus chat on this note">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleSource(doc.source)}
                        />
                        <span className="doc-icon">
                          <DocumentIcon size={14} />
                        </span>
                        <span className="doc-info">
                          <span className="doc-name">{doc.source}</span>
                          <span className="doc-stats">
                            {doc.pages}p · {doc.pieces} chunks
                            {doc.size_bytes ? ` · ${formatSize(doc.size_bytes)}` : ""}
                          </span>
                        </span>
                      </label>

                      {isConfirming ? (
                        <div className="doc-confirm">
                          <button
                            type="button"
                            className="confirm-del-btn"
                            disabled={busy || uploading}
                            onClick={() => {
                              setConfirmDeleteDoc(null);
                              onDeleteDocument(doc.source);
                            }}
                          >
                            Remove
                          </button>
                          <button
                            type="button"
                            className="cancel-del-btn"
                            onClick={() => setConfirmDeleteDoc(null)}
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="row-action-btn"
                          aria-label={`Remove ${doc.source}`}
                          title="Remove PDF"
                          disabled={busy || uploading}
                          onClick={() => setConfirmDeleteDoc(doc.source)}
                        >
                          <CloseIcon size={13} />
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </div>

        <div className="sidebar-footer">
          <span className={`footer-status-dot ${backendOnline ? "online" : "offline"}`} />
          <span className="footer-status-text">
            {backendOnline
              ? `${totalPieces} indexed chunks · Local ChromaDB`
              : "Backend server offline"}
          </span>
        </div>
      </aside>
    </>
  );
}
