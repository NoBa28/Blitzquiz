import { buildApp } from './app.ts';
import { config } from './config.ts';

const { app } = await buildApp(config);

await app.listen({ port: config.port, host: config.host });
app.log.info(`Blitzquiz is running at ${config.appUrl}`);

let closing = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    app.log.info(`${signal} received, shutting down…`);
    app
      .close()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
