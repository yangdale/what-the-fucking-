"use client";
import { useState } from "react";

export default function Logs() {
  const [token, setToken] = useState("");
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");

  async function load() {
    const r = await fetch("/api/log", { headers: { Authorization: `Bearer ${token}` } });
    if (!r.ok) { setErr("密碼錯誤，或資料庫讀取失敗"); return; }
    setErr(""); setRows(await r.json());
  }

  return (
    <main>
      <h1>查詢紀錄</h1>
      <p className="sub">最近 200 筆。密碼是 Vercel 環境變數 ADMIN_TOKEN。</p>
      <div className="row">
        <input className="grow" type="password" placeholder="ADMIN_TOKEN" value={token} onChange={(e) => setToken(e.target.value)} />
        <button onClick={load}>讀取紀錄</button>
      </div>
      {err && <p className="hint err">{err}</p>}
      {rows && (
        <div className="scroll">
          <table>
            <thead><tr><th>時間</th><th>問題</th><th>模型</th><th>毫秒</th><th>答案／錯誤</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>{new Date(r.created_at).toLocaleString("zh-TW")}</td>
                  <td>{r.question}</td>
                  <td>{r.ok ? r.provider : "失敗"}</td>
                  <td>{r.latency_ms}</td>
                  <td>{r.answer || JSON.stringify(r.errors)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </main>
  );
}
