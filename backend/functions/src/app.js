// app.js — ÚNICA fonte do app Express do V8PRO.
//
// Antes existiam duas cópias deste arquivo (backend/server.js e
// backend/functions/index.js), geradas uma a partir da outra pelo
// convert.js por cirurgia de string — era assim que o projeto quebrava
// a cada "correção". Agora há um só app:
//   - local:      backend/server.js  -> require('./functions/src/app')
//   - produção:   backend/functions/index.js -> exports.api = onRequest(app)
//
// Autenticação do Admin SDK: ./admin.js (credencial padrão do Google
// Cloud; localmente, GOOGLE_APPLICATION_CREDENTIALS). Nunca commite
// serviceAccountKey.json — ele não existe mais neste repositório.
const express = require('express');
const cors = require('cors');
const axios = require('axios');
const admin = require('firebase-admin');
const { firestore } = require('./admin');

const app = express();

// Middleware
app.use(cors({ origin: true }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ limit: '50mb', extended: true }));

// Middleware para capturar erros em rotas assíncronas e evitar crash
const asyncHandler = fn => (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
};
const authMiddleware = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ erro: 'Não autenticado' });
    }

    const idToken = authHeader.split('Bearer ')[1];
    try {
        const decodedToken = await admin.auth().verifyIdToken(idToken);
        req.user = decodedToken;
        const email = decodedToken.email.toLowerCase();

        // Referência única do inquilino no Firestore
        req.tenantRef = firestore.collection('tenants').doc(email);
        
        // Verifica status básico/assinatura de forma resiliente
        try {
            const userDoc = await firestore.collection('users').doc(email).get();
            if (userDoc.exists) {
                req.userStatus = userDoc.data();
            } else {
                req.userStatus = { ativo: 1, reset_obrigatorio: 0, data_criacao: new Date().toISOString() };
                await firestore.collection('users').doc(email).set(req.userStatus);
            }
        } catch (dbErr) {
            console.warn(`⚠️ [AUTH] Falha ao ler status do banco para ${email}, usando fallback ativo.`);
            req.userStatus = { ativo: 1, fallback: true };
        }

        next();
    } catch (error) {
        console.error('Erro ao verificar token:', error.message);
        res.status(401).json({ erro: 'Token inválido ou expirado' });
    }
};

// ==========================================
// ROTAS DE VEÍCULOS (CLOUD)
// ==========================================

app.get('/api/veiculo/:placa', authMiddleware, async (req, res) => {
    const placa = req.params.placa.toUpperCase().replace(/[^A-Z0-9]/g, '');
    
    // 1. TENTATIVA 1: Firestore do Inquilino
    try {
        const doc = await req.tenantRef.collection('veiculos').doc(placa).get();
        if (doc.exists) {
            return res.json({ ...doc.data(), fonte: 'Nuvem - V8PRO' });
        }
    } catch (e) { console.error("Erro search local cloud:", e); }

    // 2. TENTATIVA 2: BHCD API
    try {
        const carPlateUrl = `https://carplateapi.bhcd.com.br/search?p=${placa}`;
        const apiResponse = await axios.get(carPlateUrl, { timeout: 8000 });
        if (apiResponse.data && apiResponse.data.data) {
            const d = apiResponse.data.data;
            const motor = d.Cilindrada ? (parseInt(d.Cilindrada.match(/\d+/)) / 1000).toFixed(1) : 'N/A';
            const vData = {
                placa,
                marca: d.Marca || 'Não informada',
                modelo: d.Modelo || 'Não informado',
                ano: d["Ano Modelo"] || d.Ano || 'N/A',
                motor: motor,
                cor: d.Cor || 'N/A',
                cidade: d["Município"] || 'N/A',
                estado: d.UF || 'N/A',
                fonte: 'BHCD API'
            };
            return res.json(vData);
        }
    } catch (err) {
        console.warn(`⚠️ [BHCD] Falhou para ${placa}`);
    }

    // 3. Fallback Mockup
    const mockDatabase = {
        'ABC1234': { placa: 'ABC1234', marca: 'Toyota', modelo: 'Corolla', ano: 2022, motor: '2.0L', cor: 'Preto', fonte: 'Simulação' },
        'V8PRO': { placa: 'V8PRO', marca: 'Porsche', modelo: '911 GT3', ano: 2024, motor: '4.0L', cor: 'Laranja Nitro', fonte: 'Promoção V8PRO' }
    };
    if (mockDatabase[placa]) return res.json(mockDatabase[placa]);

    res.status(404).json({ erro: 'Veículo não encontrado' });
});

app.get(['/api/veiculos'], authMiddleware, async (req, res) => {
    try {
        const snap = await req.tenantRef.collection('veiculos').get();
        const list = [];
        snap.forEach(doc => list.push(doc.data()));
        res.json(list);
    } catch (err) { res.status(500).json({ erro: 'Erro ao listar' }); }
});

