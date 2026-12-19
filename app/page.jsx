"use client";
import { useEffect, useRef, useState } from "react";
import { loadKeys, saveKeys, loadKB, saveKB, extractChunks, reindex, ask } from "../lib/rag";

export default function Home() {
  const [keys, setKeys] = useState({ openai: "", gemini: "", primary: "openai" });
  const [kb, setKb] = useState({ docs: [], chunks: [] });
  const [status, setStatus] = useState("");
  const [msgs, setMsgs] = useState([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const sid = useRef("");

  useEffect(() => {
    setKeys((k) => ({ ...k, ...loadKeys() }));
    loadKB().then(setKb);
    sid.current = crypto.randomUUID();
  }, []);

  const setKey = (patch) => { const k = { ...keys, ...patch }; setKeys(k); saveKeys(k); };
  const persist = async (next) => { setKb(next); await saveKB(next); };
  const scrub = (s) => [keys.openai, keys.gemini].filter(Boolean).reduce((t, k) => t.split(k).join("***"), String(s));
  const finish = (warns) => setStatus("完成" + (warns.length ? `（${warns.join("；")}）` : ""));

  async function onFiles(e) {
    const files = [...e.target.files];
    e.target.value = "";
    let cur = kb;
    for (const f of files) {
      try {
        setStatus(`讀取 ${f.name}…`);
        const chunks = await extractChunks(f);
        const doc = { id: crypto.randomUUID(), name: f.name, year: +(f.name.match(/20\d\d/)?.[0]) || new Date().getFullYear() };
        const add = chunks.map((c) => ({ ...c, docId: doc.id, emb: {} }));
        const [next, warns] = await reindex({ docs: [...cur.docs, doc], chunks: [...cur.chunks, ...add] }, keys, setStatus);
        if (!next.chunks.filter((c) => c.docId === doc.id).some((c) => Object.keys(c.emb).length))
          throw new Error(warns.join("；") || "請先填入 API Key");
        cur = next;
        await persist(cur);
        finish(warns);
      } catch (err) { setStatus(`${f.name} 失敗：${err.message}`); return; }
    }
  }

  async function onReindex() {
    const [next, warns] = await reindex(kb, keys, setStatus);
    await persist(next);
    finish(warns);
  }

  async function send() {
    const question = q.trim();
    if (!question || busy) return;
    setQ(""); setBusy(true);
    setMsgs((m) => [...m, { role: "user", text: question }]);
    const t0 = Date.now();
    let r = null, errors = [];
    try { r = await ask(question, kb, keys, keys.primary); errors = r.errors; }
    catch (e) { errors = e.errors || [e.message]; }
    const src = r ? [...new Set(r.sources.map((s) => `${s.year}年版 第${s.page}頁`))].join("、") : "";
    setMsgs((m) => [...m, r
      ? { role: "bot", text: r.answer, meta: `${r.provider}${errors.length ? "（主要模型失敗，已切換備援）" : ""}｜參考：${src}` }
      : { role: "bot", text: errors.join("\n"), err: true }]);
    fetch("/api/log", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionId: sid.current, question, answer: r ? r.answer : "", provider: r ? r.provider : "",
        ok: !!r, latencyMs: Date.now() - t0, sources: r ? r.sources : [], errors: errors.map(scrub),
      }),
    }).catch(() => {});
    setBusy(false);
  }

  return (
    <main>
      <h1>請假與加班問答</h1>
      <p className="sub">上傳公司規定的 PDF，直接用中文提問。你的問題和答案會被記錄在伺服器（不含 API Key）。</p>

      <section>
        <h2>API Key</h2>
        <div className="row">
          <input className="grow" type="password" placeholder="OpenAI API Key" value={keys.openai || ""} onChange={(e) => setKey({ openai: e.target.value.trim() })} />
        </div>
        <div className="row">
          <input className="grow" type="password" placeholder="Gemini API Key" value={keys.gemini || ""} onChange={(e) => setKey({ gemini: e.target.value.trim() })} />
        </div>
        <div className="row">
          <label>優先使用：</label>
          <select value={keys.primary} onChange={(e) => setKey({ primary: e.target.value })}>
            <option value="openai">OpenAI（Gemini 備援）</option>
            <option value="gemini">Gemini（OpenAI 備援）</option>
          </select>
        </div>
        <p className="hint">Key 只存在這個瀏覽器，直接送給 OpenAI／Google，不會經過本站伺服器。</p>
      </section>

      <section>
        <h2>知識庫</h2>
        <div className="row">
          <input type="file" accept="application/pdf" multiple onChange={onFiles} />
          <button className="ghost" onClick={onReindex} disabled={!kb.docs.length}>補建索引</button>
        </div>
        {status && <p className="hint">{status}</p>}
        {kb.docs.map((d) => (
          <div className="doc" key={d.id}>
            <span>{d.name}</span>
            <span className="row" style={{ margin: 0 }}>
              <label>版本年度</label>
              <input type="number" value={d.year} style={{ width: 90 }}
                onChange={(e) => persist({ ...kb, docs: kb.docs.map((x) => (x.id === d.id ? { ...x, year: +e.target.value } : x)) })} />
              <button className="ghost" onClick={() => persist({ docs: kb.docs.filter((x) => x.id !== d.id), chunks: kb.chunks.filter((c) => c.docId !== d.id) })}>刪除</button>
            </span>
          </div>
        ))}
        <p className="hint">年度會從檔名自動判斷；回答以年度最新的文件為準，並說明和舊版的差異。先填好 Key 再上傳，才會建立索引。</p>
      </section>

      <section>
        <h2>提問</h2>
        {msgs.map((m, i) => (
          <div key={i} className={`msg ${m.role}${m.err ? " err" : ""}`}>
            {m.text}
            {m.meta && <span className="meta">{m.meta}</span>}
          </div>
        ))}
        <div className="row">
          <input className="grow" value={q} placeholder="例如：特休沒休完可以遞延嗎？" onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && send()} />
          <button onClick={send} disabled={busy}>{busy ? "查詢中…" : "送出"}</button>
        </div>
      </section>
    </main>
  );
}
