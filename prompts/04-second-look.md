# Agent brief: the second look (hybrid AI depth)

Read this whole brief first, then `SPEC.md`, then run the app (`web` config in `.claude/launch.json`, http://localhost:5173/?board=swannanoa-demo&demo=1) and post one note so you have seen the compose flow and the night map.
Deadline context: the hackathon closes **Nov 30, 2026, 2:00 PM PT**. This feature has **Nov 24** only. Work in the order of section 8.

**Do not commit or push.** Report back when done (section 10).

---

## Why this exists
Today the AI does one thing: it sorts a note into notices, on the phone (Gemini Nano) or in the cloud. A judge can fairly say "that's one prompt".
This brief adds two jobs, one per side of the hybrid, so each engine does the work it is actually best at:

| Job | Where | Why there |
|---|---|---|
| **Duplicate check**: "Ray already posted this" while you write, before you post | **Phone first** (`PREFER_ON_DEVICE`), cloud if the phone has no model | Duplicates pile up exactly when there is no signal. It must work with none. It's small and private. |
| **Second opinion**: a bigger model re-reads every note the phone sorted and says where it agrees or disagrees | **Cloud only** (`ONLY_IN_CLOUD`), whenever any phone reconnects | Needs the stronger model and the whole board. It is never on the critical path, so it can wait for signal. |

The second opinion **never changes a notice by itself**. It suggests, with a verbatim quote from the note as evidence, and a person accepts. That honesty is the point.

## 0. Hard rules (break none of these)
- **No icons or emoji** anywhere. Text, shape, line and color only. **No glow** (no blur, radial blobs or box-shadow halos).
- Amber (`--lamp*`) still means only "this ran on this device". Never use it for cloud work.
- **Never invent evidence.** Every reason the model gives must carry a `quote` that passes `verifyQuote()` in `lib/validator.ts`. If the quote fails, drop the suggestion. Never show a fabricated quote.
- **Never claim an engine ran that didn't.** Read `result.response.inferenceSource` and show "on this phone" or "in the cloud" from it, never from a guess.
- **Don't break what exists**: compose and the "watch it sort" markup, the router, pending queue, validator, `marks.ts`, placement, the night map, the Map / List switch, provenance wording, every test. `npx tsc -b`, `npx vitest run` and `npx vite build` must pass.
- No new dependencies. TypeScript strict, no `any`. Pure logic goes in `lib/` with unit tests.
- **Don't do these** (other tasks): the coordinator dashboard, the cloud situation brief, need/offer matching with reasons, iOS, hosting, README, and the map's initial zoom.

## 1. What exists (don't re-derive)
- `lib/structurer.ts` builds three models: `preferOnDeviceModel`, `onlyOnDeviceModel` and `onlyInCloudModel` (cloud `gemini-3.5-flash-lite`).
  - On-device structured output uses `onDeviceParams.promptOptions.responseConstraint`; cloud uses `responseSchema`. Copy that pattern.
  - On-device costs about 4.3 s per call and cloud about 2 s. Nano handles about 4,000 tokens per prompt.
- `lib/validator.ts`: `validateStructuredOutput()` and `verifyQuote(raw, rawText)` (collapses whitespace, case-insensitive, 3–120 characters).
- `lib/router.ts` decides on-device / cloud / queue. `lib/pendingQueue.ts` structures queued notes on reconnect. Hook the second opinion in next to it.
- `CardDoc` and `PostDoc` are in `lib/types.ts`. Cards live at `boards/{id}/cards`, and only the author may change their own card's fields; anyone may change `status`. See `firebase/firestore.rules`.
- `lib/placement.ts` gives each card a house, street or unplaced. `features/map/routing.ts` gives walking distance.
- `lib/display.ts` has `findPossibleMatch`, `computeBrief`, `getCardProvenance` and `computeMapHeaderStatus`.
- The compose review step lives in `features/compose/ComposeFlow.tsx`; review items drop in with `--enter-delay`.

## 2. Duplicate check (phone first)

### 2.1 Candidates (`lib/duplicates.ts`, pure, unit-tested)
`findDuplicateCandidates(draft, cards, opts)` returns at most **4** existing cards worth asking the model about:
- same `kind`, status not `resolved`, not itself a duplicate (`duplicateOf` empty)
- **and** a place in common: same snapped `street` (case-insensitive), or both placed within **80 m** of each other (use `placement.ts`), or neither has a place and the categories match
- ranked by same category first, then newest
- If there are no candidates, **don't call any model**. Most notes skip the check entirely, and that is fine.

### 2.2 The model call (`lib/duplicates.ts` + a model in `structurer.ts` style)
- Use a `PREFER_ON_DEVICE` model with its own small schema: `{ sameAs: string | null, quote: string | null }`.
  - `sameAs` must be one of the candidate ids given, or null.
  - `quote` is the shortest exact words **from the new note** that show it's the same request.
- Prompt: give the new note's raw text, then each candidate as `id: summary | street | "raw text"`. Rules:
  - Same need from the same household or place counts as the same.
  - Same category on a different street does not.
  - When unsure, return null.
- Validate: drop the result if `sameAs` isn't a candidate id or the quote fails `verifyQuote`.
- Budget: run it after sorting finishes, in parallel for each draft, with a **6 s timeout per draft**. On timeout or error, skip silently and post as normal. Never block posting on it.
- No model and no signal: skip the check. Don't fake one with string matching.

### 2.3 In the compose review step
When a draft has a confirmed duplicate, the review item gains a block under it (it slides in after the item lands, no new motion style):

```
Looks like Ray already posted this, 4h ago
"Need drinking water for 2 families" · Whitson Ave
[ Same thing: add my voice ]   [ It's different ]
Checked on this phone          ← or "Checked in the cloud", from inferenceSource
```

- **Add my voice** posts the card as usual, with `duplicateOf: <existing card id>`.
  - Nothing is lost: the raw note and the post doc are still written.
  - Rules: add `duplicateOf` as an optional string (max 128) to `validCardFields`.
- **It's different** posts normally and hides the block.
- Default (no choice made): post normally. The person is never forced to choose.

### 2.4 How duplicates show on the board
- A card with `duplicateOf` pointing to a card that exists is **folded into it**:
  - it's left out of the list, map, counts, header sentence and brief
  - the original shows **"Reported by 3 neighbors"**: in the list (under provenance), on the map sheet and in the detail view
- Detail and sheet list each extra report as `Ann · 2h ago: "her raw words"`.
- If the original is deleted or resolved, the duplicate shows on its own again.
- Put the folding in `lib/display.ts` (`foldDuplicates(cards)` returning `{ visible, reportsByCardId }`, tested) and use it everywhere cards are counted. Search for `cards.length` and `computeBrief(` and fix every count.

## 3. Second opinion (cloud, on reconnect)

### 3.1 What gets reviewed
- Cards with `aiSource: "on_device"` that have no review yet.
- Cloud-sorted cards are not reviewed: the same model would be grading itself.

### 3.2 Who runs it
- Any signed-in client that is online and not in simulated offline. Run it after the pending queue drains, and again when new on-device cards arrive.
- **Claim before calling** to avoid paying twice. In a transaction, create `boards/{id}/reviews/{cardId}` as `{ state: "claimed", claimedBy, claimedAt }` only if it doesn't exist.
  - A claim older than 2 minutes may be taken over.
- Batch up to **10 cards per cloud call**, with at most 2 calls running at once.

### 3.3 The cloud call (`lib/review.ts`)
- `ONLY_IN_CLOUD`. Give each card's **raw note** and the board's known streets. **Don't show the model the phone's answer**: it sorts blind, and code compares. Otherwise the model just agrees.
- Schema per card: `{ id, kind, category, urgency, peopleCount, street, reasons: [{ field, quote }] }`, where `reasons` explains the urgency, and any field it is unsure about.
- `compareOpinions(card, cloud)` (pure, tested) returns:
  - `agreed: Field[]`
  - `changes: [{ field, phone, cloud, quote }]`
  - over `kind`, `category`, `urgency`, `peopleCount` and `street` only
  - Summaries are ignored.
  - A street change counts only if both values are in `streetNames`.
  - A `peopleCount` change counts only when both are numbers and differ by more than 1.
- A change without a verified quote is dropped, not shown.

### 3.4 Storage and rules
`boards/{id}/reviews/{cardId}`:
```
state: "claimed" | "done" | "failed"
claimedBy, claimedAt
model: string            (from the response, not a constant)
agreed: string[]
changes: [{ field, phone, cloud, quote }]
reviewedAt: number
outcome: null | "accepted" | "dismissed"
```
- Rules:
  - signed-in users may create (claim) and update a review from `claimed` to `done`/`failed`
  - only the card's author may set `outcome`
  - validate the shapes and enum values
  - no deletes
- Deploy with `firebase deploy --only firestore --project porchlight-hybrid`.

### 3.5 How it shows
- **Card in the list**, one quiet line under provenance, in mono, ink-3:
  - all agreed: `cloud agrees`
  - changes: `cloud suggests critical · "3 hours of battery left"`, in the critical tone only when the suggestion is critical
  - while claimed: nothing (no spinners)
- **Map sheet and detail view**, a "Second opinion" block:
  - a small two-column table, `Phone` | `Cloud`, one row per field
  - agreed rows in ink-3, changed rows in ink, with the quote underneath
- **The author sees** `Use the cloud's answer` and `Keep mine`.
  - Accept updates their own card's fields (allowed by the rules) and sets `outcome: "accepted"`.
  - Afterwards the card's provenance reads `sorted on their phone, corrected by the cloud`.
- **Everyone else** sees the suggestion but can't apply it. The coordinator flow is a later task.
- **Board tally** (`lib/display.ts`, tested), shown at the foot of the list and in the map header status when there's room:
  - `Cloud checked 7 phone sortings: agreed on 6.`
  - It counts only `done` reviews and is hidden when there are none.
- A changed urgency re-sorts nothing until accepted. The board shows what the person posted.

## 4. Copy rules
- Plain words, sentence case, no exclamation marks. "Cloud" and "this phone" or "their phone", never "AI" on its own.
- Never "verified" or "confirmed". Say "agrees" or "suggests". The cloud is a second opinion, not a judge.

## 5. Offline and failure behavior (must all hold)
- **No signal, phone has Nano:**
  - the duplicate check works
  - reviews wait
  - nothing shows "pending review"
- **No signal, no Nano:** no check, no error, posting works as today.
- **Cloud error:** the review is marked `failed`, and is retried once on the next reconnect, then left alone.
- **Simulated offline (demo toggle):** must block both cloud calls exactly like real offline.

## 6. Demo setup (`scripts/seed-demo.ts`, swannanoa-demo only)
- Add notes that make both features visible on real streets.
  - **One duplicate pair**: Ray's water need, plus a second note in different words about the same family. Seed the second as a separate card with **no** `duplicateOf`. The live cloud review should flag it, and the demo can show a new post folding in.
  - **One phone sorting the cloud should correct**, e.g. a note that plainly states an oxygen concentrator with 3 hours of battery left, stored with `urgency: "normal"`, `aiSource: "on_device"`. Mark it in a seed comment as demo data.
- The review itself must come from a **real cloud call** at demo time. Never seed a review doc.
- Keep the seed idempotent. Don't touch `elm-valley`.
- For the video, add a line to the report giving the exact click path:
  1. go offline
  2. post the duplicate
  3. see "Checked on this phone"
  4. reconnect
  5. watch the tally appear

## 7. Tests (minimum)
- `duplicates.test.ts`:
  - the candidate filter (kind, resolved, street, 80 m, no place, cap of 4, ranking)
  - result validation (unknown id, bad quote)
- `review.test.ts`:
  - `compareOpinions` (each field, the street-list rule, the people ±1 rule, dropping quoteless changes)
  - batching
  - claim takeover age
- `display.test.ts`:
  - `foldDuplicates` (fold, original gone, original resolved)
  - counts with duplicates
  - the tally sentence

## 8. Order of work (stop and check after each)
1. `foldDuplicates` and duplicate-aware counts, with tests. Add `duplicateOf` to types, the repo parse and the rules.
2. Candidates plus the duplicate model call, with tests. Then the compose block. Try it in the browser with the cloud path (the pane has no Nano), and confirm `inferenceSource` drives the label.
3. Review storage, rules and deploy. Then `review.ts` with tests: claim, batch, compare.
4. Hook the review into reconnect. Then the list line, the sheet/detail block, accept and keep, and the tally.
5. Seed, then run the full offline → reconnect demo path in the pane. Screenshot at 375 px (compose duplicate block, folded card, sheet with second opinion) and at 1280 px.

## 9. Verify before reporting
- [ ] `npx tsc -b`, `npx vitest run` and `npx vite build` pass. List the new test files and the new test count.
- [ ] A post with no candidates makes **zero** extra model calls (check the network panel).
- [ ] Two tabs online at once review each card **once** (claim works).
- [ ] Simulated offline blocks both cloud calls. The duplicate check still runs if Nano is present, and is skipped cleanly if not.
- [ ] A suggestion is never shown without a quote found in the note.
- [ ] The Map / List switch, the map sheet framing and list-to-map taps still work.
- [ ] No icons, emoji or glow. Amber appears only for on-device work.

## 10. Report back (keep it short)
- What you built, file by file, one line each.
- Real numbers:
  - duplicate check latency on the cloud path (and on-device if you could test it)
  - review latency per batch
  - how many demo cards the cloud agreed on
- Anything you couldn't verify, said plainly (on-device Nano is not available in the Claude browser pane).
- The demo click path from section 6.
- Screenshots listed by file name. Don't commit.
