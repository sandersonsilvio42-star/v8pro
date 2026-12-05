// V8PRO VERSION CONTROL
const APP_VERSION = '5.3.0';
// Antes: a cada versão nova a página recarregava sozinha (location.reload),
// então depois de cada deploy o login carregava DUAS vezes. Agora só
// limpa o cache antigo e segue — sem recarregar.
if (localStorage.getItem('v8pro_version') !== APP_VERSION) {
    localStorage.clear(); // Limpa cache antigo para evitar conflitos
    localStorage.setItem('v8pro_version', APP_VERSION);
}

// Configurações do Firebase
const firebaseConfig = {
    apiKey: "AIzaSyCgjY9Q0OktMDUCMe899seMX_1Su8Dqtg0",
    authDomain: "orcamentooficina-dc826.firebaseapp.com",
    projectId: "orcamentooficina-dc826",
    storageBucket: "orcamentooficina-dc826.firebasestorage.app",
    messagingSenderId: "799907458010",
    appId: "1:799907458010:web:07d0f975a6a41462fc2ee3",
    measurementId: "G-GF79ER93KM"
};

firebase.initializeApp(firebaseConfig);
const auth = firebase.auth();

// Configurar persistência para LOCAL (mantém logado mesmo se fechar a aba/navegador)
auth.setPersistence(firebase.auth.Auth.Persistence.LOCAL)
    .then(() => console.log('🔐 [AUTH] Persistência configurada para LOCAL'))
    .catch(err => console.error('❌ [AUTH] Erro ao configurar persistência:', err));

// Fase 2: sem backend /api e sem Cloud Function — o frontend fala
// direto com o Firestore (database `orcamentooficina`) pelo roteador
// local apiFetch, via SDK modular (frontend/firestore-v2.js).

let currentUser = null;
let veiculoSelecionado = null;
let orcamentoIdEmEdicao = null;

// ===== AUTENTICAÇÃO =====

// Escutar mudanças de estado do usuário
auth.onAuthStateChanged(async (user) => {
    const overlay = document.getElementById('auth-overlay');
    const initialLoader = document.getElementById('initial-loader');

    if (user) {
        // --- PRIORIDADE MÁXIMA: Revelar Interface Original ---
        // Removendo o loader/overlay imediatamente para evitar o estado 'validando' travado
        currentUser = user;
        // document.body.classList.remove("auth-required");
        // if (overlay) overlay.style.display = "none";
        if (initialLoader) {
            initialLoader.style.opacity = '0';
            setTimeout(() => initialLoader.remove(), 400);
        }
        
        const displayEmail = document.getElementById('user-display-email');
        if (displayEmail) displayEmail.textContent = user.email;

        // --- DETECÇÃO DE ADMIN (V8PRO OWNER) — Executa SEMPRE, antes do guard de sessão ---
        if (user.email === 'tecsanderson42@gmail.com') {
            const adminSec = document.getElementById('admin-menu-section');
            if (adminSec) adminSec.style.setProperty('display', 'block', 'important');
            const mobileAdmin = document.getElementById('mobile-admin-btn');
            if (mobileAdmin) mobileAdmin.style.display = 'flex';
            console.log("👑 Modo Administrador Ativado para:", user.email);
        } else {
            const adminSec = document.getElementById('admin-menu-section');
            if (adminSec) adminSec.style.display = 'none';
            const mobileAdmin = document.getElementById('mobile-admin-btn');
            if (mobileAdmin) mobileAdmin.style.display = 'none';
        }

        // --- VERIFICAÇÃO DE STATUS ANTES DE DESTRAVAR A TELA ---
        // (v5.3.0) Antes, a tela destravava na hora e a checagem de
        // "troca de senha obrigatória" rodava em segundo plano — na
        // prática o modal de troca nem sempre aparecia e o cliente
        // entrava direto no sistema com a senha provisória. Agora a
        // gente confere o status PRIMEIRO (uma leitura rápida) e só
        // destrava se não houver nada pendente. Se a leitura falhar
        // ou demorar mais de 10s, libera o acesso (fail-safe).
        const statusLogin = await getUserStatusComTimeout(user.email, 10000);
        if (statusLogin && (statusLogin.ativo === 0 || statusLogin.ativo === false)) {
            await auth.signOut();
            mostrarToast('❌ Acesso INATIVO. Contate o suporte.', 'error');
            return;
        }
        if (statusLogin && statusLogin.reset_obrigatorio) {
            // Trava a tela e mostra o modal de troca de senha.
            document.body.classList.add('auth-required');
            if (overlay) overlay.style.display = 'flex';
            const lf = document.getElementById('login-form');
            if (lf) lf.style.display = 'none';
            const modalReset = document.getElementById('password-reset-modal');
            if (modalReset) modalReset.style.display = 'flex';
            return; // não destrava, não carrega dados
        }

        // --- DESTRAVA INTERFACE IMEDIATA (antes de carregar dados) ---
        // A tela só aparecia depois que catálogo + modelos terminavam de
        // baixar do Firestore — por isso o login parecia demorar tanto.
        // Agora a interface abre na hora e os dados carregam por trás.
        document.body.classList.remove('auth-required');
        if (overlay) overlay.style.display = "none";

        // Resetar botões de login para o estado original caso tenham ficado travados
        document.querySelectorAll('#login-form button, #signup-form button').forEach(b => {
            const originalText = b.getAttribute('data-original-text') || 'Entrar';
            b.textContent = originalText;
            b.disabled = false;
        });

        // SEMPRE carrega configurações no login (em segundo plano)
        carregarConfiguracoes();

        // --- CARREGA DADOS SaaS em segundo plano (sem travar a tela) ---
        (async () => {
            try {
                console.log('📡 [SaaS] Iniciando sincronização de dados...');
                await carregarCatalogoNuvem();
                await carregarModelosCustomizados();
            } catch (e) { console.warn("⚠️ [SaaS] Erro ao carregar dados:", e); }
        })();

        if (sessionStorage.getItem('v8_auth_init')) {
            console.log('🔐 [AUTH] Sessão já inicializada, interface ativa.');
            return;
        }

        console.log('📡 Logado como:', user.email);

        // Carrega aba inicial
        const savedTab = localStorage.getItem('activeTab');
        const targetTab = savedTab || 'orcamento';
        const tabBtns = document.querySelectorAll('.nav-btn');
        tabBtns.forEach(btn => {
            const btnTab = btn.getAttribute('data-tab');
            if (btnTab === targetTab) {
                if (!btn.classList.contains('active')) btn.click();
            }
        });

        // Marca como inicializado na sesso para evitar loops definitivos
        sessionStorage.setItem('v8_auth_init', 'true');

    } else {
        currentUser = null;
        document.body.classList.add('auth-required');

        // SÓ MOSTRA O LOGIN SE NÃO ESTIVER CARREGANDO OU JÁ TIVER CONFIRMADO QUE NÃO TEM USER
        if (overlay) overlay.style.display = 'flex'; document.getElementById("password-reset-modal").style.display = "none"; document.getElementById("login-form").style.display = "block";

        // Resetar botões de login/cadastro
        document.querySelectorAll('#login-form button, #signup-form button').forEach(b => {
            b.textContent = b.getAttribute('data-original-text') || b.textContent;
            b.disabled = false;
        });

        console.log('🚪 Deslogado');
    }

    // --- TIMEOUT DE SEGURANÇA PARA O LOADER ---
    // Se em 3 segundos nada acontecer, removemos o loader de qualquer forma para não travar o usuário
    setTimeout(() => {
        if (initialLoader) {
            initialLoader.style.opacity = '0';
            setTimeout(() => initialLoader.remove(), 400);
        }
    }, 3000);
});

// ===== INSTALAR COMO APLICATIVO (PWA — v5.3.0) =====
// No Android/Chrome o navegador avisa (beforeinstallprompt) quando
// o app pode ser instalado; a gente guarda esse aviso e mostra o
// botão "Instalar aplicativo". No iPhone não existe esse aviso — o
// botão abre o passo a passo (Compartilhar > Adicionar à Tela de
// Início). Se já estiver instalado, o botão some.
let _promptInstalar = null;

function _ehIPhone() {
    return /iphone|ipad|ipod/i.test(navigator.userAgent || '');
}
function _jaInstalado() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
        || navigator.standalone === true;
}
function _mostrarBotoesInstalar() {
    if (_jaInstalado()) return;
    document.querySelectorAll('.btn-instalar-app').forEach(b => { b.style.display = ''; });
}
function _esconderBotoesInstalar() {
    document.querySelectorAll('.btn-instalar-app').forEach(b => { b.style.display = 'none'; });
}

window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // segura o aviso automático do Chrome
    _promptInstalar = e;
    _mostrarBotoesInstalar();
});
window.addEventListener('appinstalled', () => {
    _promptInstalar = null;
    _esconderBotoesInstalar();
    mostrarToast('✅ V8PRO instalado! Procure o ícone na tela inicial.', 'success');
});

function instalarApp() {
    if (_promptInstalar) {
        // Android/Chrome: abre o instalador do sistema
        _promptInstalar.prompt();
        _promptInstalar.userChoice.then(() => { _promptInstalar = null; });
        return;
    }
    // iPhone (ou navegador sem aviso): mostra o passo a passo
    const modal = document.getElementById('modal-instalar-app');
    if (!modal) return;
    const ios = document.getElementById('instalar-app-ios');
    const and = document.getElementById('instalar-app-android');
    if (_ehIPhone()) {
        if (ios) ios.style.display = 'block';
        if (and) and.style.display = 'none';
    } else {
        if (ios) ios.style.display = 'none';
        if (and) and.style.display = 'block';
    }
    modal.style.display = 'flex';
}
function fecharModalInstalarApp() {
    const modal = document.getElementById('modal-instalar-app');
    if (modal) modal.style.display = 'none';
}
async function confirmarInstalarApp() {
    if (_promptInstalar) {
        _promptInstalar.prompt();
        _promptInstalar.userChoice.then(() => { _promptInstalar = null; });
        fecharModalInstalarApp();
    } else {
        mostrarToast('ℹ️ No menu do navegador (⋮), toque em "Instalar app" ou "Adicionar à tela inicial".', 'info');
    }
}

document.addEventListener('DOMContentLoaded', () => {
    // No iPhone o botão aparece direto (não há aviso automático);
    // no Android ele só aparece quando o Chrome liberar a instalação.
    if (_ehIPhone() && !_jaInstalado()) _mostrarBotoesInstalar();
});

// ===== SISTEMA DE NOTIFICAÇÕES (TOAST) =====
function mostrarToast(mensagem, tipo = 'success') {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    toast.className = `toast ${tipo}`;

    let icon = '✅';
    if (tipo === 'error') icon = '❌';
    if (tipo === 'warning') icon = '⚠️';
    if (tipo === 'info') icon = 'ℹ️';

    toast.innerHTML = `
        <div class="toast-icon">${icon}</div>
        <div class="toast-content">${mensagem}</div>
        <button class="toast-close" onclick="this.parentElement.remove()">✕</button>
    `;

    container.appendChild(toast);

    // Auto-remove após 60 segundos (atendendo pedido do usuário para captura de tela)
    setTimeout(() => {
        if (toast && toast.parentElement) {
            toast.classList.add('fade-out');
            setTimeout(() => {
                if (toast.parentElement) toast.remove();
            }, 300);
        }
    }, 4000);
}

// ============================================================
// FASE 2 — ROTEADOR LOCAL: o frontend fala DIRETO com o Firestore
// (sem Cloud Function, sem /api, plano Spark, sem billing).
// A apiFetch mantém a MESMA assinatura de antes (endpoint, options)
// e devolve um objeto compatível com Response:
//   { ok, status, statusText, json: async () => dados, text: async () => string }
// Por dentro ela executa a operação equivalente no Firestore do
// database `orcamentooficina` via SDK modular (window.V8FS,
// carregado por frontend/firestore-v2.js).
// Códigos de status mantidos como o frontend já trata:
// 200 ok, 201 criado, 400 validação, 404 não encontrado,
// 401 sem usuário logado, 403 admin only, 500/503 erro.
// ============================================================
const ADMIN_EMAIL = 'tecsanderson42@gmail.com';

function v8Resp(status, data) {
    const textos = { 200: 'OK', 201: 'Created', 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 500: 'Internal Server Error', 503: 'Service Unavailable' };
    return {
        ok: status >= 200 && status < 300,
        status,
        statusText: textos[status] || '',
        json: async () => data,
        text: async () => (typeof data === 'string' ? data : JSON.stringify(data))
    };
}

// Converte Timestamps do Firestore para string ISO (o frontend espera
// data_criacao como string ISO) — recursivo em objetos e arrays.
function v8Serializar(valor) {
    if (valor === null || valor === undefined) return valor;
    if (typeof valor === 'object') {
        if (typeof valor.toDate === 'function') {
            try { return valor.toDate().toISOString(); } catch (e) { return valor; }
        }
        if (valor instanceof Date) return valor.toISOString();
        if (Array.isArray(valor)) return valor.map(v8Serializar);
        const out = {};
        for (const k of Object.keys(valor)) out[k] = v8Serializar(valor[k]);
        return out;
    }
    return valor;
}

function v8DocComId(snap) {
    return { id: snap.id, ...v8Serializar(snap.data()) };
}

function v8Base64Utf8(str) {
    // Igual ao Buffer.from(str).toString('base64') do backend (UTF-8).
    return btoa(unescape(encodeURIComponent(str)));
}

// Aguarda o módulo Firestore (firestore-v2.js) ficar pronto.
// Se o módulo não aparecer (CDN lento, service worker com cache
// velho, falha transitória), tenta importar de novo com cache-buster
// em vez de desistir — antes, o erro 503 travava estoque e placa.
let _v8fsCache = null;
async function v8FS() {
    if (_v8fsCache) return _v8fsCache;
    const esperar = async (ms) => {
        const inicio = Date.now();
        while (!window.V8FS && Date.now() - inicio < ms) {
            await new Promise(r => setTimeout(r, 200));
        }
        return !!window.V8FS;
    };
    // 1ª espera: o módulo normal (até 15s)
    if (!(await esperar(15000))) {
        console.warn('⚠️ [V8FS] Módulo não apareceu — tentando recarregar o módulo...');
        try {
            await import('./firestore-v2.js?v=' + Date.now());
        } catch (e) {
            console.error('❌ [V8FS] Falha ao reimportar o módulo:', e);
        }
        // 2ª espera: depois da reimportação (mais 15s)
        if (!(await esperar(15000))) {
            const detalhe = window.V8FS_ERROR ? (' Detalhe: ' + window.V8FS_ERROR) : '';
            throw new Error('Módulo Firestore não carregou (verifique a conexão).' + detalhe);
        }
    }
    await window.V8FS.ready;
    _v8fsCache = window.V8FS;
    return _v8fsCache;
}

function v8EmailLogado() {
    const u = currentUser || auth.currentUser;
    return (u && u.email) ? u.email.toLowerCase() : null;
}

// Lê (ou cria, no primeiro acesso) o documento de status do usuário.
// Usado pelo login e pelo onAuthStateChanged — NUNCA desloga por falha
// de leitura: em caso de erro devolve null e quem chamou segue em
// modo fail-safe (sessão mantida), como antes.
//
// (v5.3.0) Se o documento não existe e NÃO é o admin, cria com
// reset_obrigatorio: 1 — ou seja, quem foi criado só no login (ex.:
// a criação pelo admin falhou no meio do caminho) ainda é obrigado
// a trocar a senha no primeiro acesso, em vez de entrar direto.
async function getUserStatus(email) {
    const em = String(email || '').toLowerCase();
    if (!em) return null;
    try {
        const F = await v8FS();
        const ref = F.fns.doc(F.db, 'users', em);
        const snap = await F.fns.getDoc(ref);
        if (snap.exists()) return v8Serializar(snap.data());
        const novo = { ativo: 1, reset_obrigatorio: em === ADMIN_EMAIL ? 0 : 1, data_criacao: new Date().toISOString() };
        await F.fns.setDoc(ref, novo);
        return novo;
    } catch (e) {
        console.warn('⚠️ [AUTH] Falha ao ler/criar status do usuário:', e.message);
        return null;
    }
}

// Mesmo que getUserStatus, mas desiste após `ms` e devolve null
// (fail-safe: quem chamou libera o acesso em vez de travar o login).
async function getUserStatusComTimeout(email, ms) {
    return Promise.race([
        getUserStatus(email),
        new Promise((resolve) => setTimeout(() => resolve(null), ms || 10000))
    ]);
}

// Valor comparável para ordenação em memória (fallback sem índice).
function v8ValorOrd(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object' && typeof v.toDate === 'function') return v.toDate().getTime();
    if (v instanceof Date) return v.getTime();
    return v;
}
function v8Comparar(a, b, dir) {
    const va = v8ValorOrd(a), vb = v8ValorOrd(b);
    if (va < vb) return dir === 'desc' ? 1 : -1;
    if (va > vb) return dir === 'desc' ? -1 : 1;
    return 0;
}

// Lista uma coleção com orderBy; se o Firestore exigir índice e falhar,
// busca tudo e ordena em memória (mesmo resultado, sem travar a tela).
async function v8ListarOrdenado(F, collRef, campo, dir) {
    try {
        const q = campo ? F.fns.query(collRef, F.fns.orderBy(campo, dir || 'asc')) : collRef;
        const snap = await F.fns.getDocs(q);
        return snap.docs;
    } catch (e) {
        console.warn('⚠️ [V8FS] orderBy falhou (índice ausente?) — ordenando em memória:', e.message);
        const snap = await F.fns.getDocs(collRef);
        const docs = snap.docs.slice();
        if (campo) docs.sort((a, b) => v8Comparar(a.data()[campo], b.data()[campo], dir));
        return docs;
    }
}

// Lista com filtros where; se faltar índice composto, filtra em memória.
async function v8ListarOnde(F, collRef, filtros) {
    try {
        let q = collRef;
        for (const f of filtros) q = F.fns.query(q, F.fns.where(f.campo, f.op, f.valor));
        const snap = await F.fns.getDocs(q);
        return snap.docs;
    } catch (e) {
        console.warn('⚠️ [V8FS] where falhou (índice ausente?) — filtrando em memória:', e.message);
        const snap = await F.fns.getDocs(collRef);
        return snap.docs.filter(d => {
            const data = d.data();
            return filtros.every(f => {
                if (f.op === '==') return data[f.campo] === f.valor;
                if (f.op === 'in') return f.valor.includes(data[f.campo]);
                return true;
            });
        });
    }
}

// Próximo número de contador (transação — evita ORC/OS duplicado).
async function v8ProximoNumero(F, tenantRef, counterId) {
    const ref = F.fns.doc(tenantRef, 'counters', counterId);
    return await F.fns.runTransaction(F.db, async (t) => {
        const d = await t.get(ref);
        const val = (d.exists() ? (d.data().last || 0) : 0) + 1;
        t.set(ref, { last: val });
        return val;
    });
}

// ---------- CONSULTA DE PLACA (Fase 2 + base compartilhada) ----------
// Ordem:
//   1) Firestore do tenant (veiculos/{placa}) — veículos da própria oficina;
//   2) Base compartilhada (veiculos_compartilhados/{placa}) — rede V8PRO:
//      quando QUALQUER oficina consulta uma placa nova, o veículo vai
//      para essa base; na próxima vez, qualquer oficina acha a placa
//      nela SEM gastar crédito na API. Só vão dados do veículo (marca,
//      modelo, ano, cor, cidade, UF, chassi) — nunca dados do cliente
//      nem da oficina que consultou;
//   3) API de placas na Vercel (car-plate-api, APIBrasil tipo fipe);
//      achou, salva no tenant E na base compartilhada;
//   4) mock ABC1234/V8PRO.
// Se nada achar, devolve 404 e a tela já preenche o cadastro manual
// com a placa — o usuário cadastra o veículo (POST /veiculo também
// alimenta a base compartilhada) e segue o fluxo.
// FUTURO (não fazer agora): quando a placa for consultada, trazer
// também as manutenções mais recentes do carro — os dados virão da
// base compartilhada (subcoleção manutencoes de cada placa).
// Cache da sessão (v5.3.0): placa já consultada nesta sessão não
// bate no banco nem na API de novo — volta na hora e sem gastar
// crédito. O dedupe também evita 2 cobranças se o usuário clicar
// 2 vezes rápido no Buscar (a 2ª espera a 1ª terminar).
const _placaCacheSessao = new Map();
const _placaEmAndamento = new Map();

async function v8BuscarVeiculo(F, email, placa) {
    if (_placaCacheSessao.has(placa)) {
        console.log('⚡ [Placas] ' + placa + ' veio do cache da sessão (sem custo).');
        return v8Resp(200, _placaCacheSessao.get(placa));
    }
    if (_placaEmAndamento.has(placa)) return _placaEmAndamento.get(placa);
    const promessa = v8BuscarVeiculoReal(F, email, placa);
    _placaEmAndamento.set(placa, promessa);
    try {
        const resp = await promessa;
        if (resp.ok) _placaCacheSessao.set(placa, await resp.json());
        return resp;
    } finally {
        _placaEmAndamento.delete(placa);
    }
}

async function v8BuscarVeiculoReal(F, email, placa) {
    // 1. Firestore do tenant
    try {
        const snap = await F.fns.getDoc(F.fns.doc(F.db, 'tenants', email, 'veiculos', placa));
        if (snap.exists()) return v8Resp(200, { ...v8Serializar(snap.data()), fonte: 'Nuvem - V8PRO' });
    } catch (e) { console.error('Erro search local cloud:', e); }

    // 2. Base compartilhada V8PRO (rede entre oficinas)
    try {
        const snap = await F.fns.getDoc(F.fns.doc(F.db, 'veiculos_compartilhados', placa));
        if (snap.exists()) return v8Resp(200, { ...v8Serializar(snap.data()), fonte: 'Base compartilhada V8PRO' });
    } catch (e) { console.error('Erro search base compartilhada:', e); }

    // 3. API de placas na Vercel (APIBrasil, tipo fipe — pode falhar
    // por rede, CORS ou token ausente; capturado, nunca trava a tela).
    // Timeout de 12s (v5.3.0): antes eram 60s — se a API estivesse
    // lenta ou fora do ar, a tela ficava travada 1 minuto antes de
    // liberar o cadastro manual. A Vercel acorda em poucos segundos,
    // então 12s é suficiente; passou disso, vai direto para o manual.
    let apiIndisponivel = false;
    try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 12000);
        let resp;
        try {
            resp = await fetch('https://car-plate-api-vercel.vercel.app/search?p=' + placa, { signal: ctrl.signal });
        } finally { clearTimeout(timer); }
        if (resp && resp.ok) {
            const j = await resp.json().catch(() => null);
            if (j && j.data) {
                const d = j.data;
                const motor = d.Cilindrada ? (parseInt(String(d.Cilindrada).match(/\d+/)) / 1000).toFixed(1) : 'N/A';
                const veiculo = {
                    placa,
                    marca: d.Marca || 'Não informada',
                    modelo: d.Modelo || 'Não informado',
                    ano: d['Ano Modelo'] || d.Ano || 'N/A',
                    motor: motor,
                    cor: d.Cor || 'N/A',
                    cidade: d['Município'] || 'N/A',
                    estado: d.UF || 'N/A',
                    fonte: 'API de placas'
                };
                // Salva na base compartilhada (rede V8PRO) e no tenant,
                // para a próxima busca não gastar crédito de novo.
                const compartilhado = {
                    placa,
                    marca: veiculo.marca,
                    modelo: veiculo.modelo,
                    ano: veiculo.ano,
                    motor: veiculo.motor,
                    cor: veiculo.cor,
                    cidade: veiculo.cidade,
                    estado: veiculo.estado,
                    atualizado_em: F.serverTimestamp()
                };
                try {
                    await F.fns.setDoc(F.fns.doc(F.db, 'veiculos_compartilhados', placa), compartilhado, { merge: true });
                } catch (e) { console.error('Erro ao salvar na base compartilhada:', e); }
                try {
                    await F.fns.setDoc(F.fns.doc(F.db, 'tenants', email, 'veiculos', placa), { ...compartilhado, data_registro: F.serverTimestamp() }, { merge: true });
                } catch (e) { console.error('Erro ao salvar veículo no tenant:', e); }
                return v8Resp(200, veiculo);
            }
        }
        // Respondeu mas sem dados da placa: API está no ar, a placa
        // não existe nela — segue para mock / 404 normal.
    } catch (e) {
        apiIndisponivel = true;
        console.warn('⚠️ [Placas] Indisponível para ' + placa + ':', e.message);
    }

    // 4. Mock (último fallback, igual ao backend)
    const mockDatabase = {
        'ABC1234': { placa: 'ABC1234', marca: 'Toyota', modelo: 'Corolla', ano: 2022, motor: '2.0L', cor: 'Preto', fonte: 'Simulação' },
        'V8PRO': { placa: 'V8PRO', marca: 'Porsche', modelo: '911 GT3', ano: 2024, motor: '4.0L', cor: 'Laranja Nitro', fonte: 'Promoção V8PRO' }
    };
    if (mockDatabase[placa]) return v8Resp(200, mockDatabase[placa]);

    if (apiIndisponivel) {
        return v8Resp(404, {
            erro: 'Veículo não encontrado',
            mensagem: 'Consulta automática indisponível no momento (serviço de placas fora do ar). Cadastre o veículo manualmente abaixo.'
        });
    }
    return v8Resp(404, {
        erro: 'Veículo não encontrado',
        mensagem: 'Placa não encontrada. Cadastre o veículo manualmente abaixo.'
    });
}

/**
 * Helper centralizado para chamadas de API com autenticação
 * (Fase 2: roteador local — sem fetch para /api, sem Cloud Function).
 */
async function apiFetch(endpoint, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    let body = {};
    if (options.body) {
        try { body = JSON.parse(options.body); } catch (e) { body = {}; }
    }
    const partes = String(endpoint).split('?');
    const path = partes[0].replace(/\/+$/, '') || '/';
    const query = new URLSearchParams(partes[1] || '');

    const email = v8EmailLogado();
    if (!email) {
        console.warn('⚠️ Requisição bloqueada: Usuário não autenticado.');
        return v8Resp(401, { erro: 'Não autenticado' });
    }

    let F;
    try {
        F = await v8FS();
    } catch (e) {
        console.error('❌ [V8FS] Firestore indisponível:', e.message);
        return v8Resp(503, { erro: 'Banco de dados indisponível no momento. Verifique sua conexão e tente novamente.' });
    }

    try {
        return await v8Rota(F, email, method, path, query, body);
    } catch (e) {
        console.error('❌ [V8FS] Erro na rota', method, path, e);
        return v8Resp(500, { erro: e.message || 'Erro interno' });
    }
}

