# SwasthyaSathi

A voice-first app (Nepali and English) that helps patients remember and follow their doctor's advice. The doctor stays in control. **It is not an AI doctor: it never diagnoses or changes doses.**

> Status: planning. This repo holds the specification. The code and the commands below are created by following [TASKS.md](TASKS.md).
> Not approved for real patients. See [docs/safety.md](docs/safety.md).

## Roles
| Role | Can do |
|---|---|
| Patient | Speak or tap, confirm documents, get reminders, ask the doctor, check a medicine pack |
| Doctor | Review and approve summaries, answer questions |
| Pharmacist | See the medicine card of patients who agreed, help check packs |
| Admin | Manage accounts. No access to medical records |

## Tech stack
| Part | Choice |
|---|---|
| Web app | React, TypeScript, Vite, installable PWA |
| API | Node.js, Fastify, TypeScript, Zod |
| Database, auth, files | Supabase (PostgreSQL) |
| Voice | ElevenLabs (`scribe_v3` speech to text, `eleven_v3` text to speech) |
| AI drafting | Any LLM behind one adapter (`apps/api/src/ai`) |
| Alerts | WhatsApp Business Platform (Cloud API) |
| Tests | Vitest, Playwright |

## Prerequisites
- Node.js 24 LTS and pnpm
- Docker (for local Supabase)
- Optional at first: ElevenLabs, LLM and WhatsApp keys. With `USE_FAKE_PROVIDERS=true` the app runs without them.

## Setup and run
```bash
pnpm install
cp .env.example .env
pnpm exec supabase start      # prints the local URL and keys; copy them into .env
pnpm exec supabase db reset   # applies supabase/migrations
pnpm dev                      # web http://localhost:5173, API http://localhost:3000
```
Checks: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:safety`, `pnpm test:e2e`

## Repo layout
```
apps/web          React PWA
apps/api          Fastify API and provider adapters
packages/shared   Zod schemas and types used by both
packages/safety   Fixed emergency and pharmacy rules (no AI, no network)
supabase/         Migrations and local config
docs/             Specification
```

## High-level flow
Speak or tap → speech to text → **fixed safety rules** → AI finds the request → user confirms → API checks role and consent → task runs → reply as text and voice. Medical content waits for doctor approval.

## Documents
- [PRD.md](PRD.md): what we build and why
- [ARCHITECTURE.md](ARCHITECTURE.md) and [docs/adr](docs/adr)
- [docs/api.md](docs/api.md), [docs/data-model.md](docs/data-model.md)
- [docs/safety.md](docs/safety.md), [docs/ux.md](docs/ux.md), [docs/testing.md](docs/testing.md), [docs/deployment.md](docs/deployment.md)
- [TASKS.md](TASKS.md), [AGENTS.md](AGENTS.md), [docs/demo.md](docs/demo.md)
- [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md), [CHANGELOG.md](CHANGELOG.md)
- [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md)
