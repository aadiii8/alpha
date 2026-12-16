# How to Record a 2-Minute Backup Demo Video of Alpha

Always keep a crisp 2-minute offline video recording on your laptop (and USB drive) before your college evaluation—in case Wi-Fi drops, a hotspot fails, or Gemini free-tier quota gets rate-limited during the viva.

---

## 1. Before You Hit Record
1. Start Alpha cleanly via `start-demo.bat` (or Render live URL).
2. Confirm the sidebar lists your pre-indexed documents (`ai_conversation_export.pdf`, `2005.11401_rag.pdf`, `1706.03762_attention.pdf`) and all checkboxes are checked.
3. Delete any old messy rehearsal chats and click **New chat** so the empty welcome screen is visible.
4. Set your browser zoom to **`110%`** so text, citations, and source chips read clearly on a projector or small screen, and close unrelated tabs/notifications.

---

## 2. Recording Tools on Windows

### Option A: Built-in Xbox Game Bar (`Win + G`) — Fastest
1. Make sure your Alpha browser tab is focused (note: Windows Game Bar records active app windows, not File Explorer or blank desktop).
2. Press **`Win + G`** to open Game Bar -> click the **Capture** widget -> click the **Microphone** icon if you want narration, or mute mic for a silent walkthrough.
3. Click **Record** (or press **`Win + Alt + R`** directly inside the browser).
4. Press **`Win + Alt + R`** again when done. Windows saves the `.mp4` automatically in `C:\Users\<You>\Videos\Captures\`.

### Option B: OBS Studio (Free, Higher Quality Full-Screen Capture)
1. Open OBS Studio -> **Sources -> + -> Window Capture** (select your browser) or **Display Capture**.
2. Keep resolution `1920x1080` at `30 fps`.
3. Click **Start Recording**, run through the 4 questions below smoothly, then **Stop Recording** (saved in `Videos/`).

---

## 3. Exact 2-Minute Recording Script

| Timestamp | Action | Question to Type | What to Show Clearly on Screen |
| --- | --- | --- | --- |
| **0:00 – 0:20** | Overview | *(Point at sidebar & document list)* | Show uploaded PDFs, page/chunk counts, and document filter checkboxes. |
| **0:20 – 0:50** | **Grounded Answer + Chips** | `What are the core concepts of LangGraph mentioned in the document?` | Let SSE streaming finish, pause 1s on inline `(ai_conversation_export.pdf, p. 1)` citations, then **click a Sources chip** to reveal the exact chunk text & similarity percentage. |
| **0:50 – 1:15** | **Follow-Up Rewrite** | `Can you explain the third one in more detail?` | Point cursor at the **`Searched for: ...`** badge under your message showing pronoun resolution (`State`). |
| **1:15 – 1:40** | **Cross-Document Lookup** | `Which optimization algorithm is used in both the Transformer paper and the RAG paper during training?` | Click **New chat**, ask across all 3 checked PDFs, and expand a source chip showing `Adam` across the papers. |
| **1:40 – 2:00** | **Strict Refusal** | `What is the monthly subscription price of LangGraph Cloud Plus?` | Show the muted **`Not found in your documents`** bubble returning `"I could not find this in the document."` with zero hallucinated facts. |

Rename the finished clip to **`Alpha_Demo_Backup.mp4`** and copy it next to your slides (`submission/` or Desktop) before your viva.