app.post(['/api/veiculo'], authMiddleware, async (req, res) => {
    const { placa } = req.body;
    if (!placa) return res.status(400).json({ erro: 'Placa obrigatória' });
    try {
        const cleanPlaca = placa.toUpperCase().replace(/[^A-Z0-9]/g, '');
        await req.tenantRef.collection('veiculos').doc(cleanPlaca).set({
            ...req.body,
            placa: cleanPlaca,
            data_registro: admin.firestore.FieldValue.serverTimestamp()
        }, { merge: true });
        res.status(201).json({ mensagem: 'Veículo salvo na nuvem' });
    } catch (err) { res.status(500).json({ erro: 'Erro ao salvar' }); }
});

// ==========================================
// ROTAS DE ORÇAMENTOS (CLOUD)
// ==========================================

app.get(['/api/orcamentos'], authMiddleware, asyncHandler(async (req, res) => {
    const snap = await req.tenantRef.collection('orcamentos').orderBy('data_criacao', 'desc').get();
    const list = [];
    snap.forEach(doc => {
        const data = doc.data();
        list.push({ 
            id: doc.id, 
            ...data,
            data_criacao: data.data_criacao?.toDate ? data.data_criacao.toDate().toISOString() : data.data_criacao 
        });
    });
    res.json(list);
}));

app.post(['/api/orcamento', '/api/orcamentos'], authMiddleware, asyncHandler(async (req, res) => {
    const countersRef = req.tenantRef.collection('counters').doc('orcamentos');
    const num = await firestore.runTransaction(async (t) => {
        const d = await t.get(countersRef);
        const val = (d.exists ? d.data().last : 0) + 1;
        t.set(countersRef, { last: val });
        return val;
    });

    const numero_orcamento = `ORC-${String(num).padStart(3, '0')}`;
    const orcData = {
        ...req.body,
        numero_orcamento,
        status: 'Pendente',
        data_criacao: admin.firestore.FieldValue.serverTimestamp()
    };
    const docRef = await req.tenantRef.collection('orcamentos').add(orcData);
    res.status(201).json({ id: docRef.id, numero_orcamento });
}));

app.get(['/api/orcamento/:id', '/api/orcamentos/:id'], authMiddleware, asyncHandler(async (req, res) => {
   const doc = await req.tenantRef.collection('orcamentos').doc(req.params.id).get();
   if (!doc.exists) return res.status(404).json({ erro: '404' });
   const data = doc.data();
   res.json({ id: doc.id, ...data, data_criacao: data.data_criacao?.toDate ? data.data_criacao.toDate().toISOString() : data.data_criacao });
}));

app.put(['/api/orcamento/:id', '/api/orcamentos/:id'], authMiddleware, asyncHandler(async (req, res) => {
    await req.tenantRef.collection('orcamentos').doc(req.params.id).update({
        ...req.body,
        data_atualizacao: admin.firestore.FieldValue.serverTimestamp()
    });
    res.json({ mensagem: 'Atualizado', id: req.params.id });
}));

app.patch(['/api/orcamento/:id/status', '/api/orcamentos/:id/status'], authMiddleware, asyncHandler(async (req, res) => {
    const { status } = req.body;
    const { id } = req.params;
    const orcRef = req.tenantRef.collection('orcamentos').doc(id);
    const orcDoc = await orcRef.get();
    if (!orcDoc.exists) return res.status(404).json({ erro: '404' });

    const data = orcDoc.data();
    const updateData = { status };

    if (status?.toLowerCase().includes('execu') && !data.numero_os) {
        const countersRef = req.tenantRef.collection('counters').doc('orcamentos_os');
        const num = await firestore.runTransaction(async (t) => {
            const d = await t.get(countersRef);
            const val = (d.exists ? d.data().last : 0) + 1;
            t.set(countersRef, { last: val });
            return val;
        });
        updateData.numero_os = `OS-${String(num).padStart(3, '0')}`;
    }

    // Estorno/Baixa de estoque na entrega
    if (status === 'Entregue' && data.status !== 'Entregue') {
        const itens = data.itens || [];
        for (let item of itens) {
            if (item.estoque_id) {
                const estRef = req.tenantRef.collection('estoque').doc(String(item.estoque_id));
                await firestore.runTransaction(async (t) => {
                    const estDoc = await t.get(estRef);
                    if (estDoc.exists) {
                        const nQtd = (Number(estDoc.data().quantidade) || 0) - (Number(item.quantidade) || 0);
                        t.update(estRef, { quantidade: nQtd });
                    }
                });
            }
        }
    }

    await orcRef.update(updateData);
    res.json({ mensagem: 'Ok', numero_os: updateData.numero_os });
}));

