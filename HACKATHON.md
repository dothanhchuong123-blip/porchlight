# #BuildHybridAI Hackathon — Brief

Devpost: https://firebasehybridaihackathon.devpost.com (rules: /rules)
Discord: https://discord.gg/Mfbaz3AaC → #hackathon-help, tag #BuildHybridAI

## Key dates (Pacific Time)
| What | When |
|---|---|
| Submission period | Nov 11, 2026 1:30 PM → **Nov 30, 2026 2:00 PM PT (hard deadline)** |
| Quota account Sprint 3 (final) | Request by Wed Nov 25, 10:00 AM PT → account sent Fri Nov 27 (valid 4 days) |
| Judging | Dec 10 – Dec 16, 2026 |
| Winners announced | ~Dec 21, 2026 |

## The core ask
Build a Gen AI app with the **Firebase AI Logic Hybrid Inference SDK**: prompts run **on-device** when a local
model is available, and **fall back to the cloud** when not.

Platforms (at least one):
- **Web (Chrome)** — Gemini Nano via Firebase AI Logic (web app or Chrome extension)
- **Android** — Gemini Nano 4 via Firebase AI Logic
- **iOS** — Apple Foundation Models via Firebase AI Logic

**Multi-platform apps get "strong consideration" for the Grand Prize.** An outstanding single-platform app can still win.
Submissions are associated with the ONE platform selected on the form (organizers may reassign).

## Hard requirements
- Firebase AI Logic used at runtime (imported AND called in code — not just in README)
- **App Check is required** (debug tokens OK in submission)
- Encouraged: Remote Config, Firestore, Authentication
- Public GitHub/GitLab repo with **open-source LICENSE file** visible in About (Apache preferred)
- Repo must include all source, assets and setup instructions, plus the value proposition
- **Demo video ≤ 3 min**, public on YouTube, English (or English subtitles), showing the app running on its platform(s)
- Text description: how Firebase AI Logic is used, features, value proposition
- Existing apps OK if significantly updated — must summarize what was built during the period
- App must be free. Multiple projects allowed if substantially different.
- Strongly encouraged: a hosted / testable URL (web UI, extension, app build)

## Judging criteria
1. **Technological Implementation** — how well built; how effectively it uses hybrid inference
2. **Design** — complete, coherent product, not a tech proof-of-concept
3. **Potential Impact** — credible, specific case for a real problem + real audience, backed by what's demonstrated
4. **Quality of the Idea** — creative, non-obvious use of Firebase AI Logic; genuine understanding of the problem space

## Prizes ($30,000)
| Prize | Cash | Extras |
|---|---|---|
| Grand Prize | $10,000 | Interview, featured blog post, social mention |
| 1st Runner Up | $7,000 | Interview, featured blog post, social mention |
| 2nd Runner Up | $4,000 | Social mention |
| Best iOS App | $3,000 | Social mention |
| Best Android App | $3,000 | Social mention |
| Best Web/Chrome App | $3,000 | Social mention |

## Google Account Quota (optional — for image gen etc.)
Form: https://forms.gle/uPcDhaYW3iVo2AYw5. Needs Devpost registration + ID verification. Account valid 4 days;
you pay anything beyond the quota. Text inference with Firebase AI Logic is free within usage limits.

## Resources
- Hybrid docs: https://firebase.google.com/docs/ai-logic/hybrid
- Web: https://firebase.google.com/docs/ai-logic/hybrid/web/get-started
- iOS: https://firebase.google.com/docs/ai-logic/hybrid/ios/get-started
- Apple Foundation Models: https://firebase.google.com/docs/ai-logic/apple-foundation-models-framework/get-started?api=dev
- Android video: https://www.youtube.com/watch?v=UHYXjmWW0PQ
- Gemini Nano direct access (Android): https://developers.google.com/ml-kit/genai/prompt/android/get-started
- Chrome hybrid prompting: https://developer.chrome.com/docs/ai/firebase-ai-logic
- Blog — understanding hybrid: https://firebase.blog/posts/2025/10/understand-ai-logic-hybrid-inference/
- Production checklist (App Check, Remote Config, Firestore, Auth): https://firebase.google.com/docs/ai-logic/production-checklist
- Models: https://firebase.google.com/docs/ai-logic/models
- Firebase Agent Skills (works with Claude Code): https://firebase.google.com/docs/ai-assistance/agent-skills
- Build Session recording (Cynthia Jiang): https://youtu.be/lEsZMYkftiU
- Inspiration: Karrot translation case study; Finnish IT & Jojo Apps (AI Logic TTS)
- Organizer free-tier ideas: Live API voice/camera coach; PDF reader + TTS; multiplayer AI tabletop GM + TTS

## Idea research notes (Nov 22, 2026)
SDK facts that shape ideas:
- iOS hybrid: on-device is text only, runs in the foreground only, supports structured output and function calling, labeled Experimental. `modelVersion` on the response shows which model ran.
- Android on-device: 4000-token request cap, aim for under 256 output tokens, only English and Korean validated.
- Web on-device: desktop Chrome only, needs ~22 GB of disk plus a GPU with more than 4 GB VRAM (or 16 GB RAM). Prompt API languages: en, ja, es, de, fr. Most judges' laptops may hit the cloud fallback.
- So on-device fits: short, structured, high-frequency, offline tasks. Long or rare jobs go to the cloud.

Already crowded (avoid):
- Fake-review checkers: Fakespot shut down Jul 2025 and ReviewMeta looks dead, but Review Guardian already runs on Gemini Nano, plus several others
- School-flyer → calendar parsers: Flyer Pocket, Kindrly, ParentFlow, Plancove, ClarityView
- Offline survival/prepper chatbots: Prepper AI, OffGrid AI, Survival LLM, Prepared, and others
- AI feed filters: Bouncer, Sharp, DetoxAI
- Visa-sponsorship job filters: VisaCheck for LinkedIn, Handshake, Interstride

Past Chrome Built-in AI Challenge winners (don't repeat these):
- 2025: Nutshell (hands-free browsing), AAC Board AI, Phonaify (pronunciation), Pet Shelter App, Mentelo (voice tech support), Trail (offline hiking, Best Hybrid), BrowseBack, EduAdapt, Helix AI, Marionette, Turing Werewolf
- 2024: Mochi, WP assistant, Crooked Tankard, Opale, Orma, BrowseGraph
- Pattern: a narrow real audience plus a concrete offline or privacy reason.

Leading candidate: an offline-first neighborhood disaster needs board (see the session discussion). Evidence: after Hurricane Helene (2024), parts of western NC had spotty cell service for about 2 weeks.

## Submission checklist
- [ ] Working app on chosen platform(s), with App Check enabled
- [ ] Hosted URL / installable build for judges
- [ ] Public repo + LICENSE (Apache-2.0) + README (setup, architecture, value prop, where AI Logic is called)
- [ ] ≤ 3 min YouTube demo (public, English)
- [ ] Devpost text description; platform category selected
