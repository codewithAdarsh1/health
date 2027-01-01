# Architecture

## System and boundaries
```mermaid
flowchart LR
  P[Patient] --> W[React PWA]
  D[Doctor] --> W
  F[Pharmacist] --> W
  A[Admin] --> W
  W -->|HTTPS + token| API[Fastify API]
  W -->|sign in| AUTH[Supabase Auth]
  API --> DB[(PostgreSQL)]
  API --> FS[(File storage)]
  API --> EL[ElevenLabs]
  API --> LLM[LLM provider]
  API --> WA[WhatsApp Cloud API]
  WA -->|alert and link| D
```
Rules of the boundary:
- The browser uses Supabase **only to sign in**. All data goes through the API.
- Provider keys live only on the server.
- ElevenLabs and the LLM get the minimum text or audio needed, never the whole record.

## Voice data flow
```mermaid
sequenceDiagram
  participant U as User
  participant W as Web app
  participant A as API
  participant S as Safety rules
  participant E as ElevenLabs
  participant L as LLM
  U->>W: Hold mic and speak
  W->>A: POST /voice/interpret (short clip)
  A->>E: speech to text
  E-->>A: transcript
  A->>S: check transcript
  alt danger sign
    S-->>W: fixed emergency message
  else safe
    A->>L: pick an intent from a fixed list
    A-->>W: transcript, intent, needs confirmation
    U->>W: Confirm
    W->>A: call the normal endpoint
  end
```
Voice never has its own permissions. A spoken request ends in the same endpoint a tap would use.

## Visit summary flow
Doctor notes or consented recording → transcript → AI draft (`draft`) → doctor edits → `approved` → medicines and reminders created. Only approved content reaches the patient.

## Auth model
- Supabase Auth issues a JWT. The API verifies it and reads the role from `profiles`, never from the browser.
- Every request passes: signed in → role allowed → **relationship** (active care link) → consent where needed.
- New accounts are patients. Only an admin changes roles.
- Row level security is on for every table with no client policies, so the browser keys cannot read data. The API uses the service key, so **the API's checks are the access control** and must be tested.

| Data | Patient | Linked doctor | Linked pharmacist | Admin |
|---|---|---|---|---|
| Own account | read, edit | read own | read own | manage all |
| Summaries, notes | approved only | write, approve | none | none |
| Medicines | read, add confirmed | write | read (with consent) | none |
| Questions | write | answer | none | none |

## Caching and offline
| Item | Offline |
|---|---|
| App shell, icons, emergency screen, fixed audio | Cached at install |
| Own active medicine list | Last copy kept on the device, with "last updated" time; cleared on sign out |
| Voice, AI, approval, messages | Need internet; show a clear message |
| Safety rules | Bundled in the app, so typed text is checked offline |

Never cache transcripts, documents or other users' data. No medical writes are queued offline in P0.

## When a service fails
- ElevenLabs down: hide the mic, keep tap and text.
- LLM down: doctor writes the summary by hand; records and medicines still work.
- WhatsApp down: alert stays in the doctor's dashboard.

## Performance budget for low-end phones
Initial JavaScript under 200 KB gzipped, no video or heavy animation, audio clips up to 30 seconds, test on a throttled slow network.

## Key decisions
See [docs/adr](docs/adr).
