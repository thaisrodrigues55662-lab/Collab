# E-mail de convite (Brevo)

Quando o administrador cadastra uma pessoa, o Collab envia um e-mail com um link para ela criar a própria senha.
O link vale por 7 dias e só pode ser usado uma vez. O mesmo envio serve para "Esqueci minha senha" na tela de login.

Sem esta configuração tudo continua funcionando: ao cadastrar, o Collab mostra o link para você enviar à pessoa por WhatsApp.

## Configuração

1. Crie uma conta gratuita em https://www.brevo.com (300 e-mails por dia no plano gratuito).
2. Em **Remetentes e IP** cadastre o e-mail que vai aparecer como remetente (por exemplo, o e-mail da empresa) e confirme pelo código que chega nele.
3. Em **SMTP e API → Chaves de API** crie uma chave.
4. No Render, abra o serviço **collab → Environment** e crie:
   - `BREVO_API_KEY`: a chave criada no passo 3
   - `MAIL_FROM`: o e-mail remetente confirmado no passo 2
   - `MAIL_FROM_NAME` (opcional): nome exibido, por padrão "Collab"
5. Salve. O Render reinicia o serviço sozinho.

Alternativa: `MAIL_PROVIDER=resend` com `RESEND_API_KEY` (exige domínio próprio verificado).

Dica: e-mails enviados de endereços gratuitos (gmail, hotmail) podem cair no spam. O ideal é um e-mail do domínio da empresa.
