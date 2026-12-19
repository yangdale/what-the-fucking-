// 所有 RAG 邏輯都在瀏覽器執行：解析 PDF、切段、向量化、檢索、呼叫模型。
// API Key 只存在 localStorage，向量索引存在 IndexedDB，都不會送到伺服器。

export const MODELS = {
  openai: { embed: "text-embedding-3-small", chat: "gpt-4o-mini" },
  gemini: { embed: "gemini-embedding-001", chat: "gemini-2.5-flash" },
};
const PROVIDERS = ["openai", "gemini"];

// ---------- Key（localStorage） ----------
const KEY_STORE = "rag_keys_v1";
export const loadKeys = () => {
  try { return JSON.parse(localStorage.getItem(KEY_STORE)) || {}; } catch { return {}; }
};
export const saveKeys = (k) => localStorage.setItem(KEY_STORE, JSON.stringify(k));

// ---------- 知識庫（IndexedDB，整包存成一筆） ----------
function idb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("leave-rag", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("kv");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
export async function loadKB() {
  const db = await idb();
  return new Promise((res, rej) => {
    const q = db.transaction("kv").objectStore("kv").get("kb");
    q.onsuccess = () => res(q.result || { docs: [], chunks: [] });
    q.onerror = () => rej(q.error);
  });
}
export async function saveKB(kb) {
  const db = await idb();
  return new Promise((res, rej) => {
    const t = db.transaction("kv", "readwrite");
    t.objectStore("kv").put(kb, "kb");
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
}

// ---------- PDF → 文字段落 ----------
export async function extractChunks(file, size = 600) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjs.version}/legacy/build/pdf.worker.min.mjs`;
  const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  const chunks = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const content = await (await pdf.getPage(i)).getTextContent();
    const raw = content.items.map((t) => t.str + (t.hasEOL ? "\n" : "")).join("");
    // 先依「第 N 條」「Q N」（必須在行首）分段，再把過長的段落切開
    const parts = raw
      .split(/(?=^第\s*\d+\s*條\s)|(?=^Q\d+\s)/m)
      .map((s) => s.replace(/\s*\n\s*/g, " ").trim())
      .filter((s) => s.length > 8);
    for (const p of parts) {
      if (p.length <= size + 80) { chunks.push({ page: i, text: p }); continue; }
      for (let s = 0; s < p.length; s += size) chunks.push({ page: i, text: p.slice(s, s + size + 80) });
    }
  }
  if (!chunks.length) throw new Error("讀不到文字，這可能是掃描檔（需要 OCR）");
  return chunks;
}

// ---------- API 呼叫 ----------
async function post(url, headers, body) {
  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

export async function embed(provider, key, texts) {
  const out = [];
  for (let i = 0; i < texts.length; i += 50) {
    const batch = texts.slice(i, i + 50);
    if (provider === "openai") {
      const d = await post("https://api.openai.com/v1/embeddings", { Authorization: `Bearer ${key}` },
        { model: MODELS.openai.embed, input: batch });
      out.push(...d.data.map((x) => x.embedding));
    } else {
      const m = MODELS.gemini.embed;
      const d = await post(`https://generativelanguage.googleapis.com/v1beta/models/${m}:batchEmbedContents`,
        { "x-goog-api-key": key },
        { requests: batch.map((t) => ({ model: `models/${m}`, content: { parts: [{ text: t }] } })) });
      out.push(...d.embeddings.map((x) => x.values));
    }
  }
  return out;
}

async function chat(provider, key, system, user) {
  if (provider === "openai") {
    const d = await post("https://api.openai.com/v1/chat/completions", { Authorization: `Bearer ${key}` }, {
      model: MODELS.openai.chat, temperature: 0.2,
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    });
    return d.choices[0].message.content;
  }
  const d = await post(
    `https://generativelanguage.googleapis.com/v1beta/models/${MODELS.gemini.chat}:generateContent`,
    { "x-goog-api-key": key },
    {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts: [{ text: user }] }],
      generationConfig: { temperature: 0.2 },
    });
  return d.candidates[0].content.parts.map((p) => p.text || "").join("");
}