// ROTA DE EXCLUSÃO DE ORÇAMENTO
app.delete('/api/orcamento/:id', authMiddleware, asyncHandler(async (req, res) => {
    const { id } = req.params;
    const docRef = req.tenantRef.collection('orcamentos').doc(id);
    const doc = await docRef.get();
    if (!doc.exists) return res.status(404).json({ erro: 'Orçamento não encontrado' });

    await docRef.delete();
    res.json({ mensagem: 'Orçamento excluído com sucesso', id });
}));

// ROTA DE EXCLUSÃO EM MASSA (BULK DELETE)
app.delete('/api/orcamentos/bulk', authMiddleware, asyncHandler(async (req, res) => {
    const { ids } = req.body;
    if (!ids || !Array.isArray(ids)) return res.status(400).json({ erro: 'IDs inválidos' });
    
    const batch = firestore.batch();
    for (const id of ids) {
        const docRef = req.tenantRef.collection('orcamentos').doc(id);
        batch.delete(docRef);
    }
    await batch.commit();
    res.json({ mensagem: `${ids.length} orçamentos excluídos com sucesso` });
}));

app.post('/api/orcamento/:id/fidelizacao', authMiddleware, asyncHandler(async (req, res) => {
    await req.tenantRef.collection('orcamentos').doc(req.params.id).update({
        ...req.body,
        fidelizado: true,
        data_fidelizacao: new Date().toISOString()
    });
    res.json({ ok: true });
}));

app.patch('/api/orcamento/:id/fidelizacao', authMiddleware, asyncHandler(async (req, res) => {
    await req.tenantRef.collection('orcamentos').doc(req.params.id).update({
        ...req.body,
        fidelizado: true
    });
    res.json({ ok: true });
}));

// ==========================================
// ESTOQUE (CLOUD) & RESERVAS
// ==========================================

app.get('/api/estoque/reserva', authMiddleware, asyncHandler(async (req, res) => {
    const orcSnap = await req.tenantRef.collection('orcamentos')
        .where('status', 'in', ['Em Execução', 'Aguardando Peças', 'Finalizado', 'Aprovado'])
        .get();
    
    const reservas = {};
    orcSnap.forEach(doc => {
        const d = doc.data();
        if (d.itens) {
            d.itens.forEach(it => {
                if (it.estoque_id) {
                    reservas[it.estoque_id] = (reservas[it.estoque_id] || 0) + (Number(it.quantidade) || 0);
                }
            });
        }
    });
    res.json(reservas);
}));

app.get('/api/estoque', authMiddleware, asyncHandler(async (req, res) => {
    const snap = await req.tenantRef.collection('estoque').orderBy('nome', 'asc').get();
    const list = [];
    snap.forEach(doc => list.push({ id: doc.id, ...doc.data() }));
    res.json(list);
}));

app.post('/api/estoque', authMiddleware, asyncHandler(async (req, res) => {
    const docRef = await req.tenantRef.collection('estoque').add({
        ...req.body,
        data_atualizacao: admin.firestore.FieldValue.serverTimestamp()
    });
    res.status(201).json({ id: docRef.id });
}));

app.put('/api/estoque/:id', authMiddleware, asyncHandler(async (req, res) => {
    await req.tenantRef.collection('estoque').doc(req.params.id).set(req.body, { merge: true });
    res.json({ id: req.params.id });
}));

app.patch('/api/estoque/:id/quantidade', authMiddleware, asyncHandler(async (req, res) => {
    const { incremento } = req.body;
    const docRef = req.tenantRef.collection('estoque').doc(req.params.id);
    await firestore.runTransaction(async (t) => {
        const d = await t.get(docRef);
        const n = (Number(d.data().quantidade) || 0) + Number(incremento);
        t.update(docRef, { quantidade: n });
    });
    res.json({ ok: true });
}));

app.delete('/api/estoque/:id', authMiddleware, asyncHandler(async (req, res) => {
    await req.tenantRef.collection('estoque').doc(req.params.id).delete();
    res.json({ ok: true });
}));

// ==========================================
// FINANCEIRO (CLOUD)
// ==========================================

app.get('/api/financeiro', authMiddleware, asyncHandler(async (req, res) => {
    const snap = await req.tenantRef.collection('financeiro').orderBy('data', 'desc').get();
    const list = [];
    snap.forEach(doc => list.push({ id: doc.id, ...doc.data() }));
    res.json(list);
}));

app.post('/api/financeiro', authMiddleware, asyncHandler(async (req, res) => {
    const docRef = await req.tenantRef.collection('financeiro').add({
        ...req.body,
        data_registro: admin.firestore.FieldValue.serverTimestamp()
    });
    res.status(201).json({ id: docRef.id });
}));

