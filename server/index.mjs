import { createApp } from './src/app.mjs';
import { loadConfig } from './src/config.mjs';

const config = loadConfig();
const { rooms, server, setupKey } = createApp(config);
if (config.probe) (await import('./src/probe.mjs')).attach(server, config.probe);

server.listen({ port: config.port, host: config.host }, () => {
  const a = server.address();
  console.log(`Signaling server up (${typeof a === 'string' ? a : `port ${a.port}`})`);
  if (setupKey) console.log(`Owner's panel: choose its password at <address of this server>/admin#${setupKey}`);
});

// Started by launch.mjs: it asks if there are rooms before changing versions. Without it, this one has no reason to be.
process.on('message', () => process.send(rooms.count()));
process.on('disconnect', () => process.exit(0));

for (const s of ['SIGTERM', 'SIGINT']) {
  process.on(s, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
    // The bells (WebSocket) are not counted there, and would hold it open.
    setTimeout(() => process.exit(0), 1000).unref();
  });
}
