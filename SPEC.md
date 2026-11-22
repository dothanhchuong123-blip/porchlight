# Porchlight — offline-first neighborhood needs board
*(working name, easy to change)*

## One-liner
When a disaster takes out cell service, neighbors can still post needs and offers.
- **On-device AI** turns messy notes into structured cards, with no signal needed.
- Cards **sync** whenever any phone briefly reconnects.
- A **cloud model** gives volunteer coordinators a live situation brief and matches needs to offers.

## Why it's real
- After Hurricane Helene (Sept 2024), parts of western NC had no or spotty cell service for about 2 weeks.
  Residents coordinated in person and by word of mouth.
- Existing tools either need connectivity (Crisis Cleanup, Facebook groups, Google Sheets) or are solo survival
  chatbots that don't coordinate anything (Prepper AI, OffGrid AI).
- The AI only **structures and summarizes what people post**. It never gives medical or safety advice.

## Users
1. **Resident** (iOS app + web PWA): posts "need / offer / info" in their own words and sees nearby cards.
2. **Coordinator** (web dashboard, a CERT team, church or relief volunteer):
   - sees the board, filters it, and reads the AI situation brief
   - accepts suggested need↔offer matches
   - marks cards resolved

## How the hybrid AI is used
| Task | Where | Why |
|---|---|---|
| Note → structured card (kind, category, urgency, summary, people count, location hint) | **On-device first** (`PREFER_ON_DEVICE`) | Must work with no network. Short, structured, frequent. |
| Same, when there's no on-device model AND no network | **Queued** as raw text, structured by the cloud on reconnect | Graceful 3rd tier, nothing is lost |
| Situation brief across all cards | **Cloud** (`ONLY_IN_CLOUD`) | Long context, rare, coordinator is online |
| Need↔offer matching suggestions | **Cloud** | Needs reasoning across many cards |

- Every card shows a 📱 on-device / ☁️ cloud badge (web: `inferenceSource`; iOS: `rawResponse.modelVersion`).
- Remote Config controls: the cloud model name, the category list, the brief prompt, and a `forceCloud` kill switch.

## Firebase products
- **AI Logic** (hybrid), **App Check** (required; debug tokens in dev)
- **Firestore** with offline persistence: the core of the sync story
- **Auth** (anonymous for residents, plus a display name), **Remote Config**, **Hosting** (judges get a URL)

## Data model (Firestore)
```
boards/{boardId}                       name, area, createdAt
boards/{boardId}/posts/{postId}
  rawText            string   (what the person typed)
  kind               "need" | "offer" | "info"
  category           "water"|"food"|"medical"|"power"|"shelter"|"transport"|"rescue"|"supplies"|"other"
  urgency            "critical" | "high" | "normal"
  summary            string ≤ 80 chars
  peopleCount        number | null
  locationHint       string | null   ("Elm Rd near the church")
  geo                {lat,lng} | null (optional, from device GPS)
  status             "open" | "matched" | "resolved"
  aiSource           "on_device" | "cloud" | "pending"
  authorUid, authorName, createdAt (serverTimestamp), clientCreatedAt
boards/{boardId}/briefs/{briefId}      text, createdAt, postCount  (cloud situation briefs)
boards/{boardId}/matches/{matchId}     needId, offerId, reason, status
```

## Demo video (≤ 3 min)
1. 0:00 The problem: Helene outage footage/headlines, one sentence.
2. 0:20 iPhone in **airplane mode**: type a messy note → a structured card appears with the 📱 badge.
3. 0:50 A second note from the web PWA, offline in Chrome. Cards show "waiting to sync".
4. 1:20 Reconnect → cards flow into the coordinator dashboard (map plus list).
5. 1:50 Coordinator clicks "Situation brief" → ☁️ cloud summary; accepts a suggested match.
6. 2:30 Architecture slide: one SDK, on-device to cloud, Firestore offline sync, App Check, Remote Config.

## Build plan (deadline Nov 30, 2:00 PM PT)
| Day | Date | Work |
|---|---|---|
| 1 | Nov 22 | Spec, Firebase project, web scaffold, hybrid structuring working in Chrome |
| 2 | Nov 23 | Firestore offline board, Auth, App Check, resident web UI |
| 3 | Nov 24 | Coordinator dashboard: list, filters, map, cloud brief, matching |
| 4–5 | Nov 25–26 | iOS app (SwiftUI): post flow, on-device structuring, board, offline sync |
| 6 | Nov 27 | Remote Config, PWA offline, polish, empty/error states |
| 7 | Nov 28 | Hosting, README, LICENSE, seed demo data |
| 8 | Nov 29 | Record and edit video, Devpost text |
| 9 | Nov 30 | Buffer → submit before noon PT |

## Repo layout
```
web/        Vite + React + TS (resident PWA + coordinator dashboard)
ios/        SwiftUI app
firebase/   firestore.rules, indexes, remoteconfig template
```
