import { createServer } from 'node:http';
import { loadBackendConfig } from './config';
import { GroqIntentProvider } from './groqProvider';
import { ServerRateAndSpendGuard } from './guards';
import { createIntentBackendHandler } from './handler';

export function startBackendServer() {
  const config = loadBackendConfig();
  const provider = new GroqIntentProvider(config);
  const guard = new ServerRateAndSpendGuard(config);
  const handler = createIntentBackendHandler({ config, provider, guard });

  const server = createServer((req, res) => {
    void handler(req, res);
  });

  server.listen(config.port, config.host, () => {
    console.log(
      `[Nudge Backend] Listening on http://${config.host}:${config.port} (provider=groq, model=${config.groqModel}, configured=${Boolean(config.groqApiKey)})`
    );
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return server;
}

if (
  process.argv[1] &&
  /(?:server[\\/](?:index|backend)|\.server-dist[\\/]backend\.mjs$)/.test(process.argv[1])
) {
  startBackendServer();
}
