# Learn AR with SPECS: design guidance

Check every iteration of the Lens against this page.
Sources: the hackathon page (learn-specs.devpost.com), the concept video (transcript in `learn-specs-concept-video-transcript.txt`), the Round 1 gallery (learn-specs-10-26.devpost.com), and the Lens Studio docs. Saved 2026-11-24.

## Hard rules (to be eligible)

- **New project:** started in the submission period. Old ideas are fine, old code is not, so no Synesthe Unity code.
- **Planned with the skill pack:** `npx skills add challengepost/learn-specs --all -y`, then "Run the plan-lens skill". The planning docs go in `devpost/` at the repo root.
- **Built with CLAD:** through the CLAD plugin and the Lens Studio MCP, in Lens Studio. On sign-in trouble with 5.24, use 5.23.2.
- **Runs in the Lens Studio preview.** No glasses needed.
- **Submission:**
  - A public YouTube video under 3 minutes, with a screen recording of the preview and ideally the design process. Reviewers don't run the project, so the video must show it working end to end.
  - A repo: public, or private and shared with the two Devpost addresses given on the page.
  - A short description: what it does, who it's for, what you learned.
- **Deadline:** Dec 7, 2026, 5:00 pm EST. Live review on Dec 3 at 12 pm ET: post in the Discord channel #devpost-learn-feedback, tagged "Learn AR with SPECS" and "Will It Ship".
- **Account steps are the user's own:** Devpost registration, Snap sign-in, tokens and posting.

## Judging (equal weight)

| Criterion | The question to pass |
|---|---|
| Design | Is it a complete, coherent product, not a technical proof of concept? |
| Technical | Is it built well, and does it make good use of CLAD, Lens Studio and the MCP? |
| Innovation | Is it creative, and different from existing concepts? |
| Presentation | Does the video show it working end to end? Does it say what problem it solves, for whom, and why it matters? Is it easy to follow? |

## The design test (from the concept video)

The best apps combine all three abilities of glasses:

1. **Shares your view.** The camera sees what you see. In the preview, mock the recognition: assume the object is already recognised and build on top of it.
2. **Draws in the world.** Content sits on the thing it's about, at real size, in the real place.
3. **Leaves your body free.** Hands stay free and eyes stay up, so you keep doing the real thing.

Rules:
- No website floating in front of your face. Put information on the thing it's about.
- Don't show everything at once; show things only when they're needed.
- Pinch is the new click. Use few, big, forgiving targets and no small buttons.
- Keep content where the user is already looking, never in the corner of the eye.
- Make it comfortable: nothing that tires the eyes, neck or arms.
- It must clearly beat the laptop or phone version of the same app.
- Make a real app you'd keep using, not a demo that's cool for a few seconds.

## What Round 1 winners did