app.delete('/api/financeiro/:id', authMiddleware, asyncHandler(async (req, res) => {
    await req.tenantRef.collection('financeiro').doc(req.params.id).delete();
    res.json({ ok: true });
}));

// ==========================================
// IA & BI & CONFIG
// ==========================================

app.get('/api/dashboard/kpi', authMiddleware, asyncHandler(async (req, res) => {
    const agora = new Date();
    const anoMesAtual = agora.toISOString().substring(0, 7); // "2026-05"

    const [orcSnap, finSnap] = await Promise.all([
        req.tenantRef.collection('orcamentos').get(),
        req.tenantRef.collection('financeiro').where('tipo', '==', 'entrada').where('status', '==', 'paga').get()
    ]);

    let faturamento = 0, total_os = 0, orcs = 0;
    const por_marca = {};

    finSnap.forEach(doc => {
        const d = doc.data();
        if (d.data && d.data.startsWith(anoMesAtual)) {
            faturamento += parseFloat(d.valor) || 0;
        }
    });

    orcSnap.forEach(doc => {
        const d = doc.data();
        orcs++;
        if (d.status === 'Entregue' || d.status?.toLowerCase().includes('execu')) {
            total_os++;
            if (d.itens) {
                d.itens.forEach(it => {
                    if (it.marca) por_marca[it.marca] = (por_marca[it.marca] || 0) + (parseFloat(it.precoUnit) * parseFloat(it.quantidade));
                });
            }
        }
    });

    res.json({
        faturamento,
        total_os,
        ticket_medio: total_os > 0 ? faturamento / total_os : 0,
        conversao: orcs > 0 ? (total_os / orcs) * 100 : 0,
        por_marca
    });
}));

app.get('/api/notificacoes', authMiddleware, asyncHandler(async (req, res) => {
    const [estSnap, finSnap, settingsDoc] = await Promise.all([
        req.tenantRef.collection('estoque').get(),
        req.tenantRef.collection('financeiro').where('status', '==', 'pendente').get(),
        req.tenantRef.collection('configuracao').doc('notificacao_settings').get()
    ]);

    const settings = settingsDoc.exists ? settingsDoc.data() : { snoozed: {}, pinned: {} };
    const pinned = settings.pinned || {};
    const snoozed = settings.snoozed || {};
    const hoje = new Date();
    const lista = [];

    // 1. Estoque Baixo
    estSnap.forEach(doc => {
        const it = doc.data();
        const ref_id = `estoque_${doc.id}`;
        // Verifica se está no mudo (snooze)
        if (snoozed[ref_id] && new Date(snoozed[ref_id]) > hoje) return;

        if (Number(it.quantidade) <= Number(it.quantidade_minima || 0)) {
            lista.push({
                ref_id,
                tipo: 'estoque_baixo',
                titulo: `Estoque Critico: ${it.nome}`,
                mensagem: `Restam apenas ${it.quantidade} unidades. Reposição sugerida.`,
                nvel: 'warning',
                is_pinned: !!pinned[ref_id]
            });
        }
    });

    // 2. Financeiro Atrasado
    finSnap.forEach(doc => {
        const it = doc.data();
        const ref_id = `financeiro_${doc.id}`;
        if (snoozed[ref_id] && new Date(snoozed[ref_id]) > hoje) return;

        const venc = new Date(it.vencimento);
        if (venc < hoje) {
            lista.push({
                ref_id,
                tipo: 'financeiro_atrasado',
                titulo: `Conta Atrasada: ${it.descricao}`,
                mensagem: `Vencimento em ${new Date(it.vencimento).toLocaleDateString()}. Valor: R$ ${it.valor}`,
                nvel: 'danger',
                is_pinned: !!pinned[ref_id]
            });
        }
    });

    // Ordena: Pinned primeiro, depois por gravidade
    lista.sort((a,b) => (b.is_pinned - a.is_pinned));
    res.json(lista);
}));

app.post('/api/notificacoes/snooze', authMiddleware, asyncHandler(async (req, res) => {
    const { ref_id, horas } = req.body;
    const dataFim = new Date();
    dataFim.setTime(dataFim.getTime() + (horas * 60 * 60 * 1000));
    
    const settingsRef = req.tenantRef.collection('configuracao').doc('notificacao_settings');
    await firestore.runTransaction(async (t) => {
        const d = await t.get(settingsRef);
        const settings = d.exists ? d.data() : { snoozed: {} };
        if(!settings.snoozed) settings.snoozed = {};
        settings.snoozed[ref_id] = dataFim.toISOString();
        t.set(settingsRef, settings, { merge: true });
    });
    res.json({ ok: true });
}));

