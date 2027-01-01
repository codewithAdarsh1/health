# Data model
Source of truth: `supabase/migrations`. Never edit an applied migration; add a new one.

```mermaid
erDiagram
  profiles ||--o{ care_links : has
  profiles ||--o{ consents : gives
  profiles ||--o{ visits : attends
  visits ||--o{ summaries : produces
  summaries ||--o{ medicines : creates
  medicines ||--o{ reminder_events : schedules
  medicines ||--o{ pack_checks : checked_by
  profiles ||--o{ questions : asks
  profiles ||--o{ alerts : receives
```
| Table | Notes |
|---|---|
| profiles | One per login; role set only by server |
| care_links, consents | Decide who may see what; withdrawn rows are kept |
| allergies, documents | Patient's own records |
| visits, summaries | Only `approved` summaries reach patients |
| medicines, reminder_events | Active card and daily list |
| high_risk_medicines, pack_checks | Pharmacy check and its history |
| appointments, questions, alerts | Communication |
| doctor_profiles | Registration number and verification decision |
| medicine_products | Reviewed brand-to-generic list (P1) |
| idempotency_keys | Stops duplicate saves on retry |
| safety_events, audit_logs | Review trail; no medical text in audit logs |

**Time:** store UTC. Read medicine schedule times and show dates in `Asia/Kathmandu` (UTC+5:45).

**Retention:** not decided. A lawyer must set how long records, transcripts and logs are kept and how deletion requests work. No raw voice audio is stored.
