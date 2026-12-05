// admin.js — Inicialização ÚNICA do Firebase Admin SDK.
//
// Antes, cada arquivo (server.js, functions/index.js, tools/*.js,
// check_*.js) inicializava o Admin do seu jeito — e o server local
// exigia um arquivo serviceAccountKey.json com a chave privada
// dentro do repositório. Essa chave vazou para dentro do zip e,
// se fosse para o GitHub, qualquer pessoa poderia administrar o
// projeto Firebase inteiro.
//
// Agora a regra é uma só:
//   - No Cloud Functions / Cloud Run: credencial padrão do ambiente.
//   - Localmente: exporte GOOGLE_APPLICATION_CREDENTIALS apontando
//     para a chave da conta de serviço (fora do repositório).
//     Ex.: export GOOGLE_APPLICATION_CREDENTIALS=$HOME/.secrets/v8pro-admin.json
//
// O banco usado é o Firestore de databaseId 'orcamentooficina'
// (não o database padrão), igual ao código original.
const admin = require('firebase-admin');
const { getFirestore } = require('firebase-admin/firestore');

if (!admin.apps.length) {
    admin.initializeApp();
}

const firestore = getFirestore('orcamentooficina');

module.exports = { admin, firestore };