// Roteador: cada endpoint antigo do Express vira uma operação direta
// no Firestore. Mesmos paths, métodos e formatos de resposta.
async function v8Rota(F, email, method, path, query, body) {
    const seg = path.split('/').filter(Boolean);
    const tenantRef = F.fns.doc(F.db, 'tenants', email);
    const coll = (nome) => F.fns.collection(tenantRef, nome);
    const docR = (nome, id) => F.fns.doc(tenantRef, nome, id);
    const usersDoc = (em) => F.fns.doc(F.db, 'users', String(em).toLowerCase());
    const isAdmin = email === ADMIN_EMAIL;
    const adminOnly = () => (isAdmin ? null : v8Resp(403, { erro: 'Admin only' }));

    // ---------- AUTH / STATUS ----------
    if (seg[0] === 'auth' && seg[1] === 'status' && method === 'GET') {
        const pedido = decodeURIComponent(seg[2] || '').toLowerCase();
        if (pedido && pedido !== email) return v8Resp(403, { erro: 'Acesso negado' });
        const status = await getUserStatus(email);
        if (!status) return v8Resp(500, { erro: 'Não foi possível ler o status do usuário' });
        return v8Resp(200, status);
    }
    if (path === '/auth/confirmar-reset' && method === 'POST') {
        await F.fns.updateDoc(usersDoc(email), { reset_obrigatorio: 0 });
        return v8Resp(200, { ok: true });
    }

    // ---------- CONFIG ----------
    if (path === '/config' && method === 'GET') {
        const snap = await F.fns.getDoc(docR('configuracao', 'info'));
        return v8Resp(200, snap.exists() ? v8Serializar(snap.data()) : { nome_oficina: 'Oficina SaaS' });
    }
    if (path === '/config' && method === 'POST') {
        await F.fns.setDoc(docR('configuracao', 'info'), body || {}, { merge: true });
        return v8Resp(200, { ok: true });
    }

    // ---------- CATÁLOGO ----------
    if (path === '/catalogo' && method === 'GET') {
        const snap = await F.fns.getDoc(docR('configuracao', 'catalogo'));
        const itens = snap.exists() ? (snap.data().itens || []) : [];
        return v8Resp(200, v8Serializar(itens));
    }
    if (path === '/catalogo' && method === 'POST') {
        // O frontend envia o array direto (saveCatalogo).
        await F.fns.setDoc(docR('configuracao', 'catalogo'), { itens: body });
        return v8Resp(200, { ok: true });
    }

    // ---------- MODELOS ----------
    if (path === '/modelos' && method === 'GET') {
        const snap = await F.fns.getDocs(coll('modelos'));
        return v8Resp(200, snap.docs.map(v8DocComId));
    }
    if (path === '/modelos' && method === 'POST') {
        await F.fns.addDoc(coll('modelos'), body || {});
        return v8Resp(200, { ok: true });
    }

    // ---------- BANCO DE VEÍCULOS (aprendizado marca/modelo/motor) ----------
    // GET devolve o objeto inteiro { Marca: { Modelo: [motores] } } que o
    // frontend mescla em VEICULO_DATABASE; POST salva o objeto inteiro.
    if (path === '/veiculo-database' && method === 'GET') {
        const snap = await F.fns.getDoc(docR('configuracao', 'veiculo_database'));
        const dados = snap.exists() ? (snap.data().data || {}) : {};
        return v8Resp(200, v8Serializar(dados));
    }
    if (path === '/veiculo-database' && method === 'POST') {
        await F.fns.setDoc(docR('configuracao', 'veiculo_database'), { data: body || {}, atualizado_em: F.serverTimestamp() }, { merge: true });
        return v8Resp(200, { ok: true });
    }

    // ---------- VEÍCULOS ----------
    if (seg[0] === 'veiculo' && seg.length === 2 && method === 'GET') {
        const placa = decodeURIComponent(seg[1]).toUpperCase().replace(/[^A-Z0-9]/g, '');
        return await v8BuscarVeiculo(F, email, placa);
    }
    if (path === '/veiculos' && method === 'GET') {
        const snap = await F.fns.getDocs(coll('veiculos'));
        return v8Resp(200, snap.docs.map(d => v8Serializar(d.data())));
    }
    if (path === '/veiculo' && method === 'POST') {
        if (!body.placa) return v8Resp(400, { erro: 'Placa obrigatória' });
        const cleanPlaca = String(body.placa).toUpperCase().replace(/[^A-Z0-9]/g, '');
        await F.fns.setDoc(docR('veiculos', cleanPlaca), { ...body, placa: cleanPlaca, data_registro: F.serverTimestamp() }, { merge: true });
        // Cadastro manual também alimenta a base compartilhada (rede
        // V8PRO): só dados do veículo, nunca dados do cliente.
        try {
            await F.fns.setDoc(F.fns.doc(F.db, 'veiculos_compartilhados', cleanPlaca), {
                placa: cleanPlaca,
                marca: body.marca || 'Não informada',
                modelo: body.modelo || 'Não informado',
                ano: body.ano || 'N/A',
                motor: body.motor || 'N/A',
                cor: body.cor || 'N/A',
                cidade: body.cidade || 'N/A',
                estado: body.estado || 'N/A',
                atualizado_em: F.serverTimestamp()
            }, { merge: true });
        } catch (e) { console.error('Erro ao salvar na base compartilhada:', e); }
        return v8Resp(201, { mensagem: 'Veículo salvo na nuvem' });
    }

    // ---------- ORÇAMENTOS ----------
    if (path === '/orcamentos' && method === 'GET') {
        const docs = await v8ListarOrdenado(F, coll('orcamentos'), 'data_criacao', 'desc');
        return v8Resp(200, docs.map(v8DocComId));
    }
    if ((path === '/orcamento' || path === '/orcamentos') && method === 'POST') {
        const num = await v8ProximoNumero(F, tenantRef, 'orcamentos');
        const numero_orcamento = 'ORC-' + String(num).padStart(3, '0');
        const orcData = { ...body, numero_orcamento, status: 'Pendente', data_criacao: F.serverTimestamp() };
        const ref = await F.fns.addDoc(coll('orcamentos'), orcData);
        return v8Resp(201, { id: ref.id, numero_orcamento });
    }
    if (path === '/orcamentos/bulk' && method === 'DELETE') {
        const ids = body.ids;
        if (!ids || !Array.isArray(ids)) return v8Resp(400, { erro: 'IDs inválidos' });
        const batch = F.fns.writeBatch(F.db);
        for (const id of ids) batch.delete(docR('orcamentos', id));
        await batch.commit();
        return v8Resp(200, { mensagem: ids.length + ' orçamentos excluídos com sucesso' });
    }
    if ((seg[0] === 'orcamento' || seg[0] === 'orcamentos') && seg.length === 2 && method === 'GET') {
        const snap = await F.fns.getDoc(docR('orcamentos', seg[1]));
        if (!snap.exists()) return v8Resp(404, { erro: '404' });
        return v8Resp(200, v8DocComId(snap));
    }
    if ((seg[0] === 'orcamento' || seg[0] === 'orcamentos') && seg.length === 2 && method === 'PUT') {
        await F.fns.updateDoc(docR('orcamentos', seg[1]), { ...body, data_atualizacao: F.serverTimestamp() });
        return v8Resp(200, { mensagem: 'Atualizado', id: seg[1] });
    }
    if ((seg[0] === 'orcamento' || seg[0] === 'orcamentos') && seg[2] === 'status' && method === 'PATCH') {
        const id = seg[1];
        const orcRef = docR('orcamentos', id);
        const orcDoc = await F.fns.getDoc(orcRef);
        if (!orcDoc.exists()) return v8Resp(404, { erro: '404' });
        const data = orcDoc.data();
        const updateData = { status: body.status };
        if (body.status && String(body.status).toLowerCase().includes('execu') && !data.numero_os) {
            const num = await v8ProximoNumero(F, tenantRef, 'orcamentos_os');
            updateData.numero_os = 'OS-' + String(num).padStart(3, '0');
        }
        // Baixa de estoque na entrega
        if (body.status === 'Entregue' && data.status !== 'Entregue') {
            const itens = data.itens || [];
            for (const item of itens) {
                if (item.estoque_id) {
                    const estRef = docR('estoque', String(item.estoque_id));
                    await F.fns.runTransaction(F.db, async (t) => {
                        const estDoc = await t.get(estRef);
                        if (estDoc.exists()) {
                            const nQtd = (Number(estDoc.data().quantidade) || 0) - (Number(item.quantidade) || 0);
                            t.update(estRef, { quantidade: nQtd });
                        }
                    });
                }
            }
        }
        await F.fns.updateDoc(orcRef, updateData);
        return v8Resp(200, { mensagem: 'Ok', numero_os: updateData.numero_os });
    }
    if (seg[0] === 'orcamento' && seg.length === 2 && method === 'DELETE') {
        const ref = docR('orcamentos', seg[1]);
        const snap = await F.fns.getDoc(ref);
        if (!snap.exists()) return v8Resp(404, { erro: 'Orçamento não encontrado' });
        await F.fns.deleteDoc(ref);
        return v8Resp(200, { mensagem: 'Orçamento excluído com sucesso', id: seg[1] });
    }
    if ((seg[0] === 'orcamento' || seg[0] === 'orcamentos') && seg[2] === 'fidelizacao' && method === 'POST') {
        await F.fns.updateDoc(docR('orcamentos', seg[1]), { ...body, fidelizado: true, data_fidelizacao: new Date().toISOString() });
        return v8Resp(200, { ok: true });
    }
    if ((seg[0] === 'orcamento' || seg[0] === 'orcamentos') && seg[2] === 'fidelizacao' && method === 'PATCH') {
        await F.fns.updateDoc(docR('orcamentos', seg[1]), { ...body, fidelizado: true });
        return v8Resp(200, { ok: true });
    }

    // ---------- ESTOQUE ----------
    if (path === '/estoque/reserva' && method === 'GET') {
        const docs = await v8ListarOnde(F, coll('orcamentos'), [{ campo: 'status', op: 'in', valor: ['Em Execução', 'Aguardando Peças', 'Finalizado', 'Aprovado'] }]);
        const reservas = {};
        docs.forEach(d => {
            const dd = d.data();
            if (dd.itens) dd.itens.forEach(it => {
                if (it.estoque_id) reservas[it.estoque_id] = (reservas[it.estoque_id] || 0) + (Number(it.quantidade) || 0);
            });
        });
        return v8Resp(200, reservas);
    }
    if (path === '/estoque' && method === 'GET') {
        const docs = await v8ListarOrdenado(F, coll('estoque'), 'nome', 'asc');
        return v8Resp(200, docs.map(v8DocComId));
    }
    if (path === '/estoque' && method === 'POST') {
        const ref = await F.fns.addDoc(coll('estoque'), { ...body, data_atualizacao: F.serverTimestamp() });
        return v8Resp(201, { id: ref.id });
    }
    if (seg[0] === 'estoque' && seg.length === 2 && method === 'PUT') {
        await F.fns.setDoc(docR('estoque', seg[1]), body || {}, { merge: true });
        return v8Resp(200, { id: seg[1] });
    }
    if (seg[0] === 'estoque' && seg[2] === 'quantidade' && method === 'PATCH') {
        const ref = docR('estoque', seg[1]);
        await F.fns.runTransaction(F.db, async (t) => {
            const d = await t.get(ref);
            if (!d.exists()) throw new Error('Item de estoque não encontrado');
            const n = (Number(d.data().quantidade) || 0) + Number(body.incremento);
            t.update(ref, { quantidade: n });
        });
        return v8Resp(200, { ok: true });
    }
    if (seg[0] === 'estoque' && seg.length === 2 && method === 'DELETE') {
        await F.fns.deleteDoc(docR('estoque', seg[1]));
        return v8Resp(200, { ok: true });
    }

    // ---------- FINANCEIRO ----------
    if (path === '/financeiro' && method === 'GET') {
        const docs = await v8ListarOrdenado(F, coll('financeiro'), 'data', 'desc');
        return v8Resp(200, docs.map(v8DocComId));
    }
    if (path === '/financeiro' && method === 'POST') {
        const ref = await F.fns.addDoc(coll('financeiro'), { ...body, data_registro: F.serverTimestamp() });
        return v8Resp(201, { id: ref.id });
    }
    if (seg[0] === 'financeiro' && seg.length === 2 && method === 'DELETE') {
        await F.fns.deleteDoc(docR('financeiro', seg[1]));
        return v8Resp(200, { ok: true });
    }

    // ---------- DASHBOARD / KPI ----------
    if (path === '/dashboard/kpi' && method === 'GET') {
        const agora = new Date();
        const anoMesAtual = agora.toISOString().substring(0, 7);
        const orcSnap = await F.fns.getDocs(coll('orcamentos'));
        const finDocs = await v8ListarOnde(F, coll('financeiro'), [
            { campo: 'tipo', op: '==', valor: 'entrada' },
            { campo: 'status', op: '==', valor: 'paga' }
        ]);
        let faturamento = 0, total_os = 0, orcs = 0;
        const por_marca = {};
        finDocs.forEach(d => {
            const dd = d.data();
            if (dd.data && String(dd.data).startsWith(anoMesAtual)) {
                faturamento += parseFloat(dd.valor) || 0;
            }
        });
        orcSnap.forEach(d => {
            const dd = d.data();
            orcs++;
            if (dd.status === 'Entregue' || (dd.status && String(dd.status).toLowerCase().includes('execu'))) {
                total_os++;
                if (dd.itens) dd.itens.forEach(it => {
                    // O frontend salva valor_unitario; o backend lia precoUnit.
                    const preco = parseFloat(it.precoUnit ?? it.valor_unitario ?? it.preco) || 0;
                    const qtd = parseFloat(it.quantidade) || 0;
                    if (it.marca) por_marca[it.marca] = (por_marca[it.marca] || 0) + (preco * qtd);
                });
            }
        });
        return v8Resp(200, {
            faturamento,
            total_os,
            ticket_medio: total_os > 0 ? faturamento / total_os : 0,
            conversao: orcs > 0 ? (total_os / orcs) * 100 : 0,
            por_marca
        });
    }

    // ---------- NOTIFICAÇÕES ----------
    if (path === '/notificacoes' && method === 'GET') {
        const estSnap = await F.fns.getDocs(coll('estoque'));
        const finDocs = await v8ListarOnde(F, coll('financeiro'), [{ campo: 'status', op: '==', valor: 'pendente' }]);
        const settingsSnap = await F.fns.getDoc(docR('configuracao', 'notificacao_settings'));
        const settings = settingsSnap.exists() ? settingsSnap.data() : { snoozed: {}, pinned: {} };
        const pinned = settings.pinned || {};
        const snoozed = settings.snoozed || {};
        const hoje = new Date();
        const lista = [];
        estSnap.forEach(d => {
            const it = d.data();
            const ref_id = 'estoque_' + d.id;
            if (snoozed[ref_id] && new Date(snoozed[ref_id]) > hoje) return;
            if (Number(it.quantidade) <= Number(it.quantidade_minima || 0)) {
                lista.push({
                    ref_id,
                    tipo: 'estoque_baixo',
                    titulo: 'Estoque Critico: ' + it.nome,
                    mensagem: 'Restam apenas ' + it.quantidade + ' unidades. Reposição sugerida.',
                    nvel: 'warning',
                    is_pinned: !!pinned[ref_id]
                });
            }
        });
        finDocs.forEach(d => {
            const it = d.data();
            const ref_id = 'financeiro_' + d.id;
            if (snoozed[ref_id] && new Date(snoozed[ref_id]) > hoje) return;
            const venc = new Date(it.vencimento);
            if (venc < hoje) {
                lista.push({
                    ref_id,
                    tipo: 'financeiro_atrasado',
                    titulo: 'Conta Atrasada: ' + it.descricao,
                    mensagem: 'Vencimento em ' + new Date(it.vencimento).toLocaleDateString() + '. Valor: R$ ' + it.valor,
                    nvel: 'danger',
                    is_pinned: !!pinned[ref_id]
                });
            }
        });
        lista.sort((a, b) => (b.is_pinned - a.is_pinned));
        return v8Resp(200, lista);
    }
    if (path === '/notificacoes/snooze' && method === 'POST') {
        const { ref_id, horas } = body;
        const dataFim = new Date();
        dataFim.setTime(dataFim.getTime() + (horas * 60 * 60 * 1000));
        const settingsRef = docR('configuracao', 'notificacao_settings');
        await F.fns.runTransaction(F.db, async (t) => {
            const d = await t.get(settingsRef);
            const settings = d.exists() ? d.data() : { snoozed: {} };
            if (!settings.snoozed) settings.snoozed = {};
            settings.snoozed[ref_id] = dataFim.toISOString();
            t.set(settingsRef, settings, { merge: true });
        });
        return v8Resp(200, { ok: true });
    }
    if (path === '/notificacoes/pin' && method === 'POST') {
        const { ref_id, is_pinned } = body;
        const settingsRef = docR('configuracao', 'notificacao_settings');
        await F.fns.runTransaction(F.db, async (t) => {
            const d = await t.get(settingsRef);
            const settings = d.exists() ? d.data() : { pinned: {} };
            if (!settings.pinned) settings.pinned = {};
            if (is_pinned) settings.pinned[ref_id] = true;
            else delete settings.pinned[ref_id];
            t.set(settingsRef, settings, { merge: true });
        });
        return v8Resp(200, { ok: true });
    }
    if (path === '/notificacoes/limpar' && method === 'POST') {
        await F.fns.setDoc(docR('configuracao', 'notificacao_settings'), { snoozed: {}, pinned: {} }, { merge: true });
        return v8Resp(200, { ok: true });
    }

    // ---------- PREVISÃO DE PREÇO (só cache comunitário) ----------
    // O scraping do Mercado Livre NÃO roda no navegador (CORS).
    // Se não houver cache válido (< 30 dias), devolve { success: false }
    // e o frontend mostra "Não Encontrado" — o usuário informa o preço.
    if (path === '/previsao-preco' && method === 'GET') {
        const q = query.get('q') || '';
        const veiculo = query.get('veiculo') || '';
        if (!q) return v8Resp(400, { erro: 'Query vazia' });
        const q_clean = q.toLowerCase().trim();
        const v_clean = veiculo.toLowerCase().trim();
        const search_id = v8Base64Utf8(q_clean + '_' + v_clean);
        const snap = await F.fns.getDoc(F.fns.doc(F.db, 'v8_precos_comunitarios_TESTE', search_id));
        if (snap.exists()) {
            const data = snap.data();
            if (Date.now() - (data.timestamp || 0) < (30 * 24 * 60 * 60 * 1000)) {
                return v8Resp(200, { ...v8Serializar(data), origem: 'Rede V8PRO (TESTE)', confianca: 'Alta' });
            }
        }
        return v8Resp(200, { success: false });
    }
    if (path === '/contribuir-preco' && method === 'POST') {
        const q = query.get('q') || '';
        const veiculo = query.get('veiculo') || '';
        const preco = parseFloat(query.get('preco'));
        const divisor = parseInt(query.get('divisor')) || 1;
        const q_clean = q.toLowerCase().trim();
        const v_clean = veiculo.toLowerCase().trim();
        const search_id = v8Base64Utf8(q_clean + '_' + v_clean);
        const verifiedData = {
            success: true,
            media: preco,
            min: preco * 0.9,
            max: preco * 1.1,
            count: 1,
            confianca: 'Elite (TESTE)',
            origem: 'Rede V8PRO (TESTE)',
            suggested_divisor: divisor,
            timestamp: Date.now()
        };
        await F.fns.setDoc(F.fns.doc(F.db, 'v8_precos_comunitarios_TESTE', search_id), verifiedData);
        return v8Resp(200, { ok: true });
    }

    // ---------- IA: PARSE DE ORÇAMENTO (puro texto, sem rede) ----------
    // Algoritmo portado do backend (app.js) para o cliente.
    if (path === '/ia/parse-budget' && method === 'POST') {
        const texto = body.texto;
        const itens = body.itens;
        if (!texto || !itens || !Array.isArray(itens)) {
            return v8Resp(400, { erro: 'Dados incompletos ou formato inválido' });
        }
        const linhas = texto.split('\n').map(l => l.trim()).filter(l => l.length > 0);
        const resultadosMapeados = itens.map(item => {
            const nomeItem = (item.descricao || '').toLowerCase();
            const palavrasChave = nomeItem.split(' ').filter(p => p.length > 2 && !['com', 'para', 'kit', 'dos', 'das'].includes(p));
            let melhorMatch = { preco: 0, score: -100 };
            linhas.forEach((linha, i) => {
                const linhaLower = linha.toLowerCase();
                const proximaLinha = (linhas[i + 1] || '').toLowerCase();
                let score = 0;
                palavrasChave.forEach((p, idx) => {
                    if (linhaLower.includes(p)) score += 1.0 / (idx + 1);
                });
                if (linhaLower.includes(nomeItem)) score += 2.0;
                const itemTemKit = nomeItem.includes('kit');
                const linhaTemKit = linhaLower.includes('kit');
                if (itemTemKit !== linhaTemKit) score -= 10.0;
                if ((nomeItem.includes('diant') && linhaLower.includes('tras')) ||
                    (nomeItem.includes('tras') && linhaLower.includes('diant'))) score -= 10.0;
                if (score > 0) {
                    const extrair = (str) => {
                        const m = str.match(/(?:R\$|\$)\s*([\d,.]+)|([\d,.]+)\s*(?:reais|real)/i);
                        if (m) {
                            const s = m[1] || m[2];
                            return parseFloat(s.replace(/\./g, '').replace(',', '.'));
                        }
                        const nums = str.match(/\b(\d{1,3}(?:\.\d{3})*(?:,\d{2})?|\d+(?:[,.]\d+)?)\b/g);
                        if (nums) {
                            const cands = nums.map(n => parseFloat(n.replace(/\./g, '').replace(',', '.'))).filter(n => n > 10);
                            return cands.length > 0 ? cands[0] : 0;
                        }
                        return 0;
                    };
                    let p = extrair(linhaLower);
                    if (p === 0) p = extrair(proximaLinha);
                    if (score > melhorMatch.score && p > 0) melhorMatch = { preco: p, score: score };
                }
            });
            return melhorMatch.preco;
        });
        return v8Resp(200, { precos: resultadosMapeados });
    }

    // ---------- ADMIN ----------
    if (path === '/admin/usuarios' && method === 'GET') {
        const naoAdmin = adminOnly();
        if (naoAdmin) return naoAdmin;
        const snap = await F.fns.getDocs(F.fns.collection(F.db, 'users'));
        const list = [];
        snap.forEach(d => list.push({ email: d.id, ...v8Serializar(d.data()) }));
        return v8Resp(200, list);
    }
    if (path === '/admin/criar-usuario' && method === 'POST') {
        const naoAdmin = adminOnly();
        if (naoAdmin) return naoAdmin;
        const { email: novoEmail, senha, nome_oficina } = body;
        if (!novoEmail || !senha) return v8Resp(400, { erro: 'Email e senha são obrigatórios' });
        const em = String(novoEmail).toLowerCase();
        // 1) Cria a conta de login (Auth). Se falhar aqui, nada foi
        // criado e o erro é real (e-mail já existe, senha fraca...).
        let userRecord;
        try {
            const sec = F.getSecondaryAuth();
            try {
                const cred = await F.createUserWithEmailAndPassword(sec.auth, em, senha);
                userRecord = cred.user;
            } finally {
                await F.signOut(sec.auth).catch(() => {});
                await F.deleteApp(sec.app).catch(() => {});
            }
        } catch (e) {
            let msg = e.message;
            if (e.code === 'auth/email-already-in-use' || e.code === 'auth/email-already-exists') msg = 'Este e-mail já está cadastrado no sistema.';
            if (e.code === 'auth/invalid-email') msg = 'E-mail inválido.';
            if (e.code === 'auth/weak-password') msg = 'Senha muito fraca (mínimo 6 caracteres).';
            return v8Resp(400, { erro: msg });
        }
        // 2) A partir daqui a conta de login JÁ EXISTE. Nenhum erro
        // abaixo pode virar "não foi criado": o pior caso é o cadastro
        // ficar incompleto (o 1º login do cliente completa sozinho).
        let aviso = null;
        try {
            await F.fns.setDoc(usersDoc(em), {
                ativo: 1,
                reset_obrigatorio: 1,
                nome_oficina: nome_oficina || '',
                data_criacao: F.serverTimestamp(),
                criado_por: ADMIN_EMAIL
            });
        } catch (e) {
            console.error('[ADMIN] Conta criada, mas users/{email} falhou:', e);
            aviso = 'A conta de login foi criada, mas o cadastro não foi salvo. O cadastro se completa sozinho no 1º login do cliente.';
        }
        if (nome_oficina) {
            try {
                await F.fns.setDoc(F.fns.doc(F.db, 'tenants', em, 'configuracao', 'info'), { nome_oficina: nome_oficina }, { merge: true });
            } catch (e) {
                // Esperado: as regras só deixam o PRÓPRIO cliente
                // escrever no tenant dele — o admin não pode. O nome
                // já ficou salvo no cadastro (users/{email}).
                console.warn('[ADMIN] Nome da oficina não salvo no tenant (sem permissão de admin — esperado):', e.message);
            }
        }
        return v8Resp(201, { ok: true, uid: userRecord.uid, email: em, senha, parcial: !!aviso, aviso });
    }
    if (path === '/admin/reset-senha' && method === 'POST') {
        const naoAdmin = adminOnly();
        if (naoAdmin) return naoAdmin;
        const { email: alvo } = body;
        if (!alvo) return v8Resp(400, { erro: 'Email obrigatório' });
        await F.fns.updateDoc(usersDoc(alvo), { reset_obrigatorio: 1 });
        try {
            await F.sendPasswordResetEmail(String(alvo).toLowerCase());
        } catch (e) {
            console.warn('⚠️ [ADMIN] Falha ao enviar e-mail de recuperação (best effort):', e.message);
        }
        return v8Resp(200, { ok: true });
    }
    if (path === '/admin/toggle-status' && method === 'POST') {
        const naoAdmin = adminOnly();
        if (naoAdmin) return naoAdmin;
        const { email: alvo, ativo, renovar } = body;
        const upd = { ativo };
        if (renovar) upd.data_criacao = F.serverTimestamp();
        await F.fns.setDoc(usersDoc(alvo), upd, { merge: true });
        return v8Resp(200, { ok: true });
    }
    if (seg[0] === 'admin' && seg[1] === 'usuario' && seg.length === 3 && method === 'DELETE') {
        const naoAdmin = adminOnly();
        if (naoAdmin) return naoAdmin;
        const em = decodeURIComponent(seg[2]).toLowerCase();
        // O cliente NÃO pode apagar conta Auth de terceiros: apaga só o
        // documento users/{email}. A conta Auth precisa ser apagada no
        // console do Firebase (Authentication > usuário > Excluir).
        await F.fns.deleteDoc(usersDoc(em));
        return v8Resp(200, { ok: true, aviso: 'Conta Auth não removida — apagar no console do Firebase se necessário' });
    }

    return v8Resp(404, { erro: 'Rota não encontrada: ' + method + ' ' + path });
}

// Alternar entre Login e Cadastro
document.addEventListener('DOMContentLoaded', () => {
    const btnShowSignup = document.getElementById('btn-show-signup');
    if (btnShowSignup) {
        btnShowSignup.addEventListener('click', (e) => {
            e.preventDefault();
            const loginForm = document.getElementById('login-form');
            const signupRedirect = document.getElementById('signup-redirect');
            const title = document.getElementById('auth-title');
            const subtitle = document.getElementById('auth-subtitle');

            if (signupRedirect.style.display === 'none') {
                signupRedirect.style.display = 'block';
                loginForm.style.display = 'none';
                if (title) title.textContent = 'Solicitar Acesso';
                subtitle.textContent = 'V8PRO GESTÃO - O sistema definitivo para sua oficina';
                btnShowSignup.textContent = 'Já tem uma chave? Entrar';
            } else {
                signupRedirect.style.display = 'none';
                loginForm.style.display = 'block';
                if (title) title.textContent = 'Bem-vindo ao V8PRO';
                subtitle.textContent = 'Sua Oficina em Alta Performance';
                btnShowSignup.textContent = 'Não tem uma conta? Solicitar Acesso';
            }
        });
    }

    // Handler do formulário de Troca de Senha Obrigatória
    const forceResetForm = document.getElementById('force-reset-form');
    if (forceResetForm) {
        forceResetForm.addEventListener('submit', handleForceReset);
    }

    // Handlers de formulário
    const loginForm = document.getElementById('login-form');
    if (loginForm) loginForm.addEventListener('submit', handleLogin);

    const signupForm = document.getElementById('signup-form');
    if (signupForm) signupForm.addEventListener('submit', handleSignup);

    const btnForgot = document.getElementById('btn-forgot-password');
    if (btnForgot) {
        btnForgot.addEventListener('click', handleForgotPassword);
    }
});

async function handleForgotPassword(e) {
    e.preventDefault();
    const email = document.getElementById('login-email').value;
    if (!email) {
        mostrarToast('⚠️ Por favor, digite seu e-mail no campo acima antes de clicar em recuperar senha.');
        return;
    }

    if (confirm(`Deseja enviar um e-mail de recuperação para: ${email}?`)) {
        try {
            await auth.sendPasswordResetEmail(email);
            mostrarToast('✅ E-mail de recuperação enviado! Verifique sua caixa de entrada e o spam.');
        } catch (error) {
            mostrarToast('❌ Erro ao enviar e-mail: ' + error.message);
        }
    }
}


async function handleLogin(e) {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    const originalText = btn.textContent;
    btn.textContent = 'Entrando...';
    btn.disabled = true;

    const email = document.getElementById('login-email').value;
    const pass = document.getElementById('login-password').value;

    try {
        // 1. Autenticar no Firebase
        const userCredential = await auth.signInWithEmailAndPassword(email, pass);
        const user = userCredential.user;

        // 2. Verificar no Firestore se ele precisa trocar a senha ou se está expirado (Fase 2)
        const status = await getUserStatus(email);

        // Se a leitura falhar, permite o login normalmente (fail-safe)
        if (!status) {
            console.warn('⚠️ [LOGIN] Não foi possível verificar o status — permitindo acesso.');
            return;
        }

        // 3. Verificar Bloqueio por falta de pagamento / Inativo
        if (status.ativo === 0 || status.ativo === false) {
            await auth.signOut();
            mostrarToast('❌ Seu acesso está INATIVO. Entre em contato com o suporte para reativar.', 'error');
            btn.textContent = originalText;
            btn.disabled = false;
            return;
        }

        // 4. Verificar Expiração (30 dias) — Admin nunca expira
        const isAdminEmail = email.toLowerCase() === 'tecsanderson42@gmail.com';
        if (!isAdminEmail && status.data_criacao) {
            const criacao = new Date(status.data_criacao);
            const hoje = new Date();
            const diffTime = hoje - criacao;
            const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
            
            if (diffDays >= 30) {
                await auth.signOut();
                mostrarToast('⌛ Seu período de 30 dias expirou. Por favor, realize a renovação.', 'warning');
                btn.textContent = originalText;
                btn.disabled = false;
                return;
            }
        }

        if (status.reset_obrigatorio) {
            // MOSTRA O MODAL DE RESET — e mostra também a tela de
            // login por trás dele (o modal fica dentro dela; se a
            // tela estiver escondida, o modal some junto e o cliente
            // entra direto sem trocar a senha).
            document.body.classList.add('auth-required');
            const ov = document.getElementById('auth-overlay');
            if (ov) ov.style.display = 'flex';
            document.getElementById('login-form').style.display = 'none';
            document.getElementById('password-reset-modal').style.display = 'flex';
            btn.textContent = originalText;
            btn.disabled = false;
            return;
        }

        // Se não precisar de reset, o onAuthStateChanged cuidará de sumir com o login
    } catch (error) {
        console.error('Erro no login:', error);
        mostrarToast('❌ Erro no login: Verifique seu e-mail e senha.', 'error');
        btn.textContent = originalText;
        btn.disabled = false;
    }
}

async function handleForceReset(e) {
    e.preventDefault();
    const newPass = document.getElementById('new-password').value;
    const confirmPass = document.getElementById('confirm-new-password').value;

    if (newPass.length < 8) {
        return mostrarToast('⚠️ A senha deve ter pelo menos 8 caracteres.', 'error');
    }
    if (newPass !== confirmPass) {
        return mostrarToast('⚠️ As senhas não conferem!', 'error');
    }

    const btn = e.target.querySelector('button');
    btn.textContent = 'Atualizando...';
    btn.disabled = true;

    try {
        const user = auth.currentUser;
        if (!user) throw new Error('Usuário não detectado.');

        // 1. Atualizar no Firebase
        await user.updatePassword(newPass);

        // 2. Confirmar no nosso backend que o reset foi feito
        await apiFetch('/auth/confirmar-reset', {
            method: 'POST',
            body: JSON.stringify({ email: user.email })
        });

        mostrarToast('✅ Senha atualizada! Bem-vindo ao V8PRO GESTÃO.');

        // 3. Recarregar para entrar no sistema já com a tela destravada
        // e os dados carregados (a checagem de login não rodou antes,
        // porque a tela ficou travada até a troca da senha).
        setTimeout(() => window.location.reload(), 900);

    } catch (error) {
        console.error('Erro ao trocar senha:', error);
        mostrarToast('❌ Erro ao atualizar senha: ' + error.message, 'error');
        btn.textContent = '✅ Salvar e Acessar Sistema';
        btn.disabled = false;
    }
}

async function handleSignup(e) {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    const originalText = btn.textContent;

    const email = document.getElementById('signup-email').value;
    const pass = document.getElementById('signup-password').value;
    const name = document.getElementById('signup-name').value;

    // Validação de Senha Forte
    if (!validarSenhaForte(pass)) {
        mostrarToast('⚠️ Senha fraca! Use pelo menos 8 caracteres, com letras e números.', 'error');
        return;
    }

    btn.textContent = 'Criando Conta...';
    btn.disabled = true;

    try {
        const result = await auth.createUserWithEmailAndPassword(email, pass);

        // Salvar nome da oficina automaticamente após o cadastro
        await apiFetch('/config', {
            method: 'POST',
            body: JSON.stringify({ nome_oficina: name })
        });

        mostrarToast('✅ Conta criada com sucesso! Bem-vindo ao MechDesk.');
    } catch (error) {
        mostrarToast('❌ Erro no cadastro: ' + error.message);
        btn.textContent = originalText;
        btn.disabled = false;
    }
}

async function logout() {
    if (confirm('Deseja realmente sair?')) {
        try {
            await auth.signOut();
            // LIMPEZA TOTAL DE SESSÃO
            sessionStorage.clear(); 
            localStorage.removeItem('activeTab');
            localStorage.removeItem('lastRealTab');
            localStorage.removeItem('v8_auth_init');
            
            console.log('🚪 Sessão encerrada e caches limpos.');
            window.location.reload(); // Recarrega para garantir estado limpo
        } catch (error) {
            console.error('Erro ao deslogar:', error);
        }
    }
}

function validarSenhaForte(senha) {
    // Pelo menos 8 caracteres, uma letra e um número
    const regex = /^(?=.*[A-Za-z])(?=.*\d).{8,}$/;
    return regex.test(senha);
}


// ===== CATÁLOGO E MARCAS =====
const CATALOGO_PADRAO = [
    'Amortecedor Dianteiro',
    'Kit Amortecedor Dianteiro',
    'Amortecedor Traseiro',
    'Kit do Amortecedor Traseiro',
    'Pastilha de Freio Dianteira',
    'Disco de Freio Dianteiro',
    'Troca de Óleo e Filtro',
    'Filtro de Ar Condicionado'
];

const MARCAS_PADRAO = ['Cofap', 'Nakata', 'Bosch', 'Monroe', 'Marelli', 'SKF', 'TRW', 'KYB', 'Luk', 'Sachs'];

let carrinhoItems = []; // itens no carrinho atual
let cacheCatalogo = [...CATALOGO_PADRAO];

// Função para buscar o catálogo (usa cache se estiver logado, senão localStorage)
function getCatalogo() {
    if (currentUser) {
        return cacheCatalogo;
    }
    const salvo = localStorage.getItem('catalogoServicos');
    return salvo ? JSON.parse(salvo) : [...CATALOGO_PADRAO];
}

// Salva o catálogo (Nuvem se logado, senão localStorage)
async function saveCatalogo(lista) {
    cacheCatalogo = lista;
    if (currentUser) {
        try {
            await apiFetch('/catalogo', {
                method: 'POST',
                body: JSON.stringify(lista)
            });
            console.log('☁️ Catálogo sincronizado com a nuvem');
        } catch (e) {
            console.error('Erro ao salvar catálogo na nuvem:', e);
        }
    } else {
        localStorage.setItem('catalogoServicos', JSON.stringify(lista));
    }
}

// Função para carregar o catálogo da nuvem na inicialização
async function carregarCatalogoNuvem() {
    if (!currentUser) return;
    try {
        console.log('📥 [SaaS] Carregando catálogo...');
        const response = await apiFetch('/catalogo');
        if (response.ok) {
            const data = await response.json();
            if (Array.isArray(data) && data.length > 0) {
                cacheCatalogo = data;
                console.log('✅ [SaaS] Catálogo carregado:', cacheCatalogo.length, 'itens');
                renderizarCatalogo();
            } else {
                console.log('ℹ️ [SaaS] Catálogo vazio na nuvem, usando padrão.');
                // Só salva o padrão se realmente não houver nada na nuvem e o cache estiver limpo
                if (cacheCatalogo.length <= CATALOGO_PADRAO.length) {
                    await saveCatalogo(getCatalogo());
                }
            }
        }
    } catch (e) {
        console.error('❌ [SaaS] Erro ao carregar catálogo:', e);
    }
}

async function deletarItemCatalogo(nome) {
    if (!confirm(`Deseja remover "${nome}" da lista do catálogo?`)) return;
    const lista = getCatalogo().filter(i => i !== nome);
    await saveCatalogo(lista);
    renderizarCatalogo();
    mostrarToast('🚽 Item removido do catálogo.');
}

// Persistência de Marcas Customizadas
function getMarcasCustomizadas() {
    const salvo = localStorage.getItem('marcasCustomizadas');
    return salvo ? JSON.parse(salvo) : [];
}

function salvarMarcaCustomizada(nome) {
    const marcas = getMarcasCustomizadas();
    if (!MARCAS_PADRAO.includes(nome) && !marcas.includes(nome)) {
        marcas.push(nome);
        localStorage.setItem('marcasCustomizadas', JSON.stringify(marcas));
    }
}

// Rastreamento de Uso de Itens
function registrarUsoItem(nome) {
    const usos = JSON.parse(localStorage.getItem('usoItensCatalogo') || '{}');
    usos[nome] = (usos[nome] || 0) + 1;
    localStorage.setItem('usoItensCatalogo', JSON.stringify(usos));
}

function getUsageCount(nome) {
    const usos = JSON.parse(localStorage.getItem('usoItensCatalogo') || '{}');
    return usos[nome] || 0;
}

// Converte string de moeda do Brasil (ex: R$ 1.250,50) para número puro (1250.50) de forma inteligente
function parseFloatMoeda(valor) {
    if (typeof valor === 'number') return valor;
    if (!valor) return 0;

    let str = valor.toString().replace('R$', '').trim();
    
    // Se não tem vírgula mas tem ponto, pode ser formato americano ou já limpo (ex: 1250.50)
    // Se tem vírgula, é quase certeza que é formato brasileiro (ex: 1.250,50 ou 10,00)
    if (str.includes(',')) {
        str = str.replace(/\./g, '').replace(',', '.');
    }

    const result = parseFloat(str);
    return isNaN(result) ? 0 : result;
}

/**
 * Limpa ruídos comuns de OCR em tabelas para melhorar a extração de dados
 */
function limparTextoOCR(texto) {
    if (!texto) return '';
    return texto
        .replace(/[|\\/_—=[\]]/g, ' ') // Remove barras verticais e outros delimitadores de tabela comuns
        .replace(/\s\s+/g, ' ')        // Colapsa múltiplos espaços gerados pela remoção
        .trim();
}

// Função utilitária para formatar data (compatível com Firestore)
function formatarData(data) {
    console.log('DEBUG DATA:', data);
    if (!data) return 'N/A';
    try {
        // Se for objeto do Firestore/Functions { _seconds: ... } ou { seconds: ... }
        if (typeof data === 'object' && (data.seconds || data._seconds)) {
            const sec = data.seconds || data._seconds;
            return new Date(sec * 1000).toLocaleDateString('pt-BR');
        }
        // Se for string ISO ou número
        const d = new Date(data);
        if (!isNaN(d.getTime())) return d.toLocaleDateString('pt-BR');

        return 'N/A';
    } catch (e) {
        console.error('Erro ao formatar data:', e);
        return 'N/A';
    }
}