app.post('/api/notificacoes/pin', authMiddleware, asyncHandler(async (req, res) => {
    const { ref_id, is_pinned } = req.body;
    const settingsRef = req.tenantRef.collection('configuracao').doc('notificacao_settings');
    await firestore.runTransaction(async (t) => {
        const d = await t.get(settingsRef);
        const settings = d.exists ? d.data() : { pinned: {} };
        if(!settings.pinned) settings.pinned = {};
        if (is_pinned) settings.pinned[ref_id] = true;
        else delete settings.pinned[ref_id];
        t.set(settingsRef, settings, { merge: true });
    });
    res.json({ ok: true });
}));

app.get('/api/previsao-preco', authMiddleware, asyncHandler(async (req, res) => {
    const { q, veiculo } = req.query;
    if (!q) return res.status(400).json({ erro: 'Query vazia' });

    const q_clean = q.toLowerCase().trim();
    const v_clean = veiculo ? veiculo.toLowerCase().trim() : "";
    const search_id = Buffer.from(`${q_clean}_${v_clean}`).toString('base64');

    try {
        // MODO TESTE LOCAL: Usa coleção separada para não sujar o oficial
        const globalRef = firestore.collection('v8_precos_comunitarios_TESTE').doc(search_id);
        const globalDoc = await globalRef.get();
        
        if (globalDoc.exists) {
            const data = globalDoc.data();
            const agora = Date.now();
            if (agora - data.timestamp < (30 * 24 * 60 * 60 * 1000)) {
                console.log(`🧠 [IA LOCAL] Preço recuperado do Banco de TESTES: ${q}`);
                return res.json({
                    ...data,
                    origem: 'Rede V8PRO (TESTE)',
                    confianca: 'Alta'
                });
            }
        }

        console.log(`🌐 [IA LOCAL] Varrendo internet para: ${q}`);
        const search_query = encodeURIComponent(q + (veiculo ? " " + veiculo : ""));
        const ml_url = `https://lista-mercadolivre-com-br.translate.goog/${search_query}?_x_tr_sl=auto&_x_tr_tl=pt&_x_tr_hl=pt-BR&_x_tr_pto=wapp`;
        
        const response = await axios.get(ml_url, {
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
                'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
                'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7',
                'Referer': 'https://www.google.com/'
            },
            timeout: 15000
        });

        const content = response.data;
        
        let piso_preco = 15;
        let teto_preco = 15000;
        const q_low = q.toLowerCase();
        
        const is_amortecedor = q_low.includes("amortecedor");
        const is_disco = q_low.includes("disco");
        const is_vela = q_low.includes("vela");

        if (is_amortecedor && !q_low.includes("kit")) {
            piso_preco = 180;
            teto_preco = 4500;
        }

        let textNormalizado = content.replace(/<[^>]*>/g, ' ');
        textNormalizado = textNormalizado.replace(/\s+/g, ' ');
        // Reconecta a vírgula aos números para recuperar o formato 160,61 (já que as tags os separavam)
        textNormalizado = textNormalizado.replace(/(\d)\s*,\s*(\d{2})(?!\d)/g, '$1,$2');

        const regex = /R\$\s*(\d{1,3}(?:\.\d{3})*,\d{2})/gi;
        let match;
        const raw_results = []; 

        while ((match = regex.exec(textNormalizado)) !== null && raw_results.length < 20) {
            try {
                const pos = match.index;
                const val_str = match[1].replace(/\./g, '').replace(',', '.');
                const price_val = parseFloat(val_str);
                
                let contextTitle = textNormalizado.substring(Math.max(0, pos - 100), pos).trim();
                let titulo = contextTitle.split(/\s{3,}/).pop(); 
                if (titulo.length < 5) titulo = contextTitle.slice(-60);

                // FILTRO DE PUREZA (V8PRO ANTI-KIT & VEHICLE AFFINITY)
                const tituloLower = titulo.toLowerCase();
                const qLower = q_clean.toLowerCase(); // Corrigido: usa q_clean em vez de search_query (que é o URI encoded)
                const vLower = v_clean.toLowerCase();
                
                // 1. Verificação de Afinidade com o Veículo (se info do veículo foi fornecida)
                if (vLower) {
                    const palavrasChaveVeiculo = vLower.split(/\s+/).filter(p => p.length > 2);
                    let matchVeiculo = false;
                    for (const palavra of palavrasChaveVeiculo) {
                        if (tituloLower.includes(palavra)) {
                            matchVeiculo = true;
                            break;
                        }
                    }
                    // Se não encontrou nenhuma palavra-chave do veículo no título do anúncio, ignora (evita peças de outros carros)
                    if (!matchVeiculo) {
                        console.log(`🚫 [IA] Ignorando anúncio de outro veículo: ${titulo}`);
                        continue;
                    }
                }

                // 2. Lista de ruído: Se a busca não pede kit, ignora anúncios que forçam kit
                const ruidos = ['+', 'kit', 'bieleta', 'batente', 'coxim', 'coifa', 'completo', 'suspensao', 'suspensão'];
                let temRuidoIndesejado = false;
                
                for (const ruido of ruidos) {
                    if (tituloLower.includes(ruido) && !qLower.includes(ruido)) {
                        temRuidoIndesejado = true;
                        break;
                    }
                }

                if (!temRuidoIndesejado && price_val >= piso_preco && price_val <= teto_preco) {
                    raw_results.push({ titulo, preco: price_val });
                } else if (temRuidoIndesejado) {
                    console.log(`🚫 [IA] Ignorando anúncio com ruído: ${titulo}`);
                }
            } catch (e) { continue; }
        }

        console.log(`📊 [IA] Resultados válidos encontrados: ${raw_results.length}`);

        if (raw_results.length === 0) {
            console.warn(`⚠️ [IA] Nenhum resultado válido após filtragem para: ${q}`);
            return res.json({ success: false });
        }

        const precosRaw = raw_results.map(r => r.preco);
        const media = precosRaw.reduce((a, b) => a + b, 0) / precosRaw.length;
        const min = Math.min(...precosRaw);
        const max = Math.max(...precosRaw);

        let suggestedDiv = 1;
        const allTitles = raw_results.map(r => r.titulo).join(" ").toLowerCase();
        if (allTitles.includes("par ") || allTitles.includes("kit 2") || allTitles.includes(" 2 p")) suggestedDiv = 2;
        else if (allTitles.includes("jogo 4") || allTitles.includes("kit 4") || allTitles.includes("4 p")) suggestedDiv = 4;

        const resultData = {
            success: true,
            media,
            min,
            max,
            count: raw_results.length,
            confianca: raw_results.length > 5 ? 'Alta' : 'Média',
            top_ads: raw_results.slice(0, 5),
            suggested_divisor: suggestedDiv,
            timestamp: Date.now()
        };

        res.json({
            ...resultData,
            origem: 'Internet (Tempo Real)'
        });
    } catch (error) {
        console.error("Erro no Scrap:", error.message);
        res.status(500).json({ success: false, erro: error.message });
    }
}));

