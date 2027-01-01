# SwasthyaSathi · स्वास्थ्यसाथी

> *"Point your camera at a medicine strip or talk in Nepali — get instant, cited RAG answers from your own record + Nepal medicine sheet, catching wrong companies, duplicates & allergies before you swallow the pill."*

An offline-first **React + TypeScript + Vite PWA** (Nepali & English) built for Nepali families and elderly patients: **Simple Mode** by default (clean one-tap *Show & Ask* camera + *Ask AI* chat + *Next Dose*), with a 1-tap **Pro Mode** toggle unlocking full 14-day adherence analytics, CV-preprocessed prescription OCR, Live AI Visit Co-Pilot, and the live 7-suite evaluation benchmark.

> **Safety boundary:** SwasthyaSathi is **not an AI doctor**. It never diagnoses diseases, predicts outcomes, suggests/changes doses, or claims to identify loose unmarked pills by camera. Original planning specs are preserved untouched inside [`about the app/`](about%20the%20app/).

## Core Real-World Pillars
1. **One-Tap Simple Mode (Default) + Pro Mode Toggle** — Patients see only what helps right now: **Show & Ask** camera strip reader, **Ask AI** grounded chat, **Next Dose** card (with instant **Undo** toast), active safety alerts only when triggered, and today's schedule. Toggle **Pro Mode** for 14-day Insights, JSON Vault, CV OCR controls, and the AI Evidence Scorecard.
2. **Client-Side BM25 RAG & Grounded Q&A (`src/lib/rag.ts`)** — Zero-network, instant hybrid BM25 retriever indexing **(a)** the user's own medicine card, allergies, visits & pack checks (`my_record`), **(b)** the 78-entry `nepalMedicines.json` catalog (`nepal_catalog`), and **(c)** 22 bilingual educational guides (`healthKnowledge.json`, `health_guide`). Shows clickable source citation chips and **safely abstains** on off-topic queries instead of hallucinating.
3. **Show & Ask Live Camera + CV Preprocessing (`LiveCameraAskModal`, `ScanCheckView`)** — Rear-camera & uploaded strip/box reader with HTML5 Canvas **grayscale + 2nd–98th percentile auto-contrast + unsharp mask + Bradley–Roth local adaptive thresholding**, real Tesseract.js v7 **color-coded bounding boxes** (`≥85%` emerald, `60–84%` amber, `<60%` rose blanked), read-only fuzzy **"Did you mean?"** chips (never auto-applied; `company` never stamped unread), plus synthetic **Canvas sample strip & Rx demos** so judges can test immediately without a webcam.
4. **Deterministic Patient Safety Engine (`src/lib/safety.ts`)** — Fixed **5-step pharmacy pack check** (`not_checked` → `different_medicine` → `do_not_take` → `check_company` → `match`), explicit **same-medicine different-company warning**, **duplicate active ingredient overlap** detector (e.g., `Cetamol` + `Flexon` → shared `paracetamol`, zero dose math), 18 draft high-risk medicines, allergy cross-check (`conflict` / `no_match_found` / `could_not_check`), and weekly Methotrexate safeguard.
5. **Clinic Noise-Cancellation Audio & Live AI Visit Co-Pilot (`src/lib/audioFilter.ts`, `LiveVisitOverlay`)** — Real Web Audio DSP (`HighPass 100Hz → LowPass 3400Hz → DynamicsCompressor → AnalyserNode`) with a **Noise Filter ON/OFF** toggle, live **Signal Clarity & dB pill**, deterministic transcript cleanup (`"tab tab"` / `"five hundred mg"` → `"500 mg"`), and a 1-tap **Play Sample Visit** auto-stepper.
6. **Parents Alone, Kids Abroad — Refill Countdown & Consented Family Check-In (`src/lib/caregiver.ts`, `FamilyCheckInModal`)** — Exact pill/dose countdown (`stockCount`, daily & weekly math like Methotrexate `2 doses = 14d`), auto-decrement on `Taken` with instant `Undo` restore, `+10 Refill` controls, 48h missed-dose alert, and **opt-in WhatsApp family check-in** (`includeMedNames: false` by default — zero medicine names sent unless the patient explicitly toggles them on; zero secret/automatic messaging).

## Hybrid AI Disclosure (Approach A + B/C)
Open **AI Card** (in Pro Mode or via voice `"ai card"`) for 3 focused tabs: **Disclosure**, **Live Test**, and **Benchmark**.

