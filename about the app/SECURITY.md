# Security

## Reporting
Report privately to **[add security email]**. Do not open a public issue. Do not include real patient data. We aim to reply within 3 working days.

## Secrets
- Only in `.env` locally and the host's secret store in production. Never commit them.
- `SUPABASE_SERVICE_ROLE_KEY`, provider keys and WhatsApp secrets must never appear in `apps/web` or any `VITE_` variable.
- If a secret leaks: revoke and replace it first, then clean history and review logs.

## Rules
- HTTPS only; rate limit sign-in, voice and question endpoints.
- Verify the `X-Hub-Signature-256` header on WhatsApp webhooks.
- Private storage buckets with short-lived signed links.
- Log who did what and when, never medical content, audio or tokens.
- Raw voice clips are not stored.
- Dependency and secret scanning in CI.
- Uploads: PDF, JPG, PNG only; check file content, not just the name; limit size; malware scan before a pilot.
- Notifications and WhatsApp previews show no medicine, condition or diagnosis.
- Send AI and voice providers the minimum data, and review their retention and training terms first.

## Incidents
Pause the affected feature, preserve logs, tell the clinical lead, and follow legal notification duties (lawyer to confirm, including under Nepal's Privacy Act 2018).
