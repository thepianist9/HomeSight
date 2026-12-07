# HomeSight: Devpost submission text

## Name
HomeSight

## Tagline
The sounds of your smart home, shown where they happen.

## Elevator pitch (200 characters)
HomeSight brings your smart home into view on Snap Spectacles: alerts appear where you are, and a pinch, a look or a few words control your favourite devices, smarter and more accessible for everyone.

## What it does
HomeSight is a Snap Spectacles Lens that makes controlling your home smarter and more accessible. It turns the sounds and signals of a smart home into things you can see, right where you are.

- **Alerts come to you.** The doorbell, a knock, a timer or a fridge left open appear as a small alert in view, with an arrow toward where it is happening, so you notice it while working, relaxing or listening to music.
- **Answer the door from anywhere.** The doorbell camera opens as a live call in your glasses. In our demo a real phone outside a real door is the doorbell camera: a friend rings, and we answer and talk from the desk.
- **Every device, one simple gesture.** Each device shows a small circle when you look around a room. Pinch it to open its controls at arm's length; or look at it for a moment to open it hands-free.
- **Ask the home.** A local AI agent understands everyday requests like "Turn on my desk lamp" or "Turn everything off", and shows a quiet note at each device it changed, with Undo.
- **It notices context.** When snow is forecast, a weather alert appears at the window and offers to turn on the heating.

## Who it's for
Anyone who wants a smarter, more accessible home: people who don't always hear the doorbell, a knock, the oven timer or a fridge alarm, because they're in another room, wearing headphones, focused on work, or can't rely on hearing. HomeSight shows these moments where you are, and lets you act on them with a pinch, a look or a few words.

## How we built it
- Lens Studio (TypeScript), Spectacles Interaction Kit and UI Kit, tested in the Lens Studio preview with the Spectacles simulation.
- A simulated smart home (Node.js) with sensors, a HomeKit bridge, and a doorbell page that turns any phone on the home network into a live doorbell camera.
- A local language model (Ollama) for the home agent, so requests stay on the device.
- The preview room is a photoreal Gaussian-splat home, so alerts and controls sit on real-looking furniture and devices.

## What we learned
- **Less is more on a see-through display.** Dark colours are transparent on Spectacles, so panels need light edges and text; and only the centre of the view can show content, so everything important must open in front of you, at arm's length.
- **Use gaze sparingly.** Opening things by looking is great when your hands are full, but too many gaze triggers feel jumpy. One look-to-open, with pinch and voice for the rest, felt most natural.
- **Alerts should come to you, then point the way.** Early versions drew squiggles on the objects making sound; we found an alert in view, with a small arrow toward the source, reads more clearly.
- **Real hardware makes it real.** Streaming a phone at a real door into the Lens made the doorbell moment believable in a way a pre-recorded clip could not.

## Built with
Lens Studio, TypeScript, Spectacles Interaction Kit, Spectacles UI Kit, Node.js, WebSockets, HomeKit (HAP), Ollama

## Credits
- Preview home: "Evermotion Archinterior" (Unreal → 3D Gaussian splat) by Walhar Gohar Mangi, CC BY 4.0, https://superspl.at/scene/3b3de8bc (used in the Lens Studio preview only; not included in the repo).

## Links
- Repo: https://github.com/thepianist9/HomeSight
- Video: (YouTube link)

---

## YouTube
**Title:** HomeSight: the sounds of your smart home, shown where they happen (Snap Spectacles)

**Description:**
HomeSight is a Snap Spectacles Lens that makes controlling your home smarter and more accessible. Alerts from the doorbell, the kitchen and the weather come to you in view; you answer the real front door from your desk with a live call, control any device with a pinch, a look or a few words to a local AI agent, and turn everything off at the end of the day.

Recorded in the Lens Studio preview with the Spectacles simulation. The doorbell call is live from a phone at a real door.

Code: https://github.com/thepianist9/HomeSight
Preview home: "Evermotion Archinterior" by Walhar Gohar Mangi, CC BY 4.0 (superspl.at/scene/3b3de8bc).
