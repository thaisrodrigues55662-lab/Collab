# Publicar o Collab no Render (passo a passo para quem não é da área)

Custo aproximado: US$ 8 a 10 por mês (cerca de R$ 45 a R$ 55). Você paga o servidor (US$ 7) e o disco onde ficam os dados (centavos).

## 1. Crie uma conta no GitHub (guarda os arquivos do sistema)
Acesse github.com > Sign up. Depois clique em **New repository**, dê o nome `collab`, marque **Private** (privado) e crie.

## 2. Envie os arquivos
1. Descompacte o arquivo `collab-app.zip` no computador.
2. No repositório recém-criado, clique em **uploading an existing file**.
3. Abra a pasta `collab-app` e arraste **todo o conteúdo** dela (as pastas src, public, scripts, docs, test e os arquivos soltos) para a página. Não arraste a pasta `collab-app` em si.
4. Clique em **Commit changes**.

## 3. Crie uma conta no Render
Acesse render.com > Get Started e entre com a conta do GitHub. Cadastre um cartão de crédito internacional.

## 4. Publique
1. No Render, clique em **New +** > **Blueprint**.
2. Escolha o repositório `collab`. O Render lê o arquivo `render.yaml` sozinho.
3. Clique em **Apply**. As variáveis do WhatsApp podem ficar em branco por enquanto.
4. Espere uns 5 minutos até aparecer **Live** (verde).

## 5. Primeiro acesso
1. No Render, abra o serviço `collab`. Em **Environment**, ache `SETUP_CODE` e clique no olho para ver o código.
2. Abra o endereço do serviço (algo como `https://collab-xxxx.onrender.com`, no topo da página).
3. Crie a conta do administrador usando o código. Depois, cadastre as pessoas em **Pessoas**.

## 6. Guarde os dados
O disco já é permanente. Mesmo assim, anote o endereço e a senha do administrador. Para cópias de segurança extras, veja o README.

## 7. WhatsApp (depois)
Siga docs/WHATSAPP.md. As chaves são colocadas em **Environment** no Render, e o serviço reinicia sozinho ao salvar.

## Problemas comuns
- **Página não abre logo depois de publicar:** espere 2 a 3 minutos e atualize.
- **Esqueci a senha do administrador:** no Render, abra o serviço > **Shell** e rode `npm run reset-password -- seu@email.com`.
- **Quero um endereço próprio (ex.: tarefas.suaempresa.com.br):** Render > Settings > Custom Domains. Depois, em Environment, crie `APP_URL` com o novo endereço (começando com https://).
