// firestore-v2.js — Ponte Firestore (SDK MODULAR) do V8PRO — Fase 2.
//
// POR QUE MODULAR (e não compat)?
// O banco do projeto NÃO é o database padrão: o databaseId é
// `orcamentooficina`. O SDK compat (`firebase.firestore(app?)`)
// só aceita um app opcional e sempre abre o database `(default)` —
// não há parâmetro de database nomeado na API compat/v8 (ver
// https://firebase.google.com/docs/reference/js/v8/firebase.firestore).
// O database nomeado só existe no SDK modular:
//   getFirestore(app, 'orcamentooficina')
//
// COMO FUNCIONA:
// - Este arquivo é um <script type="module"> carregado pelo index.html.
// - Ele inicializa o MESMO app Firebase (mesmo firebaseConfig do
//   script.js) no registro do SDK modular e abre o Firestore do
//   database `orcamentooficina`.
// - O Auth continua sendo o compat (script.js). Para o Firestore
//   enviar o token do usuário nas requisições, este módulo também
//   cria a instância modular de Auth do mesmo app: ela lê o MESMO
//   usuário persistido (a chave de persistência é derivada de apiKey
//   + nome do app, idêntica nos dois SDKs), então não há segundo
//   login — só aguardamos a restauração do estado (onAuthStateChanged).
// - Tudo que o script.js (clássico, não-módulo) precisa é exposto
//   em `window.V8FS`. O script.js NUNCA importa nada daqui: ele só
//   aguarda `window.V8FS.ready` e usa as funções expostas.
//
// Plano Spark, sem Cloud Functions, sem billing: só Hosting + Auth
// + Firestore. Nada aqui cria função, cobra, ou usa Admin SDK.
import { initializeApp, getApp, deleteApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signOut, sendPasswordResetEmail } from 'firebase/auth';
import {
    getFirestore,
    collection, doc, getDoc, setDoc, updateDoc, addDoc, deleteDoc,
    getDocs, query, where, orderBy, limit,
    runTransaction, writeBatch,
    serverTimestamp, Timestamp
} from 'firebase/firestore';

// MESMA config pública do script.js — manter as duas sincronizadas.
// (É a config web pública do Firebase; não é segredo.)
const firebaseConfig = {
    apiKey: "AIzaSyCgjY9Q0OktMDUCMe899seMX_1Su8Dqtg0",
    authDomain: "orcamentooficina-dc826.firebaseapp.com",
    projectId: "orcamentooficina-dc826",
    storageBucket: "orcamentooficina-dc826.firebasestorage.app",
    messagingSenderId: "799907458010",
    appId: "1:799907458010:web:07d0f975a6a41462fc2ee3",
    measurementId: "G-GF79ER93KM"
};

export const DATABASE_ID = 'orcamentooficina';

let app;
try {
    app = getApp();
} catch (e) {
    app = initializeApp(firebaseConfig);
}

// Firestore do database NOMEADO (não o padrão).
// Envolto em try/catch: se a inicialização falhar, o erro fica
// registrado em window.V8FS_ERROR para aparecer no console do
// navegador — antes, o módulo morria em silêncio e o site só
// mostrava "Módulo Firestore não carregou", sem dizer o porquê.
let db;
try {
    db = getFirestore(app, DATABASE_ID);
} catch (e) {
    console.error('❌ [FS-V2] Falha ao abrir o Firestore:', e);
    window.V8FS_ERROR = (e && e.message) || String(e);
    throw e;
}

// Auth modular do mesmo app — só para o Firestore obter o ID token
// do usuário já logado pelo Auth compat. Não faz login por aqui.
const mAuth = getAuth(app);

// A restauração do usuário persistido é assíncrona; o roteador
// (apiFetch, no script.js) aguarda esta promise antes de falar
// com o Firestore. Timeout de segurança: nunca travar a UI.
//
// ATENÇÃO: NÃO usar authStateReady() aqui — ele só existe no SDK
// a partir da versão 10.8, e o projeto usa a 10.7.1. Importar um
// nome que não existe derruba o módulo inteiro com SyntaxError
// (foi o que travou estoque, placa e financeiro em 05/12/2026).
// onAuthStateChanged existe desde sempre e resolve o mesmo problema.
const ready = Promise.race([
    new Promise((resolve) => {
        const parar = onAuthStateChanged(mAuth, () => {
            parar();
            console.log('🔥 [FS-V2] Firestore pronto (database: ' + DATABASE_ID + '). Usuário modular:', mAuth.currentUser ? mAuth.currentUser.email : '(nenhum)');
            resolve();
        });
    }),
    new Promise((resolve) => setTimeout(() => {
        console.warn('⚠️ [FS-V2] Timeout aguardando Auth modular — seguindo mesmo assim.');
        resolve();
    }, 8000))
]).catch((e) => {
    console.warn('⚠️ [FS-V2] Falha ao aguardar Auth modular:', e);
});

// App secundário (admin cria usuário sem deslogar o admin).
// Cada chamada cria uma instância com nome único; quem chama deve
// fazer signOut dela depois (o roteador já faz isso).
let secondaryCount = 0;
function getSecondaryAuth() {
    secondaryCount += 1;
    const secondaryApp = initializeApp(firebaseConfig, 'adminSecondary-' + secondaryCount + '-' + Date.now());
    return { app: secondaryApp, auth: getAuth(secondaryApp) };
}

// Exposição para o script.js clássico (que não pode usar import).
window.V8FS = {
    db,
    auth: mAuth,
    ready,
    getSecondaryAuth,
    deleteApp,
    sendPasswordResetEmail: (email) => sendPasswordResetEmail(mAuth, email),
    createUserWithEmailAndPassword,
    signOut,
    serverTimestamp,
    Timestamp,
    fns: {
        collection, doc, getDoc, setDoc, updateDoc, addDoc, deleteDoc,
        getDocs, query, where, orderBy, limit,
        runTransaction, writeBatch
    }
};
window.__v8_firestoreReady = ready;
