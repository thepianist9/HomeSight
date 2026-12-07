# HomeSight

The sounds of your smart home, shown where they happen. A Snap Spectacles Lens that makes controlling your home smarter and more accessible, built in Lens Studio.

- **Alerts in view:** the doorbell, a knock, the oven or a fridge left open appear as alerts where you are, with a small arrow toward the source.
- **The real door, live:** a phone outside the door becomes the doorbell camera; answer it with a live call from wherever you are.
- **Every device, one gesture:** devices show a small circle; pinch to open its controls, or look at it to open hands-free.
- **Talk to the home:** "Turn on my desk lamp", "Turn everything off" (a local AI agent).
- **Context:** a snow warning unlocks at the window and offers the heating.

## Project
- `Assets/` — the Lens (TypeScript components in `Assets/Scripts/`).
- `devpost/` — planning documents for the Devpost submission.
- `HomeSim/` — the simulated smart home (sensors, HomeKit bridge, doorbell phone page, AI agent).
- `HomeBridge/` — optional bridge to a real Home Assistant (copy `.env.example` to `.env`).
- `PreviewTools/` — tools used to drive and record the Lens Studio preview.

Runs in the Lens Studio preview (Spectacles simulation). The preview room scan and recordings are not included.

## Credits
Preview home (Lens Studio preview only, not included): "Evermotion Archinterior" (Unreal → 3D Gaussian splat) by Walhar Gohar Mangi, CC BY 4.0, https://superspl.at/scene/3b3de8bc.
