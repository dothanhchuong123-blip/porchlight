# Build plan: Porch Relay (phone-to-phone board, no internet)

Deadline: **Nov 30, 2026, 2:00 PM PT**. Relay gets **Nov 24–27**. Nov 28–30 go to submission work (section 9).
Devices: one iPhone plus one **iPad Pro M4**. The iPad supports Apple Intelligence (M1 and newer iPads do), so it runs Apple Foundation Models on-device.

---

## 1. Why
- SPEC says cards sync "whenever any phone briefly reconnects". After Helene, parts of western NC had no service for about **two weeks**. Until a phone reconnects, each phone only holds its owner's cards, so there is no shared board.
- People coordinated in person: churches, fire stations, door to door. Relay makes each of those meetings carry the board. When two neighbors' phones are in range, each phone receives the cards it was missing. When **any** phone later gets signal, it uploads every card it carries.
- **Prior art (honest):**
  - Bitchat, Bridgefy and Briar are Bluetooth mesh **chat** apps. Briar is in maintenance mode, and audits found forgery and tracking problems in Bridgefy.
  - Meshtastic needs separate LoRa radio hardware.
  - None of them gives you a structured needs board, and none merges reports with an on-device model.
  - Our claim is "a structured needs board that phones carry to each other and merge on-device". It is not "the first mesh".

## 2. What the judges see (demo)
1. Both devices are in airplane mode with Wi-Fi and Bluetooth turned back on.
   - The iPad posts: "Ray on Elm Rd, insulin needs a fridge, power out 3 days".
   - The iPhone posts: "I have a generator and an extension cord, Ana at 14 Elm".
   - The iPhone posts again: "Elm Rd line down near the church". The iPad already posted the same thing.
2. Open **Relay** on both, then bring them together. The line "Near Ray's iPad. Swapped 3 notices." appears.
3. On each device, the on-device model reads the merged board and reports:
   - **Same report:** "Ray and Ana both reported the downed line on Elm Rd", with a quote from each note.
   - **Possible match:** "Ana's generator could help Ray's insulin fridge", with quotes.
   - A label says "Checked on this phone".
4. The iPhone turns off airplane mode. The web dashboard shows Ray's card, labeled "Carried by Ana's phone", even though the iPad never got online.
5. Stretch: an older phone with no on-device model hands its raw note to the iPad, which sorts it. Label: "Sorted on Ray's iPad".

## 3. Architecture

```
ComposeSheet ─▶ AppStore ─▶ BoardRepository (Firestore offline cache = the local store)
                    │
                    ├─▶ RelayService (MultipeerConnectivity)   new
                    │      advertise + browse  serviceType "porch-relay"
                    │      discoveryInfo: { b: sha256(boardId)[0..8] }   only same board
                    │      sync protocol: HELLO ▸ HAVE ▸ WANT ▸ CARDS ▸ DONE
                    ├─▶ CardSigner (CryptoKit Curve25519 signing, key in Keychain)   new
                    └─▶ MergeAdvisor (Firebase AI Logic hybrid, on-device first)   new
                           code picks candidate pairs ▸ the model confirms with quotes
```

### 3.1 The local store is Firestore's offline cache
- Relayed cards go in through the existing `commitOfflineSafe` batch with the **same doc ID** (`{postId}_{index}`).
- They show up in `subscribeCards` like any other card, survive app restarts as pending writes, and upload on reconnect without new code.
- The ID never changes across devices, so three phones uploading the same card produce one doc.

### 3.2 Sync protocol (anti-entropy, a few KB)
| Message | Payload |
|---|---|
| `HELLO` | protocol version, board id, display name, device public key |
| `HAVE` | `[cardId: versionHash]` for every card on this board (version = sha256 of canonical card + status + statusUpdatedAt) |
| `WANT` | card ids that are missing or have a different hash |
| `CARDS` | signed `RelayCard` envelopes (JSON, gzip) |
| `DONE` | counts, for the line "Swapped 3 notices" |

