/**
 * fix_admin.js — Restaura o acesso do administrador V8PRO
 * 
 * O que faz:
 *   1. Recria a conta no Firebase Auth (se não existir)
 *   2. Define uma nova senha escolhida pelo operador
 *   3. Corrige o documento no Firestore: ativo=1, reset_obrigatorio=0, data_criacao=agora
 *      (isso garante que a regra de 30 dias não bloqueie o admin)
 */

// Credencial via ../functions/src/admin.js (ver README).
const { admin, firestore } = require('../functions/src/admin');
const readline = require('readline');

const ADMIN_EMAIL = 'tecsanderson42@gmail.com';

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise(res => rl.question(q, res));

async function main() {
    console.log('\n======================================');
    console.log('  RESTAURAÇÃO DO ADMIN V8PRO');
    console.log('======================================\n');
    console.log(`E-mail admin: ${ADMIN_EMAIL}\n`);

    const novaSenha = await ask('Digite a nova senha para o admin (mínimo 6 caracteres): ');
    if (!novaSenha || novaSenha.length < 6) {
        console.log('❌ Senha muito curta. Abortando.');
        process.exit(1);
    }

    // ---- 1. Firebase Auth ----
    let uid;
    try {
        const existing = await admin.auth().getUserByEmail(ADMIN_EMAIL);
        console.log(`\n⚠️  Conta encontrada no Auth (uid: ${existing.uid}). Atualizando senha...`);
        await admin.auth().updateUser(existing.uid, { password: novaSenha, disabled: false });
        uid = existing.uid;
        console.log('✅ Senha atualizada no Firebase Auth.');
    } catch (e) {
        if (e.code === 'auth/user-not-found') {
            console.log('\n⚠️  Conta não encontrada no Auth. Criando...');
            const newUser = await admin.auth().createUser({
                email: ADMIN_EMAIL,
                password: novaSenha,
                emailVerified: true,
                disabled: false
            });
            uid = newUser.uid;
            console.log(`✅ Conta criada no Firebase Auth (uid: ${uid}).`);
        } else {
            console.error('❌ Erro inesperado no Auth:', e.message);
            process.exit(1);
        }
    }

    // ---- 2. Firestore users ----
    await firestore.collection('users').doc(ADMIN_EMAIL).set({
        ativo: 1,
        reset_obrigatorio: 0,
        data_criacao: admin.firestore.FieldValue.serverTimestamp(), // Renova os 30 dias
        nome_oficina: 'V8PRO GESTÃO',
        uid
    }, { merge: true });

    console.log('✅ Documento Firestore atualizado: ativo=1, reset_obrigatorio=0, data_criacao=agora.');

    console.log('\n======================================');
    console.log('  TUDO PRONTO!');
    console.log('======================================');
    console.log(`E-mail: ${ADMIN_EMAIL}`);
    console.log(`Senha:  ${novaSenha}`);
    console.log('\nAcesse o sistema e faça login normalmente.');
    console.log('O painel de admin aparecerá automaticamente.\n');

    rl.close();
    process.exit(0);
}

main().catch(e => {
    console.error('❌ Erro fatal:', e.message);
    process.exit(1);
});
