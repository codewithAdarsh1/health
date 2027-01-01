# Build order
Give your AI tool one task at a time: *"Read AGENTS.md and the linked docs. Do task N only. Show your plan first. Finish when the 'done when' line is true."*

| # | Task | Read | Done when |
|---|---|---|---|
| 1 | Scaffold pnpm workspace (web, api, shared, safety), scripts in README, lint, tests, CI; run `pnpm exec supabase init` | README | `pnpm dev` shows a page and `/health` answers |
| 2 | Apply migrations; seed one fake user per role, with a verified doctor | data-model | `supabase db reset` works |
| 3 | Sign in, token check, role, verified-doctor and care-link guards; admin verification | ARCHITECTURE, api | Forbidden tests pass |
| 4 | `packages/safety`: emergency and pharmacy rules | safety, testing | `pnpm test:safety` passes |
| 5 | Patient home and offline emergency screen | ux | Works with network off |
| 6 | Doctor notes → fake AI draft → approve → medicine card | api | Patient sees only approved content |
| 7 | Ask my doctor, dashboard alerts | api | Doctor answers, patient sees it |
| 8 | Pharmacist view and pack check | safety, api | All pack cases pass |
| 9 | Voice: ElevenLabs adapter, mic button, confirm step | ADR 0003, ux | Nepali request works; tap fallback works |
| 10 | Real LLM adapter with Zod-checked JSON | api | Bad output is rejected; unknowns stay null |
| 11 | WhatsApp opt-in QR, template alert, signed webhook | ADR 0005 | Alert arrives with no medical details |
| 12 | Polish, low-end phone test, demo rehearsal | ux, demo | Demo runs three times without a fault |

Short on time: do 1–6, then 9, then 7, 11, 8.