- Both sides run the protocol at once, so one meeting syncs in both directions.
- `status` conflicts (open / matched / resolved): the higher `statusUpdatedAt` wins. Ties go to `resolved > matched > open`.
- Limits: a maximum of 500 cards and 256 KB per message, and only peers on the same board.
- Cards with `aiSource: pending` (raw notes nobody has sorted yet) also travel. That's what makes the stretch goal in step 5 possible.

### 3.3 Signing (relays can't forge or alter cards)
- Each install creates a `Curve25519.Signing.PrivateKey` and keeps it in the Keychain.
- New fields on each card:
  - `authorKey`: base64 public key
  - `sig`: signature over canonical JSON of {id, postId, rawText, kind, category, urgency, summary, peopleCount, street, authorUid, authorName, clientCreatedAt}
- On receive, verify the signature and drop the card if it fails. A test tampers one byte and checks the card is rejected.
- `relayedBy` (uid) and `relayHops` (int, ≤ 8) sit outside the signature.
- **Honest limit:** Firestore rules can't check Ed25519 signatures. Devices do the checking. A Cloud Function could check them server-side later; say so in the README.

### 3.4 Firestore rules change (`firebase/firestore.rules` → `cards`)
- Today, `create` requires `authorUid == request.auth.uid`, so a relayed card would be rejected.
- Add a relay branch:
  - **create:** allow when `request.resource.data.relayedBy == request.auth.uid`, the doc passes `validCardFields`, `authorKey` and `sig` are strings of bounded length, and `relayHops` is an int ≤ 8.
  - **update** (the card already reached the server another way): allow when only `relayedBy` and `relayHops` change, or nothing changes. Offline batches can't check whether a doc exists first, so this case has to pass.
- A newer `status` coming from a relay uses the existing status-only update branch.
- Add `authorKey`, `sig`, `relayedBy`, `relayHops` and `statusUpdatedAt` to `validCardFields` as optional fields.
- Test with the emulator: an author's create, a relay's create, a relay that changes `summary` (denied), and a relay upload of a card that already exists (allowed, no change).

### 3.5 On-device merge (where the hybrid AI does the work)
- After each sync, take the cards that are new to this device and the open cards on the same board.
- **Pick candidates in code (cheap and deterministic):**
  - Duplicates: same kind and same category, and the same street or within 80 m.
  - Matches: one need and one offer in a compatible category (`power`↔`power`, `medical` need ↔ `power` or `transport` offer, and so on, from a small table), on the same street or nearby.
  - Keep at most 4 pairs per model call, because the on-device context is small.
- **The model confirms:** `FirebaseAI` generative model with hybrid `preferOnDevice`, so Foundation Models runs on the phone and the cloud runs when it's online. Structured output:
  `{ pairs: [{ a, b, verdict: "same" | "match" | "neither", quoteA, quoteB, reason ≤ 80 }] }`
- Port `verifyQuote` from `web/src/lib/validator.ts` (iOS already has `Validator.swift`, so check it first). Drop any pair whose quotes don't appear in the raw text.
- Results are **suggestions**. A person taps "Same report" (which sets `duplicateOf`) or "Mark matched" (which sets status to matched on both cards). The model never changes a card by itself.
- Read `modelVersion` from the response to label the result "Checked on this phone" or "Checked in the cloud". Never guess which ran.

