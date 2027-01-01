# Safety
Draft from the product plan. **A doctor (and a pharmacist for medicines) must review before real patients.**

## AI must never
Diagnose, suggest or change medicine or dose, invent facts or numbers, threaten or shame, pretend to be a doctor, or contact family secretly.

## Fixed responses (rules, not AI)
| Rule | Triggers | Message |
|---|---|---|
| general | Chest pain, breathing trouble, stroke signs, unconsciousness, fits, heavy bleeding, snake bite, poisoning, severe allergy | "This may be an emergency. Call 102 or go to the nearest hospital now." |
| pregnancy | Bleeding, severe headache, blurred vision, less baby movement | "Go to a hospital now." |
| child | Baby under 3 months with fever; child who will not feed or is hard to wake | "Take the child to a hospital now." |
| self_harm | Thoughts of self-harm | "You deserve help now. Call 1166 or 102, and ask someone to stay with you." |
| needs_doctor | New medicine, dose change, stopping, reading a report | "I can't decide this. Shall I send it to your doctor?" |

- Also ask the person to get someone nearby to help.
- Verify the phone numbers before the pilot. Write and review Nepali wording with a native speaker and a doctor.
- When unsure whether a phrase is an emergency, show the emergency message.
- The emergency screen needs no confirmation, network or AI.

## Pharmacy check (apply in this order)
| Condition | Result | Message |
|---|---|---|
| Not confirmed, unreadable or a field missing | not_checked | "Not checked. Ask the pharmacist." |
| Different generic medicine, or two brands of the same medicine in use | different_medicine | Clear warning; alert the doctor |
| Different strength or release type | do_not_take | "Do not take this pack until checked." |
| Different company | check_company | "Check with your doctor or pharmacist before using this pack." |
| Otherwise | match | "Matches your card." |

- The plan covers a changed company only for high-risk medicines. Until a pharmacist decides, treat **every** company change as `check_company`.
- Never calculate a dose or say to stop treatment. For a warning, say: contact your doctor or pharmacist **today, before the next dose**.

## Allergy check and brand list (P1)
- Fixed rules compare medicine ingredients with recorded allergies. A match warns the patient to ask the doctor or pharmacist and alerts the doctor.
- Brands map to generic names from a pharmacist-reviewed list, starting from Department of Drug Administration (Nepal) data where its terms allow. An unmapped brand gives `not_checked` / "could not check".
- "No match found" is never shown as "safe".

## AI drafts and patient summaries
- Only use content from the source notes. Unknown stays empty.
- Send no names, phone numbers or IDs to the AI provider beyond what the task needs. Free-text notes may contain them, so check provider terms.
- Record model and prompt version for every draft. Rerun the safety tests when either changes.

## Persuading a hesitant patient
Doctor-approved messages only: ask why, help with that reason, state the real risk plainly, ask for one small step. No open AI arguing.

## Incidents
A serious safety or privacy incident pauses the affected feature.

## Before real patients
- [ ] Named clinical safety lead
- [ ] Lawyer review: consent, privacy, recording, telemedicine
- [ ] Every doctor verified by an admin against Nepal Medical Council registration
- [ ] Cross-account access tests pass
- [ ] Safety test set passes
- [ ] Pharmacist reviewed the medicine list
- [ ] Backup and restore tested
- [ ] A way to report errors and switch AI off
