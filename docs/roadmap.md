# Roadmap

Requests already accepted, in the order they will be done.

## Right after 0.5.0

- **Everything in English.** File names, functions, variables, comments, docs and environment variables, plus a README for developers. Old environment variable names, saved settings and messages from the previous version keep working for a while. Rename-only commits. An automatic check keeps Portuguese out of the code. What the person sees stays in Portuguese.

## Next version

- **Groups.** Everyone types a keyword on first use, joins that group and takes one of its seats (10 by default). A full group lets nobody else in. Off until the owner turns it on. A seat belongs to the device, not to the name: closing, coming back with another name or opening several tabs or copies is still one seat. The app and the browser on the same computer count as two.
- **Access that expires.** The right keyword gives 7 days of access, kept in a cookie in the browser. Every visit renews it, and nobody is dropped in the middle of a room. After 7 days away the person is inactive, does not count in the panel and frees the seat, and next time types the keyword again. Someone still recognised gets the same record back. The app recognises the computer by the system's own installation id, sent only as a hash made for each server. Inactive people show apart in the panel and are erased after a while. Being removed by the owner does not expire. No recovery code, no outside account, no fingerprinting: the server stores only name, credential, device hash and last access, and one line on screen says so.
- **Admin panel.** Login for the owner only. Create, rename and remove groups, change the member limit, remove one person, rotate a keyword. Shows each person's latest name and keeps the earlier ones. Numbers update by themselves.
- **Host app.** Open it and it is serving: a signaling server anyone can run at home, on a VPS or on shared hosting, with the same look as the client, the same admin panel inside, a headless mode, auto-update and instructions for domain and HTTPS. Each server has its own login and groups. The panel already online becomes the web version of this same app. The client then needs a way to pick the server.