function renderizarCatalogo() {
    const container = document.getElementById('lista-catalogo');
    if (!container) return;

    const buscaInput = document.getElementById('busca-catalogo');
    const termo = buscaInput ? buscaInput.value.toLowerCase().trim() : '';

    let catalogo = getCatalogo();

    if (termo.length >= 2) {
        // Filtrar por termo de busca (Case-insensitive)
        catalogo = catalogo.filter(item => item.toLowerCase().includes(termo));
    } else {
        // Mostrar personalizados do usuário primeiro + CATALOGO_PADRAO
        const personalizados = cacheCatalogo || [];
        // Combinar e tirar duplicados
        const combinados = [...new Set([...personalizados, ...CATALOGO_PADRAO])];
        
        // Se estiver vazio (termo curto), mostramos os 15 primeiros
        catalogo = combinados.slice(0, 15);
    }

    if (catalogo.length === 0) {
        container.innerHTML = `<p class="empty-state">🔍 Nenhum Serviço encontrado para "${termo}". Use o campo "Novo Serviço" abaixo para criar um novo.</p>`;
        return;
    }

    container.innerHTML = '';
    catalogo.forEach((nome, idx) => {
        // Verificar se já está no carrinho
        const itemCarrinho = carrinhoItems.find(i => i.nome === nome);
        const noCarrinho = !!itemCarrinho;

        const row = document.createElement('div');
        row.className = `catalogo-item ${noCarrinho ? 'no-carrinho' : ''}`;
        
        // Valores iniciais: se já estiver no carrinho, usa os valores de lá
        const qtyVal = noCarrinho ? itemCarrinho.quantidade : 1;
        const precoVal = noCarrinho ? itemCarrinho.precoUnit : 0;

        row.innerHTML = `
            <div style="display: flex; align-items: center; gap: 8px; flex: 1;">
                <button type="button" onclick="deletarItemCatalogo('${nome.replace(/'/g, "\\'")}')" class="btn-delete-item" title="Remover do catálogo">×</button>
                <span class="catalogo-nome">${nome}</span>
            </div>
            <div class="catalogo-acoes">
                <div class="qty-stepper-catalogo">
                    <button type="button" class="stepper-btn" onclick="alterarQtdCatalogo('${idx}', -1, '${nome.replace(/'/g, "\\'")}')">-</button>
                    <input type="number" id="qty-${idx}" value="${qtyVal}" min="1" readonly class="stepper-input">
                    <button type="button" class="stepper-btn" onclick="alterarQtdCatalogo('${idx}', 1, '${nome.replace(/'/g, "\\'")}')">+</button>
                </div>
                <input type="number" class="input-preco" id="preco-${idx}" placeholder="R$ 0,00" min="0" step="0.01" 
                    value="${precoVal > 0 ? precoVal.toFixed(2) : ''}" 
                    oninput="sincronizarItemCatParaCarrinho('${nome.replace(/'/g, "\\'")}', this.value)">
                
                <button type="button" 
                    onclick="${noCarrinho ? `removerDoCarrinhoPorNome('${nome.replace(/'/g, "\\'")}')` : `adicionarAoCarrinho('${nome.replace(/'/g, "\\'")}', 'qty-${idx}', 'preco-${idx}')`}" 
                    class="btn-add-cart">
                    ${noCarrinho ? '🗑️ Remover' : '🛒 Adicionar'}
                </button>
            </div>
        `;
        container.appendChild(row);
    });
}

/**
 * Sincroniza um campo alterado no catálogo diretamente com o carrinho (se ele existir)
 */
function sincronizarItemCatParaCarrinho(nome, preco) {
    const item = carrinhoItems.find(i => i.nome === nome);
    if (!item) return;

    const vlr = parseFloat(preco.toString().replace(',', '.')) || 0;
    item.precoUnit = vlr;
    
    // Força o carrinho lateral a se redesenhar para que o preço mude visualmente lá também
    renderizarCarrinho(false);
    recalcularTotalCarrinho();
}

function removerDoCarrinhoPorNome(nome) {
    const idx = carrinhoItems.findIndex(i => i.nome === nome);
    if (idx !== -1) {
        carrinhoItems.splice(idx, 1);
        renderizarCarrinho();
        renderizarCatalogo(); // Atualiza o botão da tabela de volta para 'Adicionar'
    }
}

function alterarQtdCatalogo(id_sufix, delta, nomeItem = null) {
    const input = document.getElementById(`qty-${id_sufix}`);
    if (input) {
        let val = parseInt(input.value) || 1;
        val += delta;
        if (val < 1) val = 1;
        input.value = val;

        // Se o item já estiver no carrinho, atualiza a quantidade lá também
        if (nomeItem) {
            const item = carrinhoItems.find(i => i.nome === nomeItem);
            if (item) {
                item.quantidade = val;
                recalcularTotalCarrinho();
                const painel = document.getElementById('carrinho-painel');
                if (painel && painel.classList.contains('aberto')) renderizarCarrinho(false);
            }
        }
    }
}

let itemPendenteCatalogo = null;

// Função auxiliar para normalizar texto (remover acentos e colocar em minúsculo)
function normalizarTexto(txt) {
    if (!txt) return '';
    return txt.toString().toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "") // Remove acentos
        .replace(/[^a-z0-9\s]/g, ' ')   // Mantém apenas letras, números e espaços
        .replace(/\s\s+/g, ' ')         // Colapsa espaços múltiplos
        .trim();
}

function adicionarAoCarrinho(nome, qtyId, precoId, estoque_id = null) {
    const qtyInput = document.getElementById(qtyId);
    const precoInput = document.getElementById(precoId);

    const qty = qtyInput ? parseInt(qtyInput.value) || 1 : 1;
    const preco = precoInput ? (parseFloat(precoInput.value) || 0) : 0;

    // INTERCEPÇÃO DE ESTOQUE: Se não tiver estoque_id, vamos ver se existe no cacheEstoque
    if (!estoque_id && typeof cacheEstoque !== 'undefined') {
        const termoNormalizado = normalizarTexto(nome);
        
        // Se o termo for muito curto (ex: "X"), não fazemos a busca automática para evitar excesso de modais
        if (termoNormalizado.length >= 3) {
            const matches = cacheEstoque.filter(item => {
                const nomeEstoqueNorm = normalizarTexto(item.nome);
                const refEstoqueNorm = normalizarTexto(item.referencia || '');
                
                // Busca inteligente: todas as palavras do termo devem estar presentes no nome ou referência
                const palavrasTermo = termoNormalizado.split(' ');
                const matchNome = palavrasTermo.every(p => nomeEstoqueNorm.includes(p));
                const matchRef = refEstoqueNorm === termoNormalizado;
                
                return (matchNome || matchRef) && (item.quantidade > 0);
            });
    
            if (matches.length > 0) {
                console.log(`📦 [ESTOQUE] Encontrado ${matches.length} matches para "${nome}"`);
                itemPendenteCatalogo = { nome, qtyId, precoId, qty, preco };
                abrirModalSelecaoEstoque(nome, matches);
                return; // Para o fluxo aqui para esperar a escolha no modal
            }
        }
    }

    // Registrar Uso para inteligência do catálogo
    registrarUsoItem(nome);

    // Verifica se já existe no carrinho (soma quantidade)
    // Usamos == para que null e undefined sejam tratados como iguais
    const existente = carrinhoItems.find(i => i.nome === nome && i.estoque_id == estoque_id);
    if (existente) {
        existente.quantidade += qty;
        if (preco > 0) existente.precoUnit = preco;
    } else {
        // Se for de estoque, tenta pegar a marca
        let marca = '';
        if (estoque_id) {
            const itemEstoque = cacheEstoque.find(e => e.id == estoque_id);
            if (itemEstoque) marca = itemEstoque.marca || '';
        }

        carrinhoItems.push({
            nome,
            quantidade: qty,
            precoUnit: preco,
            estoque_id: estoque_id,
            marca: marca
        });
    }
    // Renderiza o carrinho silenciando o catálogo interno 
    // para não renderizar 2 vezes (performance + anti-flicker)
    renderizarCarrinho(false); 

    // Atualiza catálogo para refletir novo uso (se não for busca específica)
    // Se não tiver busca, renderizamos o catálogo de volta
    const busca = document.getElementById('busca-catalogo')?.value;
    if (!busca || busca.length < 3) {
        renderizarCatalogo();
    }
}

function abrirModalSelecaoEstoque(nome, matches) {
    const modal = document.getElementById('modal-selecao-estoque');
    const list = document.getElementById('stock-select-list');
    if (!modal || !list) return;

    document.getElementById('stock-select-title').innerHTML = `📦 ${nome} em Estoque`;
    list.innerHTML = '';

    matches.forEach(item => {
        const card = document.createElement('div');
        card.className = 'stock-option-card';
        card.onclick = () => selecionarItemEstoqueParaCarrinho(item.id);
        
        card.innerHTML = `
            <div class="stock-option-info">
                <span class="stock-option-name">${item.nome}</span>
                <span class="stock-option-brand">${item.marca || 'Sem Marca'}</span>
                <span class="stock-option-qty">${item.quantidade} unidades disponíveis</span>
            </div>
            <div class="stock-option-price">
                R$ ${parseFloat(item.preco_venda || item.valor_venda || 0).toFixed(2)}
            </div>
        `;
        list.appendChild(card);
    });

    modal.style.display = 'flex';
}

function fecharModalSelecaoEstoque() {
    document.getElementById('modal-selecao-estoque').style.display = 'none';
    itemPendenteCatalogo = null;
}

function prosseguirSemEstoque() {
    if (!itemPendenteCatalogo) return;
    const { nome, qty, preco } = itemPendenteCatalogo;
    document.getElementById('modal-selecao-estoque').style.display = 'none';
    
    // Adiciona manual pulando intercepção
    carrinhoItems.push({
        nome,
        quantidade: qty,
        precoUnit: preco,
        estoque_id: null,
        marca: ''
    });
    renderizarCarrinho(false);
    fecharModalSelecaoEstoque();
}

function selecionarItemEstoqueParaCarrinho(estoqueId) {
    if (!itemPendenteCatalogo) return;
    const { qty } = itemPendenteCatalogo;

    // O modal fecha SEMPRE, mesmo se adicionar ao carrinho falhar —
    // antes, qualquer erro no meio do caminho deixava o modal preso
    // na tela (o item ia para o carrinho, mas o modal não fechava).
    try {
        adicionarItemDoEstoque(estoqueId, qty);
    } finally {
        fecharModalSelecaoEstoque();
    }
}

function renderizarCarrinho(syncCatalogo = true) {
    const lista = document.getElementById('carrinho-lista');
    const totalSpan = document.getElementById('valor-total');
    const countPanel = document.getElementById('cart-item-count');
    if (!lista) return;

    const count = carrinhoItems.length;

    if (count === 0) {
        lista.innerHTML = '<p class="carrinho-vazio">🛒 Nenhum Serviço adicionado ainda.</p>';
        const b = document.querySelector('.carrinho-float-badge');
        if (b) b.textContent = '0';
        if (totalSpan) totalSpan.textContent = 'R$ 0,00';
        if (countPanel) countPanel.textContent = '0 Serviços';
        return;
    }

    // Botão de Previsão Global (IA) no topo do carrinho
    const globalPredictBtn = `
        <div style="padding: 10px; margin-bottom: 12px; border-bottom: 1px solid rgba(255,255,255,0.05);">
            <button type="button" class="btn-primary" style="width: 100%;" onclick="preverPrecoCarrinho()">
                ✨ Previsão de Preço (Carrinho Todo)
            </button>
        </div>
    `;
    
    lista.innerHTML = globalPredictBtn;

    let total = 0;
    const itemsHtml = carrinhoItems.map((item, i) => {
        const subtotal = item.quantidade * item.precoUnit;
        total += subtotal;

        // Gerar Chips de Marcas (Iniciais + Customizadas)
        const marcasCustom = getMarcasCustomizadas();
        const todasMarcas = [...MARCAS_PADRAO, ...marcasCustom];

        const chipsHTML = todasMarcas.map(m => `
            <button type="button" 
                onclick="selecionarMarca(${i}, '${m}')" 
                class="brand-chip ${item.marca === m ? 'active' : ''}">
                ${m}
            </button>
        `).join('');

        return `
        <div class="carrinho-row">
            <div class="carrinho-item-info">
                <div style="display: flex; align-items: center; justify-content: space-between;">
                    <span class="carrinho-item-nome">${item.nome} ${item.marca ? `<span class="badge-marca">${item.marca}</span>` : ''}</span>
                    <button type="button" onclick="removerDoCarrinho(${i})" class="btn-remover">×</button>
                </div>
                <div class="brand-selector-row">
                    ${chipsHTML}
                    <button type="button" onclick="abrirPromptNovaMarca(${i})" class="brand-chip btn-add-brand" title="Adicionar nova marca">+</button>
                </div>
            </div>
            <div class="carrinho-item-controles">
                <div class="qty-stepper">
                    <button type="button" class="qty-btn" onclick="alterarQtdCarrinho(${i}, -1)">-</button>
                    <span class="qty-num">${item.quantidade}</span>
                    <button type="button" class="qty-btn" onclick="alterarQtdCarrinho(${i}, 1)">+</button>
                </div>
                
                <div style="display: flex; flex-direction: column; gap: 4px;">
                    <div style="display: flex; gap: 4px;">
                        <input type="number" class="carrinho-preco" placeholder="0,00" min="0" step="0.01"
                            id="precio-item-${i}"
                            value="${item.precoUnit > 0 ? item.precoUnit.toFixed(2) : ''}"
                            onfocus="this.select()"
                            onchange="atualizarPrecoCarrinho(${i}, this.value)">
                        
                        <button type="button" class="btn-predict-item" 
                            onclick="preverPrecoItem(${i}, '${item.nome}')" 
                            title="Consultar Previsão de Mercado (IA)">
                            🔎
                        </button>
                    </div>
                </div>
                <span class="carrinho-subtotal">R$ ${subtotal.toFixed(2)}</span>
            </div>
        </div>`;
    }).join('');
    
    lista.innerHTML = globalPredictBtn + itemsHtml;

    // Atualiza badge do botão flutuante
    const badge = document.querySelector('.carrinho-float-badge');
    if (badge) badge.textContent = count;
    if (totalSpan) totalSpan.textContent = `R$ ${total.toFixed(2)}`;
    if (countPanel) countPanel.textContent = `${count} ${count === 1 ? 'Serviço' : 'Serviços'}`;

    // Pulsa o botão flutuante ao adicionar item
    const btnFloat = document.getElementById('btn-carrinho-flutuante');
    if (btnFloat) {
        btnFloat.style.transform = 'scale(1.25)';
        setTimeout(() => { btnFloat.style.transform = ''; }, 250);
    }

    // Sincronizar com o catálogo da página principal
    if (syncCatalogo) renderizarCatalogo();
}


function selecionarMarca(idx, marca) {
    if (carrinhoItems[idx]) {
        // Se já for a mesma marca, desmarca
        carrinhoItems[idx].marca = carrinhoItems[idx].marca === marca ? '' : marca;
        renderizarCarrinho();
    }
}

function abrirPromptNovaMarca(idx) {
    const nova = prompt('Digite o nome da nova marca (ex: Tecfil, MTE...):');
    if (nova && nova.trim().length >= 2) {
        const marcaFormatada = nova.trim();
        salvarMarcaCustomizada(marcaFormatada);
        carrinhoItems[idx].marca = marcaFormatada;
        renderizarCarrinho();
        mostrarToast(`✨ Marca "${marcaFormatada}" salva com sucesso!`);
    }
}

function alterarQtdCarrinho(idx, delta) {
    const item = carrinhoItems[idx];
    const novaQtd = (item.quantidade || 1) + delta;

    if (novaQtd >= 1) {
        // Se for um item de estoque, valida compromisso ao aumentar
        if (delta > 0 && item.estoque_id) {
            validarAlertaEstoque(item.estoque_id, novaQtd);
        }

        item.quantidade = novaQtd;
        renderizarCarrinho();
        renderizarCatalogo(); // Força a atualização do input da lista de produtos sem roubar foco da tabela
    }
}

function atualizarPrecoCarrinho(idx, valor) {
    // Garante compatibilidade com vírgula e evita disparar outros eventos
    const preco = parseFloat(valor.toString().replace(',', '.')) || 0;
    carrinhoItems[idx].precoUnit = preco;

    // Atualiza apenas o subtotal na tela para não perder foco se digitar rápido
    const row = document.querySelectorAll('.carrinho-row')[idx];
    if (row) {
        const subtotalSpan = row.querySelector('.carrinho-subtotal');
        if (subtotalSpan) {
            const subtotal = (carrinhoItems[idx].quantidade || 1) * preco;
            subtotalSpan.textContent = `R$ ${subtotal.toFixed(2)}`;
        }
    }

    // Atualiza o total global no cabeçalho/rodapé
    recalcularTotalCarrinho();
    renderizarCatalogo(); // Força a tabela a receber o novo preço recém-digitado no carrinho
}

// --- INTELIGÊNCIA DE PRECIFICAÇÃO V8PRO ---
let cacheUltimaMedia = 0;

async function preverPrecoItem(idx, nome) {
    const btn = event.currentTarget;
    const originalText = btn.textContent;
    
    // Mostrar Modal de Carregamento IA
    const modalLoading = document.getElementById('modal-ia-loading');
    const loadingText = document.getElementById('ia-loading-text');
    if (modalLoading) {
        modalLoading.style.display = 'flex';
        if (loadingText) loadingText.textContent = `Analisando mercado para "${nome}"...`;
    }

    btn.textContent = '⏳';
    btn.disabled = true;

    try {
        // VINCULAR AO VEÍCULO SELECIONADO
        let queryFinal = nome;
        if (veiculoSelecionado) {
            const marca = veiculoSelecionado.marca || "";
            const modelo = veiculoSelecionado.modelo || "";
            queryFinal = `${nome} ${marca} ${modelo}`.trim();
        }

        const vInfo = veiculoSelecionado ? `${veiculoSelecionado.marca} ${veiculoSelecionado.modelo}` : "";
        const resp = await apiFetch(`/previsao-preco?q=${encodeURIComponent(queryFinal)}&veiculo=${encodeURIComponent(vInfo)}`);
        const data = await resp.json();

        // Salva no modal e abre
        if (modalLoading) modalLoading.style.display = 'none';
        abrirModalIAPrecos(idx, data, false);

    } catch (e) {
        if (modalLoading) modalLoading.style.display = 'none';
        mostrarToast('Erro ao consultar motor de IA.', 'error');
    } finally {
        btn.textContent = originalText;
        btn.disabled = false;
    }
}

function abrirModalIAPrecos(idx, data, isBulk = false) {
    const modal = document.getElementById('modal-ia-precos');
    document.getElementById('ia-item-idx').value = idx;
    document.getElementById('ia-is-bulk').value = isBulk;
    
    const nomeItem = isBulk ? "Carrinho Todo" : (carrinhoItems[idx]?.nome || "Item");
    document.getElementById('ia-nome-item').textContent = nomeItem.toUpperCase();
    
    cacheUltimaMedia = data.media || 0;
    
    // Configurar Divisor Inicial
    const suggested = data.suggested_divisor || 1;
    document.getElementById('ia-divisor-atual').value = suggested;
    document.querySelectorAll('.btn-divisor-ia').forEach(b => {
        b.classList.toggle('active', parseInt(b.dataset.div) === suggested);
    });
    
    // Origem do Preço
    const tagOrigem = document.getElementById('ia-origem-badge');
    if (tagOrigem) {
        tagOrigem.textContent = data.origem || 'Internet';
        if (data.origem === 'Rede V8PRO') {
            tagOrigem.style.background = 'rgba(124, 58, 237, 0.2)';
            tagOrigem.style.color = '#a78bfa';
            tagOrigem.style.border = '1px solid rgba(124, 58, 237, 0.3)';
        } else {
            tagOrigem.style.background = 'rgba(255,255,255,0.05)';
            tagOrigem.style.color = 'var(--text-secondary)';
            tagOrigem.style.border = 'none';
        }
    }

    // Renderizar Auditoria de Anúncios (Individual)
    const adsContainer = document.getElementById('ia-ads-list');
    const adsContent = document.getElementById('ia-ads-content');
    if (adsContainer && adsContent) {
        adsContent.innerHTML = '';
        if (data.top_ads && data.top_ads.length > 0) {
            adsContainer.style.display = 'block';
            data.top_ads.forEach(ad => {
                const adDiv = document.createElement('div');
                adDiv.style.marginBottom = '6px';
                adDiv.style.color = 'var(--text-secondary)';
                adDiv.innerHTML = `<span style="color: var(--accent); font-weight: 700;">R$ ${ad.preco.toFixed(2)}</span> - ${ad.titulo}`;
                adsContent.appendChild(adDiv);
            });
        } else {
            adsContainer.style.display = 'none';
        }
    }

    if (cacheUltimaMedia > 0) {
        document.getElementById('ia-valor-media').textContent = `R$ ${cacheUltimaMedia.toFixed(2)}`;
        document.getElementById('ia-valor-min').textContent = (data.min || 0).toFixed(2);
        document.getElementById('ia-valor-max').textContent = (data.max || 0).toFixed(2);
        document.getElementById('ia-count-fontes').textContent = `Baseado em ${data.count} fontes reais`;
        document.getElementById('ia-subtitulo').textContent = 'Média Bruta de Mercado';
        
        const tagConf = document.getElementById('ia-tag-confianca');
        if (tagConf) {
            tagConf.textContent = `Confiança: ${data.confianca || 'Média'}`;
            tagConf.style.background = data.confianca === 'Alta' ? 'rgba(34, 197, 94, 0.2)' : 'rgba(234, 179, 8, 0.2)';
            tagConf.style.color = data.confianca === 'Alta' ? '#22c55e' : '#eab308';
        }
    } else {
        document.getElementById('ia-valor-media').textContent = "Não Encontrado";
    }

    atualizarPreviewIAPreco();
    modal.style.display = 'flex';
}

function ajustarDivisorIA(divisor, btn) {
    document.getElementById('ia-divisor-atual').value = divisor;
    document.querySelectorAll('.btn-divisor-ia').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    atualizarPreviewIAPreco();
}

function fecharModalIAPrecos() {
    document.getElementById('modal-ia-precos').style.display = 'none';
}

function atualizarPreviewIAPreco() {
    const perc = parseInt(document.getElementById('ia-slider').value);
    const divisor = parseInt(document.getElementById('ia-divisor-atual').value) || 1;
    
    document.getElementById('ia-slider-percent').textContent = (perc >= 0 ? '+' : '') + perc + '%';

    let valorFinal = 0;
    if (cacheUltimaMedia > 0) {
        valorFinal = (cacheUltimaMedia / divisor) * (1 + (perc / 100));
    }

    document.getElementById('ia-valor-sugerido').textContent = `R$ ${valorFinal.toFixed(2)}`;
}

async function confirmarIAPreco() {
    const idx = document.getElementById('ia-item-idx').value;
    const isBulk = document.getElementById('ia-is-bulk').value === 'true';
    const perc = parseInt(document.getElementById('ia-slider').value);
    const fallbackPerc = parseInt(document.getElementById('ia-fallback-perc').value) || 0;

    if (isBulk) {
        mostrarToast('🚀 Aplicando precificação inteligente em massa...', 'info');
        let countAplicado = 0;
        let nomesAplicados = [];
        
        for (let item of carrinhoItems) {
            // Aplica para itens sem preço
            if (item.precoUnit === 0) {
                try {
                    let qBulk = item.nome;
                    if (veiculoSelecionado) {
                        qBulk += ` ${veiculoSelecionado.marca || ""} ${veiculoSelecionado.modelo || ""}`;
                    }

                    const vInfoBulk = veiculoSelecionado ? `${veiculoSelecionado.marca} ${veiculoSelecionado.modelo}` : "";
                    const resp = await apiFetch(`/previsao-preco?q=${encodeURIComponent(qBulk)}&veiculo=${encodeURIComponent(vInfoBulk)}`);
                    const dataResp = await resp.json();
                    if (dataResp.media > 0) {
                        item.precoUnit = dataResp.media * (1 + (perc / 100));
                        countAplicado++;
                        nomesAplicados.push(item.nome);
                    }
                } catch (e) { console.error("Erro no bulk:", item.nome, e); }
            }
        }
        
        if (countAplicado > 0) {
            mostrarToast(`✨ IA atualizou ${countAplicado} itens: ${nomesAplicados.join(', ')}`, 'success');
        } else {
            mostrarToast('Nenhum item sem preço foi localizado na IA.', 'warning');
        }
    } else {
        const valorSugerido = parseFloat(document.getElementById('ia-valor-sugerido').textContent.replace('R$ ', '').replace(',', '.'));
        if (valorSugerido > 0) {
            carrinhoItems[idx].precoUnit = valorSugerido;
            const vInf = veiculoSelecionado ? `${veiculoSelecionado.marca} ${veiculoSelecionado.modelo}` : "";
            const dV = document.getElementById('ia-divisor-atual').value;
            apiFetch(`/contribuir-preco?q=${encodeURIComponent(carrinhoItems[idx].nome)}&veiculo=${encodeURIComponent(vInf)}&preco=${valorSugerido}&divisor=${dV}`, { method: 'POST' }).catch(e=>e);
        } else {
            // Se falhou, aplica o chute de fallback sobre 0 ou apenas avisa
            mostrarToast('IA não encontrou base. Recomenda-se definir manualmente.', 'warning');
        }
    }

    renderizarCarrinho(false);
    recalcularTotalCarrinho();
    fecharModalIAPrecos();
    mostrarToast('✅ Inteligência aplicada com sucesso!');
}

let cacheGlobalIA = [];

async function preverPrecoCarrinho() {
    // 1. Verificação de Segurança: Existe veículo selecionado?
    if (!veiculoSelecionado) {
        mostrarToast('⚠️ Por favor, pesquise uma PLACA primeiro para dar contexto à IA.', 'error');
        return;
    }

    // 2. Verificação de Consistência: A placa pesquisada é a mesma do contexto atual?
    // Isso evita que o usuário mude a placa no input mas esqueça de clicar em 'Consultar'
    const placaInput = document.getElementById('placa');
    const placaOrcamento = document.getElementById('placa-orcamento-busca');
    
    // Pega o valor de qualquer um dos inputs de placa que estiver visível ou preenchido
    const placaAtualNoInput = (placaInput && placaInput.value) ? placaInput.value.trim().toUpperCase() : 
                              (placaOrcamento && placaOrcamento.value) ? placaOrcamento.value.trim().toUpperCase() : "";

    if (placaAtualNoInput && veiculoSelecionado.placa !== placaAtualNoInput) {
        mostrarToast(`⚠️ Atenção: A placa no campo (${placaAtualNoInput}) é diferente do veículo identificado (${veiculoSelecionado.placa}). Clique na lupa para atualizar o veículo antes da IA.`, 'warning');
        return;
    }
    
    if (carrinhoItems.length === 0) {
        mostrarToast('Adicione itens ao carrinho primeiro.');
        return;
    }
    
    const modalLoading = document.getElementById('modal-ia-loading');
    if (modalLoading) {
        modalLoading.style.display = 'flex';
        document.getElementById('ia-loading-text').textContent = `Varragem global para ${carrinhoItems.length} itens...`;
    }

    try {
        console.log("🚀 Iniciando preverPrecoCarrinho...");
        const promessas = carrinhoItems.map(item => {
            let q = item.nome;
            const marca = (veiculoSelecionado && veiculoSelecionado.marca) ? veiculoSelecionado.marca : "";
            const modelo = (veiculoSelecionado && veiculoSelecionado.modelo) ? veiculoSelecionado.modelo : "";
            const ano = (veiculoSelecionado && veiculoSelecionado.ano) ? veiculoSelecionado.ano : "";
            
            // Adiciona marca, modelo e ANO para máxima precisão na busca
            if (marca || modelo) {
                q += ` ${marca} ${modelo}`;
                if (ano && ano !== 'N/A') q += ` ${ano}`;
            }

            const vInfoGlobal = (marca || modelo) ? `${marca} ${modelo}${ano ? ' ' + ano : ''}` : "";
            
            console.log(`🔍 IA Global: Pesquisando [${item.nome}] para [${vInfoGlobal}]...`);

            return apiFetch(`/previsao-preco?q=${encodeURIComponent(q)}&veiculo=${encodeURIComponent(vInfoGlobal)}`)
                .then(r => r.json())
                .then(data => {
                    console.log(`✅ IA Global: OK [${item.nome}]`);
                    return data;
                })
                .catch(e => {
                    console.error(`❌ IA Global: Erro [${item.nome}]:`, e);
                    return { success: false, media: 0, top_ads: [] };
                });
        });

        const resultados = await Promise.all(promessas);
        console.log("📊 IA Global: Todos os resultados recebidos:", resultados);
        
        cacheGlobalIA = resultados.map((res, i) => ({
            idx: i,
            nome: carrinhoItems[i].nome,
            media: res.media || 0,
            divisor: res.suggested_divisor || 1,
            top_ads: res.top_ads || [],
            ativo: res.success || (res.media > 0)
        }));

        console.log("📂 IA Global: Cache montado, abrindo revisão...");
        abrirRevisaoGlobalIA();

    } catch (e) {
        console.error("🔥 Erro Crítico na IA Global:", e);
        mostrarToast('Erro na consulta global da IA.', 'error');
    } finally {
        if (modalLoading) modalLoading.style.display = 'none';
        console.log("🏁 IA Global: Fim do processo.");
    }
}

function abrirRevisaoGlobalIA() {
    const vNome = veiculoSelecionado ? `${veiculoSelecionado.marca} ${veiculoSelecionado.modelo}` : "Veículo não identificado";
    const elVeiculo = document.getElementById('ia-global-veiculo-nome');
    if (elVeiculo) elVeiculo.textContent = vNome.toUpperCase();

    const tbody = document.getElementById('ia-global-tbody');
    tbody.innerHTML = '';
    let totalPreview = 0;

    cacheGlobalIA.forEach((item, i) => {
        const tr = document.createElement('tr');
        tr.className = 'ia-revisao-row';
        
        const unitario = item.media > 0 ? (item.media / (item.divisor || 1)) : 0;
        totalPreview += (unitario * (carrinhoItems[i].quantidade || 1));

        // Formata os anúncios para o Hover (com proteção de erro)
        const adsText = (item.top_ads && item.top_ads.length > 0) 
            ? item.top_ads.map(ad => `• ${ad.titulo} - R$ ${(ad.preco || 0).toFixed(2)}`).join('\n')
            : "IA não localizou referências detalhadas para este item.";

        tr.innerHTML = `
            <td style="padding: 12px; font-weight: 600; color: white;">
                ${(item.nome || "").toUpperCase()}
                <span class="ia-item-info-btn" data-ads="${adsText}">i</span>
            </td>
            <td style="padding: 12px; text-align: center; color: var(--text-secondary);">
                R$ ${(item.media || 0).toFixed(2)}
            </td>
            <td style="padding: 12px; text-align: center;">
                <select onchange="ajustarDivisorGlobal(${i}, this.value)" style="background: rgba(255,255,255,0.05); border: 1px solid var(--border); color: white; padding: 4px; border-radius: 4px; font-size: 0.85em;">
                    <option value="1" ${item.divisor === 1 ? 'selected' : ''}>x1</option>
                    <option value="2" ${item.divisor === 2 ? 'selected' : ''}>x2 (Par)</option>
                    <option value="4" ${item.divisor === 4 ? 'selected' : ''}>x4 (Jogo)</option>
                    <option value="8" ${item.divisor === 8 ? 'selected' : ''}>x8 (Kit)</option>
                </select>
            </td>
            <td style="padding: 12px; text-align: right; color: var(--accent); font-weight: 800;">
                R$ ${unitario.toFixed(2)}
            </td>
            <td style="padding: 12px; text-align: center;">
                <input type="checkbox" ${item.ativo ? 'checked' : ''} onchange="cacheGlobalIA[${i}].ativo = this.checked; atualizarTotalGlobalIA();">
            </td>
        `;
        tbody.appendChild(tr);
    });

    document.getElementById('ia-global-total').textContent = `R$ ${totalPreview.toFixed(2)}`;
    document.getElementById('modal-ia-revisao-global').style.display = 'flex';
}

function ajustarDivisorGlobal(idx, divisor) {
    cacheGlobalIA[idx].divisor = parseInt(divisor);
    atualizarTotalGlobalIA();
}

function atualizarTotalGlobalIA() {
    let total = 0;
    const tbody = document.getElementById('ia-global-tbody');
    const rows = tbody.querySelectorAll('tr');

    cacheGlobalIA.forEach((item, i) => {
        if (item.ativo) {
            const unit = (item.media || 0) / (item.divisor || 1);
            total += (unit * (carrinhoItems[i].quantidade || 1));
            const targetCell = rows[i].querySelectorAll('td')[3];
            if (targetCell) targetCell.textContent = `R$ ${unit.toFixed(2)}`;
        }
    });
    document.getElementById('ia-global-total').textContent = `R$ ${(total || 0).toFixed(2)}`;
}

async function aplicarRevisaoGlobalIA() {
    let aplicados = 0;
    cacheGlobalIA.forEach((item, i) => {
        if (item.ativo && item.media > 0) {
            carrinhoItems[i].precoUnit = item.media / item.divisor;
            aplicados++;
        }
    });

    renderizarCarrinho(false);
    recalcularTotalCarrinho();
    document.getElementById('modal-ia-revisao-global').style.display = 'none';
    mostrarToast(`✅ Inteligência aplicada em ${aplicados} itens!`);
}

function recalcularTotalCarrinho() {
    let total = 0;
    carrinhoItems.forEach(item => {
        total += (item.quantidade || 1) * (item.precoUnit || 0);
    });
    const totalSpan = document.getElementById('valor-total');
    if (totalSpan) totalSpan.textContent = `R$ ${total.toFixed(2)}`;
}

function removerDoCarrinho(idx) {
    carrinhoItems.splice(idx, 1);
    renderizarCarrinho();
    renderizarCatalogo(); // Atualiza o botão da tabela de volta para 'Adicionar'
}

function toggleCarrinho() {
    const painel = document.getElementById('carrinho-painel');
    if (painel.classList.contains('aberto')) {
        fecharCarrinho();
    } else {
        abrirCarrinho();
    }
}

function abrirCarrinho() {
    document.getElementById('carrinho-painel').classList.add('aberto');
    document.getElementById('carrinho-overlay').classList.add('ativo');
    document.body.style.overflow = 'hidden';
}

function fecharCarrinho() {
    document.getElementById('carrinho-painel').classList.remove('aberto');
    document.getElementById('carrinho-overlay').classList.remove('ativo');
    document.body.style.overflow = '';
}

async function criarItemCatalogo() {
    const input = document.getElementById('novo-item-nome');
    const nome = input.value.trim();
    if (!nome) { mostrarToast('Digite o nome do Serviço!'); return; }

    const catalogo = getCatalogo();
    if (catalogo.includes(nome)) { mostrarToast('Este Serviço já existe no catálogo!'); return; }

    catalogo.push(nome);
    await saveCatalogo(catalogo);
    input.value = '';
    renderizarCatalogo();
    mostrarToast(`✅ "${nome}" adicionado ao catálogo com sucesso!`);
}


const carrosData = {
    "Chevrolet": ["Onix", "Tracker", "Spin", "Cruze", "S10", "Montana", "Equinox", "Trailblazer"],
    "Fiat": ["Strada", "Argo", "Mobi", "Toro", "Fiorino", "Pulse", "Fastback", "Cronos"],
    "Volkswagen": ["Polo", "T-Cross", "Nivus", "Saveiro", "Virtus", "Taos", "Amarok", "Jetta", "Gol"],
    "Toyota": ["Hilux", "Corolla", "Corolla Cross", "Yaris Hatch", "Yaris Sedan", "SW4"],
    "Hyundai": ["HB20", "Creta", "HB20S", "Tucson", "HR"],
    "Ford": ["Ranger", "Maverick", "Mustang", "Territory", "Bronco", "Ka"],
    "Renault": ["Kwid", "Duster", "Oroch", "Sandero", "Logan", "Master"],
    "Honda": ["HR-V", "Civic", "City", "CR-V", "ZR-V", "Fit"],
    "Jeep": ["Compass", "Renegade", "Commander", "Wrangler"],
    "Nissan": ["Kicks", "Frontier", "Versa", "Sentra"],
    "Peugeot": ["208", "2008", "3008", "Expert"],
    "Citroën": ["C3", "C4 Cactus", "Jumpy", "Aircross"],
    "BMW": ["Série 3", "X1", "X3", "X5", "Série M"],
    "Mercedes-Benz": ["Classe C", "Classe GLA", "Classe GLC", "Sprinter"],
    "Audi": ["Q3", "A3", "Q5", "A4"],
    "Caoa Chery": ["Tiggo 5X", "Tiggo 7", "Tiggo 8", "Arrizo 6"],
    "BYD": ["Dolphin", "Song Plus", "Seal", "Yuan Plus"]
};

const MOTORES_CARRO = ["1.0", "1.2", "1.3", "1.4", "1.5", "1.6", "1.8", "2.0", "2.2", "2.4", "2.8", "3.0", "3.2", "3.3"];


let customModels = {};

// Carregar modelos customizados da API e do LocalStorage
async function carregarModelosCustomizados() {
    // 1. Carregar do LocalStorage (Plano B imediato)
    const localSaved = localStorage.getItem('mechdesk_custom_models');
    if (localSaved) {
        try {
            customModels = JSON.parse(localSaved);
        } catch (e) {
            console.error('Erro ao ler modelos do LocalStorage');
            customModels = {};
        }
    }

    // 2. Carregar da API (Dados Oficiais)
    try {
        const resp = await apiFetch('/modelos');
        if (resp.ok) {
            const apiModelsList = await resp.json(); // Retorna array [{marca, modelo}, ...]
            
            if (Array.isArray(apiModelsList)) {
                apiModelsList.forEach(item => {
                    const { marca, modelo } = item;
                    if (marca) {
                        if (!customModels[marca]) customModels[marca] = [];
                        if (modelo && !customModels[marca].includes(modelo)) {
                            customModels[marca].push(modelo);
                        }
                    }
                });
            }
            
            // Salva a versão mesclada de volta no LocalStorage
            localStorage.setItem('mechdesk_custom_models', JSON.stringify(customModels));
            console.log('✅ [SaaS] Modelos customizados carregados');
        }
    } catch (e) {
        console.warn('⚠️ [SaaS] Servidor offline ou erro ao carregar modelos. Usando locais.');
    } finally {
        // Após carregar tudo, atualizar a lista visual de marcas
        popularMarcas();
    }
}

async function salvarModeloCustomizado(marca, modelo) {
    if (!marca || !modelo) return;

    // 1. Salvar localmente primeiro (Garantiu que o usuário não perdeu)
    if (!customModels[marca]) customModels[marca] = [];
    if (!customModels[marca].includes(modelo)) {
        customModels[marca].push(modelo);
        localStorage.setItem('mechdesk_custom_models', JSON.stringify(customModels));
    }

    // 2. Tentar salvar no servidor (Nuvem ou Local)
    try {
        await apiFetch('/modelos', {
            method: 'POST',
            body: JSON.stringify({ marca, modelo })
        });
    } catch (e) {
        console.error('Erro ao sincronizar modelo com servidor:', e);
    }
}

function popularMarcas() {
    const marcaSelect = document.getElementById('nova-marca');
    if (!marcaSelect) return;

    // Guardar valor atual para não perder seleção se estivermos apenas atualizando
    const currentVal = marcaSelect.value;
    marcaSelect.innerHTML = '<option value="" disabled selected>Selecione a marca...</option>';

    // Unir marcas padrão com as aprendidas (customModels)
    const marcasPadrao = Object.keys(carrosData);
    const marcasCustom = Object.keys(customModels || {});
    const todasMarcas = [...new Set([...marcasPadrao, ...marcasCustom])];

    todasMarcas.sort().forEach(marca => {
        const option = document.createElement('option');
        option.value = marca;
        option.textContent = marca;
        marcaSelect.appendChild(option);
    });

    const outroOption = document.createElement('option');
    outroOption.value = "Outra";
    outroOption.textContent = "Outra marca...";
    marcaSelect.appendChild(outroOption);

    if (currentVal) {
        marcaSelect.value = currentVal;
    }
}

// Inicializar elementos e lógica de navegação
document.addEventListener('DOMContentLoaded', function () {
    // Reset de resultados iniciais
    const resVeic = document.getElementById('resultado-veiculo');
    const errVeic = document.getElementById('erro-veiculo');
    if (resVeic) resVeic.style.display = 'none';
    if (errVeic) errVeic.style.display = 'none';

    // Popular Marcas
    popularMarcas();

    // Popular Ano
    const anoSelect = document.getElementById('novo-ano');
    if (anoSelect) {
        for (let ano = 2026; ano >= 1980; ano--) {
            const option = document.createElement('option');
            option.value = ano;
            option.textContent = ano;
            anoSelect.appendChild(option);
        }
    }

    // Garantir compatibilidade entre jsPDF v2 e plugins (como autotable)
    if (window.jspdf && window.jspdf.jsPDF) {
        window.jsPDF = window.jspdf.jsPDF;
    }

    // Renderizar catálogo de Serviços
    renderizarCatalogo();

    // --- PREMIUM FEEL: luz suave que acompanha o mouse (só desktop) ---
    try {
        const fino = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
        const reduzido = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (fino && !reduzido) {
            const glow = document.createElement('div');
            glow.id = 'v8-cursor-glow';
            document.body.appendChild(glow);
            let gx = -500, gy = -500, tx = gx, ty = gy, visivel = false;
            window.addEventListener('pointermove', (e) => {
                tx = e.clientX; ty = e.clientY;
                if (!visivel) { gx = tx; gy = ty; visivel = true; glow.style.opacity = '1'; }
            }, { passive: true });
            document.addEventListener('mouseleave', () => { glow.style.opacity = '0'; visivel = false; });
            (function seguir() {
                gx += (tx - gx) * 0.12; gy += (ty - gy) * 0.12;
                glow.style.left = gx + 'px'; glow.style.top = gy + 'px';
                requestAnimationFrame(seguir);
            })();

            // --- CARDS VIVOS: inclinação 3D + brilho seguindo o cursor ---
            document.querySelectorAll('.hot-card, .stat-card, .financeiro-card').forEach(card => {
                card.addEventListener('pointermove', (e) => {
                    const r = card.getBoundingClientRect();
                    const px = e.clientX - r.left, py = e.clientY - r.top;
                    card.style.setProperty('--mx', px + 'px');
                    card.style.setProperty('--my', py + 'px');
                    const rx = ((py / r.height) - 0.5) * -6;
                    const ry = ((px / r.width) - 0.5) * 6;
                    card.style.setProperty('--rx', rx.toFixed(2) + 'deg');
                    card.style.setProperty('--ry', ry.toFixed(2) + 'deg');
                });
                card.addEventListener('pointerleave', () => {
                    card.style.setProperty('--rx', '0deg');
                    card.style.setProperty('--ry', '0deg');
                });
            });
        }
    } catch (e) { console.warn('Cursor glow indisponível:', e); }

    // Lógica de Navegação da Sidebar (Novo Design)
    document.querySelectorAll('.nav-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const tabName = btn.getAttribute('data-tab');
            
            // SEGUNDA TRAVA ANTI-PISCANTE: Se clicar na aba que já está aberta, não faz nada
            if (btn.classList.contains('active')) {
                console.log('Tab já ativa:', tabName);
                return;
            }

            // Remove ativo de todos os botões e páginas
            document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));

            // Adiciona ativo ao clicado
            btn.classList.add('active');
            const targetPage = document.getElementById(tabName);
            if (targetPage) targetPage.classList.add('active');

            // Salva a aba ativa para persistência
            localStorage.setItem('activeTab', tabName);

            // Carrega dados se for o Histórico ou ordens de Serviço
            if (tabName === 'historico') {
                carregarHistorico();
                carregarEstoque(); // Carrega para a busca no Orçamento
            } else if (tabName === 'ordemServiços') {
                carregarOrdensServico();
            } else if (tabName === 'abaHistorico') {
                carregarAbaHistorico();
            } else if (tabName === 'estoque') {
                carregarEstoque();
            } else if (tabName === 'notificacoes') {
                carregarNotificacoes();
            } else if (tabName === 'financeiro') {
                carregarFinanceiro();
            } else if (tabName === 'dashboard') {
                inicializarDashboard();
            } else if (tabName === 'configuracoes') {
                carregarConfiguracoes();
            }

            // Lógica específica para a aba de Orçamento
            if (tabName === 'orcamento') {
                carregarEstoque(); 
                // SÓ RESETA SE: Estivermos vindo de OUTRA aba (para evitar reset ao clicar no catálogo/ações internas)
                const abaAnterior = localStorage.getItem('lastRealTab');
                if (abaAnterior !== 'orcamento') {
                    resetarModoCriacao(false);
                }
            }
            
            // Salva a aba atual como a 'última aba Real' para controle de reset
            localStorage.setItem('lastRealTab', tabName);
        });
    });

    // Filtros de OS
    document.querySelectorAll('[data-status]').forEach(chip => {
        chip.addEventListener('click', () => {
            const container = chip.closest('.os-filters');
            container.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
            chip.classList.add('active');

            const statusFiltro = chip.getAttribute('data-status');
            const cards = document.querySelectorAll('.os-card');

            cards.forEach(card => {
                const statusBadge = card.querySelector('.os-status-badge').textContent;
                if (statusFiltro === 'Todos' || statusBadge === statusFiltro) {
                    card.style.display = 'flex';
                } else {
                    card.style.display = 'none';
                }
            });
        });
    });

    // Filtros do Histórico (Arquivo)
    document.querySelectorAll('[data-status-hist]').forEach(chip => {
        chip.addEventListener('click', () => {
            const container = chip.closest('.os-filters');
            container.querySelectorAll('.filter-chip').forEach(c => c.classList.remove('active'));
            chip.classList.add('active');

            // Dispara a filtragem unificada
            aplicarFiltrosArquivoHistorico();
        });
    });

    // Campo de busca por placa no Histórico
    const buscaPlacaHist = document.getElementById('busca-placa-hist');
    if (buscaPlacaHist) {
        buscaPlacaHist.addEventListener('input', () => {
            aplicarFiltrosArquivoHistorico();
        });
    }
});

// Busca Unificada no Histórico (Status + Placa)
function aplicarFiltrosArquivoHistorico() {
    const activeChip = document.querySelector('[data-status-hist].active');
    const statusFiltro = (activeChip ? activeChip.getAttribute('data-status-hist') : 'Todos').toLowerCase();
    const termoBusca = document.getElementById('busca-placa-hist').value.toUpperCase().trim();
    const mesFiltro = document.getElementById('filtro-hist-mes').value;

    const items = document.querySelectorAll('#lista-historico-arquivo .item-historico');
    let contadorVisiveis = 0;

    items.forEach(item => {
        const rawStatus = (item.getAttribute('data-item-status') || '').toLowerCase();
        const itemPlaca = (item.querySelector('.historico-veiculo-info strong')?.textContent || '').toUpperCase();
        const itemMes = item.getAttribute('data-mes') || '';

        // 1. Match Status (Mapeamento rigoroso)
        let matchesStatus = false;
        if (statusFiltro === 'todos') {
            matchesStatus = true;
        } else if (statusFiltro === 'entregue') {
            // Só entra aqui se for entregue ou finalizado REAL
            matchesStatus = (rawStatus === 'entregue' || rawStatus === 'finalizado');
        } else if (statusFiltro === 'recusado') {
            matchesStatus = (rawStatus === 'recusado');
        }

        // 2. Match Mês
        let matchesMes = (mesFiltro === 'Todos' || itemMes === mesFiltro);

        // 3. Match Placa
        const matchesPlaca = (termoBusca === '' || itemPlaca.includes(termoBusca));

        if (matchesStatus && matchesMes && matchesPlaca) {
            item.style.display = 'block';
            contadorVisiveis++;
        } else {
            item.style.display = 'none';
        }
    });

    // Atualizar Contadores na UI
    const counterDisplay = document.getElementById('hist-total-count');
    const labelDisplay = document.getElementById('hist-filtered-label');
    
    if (counterDisplay) counterDisplay.textContent = contadorVisiveis;
    if (labelDisplay) {
        let txtFiltro = statusFiltro === 'entregue' ? 'Finalizados' : 
                       (statusFiltro === 'recusado' ? 'Recusados' : 'Todos');
        
        if (mesFiltro !== 'Todos') {
            const mesesMap = {
                "01": "Jan", "02": "Fev", "03": "Mar", "04": "Abr", "05": "Mai", "06": "Jun",
                "07": "Jul", "08": "Ago", "09": "Set", "10": "Out", "11": "Nov", "12": "Dez"
            };
            txtFiltro += ` • ${mesesMap[mesFiltro]}`;
        }
        labelDisplay.textContent = txtFiltro;
    }

    // Placeholder de Vazio
    const parent = document.getElementById('lista-historico-arquivo');
    let emptyMsg = parent.querySelector('.empty-history-msg');
    
    if (contadorVisiveis === 0) {
        if (!emptyMsg) {
            emptyMsg = document.createElement('p');
            emptyMsg.className = 'empty-state empty-history-msg';
            emptyMsg.textContent = '📭 Nenhum registro encontrado com esses filtros.';
            parent.appendChild(emptyMsg);
        }
    } else if (emptyMsg) {
        emptyMsg.remove();
    }
}

let tipoAprendizadoAtual = null; // 'marca' ou 'modelo'

function abrirModalAprendizado(tipo) {
    tipoAprendizadoAtual = tipo;
    const modal = document.getElementById('modal-aprendizado');
    const titulo = document.getElementById('aprendizado-titulo');
    const instrucao = document.getElementById('aprendizado-instrucao');
    const input = document.getElementById('aprendizado-input');

    if (tipo === 'marca') {
        titulo.textContent = '➕ Nova Montadora';
        instrucao.textContent = 'Digite o nome da nova montadora para que o V8PRO aprenda:';
        input.placeholder = 'Ex: Tesla, Ferrari, BYD...';
    } else {
        const marca = document.getElementById('nova-marca').value;
        titulo.textContent = '➕ Novo Modelo';
        instrucao.textContent = `Digite o novo modelo da ${marca}:`;
        input.placeholder = 'Ex: Model S, F-40...';
    }

    input.value = '';
    modal.style.display = 'flex';
    setTimeout(() => input.focus(), 100);
}

function fecharModalAprendizado() {
    document.getElementById('modal-aprendizado').style.display = 'none';
    
    // Se cancelar, volta o select para a primeira opção se nada foi digitado
    if (tipoAprendizadoAtual === 'marca' && !document.getElementById('nova-marca').value) {
        document.getElementById('nova-marca').selectedIndex = 0;
    }
}

function confirmarAprendizado() {
    const input = document.getElementById('aprendizado-input');
    const valor = input.value.trim();

    if (!valor) {
        mostrarToast('⚠️ Por favor, digite um valor válido.', 'warning');
        return;
    }

    if (tipoAprendizadoAtual === 'marca') {
        const select = document.getElementById('nova-marca');
        
        // Adiciona a nova marca temporariamente ao select para permitir seleção imediata
        const option = document.createElement('option');
        option.value = valor;
        option.textContent = valor;
        option.selected = true;
        select.insertBefore(option, select.querySelector('option[value="Outra"]'));
        
        // PERSISTÊNCIA IMEDIATA: Salva a marca (com modelo vazio ou placeholder se necessário)
        salvarModeloCustomizado(valor, 'Modelo Geral'); 
        
        atualizarModelos(); // Prepara os modelos para essa nova marca
    } else {
        const select = document.getElementById('novo-modelo');
        const marca = document.getElementById('nova-marca').value;

        // Adiciona o novo modelo temporariamente ao select
        const option = document.createElement('option');
        option.value = valor;
        option.textContent = valor;
        option.selected = true;
        select.insertBefore(option, select.querySelector('option[value="Outro"]'));

        // PERSISTÊNCIA IMEDIATA
        if (marca) salvarModeloCustomizado(marca, valor);
    }

    fecharModalAprendizado();
    mostrarToast(`✨ ${tipoAprendizadoAtual === 'marca' ? 'Montadora' : 'Modelo'} adicionado e salvo com sucesso!`);
}

function atualizarModelos() {
    const marcaSelect = document.getElementById('nova-marca');
    const marca = marcaSelect.value;
    const modeloSelect = document.getElementById('novo-modelo');

    if (!modeloSelect) return;
    modeloSelect.innerHTML = '<option value="" disabled selected>Selecione o modelo...</option>';

    if (!marca || marca === 'Outra') {
        const option = document.createElement('option');
        option.value = "Outro";
        option.textContent = "Outro modelo...";
        modeloSelect.appendChild(option);
        return;
    }

    let modelos = [];
    // Modelos padrão
    if (carrosData[marca]) modelos = [...carrosData[marca]];
    // Modelos customizados do usuário
    if (customModels[marca]) {
        customModels[marca].forEach(m => {
            if (!modelos.includes(m)) modelos.push(m);
        });
    }

    modelos.sort().forEach(modelo => {
        const option = document.createElement('option');
        option.value = modelo;
        option.textContent = modelo;
        modeloSelect.appendChild(option);
    });

    const outroOption = document.createElement('option');
    outroOption.value = "Outro";
    outroOption.textContent = "Outro modelo...";
    modeloSelect.appendChild(outroOption);
}

function verificarOutraMarca() {
    const marcaSelect = document.getElementById('nova-marca');
    if (marcaSelect.value === 'Outra') {
        abrirModalAprendizado('marca');
    }
}

function verificarOutroModelo() {
    const modeloSelect = document.getElementById('novo-modelo');
    if (modeloSelect.value === 'Outro') {
        abrirModalAprendizado('modelo');
    }
}

async function registrarVeiculo(event) {
    event.preventDefault();

    const placa = document.getElementById('nova-placa').value.toUpperCase();
    const marca = document.getElementById('nova-marca').value;
    const modelo = document.getElementById('novo-modelo').value;

    const ano = document.getElementById('novo-ano').value;
    const motor = document.getElementById('novo-motor').value;
    const cor = document.getElementById('nova-cor').value;

    const novoVeiculo = { placa, marca, modelo, ano, motor, cor };

    try {
        const response = await apiFetch('/veiculo', {
            method: 'POST',
            body: JSON.stringify(novoVeiculo)
        });

        if (response.ok) {
            // APRENDIZADO: Salvar marca/modelo customizado permanentemente se são novos
            const marcaPadrao = !!carrosData[marca];
            const modeloPadrao = marcaPadrao && (carrosData[marca].includes(modelo));
            
            // Se a marca não existe no padrão OU o modelo não existe para aquela marca, aprendemos!
            if (!marcaPadrao || !modeloPadrao) {
                await salvarModeloCustomizado(marca, modelo);
                popularMarcas(); // Isso também carrega os modelos customizados agora
                document.getElementById('nova-marca').value = marca;
                atualizarModelos();
                document.getElementById('novo-modelo').value = modelo;
            }

            mostrarToast('✅ Veículo registrado com sucesso!');
            veiculoSelecionado = { placa, marca, modelo, ano, motor, cor };

            // Limpa o formulário de registro
            document.getElementById('form-registro-veiculo').reset();
            document.getElementById('novo-modelo-outro').style.display = 'none';

            irParaOrcamento(veiculoSelecionado);
        } else {
            mostrarToast('❌ Erro ao registrar veículo. Placa pode já existir.');
        }
    } catch (error) {
        console.error(error);
        // Fallback: Se o servidor falhar ao registrar o veículo, 
        // ainda salvamos o modelo customizado localmente para "aprender"
        const modeloOriginal = document.getElementById('novo-modelo').value;
        if (modeloOriginal === 'Outro') {
            await salvarModeloCustomizado(marca, modelo);
            atualizarModelos();
        }

        mostrarToast('⚠️ Aviso: Servidor indisponível no momento. O modelo foi salvo localmente e você pode prosseguir com o Orçamento.');
        veiculoSelecionado = { placa, marca, modelo, ano, motor, cor };
        irParaOrcamento(veiculoSelecionado);
    }
}

// CONSULTA DE VEÍCULO
async function consultarVeiculo() {
    const placaInput = document.getElementById('placa');
    const placa = placaInput ? placaInput.value.trim().toUpperCase() : "";
    const resultadoDiv = document.getElementById('resultado-veiculo');
    const erroDiv = document.getElementById('erro-veiculo');
    const badgeDiv = document.getElementById('badge-fonte');

    // Resetar estado anterior para evitar dados "fantasmas"
    veiculoSelecionado = null;
    if (resultadoDiv) resultadoDiv.style.display = 'none';
    if (erroDiv) erroDiv.style.display = 'none';

    if (!placa) {
        if (erroDiv) {
            erroDiv.textContent = '⚠️ Por favor, insira uma placa';
            erroDiv.style.display = 'block';
        }
        return;
    }

    apiFetch(`/veiculo/${placa}`)
        .then(response => response.json())
        .then(data => {
            if (data.erro) {
                if (erroDiv) {
                    erroDiv.innerHTML = `<strong>❌ Veículo não encontrado</strong><br><small>${data.mensagem}</small>`;
                    erroDiv.style.display = 'block';
                }
                if (resultadoDiv) resultadoDiv.style.display = 'none';

                const novaPlacaInput = document.getElementById('nova-placa');
                if (novaPlacaInput) {
                    novaPlacaInput.value = placa;
                    novaPlacaInput.focus();
                }
            } else {
                document.getElementById('info-placa').textContent = data.placa;
                document.getElementById('info-marca').textContent = data.marca;
                document.getElementById('info-modelo').textContent = data.modelo;
                document.getElementById('info-ano').textContent = data.ano;

                veiculoSelecionado = data;

                const motorEl = document.getElementById('info-motor');
                if (data.motor === 'N/A' || !data.motor) {
                    motorEl.innerHTML = `
                        <select id="select-motor-manual" style="margin-top: 5px; padding: 4px; border-radius: 4px; background: #0f1623; color: white; border: 1px solid var(--border); font-size: 0.9em; cursor: pointer;">
                            <option value="">Escolher Motor...</option>
                            ${MOTORES_CARRO.map(m => `<option value="${m}">${m}</option>`).join('')}
                        </select>
                    `;
                    document.getElementById('select-motor-manual').addEventListener('change', (e) => {
                        veiculoSelecionado.motor = e.target.value;
                    });
                } else {
                    motorEl.textContent = data.motor;
                }

                document.getElementById('info-cor').textContent = data.cor || 'Não informada';

                const fonte = data.fonte || 'Desconhecida';
                if (badgeDiv) {
                    if (fonte.includes('Mockup')) {
                        badgeDiv.textContent = '🎭 Dados Simulados';
                    } else if (fonte.includes('CarPlateAPI')) {
                        badgeDiv.textContent = '🌐 Dados Reais';
                    } else {
                        badgeDiv.textContent = '💾 Banco Local';
                    }
                }

                if (resultadoDiv) resultadoDiv.style.display = 'block';
                if (erroDiv) erroDiv.style.display = 'none';
            }
        })
        .catch(error => {
            console.error('❌ Erro:', error);
            if (erroDiv) {
                erroDiv.innerHTML = `<strong>❌ Erro de conexão:</strong> ${error.message}`;
                erroDiv.style.display = 'block';
            }
            if (resultadoDiv) resultadoDiv.style.display = 'none';
        });
}

// Navegação para Orçamento
function irParaOrcamento(veiculo) {
    // Switch tab
    const navBtn = document.querySelector('.nav-btn[data-tab="orcamento"]');
    if (navBtn) navBtn.click();

    preencherVeiculoNoOrcamento(veiculo);
    window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
}

// Preenche cabeçalho do Orçamento
function preencherVeiculoNoOrcamento(veiculo) {
    veiculoSelecionado = veiculo;
    const selDiv = document.getElementById('veiculo-selecionado');
    if (selDiv) selDiv.style.display = 'block';

    const inputPlaca = document.getElementById('orcamento-placa');
    if (inputPlaca) inputPlaca.textContent = veiculo.placa || '';

    const inputModelo = document.getElementById('orcamento-modelo');
    if (inputModelo) {
        let text = `${veiculo.marca} ${veiculo.modelo} - Ano ${veiculo.ano}`;
        if (veiculo.motor && veiculo.motor !== 'N/A') text += ` - Motor ${veiculo.motor}`;
        inputModelo.textContent = text;
    }

    const erro = document.getElementById('busca-orcamento-erro');
    if (erro) erro.style.display = 'none';
}

// Resetar formulário de Orçamento para criação (limpar modo edição)
function resetarModoCriacao(confirmar = false, navegar = true) {
    if (confirmar && carrinhoItems.length > 0) {
        if (!confirm("Isso irá limpar o Orçamento atual e começar um novo. Deseja continuar?")) {
            return;
        }
    }

    orcamentoIdEmEdicao = null;
    limparFormularioOrcamento();

    // UI state
    document.querySelectorAll('.btn-gerar').forEach(btn => btn.textContent = '📄 Gerar Orçamento');

    const titulo = document.getElementById('orcamento-titulo');
    if (titulo) titulo.textContent = 'Criar Orçamento';

    // Mudar para a aba de Orçamento APENAS se solicitado e se não for a atual
    if (navegar) {
        const navBtn = document.querySelector('.nav-btn[data-tab="orcamento"]');
        if (navBtn && !navBtn.classList.contains('active')) {
            navBtn.click();
        }
    }
}


// Busca placa diretamente na aba de Orçamento
async function buscarVeiculoParaOrcamento() {
    const placa = document.getElementById('placa-orcamento-busca').value.trim().toUpperCase();
    const erro = document.getElementById('busca-orcamento-erro');
    const selDiv = document.getElementById('veiculo-selecionado');

    // Resetar estado anterior
    veiculoSelecionado = null;
    if (selDiv) selDiv.style.display = 'none';
    if (erro) erro.style.display = 'none';

    if (!placa) {
        if (erro) {
            erro.textContent = '⚠️ Digite uma placa.';
            erro.style.display = 'block';
        }
        return;
    }

    // Mostra "consultando" na hora e trava o botão enquanto busca —
    // antes a tela ficava parada sem dizer nada (e 2 cliques podiam
    // cobrar 2 vezes na API).
    const btnBuscar = document.getElementById('btn-buscar-placa');
    if (erro) {
        erro.textContent = '🔍 Consultando placa, aguarde...';
        erro.style.display = 'block';
    }
    if (btnBuscar) { btnBuscar.disabled = true; btnBuscar.textContent = 'Consultando...'; }

    try {
        const response = await apiFetch(`/veiculo/${placa}`);
        const data = await response.json();

        if (data.erro) {
            if (erro) {
                erro.textContent = data.mensagem || '❌ Veículo não encontrado. Cadastre-o primeiro.';
                erro.style.display = 'block';
            }
            document.getElementById('veiculo-selecionado').style.display = 'none';
        } else {
            preencherVeiculoNoOrcamento(data);
        }
    } catch (e) {
        if (erro) {
            erro.textContent = '❌ Erro ao buscar no servidor.';
            erro.style.display = 'block';
        }
    } finally {
        if (btnBuscar) { btnBuscar.disabled = false; btnBuscar.textContent = 'Buscar'; }
    }
}

// Selecionar veículo vindo da consulta
function selecionarParaOrcamento() {
    if (!veiculoSelecionado) {
        mostrarToast('Selecione um veículo primeiro');
        return;
    }
    irParaOrcamento(veiculoSelecionado);
}

// Placeholder para outras funções
async function carregarHistorico() {
    console.log('Carregando Histórico...');
    const container = document.getElementById('lista-orcamentos');
    if (!container) return;

    try {
        const response = await apiFetch('/orcamentos');
        const orcamentos = await response.json();

        // Se o banco estiver fora, a resposta é um objeto de erro,
        // não uma lista — não quebrar a tela, só mostrar vazio.
        const lista = Array.isArray(orcamentos) ? orcamentos : [];
        // Adicionar barra de ações em massa se houver itens
        const orcamentosPendentes = lista.filter(o => (o.status || 'Pendente') === 'Pendente');

        container.innerHTML = ''; // Limpar antes de preencher

        if (orcamentosPendentes.length === 0) {
            container.innerHTML = '<p class="empty-state">📭 Nenhum Orçamento pendente no momento.</p>';
            return;
        }

        orcamentosPendentes.forEach(orcamento => {
            const dataFormatada = formatarData(orcamento.data_criacao);
            const statusClass = (orcamento.status || 'Pendente').toLowerCase();
            const item = document.createElement('div');
            item.className = 'item-historico';
            
            item.innerHTML = `
                <div class="historico-header">
                    <div class="historico-meta">
                        <strong>${orcamento.numero_os || orcamento.numero_orcamento || `ID-${String(orcamento.id).substring(0, 5)}`}</strong>
                        <span class="data">${dataFormatada}</span>
                    </div>
                    <div class="historico-veiculo-info">
                        <strong>${orcamento.veiculo_placa || 'N/A'}</strong> - ${orcamento.veiculo_marca || ''} ${orcamento.veiculo_modelo || ''}
                    </div>
                    <select onchange="mudarStatusOrcamento('${orcamento.id}', this.value)" class="status-select ${statusClass}">
                        <option value="Pendente" ${statusClass === 'pendente' ? 'selected' : ''}>Pendente</option>
                        <option value="Em Execução" ${statusClass === 'em execução' ? 'selected' : ''}>Aprovado (OS)</option>
                        <option value="Recusado" ${statusClass === 'recusado' ? 'selected' : ''}>Recusado</option>
                    </select>
                </div>
                <div class="historico-detalhes">
                    <p><strong>👤 Cliente:</strong> ${orcamento.cliente || orcamento.nome_cliente || 'Não informado'}</p>
                    <p><strong>💰 Valor Total:</strong> R$ ${parseFloat(orcamento.valor_total || 0).toFixed(2)}</p>
                    ${orcamento.descricao ? `<p><strong>📝 Observação:</strong> ${orcamento.descricao}</p>` : ''}
                </div>
                <div class="historico-acoes">
                    <button onclick="editarOrcamento('${orcamento.id}')" class="btn-secondary" style="padding: 6px 12px; font-size: 0.8em;">✏️ Editar</button>
                    <button onclick="gerarPDF('${orcamento.id}')" class="btn-pdf">📄 PDF</button>
                    <button onclick="enviarWhatsAppCliente('${orcamento.telefone_cliente || orcamento.cliente_telefone || ''}')" class="btn-whatsapp">📱 Cliente</button>
                    <button onclick="enviarWhatsApp('${orcamento.id}')" class="btn-whatsapp">📱 Peças</button>
                    <button onclick="excluirOrcamento('${orcamento.id}')" class="btn-excluir">🗑️ Excluir</button>
                </div>
            `;
            container.appendChild(item);
        });
    } catch (error) {
        console.error('Erro ao carregar Orçamentos:', error);
        container.innerHTML = '<p class="empty-state">❌ Erro ao carregar Orçamentos.</p>';
    }
}

// Selecionar todos os orçamentos da lista atual
function toggleSelecionarTodos(className, isChecked) {
    const checkboxes = document.querySelectorAll(className);
    checkboxes.forEach(c => c.checked = isChecked);
}

// Excluir orçamentos marcados via checkbox
async function excluirOrcamentosSelecionados(className = '.history-select') {
    const selecionados = Array.from(document.querySelectorAll(`${className}:checked`)).map(c => c.dataset.id);
    
    if (selecionados.length === 0) {
        return mostrarToast('Selecione ao menos um orçamento.', 'warning');
    }

    if (!confirm(`⚠️ Deseja excluir permanentemente ${selecionados.length} orçamentos?`)) return;

    try {
        const resp = await apiFetch('/orcamentos/bulk', {
            method: 'DELETE',
            body: JSON.stringify({ ids: selecionados })
        });

        if (resp.ok) {
            mostrarToast(`🗑️ ${selecionados.length} orçamentos removidos.`, 'success');
            // Recarrega ambas as abas de histórico para garantir
            carregarHistorico();
            carregarAbaHistorico();
        } else {
            mostrarToast('Erro ao excluir orçamentos.', 'error');
        }
    } catch (e) {
        console.error('Erro bulk delete:', e);
        mostrarToast('Erro ao processar exclusão.', 'error');
    }
}

async function carregarAbaHistorico() {
    const innerContainer = document.getElementById('lista-historico-corpo');
    if (!innerContainer) return;

    // Limpar o container pai e mostrar loading
    innerContainer.innerHTML = '<p class="empty-state">⏳ Carregando Histórico...</p>';

    try {
        const response = await apiFetch('/orcamentos');
        const orcamentos = await response.json();

        // Filtro base: Entregue, Finalizado ou Recusado
        const arquivoList = orcamentos.filter(o => {
            const s = (o.status || '').toLowerCase();
            return s === 'entregue' || s === 'finalizado' || s === 'recusado';
        });

        renderizarHistorico(arquivoList);
        
        // Sincroniza filtros e contadores imediatamente após renderizar
        aplicarFiltrosArquivoHistorico();
        
    } catch (error) {
        console.error('Erro ao carregar Histórico:', error);
        innerContainer.innerHTML = '<p class="empty-state">❌ Erro ao carregar Histórico.</p>';
    }
}

function renderizarHistorico(lista, statusFiltro = 'Todos') {
    const container = document.getElementById('lista-historico-corpo');
    if (!container) return;

    // Atualizar Contadores
    const counter = document.getElementById('hist-total-count');
    const label = document.getElementById('hist-filtered-label');
    if (counter) counter.textContent = lista.length;
    if (label) label.textContent = statusFiltro === 'Entregue' ? 'Finalizados' : statusFiltro;

    if (lista.length === 0) {
        container.innerHTML = '<p class="empty-state">📭 Nenhum registro encontrado no histórico.</p>';
        return;
    }

    container.innerHTML = '';
    
    // Adiciona o cabeçalho de ações em massa se houver itens
    const bulkActions = document.createElement('div');
    bulkActions.className = 'bulk-actions-bar';
    bulkActions.style = 'margin-bottom: 15px; display: flex; gap: 10px; align-items: center;';
    bulkActions.innerHTML = `
        <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 0.9em;">
            <input type="checkbox" onchange="toggleSelecionarTodos('.history-select', this.checked)"> 
            Selecionar Todos
        </label>
        <button onclick="excluirOrcamentosSelecionados()" class="btn-danger" style="padding: 5px 12px; font-size: 0.85em;">🗑️ Excluir Selecionados</button>
    `;
    container.appendChild(bulkActions);

    lista.forEach(orcamento => {
        const item = document.createElement('div');
        const statusReal = orcamento.status || 'Pendente';
        const statusClass = statusReal.toLowerCase().replace(/\s+/g, '-');
        const dataFormatada = orcamento.data_criacao ? new Date(orcamento.data_criacao).toLocaleDateString('pt-BR') : '---';

        item.className = `historico-item item-historico dash-card-animate hover-lift`;
        
        // Atributos para filtragem rápida - Garantindo que o status seja o real
        item.setAttribute('data-item-status', statusReal);
        if (orcamento.data_criacao) {
            const d = new Date(orcamento.data_criacao);
            const mesStr = String(d.getMonth() + 1).padStart(2, '0');
            item.setAttribute('data-mes', mesStr);
        }

        item.innerHTML = `
            <div class="historico-main">
                <div style="display: flex; align-items: center; gap: 12px;">
                    <input type="checkbox" class="history-select" data-id="${orcamento.id}" style="width: 18px; height: 18px;">
                    <strong>${orcamento.numero_os || orcamento.numero_orcamento || `ID-${String(orcamento.id).substring(0, 5)}`}</strong>
                    <span class="data">${dataFormatada}</span>
                </div>
                <div class="historico-veiculo-info" style="margin-left: 30px;">
                    <strong>${orcamento.veiculo_placa || 'N/A'}</strong> - ${orcamento.veiculo_marca || ''} ${orcamento.veiculo_modelo || ''}
                </div>
                <span class="os-status-badge ${statusClass === 'entregue' || statusClass === 'finalizado' ? 'finalizado' : 'pecas'}" style="text-transform: capitalize;">
                    ${statusReal}
                </span>
            </div>
            <div class="historico-detalhes" style="margin-left: 30px;">
                <p>👤 Cliente: ${orcamento.nome_cliente || orcamento.cliente || 'Não informado'}</p>
                <p>💰 Valor Total: R$ ${parseFloat(orcamento.valor_total).toFixed(2)}</p>
            </div>
            <div class="historico-acoes">
                <button type="button" onclick="gerarPDF('${orcamento.id}')" class="btn-pdf">📄 PDF</button>
                <button type="button" onclick="enviarWhatsAppCliente('${orcamento.telefone_cliente || orcamento.cliente_telefone || ''}')" class="btn-whatsapp">📱 Cliente</button>
                <button type="button" onclick="enviarWhatsApp('${orcamento.id}')" class="btn-whatsapp">📱 Peças</button>
                <button type="button" onclick="excluirOrcamento('${orcamento.id}')" class="btn-excluir">🗑️ Excluir</button>
            </div>
        `;
        container.appendChild(item);
    });
}

// Carregar Ordens de Serviço (Aprovados e em execução)
async function carregarOrdensServico() {
    const container = document.getElementById('lista-os');
    if (!container) return;

    container.innerHTML = '<p class="empty-state">⏳ Carregando ordens de Serviço...</p>';

    try {
        const response = await apiFetch('/orcamentos');
        const orcamentos = await response.json();

        // Filtrar apenas o que é OS ativa
        const osList = orcamentos.filter(o =>
            ['Em Execução', 'Aguardando Peças', 'Finalizado'].includes(o.status)
        );

        renderizarOrdensServico(osList);
    } catch (error) {
        console.error('Erro ao carregar OS:', error);
        container.innerHTML = '<p class="empty-state">❌ Erro ao carregar ordens de Serviço.</p>';
    }
}

function renderizarOrdensServico(lista) {
    const container = document.getElementById('lista-os');
    if (!container) return;

    if (lista.length === 0) {
        container.innerHTML = '<p class="empty-state">📭 Nenhuma ordem de Serviço ativa no momento.</p>';
        return;
    }

    container.innerHTML = '';
    lista.forEach(os => {
        const card = document.createElement('div');
        const statusClean = os.status.replace(/\s+/g, '-').toLowerCase();
        const isFinalizado = os.status === 'Finalizado';
        
        card.className = `os-card status-${statusClean} dash-card-animate hover-lift`;
        
        const badgeClass = os.status === 'Aprovado' ? 'aprovado' :
            os.status === 'Em Execução' ? 'execucao' :
                os.status === 'Aguardando Peças' ? 'pecas' : 'finalizado';

        // Lógica de botões dinâmicos baseada no status
        let botoesAcao = '';
        
        if (isFinalizado) {
            // Se Finalizado: Retomar, Entregar e PDF (Nota Fiscal)
            botoesAcao = `
                <button onclick="mudarStatusOrcamento('${os.id}', 'Em Execução', true)" class="btn-os-status execucao" title="Retomar OS">🔄 <span>Retomar</span></button>
                <button onclick="gerarPDF('${os.id}')" class="btn-os-tool" title="Gerar Nota Fiscal/Recibo">📄 <span>Recibo</span></button>
                <button onclick="abrirModalPagamentoOS('${os.id}', '${os.numero_os || os.numero_orcamento}', ${os.valor_total})" class="btn-os-status entregue" style="flex: 2 !important;">🚗 <span>Entregar Veículo</span></button>
            `;
        } else {
            // Se em andamento: Status, Comparativo, Peças, Editar
            botoesAcao = `
                ${renderizarBotoesStatusOS(os)}
                <button type="button" onclick="abrirModalComparativo('${os.id}')" class="btn-os-tool tool-map" title="Mapa Comparativo de Fornecedores">📊 <span>Cotação</span></button>
                <button type="button" onclick="abrirModalPecasOS('${os.id}')" class="btn-os-tool tool-stock" title="Gerenciar Estoque de Peças">⚙️ <span>Peças</span></button>
                <button type="button" onclick="editarOrcamento('${os.id}')" class="btn-os-tool tool-edit" title="Editar Itens do Orçamento">✏️ <span>Editar</span></button>
            `;
        }

        card.innerHTML = `
            <div class="os-card-header">
                <div style="display: flex; flex-direction: column;">
                    <span class="os-number">${os.numero_os || os.numero_orcamento}</span>
                    <span class="os-date">${os.data_criacao ? new Date(os.data_criacao).toLocaleDateString('pt-BR') : ''}</span>
                </div>
                <span class="os-status-badge ${badgeClass}">${os.status}</span>
            </div>
            <div class="os-vehicle-info">
                <h3>${os.veiculo_marca || ''} ${os.veiculo_modelo || ''}</h3>
                <p>👤 ${os.cliente || os.nome_cliente || 'Cliente'}</p>
                <div class="os-plate">${os.veiculo_placa || '---'}</div>
            </div>
            <div class="os-actions">
                ${botoesAcao}
            </div>
        `;
        container.appendChild(card);
    });
}

async function abrirModalPecasOS(id) {
    const modal = document.getElementById('modal-pecas-os');
    const container = document.getElementById('lista-pecas-os-container');
    if (!modal || !container) return;

    modal.style.display = 'flex';
    container.innerHTML = '<p class="empty-state">⏳ Carregando peças...</p>';
    document.getElementById('pecas-os-id').value = id;

    try {
        const resp = await apiFetch(`/orcamento/${id}`);
        const os = await resp.json();
        
        document.getElementById('pecas-os-subtitle').textContent = `OS ${os.numero_os || os.numero_orcamento} - ${os.veiculo_modelo}`;

        if (!os.itens || os.itens.length === 0) {
            container.innerHTML = '<p class="empty-state">Nenhuma peça cadastrada nesta OS.</p>';
            return;
        }

        container.innerHTML = os.itens.map((item, idx) => {
            const isEstoque = !!item.estoque_id;
            const recebido = isEstoque ? true : !!item.recebido;
            const statusClass = recebido ? 'finalizado' : 'pecas';
            const statusLabel = recebido ? 'RECEBIDO' : 'PENDENTE';
            
            return `
            <div class="peca-os-row" style="display: flex; align-items: center; gap: 15px; background: rgba(255,255,255,0.03); padding: 12px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.05);">
                <input type="checkbox" class="peca-status-check" data-idx="${idx}" ${recebido ? 'checked' : ''} style="width: 22px; height: 22px; cursor: pointer;">
                <div style="flex: 1;">
                    <div style="font-weight: 600; color: white; display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
                        ${item.descricao}
                        ${item.fornecedor_escolhido ? `<span style="font-size: 0.7em; background: rgba(99,102,241,0.2); color: #818cf8; padding: 2px 8px; border-radius: 12px; border: 1px solid rgba(99,102,241,0.3);">📞 Comprar em: ${item.fornecedor_escolhido}</span>` : ''}
                        ${isEstoque ? `<span style="font-size: 0.75em; background: rgba(249,115,22,0.2); color: #f97316; padding: 2px 8px; border-radius: 12px; border: 1px solid rgba(249,115,22,0.3); font-weight: 800;">📦 EM ESTOQUE</span>` : ''}
                    </div>
                    <div style="font-size: 0.8em; color: var(--text-muted); margin-top: 4px;">${item.marca || 'Marca não inf.'} • Qtd: ${item.quantidade}</div>
                </div>
                <div style="font-size: 0.7em; padding: 4px 8px; border-radius: 4px; background: ${recebido ? 'rgba(16,185,129,0.1)' : 'rgba(249,115,22,0.1)'}; color: ${recebido ? '#10b981' : '#f97316'}; font-weight: 700;">
                    ${statusLabel}
                </div>
            </div>
            `;
        }).join('');

    } catch (e) {
        console.error(e);
        container.innerHTML = '<p class="empty-state">❌ Erro ao carregar peças.</p>';
    }
}

function fecharModalPecasOS() {
    const modal = document.getElementById('modal-pecas-os');
    if (modal) modal.style.display = 'none';
}

async function salvarStatusPecasOS() {
    const id = document.getElementById('pecas-os-id').value;
    const checks = document.querySelectorAll('.peca-status-check');
    
    try {
        const resp = await apiFetch(`/orcamento/${id}`);
        const os = await resp.json();
        
        checks.forEach(check => {
            const idx = check.dataset.idx;
            os.itens[idx].recebido = check.checked;
        });

        const updateResp = await apiFetch(`/orcamento/${id}`, {
            method: 'PUT',
            body: JSON.stringify({ itens: os.itens })
        });

        if (updateResp.ok) {
            mostrarToast('✅ Status das peças atualizado!', 'success');
            fecharModalPecasOS();
            carregarOrdensServico();
        } else {
            mostrarToast('Erro ao salvar status das peças.', 'error');
        }
    } catch (e) {
        console.error(e);
        mostrarToast('Erro na comunicação.', 'error');
    }
}

// =============================================
// MAPA COMPARATIVO DE FORNECEDORES
// =============================================

let dadosComparativoAtual = {
    itens: [],
    fornecedores: [
        { nome: 'Fornecedor A', precos: {} },
        { nome: 'Fornecedor B', precos: {} },
        { nome: 'Fornecedor C', precos: {} }
    ],
    escolhas: {} // itemIdx -> fornIdx
};

// =============================================
// 1. HUB COMPARATIVO
// =============================================
async function abrirModalComparativo(id) {
    const modalHub = document.getElementById('modal-comparativo-hub');
    if (!modalHub) return;
    
    modalHub.style.display = 'flex';
    document.getElementById('comparativo-os-id').value = id;
    
    // Reset state
    dadosComparativoAtual.fornecedores = [
        { nome: 'Fornecedor A', precos: {} },
        { nome: 'Fornecedor B', precos: {} },
        { nome: 'Fornecedor C', precos: {} }
    ];
    dadosComparativoAtual.escolhas = {};

    atualizarCardsHub();

    try {
        const resp = await apiFetch(`/orcamento/${id}`);
        const os = await resp.json();
        
        document.getElementById('comparativo-hub-subtitle').textContent = `OS ${os.numero_os || os.numero_orcamento} - ${os.veiculo_modelo}`;
        
        // MARCAÇÃO INTELIGENTE DE ESTOQUE:
        // Identificar itens que já temos em estoque (quantidade > 0)
        dadosComparativoAtual.itens = (os.itens || []).map(item => {
            let emEstoque = false;
            if (cacheEstoque) {
                const termo = item.descricao.toLowerCase().trim();
                emEstoque = cacheEstoque.some(e => 
                    (e.nome.toLowerCase().includes(termo) || termo.includes(e.nome.toLowerCase())) &&
                    (e.quantidade > 0)
                );
            }
            return { ...item, inStock: emEstoque };
        });

        const emEstoqueCount = dadosComparativoAtual.itens.filter(i => i.inStock).length;
        if (emEstoqueCount > 0) {
            mostrarToast(`📦 Identificamos ${emEstoqueCount} itens já disponíveis no seu estoque!`, 'info');
        }
        
    } catch (e) {
        console.error(e);
        mostrarToast('Erro ao carregar dados da OS', 'error');
    }
}

function fecharModalComparativoHub() {
    document.getElementById('modal-comparativo-hub').style.display = 'none';
}

function atualizarCardsHub() {
    dadosComparativoAtual.fornecedores.forEach((forn, idx) => {
        document.getElementById(`nome-card-forn-${idx}`).textContent = forn.nome;
        const temPreco = Object.keys(forn.precos).length > 0;
        const statusSpan = document.getElementById(`status-forn-${idx}`);
        const card = document.getElementById(`card-forn-${idx}`);
        
        if (temPreco) {
            statusSpan.textContent = '✅ Preenchido';
            statusSpan.style.background = 'rgba(16,185,129,0.1)';
            statusSpan.style.color = '#10b981';
            card.style.borderColor = '#10b981';
        } else {
            statusSpan.textContent = 'Pendente';
            statusSpan.style.background = 'rgba(255,255,255,0.1)';
            statusSpan.style.color = 'var(--text-secondary)';
            card.style.borderColor = 'rgba(255,255,255,0.1)';
        }
    });
}

// =============================================
// 2. MODAL FORNECEDOR INPUT
// =============================================
function abrirModalFornecedorInput(idx) {
    document.getElementById('modal-comparativo-input').style.display = 'flex';
    document.getElementById('input-forn-idx').value = idx;
    
    const forn = dadosComparativoAtual.fornecedores[idx];
    document.getElementById('input-forn-nome').value = forn.nome.startsWith('Fornecedor') ? '' : forn.nome;
    document.getElementById('input-forn-title').textContent = `Preencher Fornecedor ${['A', 'B', 'C'][idx]}`;
    
    // Clear IA text
    document.getElementById('paste-area-ia').value = '';
    document.getElementById('ocr-preview').style.display = 'none';
    document.getElementById('image-upload-ia').value = '';
    
    renderizarTabelaFornecedorInput(idx);
}

function fecharModalFornecedorInput() {
    document.getElementById('modal-comparativo-input').style.display = 'none';
}

function renderizarTabelaFornecedorInput(fornIdx) {
    const corpo = document.getElementById('corpo-tabela-fornecedor-input');
    if(!corpo) return;

    let html = '';
    let total = 0;
    
    const forn = dadosComparativoAtual.fornecedores[fornIdx];

    dadosComparativoAtual.itens.forEach((item, idx) => {
        const p = parseFloat(forn.precos[idx] || 0);
        if (!item.inStock) {
            total += p * (item.quantidade || 1);
        }

        html += `
            <tr style="border-bottom: 1px solid rgba(255,255,255,0.05); ${item.inStock ? 'opacity: 0.6;' : ''}">
                <td style="padding: 12px; font-size: 0.9em;">
                    <div style="font-weight: 600; display: flex; align-items: center; gap: 8px;">
                        ${item.descricao}
                        ${item.inStock ? '<span style="font-size: 0.7em; background: rgba(249,115,22,0.2); color: #f97316; padding: 2px 8px; border-radius: 12px; border: 1px solid rgba(249,115,22,0.3); font-weight: 800;">📦 NO ESTOQUE</span>' : ''}
                    </div>
                </td>
                <td style="padding: 12px; text-align: center;">${item.quantidade}</td>
                <td style="padding: 12px; text-align: right;">
                    ${item.inStock ? 
                        '<span style="font-size: 0.85em; color: var(--text-muted); font-weight: 600;">Utilizar Estoque</span>' : 
                        `<input type="number" step="0.01" value="${p > 0 ? p.toFixed(2) : ''}" 
                            onchange="atualizarPrecoFornInput(${fornIdx}, ${idx}, this.value)"
                            style="width: 100%; max-width: 100px; background: rgba(0,0,0,0.3); border: 1px solid rgba(255,255,255,0.2); color: white; border-radius: 6px; padding: 8px; text-align: right; font-size: 1.1em;">`
                    }
                </td>
            </tr>
        `;
    });
    
    corpo.innerHTML = html;
    document.getElementById('total-fornecedor-input').textContent = `R$ ${total.toFixed(2)}`;
}

function atualizarPrecoFornInput(fornIdx, itemIdx, valor) {
    dadosComparativoAtual.fornecedores[fornIdx].precos[itemIdx] = parseFloat(valor) || 0;
    renderizarTabelaFornecedorInput(fornIdx);
}

function salvarFornecedorInput() {
    const idxVal = document.getElementById('input-forn-idx').value;
    const idx = parseInt(idxVal);
    
    if (isNaN(idx)) {
        console.error('❌ [SALVAR-FORN] idx é NaN!', idxVal);
        return fecharModalFornecedorInput();
    }
    const nomeInput = document.getElementById('input-forn-nome').value.trim();
    
    if (nomeInput) {
        dadosComparativoAtual.fornecedores[idx].nome = nomeInput;
    } else {
        dadosComparativoAtual.fornecedores[idx].nome = `Fornecedor ${['A', 'B', 'C'][idx]}`;
    }
    
    atualizarCardsHub();
    fecharModalFornecedorInput();
    mostrarToast('✅ Valores salvos no fornecedor!', 'success');
}

// =============================================
// 3. IA EXTRAÇÃO E OCR
// =============================================
async function processarFotoFornecedor(input) {
    const file = input.files[0];
    if (!file) return;

    const loader = document.getElementById('ocr-loader');
    const preview = document.getElementById('ocr-preview');
    const pasteArea = document.getElementById('paste-area-ia');

    loader.style.display = 'flex';
    preview.src = URL.createObjectURL(file);
    preview.style.display = 'block';

    try {
        console.log('📸 [OCR] Iniciando leitura da imagem...');
        const { data: { text } } = await Tesseract.recognize(file, 'por', {
            logger: m => {
                if(m.status === 'recognizing text') {
                    const prog = Math.round(m.progress * 100);
                    loader.querySelector('p').textContent = `Lendo foto: ${prog}%`;
                }
            },
            preserve_interword_spaces: '1'
        });
        
        pasteArea.value = limparTextoOCR(text);
        mostrarToast('✅ Texto extraído da foto com sucesso!', 'success');
        loader.querySelector('p').textContent = 'Processando IA...';
    } catch (e) {
        console.error('❌ [OCR] Erro:', e);
        mostrarToast('Erro ao ler a foto. Verifique a qualidade da imagem.', 'error');
    } finally {
        loader.style.display = 'none';
    }
}

async function importarPrecosIAAtual(e) {
    const texto = document.getElementById('paste-area-ia').value;
    if (!texto.trim()) return mostrarToast('Cole o texto ou anexe uma foto primeiro!', 'warning');

    const fornIdxVal = document.getElementById('input-forn-idx').value;
    const fornIdx = parseInt(fornIdxVal);
    
    if (isNaN(fornIdx)) {
        console.error('❌ [IA-IMPORT] fornIdx é NaN!', fornIdxVal);
        return mostrarToast('Erro interno: Fornecedor não identificado.', 'error');
    }

    // Tenta pegar o botão de várias formas para garantir o feedback visual
    const btn = e ? e.target : (event ? event.target : null);
    const originalText = btn.textContent;

    try {
        btn.textContent = '⌛ Processando...';
        btn.disabled = true;
        document.getElementById('ocr-loader').style.display = 'flex';

        if (!dadosComparativoAtual.itens || dadosComparativoAtual.itens.length === 0) {
            console.error('❌ [IA-IMPORT] Lista de itens está vazia!');
            return mostrarToast('A OS não possui itens para comparar.', 'warning');
        }

        const resp = await apiFetch('/ia/parse-budget', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                texto: texto,
                itens: dadosComparativoAtual.itens
            })
        });

        if (!resp.ok) {
            const errorData = await resp.json().catch(() => ({}));
            console.error('❌ [IA-IMPORT] Erro no servidor:', resp.status, errorData);
            const msg = errorData.detalhes ? `${errorData.erro}: ${errorData.detalhes}` : (errorData.erro || `Erro ${resp.status} no servidor.`);
            throw new Error(msg);
        }

        const data = await resp.json();
        console.log("📥 IA OCR: Resposta recebida:", data);

        if (data && data.precos && Array.isArray(data.precos)) {
            let importados = 0;
            dadosComparativoAtual.itens.forEach((item, idx) => {
                const valor = data.precos[idx];
                if (valor && valor > 0) {
                    dadosComparativoAtual.fornecedores[fornIdx].precos[idx] = valor;
                    importados++;
                }
            });
            
            if (importados > 0) {
                mostrarToast(`✅ ${importados} preços importados via IA! Confira a tabela ao lado.`, 'success');
                renderizarTabelaFornecedorInput(fornIdx);
                // Opcional: Limpar textarea se desejar
                // document.getElementById('paste-area-ia').value = '';
            } else {
                mostrarToast('Não foi possível casar os itens da foto com os da OS.', 'warning');
            }
        } else {
            mostrarToast('Nenhum preço identificado no texto/foto.', 'warning');
        }
    } catch (e) {
        console.error('Erro na importação IA:', e);
        mostrarToast('Erro ao processar dados com IA.', 'error');
    } finally {
        btn.textContent = originalText;
        btn.disabled = false;
        document.getElementById('ocr-loader').style.display = 'none';
    }
}

// =============================================
// 4. MATRIZ DE DECISÃO (CARRINHO FINAL)
// =============================================
function abrirModalComparativoMatriz() {
    document.getElementById('modal-comparativo-matriz').style.display = 'flex';
    
    // Atualiza nomes no cabecalho
    for(let i=0; i<3; i++) {
        document.getElementById(`th-matriz-forn-${i}`).textContent = dadosComparativoAtual.fornecedores[i].nome;
    }
    
    // Auto-selecionar o menor preco se ainda nao foi escolhido
    if(Object.keys(dadosComparativoAtual.escolhas).length === 0) {
        dadosComparativoAtual.itens.forEach((_, itemIdx) => {
            let menorPreco = Infinity;
            let fornEscolhido = -1;
            for(let f=0; f<3; f++) {
                const p = parseFloat(dadosComparativoAtual.fornecedores[f].precos[itemIdx] || 0);
                if(p > 0 && p < menorPreco) {
                    menorPreco = p;
                    fornEscolhido = f;
                }
            }
            if(fornEscolhido !== -1) {
                dadosComparativoAtual.escolhas[itemIdx] = fornEscolhido;
            }
        });
    }

    renderizarMatriz();
}

function fecharModalComparativoMatriz() {
    document.getElementById('modal-comparativo-matriz').style.display = 'none';
}

function renderizarMatriz() {
    const corpo = document.getElementById('corpo-tabela-matriz');
    if(!corpo) return;
    
    let html = '';
    let custoTotalSelecionado = 0;

    dadosComparativoAtual.itens.forEach((item, itemIdx) => {
        const escolhaFornIdx = dadosComparativoAtual.escolhas[itemIdx];
        let subtotalSelecionado = 0;
        
        let colsForn = '';
        for(let f=0; f<3; f++) {
            const preco = parseFloat(dadosComparativoAtual.fornecedores[f].precos[itemIdx] || 0);
            const isChecked = escolhaFornIdx === f;
            
            if(isChecked && preco > 0) {
                subtotalSelecionado = preco * (item.quantidade || 1);
            }
            
            const badgeClass = isChecked ? 'rgba(16,185,129,0.1)' : 'transparent';
            const textClass = isChecked ? 'var(--success)' : (preco > 0 ? 'white' : 'var(--text-muted)');
            
            colsForn += `
                <td style="padding: 12px; text-align: center; border-bottom: 1px solid rgba(255,255,255,0.05); background: ${badgeClass}; transition: all 0.2s;">
                    ${preco > 0 ? `
                        <label style="cursor: pointer; display: flex; flex-direction: column; align-items: center; gap: 8px; width: 100%; height: 100%; justify-content: center;">
                            <span style="font-size: 1.1em; color: ${textClass}; font-weight: ${isChecked ? '800' : '500'};">R$ ${preco.toFixed(2)}</span>
                            <input type="radio" name="escolha_item_${itemIdx}" value="${f}" ${isChecked ? 'checked' : ''} onchange="selecionarFornecedorMatriz(${itemIdx}, ${f})" style="accent-color: #10b981; transform: scale(1.4); cursor: pointer;">
                        </label>
                    ` : '<span style="color: var(--text-muted);">-</span>'}
                </td>
            `;
        }
        
        custoTotalSelecionado += subtotalSelecionado;

        html += `
            <tr class="hover-lift">
                <td style="padding: 15px; border-bottom: 1px solid rgba(255,255,255,0.05);">
                    <div style="font-weight: 600; font-size: 1.05em;">${item.descricao}</div>
                    ${escolhaFornIdx !== undefined && escolhaFornIdx !== -1 ? `<div style="font-size: 0.8em; color: var(--success); margin-top: 5px; font-weight: bold;">✅ Comprar no: ${dadosComparativoAtual.fornecedores[escolhaFornIdx].nome}</div>` : '<div style="font-size: 0.8em; color: var(--text-muted); margin-top: 5px;">Aguardando seleção...</div>'}
                </td>
                <td style="padding: 15px; text-align: center; border-bottom: 1px solid rgba(255,255,255,0.05); font-weight: bold;">${item.quantidade}</td>
                ${colsForn}
                <td style="padding: 15px; text-align: right; border-bottom: 1px solid rgba(255,255,255,0.05); color: var(--success); font-weight: 800; font-size: 1.2em; background: rgba(16,185,129,0.05);">
                    R$ ${subtotalSelecionado.toFixed(2)}
                </td>
            </tr>
        `;
    });

    corpo.innerHTML = html;
    document.getElementById('total-matriz-selecionado').textContent = `R$ ${custoTotalSelecionado.toFixed(2)}`;
}

function selecionarFornecedorMatriz(itemIdx, fornIdx) {
    dadosComparativoAtual.escolhas[itemIdx] = fornIdx;
    renderizarMatriz();
}

async function finalizarPedidoPecas() {
    const osId = document.getElementById('comparativo-os-id').value;
    
    try {
        const resp = await apiFetch(`/orcamento/${osId}`);
        const os = await resp.json();
        
        let mudou = false;
        os.itens.forEach((item, idx) => {
            const escolhaIdx = dadosComparativoAtual.escolhas[idx];
            if(escolhaIdx !== undefined && escolhaIdx !== -1) {
                const fornSelecionado = dadosComparativoAtual.fornecedores[escolhaIdx];
                const precoForn = fornSelecionado.precos[idx];
                item.fornecedor_escolhido = fornSelecionado.nome;
                item.custo_unitario = precoForn; // Atualiza custo real

                // CONTRIBUIR PARA A REDE V8PRO (PREÇO REAL DE FORNECEDOR - QUALIDADE ELITE)
                const vInfoForn = (os.marca || "") + " " + (os.modelo || "");
                apiFetch(`/contribuir-preco?q=${encodeURIComponent(item.nome)}&veiculo=${encodeURIComponent(vInfoForn)}&preco=${precoForn}&divisor=1`, { method: 'POST' })
                    .catch(e => console.error("Erro na contribuição Fornecedor:", e));

                mudou = true;
            }
        });
        
        if (mudou) {
            await apiFetch(`/orcamento/${osId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ itens: os.itens })
            });
        }
        
        mostrarToast('✅ Pedido de peças gerado com sucesso! Verifique a aba de Gestão de Peças.', 'success');
        fecharModalComparativoMatriz();
        fecharModalComparativoHub();
        // Não é necessário carregar toda a tela, mas garante sincronia
        if (typeof carregarOrdensServico === 'function') carregarOrdensServico();
        
    } catch (e) {
        console.error(e);
        mostrarToast('Erro ao salvar pedido de peças.', 'error');
    }
}

