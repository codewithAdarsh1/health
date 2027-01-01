# ADR 0004: Fixed rules before AI
Status: accepted
**Why:** emergencies and pharmacy checks must be predictable and testable.
**How:** `packages/safety` is pure code with versioned rules. The LLM cannot override its result.
**Cost:** keyword rules miss unusual wording, so the emergency button is always visible.
