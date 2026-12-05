# V8PRO — Gestão de Oficinas (versão refatorada 2.0)

Sistema web completo para oficinas mecânicas: consulta de veículo por
placa, orçamentos com PDF, ordens de serviço (Kanban), estoque com
alertas, financeiro, dashboard de faturamento/ticket médio/conversão,
IA de precificação, mapa de fornecedores, OCR/importação de notas e
XML, e PWA instalável.

- **Demo:** https://orcamentooficina-dc826.web.app/
- **Site:** https://v8pro.vercel.app/
- **Tutorial:** https://tutorial-v8pro.vercel.app/

> Esta é a versão 2.0, refatorada em 05/12/2026 a partir do projeto
> original. O que mudou está em [`RELATORIO-REFATORACAO.md`](../RELATORIO-REFATORACAO.md)
> (na pasta `v8pro/` do workspace, fora do repositório).

## Arquitetura

```
V8PRO
├── frontend/                 # App web (HTML/CSS/JS puro + Firebase Auth)
│   ├── index.html            # Shell do app (favicon corrigido)
│   ├── script.js             # Lógica do app (6.178 linhas — ver "Próximos passos")
│   ├── styles.css / nitro_dash.css / v8_elite_animations.css
│   ├── sw.js                 # Service Worker PWA (cache v3, POST não quebra mais)
│   └── manifest.json + logos
├── backend/
│   ├── functions/
│   │   ├── index.js          # Entry point da Cloud Function `api`
│   │   ├── package.json      # Deps do deploy de functions
│   │   └── src/
│   │       ├── app.js        # O app Express — FONTE ÚNICA (antes eram 2 cópias)
│   │       └── admin.js      # Inicialização única do Firebase Admin SDK
│   ├── server.js             # Runner LOCAL (http://localhost:3001)
│   ├── package.json          # Deps + scripts (start, dev, deploy, tools)
│   └── tools/                # Utilitários de admin (cadastro, finanças, logs)
├── firebase.json             # Hosting (frontend) + rewrite /api/** -> function api
├── firestore.rules           # Regras do Firestore (NOVA — ver abaixo)
└── .firebaserc               # Projeto: orcamentooficina-dc826
```

### Como funciona

1. O **frontend** é servido pelo **Firebase Hosting**.
2. Toda chamada `/api/*` é reescrita para a **Cloud Function `api`**
   (Express), que valida o token do Firebase Auth e isola os dados
   por oficina: `tenants/{email-do-usuário}/...`.
3. O banco é o **Firestore** no database de ID **`orcamentooficina`**
   (não o database padrão). O Admin SDK ignora as regras do
   Firestore; as regras em `firestore.rules` valem para acesso
   direto do cliente.

## Rodar localmente

```bash
cd backend
npm install
```

Crie a credencial local **fora do repositório** (nunca commite!):

```bash
export GOOGLE_APPLICATION_CREDENTIALS=$HOME/.secrets/v8pro-admin.json
```

A chave é a da conta de serviço do projeto `orcamentooficina-dc826`
(Firebase Console → Configurações → Contas de serviço → Gerar nova
chave privada). Sem ela, o runner local não consegue falar com o
Firestore/Auth.

```bash
npm start        # http://localhost:3001
npm run dev      # com reload automático (nodemon)
```

## Deploy (produção)

```bash
firebase login
firebase deploy --only hosting,functions,firestore:rules
```

Ou por partes:

```bash
npm run deploy:functions   # só a API (Cloud Function `api`)
firebase deploy --only hosting
firebase deploy --only firestore:rules
firebase functions:log     # ver os logs da API
```

> ⚠️ **O erro 503 de dez/2026:** o frontend estava no ar, mas TODAS
> as chamadas `/api/*` voltavam 503 porque a Cloud Function `api`
> não estava implantada/respondendo — o Hosting retorna 503 quando o
> destino do rewrite não existe. O deploy acima resolve. Depois de
> implantar, confira no Firebase Console → Functions se `api`
> aparece como ativa, e abra o site: catálogo, config e estoque
> devem carregar.

## O "venceu" — trial de 30 dias (não é o Firebase)

O login **não** é o Firebase "vencendo". O que existe é um **trial de
30 dias no próprio app**: no login, o frontend consulta
`/api/auth/status/{email}` e lê `data_criacao` do documento
`users/{email}` no Firestore. Se o usuário não for o admin e já
tiver 30 dias ou mais, ele é deslogado com a mensagem *"Seu período
de 30 dias expirou. Por favor, realize a renovação."*

