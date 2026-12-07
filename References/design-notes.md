# Design notes for Home Sound Alerts

This file condenses the pages in `pages/` (2026-12-01). Each point names its source. The Google, Meta and Microsoft guidance comes from other devices: Android XR glasses, VR headsets, Glass and HoloLens. Treat it as principle and check it on Spectacles.

## Where alerts live

- **Anchor alerts in the room, not on the screen.**
  - Snap: world-fixed is the default anchor. It is "flexible, simple, and native to AR". The trade-off is that content "may get left behind".
  - Microsoft: avoid "locking content to the frame like a heads-up display". Indicators "should be grounded within the user's environment, not 'attached' to the holographic frame".
  - Google: people "miss 2D messages", so put a bubble next to the thing instead of a subtitle on screen.
  - **This lens:** the doorbell card sits at the front door and the oven card at the oven. The squiggles sit on the sound source.
- **Head-following content** stays "smaller and glanceable" (Snap). Microsoft recommends tag-along content that follows "after a short delay" for menus.
  - **This lens:** only the edge pointers follow the head.
- **Distance zones (Snap):**
  - Near field, 35–60 cm: brief, glanceable controls; "limit text and visual detail".
  - Far field, 60–160 cm: larger and more detailed content.
  - About 1 m is the most comfortable distance for detailed content.
- **Usable width and height of the binocular field (Snap):**

  | Distance | Width | Height |
  |---|---|---|
  | 35 cm | 13 cm | 24 cm |
  | 55 cm | 23 cm | 38 cm |
  | 110 cm | 53 cm | 77 cm (best default) |
  | 160 cm | 75 cm | 112 cm |

  Avoid the outer edges, which only one eye can see.
- **Placement in view (Snap):** centre content in the field of view. The display is tilted down, so place content lower than on a phone.
- **Glanceability:**
  - Never fill the view (Snap).
  - At most about three windows at once (Snap).
  - Keep content simple, relevant and current, with details behind a tap (Glass).

## Off-screen alerts

- Content outside the view needs explicit guidance, because new users "may not realize they can move their head" (Snap). Give hints to "look down or around".
- Microsoft says to start with spatial audio, then add visuals. **This lens:** the user is hard of hearing, so the visual cue has to work on its own; sound can only add to it.
- Use simple directional cues, and balance them with free exploration (Microsoft).
- Ask people to move; that works better (Google AR UX).

## Colour, type and surfaces on the additive display

- **Black is transparent:** "black appears 100% transparent. It isn't a color, it's a void" (Google).
- **Dark container, bright content.** Bright surfaces cause halation (Google). Avoid dark content on white (Snap). Put a background behind text (Snap).
- **Saturated colours "disappear"** against the real world. Use desaturated accents that lean toward white (Google).
- **Type:**
  - Bold, with increased letter spacing, never thin (Google).
  - Readable minimum is about 0.6° of visual angle (Google, Android XR). Stay well above it.
- **Shadows and layering:** dark shadows convey hierarchy (Google).

## Interaction

- **Target size (Snap):** at least 2°, with at least 1° between targets. The collider can be larger than the visual.

  | Distance | Minimum | Best | Large |
  |---|---|---|---|
  | 35 cm | 1.5 cm | 2.0 cm | 2.5 cm |
  | 55 cm | 2.0 cm | 3.0 cm | 4.0 cm |
  | 110 cm | 4.0 cm | 6.0 cm | 8.0 cm |
  | 160 cm | 5.5 cm | 8.5 cm | 11.5 cm |

- **One core interaction:** pinch (Meta).
- **Feedback:** clear visual and audio feedback is "essential" for hand input. Show when a gesture is recognised and what happened (Meta). Show targeting feedback on every interactive element (Snap).
- **Comfort:**
  - No arms above heart level, no reflex-timed events, let people go at their own pace (Meta).
  - Put elements lower so arms tire less (Snap).
- **Accidental presses:** none of the pages cover a pinch landing on a button that appears under the hand. **This lens:** an option only fires for a pinch that starts and ends on it, at least 0.8 s after it appears.

## Motion and timing

- **Arrival:** Google found a 500 ms notification fade read as a "blink". A transition of "almost two seconds" invites attention instead of demanding it.
- **Input feedback:** stays instant (Google).
- **Restraint:**
  - "Motion can't be distracting or extraneous" (Google).
  - Minimise flashing (Meta).
  - Bring content in slowly (Microsoft).

## Behaviour

- **Don't get in the way:** be there when needed and out of the way when not (Glass).
- **Avoid the unexpected:** unexpected behaviour is "much worse" on a display so close to the senses. Don't notify too often (Glass).
- **First run:** offer a short intro or tooltips (Snap), and a short "task-free" period to adjust (Microsoft).
- **Don't auto-dismiss on short timers.** Let users take their time (Meta).

## Tools

- **Preview:** the Center stereo view approximates what the user sees. Interactive Preview simulates head and hands (Snap preview page).
- **LEAF:**
  - Scenarios extend `Scenario`. Await everything.
  - Interactors: `DefaultLeafInteractor`, `LeafHandInteractor`, `IKBodyInteractor`.
  - Assertions use `expect()`. Results show as `PASSED:` or `FAILED:` in the Logger.
  - No head or camera movement API is documented.
- **Samples:** none covers notifications. The closest patterns are Path Pioneer and Navigation Kit for guiding movement, and Think Out Loud for floating status panels.
