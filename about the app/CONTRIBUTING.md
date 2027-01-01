# Contributing

## Branches
- `main` is always runnable and protected.
- Work on `feat/<name>`, `fix/<name>` or `docs/<name>`. One task per branch.

## Commits
Conventional Commits: `feat:`, `fix:`, `docs:`, `test:`, `chore:`.

## Pull requests
- Small (aim under 400 changed lines), linked to a task or story ID.
- `pnpm lint typecheck test test:safety` passes.
- Read every line the AI wrote before asking for review.
- One other person approves.

Checklist:
- [ ] Role, relationship and consent checked on new endpoints, with a "forbidden" test
- [ ] Inputs validated with Zod
- [ ] No secrets or real patient data
- [ ] No medical details in logs or WhatsApp
- [ ] Docs and CHANGELOG updated
- [ ] New migration file (never edit an applied one)

## Safety changes
Changes to `packages/safety` or patient-facing medical text need clinician review (pharmacist too for medicine rules) before the pilot. Record who reviewed in the PR.
