// index.js — Entry point da Cloud Function `api`.
//
// O Firebase Hosting reescreve /api/** para esta função
// (ver firebase.json na raiz). Se ela não estiver implantada,
// TODAS as chamadas /api respondem 503 — foi exatamente o que
// aconteceu em produção em dez/2026: o front carregava, o login
// entrava, mas catálogo, config, modelos e estoque voltavam 503.
//
// Deploy:  firebase deploy --only functions
// Logs:     firebase functions:log
const functions = require('firebase-functions/v1');
const app = require('./src/app');

exports.api = functions.https.onRequest(app);