- **Footlight** (1st, Parkinson's freezing of gait): lines placed on the floor at the walker's step length, with a beat.
- **SkyHangar:** live flight data, aiming with gaze, pinch-pull-throw, edge arrows, radar.
- **AcousticMirror:** a sound-reflection simulation shown as rays, panels that snap to walls, real numbers.
- **Eyes Up** (finalist): gaze scoring, a recap, and a better second run.

Their patterns:
- One specific person with one specific problem.
- Precise numbers in the design: 22 cm, 0.68 s, 3.2 ms, 157 Hz.
- Every point in the brief is a LEAF scenario that passes in the preview, and the screenshots show it (for example "10 of 10 scenarios, 198 tests").
- The images let a judge understand the project in 60 seconds: the idea, why it needs glasses, the payoff, the loop, and the proof.
- A loop: try, recap, try again, better.
- Sound can carry an entry; AcousticMirror needed no camera.

## What the preview can and can't do

- **Can:** walk pre-made rooms with WASD, place things on surfaces, simulated hands (pinch, grab), the Mac mic, physics, spatial audio, AI services through the Remote Service Gateway.
- **Can't:** a real camera feed (getCameras is empty), so mock the recognition step.
- **Still to verify on day 1:** whether the ASR module and Microphone Audio get the Mac mic in the preview, and which room environments have surfaces.

### What the skill pack says (preview-limits.md, Oct 2026)

- **Voice commands may not work in the preview.** Give every voice action a button that does the same job.
- **AI answers** may work in the editor, but keep a hard-coded fallback so the demo never depends on them.
- **Real surfaces:** use a virtual table, wall or floor the Lens provides.
- **Outside data:** use hard-coded samples.
- **Can't be shown, so keep them out of the done criteria:**
  - Two-hand or custom gestures, and hand speed or pose.
  - Live camera vision.
  - Memory or anchors that persist between sessions.
  - Two people sharing a Lens.
- **LEAF tests** can press buttons and simulate pinches and grabs on SIK (Spectacles Interaction Kit) objects, so build the done criteria on those.
- **CLAD can generate 3D models and sounds.**
- **Scope:** one spatial moment done well is a whole project.

### How plan-lens runs the interview

The skill leads a learner-led interview of 6–8 open questions; the learner makes the decisions. The topics, in order:

1. The idea.
2. The spatial moment.
3. Product or overlay.
4. Where things live: arm's length to about 2 m away, a little below eye level, inside the view.
5. Hands.
6. When things show.
7. 3–5 done criteria you can check in the preview.

It writes `devpost/design-brief.md`. Then clear the chat and paste: "Read devpost/design-brief.md and build it for SPECS. Follow the brief closely. Get the basic flow working first, then add detail. Write and run LEAF tests for each done criterion, and tell me which pass."

## SPECS facts worth using

- 6 mics, 51° field of view, about 132 g.
- The ASR module (40+ languages, needs internet) rejects bystander speech.
- Remote Service Gateway: OpenAI (Realtime voice, text-to-speech), Gemini Live, Snap3D, Imagen, Lyria.
- World mesh, hit tests, spatial anchors, Audio Analyzer.
- NDK 1.3.0 offers a mic source that picks up other people's speech only.

## Our constraints

- Stay clearly different from Synesthe (speaker captions for Deaf people). That idea is public on the Meta Devpost and is the Brussels plan.
- Build skills that carry into the Brussels SPECS hackathon (Dec 10–11): speech, placing things in the room, pinch, gaze, the AI services.
- Avoid unverified claims in the video and description. Speech recognition means "understood you", not "pronunciation score".

## Candidate ideas (as of 2026-11-24)

- **Room Words** (lead): learn French on your own furniture. Look, and the word appears with its sound coming from the object; grab the label and stick it on; say the word; the Lens quizzes you ("trouve la fenêtre !"); a chaos round where the labels fall off; a recap map. Object recognition can be mocked.
- **Dual Subs:** French audio (radio, TV) subtitled where the sound comes from, in French and English; pinch a word to save it to a jar, then a quiz. Best reuse for Brussels.
- **Read It Alive:** read a French story aloud and the room acts it out (Quaternius CC0 models, tweens, VFX).
- **Tongue Twister Arena:** fun, but fast speech breaks recognition. Best kept as a bonus round.

## Checklist for each iteration

- [ ] Does it pass all three abilities (shares your view, draws in the world, body free)?
- [ ] Is there no floating panel, and is everything on the thing it's about?
- [ ] Is it one person with one problem, in one sentence?
- [ ] Are there precise numbers in the brief (sizes, distances, timings)?
- [ ] Does every point in the brief have a passing LEAF scenario?
- [ ] Are there big pinch targets, and is content where the user is already looking?
- [ ] Can a judge get it in 60 seconds from the video and images?
- [ ] Is there a loop of try, recap, try again?
- [ ] Is it clearly different from Synesthe and from the Round 1 projects?
- [ ] Is all the code new, and are the `devpost/` planning docs in the repo?

## Already done on r/Spectacles (checked 2026-11-24, from search snippets)

Reddit blocks direct reading, so these come from search results only.

- **Language learning from room objects:**
  - "Learn in a Room: Turn Real Objects into Language Lessons".
  - "LingoSpecs", which has had a big update.
  - So Room Words as planned is not new.
- **Captions and translation:**
  - "After Hello: ASL and speech captions on Spectacles".
  - Snap's own Translation Lens (June OS update).
  - "Bebel AR", a translator.
  - A food and travel translator with a currency converter.
- **Hands-free instructions and recipes:** several Lenses, plus Echoes and On Task in Round 1.
- **Others:**
  - A FigJam-style table canvas (EyeCanvas).
  - Room-scale walk-on Minesweeper.
  - Stray Catch (framing real stray cats).
  - A Día de Muertos altar.
  - AI fashion design.
  - SpecsRider.
  - Remote assistance with a web portal.
- **Monthly community challenges** run on the subreddit.
