# Architecture decisions

The parts and the protocol are in the [README](../README.md#how-it-works). This page keeps the reasons.

- **The viewer starts the conversation.** It saves a round trip through the signaling server.
- **Short HTTP polls first, WebSocket only as a bell.** The shared host allows 10 requests at a time and cuts each at 55 s, so long polling would freeze the site. Everything about talking to the server is in one module (`web/js/session.mjs`).
- **Rooms in memory.** Each person holds an encrypted seat token. After a restart, the first one to come back recreates the room, with the same password and seats. No database.
- **Groups in one small JSON file.** It is written whole and swapped, so a crash never leaves half a file. A few dozen people do not need a database, and one more thing to install would drive away whoever hosts it.
- **Only the app streams.** The server refuses streams from a browser by the origin of the request, not just by hiding the button.
- **The engine is a separate process.** It opens when a stream starts and closes after. If it crashes, the room stays.
- **Sound: when in doubt, silence.** Without certainty that Discord is out, the stream goes without sound.
- **A connection exists only while someone watches.** Closing or hiding a tile gives the upload back to the streamer.
- **One encode per quality in use**, never one per viewer. Each viewer gets the layer that fits.
- **In the Flatpak, the engine runs outside the sandbox.** It needs `/proc`, PipeWire links and KWin. The interface stays inside.
- **Updates never act alone.** They wait while someone is in a room and need the person to restart or close the app.

## Risks and the way out

| Risk | Way out |
| --- | --- |
| Both sides behind CGNAT | Try IPv6. If that fails too, a TURN server, which costs bandwidth. |
| The host stops an idle process | Polls keep it alive, and rooms rebuild themselves. |
| More than one process on the host | Measured: only one. If that changes, rooms need sticky routing. |
| Discord inside a browser | It cannot be separated from the rest of the browser. The app says so. |
| Weak computer | A quick test on first use, then warnings with a button to lower the quality. Nothing is reduced by itself. |