## 4. New and changed files (iOS)
| File | What |
|---|---|
| `Services/RelayService.swift` | `MCSession`, `MCNearbyServiceAdvertiser`, `MCNearbyServiceBrowser`. Auto-accept invites when the board hash matches. Runs only while the Relay screen or the board is in the foreground. |
| `Domain/RelayProtocol.swift` | Message enums (Codable), version hashing, diffing HAVE lists, status merge. Pure, unit tested. |
| `Domain/CardSigner.swift` | Canonical JSON, sign, verify, Keychain key. Unit tested. |
| `AI/MergeAdvisor.swift` + `AI/MergePromptAndSchema.swift` | Picks candidates (pure, tested), runs the model, validates quotes. |
| `Views/RelayScreen.swift` | The "Nearby" panel: peers in range, "Swapped N notices", the merge suggestions list. Text only. |
| `Models/PorchlightModels.swift` | `CardDoc` adds `authorKey`, `sig`, `relayedBy`, `relayHops`, `statusUpdatedAt`. |
| `Services/BoardRepository.swift` | `upsertRelayedCards(_:)` through `commitOfflineSafe`. Parse the new fields. |
| `Info.plist` / `project.yml` | `NSLocalNetworkUsageDescription`, `NSBonjourServices` (`_porch-relay._tcp`, `_porch-relay._udp`), `TARGETED_DEVICE_FAMILY: "1,2"` so the app runs natively on the iPad. |
| Web: `CardItem.tsx` / `CardDetail.tsx` | Show "Carried by {name}'s phone" when `relayedBy` differs from the author. Read-only. Web can't relay. |

## 5. Hard rules
- No icons or emoji. No glow. Amber still means only "ran on this device".
- Never claim an engine ran that didn't. Never show a quote that fails `verifyQuote`.
- The AI suggests and a person confirms. No medical or safety advice.
- Don't break compose, the pending queue, the second opinion, the night map, or any test (web 136, iOS 23).

## 6. Schedule
| Day | Date | Work | Gate |
|---|---|---|---|
| 1 | Mon Nov 24 (AM) | **Spike:** a bare `RelayService` sends one hard-coded card from the iPhone to the iPad, both in airplane mode with Wi-Fi and Bluetooth on. Also confirm Foundation Models answers on the iPad through Firebase AI Logic. | **Stop or go.** If it fails by 2 PM, fall back to section 8. |
| 1 | Mon Nov 24 (PM) | `RelayProtocol` (HAVE / WANT / CARDS), upsert through the offline cache, tests | Two simulators sync the whole board |
| 2 | Tue Nov 25 | `CardSigner`, rules change, emulator tests, relayed upload on reconnect, web "Carried by" label. **Request the quota account before 10 AM PT** if we need it. | The iPad's card reaches the web dashboard through the iPhone |
| 3 | Wed Nov 26 | `MergeAdvisor`: candidates, prompt, schema, quote check, confirm actions | Duplicate + match suggestions show on both devices offline |
| 4 | Thu Nov 27 | `RelayScreen` polish in porch style, empty and error states, stretch: borrow a neighbor's model for `pending` notes | Full demo runs twice in a row |

## 7. Tests
- **Unit:**
  - HAVE/WANT diffing
  - status merge (newer wins, ties go to resolved)
  - canonical JSON is stable
  - a tampered card fails the signature check
  - candidate picking (radius, category table, max 4)
  - the merge result validator drops bad quotes
- **Rules:** the four emulator cases in 3.4.
- **Manual on devices:**
  - airplane mode on both, sync, restart the app, cards still there
  - reconnect one device, its uploads appear on the web with no duplicates
  - meet a second time, nothing is re-sent ("Swapped 0 notices")

## 8. Fallback if the spike fails
Keep `MergeAdvisor` (offline duplicate and match suggestions on one device's board) and skip the transport. The demo then shows on-device matching for a coordinator who has no signal. Same days, less risk.

## 9. Still owed for submission, outside Relay (Nov 28–30)
- `LICENSE` (Apache-2.0) and `README.md`: setup, architecture, where AI Logic is called, value proposition. The repo has neither today.
- **Remote Config** (encouraged): cloud model name, a `forceCloud` kill switch, relay on/off. It isn't used anywhere yet.
- **Cloud situation brief** (SPEC demo step 5): `BriefBar` only displays text. Nothing writes `briefs` or `matches` yet. Add a small brief, or drop it from the video.
- Hosting URL, App Check debug tokens documented, the 3-minute video, the Devpost text.
