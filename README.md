# V8PRO — Gestão de Oficinas (Fase 2: sem Cloud Function)

Sistema web completo para oficinas mecânicas: consulta de veículo por
placa, orçamentos com PDF, ordens de serviço (Kanban), estoque com
alertas, financeiro, dashboard de faturamento/ticket médio/conversão,
IA de precificação, mapa de fornecedores, OCR/importação de notas e
XML, e PWA instalável.

- **Demo:** https://orcamentooficina-dc826.web.app/
- **Site:** https://v8pro.vercel.app/
- **Tutorial:** https://tutorial-v8pro.vercel.app/

> Esta é a **Fase 2** (05/12/2026). O que mudou em relação à versão
> anterior está explicado abaixo. O README da versão anterior ficou
> guardado em [`README-ORIGINAL.md`](README-ORIGINAL.md) como
> referência.

## O que é a Fase 2 (em poucas palavras)

Antes, o site chamava um servidor (`/api/...`) que rodava numa
Cloud Function do Firebase. Essa função parou de responder e **todas**
as telas davam erro 503 — o site abria, mas nada carregava.

Agora **não existe mais servidor no meio**: o site fala **direto com
o banco de dados (Firestore)** pelo navegador. Não precisa de Cloud
Function, não precisa de cartão de crédito (plano Spark, gratuito) e
não precisa pagar nada para publicar.

## Como funciona agora

```
Navegador (site no Firebase Hosting)
   │  login com e-mail e senha (Firebase Auth)
   ▼
Firestore — database `orcamentooficina` (não o padrão)
   │  dados isolados por oficina: tenants/{e-mail-do-usuário}/...
   │  status/assinatura: users/{e-mail}
   │  cache de preços: v8_precos_comunitarios_TESTE
   ▼
Regras de segurança (firestore.rules) aplicadas pelo Console
```

Detalhes técnicos:

- `frontend/script.js` — a função `apiFetch` (a mesma de antes, com
  os mesmos endpoints) virou um **roteador local**: em vez de fazer
  `fetch` para `/api`, ela executa a operação equivalente direto no
  Firestore. Nenhuma das ~70 chamadas espalhadas pelo código mudou.
- `frontend/firestore-v2.js` — ponte com o **SDK modular** do
  Firebase. O banco do projeto é o database **nomeado**
  `orcamentooficina`, e o SDK compat (`firebase.firestore()`) só
  abre o database padrão — por isso o modular é obrigatório aqui
  (`getFirestore(app, 'orcamentooficina')`). O login continua no
  Auth compat de antes.
- `frontend/index.html` — ganhou o `importmap` do SDK modular e o
  carregamento do `firestore-v2.js`.
- `APP_VERSION` subiu para `5.0.0` — na primeira abertura após a
  publicação, o site limpa o cache antigo sozinho.
- `sw.js` — cache do PWA subiu para `v4`, para o navegador buscar
  os arquivos novos.
- `firebase.json` — só tem `hosting` agora. Não há mais `functions`,
  nem redirecionamento `/api/**`, nem seção `firestore` (para o
  deploy não tentar criar o banco padrão e pedir cobrança).
- `backend/` — **não é mais usado em produção**. Ficou na pasta só
  como referência local do que o servidor antigo fazia. Não apague
  sem ler: ele documenta as regras de negócio originais.