function renderizarBotoesStatusOS(os) {
    if (os.status === 'Em Execução') {
        return `
            <button type="button" onclick="mudarStatusOrcamento('${os.id}', 'Aguardando Peças', true)" class="btn-os-status pecas">📦 <span>Peças</span></button>
            <button type="button" onclick="mudarStatusOrcamento('${os.id}', 'Finalizado', true)" class="btn-os-status finalizado">✅ <span>Finalizar</span></button>
        `;
    } else if (os.status === 'Aguardando Peças') {
        return `
            <button type="button" onclick="mudarStatusOrcamento('${os.id}', 'Em Execução', true)" class="btn-os-status execucao">🔧 <span>Retomar</span></button>
            <button type="button" onclick="mudarStatusOrcamento('${os.id}', 'Finalizado', true)" class="btn-os-status finalizado">✅ <span>Finalizar</span></button>
        `;
    }
    return '';
}

async function mudarStatusOrcamento(id, novoStatus, isOS = false) {
    console.log(`📡 [HTTP] PATCH Status -> ID: ${id}, Novo: ${novoStatus}`);

    try {
        const response = await apiFetch(`/orcamento/${id}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: novoStatus })
        });

        // Tentar ler como JSON primeiro
        const textResponse = await response.text();
        let data;
        try {
            data = JSON.parse(textResponse);
        } catch (e) {
            console.error('❌ Erro ao converter resposta para JSON. Recebido:', textResponse);
            throw new Error('Servidor retornou uma resposta inválida (HTML). Verifique o console do backend.');
        }

        if (response.ok) {
            // Task 4: Limpa o carrinho silenciosamente SEM mudar de aba (navegar=false)
            resetarModoCriacao(false, false); 
            
            // SE FOR FINALIZADO OU ENTREGUE, ATUALIZA O ESTOQUE LOCAL
            if (novoStatus === 'Finalizado' || novoStatus === 'Entregue') {
                console.log('🔄 [ESTOQUE] Sincronizando estoque após finalização...');
                setTimeout(() => carregarEstoque(), 300); // Margem para o banco persistir
            }

            if (isOS) {
                carregarOrdensServico();
                // Se voltou para Pendente (ex: erro humano), atualiza o Histórico também
                if (novoStatus === 'Pendente') {
                    carregarHistorico();
                    mostrarToast('↩️ Ordem de Serviço retornada para a aba de Orçamentos.');
                } else if (novoStatus === 'Entregue') {
                    carregarAbaHistorico();
                    mostrarToast('🚗 Veículo entregue e arquivado no Histórico!');
                }
            } else {
                carregarHistorico();
                if (novoStatus === 'Em Execução') {
                    carregarOrdensServico(); // Sincroniza OS
                    mostrarToast('🚀 Ordem de Serviço iniciada! Acompanhe na aba "Ordem Serviço".');
                } else if (novoStatus === 'Recusado') {
                    carregarAbaHistorico();
                    mostrarToast('📁 Orçamento marcado como Recusado e movido para o Histórico.');
                } else if (novoStatus === 'Pendente') {
                    mostrarToast('✅ Status atualizado para Pendente.');
                }
            }
        } else {
        }
    } catch (error) {
        console.error('Erro ao mudar status:', error);
        mostrarToast('❌ Erro de conexão.');
    }
}

// ===== SISTEMA DE OrçamentoS =====
let itensOrcamento = [];



// Criar ou Atualizar Orçamento
async function criarOrcamento() {
    if (!veiculoSelecionado) {
        mostrarToast('Busque um veículo pelo campo de placa acima antes de gerar o Orçamento!');
        return;
    }

    if (carrinhoItems.length === 0) {
        mostrarToast('Adicione pelo menos um Serviço ao carrinho!');
        return;
    }

    const descricao = document.getElementById('descricao-orcamento').value.trim();
    const nomeCliente = document.getElementById('cliente-nome').value.trim();
    const telefoneCliente = document.getElementById('cliente-telefone').value.trim();

    // Coletar dados do carrinho
    const itensData = [];
    let total = 0;

    carrinhoItems.forEach(item => {
        const valorTotal = item.quantidade * item.precoUnit;
        itensData.push({
            descricao: item.nome,
            quantidade: item.quantidade,
            valor_unitario: item.precoUnit,
            valor_total: valorTotal,
            estoque_id: item.estoque_id || null,
            marca: item.marca || ''
        });
        total += valorTotal;
    });

    if (itensData.length === 0) {
        mostrarToast('Preencha o valor (R$) de pelo menos um item no carrinho antes de gerar!');
        return;
    }

    // Criar objeto do Orçamento (Estrutura Plana para o Servidor)
    const orcamento = {
        veiculo_placa: veiculoSelecionado.placa || '',
        veiculo_marca: veiculoSelecionado.marca || '',
        veiculo_modelo: veiculoSelecionado.modelo || '',
        veiculo_ano: veiculoSelecionado.ano || '',
        veiculo_motor: veiculoSelecionado.motor || '',
        veiculo_cor: veiculoSelecionado.cor || '',
        veiculo_cidade: veiculoSelecionado.cidade || '',
        veiculo_estado: veiculoSelecionado.estado || '',
        descricao: descricao,
        itens: itensData.map(i => ({
            descricao: i.descricao,
            quantidade: i.quantidade,
            valor_unitario: i.valor_unitario,
            valor_total: i.valor_total,
            estoque_id: i.estoque_id || null,
            marca: i.marca // ADICIONADO: Persistência da marca
        })),
        nome_cliente: nomeCliente,
        telefone_cliente: telefoneCliente,
        valor_total: total
    };

    const method = orcamentoIdEmEdicao ? 'PUT' : 'POST';
    const endpoint = orcamentoIdEmEdicao ? `/orcamento/${orcamentoIdEmEdicao}` : `/orcamento`;

    // Enviar para o servidor
    apiFetch(endpoint, {
        method: method,
        body: JSON.stringify(orcamento)
    })
        .then(async response => {
            const data = await response.json().catch(() => null);
            if (!response.ok) {
                const errorMsg = (data && data.erro) ? data.erro : `Erro ${response.status}: ${response.statusText}`;
                throw new Error(errorMsg);
            }
            return data;
        })
        .then(data => {
            const msg = orcamentoIdEmEdicao ? '✅ Orçamento atualizado com sucesso!' : '✅ Orçamento criado com sucesso! Número: ' + data.numero_orcamento;
            mostrarToast(msg);

            // Limpar formulário e resetar estado
            orcamentoIdEmEdicao = null;
            limparFormularioOrcamento();
            document.querySelectorAll('.btn-gerar').forEach(btn => btn.textContent = '📄 Gerar Orçamento');

            const titulo = document.getElementById('orcamento-titulo');
            if (titulo) titulo.textContent = 'Criar Orçamento';

            const btnNovo = document.getElementById('btn-novo-orcamento');
            if (btnNovo) btnNovo.style.display = 'none';

            // IR PARA A ABA DE OrçamentoS (Histórico) PARA VER O RESULTADO
            const tabHistorico = document.querySelector('.nav-btn[data-tab="historico"]');
            if (tabHistorico) {
                tabHistorico.click();
            } else {
                carregarHistorico();
            }

            fecharCarrinho();
        })
        .catch(error => {
            console.error('❌ Erro no Orçamento:', error);
            mostrarToast('Erro ao processar Orçamento:\n' + error.message);
        });
}

// Limpar formulário de Orçamento
function limparFormularioOrcamento() {
    // Limpar observacoes
    const obs = document.getElementById('descricao-orcamento');
    if (obs) obs.value = '';

    // Limpar carrinho
    carrinhoItems = [];
    renderizarCarrinho();

    // Limpar placa buscada
    const placaBusca = document.getElementById('placa-orcamento-busca');
    if (placaBusca) placaBusca.value = '';

    // Esconder bloco verde do veiculo
    const selDiv = document.getElementById('veiculo-selecionado');
    if (selDiv) selDiv.style.display = 'none';

    // Limpar cliente
    const cNome = document.getElementById('cliente-nome');
    if (cNome) cNome.value = '';
    const cTel = document.getElementById('cliente-telefone');
    if (cTel) cTel.value = '';

    // E resetar texto do botão caso estivesse em modo edição
    document.querySelectorAll('.btn-gerar').forEach(btn => btn.textContent = '📄 Gerar Orçamento');

    // ATUALIZAR CATÁLOGO (Tarefa 1: limpar destaques visuais)
    renderizarCatalogo();
}

// EDITAR Orçamento
async function editarOrcamento(id) {
    try {
        // RESETAR TUDO ANTES DE CARREGAR (Evita misturar itens 'nada a ver')
        resetarModoCriacao(false);

        const response = await apiFetch(`/orcamento/${id}`);
        const data = await response.json();

        if (data.erro) {
            mostrarToast('Erro ao carregar Orçamento para edição: ' + data.erro);
            return;
        }

        // 1. Mudar para a aba de Orçamento
        const navBtn = document.querySelector('.nav-btn[data-tab="orcamento"]');
        if (navBtn) navBtn.click();

        // 2. Preencher Veículo (Usar propriedades diretas do banco orcamentos)
        preencherVeiculoNoOrcamento({
            placa: data.veiculo_placa || '',
            marca: data.veiculo_marca || '',
            modelo: data.veiculo_modelo || '',
            ano: data.veiculo_ano || '',
            motor: data.veiculo_motor || '',
            cor: data.veiculo_cor || '',
            cidade: data.veiculo_cidade || '',
            estado: data.veiculo_estado || ''
        });

        // 3. Preencher Cliente
        document.getElementById('cliente-nome').value = data.nome_cliente || '';
        document.getElementById('cliente-telefone').value = data.telefone_cliente || '';

        // 4. Preencher Observações
        document.getElementById('descricao-orcamento').value = data.descricao || '';

        // 5. Preencher Carrinho
        carrinhoItems = data.itens.map(item => ({
            nome: item.descricao,
            quantidade: item.quantidade,
            precoUnit: item.valor_unitario,
            marca: item.marca || '',
            estoque_id: item.estoque_id || null
        }));
        renderizarCarrinho();

        // Limpar filtros do catálogo para mostrar todas as peças (Task 2)
        const buscaCat = document.getElementById('busca-catalogo');
        if (buscaCat) buscaCat.value = '';
        renderizarCatalogo();

        // 6. Definir modo edição
        orcamentoIdEmEdicao = id;
        document.querySelectorAll('.btn-gerar').forEach(btn => btn.textContent = '💾 Atualizar Orçamento');

        const titulo = document.getElementById('orcamento-titulo');
        if (titulo) titulo.textContent = 'Editando Orçamento ' + (data.numero_orcamento || id);

        const btnNovo = document.getElementById('btn-novo-orcamento');
        if (btnNovo) btnNovo.style.display = 'block';

        mostrarToast('Orçamento carregado para edição. Faça as alterações e clique em Atualizar.');


    } catch (error) {
        console.error('Erro:', error);
        mostrarToast('Erro ao conectar com o servidor.');
    }
}

function enviarWhatsAppCliente(telefone) {
    if (!telefone) {
        mostrarToast('Este cliente não possui telefone cadastrado.');
        return;
    }
    // Remover caracteres não numéricos
    const num = telefone.replace(/\D/g, '');
    if (num.length < 10) {
        mostrarToast('O número cadastrado parece inválido para WhatsApp.');
        return;
    }
    window.open(`https://wa.me/${num.startsWith('55') ? num : '55' + num}`, '_blank');
}


// ===== Gestão DE OrçamentoS =====

// Excluir Orçamento
async function excluirOrcamento(id) {
    if (!veiculoSelecionado && !orcamentoIdEmEdicao) {
        // Pequena correção lógica para garantir contexto se necessário
    }

    if (!confirm('Tem certeza que deseja excluir este Orçamento? Esta ação não pode ser desfeita.')) {
        return;
    }

    apiFetch(`/orcamento/${id}`, {
        method: 'DELETE'
    })
        .then(response => response.json())
        .then(data => {
            if (data.erro) {
                mostrarToast('Erro ao excluir Orçamento: ' + data.erro);
            } else {
                mostrarToast('Orçamento excluído com sucesso!');
                resetarModoCriacao(false); // Task 4: Limpa carrinho silenciosamente
                carregarHistorico(); // Recarregar lista
            }
        })
        .catch(error => {
            console.error('Erro:', error);
            mostrarToast('Erro ao excluir Orçamento: ' + error.message);
        });
}

// ===== CENTRAL DE NOTIFICAÇÕES (V8PRO INTELLIGENCE) =====
async function carregarNotificacoes() {
    const container = document.getElementById('container-notificacoes');
    if (!container) return;

    try {
        const response = await apiFetch('/notificacoes');
        let notificacoes = await response.json();
        
        // INTEGRAÇÃO: Gerar alertas de troca de óleo (fidelização) localmente
        const alertasOleo = await gerarAlertasTrocaOleo();
        notificacoes = [...alertasOleo, ...notificacoes];

        // Atualiza Badge
        const badge = document.getElementById('badge-notificacoes');
        if (badge) {
            badge.textContent = notificacoes.length;
            badge.style.display = notificacoes.length > 0 ? 'block' : 'none';
        }

        if (notificacoes.length === 0) {
            container.innerHTML = '<p class="empty-state">✅ Tudo em dia! Nenhuma notificação pendente.</p>';
            return;
        }

        container.innerHTML = '';
        notificacoes.forEach(notif => {
            const item = document.createElement('div');
            const isPinned = !!notif.is_pinned; 
            
            item.className = `notificacao-card ${notif.nvel || 'info'} dash-card-animate`;
            item.style.borderLeft = `5px solid var(--${notif.nvel === 'danger' ? 'error' : (notif.nvel === 'warning' ? 'accent' : 'success')})`;
            
            // Verifica se é um alerta de fidelização para colocar o botão do Zap
            const isFidelizacao = notif.tipo === 'troca_oleo';
            
            item.innerHTML = `
                <div class="notif-content">
                    <div class="notif-header">
                        <span class="notif-badge ${notif.nvel || 'info'}">${(notif.tipo || 'ALERTA').replace('_', ' ')}</span>
                        ${!isFidelizacao ? `
                        <button type="button" onclick="event.stopPropagation(); togglePinNotificacao(this, '${notif.ref_id}', ${isPinned})" 
                             class="btn-pin ${isPinned ? 'pinned' : ''}">
                             ${isPinned ? '📌 Fixado' : '📍 Fixar'}
                        </button>` : ''}
                    </div>
                    <h3 class="notif-title">${notif.titulo}</h3>
                    <p class="notif-msg">${notif.mensagem}</p>
                    
                    <div class="notif-actions">
                        ${isFidelizacao ? `
                            <div style="display: flex; gap: 8px; flex-direction: column; width: 100%;">
                                <button onclick="enviarZapFidelizacao('${notif.cliente_nome}', '${notif.cliente_tel}', '${notif.veiculo}')" 
                                        class="btn-whatsapp-notif" 
                                        style="background: #25d366; color: white; border: none; padding: 10px; border-radius: 8px; width: 100%; font-weight: 700; cursor: pointer; display: flex; align-items: center; justify-content: center; gap: 8px;">
                                    <img src="https://cdn-icons-png.flaticon.com/512/124/124034.png" width="18" style="filter: brightness(0) invert(1);"> 
                                    Enviar WhatsApp
                                </button>
                                <button onclick="resolverAlertaOleo('${notif.ref_id}')" 
                                        style="background: rgba(255,255,255,0.05); color: var(--text-muted); border: 1px solid rgba(255,255,255,0.1); padding: 8px; border-radius: 8px; width: 100%; font-size: 0.85em; cursor: pointer;">
                                    ✅ Já Notifiquei / Resolver
                                </button>
                            </div>
                        ` : `
                            <div style="position: relative; width: 100%;">
                                <span style="position: absolute; left: 12px; top: 50%; transform: translateY(-50%); font-size: 1em; pointer-events: none;">⏰</span>
                                <select onchange="event.stopPropagation(); if(this.value !== '0') snoozeNotificacao('${notif.ref_id}', parseInt(this.value))" 
                                        class="notif-select">
                                    <option value="0" selected disabled>Adiar alerta para...</option>
                                    <option value="1">1 hora</option>
                                    <option value="3">3 horas</option>
                                    <option value="8">8 horas</option>
                                    <option value="24">1 dia</option>
                                    <option value="72">3 dias</option>
                                </select>
                            </div>
                        `}
                    </div>
                </div>
            `;
            container.appendChild(item);
        });
    } catch (err) {
        console.error('Erro ao carregar notificações:', err);
    }
}

async function gerarAlertasTrocaOleo() {
    try {
        const resp = await apiFetch('/orcamentos');
        const orcamentos = await resp.json();
        
        // Normalizar HOJE (zerar horas para comparar apenas datas)
        const hoje = new Date();
        hoje.setHours(0, 0, 0, 0);

        // Definir LIMITE (hoje + 3 dias)
        const limite = new Date(hoje);
        limite.setDate(hoje.getDate() + 3);
        limite.setHours(23, 59, 59, 999);

        // Definir ATRASO MÁXIMO (15 dias atrás)
        const atrasoMaximo = new Date(hoje);
        atrasoMaximo.setDate(hoje.getDate() - 15);

        const alertas = [];
        const resolvidos = JSON.parse(localStorage.getItem('v8pro_alertas_oleo_resolvidos') || '[]');

        orcamentos.forEach(os => {
            // BUSCA AGRESSIVA: Varre absolutamente todos os campos de data possíveis
            const dataRaw = os.data_proxima_troca || os.retorno_data || os.proxima_troca || os.data_retorno || os.data_entrega || os.data_proxima; 
            
            // LOG DE DIAGNÓSTICO PARA A OS 007
            const numOS = String(os.numero_os || os.numero_orcamento || os.id || '');
            if (numOS.includes('007')) {
                console.log("🔍 [DIAGNOSTICO OS 007] Encontrada!", { os, dataRaw });
            }

            if (dataRaw) {
                const refId = `oleo-${os.id}`;
                
                // Normalização total
                let dataTroca = null;
                const dateStr = String(dataRaw).split('T')[0];
                const p = dateStr.includes('-') ? dateStr.split('-') : dateStr.split('/');
                
                if (p.length === 3) {
                    if (p[0].length === 4) dataTroca = new Date(p[0], p[1]-1, p[2], 12, 0, 0);
                    else dataTroca = new Date(p[2], p[1]-1, p[0], 12, 0, 0);
                } else {
                    dataTroca = new Date(dataRaw);
                }

                if (!dataTroca || isNaN(dataTroca.getTime())) return;
                dataTroca.setHours(0, 0, 0, 0);

                // SE FOR A 007 OU FOR PARA HOJE, FORÇAMOS A EXIBIÇÃO SEM FILTROS
                const ehHoje = dataTroca.toDateString() === hoje.toDateString();
                const eh007 = numOS.includes('007');

                if ((ehHoje || eh007) || (dataTroca <= limite && dataTroca >= atrasoMaximo)) {
                    // Ignora 'resolvidos' se for a OS 007 específica para teste
                    if (resolvidos.includes(refId) && !eh007) return;

                    alertas.push({
                        tipo: 'troca_oleo',
                        titulo: `🛢️ FIDELIZAÇÃO: ${os.nome_cliente || 'Cliente'}`,
                        mensagem: `Troca de óleo detectada para ${dataTroca.toLocaleDateString()}. <br><b>OS:</b> ${numOS} | <b>Veículo:</b> ${os.veiculo_modelo || 'N/A'}`,
                        nvel: 'warning',
                        cliente_nome: os.nome_cliente,
                        cliente_tel: os.telefone_cliente,
                        veiculo: os.veiculo_modelo,
                        ref_id: refId
                    });
                }
            }
        });
        return alertas;
    } catch (e) {
        console.error('Erro ao gerar alertas de óleo:', e);
        return [];
    }
}

function resolverAlertaOleo(refId) {
    const resolvidos = JSON.parse(localStorage.getItem('v8pro_alertas_oleo_resolvidos') || '[]');
    if (!resolvidos.includes(refId)) {
        resolvidos.push(refId);
        localStorage.setItem('v8pro_alertas_oleo_resolvidos', JSON.stringify(resolvidos));
    }
    mostrarToast('✅ Alerta marcado como resolvido!', 'success');
    carregarNotificacoes();
}

function enviarZapFidelizacao(nome, telefone, veiculo) {
    if (!telefone) {
        mostrarToast('⚠️ Cliente sem telefone cadastrado!', 'error');
        return;
    }

    const oficina = (typeof workshopConfig !== 'undefined' ? workshopConfig.nome_oficina : null) || 'V8PRO Oficina';
    const texto = `Olá *${nome}*! Tudo bem?\n\nAqui é da *${oficina}*. Notamos que seu veículo *${veiculo}* está próximo da data de retorno para a revisão e troca de óleo.\n\nVamos agendar um horário para essa semana e garantir a saúde do seu motor? Aguardamos seu retorno!`;
    
    // Limpar telefone de caracteres não numéricos
    const telLimpo = telefone.replace(/\D/g, '');
    const url = `https://wa.me/55${telLimpo}?text=${encodeURIComponent(texto)}`;
    
    window.open(url, '_blank');
}

async function togglePinNotificacao(btn, ref_id, isCurrentlyPinned) {
    // 1. Atualização OTIMISTA (Muda na hora para o usuário não sentir atraso)
    const novoEstado = !btn.classList.contains('pinned');
    
    if (novoEstado) {
        btn.classList.add('pinned');
        btn.innerHTML = '📌 Fixado';
    } else {
        btn.classList.remove('pinned');
        btn.innerHTML = '📍 Fixar';
    }

    try {
        const resp = await apiFetch('/notificacoes/pin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ref_id, is_pinned: novoEstado })
        });
        
        if (resp.ok) {
            mostrarToast(novoEstado ? '📌 Notificação fixada!' : '📍 Notificação desafixada!', 'success');
            // Não precisamos chamar carregarNotificacoes() aqui pois já atualizamos o botão acima
            // mas vamos atualizar o atributo onclick para o próximo clique
            btn.setAttribute('onclick', `event.stopPropagation(); togglePinNotificacao(this, '${ref_id}', ${novoEstado})`);
        } else {
            // Se falhou no servidor, volta ao estado anterior
            console.error('Falha ao atualizar pin');
            if (isCurrentlyPinned) {
                btn.classList.add('pinned');
                btn.innerHTML = '📌 Fixado';
            } else {
                btn.classList.remove('pinned');
                btn.innerHTML = '📍 Fixar';
            }
        }
    } catch (e) { 
        console.error('Erro ao fixar/desafixar:', e); 
    }
}

async function snoozeNotificacao(ref_id, horas) {
    try {
        await apiFetch('/notificacoes/snooze', {
            method: 'POST',
            body: JSON.stringify({ ref_id, horas })
        });
        
        let msg = `${horas} hora(s)`;
        if (horas >= 24) msg = `${Math.floor(horas/24)} dia(s)`;
        
        mostrarToast(`⏰ Notificação adiada por ${msg}.`);
        carregarNotificacoes();
    } catch (err) {
        console.error(err);
    }
}

async function limparTodasNotificacoes() {
    const notificacoes = await (await apiFetch('/notificacoes')).json();
    const ref_ids = notificacoes.map(n => n.ref_id);

    if (ref_ids.length === 0) return;

    if (!confirm(`Deseja silenciar todos os ${ref_ids.length} alertas?`)) return;

    try {
        await apiFetch('/notificacoes/limpar', {
            method: 'POST',
            body: JSON.stringify({ ref_ids })
        });
        mostrarToast('🧹 Todos os alertas foram silenciados.');
        carregarNotificacoes();
    } catch (err) {
        console.error(err);
        mostrarToast('Erro ao limpar notificações.', 'error');
    }
}

// ===== CONFIGURAÇÕES DA OFICINA =====
let workshopConfig = null;

async function carregarConfiguracoes() {
    if (!auth.currentUser) return; // Segurança extra: não tenta carregar se não houver user no Firebase
    try {
        const response = await apiFetch('/config');
        workshopConfig = await response.json();

        if (workshopConfig) {
            document.getElementById('conf-nome').value = workshopConfig.nome_oficina || '';
            document.getElementById('conf-endereco').value = workshopConfig.endereco || '';
            document.getElementById('conf-cidade').value = workshopConfig.cidade || '';
            document.getElementById('conf-estado').value = workshopConfig.estado || '';
            document.getElementById('conf-telefone').value = workshopConfig.telefone || '';
            document.getElementById('conf-documento').value = workshopConfig.documento || '';
            if (workshopConfig.logo_base64) {
                const img = document.getElementById('logo-preview-img');
                img.src = workshopConfig.logo_base64;
                document.getElementById('logo-preview-container').style.display = 'block';

                // Atualizar ícone da sidebar se houver logo
                const sidebarIcon = document.getElementById('sidebar-logo-icon');
                if (sidebarIcon) {
                    sidebarIcon.innerHTML = `<img src="${workshopConfig.logo_base64}" style="width: 100%; height: 100%; border-radius: 4px; object-fit: contain; background: white; padding: 2px;">`;
                }
            }

            // Atualizar Nome na sidebar
            const sidebarName = document.getElementById('sidebar-name');
            if (sidebarName && workshopConfig.nome_oficina) {
                sidebarName.textContent = workshopConfig.nome_oficina;
            }
        }
    } catch (error) {
        console.error('Erro ao carregar configurações:', error);
    }
}

function previewLogo(event) {
    const file = event.target.files[0];
    if (file) {
        const reader = new FileReader();
        reader.onload = function (e) {
            const img = document.getElementById('logo-preview-img');
            img.src = e.target.result;
            document.getElementById('logo-preview-container').style.display = 'block';
        };
        reader.readAsDataURL(file);
    }
}

function removerLogo() {
    document.getElementById('conf-logo-input').value = '';
    document.getElementById('logo-preview-img').src = '';
    document.getElementById('logo-preview-container').style.display = 'none';
}

// ===== ALTERAR SENHA (CONFIGURAÇÕES) =====

function toggleSenhaVisibilidade(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    if (input.type === 'password') {
        input.type = 'text';
        btn.textContent = '🙈';
    } else {
        input.type = 'password';
        btn.textContent = '👁️';
    }
}

// Indicador de força da senha — atualiza conforme o usuário digita
document.addEventListener('DOMContentLoaded', () => {
    const inputNova = document.getElementById('senha-nova');
    if (inputNova) {
        inputNova.addEventListener('input', () => {
            const bar = document.getElementById('forca-senha-bar');
            const fill = document.getElementById('forca-senha-fill');
            const label = document.getElementById('forca-senha-label');
            const val = inputNova.value;

            if (!val) {
                bar.style.display = 'none';
                label.style.display = 'none';
                return;
            }

            bar.style.display = 'block';
            label.style.display = 'block';

            let score = 0;
            if (val.length >= 8) score++;
            if (val.length >= 12) score++;
            if (/[A-Z]/.test(val)) score++;
            if (/[0-9]/.test(val)) score++;
            if (/[^A-Za-z0-9]/.test(val)) score++;

            const niveis = [
                { label: 'Muito fraca', color: '#ef4444', width: '20%' },
                { label: 'Fraca',       color: '#f97316', width: '40%' },
                { label: 'Razoável',    color: '#eab308', width: '60%' },
                { label: 'Forte',       color: '#22c55e', width: '80%' },
                { label: 'Muito forte', color: '#10b981', width: '100%' },
            ];
            const nivel = niveis[Math.min(score, 4)];
            fill.style.width = nivel.width;
            fill.style.background = nivel.color;
            label.textContent = `Força: ${nivel.label}`;
            label.style.color = nivel.color;
        });
    }
});

async function alterarSenha(e) {
    if (e) e.preventDefault();

    const senhaAtual    = document.getElementById('senha-atual').value;
    const senhaNova     = document.getElementById('senha-nova').value;
    const senhaConfirmar = document.getElementById('senha-confirmar').value;

    // Validações
    if (!senhaAtual || !senhaNova || !senhaConfirmar) {
        return mostrarToast('⚠️ Preencha todos os campos de senha.', 'warning');
    }
    if (senhaNova.length < 8) {
        return mostrarToast('⚠️ A nova senha deve ter pelo menos 8 caracteres.', 'warning');
    }
    if (!validarSenhaForte(senhaNova)) {
        return mostrarToast('⚠️ Senha fraca. Use letras e números juntos.', 'warning');
    }
    if (senhaNova !== senhaConfirmar) {
        return mostrarToast('⚠️ A confirmação não confere com a nova senha.', 'error');
    }
    if (senhaAtual === senhaNova) {
        return mostrarToast('⚠️ A nova senha deve ser diferente da atual.', 'warning');
    }

    const btn = document.querySelector('#form-alterar-senha + .card-footer button') 
             || document.querySelector('[onclick="alterarSenha(event)"]');
    const originalText = btn ? btn.textContent : '';
    if (btn) { btn.textContent = '⏳ Alterando...'; btn.disabled = true; }

    try {
        const user = auth.currentUser;
        if (!user) throw new Error('Sessão expirada. Faça login novamente.');

        // Reautenticar com a senha atual (necessário para operações sensíveis no Firebase)
        const credential = firebase.auth.EmailAuthProvider.credential(user.email, senhaAtual);
        await user.reauthenticateWithCredential(credential);

        // Atualizar a senha
        await user.updatePassword(senhaNova);

        // Limpar campos
        document.getElementById('senha-atual').value = '';
        document.getElementById('senha-nova').value = '';
        document.getElementById('senha-confirmar').value = '';
        document.getElementById('forca-senha-bar').style.display = 'none';
        document.getElementById('forca-senha-label').style.display = 'none';

        mostrarToast('✅ Senha alterada com sucesso!', 'success');

    } catch (error) {
        console.error('Erro ao alterar senha:', error);

        // Traduzir erros do Firebase para mensagens amigáveis
        let msg = 'Erro ao alterar senha.';
        if (error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential') {
            msg = '❌ Senha atual incorreta. Verifique e tente novamente.';
        } else if (error.code === 'auth/weak-password') {
            msg = '❌ Senha muito fraca. Use pelo menos 6 caracteres.';
        } else if (error.code === 'auth/requires-recent-login') {
            msg = '❌ Sessão antiga. Faça logout e login novamente antes de trocar a senha.';
        } else if (error.message) {
            msg = '❌ ' + error.message;
        }
        mostrarToast(msg, 'error');
    } finally {
        if (btn) { btn.textContent = originalText; btn.disabled = false; }
    }
}

async function salvarConfiguracoes() {
    const nome = document.getElementById('conf-nome').value.trim();
    const logoSrc = document.getElementById('logo-preview-img').src;

    // Verificar se a logo é muito grande para o Firestore (limite de 1MB por documento)
    // O Base64 aumenta o tamanho original em ~33%.
    if (logoSrc && logoSrc.startsWith('data:image/') && logoSrc.length > 1000000) {
        mostrarToast('⚠️ A imagem escolhida é muito grande!\n\nO limite do banco de dados é de aproximadamente 1MB (incluindo a conversão). Por favor, use uma imagem menor ou com resolução reduzida.');
        return;
    }

    const config = {
        nome_oficina: nome,
        endereco: document.getElementById('conf-endereco').value.trim(),
        cidade: document.getElementById('conf-cidade').value.trim(),
        estado: document.getElementById('conf-estado').value.trim(),
        telefone: document.getElementById('conf-telefone').value.trim(),
        documento: document.getElementById('conf-documento').value.trim(),
        logo_base64: logoSrc || null
    };

    try {
        const response = await apiFetch('/config', {
            method: 'POST',
            body: JSON.stringify(config)
        });

        const data = await response.json().catch(() => ({ erro: 'Resposta inválida do servidor' }));

        if (!response.ok || data.erro) {
            mostrarToast('❌ Erro ao salvar: ' + (data.erro || response.statusText));
        } else {
            mostrarToast('✅ Configurações salvas com sucesso!');
            workshopConfig = config;

            // Atualizar UI da sidebar instantaneamente
            const sidebarName = document.getElementById('sidebar-name');
            if (sidebarName && config.nome_oficina) {
                sidebarName.textContent = config.nome_oficina;
            }

            const sidebarIcon = document.getElementById('sidebar-logo-icon');
            if (sidebarIcon) {
                if (config.logo_base64) {
                    sidebarIcon.innerHTML = `<img src="${config.logo_base64}" style="width: 100%; height: 100%; border-radius: 4px; object-fit: contain; background: white; padding: 2px;">`;
                } else {
                    sidebarIcon.innerHTML = '🔧';
                }
            }
        }
    } catch (error) {
        console.error('Erro:', error);
        mostrarToast('❌ Erro de conexão ao salvar configurações. Verifique se o servidor está rodando.');
    }
}

// Entrypoint para geração de PDF (decide o modelo)
async function gerarPDF(orcamentoId) {
    try {
        // 1. Buscar dados do Orçamento
        const resOrc = await apiFetch(`/orcamento/${orcamentoId}`);

        if (!resOrc.ok) {
            const errData = await resOrc.json().catch(() => ({}));
            throw new Error(errData.erro || `Falha no servidor (${resOrc.status})`);
        }

        const orcamento = await resOrc.json();

        // 2. Buscar configurações atualizadas
        const resConf = await apiFetch('/config');
        const config = await resConf.json();

        if (!orcamento || orcamento.erro) {
            mostrarToast('⚠️ Orçamento não encontrado ou acesso negado.');
            return;
        }

        // 3. Decidir o modelo: Status Pendente/Recusado usa Orçamento, outros usam Nota Fiscal
        const statusOS = ['Aprovado', 'Em Execução', 'Aguardando Peças', 'Finalizado', 'Entregue'];
        const isNF = statusOS.includes(orcamento.status);

        if (isNF) {
            console.log('📄 Gerando PDF modelo: NOTA FISCAL');
            return await gerarPDFNotaFiscal(orcamento, config);
        } else {
            console.log('📄 Gerando PDF modelo: Orçamento PADRÃO');
            return await gerarPDFPadrao(orcamento, config);
        }

    } catch (error) {
        console.error('Erro ao gerar PDF:', error);
        mostrarToast('Erro ao gerar PDF: ' + error.message);
    }
}

// MODELO 1: Orçamento PADRÃO (Layout Atual)
async function gerarPDFPadrao(orcamento, config) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.width;

    // --- CABEÇALHO ---
    const logoData = config.logo_base64;
    const isLogoValid = logoData && typeof logoData === 'string' && logoData.startsWith('data:image/') && logoData.includes(';base64,');

    let isLogoAdded = false;
    if (isLogoValid) {
        try {
            const format = logoData.toLowerCase().includes('png') ? 'PNG' : 'JPEG';
            doc.addImage(logoData, format, 20, 15, 40, 25);
            isLogoAdded = true;
        } catch (e) { console.error(e); }
    }

    doc.setFontSize(18);
    doc.setFont('Helvetica', 'bold');
    const oficinaNome = config.nome_oficina || 'MechDesk Oficina';
    const officeX = isLogoAdded ? 70 : 105;
    const officeAlign = isLogoAdded ? 'left' : 'center';

    doc.text(oficinaNome.toUpperCase(), officeX, 25, { align: officeAlign });

    doc.setFontSize(10);
    doc.setFont('Helvetica', 'normal');
    let infoY = 32;

    if (config.endereco) {
        doc.text(config.endereco, officeX, infoY, { align: officeAlign });
        doc.text(`${config.cidade || ''} - ${config.estado || ''}`, officeX, infoY + 5, { align: officeAlign });
        infoY += 10;
    }
    if (config.telefone) {
        doc.text(`Contato: ${config.telefone}`, officeX, infoY, { align: officeAlign });
        infoY += 5;
    }
    if (config.documento) {
        doc.text(`CNPJ/CPF: ${config.documento}`, officeX, infoY, { align: officeAlign });
    }

    infoY += 10;

    doc.setDrawColor(200, 200, 200);
    doc.line(20, infoY, pageWidth - 20, infoY);

    doc.setFontSize(14);
    doc.setFont('Helvetica', 'bold');
    doc.text('Orçamento de Serviços', 105, infoY + 10, { align: 'center' });

    doc.setFontSize(10);
    doc.setFont('Helvetica', 'normal');
    let dadosY = infoY + 20;
    const numExibicao = orcamento.numero_os || orcamento.numero_orcamento || `ID-${String(orcamento.id).substring(0, 5)}`;
    doc.text(`Número: ${numExibicao}`, 20, dadosY);
    doc.text(`Data: ${formatarData(orcamento.data_criacao)}`, 20, dadosY + 5);
    doc.text(`Status: ${orcamento.status || 'Pendente'}`, 20, dadosY + 10);

    doc.setFont('Helvetica', 'bold');
    doc.text('DADOS DO CLIENTE', 20, dadosY + 20);
    doc.setFont('Helvetica', 'normal');
    doc.text(`Nome: ${orcamento.nome_cliente || 'Não informado'}`, 20, dadosY + 25);
    doc.text(`Telefone: ${orcamento.telefone_cliente || 'N/A'}`, 20, dadosY + 30);

    doc.setFont('Helvetica', 'bold');
    doc.text('DADOS DO VEÍCULO', 110, dadosY + 20);
    doc.setFont('Helvetica', 'normal');
    doc.text(`Veículo: ${orcamento.veiculo_marca || ''} ${orcamento.veiculo_modelo || ''}`, 110, dadosY + 25);
    doc.text(`Placa: ${orcamento.veiculo_placa || ''} | Ano: ${orcamento.veiculo_ano || ''}`, 110, dadosY + 30);
    doc.text(`Motor: ${orcamento.veiculo_motor || ''} | Cor: ${orcamento.veiculo_cor || ''}`, 110, dadosY + 35);

    let tableY = dadosY + 45;
    if (orcamento.descricao) {
        doc.setFont('Helvetica', 'bold');
        doc.text('OBSERVAÇÕES:', 20, tableY);
        doc.setFont('Helvetica', 'normal');
        const splitDesc = doc.splitTextToSize(orcamento.descricao, pageWidth - 40);
        doc.text(splitDesc, 20, tableY + 5);
        tableY += (splitDesc.length * 5) + 10;
    }

    const tableBody = orcamento.itens.map((item, index) => [
        index + 1,
        item.marca ? `${item.descricao} (${item.marca})` : item.descricao,
        item.quantidade,
        `R$ ${parseFloat(item.valor_unitario).toFixed(2)}`,
        `R$ ${parseFloat(item.valor_total).toFixed(2)}`
    ]);

    if (typeof doc.autoTable === 'function') {
        doc.autoTable({
            startY: tableY,
            head: [['#', 'Descrição do Serviço / Peça', 'Qtd', 'V. Unitário', 'V. Total']],
            body: tableBody,
            theme: 'striped',
            headStyles: { fillColor: [43, 45, 66], textColor: [255, 255, 255] },
            margin: { left: 20, right: 20 }
        });
        tableY = doc.previousAutoTable.finalY + 10;
    } else {
        // Fallback robusto
        doc.setFontSize(10);
        doc.text('Lista de Itens:', 20, tableY);
        tableY += 7;
        tableBody.forEach(row => {
            doc.text(`${row[0]}. ${row[1]} (x${row[2]}) - ${row[4]}`, 20, tableY);
            tableY += 6;
        });
        tableY += 5;
    }

    doc.setFontSize(12);
    doc.setFont('Helvetica', 'bold');
    doc.text(`VALOR TOTAL: R$ ${parseFloat(orcamento.valor_total).toFixed(2)}`, pageWidth - 20, tableY, { align: 'right' });

    doc.line(60, tableY + 40, 150, tableY + 40);
    doc.setFontSize(9);
    doc.setFont('Helvetica', 'normal');
    doc.text('Assinatura do Cliente', 105, tableY + 45, { align: 'center' });

    doc.save(`Orcamento_${orcamento.numero_orcamento}.pdf`);
}