// ROTA DE CONTRIBUIÇÃO (MODO TESTE LOCAL)
app.post('/api/contribuir-preco', authMiddleware, asyncHandler(async (req, res) => {
    const { q, veiculo, preco, divisor } = req.query;
    const q_clean = q.toLowerCase().trim();
    const v_clean = veiculo ? veiculo.toLowerCase().trim() : "";
    const search_id = Buffer.from(`${q_clean}_${v_clean}`).toString('base64');

    const verifiedData = {
        success: true,
        media: parseFloat(preco),
        min: parseFloat(preco) * 0.9,
        max: parseFloat(preco) * 1.1,
        count: 1,
        confianca: 'Elite (TESTE)',
        origem: 'Rede V8PRO (TESTE)',
        suggested_divisor: parseInt(divisor) || 1,
        timestamp: Date.now()
    };

    await firestore.collection('v8_precos_comunitarios_TESTE').doc(search_id).set(verifiedData);
    res.json({ ok: true });
}));

app.get('/api/config', authMiddleware, async (req, res) => {
    const doc = await req.tenantRef.collection('configuracao').doc('info').get();
    res.json(doc.exists ? doc.data() : { nome_oficina: 'Oficina SaaS' });
});

app.post('/api/config', authMiddleware, async (req, res) => {
    await req.tenantRef.collection('configuracao').doc('info').set(req.body, { merge: true });
    res.json({ ok: true });
});

// Catálogo e Modelos
app.get('/api/catalogo', authMiddleware, async (req, res) => {
    const doc = await req.tenantRef.collection('configuracao').doc('catalogo').get();
    res.json(doc.exists ? doc.data().itens : []);
});

app.post('/api/catalogo', authMiddleware, async (req, res) => {
    await req.tenantRef.collection('configuracao').doc('catalogo').set({ itens: req.body });
    res.json({ ok: true });
});

app.get('/api/modelos', authMiddleware, async (req, res) => {
    const snap = await req.tenantRef.collection('modelos').get();
    const list = [];
    snap.forEach(doc => list.push({ id: doc.id, ...doc.data() }));
    res.json(list);
});

app.post('/api/modelos', authMiddleware, async (req, res) => {
    await req.tenantRef.collection('modelos').add(req.body);
    res.json({ ok: true });
});

// Veículos (As rotas principais já estão no topo do arquivo)

// ==========================================
// AUTENTICAÇÃO & SEGURANÇA (CLOUD)
// ==========================================

