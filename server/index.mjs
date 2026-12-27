import { createApp } from './src/app.mjs';
import { loadConfig } from './src/config.mjs';

const config = loadConfig();
const { server } = createApp(config);
if (config.probe) (await import('./src/probe.mjs')).attach(server, config.probe);

server.listen({ port: config.port, host: config.host }, () => {
  const a = server.address();
  console.log(`Ponto de encontro no ar (${typeof a === 'string' ? a : `porta ${a.port}`})`);
});

for (const s of ['SIGTERM', 'SIGINT']) {
  process.on(s, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