| Layer | Approach | Role |
| --- | --- | --- |
| **Tesseract.js LSTM OCR** | Approach A (pre-trained, on-device) | Reads printed strip/prescription labels offline with bounding boxes & confidence; blanks fields `<60%`. |
| **Gemini Flash Free Tier API** | Approach A (optional cloud LLM/Vision) | Uses rolling `gemini-flash-latest` alias for grounded RAG answers, non-diagnostic visit summaries, and optional Vision OCR (strictly session-only key, zero PII). |
| **Nepal Dataset, Guide & BM25 RAG** | Approach B/C (custom draft data) | 78-entry Nepal catalog, 22 bilingual guides, client-side BM25 retriever, and 116-case benchmark (`src/data/`). |
| **SwasthyaSathi Rules v2.0** | Approach C (custom offline engine) | 5-step pack check, duplicate ingredient detector, allergy cross-check, weekly guards, transcript extraction, and voice routing. |

## Custom Nepal Dataset & 7-Suite Live Benchmark
- **`src/data/nepalMedicines.json` (`v2.0-draft`)**: 78 entries, 62 unique generics, 33 companies.
- **`src/data/healthKnowledge.json` (`v1.0-draft`)**: 22 bilingual (NE + EN) medicine-safety & common-condition guides.
- **`src/data/evalBenchmark.json` (`v1.0-draft`)**: **116 labeled cases** across **7 live-evaluated suites**: `packChecks` (24), `allergyChecks` (16), `visitExtractions` (12), `voiceCommands` (26), `duplicateChecks` (10), `ocrFuzzySafety` (12), and `ragRetrieval` (16).
- **Zero hardcoded scores:** Clicking **Run Benchmark** in **AI Card → Benchmark** executes `runFullEvaluation()` live against real production code and displays computed pass counts, accuracy %, **Critical Misses**, runtime ms, and an expandable failure inspector.

> **Clinical Review Disclaimer:** All draft datasets, reference guides, high-risk entries, and benchmark cases require pharmacist / clinician / DDA review before any real patient use.

## Voice Commands (Offline Deterministic Router)
Press **`Ctrl+K`** / **`Alt+V`** (or tap **Voice**). Runs 100% offline with live **`Heard → Matched → Action`** choreography.

| Action | Examples (English / Devanagari / Romanized) | Confirmation |
| --- | --- | --- |
| Ask AI RAG Chat | `"ask ai"`, `"chat"`, `"सोध्नुहोस्"`, `"एआई च्याट"`, `"कुरा गर"` | Instant |
| Show & Ask Camera | `"show camera"`, `"camera"`, `"scan strip"`, `"क्यामेरा"`, `"पत्ता देखाउ"` | Instant |
| Family Check-In / Refill | `"family update"`, `"tell family"`, `"refill"`, `"परिवारलाई"`, `"रिफिल"` | Instant (explicit consent in modal) |
| Simple / Pro Mode | `"simple mode"`, `"सरल मोड"`, `"pro mode"`, `"प्रो मोड"` | Instant |
| Navigate tabs | `"open meds"`, `"मेरो औषधि"`, `"pack check"`, `"scan rx"`, `"visit"`, `"insights"`, `"तथ्यांक"` | Instant |
| Live AI Visit / AI Card | `"live ai"`, `"लाइभ भेट"`, `"ai card"`, `"benchmark"`, `"मूल्यांकन"` | Instant |
| Language & Read aloud | `"english"`, `"nepali"`, `"अंग्रेजी"`, `"नेपाली"`, `"read today"`, `"सुनाउ"` | Instant |
| Log / Undo dose | `"next dose taken"`, `"अर्को खुराक खाएँ"`, `"undo"`, `"फिर्ता"` | **Yes/No Required** |
| Demo / Allergy / Export / Print | `"demo mode"`, `"load demo"`, `"add allergy penicillin"`, `"export json"`, `"print card"`, `"start visit"` | **Yes/No Required** |

## Quick Start & Checks
```bash
npm install
npm run dev          # http://localhost:5173
npm run typecheck    # Strict TypeScript check
npm test             # Vitest suites: safety, rag, eval, extractor, voice, audioFilter, caregiver, ai
npm run build        # Production PWA build
```

## Connect Supabase (Optional — works offline immediately in Local JSON mode)
1. Copy `.env.example` to `.env` and fill in `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`.
2. Apply [`supabase/migrations/20270101000001_swasthyasathi_schema.sql`](supabase/migrations/20270101000001_swasthyasathi_schema.sql) for tables, strict owner-scoped RLS policies, private `prescriptions` Storage bucket, and the 18 draft high-risk medicines.
3. *(Optional automatic WhatsApp alerts)* Deploy [`supabase/functions/whatsapp-alert/index.ts`](supabase/functions/whatsapp-alert/index.ts) and set `VITE_ENABLE_WHATSAPP_EDGE_FN=true`.
4. *(Optional server-side AI proxy)* Deploy [`supabase/functions/ai-assistant/index.ts`](supabase/functions/ai-assistant/index.ts) with your Gemini API key secret.
