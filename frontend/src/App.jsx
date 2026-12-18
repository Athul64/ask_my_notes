import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  deleteDocument,
  fetchDocuments,
  streamAsk,
  uploadPdfFile,
} from "./api";
import "./App.css";
import {
  ArrowUpIcon,
  ClaudeSparkIcon,
  CloseIcon,
  PaperclipIcon,
  PlusIcon,
  SidebarToggleIcon,
  StopIcon,
} from "./components/Icons";
import MessageBubble from "./components/MessageBubble";
import Sidebar from "./components/Sidebar";

const STORAGE_KEY = "ask-my-notes:sessions:v1";

const DEFAULT_SUGGESTIONS = [
  { label: "Summarize my notes", prompt: "Summarize the key concepts in my notes." },
  { label: "Explain a topic", prompt: "Explain the most important topic in detail." },
  { label: "Exam questions", prompt: "Create 5 practice exam questions with brief answers from my notes." },
  { label: "Key definitions", prompt: "List the important terms and definitions from my notes." },
];

function createSession() {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: "New chat",
    updatedAt: Date.now(),
    messages: [],
  };
}

function loadSessions() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [createSession()];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return [createSession()];
    }
    return parsed.map((session) => ({
      ...session,
      messages: (session.messages || []).map((m) => ({ ...m, streaming: false })),
    }));
  } catch {
    return [createSession()];
  }
}

function deriveTitle(messages) {
  const firstUser = messages.find((m) => m.role === "user" && m.text?.trim());
  if (!firstUser) return "New chat";
  const clean = firstUser.text.trim().replace(/\s+/g, " ");
  return clean.length > 40 ? `${clean.slice(0, 40)}…` : clean;
}