// MODELO 2: NOTA FISCAL / RECIBO DE Serviço (Layout Novo)
async function gerarPDFNotaFiscal(orcamento, config) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const pageWidth = doc.internal.pageSize.width;

    // --- ESTRUTURA DE GRADES (NOTAS FORMAIS) ---
    let currentY = 15;

    // Cabeçalho / Título (Fundo Cinza Removido para corrigir enquadramento)
    doc.setDrawColor(0);
    doc.rect(15, 15, pageWidth - 30, 20);
    doc.setFontSize(16);
    doc.setFont('Helvetica', 'bold');
    doc.text('Nota de Serviços / RECIBO', pageWidth / 2, 28, { align: 'center' });

    // Seção Prestador (Oficina)
    doc.setFontSize(9);
    doc.rect(15, 35, (pageWidth - 30) / 2, 35);
    doc.setFont('Helvetica', 'bold');
    doc.text('Prestador de Serviços', 20, 42);
    doc.setFont('Helvetica', 'normal');
    doc.text(config.nome_oficina || 'MechDesk Oficina', 20, 48);
    doc.text(config.endereco || '', 20, 53);
    doc.text(`${config.cidade || ''} - ${config.estado || ''}`, 20, 58);
    doc.text(`Telefone: ${config.telefone || ''}`, 20, 63);
    if (config.documento) {
        doc.text(`CNPJ/CPF: ${config.documento}`, 20, 68);
    }

    // Seção Nota/Sistema
    doc.rect(15 + (pageWidth - 30) / 2, 35, (pageWidth - 30) / 2, 35);
    doc.setFont('Helvetica', 'bold');
    doc.text('NÚMERO DA NOTA', 115, 42);
    doc.setFontSize(14);
    const numExibicaoNF = orcamento.numero_os || orcamento.numero_orcamento || `ID-${String(orcamento.id).substring(0, 5)}`;
    doc.text(numExibicaoNF, 115, 52);
    doc.setFontSize(9);
    doc.setFont('Helvetica', 'normal');
    doc.text(`Data de Emissão: ${formatarData(new Date())}`, 115, 60);
    doc.text(`Data do Orçamento: ${formatarData(orcamento.data_criacao)}`, 115, 65);

    // Seção Tomador (Cliente)
    doc.rect(15, 70, pageWidth - 30, 25);
    doc.setFont('Helvetica', 'bold');
    doc.text('CLIENTE', 20, 77);
    doc.setFont('Helvetica', 'normal');
    doc.text(`Nome/Razão Social: ${orcamento.nome_cliente || 'N/A'}`, 20, 83);
    doc.text(`Telefone: ${orcamento.telefone_cliente || 'N/A'}`, 20, 88);

    // Seção Veículo
    doc.rect(15, 95, pageWidth - 30, 25);
    doc.setFont('Helvetica', 'bold');
    doc.text('IDENTIFICAÇÃO DO VEÍCULO', 20, 102);
    doc.setFont('Helvetica', 'normal');
    doc.text(`Veículo: ${orcamento.veiculo_marca || ''} ${orcamento.veiculo_modelo || ''} | Motor: ${orcamento.veiculo_motor || ''}`, 20, 108);
    doc.text(`Placa: ${orcamento.veiculo_placa || ''} | Ano: ${orcamento.veiculo_ano || ''} | Cor: ${orcamento.veiculo_cor || ''}`, 20, 113);

    // Tabela de Itens
    const tableBody = orcamento.itens.map((item, index) => [
        index + 1,
        item.marca ? `${item.descricao} (${item.marca})` : item.descricao,
        item.quantidade,
        `R$ ${parseFloatMoeda(item.valor_unitario).toFixed(2).replace('.', ',')}`,
        `R$ ${parseFloatMoeda(item.valor_total).toFixed(2).replace('.', ',')}`
    ]);

    if (typeof doc.autoTable === 'function') {
        doc.autoTable({
            startY: 125,
            head: [['#', 'Descrição do Serviço / Peça', 'Qtd', 'V. Unitário', 'V. Total']],
            body: tableBody,
            theme: 'grid',
            headStyles: { fillColor: [60, 60, 60], textColor: [255, 255, 255], fontStyle: 'bold' },
            styles: { fontSize: 8 },
            margin: { left: 15, right: 15 }
        });

        currentY = doc.previousAutoTable.finalY + 10;
    } else {
        // Fallback
        doc.text('Descrição dos Serviços:', 15, 130);
        let fy = 135;
        tableBody.forEach(r => {
            doc.text(`${r[0]}. ${r[1]} x${r[2]} - ${r[4]}`, 15, fy);
            fy += 6;
        });
        currentY = fy + 10;
    }

    // Totais e Observações
    doc.setFontSize(11);
    doc.setFont('Helvetica', 'bold');
    const totalFormatado = parseFloatMoeda(orcamento.valor_total).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
    doc.text(`VALOR TOTAL DA NOTA: R$ ${totalFormatado}`, pageWidth - 15, currentY, { align: 'right' });

    currentY += 15;
    if (orcamento.descricao) {
        doc.setFontSize(9);
        doc.text('OBSERVAÇÕES:', 15, currentY);
        const splitDesc = doc.splitTextToSize(orcamento.descricao, pageWidth - 30);
        doc.setFont('Helvetica', 'normal');
        doc.text(splitDesc, 15, currentY + 5);
        currentY += (splitDesc.length * 5) + 10;
    }

    // Rodapé / Assinaturas
    doc.setFontSize(8);
    doc.text('Declaramos que os Serviços acima descritos foram realizados e as peças instaladas.', 15, currentY + 10);

    doc.line(30, currentY + 40, 90, currentY + 40);
    doc.text('Responsável pela Oficina', 60, currentY + 45, { align: 'center' });

    doc.line(pageWidth - 90, currentY + 40, pageWidth - 30, currentY + 40);
    doc.text('Cliente', pageWidth - 60, currentY + 45, { align: 'center' });

    doc.save(`Recibo_OS_${orcamento.numero_orcamento}_${orcamento.veiculo_placa || ''}.pdf`);
}