// Middleware leve: verifica token Firebase mas NÃO exige documento em users/
// Usado nas rotas de auth onde o documento ainda pode não existir
const verifyTokenOnly = async (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ erro: 'Não autenticado' });
    }
    try {
        const decoded = await admin.auth().verifyIdToken(authHeader.split('Bearer ')[1]);
        req.user = decoded;
        next();
    } catch (e) {
        return res.status(401).json({ erro: 'Token inválido ou expirado' });
    }
};

app.get('/api/auth/status/:email', verifyTokenOnly, async (req, res) => {
    try {
        // O e-mail consultado deve ser o mesmo do token — impede consultar status de terceiros
        const emailRequisitado = req.params.email.toLowerCase();
        const emailToken = req.user.email.toLowerCase();

        if (emailRequisitado !== emailToken) {
            return res.status(403).json({ erro: 'Acesso negado' });
        }

        const userDoc = await firestore.collection('users').doc(emailToken).get();
        if (!userDoc.exists) {
            // Primeiro acesso: cria documento com 30 dias free
            const newUser = { 
                ativo: 1, 
                reset_obrigatorio: 0, 
                data_criacao: new Date().toISOString() 
            };
            await firestore.collection('users').doc(emailToken).set(newUser);
            return res.json(newUser);
        }
        res.json(userDoc.data());
    } catch (err) { 
        console.error('Erro na rota de status:', err);
        res.status(500).json({ erro: err.message }); 
    }
});

app.post('/api/auth/confirmar-reset', verifyTokenOnly, async (req, res) => {
    try {
        // Só pode confirmar reset do próprio usuário do token
        const emailToken = req.user.email.toLowerCase();
        await firestore.collection('users').doc(emailToken).update({ reset_obrigatorio: 0 });
        res.json({ ok: true });
    } catch (err) { res.status(500).json({ erro: err.message }); }
});

// ==========================================
// ADMIN SaaS — Central de Gestão de Clientes
// ==========================================

const ADMIN_EMAIL = 'tecsanderson42@gmail.com';

// Middleware de verificação admin (case-insensitive)
function isAdmin(req) {
    if (!req.user || !req.user.email) return false;
    const match = req.user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase();
    if (!match) console.warn(`[ADMIN] Acesso negado para: ${req.user.email}`);
    return match;
}

// GET — Listar todos os usuários (com timestamps serializados)
app.get('/api/admin/usuarios', authMiddleware, async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ erro: 'Admin only' });
    try {
        const snap = await firestore.collection('users').get();
        const list = [];
        snap.forEach(doc => {
            const data = doc.data();
            // Serializar Firestore Timestamps para ISO string
            const serialized = { email: doc.id };
            for (const [key, val] of Object.entries(data)) {
                if (val && typeof val === 'object' && typeof val.toDate === 'function') {
                    serialized[key] = val.toDate().toISOString();
                } else {
                    serialized[key] = val;
                }
            }
            list.push(serialized);
        });
        res.json(list);
    } catch (e) {
        console.error('❌ [ADMIN] Erro ao listar usuários:', e);
        res.status(500).json({ erro: e.message });
    }
});

// POST — Criar novo cliente (Firebase Auth + Firestore)
app.post('/api/admin/criar-usuario', authMiddleware, async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ erro: 'Admin only' });
    
    const { email, senha, nome_oficina } = req.body;
    if (!email || !senha) return res.status(400).json({ erro: 'Email e senha são obrigatórios' });

    try {
        // 1. Criar no Firebase Auth
        const userRecord = await admin.auth().createUser({
            email: email.toLowerCase(),
            password: senha,
            emailVerified: false
        });

        // 2. Registrar no Firestore (users collection) com reset obrigatório
        await firestore.collection('users').doc(email.toLowerCase()).set({
            ativo: 1,
            reset_obrigatorio: 1,
            nome_oficina: nome_oficina || '',
            data_criacao: admin.firestore.FieldValue.serverTimestamp(),
            criado_por: ADMIN_EMAIL
        });

        // 3. Se informou nome da oficina, salva nas configs do tenant
        if (nome_oficina) {
            const tenantRef = firestore.collection('tenants').doc(email.toLowerCase());
            await tenantRef.collection('configuracao').doc('info').set({
                nome_oficina: nome_oficina
            }, { merge: true });
        }

        console.log(`👑 [ADMIN] Novo cliente criado: ${email} (UID: ${userRecord.uid})`);
        res.status(201).json({ ok: true, uid: userRecord.uid, email: email.toLowerCase() });

    } catch (e) {
        console.error('❌ [ADMIN] Erro ao criar usuário:', e);
        // Traduzir erros comuns do Firebase
        let msg = e.message;
        if (e.code === 'auth/email-already-exists') msg = 'Este e-mail já está cadastrado no sistema.';
        if (e.code === 'auth/invalid-email') msg = 'E-mail inválido.';
        if (e.code === 'auth/weak-password') msg = 'Senha muito fraca (mínimo 6 caracteres).';
        res.status(400).json({ erro: msg });
    }
});

