import { loadConfig } from './src/config.js';
import { createApp } from './src/app.js';

const cfg = loadConfig();
const app = createApp(cfg);
if (cfg.appUrl.startsWith('https://') && !cfg.trustProxy)
  console.warn('\nATENÇÃO: APP_URL usa https, mas TRUST_PROXY não está definido. Atrás de um proxy, todos os acessos parecem vir do mesmo endereço e o limite de tentativas de login é compartilhado. Defina TRUST_PROXY=1 se o proxy envia X-Forwarded-For.\n');
app.server.listen(cfg.port, () => {
  console.log(`Collab disponível em ${cfg.appUrl}`);
  if (!app.db.get('SELECT 1 FROM users LIMIT 1')) console.log(`\n  PRIMEIRO ACESSO: use o código de instalação ${app.setupCode}\n`);
  app.startJobs();
});
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => { app.close().then(() => process.exit(0)); setTimeout(() => process.exit(0), 3000).unref(); });
