# Common problems

[Português](pt-BR/troubleshooting.md) · [Using the app](using.md) · [Host a server](hosting.md) · [Examples](examples.md)

## Joining

| What shows | What to do |
| --- | --- |
| **Type the keyword you received** | The server is closed to a group. Ask whoever runs it for the keyword, or [use another server](using.md#the-server) |
| **Wrong keyword** | Capitals, accents and spaces do not matter, so it is another word. After 8 tries in a minute, wait one minute |
| **This group is full** | The owner of the server raises the limit of the group, or takes out someone who no longer comes |
| **Room not found** | The room ended, or the code is from another server. Ask for the link: it goes to the right one |
| **This room is full** | 10 people fit, unless the owner of the server [changed it](hosting.md#limits) |
| **You entered another room with this same access** | Each access is good for one room at a time |
| **No Ghostseat server answered at this address** | Check the address. A temporary one changes every time the server opens, and takes some minutes to work |

## The video does not connect

**Could not connect** means that the two computers did not find a way to each other.

1. **Turn the VPN off, on both sides.** It is the most common reason.
2. Try another network on one side, such as the phone's.
3. If it only fails between two specific people, both may be behind CGNAT without IPv6. The owner of the server can [add a TURN server](hosting.md#when-someone-cannot-connect).

## The picture freezes or looks bad

First find out who feels it.

- **Only one viewer:** the connection of that person. They pick a lower quality in the gear of the video.
- **Everybody:** the computer or the upload of whoever streams. Multiply the [bitrate](using.md#bitrate-and-upload) by the number of viewers and compare with your upload.

| Notice for whoever streams | What to do |
| --- | --- |
| **The GPU is at its limit** | Limit the frames of the game. If that is not enough, use the button of the notice |
| **The CPU cannot keep up with the stream** | Lower the quality |
| **GPU not available** | The CPU is encoding. Update the driver of the card, and see if **Hardware acceleration** is on in the settings |

To know more, turn on **Stream statistics** in the settings.

## Sound

- **No sound in the browser:** click **Turn on sound**. The browser only allows it after a click.
- **No sound from a window:** only that program is heard. If the sound comes from another one, stream the whole screen.
- **The viewers hear the Discord call:** it is open in a browser tab. Use the Discord app, which always stays out.
- **Sound off: could not separate the sound of Discord**: the stream goes without sound rather than leak the call. Start it again.

## Screen and windows

- **Black picture:** the window is minimized. Restore it.
- **The floating window goes behind the game, on Linux outside KDE:** the system does not let an app put itself on top. Click its title bar with the right button and turn on "always on top".
- **Nothing to pick on Linux:** the capture needs Wayland, PipeWire and the screen sharing portal of your desktop.

## The server

- **Domain not found** in **Test**: the record of the domain does not exist yet, or is still spreading.
- **The HTTPS certificate of this address is not valid**: the proxy did not get one. Ports 80 and 443 must be open for it.
- **No answer**: the proxy, the firewall or the port in the router.
- **The address answered, but it is not this server**: the proxy points somewhere else.
- **Forgot the password of the panel:** see [the password of the panel](hosting.md#the-password-of-the-panel).

## Ask for help

In **Settings**, **Support**, click **Copy log** right after the problem, and paste
it in an [issue](https://github.com/wycktor-dev/ghostseat/issues). It has no names, passwords, links or IP addresses, and it
says if a freeze came from the computer or from the network.

The app keeps the log in a single file on this computer, and takes the oldest sessions out past 2 MB. **Copy log** takes the current
session, and **Export log** saves all of them. If the app closes with an error or the stream fails, the first screen shows a notice with the
log of the session that failed.
