import { createApp, loadConfig } from './app.ts';

const cfg = loadConfig();
const app = createApp(cfg);
app.server.listen(cfg.port, () => {
  console.log(`Idea Platform prototype running at http://localhost:${cfg.port}  (AI provider: ${app.provider.name}${app.provider.name === 'mock' ? ' - sample output only' : ' / ' + (cfg.ai.models.standard || app.provider.model)})`);
});
const stop = () => {
  app.server.close();
  void app.analysis.idle().finally(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
