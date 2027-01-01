# ADR 0003: ElevenLabs for voice, behind an adapter
Status: accepted
**Why:** team choice; covers Nepali and English.
**Models:** `scribe_v3` (speech to text), `eleven_v3` (text to speech through `/v1/text-to-speech`, 5,000 character limit). `eleven_v4` is served through the Text to Dialogue API. `eleven_flash_v2_5` and `eleven_multilingual_v2` do not list Nepali. `scribe_v2_medical` is worth comparing on medicine names.
**Cost:** needs internet, costs per use, audio leaves our system. Model IDs are set in `.env` so they can change.
