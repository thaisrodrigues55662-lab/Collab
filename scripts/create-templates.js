// Envia os modelos de mensagem para aprovação da Meta.
import { loadConfig } from '../src/config.js';
import { TEMPLATE_DEFS } from '../src/whatsapp.js';
const { wa } = loadConfig();
if (!wa.token || !wa.wabaId) { console.error('Preencha WA_TOKEN e WA_BUSINESS_ACCOUNT_ID no arquivo .env.'); process.exit(1); }
for (const t of TEMPLATE_DEFS) {
  const res = await fetch(`${wa.base}/${wa.version}/${wa.wabaId}/message_templates`, {
    method: 'POST', headers: { Authorization: `Bearer ${wa.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: t.name, language: wa.language, category: 'UTILITY', components: [{ type: 'BODY', text: t.body, example: { body_text: [t.example] } }] })
  });
  const data = await res.json().catch(() => ({}));
  console.log(t.name, res.ok ? `enviado (status: ${data.status}, categoria: ${data.category})` : `erro: ${data.error?.error_user_msg || data.error?.message || res.status}`);
  if (!res.ok) process.exitCode = 1;
}
