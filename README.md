# Collab

Gestão interna de tarefas por equipe (Comercial, Administrativo e Marketing), com quadro Kanban, lista, calendário, cronograma, comentários, anexos, dashboard gerencial e avisos por WhatsApp.

Sem dependências externas: só Node.js 22.13 ou mais novo. Banco de dados SQLite e anexos ficam na pasta `data/`.

## Como subir

```
cp .env.example .env      # edite APP_URL e, depois, os dados do WhatsApp
npm start
```

Abra o endereço mostrado. No **primeiro acesso** o terminal exibe um *código de instalação*; use-o para criar a conta do administrador.
Com Docker: `docker build -t collab .` e `docker run -d -p 3000:3000 -v collab-data:/data -e APP_URL=https://seu-endereco collab`.

## Produção (importante)

- Coloque o Collab atrás de um proxy HTTPS (Caddy, Nginx, o próprio provedor). Defina `APP_URL` com `https://`. Só use `TRUST_PROXY=1` se esse proxy reescreve o cabeçalho `X-Forwarded-For`.
- Use um disco permanente para `DATA_DIR`. Rode **apenas uma cópia** do servidor.
- Agende `npm run backup` todos os dias e guarde as cópias em outro local. Ela copia o banco e os anexos.
- Esqueceu a senha do administrador: `npm run reset-password -- email@empresa.com`.
- Atualizações: o banco é criado e atualizado automaticamente. Faça backup antes.

## Perfis

| | Administrador | Gestor | Colaborador |
|---|---|---|---|
| Ver todas as equipes e pessoas | sim | sim | só as próprias tarefas |
| Criar/editar/atribuir tarefas a qualquer pessoa | sim | sim | não |
| Atualizar status e checklist | sim | sim | nas tarefas pelas quais é responsável |
| Comentar e anexar | sim | sim | nas tarefas em que participa |
| Dashboard e tela WhatsApp | sim | sim | não |
| Cadastrar pessoas, configurações, importação | sim | não | não |

Quem é mencionado num comentário passa a participar da tarefa (vê, comenta e anexa, mas não altera). O gestor pode remover o participante.

## Notificações por WhatsApp

Veja [docs/WHATSAPP.md](docs/WHATSAPP.md): o que contratar, o que configurar e como o consentimento funciona.

## Migrar da primeira versão (página única)

Na versão antiga, use *Exportar / importar > cópia de segurança (JSON)*. Cadastre as pessoas aqui com os mesmos nomes e importe em **Configurações**. Os cartões e comentários vêm junto; anexos não existiam na versão anterior.

## Testes

`npm test` roda os testes automáticos (permissões, anexos, WhatsApp, lembretes, dashboard).

## Limites conhecidos

- Os comentários e o histórico não podem ser apagados pela interface. Arquivos removidos saem da tarefa, mas continuam guardados no servidor.
- A prévia de Word, Excel e PowerPoint mostra só texto e células; para o layout, baixe o arquivo.
- Não há recuperação de senha por e-mail; o administrador define uma senha temporária.
- Os anexos são aceitos por tipo de arquivo, sem antivírus. Se necessário, adicione varredura no servidor.
- Um único servidor com SQLite atende bem equipes pequenas e médias (dezenas de pessoas).
