# Product decisions

What the owner asked for and settled. Text rules are in [ui-writing.md](ui-writing.md), and what comes next in
[roadmap.md](roadmap.md).

## Out of scope, on purpose

No text chat, no voice, no friends list, no profiles, no recording, no telemetry and no Discord integration. The
microphone is never requested.

## Room

- Works like a Discord call, without copying the brand.
- One tile per person. Whoever streams shows only the stream, with the name on it. The camera sits next to it. The order never changes when someone starts or stops.
- Clicking a tile enlarges it, clicking again shrinks it. Full screen is a separate button.
- The person's own tiles are slightly dimmed, only for them.
- Any stream can be stopped and resumed on its own. It starts being watched.
- Room timer in the top left corner, the same for everyone.
- The invite with the code floats in the top right corner and leaves when someone else is in the room.
- Bottom bar in the order of a Discord call. Leaving is red and apart.

## Buttons

- A button shows the current state: the camera is crossed out only when it is off. The label says what the click does.
- Each button does one thing over its whole area. Nothing opens on hover.
- Changing the source and stopping the stream are separate buttons.
- Leaving, stopping, removing someone and closing while streaming ask first. Everything else is one click.

## Dialogs

- They never change size on their own. Whatever loads late has its place reserved. When the person makes one grow, it moves smoothly.
- They close with a transition. People who ask the system for less motion get none.

## Sound

- The Discord app never goes along. The browser always does, even with its microphone in use, so a call in a browser tab is heard. The person is told in the information icon.
- Short room sounds, made by us, that can be turned off.

## Settings

- Profiles: Automatic, Light, Quality and Custom. Touching any limit turns the profile into Custom, which is remembered.
- Technical terms with numbers, sliders instead of number fields, no usage bars.
- Bitrate is automatic by default. Set by hand, it is a ceiling per viewer.

## Floating window

- The whole room, only smaller and responsive. Opens at the top right corner of the Discord window and remembers where it was left.

## Ideas for later

- Emotes. They were in the first specification and left by the owner's choice.