// Enviar Orçamento por WhatsApp
async function enviarWhatsApp(orcamentoId) {
    try {
        // Buscar dados do Orçamento (com token de autenticação)
        const response = await apiFetch(`/orcamento/${orcamentoId}`);

        if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            throw new Error(errData.erro || `Erro na comunicação (${response.status})`);
        }

        const orcamento = await response.json();

        if (!orcamento || orcamento.erro) {
            mostrarToast('⚠️ Orçamento não encontrado!');
            return;
        }

        // Extrair dados do veículo corretamente
        const vi = orcamento.veiculo_info || {};
        const wPlaca = vi.placa || orcamento.veiculo_placa || 'N/A';
        const wMarca = vi.marca || orcamento.veiculo_marca || '';
        const wModelo = vi.modelo || orcamento.veiculo_modelo || '';
        const wAno = vi.ano || orcamento.veiculo_ano || 'N/A';
        const wMotor = vi.motor || orcamento.veiculo_motor || 'N/A';

        // Construir mensagem do WhatsApp
        let mensagem = `Orçamento\n\n`;

        // Informações do veículo
        if (wPlaca !== 'N/A') {
            // Removendo qualquer característica especial ou emoji
            mensagem += `${wMarca.trim()} ${wModelo.trim()}\n`;
            mensagem += `Placa: ${wPlaca} | Ano: ${wAno}\n`;
            mensagem += `Motor: ${wMotor}\n\n`;
        }

        // Itens do Orçamento
        orcamento.itens.forEach((item, index) => {
            mensagem += `${index + 1}. ${item.descricao} (${item.quantidade}x)\n`;
        });

        mensagem += ``;

        // Abrir WhatsApp
        const mensagemEncoded = encodeURIComponent(mensagem);
        const whatsappUrl = `https://wa.me/?text=${mensagemEncoded}`;
        window.open(whatsappUrl, '_blank');

    } catch (error) {
        console.error('Erro ao preparar WhatsApp:', error);
        mostrarToast('Erro ao preparar mensagem do WhatsApp: ' + error.message);
    }
}

// ===== MÓDULO DE ESTOQUE (FUNÇÕES) =====

let cacheEstoque = [];
let cacheReservas = {}; // Mapa de { id_estoque: total_reservado_em_outros }

async function carregarReservas() {
    try {
        console.log('📡 [RESERVA] Buscando compromissos de estoque...');
        const response = await apiFetch('/estoque/reserva');

        if (!response.ok) {
            console.error('❌ [RESERVA] Servidor retornou erro:', response.status);
            return;
        }

        const data = await response.json();
        cacheReservas = data;
        console.log('📦 [RESERVA] Mapa carregado com sucesso:', cacheReservas);
    } catch (e) {
        console.error('❌ [RESERVA] Falha na conexão:', e);
    }
}

async function carregarEstoque() {
    const container = document.getElementById('lista-estoque-corpo');
    if (!container) return;

    // Apenas mostramos o carregando se a tabela estiver vazia (primeiro carregamento)
    if (!container.innerHTML || container.innerHTML.trim() === '') {
        container.innerHTML = '<p style="text-align:center; padding: 40px;">⏳ Carregando estoque...</p>';
    }

    try {
        // Carrega reservas E Aguarda a conclusão para garantir consistência
        await carregarReservas();

        const response = await apiFetch('/estoque');

        if (!response.ok) throw new Error(`Erro ${response.status}`);

        cacheEstoque = await response.json();
        renderizarEstoque(cacheEstoque);
        atualizarDashboardEstoque(cacheEstoque);
    } catch (error) {
        console.error('Erro ao carregar estoque:', error);
        mostrarToast('Erro ao carregar estoque.', 'error');
    }
}

// Lógica de busca de estoque no Orçamento
function filtrarBuscaEstoque() {
    const termo = normalizarTexto(document.getElementById('busca-estoque-orcamento').value);
    const dropdown = document.getElementById('resultados-busca-estoque');

    if (termo.length < 2) {
        dropdown.style.display = 'none';
        return;
    }

    const filtrados = cacheEstoque.filter(item => {
        const nomeNorm = normalizarTexto(item.nome);
        const refNorm = normalizarTexto(item.referencia || '');
        return nomeNorm.includes(termo) || refNorm.includes(termo);
    });

    if (filtrados.length === 0) {
        dropdown.innerHTML = '<div class="search-result-item">Sem resultados</div>';
    } else {
        dropdown.innerHTML = filtrados.map(item => {
            const isLow = item.quantidade <= item.quantidade_minima;
            return `
                <div class="search-result-item" onclick="adicionarItemDoEstoque('${item.id}')">
                    <div class="result-main">
                        <span class="result-name">${item.nome}</span>
                        <span class="result-info">${item.referencia || 'Sem ref.'} | ${item.categoria}</span>
                    </div>
                    <div style="text-align: right;">
                        <div class="result-price">R$ ${parseFloat(item.preco_venda).toFixed(2)}</div>
                        <div class="result-qty ${isLow ? 'low' : ''}">Qtd: ${item.quantidade}</div>
                    </div>
                </div>
            `;
        }).join('');
    }
    dropdown.style.display = 'block';
}

// Função auxiliar para validar compromisso de estoque e exibir alertas
function validarAlertaEstoque(estoque_id, novaQtdNoCarrinho) {
    const item = cacheEstoque.find(i => Number(i.id) === Number(estoque_id));
    if (!item) return;

    // Garantir que a chave seja buscada corretamente (como string ou número)
    const reservaData = cacheReservas[estoque_id] || cacheReservas[String(estoque_id)] || { total: 0, orcamentos: [] };

    // Forçar conversão para número para evitar "5" + "2" = "52"
    const qtdFisica = Number(item.quantidade);
    const qtdReservadaOutros = Number(reservaData.total);
    const qtdSendoAdicionada = Number(novaQtdNoCarrinho);

    const totalComprometido = qtdReservadaOutros + qtdSendoAdicionada;

    console.log(`🔍 [DEBUG ESTOQUE] Item: ${item.nome}`);
    console.log(`- Físico Disponível: ${qtdFisica}`);
    console.log(`- Reservado em outros: ${qtdReservadaOutros}`);
    console.log(`- Sendo usado agora: ${qtdSendoAdicionada}`);
    console.log(`- Total Comprometido: ${totalComprometido}`);

    if (totalComprometido > qtdFisica) {
        const saldoLivre = qtdFisica - qtdReservadaOutros;
        let msg = `⚠️ Alerta de Compromisso: Você possui ${qtdFisica} em estoque, mas ${qtdReservadaOutros} já estão comprometidos`;

        if (reservaData.orcamentos && reservaData.orcamentos.length > 0) {
            msg += ` com os Orçamentos: ${reservaData.orcamentos.join(', ')}`;
        }

        msg += `. Saldo livre para novos pedidos: ${saldoLivre < 0 ? 0 : saldoLivre}.`;

        mostrarToast(msg, 'warning');
    } else if (qtdFisica <= Number(item.quantidade_minima)) {
        mostrarToast(`⚠️ Atenção: O item "${item.nome}" está com nível de estoque baixo (${qtdFisica} unidades)!`, 'warning');
    }
}

