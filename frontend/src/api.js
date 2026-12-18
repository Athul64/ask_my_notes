export const API_BASE = import.meta.env.PROD
  ? "/api"
  : import.meta.env.VITE_API_URL || "http://localhost:8000";

async function parseError(res, fallback) {
  try {
    const data = await res.json();
    if (data?.detail) return data.detail;
    if (data?.error) return data.error;
  } catch {
    // ignore JSON parse failure
  }
  return fallback;
}

export async function fetchDocuments() {
  const res = await fetch(`${API_BASE}/documents`);
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to load indexed notes."));
  }
  return res.json();
}

export async function uploadPdfFile(file) {
  const form = new FormData();
  form.append("file", file);

  const res = await fetch(`${API_BASE}/upload`, {
    method: "POST",
    body: form,
  });

  if (!res.ok) {
    throw new Error(await parseError(res, "PDF upload failed."));
  }
  return res.json();
}

export async function deleteDocument(filename) {
  const res = await fetch(`${API_BASE}/documents/${encodeURIComponent(filename)}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Could not delete document."));
  }
  return res.json();
}

/**
 * Stream an answer from POST /ask/stream via Server-Sent Events over fetch.
 */
export async function streamAsk({
  question,
  history,
  sources,
  signal,
  onMeta,
  onToken,
  onFollowups,
  onDone,
  onError,
}) {
  const res = await fetch(`${API_BASE}/ask/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      question,
      history,
      sources: sources?.length ? sources : null,
    }),
    signal,
  });

  if (!res.ok) {
    throw new Error(await parseError(res, `Server error (${res.status})`));
  }

  if (!res.body) {
    throw new Error("Streaming is not supported by this browser.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processBlock = (block) => {
    const lines = block.split(/\r?\n/);
    let eventName = "message";
    const dataLines = [];

    for (const line of lines) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trim());
      }
    }

    if (dataLines.length === 0) return;

    let payload;
    try {
      payload = JSON.parse(dataLines.join("\n"));
    } catch {
      return;
    }

    if (eventName === "meta") onMeta?.(payload);
    else if (eventName === "token") onToken?.(payload.text || "");
    else if (eventName === "followups") onFollowups?.(payload.questions || []);
    else if (eventName === "done") onDone?.();
    else if (eventName === "error") onError?.(payload.error || "Unknown server error.");
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() || "";

    for (const part of parts) {
      if (part.trim()) processBlock(part);
    }
  }

  if (buffer.trim()) {
    processBlock(buffer);
  }
}
