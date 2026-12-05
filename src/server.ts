import { createApp, loadConfig } from './app.ts';

const cfg = loadConfig();
const app = createApp(cfg);
app.server.listen(cfg.port, () => {
  console.log(`Nexora prototype running at http://localhost:${cfg.port}  (AI provider: ${app.provider.name}${app.provider.name === 'mock' ? ' - sample output only' : ' / ' + (cfg.ai.models.standard || app.provider.model)})`);
});
// weekly market watch: look for due watches every hour (WATCH_CHECK_MINUTES to change)
app.watch.start(Number(process.env.WATCH_CHECK_MINUTES ?? 60) * 60_000);
const stop = () => {
  app.server.close();
  app.watch.stop();
  void Promise.all([app.analysis.idle(), app.watch.idle(), app.nextSteps.idle(), app.grill.idle(), app.pivots.idle(), app.businessPlan.idle()]).finally(() => process.exit(0));
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
