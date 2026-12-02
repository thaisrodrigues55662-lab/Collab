# Integração com o WhatsApp (API oficial)

O Collab envia mensagens pela **WhatsApp Business Platform (Cloud API)**, da Meta. Não usa WhatsApp Web nem automação não oficial.
Sem as credenciais abaixo o sistema funciona normalmente; os avisos aparecem dentro da plataforma e a tela **WhatsApp** mostra as mensagens como "Não configurado".

## O que você precisa providenciar

1. **Conta no Meta Business** (business.facebook.com) com a empresa verificada.
2. **App do tipo Business** em developers.facebook.com, com o produto **WhatsApp** adicionado.
3. **Um número de telefone** exclusivo para a API. Ele não pode estar em uso no aplicativo WhatsApp comum. Registre-o no painel do WhatsApp.
4. **Forma de pagamento** na conta WhatsApp Business (a Meta cobra por mensagem entregue).
5. **Token permanente**: no Business Manager, crie um *Usuário do sistema* com permissões `whatsapp_business_messaging` e `whatsapp_business_management` e gere o token.
6. **Servidor com HTTPS** e endereço público. O webhook da Meta só aceita HTTPS.

## Variáveis do arquivo `.env`

| Variável | Onde encontrar |
|---|---|
| `APP_URL` | Endereço público do Collab, com https. Vai nos links das mensagens. |
| `WA_PHONE_NUMBER_ID` | Painel do app > WhatsApp > Configuração da API (ID do número, não o telefone). |
| `WA_BUSINESS_ACCOUNT_ID` | Mesmo painel (ID da conta do WhatsApp Business). |
| `WA_TOKEN` | Token permanente do usuário do sistema. |
| `WA_APP_SECRET` | App > Configurações > Básico > Chave secreta do app. |
| `WA_VERIFY_TOKEN` | Texto que você inventa (ex.: uma frase longa). |
| `WA_GRAPH_VERSION` | Versão da Graph API. Padrão `v26.0`. Confira a vigente na documentação da Meta. |

## Passo a passo

1. Preencha o `.env` e reinicie o servidor.
2. Envie os modelos para aprovação: `npm run templates`. São 4 modelos de categoria **UTILITY** (nova tarefa, prazo alterado, atualização/comentário, lembrete). A aprovação costuma levar de minutos a algumas horas. Se a Meta reclassificar algum modelo como MARKETING, o custo muda; acompanhe em Gerenciador do WhatsApp > Modelos.
3. Configure o **webhook** no painel do app (WhatsApp > Configuração): URL `https://SEU-ENDERECO/webhook/whatsapp`, token de verificação igual a `WA_VERIFY_TOKEN`, e assine o campo `messages`. Isso traz de volta "entregue", "lida", falhas e a resposta **SAIR**.
4. O administrador cadastra o número de cada pessoa em **Pessoas**. Cada pessoa abre **Minha conta**, confirma que o número é dela e marca a autorização. Sem isso, nada é enviado a ela.
5. Em **WhatsApp** (menu de gestão) confira a situação das mensagens.

## Consentimento (opt-in)

A Meta exige que a pessoa tenha aceitado receber mensagens. O Collab só envia a quem autorizou em **Minha conta**, guarda data, número e texto aceito, e cancela as mensagens pendentes se a pessoa:
- desmarcar a autorização;
- tiver o número trocado pelo administrador (precisa autorizar de novo);
- responder **SAIR**, PARAR, CANCELAR ou STOP.

Todo modelo termina com "Para não receber mais avisos, responda SAIR". Informe os colaboradores sobre o uso do WhatsApp antes de ativar. Consulte a política da Meta e, se necessário, seu jurídico sobre a LGPD.

## Quando as mensagens saem

| Evento | Modelo | Quem recebe |
|---|---|---|
| Tarefa atribuída | `collab_nova_tarefa` | Cada responsável novo (não quem atribuiu) |
| Prazo alterado | `collab_prazo_alterado` | Responsáveis |
| Menção, ou comentário marcado como importante | `collab_atualizacao` | Envolvidos na tarefa (veja a configuração "Comentários pelo WhatsApp") |
| 2 dias antes, no dia, atraso | `collab_lembrete` | Responsáveis com tarefa em aberto |

Lembretes: saem a partir da hora configurada (padrão 8h, fuso de São Paulo). Depois do primeiro dia de atraso repetem a cada N dias (padrão 3) até o limite (padrão 5). Concluir a tarefa, mudar o prazo ou arquivar cancela os lembretes pendentes. Cada lembrete tem chave única, então reiniciar o servidor não duplica envios.

Falhas temporárias (limite de taxa, instabilidade) são repetidas em 1 min, 5 min, 30 min e 2 h. Se o servidor não receber resposta da Meta, a mensagem **não** é reenviada sozinha, para evitar duplicidade: ela aparece como "Falhou" e o administrador pode reenviar na tela WhatsApp.

## Custos

A Meta cobra **por mensagem entregue**, conforme a categoria e o país do destinatário. Valores e regras mudam: consulte a tabela oficial (developers.facebook.com > WhatsApp > Pricing) antes de ativar. Em 2026 a Meta passou a cobrar também mensagens de utilidade enviadas dentro da janela de atendimento de 24 horas. Estime: tarefas atribuídas + lembretes (até 3 por tarefa com prazo, mais atrasos) + comentários importantes. Para reduzir custo, em **Configurações** mude "Comentários pelo WhatsApp" para "Nenhum" ou aumente o intervalo de atraso.