// ---------- 索引：每家模型各一份（維度不同，不能混用） ----------
// 只補「還沒有該模型向量」的段落，所以事後補填 Key 也能補建。
export async function reindex(kb, keys, onStatus) {
  const chunks = kb.chunks.map((c) => ({ ...c, emb: { ...c.emb } }));
  const warns = [];
  for (const p of PROVIDERS) {
    const miss = chunks.filter((c) => !c.emb[p]);
    if (!keys[p] || !miss.length) continue;
    onStatus(`建立 ${p} 索引（${miss.length} 段）…`);
    try {
      const v = await embed(p, keys[p], miss.map((c) => c.text));
      miss.forEach((c, i) => (c.emb[p] = v[i]));
    } catch (e) { warns.push(`${p} 索引失敗：${e.message}`); }
  }
  return [{ ...kb, chunks }, warns];
}

// ---------- 檢索：每份文件各取前 3 段，確保新舊版本都會被看到 ----------
const cos = (a, b) => {
  let d = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; x += a[i] * a[i]; y += b[i] * b[i]; }
  return d / Math.sqrt(x * y);
};

async function retrieve(provider, key, kb, question, perDoc = 3) {
  const [qv] = await embed(provider, key, [question]);
  const hits = [];
  for (const d of kb.docs) {
    hits.push(...kb.chunks
      .filter((c) => c.docId === d.id && c.emb[provider])
      .map((c) => ({ c, d, score: cos(qv, c.emb[provider]) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, perDoc));
  }
  return hits.sort((a, b) => b.d.year - a.d.year || b.score - a.score); // 新版排前面
}

const systemPrompt = (latest) => `你是公司「請假與加班規定」的問答助理，使用繁體中文。
規則：
1. 只根據【資料片段】回答；資料沒寫的就說「資料中沒有提到」，不要猜。
2. 每個片段都標有文件名稱、年度、頁碼。以最新年度（${latest} 年）的文件為準。
3. 若不同年度的文件對同一件事規定不同，先給出 ${latest} 年版的答案，再另起一段「版本差異」，說明舊版怎麼寫、差在哪裡，並提醒以新版為準。文件本身若有寫明優先順序（例如「FAQ 與辦法不一致時以辦法為準」），請引用。
4. 回答簡潔，最後用「出處：」列出文件名稱與條號或頁碼。`;

export async function ask(question, kb, keys, primary) {
  const order = [primary, primary === "openai" ? "gemini" : "openai"].filter((p) => keys[p]);
  if (!order.length) throw Object.assign(new Error("請先填入至少一組 API Key"), { errors: ["沒有 API Key"] });
  if (!kb.docs.length) throw Object.assign(new Error("請先上傳文件"), { errors: ["沒有文件"] });
  const errors = [];
  for (const p of order) {
    try {
      const hits = await retrieve(p, keys[p], kb, question);
      if (!hits.length) throw new Error("這家模型還沒有索引，請按「補建索引」");
      const latest = Math.max(...kb.docs.map((d) => d.year));
      const ctx = hits.map((h) => `[文件：${h.d.name}｜${h.d.year}年版｜第${h.c.page}頁]\n${h.c.text}`).join("\n\n");
      const answer = await chat(p, keys[p], systemPrompt(latest), `【資料片段】\n${ctx}\n\n【問題】${question}`);
      return {
        answer, provider: p, errors,
        sources: hits.map((h) => ({ doc: h.d.name, year: h.d.year, page: h.c.page, score: +h.score.toFixed(3) })),
      };
    } catch (e) { errors.push(`${p}: ${e.message}`); }
  }
  throw Object.assign(new Error(errors.join(" | ")), { errors });
}
