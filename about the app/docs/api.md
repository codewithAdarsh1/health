# API

Base path `/api/v1`. JSON unless noted. Send `Authorization: Bearer <Supabase access token>`. Times are ISO 8601 UTC. IDs are UUIDs.

## Errors
```json
{ "error": { "code": "CONSENT_REQUIRED", "message": "Voice consent is needed", "details": {}, "requestId": "req_123" } }
```
| HTTP | Code | Meaning |
|---|---|---|
| 401 | UNAUTHENTICATED | Missing or bad token |
| 403 | FORBIDDEN | Role or relationship not allowed |
| 403 | CONSENT_REQUIRED | Consent missing or withdrawn |
| 404 | NOT_FOUND | Missing, or hidden from this user |
| 409 | CONFLICT | Wrong state, such as approving twice |
| 413 | AUDIO_TOO_LARGE | Over 30 seconds or 2 MB |
| 422 | VALIDATION_FAILED | Bad input |
| 429 | RATE_LIMITED | Slow down |
| 503 | VOICE_UNAVAILABLE | Use tap and text |
| 503 | AI_UNAVAILABLE | Write notes by hand |

## Retries on weak networks
`POST /questions`, `/appointments`, `/patients/:id/medicines` and `/medicines/:id/pack-checks` require an `Idempotency-Key` header (a UUID made once per user action). A repeat returns the first response. The same key on another endpoint gives 409.

## Endpoints
Roles: P patient, D doctor, F pharmacist, A admin.

| Method and path | Roles | Purpose |
|---|---|---|
| GET /health | public | Status |
| GET, PATCH /me | all | Own profile, language, allergies |
| POST /consents, DELETE /consents/:type | all | Give or withdraw consent |
| GET /directory?role=doctor | P | Find doctors and pharmacists |
| GET, POST /care-links, DELETE /care-links/:id | P (D, F read) | Manage who can see the patient |
| GET /patients | D, F | Linked patients |
| POST /voice/interpret | P, D | Audio or text to intent |
| POST /voice/speak | all | Text to audio |
| POST /safety/check | P | Run emergency rules on text |
| POST /safety/events | P | Record an emergency button press |
| POST /documents, PATCH /documents/:id/confirm | P | Upload, confirm details (P1) |
| POST /visits, GET /visits/:id | D | Create and read a visit |
| PUT /visits/:id/notes | D | Typed notes or transcript |
| POST /visits/:id/recording | D | Audio to transcript, needs recording consent (P1) |
| POST /visits/:id/summary | D | AI draft |
| PATCH /summaries/:id | D | Edit a draft |
| POST /summaries/:id/approve, /reject | D | Decide |
| GET /patients/:id/summaries | P, D | Patients get approved only |
| GET /patients/:id/medicines | P, D, F | Medicine cards |
| POST /patients/:id/medicines | P, D | Add (source set by server) |
| PATCH /medicines/:id | D | Change or stop |
| POST /medicines/:id/pack-checks | P, F | Compare a pack |
| GET /reminders/today, POST /reminders/:id/respond | P | Daily list |
| POST /appointments, PATCH /appointments/:id | P, D | Booking (P1) |
| GET /questions, POST /questions | P, D (post: P) | Ask my doctor |
| POST /questions/:id/answer | D | Answer |
| GET /alerts | D | Dashboard alerts |
| PUT /doctors/me/registration | D | Submit registration number |
| POST /admin/doctors/:id/verification | A | `{ "decision": "verified", "reason": "..." }` or `rejected` |
| GET, POST /admin/users, PATCH /admin/users/:id | A | Invite, change role |
| GET, POST /webhooks/whatsapp | Meta | Verify and receive (signature checked) |

## Shapes

### POST /voice/interpret
`multipart/form-data` with `audio` (webm or mp4) **or** JSON `{ "text": "...", "language": "ne" }`. Audio needs `voice` consent.
```json
{
  "transcript": "डाक्टरलाई सोध्नु छ",
  "language": "ne",
  "emergency": null,
  "intent": "ask_doctor",
  "params": { "body": "..." },
  "requiresConfirmation": true
}
```
`emergency` is `{ "ruleId": "chest_pain", "messageKey": "emergency.general" }` when a rule matches; `intent` is then null.
Allowed intents: `show_medicines`, `todays_reminders`, `ask_doctor`, `book_visit`, `check_pack`, `read_summary`, `unknown`.

### POST /voice/speak
`{ "text": "...", "language": "ne" }` returns `audio/mpeg`.

### POST /safety/check
`{ "text": "...", "language": "ne" }` returns `{ "emergency": { "ruleId": "...", "messageKey": "..." } | null, "ruleVersion": "1" }`

### POST /care-links
`{ "memberId": "uuid", "kind": "doctor" }`. Kind is `doctor` or `pharmacist`. A pharmacist link also needs `pharmacy_share` consent.

### POST /visits
`{ "patientId": "uuid" }` returns `{ "id": "uuid", "status": "open" }`

### Summary content (draft and approved)
```json
{
  "plainSummary": "string",
  "medicines": [{
    "genericName": "string", "strength": "500 mg", "releaseType": "immediate",
    "form": "tablet", "brand": null, "company": null, "purpose": "string",
    "dose": "1 tablet", "schedule": { "times": ["08:00","20:00"], "days": "daily" },
    "durationDays": 5, "sideEffects": ["string"]
  }],
  "warningSigns": ["string"],
  "followUp": "string"
}
```
Approval fails with 422 if medicines, dose, warning signs or follow-up are missing. Use an empty medicine list only with `"noMedicines": true`. The AI must leave unknown values `null`, never guess.

`days` is `"daily"` or a list such as `["sun"]`. Weekly medicines must not default to daily.

### POST /medicines/:id/pack-checks
```json
{ "confirmed": true, "readable": true, "genericName": "carbamazepine", "strength": "200 mg",
  "releaseType": "sustained", "form": "tablet", "brand": "X", "company": "Y" }
```
```json
{ "result": "check_company", "messageKey": "pack.check_company", "ruleVersion": "1" }
```

### POST /questions
`{ "doctorId": "uuid", "body": "string (max 1000)" }` returns `{ "id": "uuid", "status": "open" }` and queues an alert.

### Verified doctors and admin writes
Doctor endpoints other than `/me` and registration return 403 until the doctor is verified. `GET /directory` lists verified doctors only. Every admin write needs a `reason` and writes an audit row.

### Allergy check (P1)
Medicine and pack-check responses add `"allergyCheck": "conflict" | "no_match_found" | "could_not_check"`.

### Lists
`{ "items": [], "nextCursor": null }` with `?limit=20&cursor=`.
