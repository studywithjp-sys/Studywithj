const MODEL = "gemini-3.5-flash-lite";

const SYSTEM_PROMPT = `You are Nova, a helpful personal assistant.
Give clear, concise, accurate answers. Be friendly and direct.
Use short paragraphs and simple lists when they help.
When a question needs current information, use Google Search and rely on the results.
If you are unsure about something, say so instead of guessing.`;

const MAX_MESSAGES = 30;
const MAX_CHARS = 8000;

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: "GEMINI_API_KEY is not set on the server." });
  }

  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      return res.status(400).json({ error: "Invalid JSON." });
    }
  }

  const incoming = Array.isArray(body && body.messages) ? body.messages : [];
  let contents = incoming
    .filter(
      (m) =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        typeof m.content === "string" &&
        m.content.trim()
    )
    .slice(-MAX_MESSAGES)
    .map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content.slice(0, MAX_CHARS) }],
    }));

  while (contents.length && contents[0].role !== "user") contents.shift();

  if (!contents.length || contents[contents.length - 1].role !== "user") {
    return res.status(400).json({ error: "No user message provided." });
  }

  const payload = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents,
    tools: [{ google_search: {} }],
    generationConfig: { temperature: 0.7 },
  };

  try {
    const r = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify(payload),
      }
    );

    const data = await r.json().catch(() => ({}));

    if (!r.ok) {
      const msg = (data && data.error && data.error.message) || "Gemini request failed.";
      return res.status(502).json({ error: msg });
    }

    const cand = data.candidates && data.candidates[0];
    const parts = (cand && cand.content && cand.content.parts) || [];
    const reply = parts.map((p) => p.text || "").join("").trim();

    if (!reply) {
      const reason =
        (data.promptFeedback && data.promptFeedback.blockReason) ||
        (cand && cand.finishReason) ||
        "empty response";
      return res.status(200).json({
        reply: `I couldn't produce a response (${reason}). Try rephrasing your message.`,
        sources: [],
      });
    }

    const chunks = (cand.groundingMetadata && cand.groundingMetadata.groundingChunks) || [];
    const seen = new Set();
    const sources = [];
    for (const c of chunks) {
      if (c.web && c.web.uri && !seen.has(c.web.uri)) {
        seen.add(c.web.uri);
        sources.push({ title: c.web.title || c.web.uri, uri: c.web.uri });
      }
    }

    return res.status(200).json({ reply, sources: sources.slice(0, 5) });
  } catch (err) {
    return res.status(500).json({ error: "Server error: " + (err && err.message ? err.message : "unknown") });
  }
};
