# Why control a home through Specs, when the phone already does it?

Research notes on spatial interaction with smart devices: accessibility and ease of use. December 2026.
Sources are listed at the end. Most findings come from abstracts and excerpts; check the full papers before quoting numbers.

## The short answer

The phone wins for **remote control, setup and building routines**. Glasses win for **things that happen in the room, now, at a device**:

1. knowing *where* a sound or alert is coming from,
2. controlling a device by *looking at it* instead of finding it by name,
3. doing either while your hands and eyes are busy.

The first point is the strongest. It is also the core of Home Sound Alerts. So the concept should not try to replace the phone. The phone and the Home app are where you set the home up and control it from anywhere. Specs are where the home tells you what's happening and lets you answer on the spot.

## 1. Alerts at their source: the clearest case

- **Hearing aids don't tell you where a sound is.** Jain et al. (CHI 2015) point out that hearing aids and cochlear implants can improve sound recognition but generally don't help the wearer locate a sound. In their design probe, all 24 Deaf and hard of hearing (DHH) participants found head-mounted sound visualisation useful.
- **Fixed screens fail on line of sight.** HomeSound (CHI 2020) put sound displays in four DHH homes, twice. People became more aware of their homes, but the screens only helped when people could see them. Misclassified sounds, and a smartwatch that kept vibrating, were not well received.
- **People want a visual display on the head and haptics on the wrist.** In Findlater et al.'s survey of 201 DHH participants, almost everyone wanted both visual and haptic feedback, and 75% preferred them on separate devices, e.g. haptics on a watch and visuals on a head-mounted display. A later paper found the smartwatch was the most preferred portable device of the three.
- **The home sounds people care about** are emergency alarms, people calling them, appliances, and door knocks or the doorbell (Jain et al.; Bragg et al.). These are exactly the doorbell, oven and heater in this lens.
- **Anchoring helps.** In a study by Plabst et al., notifications placed in the world at the task gave the quickest reactions, the highest preference and the lowest task load.

**What a phone can't do here:** a phone can say "Oven done". It can't show which way the oven is, light up the oven itself, or follow you there and go away when you arrive. The lens already does all of this: cards anchored at the source, edge arrows, and the alert dismissed on arrival.

## 2. Controls at the device: real, but not automatically faster

- **Direct mapping.** MIT's Reality Editor (Heun, 2014–2017) shows each object's controls on the object itself, and links objects by drawing a line between them. It starts from the same problem we have: every connected device needs its own app, list and names.
- **Fewer steps to the right device.** On a phone you unlock, open the app, find the room, then find "Hallway light 2". In the room, the device itself is the menu. Dense control pages score worst for older adults (an eye-tracking study of age-friendly smart home UIs). Big, sparse controls at the device avoid that.
- **The evidence is mixed.** The closest head-to-head study (Flick et al., SUI 2021) compared gaze, hand gestures, voice and a mobile app for a smart room. It found trade-offs, not a winner. Gaze looked promising, but gaze and gestures suffered because people weren't used to them, while voice and the app were familiar. **No study I found shows AR beating the phone outright.** The pitch should be "the right device, in the moment, without a lookup", not "faster than a phone".
- **Showing controls only when you're near** keeps the room clear. The new oven controls in the lens follow this: they appear when you're in the kitchen and can see the oven, and give way to alerts, calls and the home panel.

## 3. Busy hands, busy eyes

- Cooking, carrying and cleaning take your hands and your eyes. Google's Human I/O work detects which channels (hands, eyes, ears, voice) are free at that moment, and adapts to it. Heads-Up Computing argues the same: glasses use the hands and eyes that are still free during daily tasks.
- A phone needs your hands and full attention. A see-through display only needs a glance. A pinch, a gaze dwell or a voice command can act.
- Be careful: smart glasses can also *add* load. In a walking-and-reading study, glasses added more cognitive load than a phone. A five-day field study counted about 159 notifications a day. Keep alerts few, at their source, and one at a time, as the lens already does.

## 4. Accessibility: who gains and who doesn't

| Group | What glasses add | Watch out for |
|---|---|---|
| **Deaf and hard of hearing** | Where a sound is, what it is, and the doorbell's live video and captions where you look | False alerts and too many alerts (HomeSound). Pair with phone or watch haptics |
| **Older adults** | No small targets, no menus. The device is the button | Unfamiliar gestures (SUI 2021). Teach one gesture; offer voice |
| **Limited hand movement** | Gaze plus a dwell, or voice, instead of precise taps | Pinch still needs hand control. Gaze-dwell and voice should be first-class, not extras |
| **Temporary or situational limits** (cooking, carrying, a baby in your arms) | Heads-up, hands-free answers | Safety while moving; one alert at a time |
| **Blind and low-vision users** | Little. This is a visual medium | Voice and audio from the phone or speakers stay the right channel |

## 5. Routines and agents

- **Writing rules is hard.** Trigger-action rules ("if this, then that") are hard to get right the first time (Zhang, Ur et al., 2022: 30 people spent 84 hours debugging). Brackenbury et al. (CHI 2019) catalogued ten classes of rule bugs. People confuse *states* ("is open") with *events* ("opens") (Huang and Cakmak, 2015), and some owners are afraid of breaking their home by writing rules.
- **Language models help with writing.** An LLM chatbot that writes Home Assistant automations was rated more satisfying than a rule-based one by 56 participants (Giudici et al., 2025). Sasha (2023) turned vague requests like "make it cosy" into device actions, and catalogued its own failure modes.
- **Where glasses add value:**
  - *Making a routine from a moment.* At the oven: "do this every weekday at six". The device, the place and the time are already known.
  - *Saying "this" and "here".* "Turn *this* off when I leave" works when the glasses know what you're looking at.
  - *Showing an agent's plan in the room before it acts.* The lights it will dim glow faintly and the heater shows its new setting, then you confirm. This answers the rule-bug problem: you *see* what will happen, where it will happen.
