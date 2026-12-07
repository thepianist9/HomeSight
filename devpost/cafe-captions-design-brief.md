---
status: approved
---

# Design brief: Cafe Captions (default name)

## The one spatial moment
I'm talking with a friend at a cafe. While they talk in Spanish, live captions fill in next to them a few words at a time. When I tap Translate, the captions switch into my language (English) so I can follow along without looking down at a phone.

## Why it belongs on glasses
- Uses: shares your view, draws in the world, leaves your body free
- Why it's better than the phone or laptop version: the captions sit right next to the person talking, so I keep my eyes on my friend instead of looking down at a screen, and my hands stay free for my coffee.

## Product or overlay
- Type: overlay. It responds to someone talking.
- What the real version would sense: a person or object (such as a radio) speaking near me, plus live speech-to-text and translation.
- Stand-in for the preview:
  - **Speaker (changed during the build):** a real person talking in a real cafe. The video is `PreviewVideos/cafe_friend.mp4`: the clean first 18 seconds of the learner's own Synesthe recording, cropped square with her original sound, and it loops. The caption is pinned just under her face. This is the default: the Preview is set to that video and "Real Person Video Mode" is on. The virtual voxel friend was removed. The virtual chair, table and cup are still in the scene but hidden in this mode. She speaks Hindi. The Preview doesn't play a video's sound, so the Lens plays her voice (`Assets/Audio/CafeFriendVoice.mp3`) in a loop. In this mode, Live mic starts on its own, and the captions come only from Snap's speech recognition hearing her voice through the laptop mic. Translate off shows her words in Devanagari; Translate on shows the reading language. The prepared Spanish conversation is only used in the 3D-cafe mode (checkbox off), which the LEAF tests use. Check she's happy to appear in the public demo video.
  - **Speech:** a pre-written sample conversation. The friend is catching up with me in Spanish. The friend talks on their own, one sentence after another, with a short pause between sentences. Each sentence plays as an audio clip if one can be generated; if not, a "talking" indicator shows on the friend. The caption text is timed to the line.
  - **Translation:** English (and German) translations of every line are written ahead of time.
  - **Bonus, live microphone:** also try real-time captions from the laptop microphone. The user speaks (for example in Spanish), speech-to-text turns it into a caption in the same caption box, and AI translation translates it into the reading language when Translate is on. If speech-to-text or translation doesn't work in the editor, the Lens falls back to the prepared conversation without breaking. The demo must never depend on the live mode.

## Where things live
- Where the user is looking during the main task: at the friend's face, across the table, about 1 m away (default).
- Virtual cafe table: a real-size table, about 75 cm tall (default), in front of the user at start.
- Virtual friend: seated on the far side of the table, about 100 to 120 cm from the user (default), facing the user.
- Caption box: starts just below the friend's face (default) and turns to face the user. About 35 cm wide by 10 cm tall (default), showing 2 lines (default). Light text on a soft, light-edged background, not dark. The user can grab it and drag it anywhere they find comfortable to read.
- Settings icon: small but easy to pinch, about 4 cm (default), on the top-right corner of the caption box (default). It moves with the box.
- Control panel: opens about arm's length in front of the user (about 55 cm, default), a little below eye level, facing the user. About 25 x 20 cm (default). When closed, it scales down back into the settings icon.

## Hands and input
- Move the caption: grab and drag the caption box.
- Open the control panel: pinch the settings icon on the caption box.
- Translate: a big toggle button on the panel. Off shows the friend's original words (Spanish). On shows everything in my reading language.
- Choose my reading language: big buttons on the panel for English (default selected), Spanish and German (default list).
- Live mic (bonus): a big toggle on the panel (default) that switches between the prepared conversation and live captions from the microphone. Off by default. If live captions aren't available, the toggle says so and the prepared conversation keeps playing.
- Close the panel: a close button on the panel. Pinching the settings icon again also closes it (default).
- Targets are big and highlight when aimed at.
- Voice: none.

## When things show
- Caption box: shows when the friend starts talking. Text fills in a few words at a time, like live captions. When the 2 lines are full, the oldest line scrolls up and a new line starts. The box fades out after 3 seconds of silence (default) and comes back when the friend talks again.
- Settings icon: shows whenever the caption box shows.
- Control panel: shows only after pinching the settings icon, and hides when closed.
- Translation: the change applies right away, including the line currently showing.
- If something needs attention out of view: none. The caption stays next to the friend, or wherever I dragged it.

## Done criteria
Each one can be checked in Lens Studio's preview.
1. When the preview starts, the person in the preview video starts "talking" on their own. A Spanish caption fills in a few words at a time just below their face, and new lines replace old ones as the conversation goes on.
2. After the friend stops talking, the caption fades out within about 3 seconds and comes back when they talk again.
3. Pinching the settings icon on the caption box opens the control panel in front of me. Pinching close shrinks it back into the icon.
4. With English selected, pinching Translate on the panel switches the captions to English. Pinching it again switches them back to Spanish.
5. I can grab the caption box and drag it to a new spot, and new captions keep appearing there.
6. Bonus (not required to pass): with Live mic on, speaking into the laptop microphone shows my words as a caption, translated when Translate is on. If live mode isn't available in the preview, turning it on shows a clear message and the prepared conversation keeps working.

## Out of scope
- Real speech recognition from a real conversation, and recognizing real faces or objects (such as a radio).
- Saving, recording or replaying what anyone says. Captions are shown live, then they're gone.
- Identifying who is speaking.
- A German conversation. German is only a reading-language option in this version.
- Gestures for opening the panel. A pinch on the settings icon does that job.

## Risks and open questions
- Live speech-to-text and live translation aren't proven in the preview. They're attempted as a bonus from the laptop microphone, and the demo is carried by the prepared conversation and translations.
- Captioning a real friend's voice through the glasses can only be proven on real SPECS.
- Feel unproven: whether 2 lines at this size are comfortable to read across a real cafe table, and whether reading captions while keeping eye contact feels natural.
- If the user drags the caption far from the friend, it may drift out of view. Not handled in this version.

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