function adicionarItemDoEstoque(id, qtdManual = 1) {
    const item = cacheEstoque.find(i => i.id === id);
    if (!item) return;

    const qtdNoCarrinhoAtual = carrinhoItems.filter(i => i.estoque_id === id).reduce((acc, i) => acc + i.quantidade, 0);

    // Primeiro valida a disponibilidade (incluindo o que já está no carrinho + 1 novo)
    validarAlertaEstoque(id, qtdNoCarrinhoAtual + 1);

    // Adiciona ao carrinho com estoque_id vinculado
    const existente = carrinhoItems.find(i => i.estoque_id === id);
    if (existente) {
        existente.quantidade += qtdManual;
    } else {
        carrinhoItems.push({
            nome: item.nome,
            quantidade: qtdManual,
            precoUnit: item.preco_venda,
            estoque_id: item.id,
            marca: '' // Agora com suporte a marca
        });
    }

    renderizarCarrinho();
    abrirCarrinho(); // Mostra o carrinho para o usuário ver que foi adicionado

    // Limpar busca (se a caixa de busca existir na tela atual).
    // Antes, estas 2 linhas quebravam quando a caixa não estava na
    // tela — o erro travava tudo e o modal de seleção não fechava.
    const buscaEl = document.getElementById('busca-estoque-orcamento');
    if (buscaEl) buscaEl.value = '';
    const ddEl = document.getElementById('resultados-busca-estoque');
    if (ddEl) ddEl.style.display = 'none';
    mostrarToast(`📦 ${item.nome} adicionado ao Orçamento.`);
}

function renderizarEstoque(itens) {
    const container = document.getElementById('lista-estoque-corpo');
    const emptyState = document.getElementById('estoque-empty-state');
    const categoriaFiltro = document.getElementById('filtro-estoque-categoria').value;

    if (!Array.isArray(itens)) {
        console.error('❌ [ESTOQUE] Dados recebidos não são uma lista válida:', itens);
        if (container) container.innerHTML = '<tr><td colspan="6" style="text-align:center; color: var(--danger);">Erro ao processar lista de estoque.</td></tr>';
        return;
    }

    let filtrados = itens;
    if (categoriaFiltro !== 'Todos') {
        filtrados = itens.filter(i => i.categoria === categoriaFiltro);
    }

    container.innerHTML = '';

    if (filtrados.length === 0) {
        if (emptyState) emptyState.style.display = 'block';
        return;
    }
    if (emptyState) emptyState.style.display = 'none';

    filtrados.forEach(item => {
        const tr = document.createElement('tr');
        tr.setAttribute('data-id', item.id);

        const isLow = item.quantidade <= item.quantidade_minima;
        const statusClass = isLow ? 'low' : 'ok';
        const statusLabel = isLow ? 'Estoque Baixo' : 'Em Dia';

        tr.innerHTML = `
            <td data-label="Produto">
                <div style="font-weight: 600; color: white;">${item.nome}</div>
                <div style="font-size: 0.8em; color: var(--text-muted);">${item.referencia || 'Sem ref.'}</div>
            </td>
            <td data-label="Categoria"><span style="font-size: 0.85em; background: rgba(255,255,255,0.05); padding: 4px 8px; border-radius: 4px;">${item.categoria}</span></td>
            <td data-label="Quantidade">
                <div class="qty-controls">
                    <button type="button" class="btn-qty minus" onclick="ajustarQuantidade('${item.id}', -1)">-</button>
                    <span class="qty-value">${item.quantidade}</span>
                    <button type="button" class="btn-qty plus" onclick="ajustarQuantidade('${item.id}', 1)">+</button>
                </div>
            </td>
            <td data-label="Preco">R$ ${parseFloat(item.preco_venda).toFixed(2)}</td>
            <td data-label="Status"><span class="stock-tag ${statusClass}">${statusLabel}</span></td>
            <td data-label="Acoes" style="text-align: right;">
                <div style="display: flex; gap: 8px; justify-content: flex-end;">
                    <button type="button" class="btn-os-action" onclick="editarItemEstoque('${item.id}')" title="Editar">✏️</button>
                    <button type="button" class="btn-os-action btn-danger-action" onclick="excluirItemEstoque('${item.id}')" title="Excluir">🗑️</button>
                </div>
            </td>
        `;
        container.appendChild(tr);
    });
}

function atualizarDashboardEstoque(itens) {
    const totalItems = itens.length;
    const lowStock = itens.filter(i => i.quantidade <= i.quantidade_minima).length;
    const totalValue = itens.reduce((sum, i) => sum + (i.quantidade * i.preco_custo), 0);

    const totalEl = document.getElementById('stock-total-items');
    const lowEl = document.getElementById('stock-low-items');
    const valEl = document.getElementById('stock-total-value');

    if (totalEl) totalEl.textContent = totalItems;
    if (lowEl) lowEl.textContent = lowStock;
    if (valEl) valEl.textContent = `R$ ${totalValue.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function filtrarEstoque() {
    const termo = normalizarTexto(document.getElementById('busca-estoque').value);
    const filtrados = cacheEstoque.filter(item => {
        const nomeNorm = normalizarTexto(item.nome);
        const refNorm = normalizarTexto(item.referencia || '');
        return nomeNorm.includes(termo) || refNorm.includes(termo);
    });
    renderizarEstoque(filtrados);
}

function abrirModalEstoque() {
    const form = document.getElementById('form-estoque');
    if (form) form.reset();
    const idField = document.getElementById('estoque-id');
    if (idField) idField.value = '';
    const title = document.getElementById('modal-estoque-titulo');
    if (title) title.textContent = '📦 Novo Item no Estoque';
    const modal = document.getElementById('modal-estoque');
    if (modal) modal.style.display = 'flex';
}

function fecharModalEstoque() {
    const modal = document.getElementById('modal-estoque');
    if (modal) modal.style.display = 'none';
}

function editarItemEstoque(id) {
    const item = cacheEstoque.find(i => String(i.id) === String(id));
    if (!item) {
        mostrarToast('Erro: Item não encontrado no cache.', 'error');
        return;
    }

    document.getElementById('estoque-id').value = item.id;
    document.getElementById('est-nome').value = item.nome;
    document.getElementById('est-referencia').value = item.referencia || '';
    document.getElementById('est-categoria').value = item.categoria;
    document.getElementById('est-quantidade').value = item.quantidade;
    document.getElementById('est-minima').value = item.quantidade_minima || 0;
    document.getElementById('est-custo').value = item.preco_custo || 0;
    document.getElementById('est-venda').value = item.preco_venda || 0;

    document.getElementById('modal-estoque-titulo').textContent = '✏️ Editar Item do Estoque';
    document.getElementById('modal-estoque').style.display = 'flex';
}

async function salvarItemEstoque(e) {
    if (e) e.preventDefault();
    const id = document.getElementById('estoque-id').value;
    const data = {
        nome: document.getElementById('est-nome').value,
        referencia: document.getElementById('est-referencia').value,
        categoria: document.getElementById('est-categoria').value,
        quantidade: parseFloat(document.getElementById('est-quantidade').value),
        quantidade_minima: parseFloat(document.getElementById('est-minima').value),
        preco_custo: parseFloat(document.getElementById('est-custo').value),
        preco_venda: parseFloat(document.getElementById('est-venda').value)
    };

    try {
        const method = id ? 'PUT' : 'POST';
        const url = id ? `/estoque/${id}` : `/estoque`;

        console.log(`📤 Enviando item para: ${url}`, data);

        const response = await apiFetch(url, {
            method,
            body: JSON.stringify(data)
        });

        const result = await response.json().catch(() => ({ erro: 'Falha ao ler resposta do servidor' }));

        if (response.ok) {
            mostrarToast(id ? '✅ Produto atualizado!' : '✅ Produto cadastrado!');
            fecharModalEstoque();
            // Estoque → Catálogo: o item criado no estoque vira um
            // serviço no catálogo (mesmo nome), para poder entrar
            // no orçamento. Sem duplicar se já existir.
            sincronizarEstoqueComCatalogo(data.nome);
            carregarEstoque();
        } else {
            console.error('❌ Erro no Servidor:', result);
            mostrarToast(`❌ Erro: ${result.erro || 'Falha ao salvar produto'}`, 'error');
        }
    } catch (error) {
        console.error('❌ Erro de Conexão:', error);
        mostrarToast('Erro de conexão com o servidor.', 'error');
    }
}

// Estoque → Catálogo (v5.3.0): quando um item é criado no estoque,
// ele aparece também no Catálogo de Itens (serviços), com o mesmo
// nome, para poder ser adicionado ao orçamento. Não duplica: compara
// pelo nome (sem acento, sem maiúscula/minúscula). Se o item for
// editado e mudar de nome, o nome novo entra; o antigo fica no
// catálogo (dá para remover com o × do catálogo).
async function sincronizarEstoqueComCatalogo(nome) {
    try {
        const nomeLimpo = String(nome || '').trim();
        if (!nomeLimpo) return;
        const lista = getCatalogo();
        const existe = lista.some(i => normalizarTexto(i) === normalizarTexto(nomeLimpo));
        if (existe) return;
        await saveCatalogo([...lista, nomeLimpo]);
        renderizarCatalogo();
        console.log('📋 [CATÁLOGO] Item do estoque adicionado ao catálogo:', nomeLimpo);
    } catch (e) {
        console.warn('⚠️ [CATÁLOGO] Não consegui espelhar o item no catálogo:', e.message);
    }
}

async function ajustarQuantidade(id, incremento) {
    // 1. ATUALIZAÇÃO OTIMISTA (Instantânea na UI)
    const item = cacheEstoque.find(i => i.id === id);
    if (item) {
        const originalQtd = item.quantidade;
        item.quantidade += incremento;
        renderizarEstoque(cacheEstoque);
        atualizarDashboardEstoque(cacheEstoque);

        try {
            const response = await apiFetch(`/estoque/${id}/quantidade`, {
                method: 'PATCH',
                body: JSON.stringify({ incremento })
            });

            if (!response.ok) {
                // Reverte se falhar no servidor
                item.quantidade = originalQtd;
                renderizarEstoque(cacheEstoque);
                mostrarToast('❌ Erro ao sincronizar estoque.', 'error');
            }
        } catch (error) {
            item.quantidade = originalQtd;
            renderizarEstoque(cacheEstoque);
            console.error('Erro de rede ao ajustar estoque:', error);
        }
    }
}

async function excluirItemEstoque(id) {
    if (!confirm('🗑️ Tem certeza que deseja remover este item do estoque?')) return;

    try {
        const response = await apiFetch(`/estoque/${id}`, {
            method: 'DELETE'
        });
        if (response.ok) {
            mostrarToast('✅ Item removido.');
            carregarEstoque();
        }
    } catch (error) {
        mostrarToast('Erro ao excluir.', 'error');
    }
}

// ===== RESPONSIVIDADE MOBILE =====

function toggleMobileNav() {
    const panel = document.getElementById('mobile-nav-panel');
    const overlay = document.getElementById('mobile-nav-overlay');

    if (panel) {
        panel.classList.toggle('active');

        // Se abriu o menu, desativa o scroll do body
        if (panel.classList.contains('active')) {
            document.body.style.overflow = 'hidden';
            if (overlay) overlay.classList.add('active');
        } else {
            document.body.style.overflow = '';
            if (overlay) overlay.classList.remove('active');
        }
    }
}

function mobileSwitchTab(tabName) {
    // 1. Encontra o botão de navegação correspondente (desktop sidebar)
    const btn = document.querySelector(`.nav-btn[data-tab="${tabName}"]`);
    if (btn) {
        btn.click(); // Dispara a lógica de carregamento e mudança de aba já existente
    }

    // 2. Atualiza visual do botão no menu mobile
    document.querySelectorAll('.mobile-nav-btn').forEach(b => {
        if (b.getAttribute('data-tab') === tabName) {
            b.classList.add('active');
        } else {
            b.classList.remove('active');
        }
    });

    // 3. Fecha o menu mobile
    toggleMobileNav();
}
// ===== MÓDULO FINANCEIRO =====

let cacheFinanceiro = [];
let filtroFinStatus = 'todos';
let dadosExtracaoXML = null;

async function carregarFinanceiro() {
    try {
        const response = await apiFetch('/financeiro');

        if (!response.ok) throw new Error(`Erro ${response.status}`);

        cacheFinanceiro = await response.json();
        
        popularFiltroMeses();
        renderizarFinanceiro();
    } catch (err) {
        console.error("Erro ao carregar financeiro:", err);
        // Silenciamos o toast de erro para não atrapalhar a navegação caso o servidor local esteja off
    }
}

function popularFiltroMeses() {
    const select = document.getElementById('filtro-financeiro-mes');
    if (!select) return;

    // Se já estiver populado, não limpa para não perder a seleção atual
    if (select.options.length > 0) return;

    const meses = [
        "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
        "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
    ];

    const agora = new Date();
    const mesAtual = agora.getMonth();
    const anoAtual = agora.getFullYear();

    // Adiciona "Todos"
    const optTodos = document.createElement('option');
    optTodos.value = 'todos';
    optTodos.textContent = 'Todos os Lançamentos';
    select.appendChild(optTodos);

    // Adiciona os últimos 6 meses
    for (let i = 0; i < 12; i++) {
        const d = new Date(anoAtual, mesAtual - i, 1);
        const m = d.getMonth();
        const a = d.getFullYear();
        
        const opt = document.createElement('option');
        opt.value = `${a}-${String(m + 1).padStart(2, '0')}`;
        opt.textContent = `${meses[m]} / ${a}`;
        if (i === 0) opt.selected = true; // Seleciona o mês atual por padrão
        select.appendChild(opt);
    }
}

function renderizarFinanceiro() {
    const corpo = document.getElementById('lista-financeiro-corpo');
    const empty = document.getElementById('financeiro-empty-state');
    if (!corpo) return;

    const filterEl = document.getElementById('filtro-financeiro-mes');
    if (!filterEl) return; // Segurança contra boot prematuro
    const mesSelecionado = filterEl.value;
    
    // 1. Filtragem
    let filtrados = cacheFinanceiro.filter(item => {
        // Filtro de Mês
        if (mesSelecionado !== 'todos') {
            if (!item.data) return false;
            // Pegamos YYYY-MM diretamente da string (mais seguro contra fuso horário)
            const itemAnoMes = item.data.substring(0, 7); 
            if (itemAnoMes !== mesSelecionado) return false;
        }

        // Filtro de Status
        if (filtroFinStatus !== 'todos') {
            // Caso especial "atrasada" que é uma pendente com vencimento passado
            if (filtroFinStatus === 'atrasada') {
                if (item.status !== 'pendente') return false;
                if (!item.vencimento) return false;
                const hoje = new Date();
                hoje.setHours(0,0,0,0);
                if (new Date(item.vencimento) >= hoje) return false;
            } else {
                if (item.status !== filtroFinStatus) return false;
            }
        }

        return true;
    });

    // 2. Cálculo de Totais e Alertas
    let totalEntradas = 0;
    let totalSaidas = 0;
    let contasAVencer = 0; // Próximos 3 dias
    let contasAtrasadas = 0;

    const hoje = new Date();
    hoje.setHours(0,0,0,0);
    const limiteVencimento = new Date();
    limiteVencimento.setDate(hoje.getDate() + 3);

    cacheFinanceiro.forEach(item => {
        const val = parseFloat(item.valor) || 0;
        if (item.tipo === 'entrada') totalEntradas += val;
        else totalSaidas += val;

        // Lógica de Alertas (independente de filtro de mês)
        if (item.status === 'pendente' && item.vencimento) {
            const dVenc = new Date(item.vencimento);
            if (dVenc < hoje) {
                contasAtrasadas++;
            } else if (dVenc <= limiteVencimento) {
                contasAVencer++;
            }
        }
    });

    // Atualiza Dashboard com segurança
    const elSaldo = document.getElementById('fin-saldo-total');
    if (elSaldo) elSaldo.textContent = `R$ ${(totalEntradas - totalSaidas).toLocaleString('pt-BR', {minimumFractionDigits: 2})}`;
    
    const elEntradas = document.getElementById('fin-total-entradas');
    if (elEntradas) elEntradas.textContent = `R$ ${totalEntradas.toLocaleString('pt-BR', {minimumFractionDigits: 2})}`;
    
    const elSaidas = document.getElementById('fin-total-saidas');
    if (elSaidas) elSaidas.textContent = `R$ ${totalSaidas.toLocaleString('pt-BR', {minimumFractionDigits: 2})}`;
    
    const elVencer = document.getElementById('fin-alerta-vencer');
    if (elVencer) elVencer.textContent = contasAVencer;
    
    const elAtrasada = document.getElementById('fin-alerta-atrasada');
    if (elAtrasada) elAtrasada.textContent = contasAtrasadas;

    // 3. Render Table
    corpo.innerHTML = '';
    if (filtrados.length === 0) {
        empty.style.display = 'block';
        return;
    }
    empty.style.display = 'none';

    filtrados.forEach(item => {
        const tr = document.createElement('tr');
        tr.className = 'dash-card-animate hover-lift';
        tr.style.cursor = 'pointer';
        tr.onclick = (e) => {
            if (e.target.tagName !== 'BUTTON') editarLancamentoFinanceiro(item.id);
        };
        
        // Determina classe do status
        let statusLabel = item.status === 'paga' ? 'Paga' : 'Pendente';
        let statusClass = `status-${item.status}`;
        
        if (item.status === 'pendente' && item.vencimento) {
            if (new Date(item.vencimento) < hoje) {
                statusLabel = 'Atrasada';
                statusClass = 'status-atrasada';
            }
        }

        tr.innerHTML = `
            <td data-label="Data">${new Date(item.data).toLocaleDateString('pt-BR')}</td>
            <td data-label="Descrição"><strong>${item.descricao}</strong></td>
            <td data-label="Categoria"><span class="badge-fonte" style="background: rgba(255,255,255,0.05); border-color: rgba(255,255,255,0.1); color: var(--text-secondary);">${item.categoria}</span></td>
            <td data-label="Tipo"><span class="fin-tipo-badge ${item.tipo}">${item.tipo === 'entrada' ? 'Entrada' : 'Saída'}</span></td>
            <td data-label="Vencimento">${item.vencimento ? new Date(item.vencimento).toLocaleDateString('pt-BR') : '---'}</td>
            <td data-label="Status"><span class="${statusClass}">${statusLabel}</span></td>
            <td data-label="Valor" style="font-weight: 700;">R$ ${parseFloat(item.valor).toLocaleString('pt-BR', {minimumFractionDigits: 2})}</td>
            <td style="text-align: right;">
                ${item.status === 'pendente' ? `<button onclick="marcarComoPago('${item.id}')" class="btn-os-action" title="Marcar como Pago" style="color: #10b981;">✅</button>` : ''}
                <button onclick="excluirLancamentoFinanceiro('${item.id}')" class="btn-os-action" title="Excluir">🗑️</button>
            </td>
        `;
        corpo.appendChild(tr);
    });
}

function setFiltroFinStatus(status) {
    filtroFinStatus = status;
    document.querySelectorAll('[data-status].filter-chip').forEach(c => {
        if (c.getAttribute('data-status') === status) c.classList.add('active');
        else c.classList.remove('active');
    });
    renderizarFinanceiro();
}

function filtrarFinanceiroStatus(status) {
    setFiltroFinStatus(status);
}

function abrirModalFinanceiro(tipo) {
    document.getElementById('form-financeiro').reset();
    document.getElementById('fin-id').value = '';
    document.getElementById('fin-tipo').value = tipo;
    document.getElementById('fin-data').valueAsDate = new Date();
    
    document.getElementById('modal-financeiro-titulo').textContent = tipo === 'entrada' ? '💸 Nova Entrada' : '💸 Nova Saída';
    document.getElementById('modal-financeiro').style.display = 'flex';
}

function fecharModalFinanceiro() {
    document.getElementById('modal-financeiro').style.display = 'none';
}

async function salvarLancamentoFinanceiro(e) {
    if (e) e.preventDefault();
    
    const data = {
        descricao: document.getElementById('fin-descricao').value,
        valor: parseFloat(document.getElementById('fin-valor').value),
        categoria: document.getElementById('fin-categoria').value,
        data: document.getElementById('fin-data').value,
        vencimento: document.getElementById('fin-vencimento').value,
        status: document.getElementById('fin-status').value,
        tipo: document.getElementById('fin-tipo').value
    };

    try {
        const response = await apiFetch('/financeiro', {
            method: 'POST',
            body: JSON.stringify(data)
        });

        if (response.ok) {
            mostrarToast('✅ Lançamento realizado com sucesso!');
            fecharModalFinanceiro();
            carregarFinanceiro();
        }
    } catch (err) {
        console.error(err);
        mostrarToast('Erro ao salvar lançamento.', 'error');
    }
}

async function marcarComoPago(id) {
    try {
        const response = await apiFetch(`/financeiro/${id}`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'paga' })
        });

        if (response.ok) {
            mostrarToast('✅ Lançamento marcado como pago!');
            carregarFinanceiro();
        }
    } catch (err) {
        console.error(err);
    }
}

async function excluirLancamentoFinanceiro(id) {
    if (!confirm('🗑️ Deseja remover este lançamento financeiro?')) return;

    try {
        const response = await apiFetch(`/financeiro/${id}`, {
            method: 'DELETE'
        });

        if (response.ok) {
            mostrarToast('🗑️ Lançamento removido.');
            carregarFinanceiro();
        }
    } catch (err) {
        console.error(err);
    }
}

// ===== BOTAO IMPORTAR XML NFe (Financeiro) =====
// Ligacao via addEventListener (sem onclick inline). O input fica
// escondido com .input-arquivo-oculto (sem display:none) para o
// .click() programatico abrir o seletor de arquivo com confianca.
document.addEventListener('DOMContentLoaded', () => {
    const btnXml = document.getElementById('btn-importar-xml-nfe');
    const inputXml = document.getElementById('input-xml-nfe');
    if (!btnXml) return;
    btnXml.addEventListener('click', () => {
        if (!inputXml) {
            mostrarToast('❌ Importação de XML indisponível: campo de arquivo não encontrado na página.', 'error');
            console.error('❌ [XML] input#input-xml-nfe não encontrado no DOM.');
            return;
        }
        try {
            inputXml.click();
        } catch (err) {
            mostrarToast('❌ Não foi possível abrir o seletor de arquivo. Tente novamente.', 'error');
            console.error('❌ [XML] Falha ao abrir seletor de arquivo:', err);
        }
    });
    if (inputXml) {
        inputXml.addEventListener('change', handleXMLUpload);
    }
});

// ===== LEITOR DE XML NFe =====

function handleXMLUpload(e) {
    const input = e.target;
    const file = input.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
        processarXMLNFe(event.target.result);
    };
    reader.readAsText(file);
    // Limpa o valor para permitir escolher o MESMO arquivo novamente
    // (sem isso o evento 'change' nao dispara na segunda vez).
    input.value = '';
}

function processarXMLNFe(xmlString) {
    try {
        const parser = new DOMParser();
        const xmlDoc = parser.parseFromString(xmlString, "application/xml");

        // Info do Fornecedor
        const emit = xmlDoc.getElementsByTagName("emit")[0];
        const fornecedor = emit?.getElementsByTagName("xNome")[0]?.textContent || "Fornecedor Desconhecido";
        
        // Info da Nota
        const vNF = xmlDoc.getElementsByTagName("vNF")[0]?.textContent || "0";
        const dEmissao = xmlDoc.getElementsByTagName("dhEmi")[0]?.textContent || xmlDoc.getElementsByTagName("dEmi")[0]?.textContent || new Date().toISOString();
        
        // Itens
        const itemsList = [];
        const dets = xmlDoc.getElementsByTagName("det");
        for (let det of dets) {
            const prod = det.getElementsByTagName("prod")[0];
            const nome = prod.getElementsByTagName("xProd")[0].textContent;
            const qtd = parseFloat(prod.getElementsByTagName("qCom")[0].textContent);
            const valorUn = parseFloat(prod.getElementsByTagName("vUnCom")[0].textContent);
            const ref = prod.getElementsByTagName("cProd")[0].textContent;

            const idxExistente = itemsList.findIndex(i => i.ref === ref);
            if (idxExistente !== -1) {
                // Se já existe, soma as quantidades (Tarefa 18)
                itemsList[idxExistente].qtd += qtd;
            } else {
                itemsList.push({ nome, qtd, valorUn, ref });
            }
        }

        dadosExtracaoXML = {
            fornecedor,
            valorTotal: parseFloat(vNF),
            dataEmissao: dEmissao.split('T')[0],
            itens: itemsList
        };

        exibirConfirmacaoXML();
    } catch (err) {
        console.error("Erro ao processar XML:", err);
        mostrarToast("Falha ao ler o arquivo XML. Verifique se é uma NFe válida.", "error");
    }
}

function exibirConfirmacaoXML() {
    const preview = document.getElementById('xml-content-preview');
    if (!preview) return;

    const itemsHTML = dadosExtracaoXML.itens.map((it, idx) => `
        <div class="xml-item-row" style="display: flex; align-items: center; gap: 12px; padding: 10px 0;">
            <input type="checkbox" class="xml-item-check" data-idx="${idx}" checked style="width: 18px; height: 18px; cursor: pointer;">
            <div style="flex: 1;">
                <div style="font-weight: 500;">${it.nome}</div>
                <div style="font-size: 0.8em; color: var(--text-muted);">Ref: ${it.ref}</div>
            </div>
            <div style="text-align: right;">
                <div style="font-weight: 600;">${it.qtd} un</div>
                <div style="font-size: 0.8em; color: var(--text-muted);">R$ ${it.valorUn.toFixed(2)}</div>
            </div>
        </div>
    `).join('');

    preview.innerHTML = `
        <div class="xml-preview-container">
            <div class="xml-preview-header">
                <div>
                    <label>Fornecedor</label>
                    <p><strong>${dadosExtracaoXML.fornecedor}</strong></p>
                </div>
                <div>
                    <label>Valor Total</label>
                    <p class="text-danger" style="font-size: 1.2em; font-weight: 800;">R$ ${dadosExtracaoXML.valorTotal.toFixed(2)}</p>
                </div>
                <div>
                    <label>Data Emissão</label>
                    <p>${new Date(dadosExtracaoXML.dataEmissao).toLocaleDateString('pt-BR')}</p>
                </div>
                <div>
                    <label>Data Vencimento *</label>
                    <input type="date" id="xml-vencimento-input" style="background: rgba(255,255,255,0.08) !important; color: white !important; border: 1px solid var(--border) !important; width: 100% !important; padding: 10px !important; border-radius: 8px; cursor: pointer;">
                </div>
            </div>
            
            <div style="margin: 20px 0; padding: 15px; background: rgba(16,185,129,0.05); border-radius: 8px; border: 1px dashed var(--success);">
                <p style="font-weight: 600; color: var(--success); margin-bottom: 5px;">📦 Integração com Estoque</p>
                <p style="font-size: 0.75em; color: var(--text-muted);">
                    Selecione individualmente na lista abaixo quais peças você deseja adicionar ao seu inventário agora.
                </p>
            </div>

            <label style="font-size: 0.8em; color: var(--text-muted); text-transform: uppercase;">Itens da Nota (${dadosExtracaoXML.itens.length})</label>
            <div class="xml-items-list">
                ${itemsHTML}
            </div>
        </div>
    `;

    document.getElementById('modal-xml-confirmacao').style.display = 'flex';
}

async function confirmarImportacaoXML() {
    const vencimento = document.getElementById('xml-vencimento-input').value;
    const checkboxes = document.querySelectorAll('.xml-item-check');

    if (!vencimento) {
        mostrarToast("Por favor, informe a data de vencimento da nota.", "warning");
        return;
    }

    try {
        // 1. Criar Lançamento Financeiro
        const finData = {
            descricao: `NFe: ${dadosExtracaoXML.fornecedor}`,
            valor: dadosExtracaoXML.valorTotal,
            categoria: 'Fornecedores',
            data: dadosExtracaoXML.dataEmissao,
            vencimento: vencimento,
            status: 'pendente',
            tipo: 'saida'
        };

        const resFin = await apiFetch('/financeiro', {
            method: 'POST',
            body: JSON.stringify(finData)
        });

        if (resFin.ok) {
            // 2. Processar itens selecionados para o estoque
            let itensAdicionados = 0;
            
            for (let cb of checkboxes) {
                if (cb.checked) {
                    const idx = cb.getAttribute('data-idx');
                    const it = dadosExtracaoXML.itens[idx];
                    
                    // Task 9: Verifica se item (com mesma ref) já existe no estoque para somar em vez de criar duplicatas
                    const itemExistente = it.ref ? cacheEstoque.find(item => item.referencia === it.ref) : null;
                    
                    if (itemExistente) {
                        const novaQtd = (Number(itemExistente.quantidade) || 0) + it.qtd;
                        await apiFetch(`/estoque/${itemExistente.id}`, {
                            method: 'PATCH',
                            body: JSON.stringify({ 
                                quantidade: novaQtd,
                                preco_custo: it.valorUn
                            })
                        });
                        // Atualiza localmente
                        itemExistente.quantidade = novaQtd;
                        itemExistente.preco_custo = it.valorUn;
                    } else {
                        const prodEstoque = {
                            nome: it.nome,
                            referencia: it.ref,
                            categoria: 'Peças',
                            quantidade: it.qtd,
                            quantidade_minima: 5,
                            preco_custo: it.valorUn,
                            preco_venda: it.valorUn * 1.5
                        };
                        
                        await apiFetch(`/estoque`, {
                            method: 'POST',
                            body: JSON.stringify(prodEstoque)
                        });
                    }
                    itensAdicionados++;
                }
            }

            if (itensAdicionados > 0) {
                mostrarToast(`✅ Nota importada e ${itensAdicionados} itens adicionados ao estoque!`);
            } else {
                mostrarToast("✅ Nota Fiscal importada com sucesso!");
            }
            
            document.getElementById('modal-xml-confirmacao').style.display = 'none';
            carregarFinanceiro();
            if (itensAdicionados > 0) carregarEstoque();
        }
    } catch (err) {
        console.error(err);
        mostrarToast("Erro durante a importação.", "error");
    }
}

// ==========================================
// INTEGRAÇÃO OS -> FINANCEIRO (ENTREGA)
// ==========================================

function abrirModalPagamentoOS(id, numero, valor) {
    document.getElementById('pg-os-id').value = id;
    document.getElementById('pg-os-numero').textContent = `#${numero}`;
    document.getElementById('pg-os-valor').textContent = `R$ ${parseFloat(valor).toFixed(2)}`;
    
    // Resetar campos
    document.getElementById('pg-metodo').value = 'Pix';
    document.getElementById('pg-parcelas').value = '1';
    toggleParcelasOS();
    
    document.getElementById('modal-pagamento-os').style.display = 'flex';
}

function toggleParcelasOS() {
    const metodo = document.getElementById('pg-metodo').value;
    const container = document.getElementById('pg-parcelas-container');
    container.style.display = (metodo === 'Cartão de Crédito') ? 'block' : 'none';
}

