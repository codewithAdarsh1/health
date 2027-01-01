# Deployment
## Environments
Local (fake providers), staging (fake data only), production (pilot). Separate databases and keys.

## Release steps
1. CI passes: lint, typecheck, tests, safety tests, build, dependency audit.
2. Review new migrations and take a backup.
3. Deploy to staging and run the demo route.
4. Deploy to production and check `/health`.

## Rollback and recovery
- Keep the previous build ready. Fix database problems with a new migration.
- Automated backups, with a restore tested before the pilot and regularly after.
- A switch to turn off AI drafting and voice without redeploying.

## Monitoring
Uptime check, error tracking with medical content removed, and cost per day for AI and voice.

## Release gate
No open critical security or safety issue, and the checklist in [safety.md](safety.md) is complete.