- **What stays on the phone:** browsing and editing many routines, the conditions, sharing with the household. On Vision Pro, Apple itself keeps creating scenes and automations to iPhone, iPad or Mac.

## 6. Limits to be honest about

- **Battery, field of view and wear time** limit all-day use.
- **Social acceptability and privacy:** non-owners worry about cameras and bystanders (Australian survey, 1,037 people; CHI '26 bystander study).
- **The display adds light.** On Specs, panels are see-through, and bright things behind them show through (the oven's lit window does, in our preview). Dark scenes and solid fills don't exist.
- **Nothing works when you're away.** Remote control, the doorbell when you're out, and setup stay with the phone and the Home app.

## What this means for the concept

1. **Lead with spatial awareness, not remote control.** The story is "the home shows you where things are happening, and you answer there": doorbell at the door, oven at the oven, snow warning at the heater.
2. **Controls at the device when you're near; the Home panel for everything else.** The oven controls now work this way. Next could be the heater (look at it to set the heating) and each light.
3. **Two ways in for every action.** Pinch, plus gaze-dwell or voice, for people with limited hand movement.
4. **Pair with a haptic device.** Specs has no vibration. A phone or watch buzz with the visual in the glasses matches what DHH users asked for.
5. **Fewer, better alerts.** Keep one alert at a time and priorities. Let the user tune which sounds alert them.
6. **Routines made from a moment, approved in place.** "Make this a routine" on a device's controls, and an agent that proposes a routine and previews it in the room before it runs.
7. **Test it against the phone.** Two simple measures: time to find and control a named device (phone vs. look-and-pinch), and time to reach a sounding device (phone notification vs. anchored alert). Run it with DHH participants.

## Sources

- Jain et al., *Head-Mounted Display Visualizations to Support Sound Awareness for the Deaf and Hard of Hearing*, CHI 2015 — https://dl.acm.org/doi/10.1145/2702123.2702393
- Guo et al., *HoloSound*, ASSETS 2020 — https://par.nsf.gov/biblio/10265881
- Jain et al., *HomeSound: An Iterative Field Deployment of an In-Home Sound Awareness System for DHH Users*, CHI 2020 — https://makeabilitylab.cs.washington.edu/project/homesound/
- Jain et al., *Exploring Sound Awareness in the Home for People who are Deaf or Hard of Hearing*, CHI 2019 — https://faculty.washington.edu/leahkf/pubs/CHI2019_HomeSoundWoZ.pdf
- Findlater et al., *DHH Individuals' Preferences for Wearable and Mobile Sound Awareness Technologies*, CHI 2019 — https://makeabilitylab.cs.washington.edu/media/publications/Findlater_DeafAndHardOfHearingIndividualsPreferencesForWearableAndMobileSoundAwarenessTechnologies_CHI2019.pdf
- *Bigger than the EAR BOX: XR Accessibility Research for DHH Communities* (review) — https://arxiv.org/pdf/2609.11706
- Flick et al., *Trade-offs in AR User Interfaces for Controlling a Smart Environment*, SUI 2021 — https://par.nsf.gov/biblio/10323634-trade-offs-augmented-reality-user-interfaces-controlling-smart-environment
- Heun, *The Reality Editor*, MIT Media Lab — https://www.media.mit.edu/projects/reality-editor/overview/
- *An Eye-Tracking-Driven Evaluation Framework for Age-Friendly Smart Home Interface* — https://www.mdpi.com/2076-3417/16/11/5454
- *Optimizing mobile app design for older adults: systematic review* — https://pmc.ncbi.nlm.nih.gov/articles/PMC12350549
- *Scoping review of integrated smart home technology supporting older adults and people with disabilities* — https://www.researchgate.net/publication/407271485
- Zhang, Ur et al., trigger-action debugging in a 3-D smart home simulator (2022) — https://par.nsf.gov//servlets/purl/10387467
- Brackenbury et al., *How Users Interpret Bugs in Trigger-Action Programming*, CHI 2019 — https://par.nsf.gov/biblio/10106413
- Huang and Cakmak, *Supporting Mental Model Accuracy in Trigger-Action Programming*, UbiComp 2015 — https://hcrlab.cs.washington.edu/assets/pdfs/2015/huang2015ubicomp.pdf
- King et al., *Sasha: Creative Goal-Oriented Reasoning in Smart Homes with LLMs* — https://arxiv.org/abs/2305.09802
- Giudici et al., *Generating HomeAssistant Automations Using an LLM-based Chatbot* (2025) — https://arxiv.org/abs/2505.02802v1
- Plabst et al. (via dissertation on AR notifications) — https://api.mountainscholar.org/server/api/core/bitstreams/fc67bd54-963f-4df8-ad22-64f0032f7c87/content
- *Five-day in-the-wild observation of notifications on smart glasses* — https://doi.org/10.1145/3756884.3765976
- *Walking and Reading with Smart Glasses and Mobile Phones: A Dual-Task Paradigm* — https://www.tandfonline.com/doi/full/10.1080/10447318.2023.2254616
- Google Research, *Human I/O: Detecting situational impairments with LLMs* — https://research.google/blog/human-io-detecting-situational-impairments-with-large-language-models/
- *Heads-Up Computing* — https://arxiv.org/pdf/2305.05292
- *Exploring social perceptions of everyday smartglass use in Australia* — https://www.ncbi.nlm.nih.gov/pmc/articles/PMC11530075/
- Apple, *Home on Apple Vision Pro* — https://support.apple.com/guide/apple-vision-pro/home-dev26039f68/visionos