async function processarPagamentoEntrega() {
    const id = document.getElementById('pg-os-id').value;
    const numero = document.getElementById('pg-os-numero').textContent;
    const valorRaw = document.getElementById('pg-os-valor').textContent;
    const valor = parseFloatMoeda(valorRaw);
    const metodo = document.getElementById('pg-metodo').value;
    const parcelas = document.getElementById('pg-parcelas').value;

    const btnConfirmar = document.querySelector('#modal-pagamento-os .btn-confirmar');
    if (btnConfirmar) {
        btnConfirmar.disabled = true;
        btnConfirmar.textContent = '⏳ Processando...';
    }

    if (valor <= 0) {
        mostrarToast("Valor inválido para processamento.", "error");
        if (btnConfirmar) {
            btnConfirmar.disabled = false;
            btnConfirmar.textContent = '✅ Confirmar e Entregar';
        }
        return;
    }

    try {
        mostrarToast("Processando entrega e financeiro...");
        
        // 1. Criar Lançamento Financeiro (Entrada)
        let descricao = `OS ${numero} - ${metodo}`;
        if (metodo === 'Cartão de Crédito' && parseInt(parcelas) > 1) {
            descricao += ` (${parcelas}x)`;
        }

        const finData = {
            descricao: descricao,
            valor: valor,
            categoria: 'Serviços',
            data: new Date().toISOString().split('T')[0],
            vencimento: new Date().toISOString().split('T')[0],
            status: 'paga',
            tipo: 'entrada'
        };

        const resFin = await apiFetch(`/financeiro`, {
            method: 'POST',
            body: JSON.stringify(finData)
        });

        if (!resFin.ok) {
            const errorData = await resFin.json();
            throw new Error(errorData.erro || "Erro ao criar registro financeiro");
        }

        // 2. Mudar status da OS para 'Entregue' apenas APÓS sucesso do financeiro
        const resStatus = await apiFetch(`/orcamento/${id}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: 'Entregue' })
        });

        if (!resStatus.ok) {
            const errData = await resStatus.json();
            throw new Error(errData.erro || "Erro ao atualizar status da OS");
        }

        // 3. Sucesso: Fechar modal e atualizar listas
        mostrarToast("OS Encerrada com sucesso!", "success");
        document.getElementById('modal-pagamento-os').style.display = 'none';
        
        // Atualizar Dashboards
        inicializarDashboard();
        carregarOrdensServico();
        carregarAbaHistorico();

        // INTELIGÊNCIA V8PRO: Detectar Itens de Fidelização
        detectarItensFidelizacao(id);
        
    } catch (err) {
        console.error('❌ [ERRO CRÍTICO ENTREGA]', err);
        mostrarToast("Falha técnica no encerramento: " + err.message, "error");
        
        // Registrar erro no sessionStorage para consulta posterior se necessário
        sessionStorage.setItem('last_os_error', err.message);
        
        if (btnConfirmar) {
            btnConfirmar.disabled = false;
            btnConfirmar.textContent = '✅ Confirmar e Entregar';
        }
    }
}

// ==========================================
// MODO CLARO / ESCURO
// ==========================================

function toggleTheme() {
    const body = document.body;
    const isLight = body.classList.toggle('light-mode');
    const icon = document.getElementById('theme-icon');
    const text = document.getElementById('theme-text');

    if (isLight) {
        if (icon) icon.textContent = '🌙';
        if (text) text.textContent = 'Modo Escuro';
        localStorage.setItem('mechdesk_theme', 'light');
    } else {
        if (icon) icon.textContent = '🌓';
        if (text) text.textContent = 'Modo Claro';
        localStorage.setItem('mechdesk_theme', 'dark');
    }
}

// Inicializar Tema ao Carregar
(function initTheme() {
    const savedTheme = localStorage.getItem('mechdesk_theme');
    if (savedTheme === 'light') {
        document.body.classList.add('light-mode');
        // Precisa aguardar o DOM estar pronto para mudar o ícone
        setTimeout(() => {
            const icon = document.getElementById('theme-icon');
            const text = document.getElementById('theme-text');
            if (icon) icon.textContent = '🌙';
            if (text) text.textContent = 'Modo Escuro';
        }, 100);
    }
})();

// ===== INTELLIGENCE 2.0: FIDELIZAÇÃO (PÓS-VENDA) =====
async function detectarItensFidelizacao(id) {
    try {
        const response = await apiFetch(`/orcamento/${id}`);
        const os = await response.json();
        if (!os || !os.itens) return;

        const itens = typeof os.itens === 'string' ? JSON.parse(os.itens) : os.itens;
        const keywords = ['óleo', 'oleo', 'filtro', 'revisão', 'revisao', 'lubrificante', 'troca'];
        
        let detectado = false;
        itens.forEach(item => {
            const nome = item.descricao ? item.descricao.toLowerCase() : '';
            if (keywords.some(k => nome.includes(k))) detectado = true;
        });

        if (detectado) {
            document.getElementById('fid-orcamento-id').value = id;
            document.getElementById('fid-km-atual').value = os.km_atual || '';
            document.getElementById('modal-fidelizacao').style.display = 'flex';
        } else {
            carregarNotificacoes();
        }
    } catch (err) {
        console.error('Erro ao detectar fidelização:', err);
    }
}

async function salvarDadosFidelizacao() {
    const id = document.getElementById('fid-orcamento-id').value;
    const km = document.getElementById('fid-km-atual').value;
    const data = document.getElementById('fid-proxima-data').value;

    if (!data) {
        mostrarToast("⚠️ Por favor, informe uma data prevista para o retorno.");
        return;
    }

    try {
        await apiFetch(`/orcamento/${id}/fidelizacao`, {
            method: 'PATCH',
            body: JSON.stringify({ km_atual: km, data_proxima_troca: data })
        });

        mostrarToast("✅ Próxima revisão agendada com sucesso!");
        document.getElementById('modal-fidelizacao').style.display = 'none';
        
        // Atualizar radar e notificações
        if (typeof inicializarDashboard === 'function') inicializarDashboard();
        carregarNotificacoes();
    } catch (err) {
        console.error(err);
        mostrarToast("Erro ao salvar dados de fidelização", "error");
    }
}

/**
 * CENTRAL DE GESTÃO DE CLIENTES V8PRO 👑
 */

/**
 * Gerador de senha provisória aleatória
 */
function gerarSenhaProvisoria() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
    let senha = '';
    for (let i = 0; i < 8; i++) {
        senha += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const input = document.getElementById('admin-novo-senha');
    if (input) {
        input.value = senha;
        input.select();
    }
    mostrarToast(`🎲 Senha gerada: ${senha}`, 'info');
}

// Copia a senha provisória mostrada na caixa "Conta criada"
function copiarSenhaCriada() {
    const el = document.getElementById('admin-cred-senha');
    const senha = el ? el.textContent : '';
    if (!senha) return;
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(senha)
            .then(() => mostrarToast('📋 Senha copiada!', 'success'))
            .catch(() => mostrarToast('⚠️ Não consegui copiar — selecione a senha e copie manualmente.', 'warning'));
    } else {
        mostrarToast('⚠️ Selecione a senha e copie manualmente.', 'warning');
    }
}

// Fecha a caixa de acesso criado (e o formulário de criar cliente)
function fecharCredenciaisCriadas() {
    const box = document.getElementById('admin-credenciais-criadas');
    if (box) box.style.display = 'none';
    toggleAdminCreateForm();
}

// Cache de usuários admin para busca local
let adminUsersCache = [];

async function abrirAdminModal() {
    const modal = document.getElementById('admin-modal');
    if (modal) {
        modal.style.display = 'flex';
        carregarUsuariosAdmin();
    }
}

function fecharAdminModal() {
    const modal = document.getElementById('admin-modal');
    if (modal) modal.style.display = 'none';
}

function toggleAdminCreateForm() {
    const container = document.getElementById('admin-create-form-container');
    const arrow = document.getElementById('admin-create-arrow');
    if (!container) return;

    const isVisible = container.style.display !== 'none';
    container.style.display = isVisible ? 'none' : 'block';
    if (arrow) arrow.classList.toggle('open', !isVisible);
}

/**
 * Parsear timestamp do Firestore/ISO de forma segura (fix NaN)
 */
function parseAdminTimestamp(val) {
    if (!val) return null;
    // Firestore Timestamp object { _seconds, _nanoseconds }
    if (typeof val === 'object' && (val._seconds || val.seconds)) {
        const sec = val._seconds || val.seconds;
        return new Date(sec * 1000);
    }
    // ISO string ou outro formato
    const d = new Date(val);
    return isNaN(d.getTime()) ? null : d;
}

/**
 * Calcular dias restantes (30 dias a partir da criação)
 */
function calcularDiasRestantes(dataCriacao) {
    const data = parseAdminTimestamp(dataCriacao);
    if (!data) return { dias: '---', class: '' };

    const diffMs = new Date() - data;
    const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
    const restantes = Math.max(0, 30 - diffDays);

    let cls = 'ok';
    if (restantes <= 0) cls = 'critical';
    else if (restantes <= 5) cls = 'warning';

    return { dias: restantes, class: cls, expirado: restantes <= 0 };
}

async function carregarUsuariosAdmin() {
    const list = document.getElementById('admin-users-list');
    const emptyState = document.getElementById('admin-empty');
    if (!list) return;
    list.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:30px;">⌛ Carregando clientes da nuvem...</td></tr>';
    if (emptyState) emptyState.style.display = 'none';
    
    try {
        const resp = await apiFetch('/admin/usuarios');
        if (!resp.ok) throw new Error("Sem permissão ou erro no servidor");
        
        const usuarios = await resp.json();
        adminUsersCache = usuarios;
        renderizarTabelaAdmin(usuarios);

    } catch (e) {
        list.innerHTML = `<tr><td colspan="5" style="color:#ef4444;text-align:center;padding:30px;">❌ Erro ao carregar: ${e.message}</td></tr>`;
    }
}

function renderizarTabelaAdmin(usuarios) {
    const list = document.getElementById('admin-users-list');
    const emptyState = document.getElementById('admin-empty');
    if (!list) return;

    // KPI counters
    let totalUsers = usuarios.length;
    let activeUsers = 0;
    let blockedUsers = 0;
    let expiredUsers = 0;

    list.innerHTML = '';

    if (totalUsers === 0) {
        if (emptyState) emptyState.style.display = 'block';
        updateAdminKPIs(0, 0, 0, 0);
        return;
    }
    if (emptyState) emptyState.style.display = 'none';

    usuarios.forEach(u => {
        const diasInfo = calcularDiasRestantes(u.data_criacao);
        const isActive = !!u.ativo;
        const isExpired = diasInfo.expirado && isActive;
        const isBlocked = !isActive;
        const isAdmin = u.email === 'tecsanderson42@gmail.com';
        const hasResetPending = !!u.reset_obrigatorio;

        // Count KPIs
        if (isBlocked) blockedUsers++;
        else if (isExpired) expiredUsers++;
        else if (isActive) activeUsers++;

        // Status chip
        let statusHTML = '';
        if (isBlocked) {
            statusHTML = '<span class="admin-status-chip blocked">🚫 Bloqueado</span>';
        } else if (isExpired) {
            statusHTML = '<span class="admin-status-chip expired">⏰ Expirado</span>';
        } else if (hasResetPending) {
            statusHTML = '<span class="admin-status-chip reset-pending">🔑 Reset Pendente</span>';
        } else {
            statusHTML = '<span class="admin-status-chip active">✅ Ativo</span>';
        }

        // Dias display
        const diasDisplay = diasInfo.dias === '---' 
            ? '<span class="admin-days" style="color: var(--text-muted);">---</span>'
            : `<span class="admin-days ${diasInfo.class}">${diasInfo.dias} dias</span>`;

        // Data criação formatada
        const dataCriacao = parseAdminTimestamp(u.data_criacao);
        const dataCriacaoStr = dataCriacao 
            ? dataCriacao.toLocaleDateString('pt-BR') 
            : '---';

        // Oficina name
        const oficina = u.nome_oficina || (isAdmin ? '👑 Administrador V8PRO' : 'Usuário Cloud');
        const oficinaClass = isAdmin ? 'is-admin' : '';

        const row = document.createElement('tr');
        row.setAttribute('data-email', u.email);
        row.setAttribute('data-oficina', oficina.toLowerCase());
        row.innerHTML = `
            <td>
                <div class="admin-client-info">
                    <span class="admin-client-email">${u.email}</span>
                    <span class="admin-client-oficina ${oficinaClass}">${oficina}</span>
                </div>
            </td>
            <td>${statusHTML}</td>
            <td>${diasDisplay}</td>
            <td style="color: var(--text-muted); font-size: 0.85em;">${dataCriacaoStr}</td>
            <td>
                <div class="admin-actions">
                    ${!isAdmin ? `
                        <button onclick="toggleAdminUser('${u.email}', ${u.ativo})" 
                            class="admin-action-btn ${isActive ? 'btn-toggle-active' : 'btn-toggle-blocked'}" 
                            title="${isActive ? 'Bloquear Acesso' : 'Ativar Acesso'}">
                            ${isActive ? '🚫' : '✅'}
                        </button>
                        <button onclick="renovarAdminUser('${u.email}')" 
                            class="admin-action-btn btn-renew" title="Renovar +30 dias">
                            ⏳
                        </button>
                        <button onclick="resetSenhaCliente('${u.email}')" 
                            class="admin-action-btn btn-reset" title="Forçar Reset de Senha">
                            🔑
                        </button>
                        <button onclick="excluirCliente('${u.email}')" 
                            class="admin-action-btn btn-delete" title="Excluir Cliente">
                            🗑️
                        </button>
                    ` : `
                        <span style="font-size: 0.8em; color: #fbbf24; font-weight: 600;">OWNER</span>
                    `}
                </div>
            </td>
        `;
        list.appendChild(row);
    });

    updateAdminKPIs(totalUsers, activeUsers, blockedUsers, expiredUsers);
}

function updateAdminKPIs(total, active, blocked, expired) {
    const el = (id) => document.getElementById(id);
    if (el('admin-total-users')) el('admin-total-users').textContent = total;
    if (el('admin-active-users')) el('admin-active-users').textContent = active;
    if (el('admin-blocked-users')) el('admin-blocked-users').textContent = blocked;
    if (el('admin-expired-users')) el('admin-expired-users').textContent = expired;
}

/**
 * Busca/Filtro local na tabela
 */
function filtrarClientesAdmin() {
    const termo = (document.getElementById('admin-busca-cliente')?.value || '').toLowerCase().trim();
    
    if (!termo) {
        renderizarTabelaAdmin(adminUsersCache);
        return;
    }

    const filtrados = adminUsersCache.filter(u => {
        return u.email.toLowerCase().includes(termo) || 
               (u.nome_oficina && u.nome_oficina.toLowerCase().includes(termo));
    });

    renderizarTabelaAdmin(filtrados);
}

/**
 * Criar novo cliente via admin
 */
async function criarNovoCliente(event) {
    event.preventDefault();
    
    const email = document.getElementById('admin-novo-email').value.trim();
    const senha = document.getElementById('admin-novo-senha').value;
    const nomeOficina = document.getElementById('admin-novo-oficina').value.trim();
    const btn = document.getElementById('btn-admin-criar-submit');

    if (!email || !senha) {
        mostrarToast('⚠️ Preencha e-mail e senha.', 'warning');
        return;
    }

    if (senha.length < 6) {
        mostrarToast('⚠️ Senha deve ter no mínimo 6 caracteres.', 'warning');
        return;
    }

    const originalText = btn.textContent;
    btn.textContent = '⏳ Criando conta...';
    btn.disabled = true;

    try {
        const resp = await apiFetch('/admin/criar-usuario', {
            method: 'POST',
            body: JSON.stringify({ email, senha, nome_oficina: nomeOficina })
        });

        const data = await resp.json();

        if (resp.ok) {
            mostrarToast(`✅ Cliente criado com sucesso: ${email}`, 'success');
            // Mostra o acesso criado para o admin anotar/enviar ao
            // cliente — antes o formulário era limpo e a senha se
            // perdia (o admin não lembrava mais qual tinha usado).
            const box = document.getElementById('admin-credenciais-criadas');
            if (box) {
                document.getElementById('admin-cred-email').textContent = email;
                document.getElementById('admin-cred-senha').textContent = data.senha || senha;
                document.getElementById('admin-cred-aviso').textContent = data.parcial
                    ? ('⚠️ ' + (data.aviso || 'Cadastro incompleto — a conta de login foi criada.'))
                    : 'O cliente será obrigado a trocar essa senha no primeiro login.';
                box.style.display = 'block';
            }
            // Limpar o formulário, mas manter a caixa de acesso visível
            document.getElementById('admin-novo-email').value = '';
            document.getElementById('admin-novo-senha').value = '';
            document.getElementById('admin-novo-oficina').value = '';
            // Recarregar lista (sem fechar o formulário: a caixa de
            // acesso está dentro dele)
            carregarUsuariosAdmin();
        } else {
            mostrarToast(`❌ ${data.erro}`, 'error');
        }
    } catch (e) {
        console.error('Erro ao criar cliente:', e);
        mostrarToast('❌ Erro na comunicação com o servidor.', 'error');
    }

    btn.textContent = originalText;
    btn.disabled = false;
}

async function toggleAdminUser(email, statusAtual) {
    if (!confirm(`Deseja ${statusAtual ? 'BLOQUEAR' : 'ATIVAR'} o acesso de ${email}?`)) return;
    try {
        const resp = await apiFetch('/admin/toggle-status', {
            method: 'POST',
            body: JSON.stringify({ email, ativo: statusAtual ? 0 : 1 })
        });
        if (resp.ok) {
            mostrarToast(`✅ ${statusAtual ? 'Acesso bloqueado' : 'Acesso ativado'} para ${email}`);
            carregarUsuariosAdmin();
        } else {
            const err = await resp.json();
            mostrarToast('❌ Erro: ' + err.erro, 'error');
        }
    } catch (e) { 
        console.error(e); 
        mostrarToast('❌ Erro na comunicação com o servidor.', 'error');
    }
}

async function renovarAdminUser(email) {
    if (!confirm(`Confirmar renovação de +30 dias para ${email}?`)) return;
    try {
        const resp = await apiFetch('/admin/toggle-status', {
            method: 'POST',
            body: JSON.stringify({ email, ativo: 1, renovar: true })
        });
        if (resp.ok) {
            mostrarToast('✅ Assinatura renovada com sucesso (+30 dias).');
            carregarUsuariosAdmin();
        } else {
            const err = await resp.json();
            mostrarToast('❌ Erro: ' + err.erro, 'error');
        }
    } catch (e) { 
        console.error(e);
        mostrarToast('❌ Erro na comunicação com o servidor.', 'error');
    }
}

async function resetSenhaCliente(email) {
    if (!confirm(`Forçar troca de senha para ${email}?\n\nO cliente será obrigado a definir uma nova senha no próximo login.`)) return;
    try {
        const resp = await apiFetch('/admin/reset-senha', {
            method: 'POST',
            body: JSON.stringify({ email })
        });
        if (resp.ok) {
            mostrarToast(`🔑 Reset de senha ativado para ${email}. O cliente precisará trocar no próximo login.`);
            carregarUsuariosAdmin();
        } else {
            const err = await resp.json();
            mostrarToast('❌ Erro: ' + err.erro, 'error');
        }
    } catch (e) {
        console.error(e);
        mostrarToast('❌ Erro na comunicação.', 'error');
    }
}

async function excluirCliente(email) {
    if (!confirm(`⚠️ ATENÇÃO: Deseja EXCLUIR permanentemente a conta de ${email}?\n\nEsta ação NÃO pode ser desfeita!`)) return;
    if (!confirm(`Tem certeza ABSOLUTA? Todos os dados do cliente serão perdidos.`)) return;
    
    try {
        const resp = await apiFetch(`/admin/usuario/${encodeURIComponent(email)}`, {
            method: 'DELETE'
        });
        if (resp.ok) {
            mostrarToast(`🗑️ Cliente ${email} removido permanentemente.`, 'warning');
            carregarUsuariosAdmin();
        } else {
            const err = await resp.json();
            mostrarToast('❌ Erro: ' + err.erro, 'error');
        }
    } catch (e) {
        console.error(e);
        mostrarToast('❌ Erro na comunicação.', 'error');
    }
}

// Vincula o botão admin
document.addEventListener('DOMContentLoaded', () => {
    const btnAdmin = document.getElementById('btn-admin-panel');
    if (btnAdmin) {
        btnAdmin.onclick = abrirAdminModal;
    }
});

/* === CENTRO DE OPERAÇÕES V8PRO === */

async function inicializarDashboard() {
    console.log("🎯 [DASH] Inicializando Centro de Operações...");
    
    // Saudação dinâmica
    const hora = new Date().getHours();
    let saudacao = 'Boa noite';
    if (hora >= 5 && hora < 12) saudacao = 'Bom dia';
    else if (hora >= 12 && hora < 18) saudacao = 'Boa tarde';
    
    const saudEl = document.getElementById('dash-saudacao');
    if (saudEl) saudEl.textContent = saudacao;

    // Data formatada
    const dateEl = document.getElementById('dash-date-display');
    if (dateEl) {
        dateEl.textContent = new Date().toLocaleDateString('pt-BR', { 
            weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' 
        });
    }

    // Relógio em tempo real
    if (!window.dashClockInterval) {
        window.dashClockInterval = setInterval(() => {
            const clock = document.getElementById('dash-real-time-clock');
            if (clock) clock.textContent = new Date().toLocaleTimeString('pt-BR');
        }, 1000);
    }

    try {
        // Carregar dados simultaneamente
        const [kpiRes, finRes, estRes, orcRes] = await Promise.all([
            apiFetch("/dashboard/kpi").then(r => r.json()).catch(() => ({})),
            apiFetch("/financeiro").then(r => r.json()).catch(() => []),
            apiFetch("/estoque").then(r => r.json()).catch(() => []),
            apiFetch("/orcamentos").then(r => r.json()).catch(() => [])
        ]);

        const agora = new Date();
        const mesAtual = agora.getMonth();
        const anoAtual = agora.getFullYear();
        const hojeStr = agora.toISOString().split('T')[0];

        // ===== KPIs =====
        
        // Faturamento do Mês
        const receitaMes = kpiRes.faturamento || 0;
        
        // Receita de Hoje
        const receitaHoje = finRes.filter(f => f.tipo === 'entrada' && f.status === 'paga' && f.data && f.data.startsWith(hojeStr))
                                .reduce((acc, f) => acc + (f.valor || 0), 0);

        // Ticket Médio
        const ticketMedio = kpiRes.ticket_medio || 0;

        // Taxa de Conversão
        const taxaConversao = kpiRes.conversao || 0;

        const setKPI = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
        // Números contam até o valor final (efeito premium do dashboard)
        const animarKPI = (id, valorFinal, formatador) => {
            const el = document.getElementById(id);
            if (!el) return;
            if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = formatador(valorFinal); return; }
            const inicio = performance.now();
            const duracao = 700;
            const passo = (agora) => {
                const p = Math.min(1, (agora - inicio) / duracao);
                const suave = 1 - Math.pow(1 - p, 3);
                el.textContent = formatador(valorFinal * suave);
                if (p < 1) requestAnimationFrame(passo);
            };
            requestAnimationFrame(passo);
        };
        const brl = (v) => `R$ ${v.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;
        animarKPI('kpi-receita-mes', receitaMes, brl);
        animarKPI('kpi-receita-hoje', receitaHoje, brl);
        animarKPI('kpi-ticket-medio', ticketMedio, brl);
        animarKPI('kpi-taxa-conversao', taxaConversao, (v) => `${Math.round(v)}%`);

        // ===== PIPELINE DE SERVIÇOS =====
        const stats = { pendente: 0, execucao: 0, pecas: 0, entregue: 0 };
        orcRes.forEach(o => {
            const s = o.status || 'Pendente';
            if (s === 'Pendente') stats.pendente++;
            else if (s === 'Em Execução') stats.execucao++;
            else if (s === 'Aguardando Peças') stats.pecas++;
            
            const df = new Date(o.data_criacao);
            if (s === 'Entregue' && df.getMonth() === mesAtual && df.getFullYear() === anoAtual) stats.entregue++;
        });

        const totalPipeline = Math.max(1, stats.pendente + stats.execucao + stats.pecas + stats.entregue);
        setKPI('pipe-pendentes', stats.pendente);
        setKPI('pipe-execucao', stats.execucao);
        setKPI('pipe-aguardando', stats.pecas);
        setKPI('pipe-entregues', stats.entregue);

        const setFill = (id, val) => { const el = document.getElementById(id); if (el) el.style.width = `${(val / totalPipeline) * 100}%`; };
        setFill('pipe-fill-pendentes', stats.pendente);
        setFill('pipe-fill-execucao', stats.execucao);
        setFill('pipe-fill-aguardando', stats.pecas);
        setFill('pipe-fill-entregues', stats.entregue);

        // ===== PÁTIO DE VEÍCULOS (INTERATIVO) =====
        const veiculosDiv = document.getElementById('dash-veiculos-oficina');
        const countVeiculos = document.getElementById('dash-count-veiculos');
        const ativos = orcRes.filter(o => ['Em Execução', 'Aguardando Peças', 'Finalizado'].includes(o.status));
        
        if (veiculosDiv) {
            if (ativos.length === 0) {
                veiculosDiv.innerHTML = '<div class="dash-empty-mini">Nenhum veículo em serviço</div>';
            } else {
                veiculosDiv.innerHTML = ativos.map(o => `
                    <div class="dash-veiculo-item" onclick="abrirOSParaVer('${o.id}')" style="cursor:pointer;">
                        <div style="display: flex; align-items: center;">
                            <span class="dash-veiculo-placa">${(o.veiculo_placa || '---').toUpperCase()}</span>
                            <div style="display: flex; flex-direction: column;">
                                <span style="color: white; font-weight: 700; font-size: 0.9em;">${o.veiculo_modelo || 'Veículo'}</span>
                                <span style="color: var(--text-muted); font-size: 0.75em;">${o.cliente || 'Consumidor'}</span>
                            </div>
                        </div>
                        <span class="dash-veiculo-status status-${o.status === 'Finalizado' ? 'done' : (o.status === 'Aguardando Peças' ? 'wait' : 'exec')}">
                            ${o.status === 'Aguardando Peças' ? 'Peças' : (o.status === 'Finalizado' ? 'Pronto' : 'Execução')}
                        </span>
                    </div>
                `).join('');
            }
            if (countVeiculos) countVeiculos.textContent = ativos.length;
        }

        // ===== RADAR DE ALERTAS (INTERATIVO) =====
        const alertasDiv = document.getElementById('dash-alertas-container');
        if (alertasDiv) {
            const alertas = [];
            const critico = estRes.filter(e => (Number(e.quantidade) || 0) <= (Number(e.estoque_minimo) || 2));
            if (critico.length > 0) alertas.push({ icon: '📦', title: `${critico.length} Estoque Baixo`, desc: 'Clique para gerenciar', type: 'alert-danger' });
            
            // Adicionar Alertas de Óleo no Radar se houver
            const alertasOleo = await gerarAlertasTrocaOleo();
            if (alertasOleo.length > 0) alertas.push({ icon: '🛢️', title: `${alertasOleo.length} Trocas de Óleo`, desc: 'Fidelização pendente', type: 'alert-warning' });

            if (alertas.length === 0) {
                alertasDiv.innerHTML = '<div class="dash-empty-mini" onclick="document.querySelector(\'[data-tab=notificacoes]\').click()" style="cursor:pointer">✅ Tudo em dia!</div>';
            } else {
                alertasDiv.innerHTML = alertas.map(a => `
                    <div class="dash-alert-item ${a.type}" onclick="document.querySelector(\'[data-tab=notificacoes]\').click()" style="cursor:pointer; background: rgba(255,255,255,0.02); border: 1px solid rgba(255,255,255,0.05); border-radius: 16px; padding: 12px; margin-bottom: 8px; display: flex; align-items: center; gap: 12px;">
                        <span style="font-size: 1.5em;">${a.icon}</span>
                        <div style="display: flex; flex-direction: column;">
                            <span style="color: white; font-weight: 700; font-size: 0.9em;">${a.title}</span>
                            <span style="color: var(--text-muted); font-size: 0.75em;">${a.desc}</span>
                        </div>
                    </div>
                `).join('');
            }
        }

        // ===== ATIVIDADE RECENTE (ULTRA COMPACTO) =====
        const atividadeDiv = document.getElementById('dash-atividade-recente');
        if (atividadeDiv) {
            const recentes = orcRes.sort((a, b) => new Date(b.data_criacao || 0) - new Date(a.data_criacao || 0)).slice(0, 5);
            if (recentes.length === 0) {
                atividadeDiv.innerHTML = '<div class="dash-empty-mini">Sem atividade recente</div>';
            } else {
                atividadeDiv.innerHTML = recentes.map(o => `
                    <div class="dash-atividade-item" onclick="editarOrcamento('${o.id}')" style="cursor:pointer; padding: 4px 8px; margin-bottom: 2px; border-bottom: 1px solid rgba(255,255,255,0.03); display: flex; justify-content: space-between; align-items: center;">
                        <div style="display: flex; flex-direction: column; gap: 0;">
                            <span style="color: white; font-weight: 700; font-size: 0.8em;">${o.cliente || 'Cliente'}</span>
                            <span style="color: var(--text-muted); font-size: 0.65em;">${o.veiculo_modelo || ''} · ${o.status || 'Pendente'}</span>
                        </div>
                        <span style="color: var(--accent); font-weight: 800; font-size: 0.8em;">R$ ${parseFloat(o.valor_total || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</span>
                    </div>
                `).join('');
            }
        }

        // ===== PRIORIDADES DE REPOSIÇÃO =====
        const topDiv = document.getElementById('dash-top-servicos');
        if (topDiv) {
            const paraRepor = estRes.filter(i => (Number(i.quantidade) || 0) <= (Number(i.estoque_minimo) || 2)).sort((a, b) => (a.quantidade || 0) - (b.quantidade || 0)).slice(0, 5);
            if (paraRepor.length === 0) {
                topDiv.innerHTML = '<div class="dash-empty-mini">✅ Estoque abastecido</div>';
            } else {
                topDiv.innerHTML = `<div style="margin-bottom: 10px; font-size: 0.7em; color: var(--text-muted); text-transform: uppercase;">🚨 Reposição</div>` + paraRepor.map(i => `
                    <div class="dash-top-item" onclick="document.querySelector(\'[data-tab=estoque]\').click()" style="cursor:pointer">
                        <span class="dash-top-name">${i.nome}</span>
                        <span class="dash-top-count" style="color:var(--danger)">${i.quantidade || 0} un.</span>
                    </div>
                `).join('');
            }
        }

        renderizarGraficoFinanceiroV8(finRes);
    } catch (e) {
        console.error("❌ [DASH] Erro:", e);
    }
}

function abrirOSParaVer(id) {
    document.querySelector('[data-tab="ordemServiços"]').click();
}



function renderizarGraficoFinanceiroV8(dados) {
    const chartDiv = document.getElementById('chart-financeiro-v8');
    if (!chartDiv || !Array.isArray(dados)) return;
    chartDiv.innerHTML = "";

    const dias = [];
    const valoresEntradas = [];
    const valoresSaidas = [];
    const hoje = new Date();
    
    for (let i = 6; i >= 0; i--) {
        const d = new Date();
        d.setDate(hoje.getDate() - i);
        const dStr = d.toISOString().split("T")[0];
        dias.push(d.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" }));
        
        const somaEntrada = dados.filter(f => f.data && f.data.startsWith(dStr) && f.tipo === "entrada").reduce((acc, f) => acc + (f.valor || 0), 0);
        const somaSaida = dados.filter(f => f.data && f.data.startsWith(dStr) && f.tipo === "saida").reduce((acc, f) => acc + (f.valor || 0), 0);
        valoresEntradas.push(somaEntrada);
        valoresSaidas.push(somaSaida);
    }

    const options = {
        series: [
            { name: "Entradas", data: valoresEntradas },
            { name: "Saídas", data: valoresSaidas }
        ],
        chart: { 
            type: "area", 
            height: 280, 
            toolbar: { show: false }, 
            background: "transparent",
            animations: { enabled: true, easing: 'easeinout', speed: 800 }
        },
        colors: ["#f97316", "#ef4444"],
        dataLabels: { enabled: false },
        stroke: { curve: "smooth", width: 3 },
        fill: { 
            type: "gradient", 
            gradient: { 
                shadeIntensity: 1, 
                opacityFrom: 0.5, 
                opacityTo: 0.05
            } 
        },
        xaxis: { 
            categories: dias, 
            axisBorder: { show: false }, 
            labels: { style: { colors: "#94a3b8", fontWeight: 600 } } 
        },
        yaxis: { labels: { style: { colors: "#94a3b8" }, formatter: (v) => `R$ ${v.toFixed(0)}` } },
        grid: { borderColor: "rgba(255,255,255,0.05)", strokeDashArray: 4 },
        markers: { size: 4, hover: { size: 6 } },
        tooltip: { theme: 'dark', y: { formatter: (v) => `R$ ${v.toFixed(2)}` } },
        legend: { labels: { colors: '#94a3b8' }, position: 'top' }
    };

    const chart = new ApexCharts(chartDiv, options);
    chart.render();
}
// =============================================
// ASSISTENTE INTELIGENTE DE VEÍCULOS
// =============================================

let VEICULO_DATABASE = {
    "VW": {
        "Gol": ["1.0", "1.6"],
        "Fox": ["1.0", "1.6"],
        "Polo": ["1.0 TSI", "1.6 MSI"],
        "Saveiro": ["1.6"]
    },
    "Fiat": {
        "Palio": ["1.0", "1.4"],
        "Uno": ["1.0", "1.4"],
        "Strada": ["1.3", "1.4"],
        "Argo": ["1.0", "1.3"]
    },
    "GM - Chevrolet": {
        "Onix": ["1.0", "1.0 Turbo"],
        "Prisma": ["1.0", "1.4"],
        "S10": ["2.8 Diesel", "2.4 Flex"]
    },
    "Ford": {
        "Ka": ["1.0", "1.5"],
        "Fiesta": ["1.0", "1.6"],
        "EcoSport": ["1.6", "2.0"]
    },
    "Toyota": {
        "Corolla": ["1.8", "2.0"],
        "Hilux": ["2.8 Diesel", "2.7 Flex"]
    },
    "Honda": {
        "Civic": ["2.0", "1.5 Turbo"],
        "Fit": ["1.4", "1.5"]
    }
};

// Carrega banco de dados customizado (Aprendizado)
async function carregarVeiculoDatabase() {
    try {
        const resp = await apiFetch('/veiculo-database');
        if (resp.ok) {
            const extra = await resp.json();
            // Merge com o padrão
            Object.assign(VEICULO_DATABASE, extra);
        }
    } catch (e) { console.log("Usando banco padrão"); }
}

function abrirModalVeiculoManual() {
    const modal = document.getElementById('modal-veiculo-manual');
    if (!modal) return;
    
    modal.style.display = 'flex';
    
    // Preencher Marcas
    const manMarca = document.getElementById('man-marca');
    manMarca.innerHTML = '<option value="">Selecione a marca...</option>';
    
    const marcasSorted = Object.keys(VEICULO_DATABASE).sort();
    marcasSorted.forEach(m => {
        manMarca.innerHTML += `<option value="${m}">${m}</option>`;
    });
    manMarca.innerHTML += `<option value="OUTRA">+ Cadastrar Nova Marca...</option>`;

    // Resetar outros
    document.getElementById('man-modelo').innerHTML = '<option value="">Selecione a marca primeiro...</option>';
    document.getElementById('man-ano').innerHTML = '<option value="">Selecione...</option>';
    const anoSel = document.getElementById('man-ano');
    const anoAtual = new Date().getFullYear();
    for (let i = anoAtual + 1; i >= 1970; i--) {
        anoSel.innerHTML += `<option value="${i}">${i}</option>`;
    }
}

function fecharModalVeiculoManual() {
    document.getElementById('modal-veiculo-manual').style.display = 'none';
}

let promptResolve = null;

function customPrompt(titulo, label, placeholder = "") {
    return new Promise((resolve) => {
        const modal = document.getElementById('modal-prompt');
        const input = document.getElementById('prompt-input');
        const tit = document.getElementById('prompt-titulo');
        const lbl = document.getElementById('prompt-label');

        if (!modal || !input) return resolve(null);

        tit.textContent = titulo;
        lbl.textContent = label;
        input.placeholder = placeholder;
        input.value = "";
        
        modal.style.display = 'flex';
        input.focus();
        
        promptResolve = resolve;
    });
}

function fecharPromptModal(valor = null) {
    document.getElementById('modal-prompt').style.display = 'none';
    if (promptResolve) {
        promptResolve(valor);
        promptResolve = null;
    }
}

function confirmarPromptModal() {
    const valor = document.getElementById('prompt-input').value.trim();
    if (valor) {
        fecharPromptModal(valor);
    } else {
        mostrarToast("Por favor, digite um valor.", "warning");
    }
}

async function atualizarModelosManual(marca) {
    if (marca === "OUTRA") {
        const nova = await customPrompt("Nova Montadora", "Digite o nome da nova Montadora:", "Ex: Ferrari");
        if (nova) {
            const novaUpper = nova.toUpperCase();
            VEICULO_DATABASE[novaUpper] = {};
            abrirModalVeiculoManual(); // Recarrega
            document.getElementById('man-marca').value = novaUpper;
            atualizarModelosManual(novaUpper);
        } else {
            document.getElementById('man-marca').value = "";
        }
        return;
    }

    const sel = document.getElementById('man-modelo');
    sel.innerHTML = '<option value="">Selecione o modelo...</option>';
    
    if (VEICULO_DATABASE[marca]) {
        const modelos = Object.keys(VEICULO_DATABASE[marca]).sort();
        modelos.forEach(mod => {
            sel.innerHTML += `<option value="${mod}">${mod}</option>`;
        });
    }
    sel.innerHTML += `<option value="OUTRO">+ Cadastrar Novo Modelo...</option>`;
}

async function atualizarMotoresManual(modelo) {
    const marca = document.getElementById('man-marca').value;
    if (modelo === "OUTRO") {
        const novo = await customPrompt("Novo Modelo", "Digite o nome do novo Modelo:", "Ex: F40");
        if (novo) {
            const novoUpper = novo.toUpperCase();
            if (!VEICULO_DATABASE[marca]) VEICULO_DATABASE[marca] = {};
            VEICULO_DATABASE[marca][novoUpper] = [];
            atualizarModelosManual(marca);
            document.getElementById('man-modelo').value = novoUpper;
            atualizarMotoresManual(novoUpper);
        } else {
            document.getElementById('man-modelo').value = "";
        }
        return;
    }

    const sel = document.getElementById('man-motor');
    sel.innerHTML = '<option value="">Selecione o motor...</option>';
    
    if (VEICULO_DATABASE[marca] && VEICULO_DATABASE[marca][modelo]) {
        VEICULO_DATABASE[marca][modelo].forEach(mot => {
            sel.innerHTML += `<option value="${mot}">${mot}</option>`;
        });
    }
    sel.innerHTML += `<option value="OUTRO">+ Cadastrar Novo Motor...</option>`;
}

// Intercepta o "OUTRO" motor
document.addEventListener('change', async (e) => {
    if (e.target.id === 'man-motor' && e.target.value === 'OUTRO') {
        const novo = await customPrompt("Novo Motor", "Digite a motorização:", "Ex: 2.0 16v");
        if (novo) {
            const novoUpper = novo.toUpperCase();
            const marca = document.getElementById('man-marca').value;
            const modelo = document.getElementById('man-modelo').value;
            if (!VEICULO_DATABASE[marca][modelo].includes(novoUpper)) {
                VEICULO_DATABASE[marca][modelo].push(novoUpper);
            }
            atualizarMotoresManual(modelo);
            document.getElementById('man-motor').value = novoUpper;
        } else {
            document.getElementById('man-motor').value = "";
        }
    }
});

async function salvarVeiculoManual(event) {
    event.preventDefault();
    const placa = document.getElementById('man-placa').value.toUpperCase();
    const marca = document.getElementById('man-marca').value;
    const modelo = document.getElementById('man-modelo').value;
    const motor = document.getElementById('man-motor').value;
    const ano = document.getElementById('man-ano').value;
    const cor = document.getElementById('man-cor').value;

    const vData = {
        placa, marca, modelo, motor, ano, cor,
        fonte: 'Manual'
    };

    try {
        const resp = await apiFetch('/veiculo', {
            method: 'POST',
            body: JSON.stringify(vData)
        });
        
        // Sincroniza o aprendizado na nuvem para não perder
        await apiFetch('/veiculo-database', {
            method: 'POST',
            body: JSON.stringify(VEICULO_DATABASE)
        });

        mostrarToast('✅ Veículo registrado com sucesso!', 'success');
        fecharModalVeiculoManual();
        
        // Simula uma busca com a nova placa para preencher o orçamento
        document.getElementById('orcamento-placa-input').value = placa;
        buscarVeiculo();

    } catch (e) {
        console.error(e);
        mostrarToast('Erro ao registrar veículo.', 'error');
    }
}

// ==========================================
// OCR - ASSISTENTE DE IMPORTAÇÃO (BLOCO 6)
// ==========================================
document.addEventListener('DOMContentLoaded', () => {
    const pasteArea = document.getElementById('paste-area-ia');
    const preview = document.getElementById('ocr-preview');
    const loader = document.getElementById('ocr-loader');

    if (pasteArea) {
        pasteArea.addEventListener('paste', async (e) => {
            const items = (e.clipboardData || e.originalEvent.clipboardData).items;
            let imageFile = null;

            for (let item of items) {
                if (item.type.indexOf('image') === 0) {
                    imageFile = item.getAsFile();
                    break;
                }
            }

            if (imageFile) {
                e.preventDefault(); // Previne o comportamento padrão
                
                // Mostra preview da imagem
                const reader = new FileReader();
                reader.onload = (event) => {
                    preview.src = event.target.result;
                    preview.style.display = 'block';
                    pasteArea.style.display = 'none';
                };
                reader.readAsDataURL(imageFile);

                // Inicia OCR
                loader.style.display = 'flex';
                try {
                    // Usa Tesseract.js (carregado via CDN no index.html)
                    const result = await Tesseract.recognize(imageFile, 'por', {
                        logger: m => console.log('OCR Progresso:', m),
                        preserve_interword_spaces: '1'
                    });
                    
                    // Coloca o texto extraído no textarea
                    pasteArea.value = limparTextoOCR(result.data.text);
                    mostrarToast('✅ Texto extraído da imagem com sucesso!', 'success');
                } catch (error) {
                    console.error('Erro no OCR:', error);
                    mostrarToast('❌ Falha ao extrair texto da imagem.', 'error');
                } finally {
                    loader.style.display = 'none';
                    preview.style.display = 'none';
                    pasteArea.style.display = 'block';
                }
            }
        });
    }
});
