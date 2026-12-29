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
- The app's own window shows in a stream of the whole screen, to help teach someone. Only its sound stays out. The room code is covered there, with an eye to reveal it, and copying works without revealing. The person's own preview always shows, even as a mirror inside a mirror.

## Buttons

- A button shows the current state: the camera is crossed out only when it is off. The label says what the click does.
- Each button does one thing over its whole area. Nothing opens on hover.
- Changing the source and stopping the stream are separate buttons.
- Red is for what ends something: leaving, stopping the stream, taking someone out. Stopping to watch has its own icon.
- The streaming status is only for looking at. Problems show as a message on the screen.
- Leaving, stopping, removing someone and closing while streaming ask first. Everything else is one click.

## Dialogs

- They never change size on their own. Whatever loads late has its place reserved. When the person makes one grow, it moves smoothly.
- They close with a transition. People who ask the system for less motion get none.

## Sound

- The Discord app never goes along. The browser always does, even with its microphone in use, so a call in a browser tab is heard. The person is told in the information icon.
- Short room sounds, made by us, that can be turned off.

## Settings

- Two sliders, and neither changes the other: the bitrate of the stream, and how much of the computer the app may use (economy, balance, performance). Each one fills in the advanced options, and touching any of those turns the slider into Custom. Custom is not one more profile: it starts from the level that was there, keeps changes only while it is selected, and forgets them when another level is chosen. The same goes for the bitrate in the share dialog.
- Three groups: when streaming, when watching, and general. Hardware acceleration is in the general one. The share dialog says when a limit gets in the way.
- Technical terms with numbers, sliders instead of number fields, no usage bars.
- Each viewer picks the quality they receive, among the same ones as streaming and never above it. The streamer makes at most two extra versions, and only with a graphics card. Whoever does not fit is told and gets the closest one. The gear on each video picks it for that stream only: size and frame rate, never the bitrate, which is always the one of the level of whoever streams. The settings have the standard for all of them.
- The app never lowers the quality because the computer runs short of graphics card, CPU or memory. It warns, with a button to lower it, and the choice is the person's. Measured on the owner's PC with a game at 90% of the card and this app at 2%: 720p and 1080p lose the same frames, so a smaller picture gives nothing back.
- The bitrate has a general level: automatic, low, medium and high, with a number for each quality, in any profile. The same control is in the share dialog. A number of the person's own is fixed, and only for that size and frame rate. Only the automatic one is a range: it goes from one level to another with the connection.
- The chosen bitrate always goes out, and every viewer gets the full quality. Whoever's connection does not take it is told to pick a lower one: nothing changes by itself, and the others are not touched. The owner's choice, knowing that it takes the protection away from slow connections (`Adapt` in `engine/internal/send` brings it back).

## Language

- Portuguese on a system or browser in Portuguese, English on any other. One click changes it, on the first screen, in the panel and in the settings, and the choice stays.
- It does not change inside a room, because the page opens again.

## Floating window

- Only for watching: the tiles, back to the grid, volume, camera, leaving and restoring the window. Streaming, settings and the invite stay in the large one. It is dragged by the strip at the top. Opens at the top right corner of the Discord window and remembers where it was left.

## Groups and panel

- Everyone types a keyword on first use, joins that group and takes one of its seats, 10 by default. A full group lets nobody else in. Off until the owner turns it on.
- A seat belongs to the device, not to the name. The app and the browser on the same computer count as two.
- One person, one room at a time: entering another room, or a copy of the same access, leaves the one before, with a notice. Whoever was in a room before the keyword was turned on finishes that call.
- Access lasts 7 days and every visit renews it. Nobody is dropped in the middle of a room. After that the person is inactive, frees the seat and types the keyword again. Inactive people show apart and are erased after 60 days.
- The owner chooses in the panel how many rooms may be open and how many people fit in each. It counts at once, and nothing open is closed.
- Changing the keyword or lowering the limit takes nobody out. Removing someone changes the keyword at that moment, unless the owner turns it off there.
- The panel downloads and restores a copy of the groups, encrypted with the password. It asks for the password again, shows what is in the file before replacing, and never brings back someone who was taken out.
- No recovery code, no outside account and no fingerprinting. One line on the screen says what the server keeps.
- The panel has a single login, only for the owner. It updates by itself, never erases what is being typed, and says when the connection is lost.

## Ideas for later

- Emotes. They were in the first specification and left by the owner's choice.
- On Windows the picture is captured through Windows itself (screen or window), like Parsec and Sunshine. No code goes inside the games, as OBS and Discord can do: the owner's choice, because of anti-cheat programs.
- One log file on each computer, never sent by the app. Copy log takes the session that is open, Export log all of them, and the notice of a failure the one that failed. The notice stays until it is closed.
- The own preview starts on, in a small version, and pauses while the app is minimised or entirely covered.