- O admin (`tecsanderson42@gmail.com`) **nunca expira**.
- **Renovar um cliente:** no painel admin, use a renovação (a rota
  `toggle-status` com `renovar` atualiza `data_criacao` para agora),
  ou rode `npm run tools:gestao`. O script `tools/fix_admin.js`
  restaura o acesso do admin.
- Com a API fora do ar (503), a verificação nem roda e o login entra
  em modo fail-safe — mas sem dados, porque nada carrega.

As regras do Firestore **não** são o problema aqui: o backend usa o
Admin SDK, que ignora regras. Mas o arquivo `firestore.rules` agora
existe no repositório (antes não existia nenhum), para o banco não
ficar no modo de teste liberado.

## Scripts de admin

```bash
cd backend
npm run tools:cadastrar-cliente   # criar cliente/usuário
npm run tools:check-admin         # checar status do admin
npm run tools:gestao              # gestão financeira / renovações
npm run tools:logs                # ver server.log
```

## O que foi removido na refatoração

- `backend/serviceAccountKey.json` — **chave privada apagada do
  repositório** (estava dentro do zip). Use `GOOGLE_APPLICATION_CREDENTIALS`.
- Segunda cópia do app Express (`backend/functions/index.js` com
  ~960 linhas) — agora é um `exports.api` de 3 linhas.
- `convert.js` — gerava o `functions/index.js` por cirurgia de
  string; era a fonte das quebras. Não existe mais.
- `scratch/`, `test_*.js`, `check_*.js` (raiz e backend),
  `list_*.js`, `scrap_debug.html`, `ml_output.html`,
  `CENTRAL_V8PRO.bat`, os `.ps1` de correção no frontend,
  `compact_dash.py`, `pricing_ia.py` (não referenciado por nada).
- `marketing/tutorial/` (239 MB de vídeos + 61 MB de `.git`) — é o
  site de tutorial, que já tem deploy próprio na Vercel
  (tutorial-v8pro.vercel.app). Não pertence a este repositório.
- `logo.png` e `logoOficial.png` (5 MB) — não referenciados;
  ficaram `logo-v8.png`, `login_logo.png` e `login-bg.png`.
- `patch_phase2.js` — não carregado por nenhuma página.
- `backend/data/` (SQLite local), `backend/database/` (vazia),
  `backend/assets/` (só tinha um README), `server.log`,
  `node_modules/`, `.env`, `.firebase/`, `.backup_vault/`.
- Dependências não usadas: `cheerio`, `helmet`, `express-rate-limit`,
  `sqlite3` (o banco oficial é o Firestore).

## Correções aplicadas

- **Service Worker:** `cache.put()` com POST não quebra mais o app
  (verificação de método + `try/catch`); cache subido para `v3`.
- **Favicon 404:** `<link rel="icon">` adicionado no `index.html`
  (só existia `apple-touch-icon`).
- **`script.js?v=23` → `v=24`:** força o navegador a buscar a versão
  nova após o deploy.
- **Backend único:** uma só fonte (`backend/functions/src/app.js`),
  usada pelo runner local e pela Cloud Function.
- **Admin SDK único:** `backend/functions/src/admin.js`, sem chave
  privada no repositório.
- **`firestore.rules`:** regras restritivas por oficina (antes não
  havia arquivo de regras no projeto).

## Próximos passos (não feitos nesta passada)

1. **Deploy da function `api` + teste** — passo que falta para o
   503 sumir (depende de acesso ao Firebase Console).
2. **Modularizar `frontend/script.js`** (6.178 linhas num arquivo
   só). É o maior débito técnico restante; dividir em módulos
   (auth, orçamentos, estoque, financeiro, IA de preços) é o
   próximo refactor, mas exige testes tela a tela.
3. **Preço de IA (`/api/previsao-preco`):** hoje usa a coleção
   `v8_precos_comunitarios_TESTE` e faz scraping do Mercado Livre
   via proxy do Google Tradutor — funciona, mas é frágil e pode
   quebrar/bloquear a qualquer momento. O upgrade sensato é migrar
   para a API oficial do Mercado Livre (ou outra fonte com API).
4. **Admin hardcoded:** o e-mail do admin está fixo em 3 lugares
   do `script.js`. O ideal é um campo `isAdmin` no documento
   `users/{email}` ou uma custom claim no Auth.
5. **Testes:** não há nenhum teste automatizado no projeto.
   Começar pelos endpoints da API (auth + orçamentos + estoque).
