
import { useState, useRef, useEffect } from "react";
import "./App.css";

const API = "http://localhost:8000";

// Format source references
function showSources(sources = []) {
  const names = sources.map(
    (s) => `${s.source} p.${s.page}`
  );

  return [...new Set(names)].join(" · ");
}

function App() {
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(false);

  const chatEndRef = useRef(null);
  const inputRef = useRef(null);
  const fileRef = useRef(null);

  // Automatically scroll to latest message
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({
      behavior: "smooth",
    });
  }, [messages, loading]);

  // Add message to chat
  function addMessage(msg) {
    setMessages((old) => [...old, msg]);
  }

  // Send question to backend
  async function askQuestion() {
    if (!question.trim() || loading) return;

    const myQuestion = question.trim();

    addMessage({
      role: "user",
      text: myQuestion,
    });

    setQuestion("");
    setLoading(true);

    try {
      const res = await fetch(`${API}/ask`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          question: myQuestion,
        }),
      });

      if (!res.ok) {
        throw new Error("Server error");
      }

      const data = await res.json();

      addMessage({
        role: "bot",
        text: data.answer || "No answer received.",
        sources: data.sources || [],
      });

    } catch (error) {
      addMessage({
        role: "bot",
        text: "Unable to connect to the server. Please check whether your backend is running.",
      });
    } finally {
      setLoading(false);
      inputRef.current?.focus();
    }
  }

  // Upload PDF file
  async function uploadPdf(e) {
    const file = e.target.files?.[0];

    if (!file) return;

    if (file.type !== "application/pdf") {
      addMessage({
        role: "bot",
        text: "Please select a valid PDF file.",
      });
      e.target.value = "";
      return;
    }

    const form = new FormData();
    form.append("file", file);

    setLoading(true);

    try {
      const res = await fetch(`${API}/upload`, {
        method: "POST",
        body: form,
      });

      if (!res.ok) {
        throw new Error("Upload error");
      }

      const data = await res.json();

      addMessage({
        role: "bot",
        text: data.message || "PDF uploaded successfully!",
      });

    } catch (error) {
      addMessage({
        role: "bot",
        text: "PDF upload failed. Please check your backend and try again.",
      });
    } finally {
      setLoading(false);
      e.target.value = "";
      inputRef.current?.focus();
    }
  }

  // Start a new conversation
  function newChat() {
    if (loading) return;

    setMessages([]);
    setQuestion("");

    inputRef.current?.focus();
  }

  // Keyboard shortcut
  function handleKeyDown(e) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      askQuestion();
    }
  }

  return (
    <div className="app">

      {/* Header */}
      <header className="header">

        <div className="brand">
          <div className="brand-icon">
            <span>✦</span>
          </div>

          <h1>Ask My Notes</h1>
        </div>

        <button
          className="new-chat-btn"
          onClick={newChat}
          disabled={loading}
          title="Start a new chat"
        >
          <span>＋</span>
          <span className="new-chat-text">New Chat</span>
        </button>

      </header>

      {/* Chat area */}
      <main className="chat">

        {/* Empty state */}
        {messages.length === 0 && (
          <div className="welcome">

            <div className="welcome-icon">✦</div>

            <h2>What would you like to learn?</h2>

            <p>
              Ask anything about your notes.
              I'll help you find the answers.
            </p>

            <div className="suggestions">

              <button
                onClick={() =>
                  setQuestion("Summarize my notes")
                }
              >
                ✧ Summarize my notes
              </button>

              <button
                onClick={() =>
                  setQuestion("Explain an important topic")
                }
              >
                ✧ Explain a topic
              </button>

              <button
                onClick={() =>
                  setQuestion("Generate important exam questions")
                }
              >
                ✧ Generate exam questions
              </button>

              <button
                onClick={() =>
                  setQuestion("Find important definitions")
                }
              >
                ✧ Find definitions
              </button>

            </div>
          </div>
        )}

        {/* Messages */}
        {messages.map((m, i) => (
          <div
            key={i}
            className={`message-row ${m.role}`}
          >

            {m.role === "bot" && (
              <div className="bot-avatar">✦</div>
            )}

            <div className={`msg ${m.role}`}>

              <p>{m.text}</p>

              {m.sources?.length > 0 && (
                <div className="sources">
                  <span>📄</span>

                  <small>
                    Sources: {showSources(m.sources)}
                  </small>
                </div>
              )}

            </div>
          </div>
        ))}

        {/* Loading indicator */}
        {loading && (
          <div className="message-row bot">

            <div className="bot-avatar">✦</div>

            <div className="typing">
              <span></span>
              <span></span>
              <span></span>
            </div>

          </div>
        )}

        <div ref={chatEndRef} />

      </main>

      {/* Input area */}
      <footer className="input-area">

        <div className="ask-box">

          {/* PDF upload button */}
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,application/pdf"
            onChange={uploadPdf}
            style={{ display: "none" }}
            disabled={loading}
          />

          <button
            type="button"
            className="upload-btn"
            onClick={() => fileRef.current?.click()}
            disabled={loading}
            title="Upload PDF"
          >
            📎
          </button>

          {/* Question input */}
          <input
            ref={inputRef}
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask anything about your notes..."
            disabled={loading}
          />

          {/* Send button */}
          <button
            className="send-btn"
            onClick={askQuestion}
            disabled={loading || !question.trim()}
            title="Send message"
          >
            ↑
          </button>

        </div>

        <p className="footer-text">
          Ask My Notes can make mistakes.
          Verify important information with your notes.
        </p>

      </footer>

    </div>
  );
}

export default App;