// POST — Forçar reset de senha de um cliente
app.post('/api/admin/reset-senha', authMiddleware, async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ erro: 'Admin only' });
    
    const { email } = req.body;
    if (!email) return res.status(400).json({ erro: 'Email obrigatório' });

    try {
        // Marcar reset obrigatório no Firestore
        await firestore.collection('users').doc(email.toLowerCase()).update({
            reset_obrigatorio: 1
        });

        console.log(`🔑 [ADMIN] Reset obrigatório ativado para: ${email}`);
        res.json({ ok: true });
    } catch (e) {
        console.error('❌ [ADMIN] Erro ao forçar reset:', e);
        res.status(500).json({ erro: e.message });
    }
});

// POST — Toggle status (ativar/bloquear) + renovar assinatura
app.post('/api/admin/toggle-status', authMiddleware, async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ erro: 'Admin only' });
    const { email, ativo, renovar } = req.body;
    const upd = { ativo };
    if (renovar) upd.data_criacao = admin.firestore.FieldValue.serverTimestamp();
    await firestore.collection('users').doc(email.toLowerCase()).set(upd, { merge: true });
    res.json({ ok: true });
});

// DELETE — Excluir conta de cliente
app.delete('/api/admin/usuario/:email', authMiddleware, async (req, res) => {
    if (!isAdmin(req)) return res.status(403).json({ erro: 'Admin only' });
    const email = decodeURIComponent(req.params.email).toLowerCase();

    try {
        // 1. Remover do Firebase Auth
        try {
            const userRecord = await admin.auth().getUserByEmail(email);
            await admin.auth().deleteUser(userRecord.uid);
        } catch (authErr) {
            console.warn(`⚠️ [ADMIN] Usuário não encontrado no Auth: ${email}`);
        }

        // 2. Remover do Firestore users
        await firestore.collection('users').doc(email).delete();

        console.log(`🗑️ [ADMIN] Cliente removido: ${email}`);
        res.json({ ok: true });
    } catch (e) {
        console.error('❌ [ADMIN] Erro ao excluir:', e);
        res.status(500).json({ erro: e.message });
    }
});

// ROTA DE PROCESSAMENTO INTELIGENTE DE ORÇAMENTOS (OCR / TEXTO)
app.post('/api/ia/parse-budget', authMiddleware, asyncHandler(async (req, res) => {
    const { texto, itens } = req.body;
    if (!texto || !itens || !Array.isArray(itens)) {
        return res.status(400).json({ erro: 'Dados incompletos ou formato inválido' });
    }

    console.log('🤖 [IA-Budget] Analisando texto para extrair preços...');
    const linhas = texto.split('\n').map(l => l.trim()).filter(l => l.length > 0);
    
    // Mapeia cada item para o melhor preço encontrado nas linhas
    const resultadosMapeados = itens.map(item => {
        const nomeItem = item.descricao.toLowerCase();
        const palavrasChave = nomeItem.split(' ').filter(p => p.length > 2 && !['com', 'para', 'kit', 'dos', 'das'].includes(p));
        
        let melhorMatch = { preco: 0, score: -100 };

        linhas.forEach((linha, i) => {
            const linhaLower = linha.toLowerCase();
            const proximaLinha = (linhas[i+1] || '').toLowerCase();
            
            let score = 0;
            // 1. Match de palavras-chave
            palavrasChave.forEach((p, idx) => {
                if (linhaLower.includes(p)) score += 1.0 / (idx + 1);
            });
            
            // 2. Bônus de nome exato
            if (linhaLower.includes(nomeItem)) score += 2.0;

            // 3. Filtro Crítico: Kit vs Não-Kit
            const itemTemKit = nomeItem.includes('kit');
            const linhaTemKit = linhaLower.includes('kit');
            if (itemTemKit !== linhaTemKit) score -= 10.0; // Penalidade extrema

            // 4. Filtro de Opostos (Diant vs Tras)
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

                if (score > melhorMatch.score && p > 0) {
                    melhorMatch = { preco: p, score: score };
                }
            }
        });
        return melhorMatch.preco;
    });

    console.log('✅ [IA-Budget] Mapeamento concluído:', resultadosMapeados);
    res.json({ precos: resultadosMapeados });
}));

// Tratamento de erros global (vale para local e Cloud Function)
app.use((err, req, res, next) => {
    console.error('❌ [SERVER ERROR]:', err);
    res.status(500).json({ erro: 'Erro interno no servidor' });
});

module.exports = app;
