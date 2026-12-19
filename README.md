# 請假與加班問答機器人（RAG）

- PDF 解析、切段、向量化、檢索、呼叫模型 **全部在瀏覽器執行**
- API Key 存在 `localStorage`，向量索引存在 `IndexedDB`，PDF 不會上傳
- OpenAI 與 Gemini 各建一份索引；主要模型失敗時自動切到備援
- 每次提問會把「問題、答案、引用段落、模型、耗時」（**不含 Key**）寫進 Neon Postgres，永久保存
- 多份文件依「版本年度」排序：以最新年度為準，並在答案中說明和舊版的差異

## 部署步驟（Vercel 免費版 + Neon 免費版）

1. 把這個資料夾推到 GitHub。
2. Vercel → Add New Project → 選這個 repo → Deploy（先部署一次）。
3. 專案頁 → **Storage**（或 Marketplace）→ 選 **Neon** → 建立並連到此專案。Vercel 會自動加入 `DATABASE_URL`。
4. Settings → Environment Variables 新增 `ADMIN_TOKEN`（自己取一個長字串）。
5. Deployments → Redeploy。
6. 打開網址：填 Key → 上傳 PDF → 提問。查看紀錄請開 `/logs`，輸入 `ADMIN_TOKEN`。

資料表 `logs` 會在第一筆紀錄寫入時自動建立，不用手動建表。

## 本機開發

```bash
npm install
cp .env.example .env.local   # 填入 DATABASE_URL 與 ADMIN_TOKEN
npm run dev
```

## 調整

- 模型名稱在 `lib/rag.js` 最上方的 `MODELS`，模型改名或下架時改這裡。
- 版本年度從檔名抓 `20xx`，也可以在畫面上手動改。
- 掃描型 PDF（圖片）讀不到文字，需要另外做 OCR。

## 注意

- 知識庫與 Key 都在「各人自己的瀏覽器」。每位使用者要自己填 Key、自己上傳 PDF。
- Gemini 免費版有呼叫頻率限制，文件很大時建索引可能被限流。
- 紀錄會保存使用者的問題與答案，請在使用前告知使用者。
