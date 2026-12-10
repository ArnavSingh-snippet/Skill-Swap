import { createApp } from './server/app.ts';
import { env } from './server/config/env.ts';

const app = createApp();

app.listen(env.port, '0.0.0.0', () => {
  console.log(`SkillSwap server listening on http://0.0.0.0:${env.port}`);
});
