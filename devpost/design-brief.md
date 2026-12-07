---
status: approved
---

# Design brief: Home Sound Alerts (default name)

## The one spatial moment
My flatmate is in his room without his hearing aid and can't hear the doorbell. A notification appears in front of him, and squiggly lines on the edge of his view point through the wall toward the front door. He opens the doorbell camera feed on a small screen in his glasses and has a short video call with the delivery driver: the driver says hi, he answers "Hi, I'm coming". On his way to the door, the house sounds he can't hear (a knock, the door opening, footsteps) show as small squiggles on whatever is making them. Later the oven finishes in the kitchen, out of sight, and squiggles point him there.

## Why it belongs on glasses
- Uses: draws in the world, leaves your body free, shares your view
- Why it's better than the phone or laptop version: the alerts point to where the sound really is in his home, even through walls, and sounds show up on the thing making them, so he notices them without looking down at a phone he might not be holding. He sees who is at the door and answers without leaving his room.

## Product or overlay
- Type: overlay. It responds to devices and sounds in his home.
- What the real version would sense: smart home devices sending events (a video doorbell with a camera, an oven that says it's done), plus everyday house sounds (knock, door opening, footsteps).
- Stand-in for the preview:
  - **Scripted story on a timer:** the doorbell rings about 5 seconds after start (default). The house sounds play as he heads to the door. The oven finishes later, about 45 seconds after start (default). No real devices and no sound recognition.
  - **Device locations:** the front door and the kitchen oven are fixed spots in the virtual home (see Where things live). Each has a small marker so it's obvious in the scene.
  - **Doorbell camera feed:** a short pre-made clip of a delivery driver at the door, with his voice, playing on the camera screen. He wears a plain uniform: no real company name or logo.
  - **Talking back:** an "I'm coming" button on the camera screen stands in for speaking. Pinching it plays his reply ("Hi, I'm coming") and the driver answers once (default: "Great, I'll wait here").
  - **House sounds:** the knock, door opening and footsteps are timed in the story, each shown on its source with a matching sound.
- Visual language: squiggly lines for sound, inspired by Beyond Hearing (Chun-Te Ho, Royal College of Art / Imperial College London, 2022). Credit them in the video and README.

## Where things live
- The user: in his own room at the start, standing or sitting, looking ahead.
- Front door: next to the living room, out of sight through the wall, about 3 m away behind him to his left (default).
- Kitchen oven: in another room, out of sight through the wall, about 4 m away to his right (default).
- Notification card: about 50 cm in front of him, a little below eye level, facing him (default). About 20 x 8 cm (default).
- Edge squiggles: on the left or right edge of his view, on the side the sound is coming from, while the source is out of view. When he turns to face it, they move onto a small marker at the device's real spot.
- Doorbell camera screen: a small video call screen, about 25 x 15 cm (default), about 55 cm in front of him, a little below eye level, facing him. It follows him gently as he walks to the door (default).
- Sound squiggles on objects: small, on or just above the thing making the sound (the door, the floor for footsteps, the oven). About 10 to 20 cm (default).

## Hands and input
- Open an alert: pinch the notification card.
- Doorbell options: two big buttons, **View camera feed** and **Cancel**.
- Oven alert: information only, with **Cancel** to close it.
- On the camera screen: an **I'm coming** button to reply, and **Cancel** (end call) to close the screen.
- Cancel closes that alert or screen and its squiggles.
- Walking to the door: he walks there himself (WASD in Interactive Preview).
- Targets are big and highlight when aimed at.
- Voice: none. Buttons stand in for speaking.
- All panels and buttons use Snap's Spectacles UI Kit.

## When things show
- Doorbell notification: shows when the doorbell rings, with edge squiggles toward the door. Stays until he opens it or cancels it.
- Doorbell options: show when he pinches the notification.
- Camera screen: shows when he picks View camera feed; closes on Cancel (end call).
- House sounds: each squiggle shows only while its sound is happening (about 1 to 2 seconds, default), then fades away.
- Oven notification: shows when the oven is done, with edge squiggles toward the kitchen. Stays until he cancels it.
- If something needs attention out of view: squiggles on the edge of his view on the side it's on, plus a short alert sound.

## Done criteria
Each one can be checked in Lens Studio's preview.
1. About 5 seconds after the preview starts, a doorbell notification appears in front of me, with squiggles on the edge of my view pointing toward the front door.
2. Pinching the notification shows View camera feed and Cancel. Cancel closes the alert.
3. View camera feed opens a small video call screen in front of me with the delivery driver's video and voice saying hi. Pinching "I'm coming" plays the reply, and Cancel ends the call and closes the screen.
4. As the story plays, the house sounds (knock, door opening, footsteps) show as small squiggles on their source in the room.
5. Later, an "Oven is done" notification appears, with squiggles pointing toward the kitchen out of sight. Cancel closes it.

## Out of scope
- Real smart home devices, real doorbell video, and real sound recognition.
- Controlling appliances. Everything is informational, except replying at the door.
- Unlocking the door from the glasses. He walks to the door and opens it himself.
- Live speech or two-way audio. Replies are a button.
- Recording or saving anything.

## Risks and open questions
- The delivery driver clip: needs a short clip of a consenting person (or a generated stand-in) with no real company branding.
- Hearing the driver: assumes the Specs speakers are loud enough for him. For stronger hearing loss, captions under the camera screen would be a backup (not in this version).
- Feel unproven: whether edge squiggles are noticeable without being distracting, and whether pointing "through the wall" makes sense to him in a real home.
- Direction to the door and kitchen assumes the Lens knows where those devices are. A real version would need them placed once in his home.

## Build notes for CLAD
- Build for SPECS so it runs and can be demonstrated in Lens Studio's preview. No SPECS device is available.
- Use Spectacles Interaction Kit (SIK) and UI Kit for all interactions, so they work with the mouse in Interactive Preview and with LEAF.
- Build any stand-in exactly as described above, and keep it obvious in the scene.
- Use real-world scale in centimeters. Keep content inside the user's view during the main task.
- The display is additive: black renders as transparent. Don't rely on black or very dark content to be seen; keep text light and readable from where the user stands.
- Get the basic flow working first, then add detail.
- Write LEAF scenarios for each done criterion, run them in preview, and report which pass. Say which criteria have no test.
- Don't record, identify, or follow people.

## After the build: judge it
This part is for you, after CLAD finishes.

1. **Does it work?** Ask your agent which LEAF tests passed and which done criteria have no test.
2. **Walk around it.** Open the preview in Interactive Preview. Use WASD to move, Q and E to go down and up, and right-drag (or hold Shift) to look around. Clicking acts as a pinch. Stand where a user would and look at the task.
3. **Ask the three questions.**
   - Does it use what I'm looking at?
   - Does it put something in my space, where it belongs?
   - Does it free my hands or let me keep my eyes up?
   - Would it be just as good on a phone? If so, what would make it need the glasses?
4. **Check comfort.**
   - Everything I need is in view while I do the task. Nothing sits at the edges, behind me, or stuck to my face.
   - Every control is within reach of someone standing there.
   - Text reads easily from where I stand. No dark UI disappearing.
   - Things show when needed and get out of the way.
5. **Label what you know.** Write "logic proven" next to anything the tests and preview show working, and "feel unproven" next to anything only real glasses could tell you (comfort over time, real hand tracking, real recognition).
6. **Fix with design notes, not code.** Tell your agent what to change in design terms, for example: "Move the step card 15 cm lower and next to the pan. Make the Next button twice as big. Re-run the tests." If a fix takes under a minute, like nudging a panel, do it yourself in the scene.
7. **Submit.** Record a video under 3 minutes of your Lens in the preview, public on YouTube. Make your repo public with your Lens Studio project and this `devpost/` folder. Details are on the hackathon site: https://learn-specs.devpost.com/resources