- `firestore.rules` — reescrito para a Fase 2 (ver "Aplicar as
  regras" abaixo).

## Publicar (deploy)

Só o Hosting. Nada de functions, nada de billing:

```bash
firebase login
firebase deploy --only hosting
```

> ⚠️ **NUNCA rode `firebase deploy --only firestore:rules` nem
> `firebase deploy` sem o `--only hosting`.** O comando de regras
> mira o banco padrão `(default)` — que não é o do V8PRO — e pode
> pedir cobrança. As regras são aplicadas pelo Console, como abaixo.

## Aplicar as regras do Firestore (passo a passo)

1. Abra o **Console do Firebase** e entre no projeto
   `orcamentooficina-dc826`.
2. No menu, vá em **Firestore Database**.
3. No **seletor de database** (no topo da página), escolha o
   database **`orcamentooficina`** — NÃO o `(default)`.
4. Abra a aba **Regras**.
5. Apague o conteúdo atual e **cole todo o conteúdo** do arquivo
   [`firestore.rules`](firestore.rules) desta pasta.
6. Clique em **Publicar**.

Sem esse passo, o site novo vai dar erro de permissão ao carregar
os dados (as regras antigas não deixam o navegador escrever no
cache de preços nem o admin gerenciar outros usuários).

O que as regras liberam:

- `tenants/{e-mail}/...` — só o próprio usuário (dados da oficina).
- `users/{e-mail}` — o próprio usuário **ou o admin**
  (`tecsanderson42@gmail.com`), que precisa ler/escrever qualquer
  usuário para ativar, bloquear e renovar clientes.
- `v8_precos_comunitarios_TESTE` — leitura e escrita para usuários
  logados (cache comunitário de preços).
- `v8_precos_comunitarios` — leitura para logados, escrita negada.
- Todo o resto — negado.

## Trial de 30 dias (não é o Firebase "vencendo")

O login continua com a mesma regra de antes: no login, o site lê
`users/{e-mail}` no Firestore. Se o usuário não for o admin e
`data_criacao` tiver 30 dias ou mais, ele é deslogado com a mensagem
de período expirado. Se a leitura falhar, o login entra em modo
fail-safe e a sessão é mantida (como antes).

- O admin (`tecsanderson42@gmail.com`) **nunca expira**.
- **Renovar um cliente:** no painel admin, use a renovação (+30 dias).

## Consulta de placa — o que mudou

A consulta continua na mesma ordem: (1) veículos já cadastrados no
Firestore da oficina; (2) BHCD CarPlateAPI; (3) mock ABC1234/V8PRO.

Mas a instância da BHCD (`carplateapi.bhcd.com.br`) **não está
respondendo** — testada em 05/12/2026, sem resposta HTTP (a placa
**FMB3F30**, por exemplo, voltava 503 no backend antigo, como todas
as rotas `/api`). Por isso, na Fase 2:

- Se a BHCD falhar (fora do ar, CORS ou timeout de 8 segundos), a
  tela **não trava** e **não mostra erro genérico**: aparece a
  mensagem clara **"Consulta automática indisponível no momento
  (serviço de placas fora do ar). Cadastre o veículo manualmente
  abaixo."** e o formulário de cadastro manual já vem preenchido com
  a placa — é só completar marca/modelo/ano e salvar.
- A BHCD é a **Car Plate API** (Flask + Cloudscraper +
  BeautifulSoup, `GET /search?p=PLACA`):
  https://github.com/danielluisborges/car_plate_api

**Alternativa futura (não fazer agora, sem pedir ao usuário):**
hospedar a própria Car Plate API (por exemplo, no plano gratuito de
um host) e trocar a URL no `script.js` (função `v8BuscarVeiculo`)
pela instância própria. Nada foi hospedado nesta fase.

## Limitações conhecidas da Fase 2

- **Previsão de preço sem scraping:** o scraping do Mercado Livre
  não roda no navegador (CORS). A IA de preços agora usa **só o
  cache comunitário** (`v8_precos_comunitarios_TESTE`, válido por 30
  dias). Sem cache, mostra "Não Encontrado" e o usuário informa o
  preço — que alimenta o cache para os próximos. O resto do fluxo
  (divisor, margem, contribuir preço) continua igual.
- **Excluir cliente não apaga a conta de login:** o navegador não
  pode apagar a conta Auth de outra pessoa. Ao excluir um cliente
  no painel admin, o documento `users/{e-mail}` é apagado (o acesso
  acaba na hora), mas a conta Auth precisa ser apagada no Console do
  Firebase (Authentication > usuário > Excluir), se necessário. O
  próprio painel avisa isso ao concluir.
- **Criar usuário:** o admin cria a conta sem ser deslogado (usa um
  app Firebase secundário, descartado logo depois).
- **Índices do Firestore:** as listagens ordenadas e os filtros
  compostos tentam a consulta normal primeiro; se faltar um índice,
  o site ordena/filtra em memória sozinho, sem erro na tela. Se
  alguma tela ficar lenta com muitos registros, vale criar o índice
  composto sugerido no console do navegador.
- **Sem testes automatizados:** o projeto não tem testes. Depois de
  publicar, teste as telas na ordem abaixo.

## Testar depois de publicar

1. Abra https://orcamentooficina-dc826.web.app/ e faça login.
2. **Placa FMB3F30:** busque na tela "Consultar Veículo". Como a
   BHCD está fora do ar e a placa não está cadastrada, deve aparecer
   a mensagem de consulta indisponível + cadastro manual (não pode
   travar nem dar erro genérico). Cadastre a placa manualmente e
   busque de novo — agora deve vir do Firestore ("Nuvem - V8PRO").
   Placas **ABC1234** e **V8PRO** continuam funcionando pelo mock.
3. Crie um orçamento, aprove/execute e entregue — confira o número
   (ORC-...) e a OS (OS-...).
4. Estoque: cadastre um item, ajuste a quantidade, confira a
   reserva e a baixa na entrega.
5. Financeiro e dashboard: confira faturamento, ticket médio e
   conversão do mês.
6. Notificações: confira alerta de estoque baixo e o silenciar.
7. Admin (só `tecsanderson42@gmail.com`): abra o painel, liste os
   usuários e teste renovar um cliente.
8. IA de preços: com cache vazio, deve mostrar "Não Encontrado";
   informe um preço e contribua — na próxima consulta igual, o
   preço deve vir da "Rede V8PRO (TESTE)".

## Arquitetura (arquivos)

```
refactored-v2/
├── frontend/
│   ├── index.html            # Shell + importmap do SDK modular
│   ├── firestore-v2.js       # NOVO: ponte Firestore (SDK modular, database `orcamentooficina`)
│   ├── script.js             # Lógica do app; apiFetch agora é roteador local (APP_VERSION 5.0.0)
│   ├── styles.css / nitro_dash.css / v8_elite_animations.css
│   ├── sw.js                 # Service Worker PWA (cache v4)
│   └── manifest.json + logos
├── backend/                  # SÓ REFERÊNCIA — não é mais usado em produção
│   ├── functions/src/app.js  # App Express antigo (fonte das regras migradas)
│   └── ...
├── firebase.json             # Só hosting (sem functions, sem /api, sem firestore)
├── firestore.rules           # Regras — aplicar pelo CONSOLE (ver acima)
├── README-ORIGINAL.md        # README da versão anterior (referência)
└── .firebaserc               # Projeto: orcamentooficina-dc826
```
