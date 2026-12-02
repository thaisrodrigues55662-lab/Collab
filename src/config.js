import path from 'node:path';
export function loadConfig(env = process.env) {
  const appUrl = (env.APP_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, '');
  return {
    appUrl,
    port: Number(env.PORT ?? 3000),
    dataDir: path.resolve(env.DATA_DIR || './data'),
    tz: env.TZ_NAME || 'America/Sao_Paulo',
    maxUpload: Number(env.MAX_UPLOAD_MB || 25) * 1024 * 1024,
    setupCode: env.SETUP_CODE || '',
    trustProxy: env.TRUST_PROXY === '1',
    wa: {
      phoneId: env.WA_PHONE_NUMBER_ID || '',
      wabaId: env.WA_BUSINESS_ACCOUNT_ID || '',
      token: env.WA_TOKEN || '',
      appSecret: env.WA_APP_SECRET || '',
      verifyToken: env.WA_VERIFY_TOKEN || '',
      language: env.WA_LANGUAGE || 'pt_BR',
      version: env.WA_GRAPH_VERSION || 'v26.0',
      base: env.WA_API_BASE || 'https://graph.facebook.com'
    }
  };
}
