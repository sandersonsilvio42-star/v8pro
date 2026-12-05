// Credencial via ../functions/src/admin.js (padrão Google Cloud).
// Localmente: GOOGLE_APPLICATION_CREDENTIALS. Nunca commite a chave.
const { admin, firestore } = require('../functions/src/admin');
const path = require('path');
const readline = require('readline');
const fs = require('fs');

// AVISO: o SQLite local foi removido — o banco oficial é o Firestore.
// As linhas abaixo que usavam sqlite3 foram desativadas; ver README.

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

function gerarSenhaAleatoria(tamanho = 10) {
    const charset = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%";
    let retVal = "";
    for (let i = 0; i < tamanho; ++i) {
        retVal += charset.charAt(Math.floor(Math.random() * charset.length));
    }
    return retVal;
}

console.log('--- 🏁 GERADOR DE ACESSO V8PRO GESTÃO ---');

rl.question('📧 Digite o e-mail do cliente: ', async (email) => {
    email = email.toLowerCase().trim();
    if (!email.includes('@')) {
        console.error('❌ E-mail inválido!');
        rl.close();
        return;
    }

    const password = gerarSenhaAleatoria();

    try {
        console.log(`⏳ Criando usuário no Firebase...`);
        const userRecord = await admin.auth().createUser({
            email: email,
            password: password,
            displayName: 'Cliente V8PRO',
        });

        console.log(`✅ Usuário criado no Firebase (UID: ${userRecord.uid})`);

        console.log(`⏳ Registrando privilégios e ciclo de 30 dias na Nuvem (Firestore)...`);
        await firestore.collection('users').doc(email).set({
            email: email,
            ativo: 1,
            reset_obrigatorio: 1,
            data_criacao: admin.firestore.FieldValue.serverTimestamp()
        });

        console.log('✅ Status de segurança configurado na Nuvem.');
        console.log('\n----------------------------------------');
        console.log('🚀 DADOS PARA ENVIAR AO CLIENTE:');
        console.log(`E-mail: ${email}`);
        console.log(`Senha Temporária: ${password}`);
        console.log('----------------------------------------\n');
        console.log('⚠️ Informe ao cliente que ele deverá trocar a senha no primeiro acesso.');
        rl.close();
        process.exit(0);

    } catch (error) {
        console.error('❌ Erro ao criar usuário:', error.message);
        rl.close();
    }
});