export default function App() {
  const [sessions, setSessions] = useState(loadSessions);
  const [activeSessionId, setActiveSessionId] = useState(() => sessions[0]?.id || "");
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth > 900 : true
  );

  const [question, setQuestion] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [chatDragOver, setChatDragOver] = useState(false);

  const [documents, setDocuments] = useState([]);
  const [totalPieces, setTotalPieces] = useState(0);
  const [backendOnline, setBackendOnline] = useState(true);
  const [docsError, setDocsError] = useState("");
  const [selectedSources, setSelectedSources] = useState([]);
  const [toast, setToast] = useState(null);

  const abortRef = useRef(null);
  const chatEndRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || sessions[0],
    [sessions, activeSessionId]
  );
  const messages = useMemo(
    () => activeSession?.messages ?? [],
    [activeSession]
  );

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions));
    } catch {
      // ignore storage quota errors
    }
  }, [sessions]);

  const showToast = useCallback((text, tone = "info") => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(timer);
  }, [toast]);

  const refreshDocuments = useCallback(async () => {
    try {
      const data = await fetchDocuments();
      setDocuments(data.documents || []);
      setTotalPieces(data.total_pieces ?? 0);
      setBackendOnline(true);
      setDocsError("");
    } catch (err) {
      setBackendOnline(false);
      setDocsError(err.message || "Backend unreachable.");
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchDocuments()
      .then((data) => {
        if (cancelled) return;
        setDocuments(data.documents || []);
        setTotalPieces(data.total_pieces ?? 0);
        setBackendOnline(true);
        setDocsError("");
      })
      .catch((err) => {
        if (cancelled) return;
        setBackendOnline(false);
        setDocsError(err.message || "Backend unreachable.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: streaming ? "auto" : "smooth" });
  }, [messages, streaming]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }, [question, messages.length]);

  function updateSessionMessages(sessionId, updater) {
    setSessions((prev) =>
      prev.map((session) => {
        if (session.id !== sessionId) return session;
        const nextMessages = updater(session.messages);
        return {
          ...session,
          title: deriveTitle(nextMessages),
          updatedAt: Date.now(),
          messages: nextMessages,
        };
      })
    );
  }

  async function sendQuestion(rawText, overrideHistoryMessages = null) {
    const trimmed = rawText.trim();
    if (!trimmed || streaming) return;

    const targetSessionId = activeSession.id;
    const priorMessages = overrideHistoryMessages ?? messages;

    const historyPayload = priorMessages
      .filter((m) => !m.isError && m.text?.trim())
      .map((m) => ({
        role: m.role === "user" ? "user" : "assistant",
        content: m.text,
      }));

    const userMsg = { id: `u-${Date.now()}`, role: "user", text: trimmed };
    const botId = `b-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const botPlaceholder = {
      id: botId,
      role: "bot",
      text: "",
      sources: [],
      followups: [],
      streaming: true,
    };

    updateSessionMessages(targetSessionId, () => [
      ...priorMessages,
      userMsg,
      botPlaceholder,
    ]);

    if (overrideHistoryMessages === null) {
      setQuestion("");
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);

    try {
      await streamAsk({
        question: trimmed,
        history: historyPayload,
        sources: selectedSources,
        signal: controller.signal,
        onMeta: (meta) => {
          updateSessionMessages(targetSessionId, (msgs) =>
            msgs.map((m) =>
              m.id === botId ? { ...m, sources: meta.sources || [] } : m
            )
          );
        },
        onToken: (token) => {
          updateSessionMessages(targetSessionId, (msgs) =>
            msgs.map((m) =>
              m.id === botId ? { ...m, text: (m.text || "") + token } : m
            )
          );
        },
        onFollowups: (questions) => {
          updateSessionMessages(targetSessionId, (msgs) =>
            msgs.map((m) =>
              m.id === botId ? { ...m, followups: questions } : m
            )
          );
        },
        onError: (errText) => {
          updateSessionMessages(targetSessionId, (msgs) =>
            msgs.map((m) =>
              m.id === botId
                ? {
                    ...m,
                    text: errText || "Failed to generate an answer.",
                    streaming: false,
                    isError: true,
                  }
                : m
            )
          );
        },
        onDone: () => {
          updateSessionMessages(targetSessionId, (msgs) =>
            msgs.map((m) => (m.id === botId ? { ...m, streaming: false } : m))
          );
        },
      });
      setBackendOnline(true);
    } catch (err) {
      if (err.name === "AbortError") {
        updateSessionMessages(targetSessionId, (msgs) =>
          msgs.map((m) =>
            m.id === botId
              ? {
                  ...m,
                  text: m.text ? m.text : "_Generation stopped._",
                  streaming: false,
                }
              : m
          )
        );
      } else {
        setBackendOnline(false);
        updateSessionMessages(targetSessionId, (msgs) =>
          msgs.map((m) =>
            m.id === botId
              ? {
                  ...m,
                  text: err.message || "Unable to reach the backend server.",
                  streaming: false,
                  isError: true,
                }
              : m
          )
        );
      }
    } finally {
      abortRef.current = null;
      updateSessionMessages(targetSessionId, (msgs) =>
        msgs.map((m) => (m.id === botId ? { ...m, streaming: false } : m))
      );
      setStreaming(false);
      textareaRef.current?.focus();
    }
  }

  function stopStreaming() {
    abortRef.current?.abort();
  }

  function handleRegenerate(botIndex) {
    if (streaming) return;
    const precedingUser = [...messages.slice(0, botIndex)]
      .reverse()
      .find((m) => m.role === "user");
    if (!precedingUser) return;

    const userIndex = messages.lastIndexOf(precedingUser);
    const baseMessages = messages.slice(0, userIndex);
    sendQuestion(precedingUser.text, baseMessages);
  }

  function handleEditUserMessage(userIndex, newText) {
    if (streaming) return;
    const baseMessages = messages.slice(0, userIndex);
    sendQuestion(newText, baseMessages);
  }

  async function handleUploadFiles(files) {
    const pdfs = files.filter(
      (f) => f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf")
    );
    if (pdfs.length === 0) {
      showToast("Please select a valid PDF file.", "error");
      return;
    }

    setUploading(true);
    try {
      let lastMessage = "";
      let warningMsg = "";

      for (const file of pdfs) {
        const res = await uploadPdfFile(file);
        lastMessage = res.message;
        if (res.warning) warningMsg = res.warning;
        if (res.documents) setDocuments(res.documents);
        if (typeof res.total_pieces === "number") setTotalPieces(res.total_pieces);
      }

      setBackendOnline(true);
      if (warningMsg) {
        showToast(warningMsg, "warning");
      } else {
        showToast(
          pdfs.length > 1 ? `Indexed ${pdfs.length} PDF files.` : lastMessage,
          "success"
        );
      }
    } catch (err) {
      showToast(err.message || "PDF upload failed.", "error");
    } finally {
      setUploading(false);
      await refreshDocuments();
      textareaRef.current?.focus();
    }
  }

  async function handleDeleteDocument(filename) {
    try {
      const res = await deleteDocument(filename);
      setDocuments(res.documents || []);
      setTotalPieces(res.total_pieces ?? 0);
      setSelectedSources((prev) => prev.filter((s) => s !== filename));
      showToast(`Removed ${filename} from notes.`, "info");
    } catch (err) {
      showToast(err.message || "Could not remove document.", "error");
    }
  }

  function handleNewChat() {
    if (streaming) return;
    if (activeSession.messages.length === 0) {
      textareaRef.current?.focus();
      return;
    }
    const fresh = createSession();
    setSessions((prev) => [fresh, ...prev]);
    setActiveSessionId(fresh.id);
    setQuestion("");
    if (window.innerWidth <= 900) setSidebarOpen(false);
    setTimeout(() => textareaRef.current?.focus(), 0);
  }

  function handleSelectSession(id) {
    if (streaming) return;
    setActiveSessionId(id);
    if (window.innerWidth <= 900) setSidebarOpen(false);
  }

  function handleDeleteSession(id) {
    if (sessions.length <= 1) return;
    setSessions((prev) => {
      const filtered = prev.filter((s) => s.id !== id);
      if (id === activeSessionId && filtered.length > 0) {
        setActiveSessionId(filtered[0].id);
      }
      return filtered;
    });
  }

  function toggleSource(sourceName) {
    setSelectedSources((prev) =>
      prev.includes(sourceName)
        ? prev.filter((s) => s !== sourceName)
        : [...prev, sourceName]
    );
  }

  function handleKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      sendQuestion(question);
    }
  }

  const latestBotIndex = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      if (messages[i].role === "bot") return i;
    }
    return -1;
  }, [messages]);

  const isEmptyChat = messages.length === 0;

  const composerElement = (
    <div className="composer-shell">
      <div className="composer-card">
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,application/pdf"
          multiple
          onChange={(e) => {
            const files = Array.from(e.target.files || []);
            if (files.length > 0) handleUploadFiles(files);
            e.target.value = "";
          }}
          disabled={uploading || streaming}
          style={{ display: "none" }}
        />

        <textarea
          ref={textareaRef}
          rows={isEmptyChat ? 2 : 1}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            uploading
              ? "Indexing PDF into notes..."
              : documents.length === 0
                ? "Upload a PDF note to get started..."
                : "Ask anything about your notes..."
          }
          disabled={streaming}
        />

        <div className="composer-toolbar">
          <div className="composer-tools-left">
            <button
              type="button"
              className="composer-tool-btn"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading || streaming}
              title="Attach PDF notes"
              aria-label="Attach PDF notes"
            >
              <PaperclipIcon size={16} />
              <span>{uploading ? "Indexing..." : "Add PDF"}</span>
            </button>

            {selectedSources.length > 0 ? (
              <button
                type="button"
                className="scope-chip"
                onClick={() => setSelectedSources([])}
                title="Click to search all notes"
              >
                <span>
                  {selectedSources.length === 1
                    ? selectedSources[0]
                    : `${selectedSources.length} notes selected`}
                </span>
                <CloseIcon size={12} />
              </button>
            ) : (
              documents.length > 0 && (
                <span className="composer-context-hint">
                  {documents.length} note{documents.length === 1 ? "" : "s"} active
                </span>
              )
            )}
          </div>

          <div className="composer-tools-right">
            {streaming ? (
              <button
                type="button"
                className="send-btn stop"
                onClick={stopStreaming}
                title="Stop generating"
                aria-label="Stop generating"
              >
                <StopIcon size={12} />
              </button>
            ) : (
              <button
                type="button"
                className="send-btn"
                onClick={() => sendQuestion(question)}
                disabled={!question.trim() || uploading}
                title="Send message"
                aria-label="Send message"
              >
                <ArrowUpIcon size={16} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="workspace">
      <Sidebar
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        sessions={sessions}
        activeSessionId={activeSession.id}
        onSelectSession={handleSelectSession}
        onNewChat={handleNewChat}
        onDeleteSession={handleDeleteSession}
        documents={documents}
        selectedSources={selectedSources}
        onToggleSource={toggleSource}
        onClearScope={() => setSelectedSources([])}
        onUploadFiles={handleUploadFiles}
        onDeleteDocument={handleDeleteDocument}
        uploading={uploading}
        busy={streaming}
        docsError={docsError}
        backendOnline={backendOnline}
        totalPieces={totalPieces}
      />

      <div
        className="app"
        onDragOver={(e) => {
          if (e.dataTransfer?.types?.includes("Files")) {
            e.preventDefault();
            setChatDragOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) {
            setChatDragOver(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setChatDragOver(false);
          const files = Array.from(e.dataTransfer?.files || []);
          if (files.length > 0 && !uploading && !streaming) {
            handleUploadFiles(files);
          }
        }}
      >
        {chatDragOver && (
          <div className="chat-drop-overlay" aria-hidden="true">
            <div className="chat-drop-card">Drop PDF to add to your notes</div>
          </div>
        )}

        {/* Minimal Claude-style top bar */}
        <header className="topbar">
          <div className="topbar-left">
            {!sidebarOpen && (
              <>
                <button
                  type="button"
                  className="topbar-icon-btn"
                  onClick={() => setSidebarOpen(true)}
                  aria-label="Open sidebar"
                  title="Open sidebar"
                >
                  <SidebarToggleIcon size={18} />
                </button>
                <button
                  type="button"
                  className="topbar-icon-btn"
                  onClick={handleNewChat}
                  disabled={streaming}
                  aria-label="New chat"
                  title="New chat"
                >
                  <PlusIcon size={17} />
                </button>
              </>
            )}

            {!isEmptyChat && (
              <span className="topbar-thread-title">{activeSession.title}</span>
            )}
          </div>

          {!backendOnline && (
            <span className="offline-badge">Server offline</span>
          )}
        </header>

        {toast && (
          <div className={`toast-banner ${toast.tone}`} role="status">
            <span>{toast.text}</span>
            <button type="button" onClick={() => setToast(null)} aria-label="Dismiss notification">
              <CloseIcon size={14} />
            </button>
          </div>
        )}

        {isEmptyChat ? (
          <main className="home-stage">
            <div className="home-center">
              <div className="home-greeting">
                <span className="home-spark" aria-hidden="true">
                  <ClaudeSparkIcon size={28} />
                </span>
                <h1>
                  {documents.length === 0
                    ? "Add your notes to begin"
                    : "What would you like to learn?"}
                </h1>
              </div>

              {composerElement}

              {documents.length > 0 ? (
                <div className="quick-prompts">
                  {DEFAULT_SUGGESTIONS.map((item) => (
                    <button
                      key={item.label}
                      type="button"
                      className="quick-prompt-pill"
                      onClick={() => sendQuestion(item.prompt)}
                      disabled={streaming}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="home-subhint">
                  Drop a PDF anywhere on this window or click <strong>Add PDF</strong> above.
                </p>
              )}
            </div>
          </main>
        ) : (
          <>
            <main className="chat">
              <div className="messages-container">
                {messages.map((m, i) => (
                  <MessageBubble
                    key={m.id || i}
                    message={m}
                    index={i}
                    isLatestBot={i === latestBotIndex}
                    busy={streaming}
                    onRegenerate={handleRegenerate}
                    onEditUserMessage={handleEditUserMessage}
                    onSelectFollowup={(followText) => sendQuestion(followText)}
                  />
                ))}
                <div ref={chatEndRef} />
              </div>
            </main>

            <footer className="input-area">
              {composerElement}
              <p className="footer-text">
                Ask My Notes answers only from your uploaded PDFs. Verify details against cited pages.
              </p>
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
