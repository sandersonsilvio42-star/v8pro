// Credencial via ../functions/src/admin.js (ver README).
const { admin, firestore } = require('../functions/src/admin');
const path = require('path');
const readline = require('readline');

const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout
});

const colors = {
    reset: "\x1b[0m",
    red: "\x1b[31m",
    green: "\x1b[32m",
    yellow: "\x1b[33m",
    cyan: "\x1b[36m",
    white: "\x1b[37m",
    bold: "\x1b[1m"
};
// Inicializar Firebase Admin removido do meio para o topo (já feito)

function calcularDiasRestantes(dataCriacao) {
    if (!dataCriacao) return 30;
    // Se for um Timestamp do Firestore, converte para Date
    const criacao = dataCriacao.toDate ? dataCriacao.toDate() : new Date(dataCriacao);
    const hoje = new Date();
    const diffTime = hoje - criacao;
    const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));
    return 30 - diffDays;
}

function listarClientes() {
    cls();
    console.log(colors.bold + "=== GESTÃO DE ASSINATURAS V8PRO GESTÃO ===" + colors.reset);
    console.log("Regra: Amarelo (Faltam <= 3 dias), Vermelho (Expirado/Atrasado)\n");
    
    firestore.collection('users').get().then(snapshot => {
        const rows = [];
        snapshot.forEach(doc => rows.push({ ...doc.data() }));

        if (rows.length === 0) {
            console.log("Nenhum cliente cadastrado ainda na Nuvem.");
            console.log("\n[V] Voltar ao Menu Principal");
            rl.question('\nEscolha uma opção: ', () => {
                rl.close();
                process.exit(0);
            });
            return;
        }

        rows.forEach((row, idx) => {
            const diasRestantes = calcularDiasRestantes(row.data_criacao);
            let statusColor = colors.white;
            let statusText = row.ativo ? "[ ATIVO ]" : "[ INATIVO ]";

            if (row.ativo) {
                if (diasRestantes <= 0) {
                    statusColor = colors.red;
                    statusText = "[ EXPIRADO ]";
                } else if (diasRestantes <= 3) {
                    statusColor = colors.yellow;
                } else {
                    statusColor = colors.green;
                }
            } else {
                statusColor = colors.red;
            }

            console.log(`${idx + 1}. ${row.email.padEnd(30)} | ${statusColor}${statusText}${colors.reset} | Expira em: ${diasRestantes} dias`);
        });

        console.log("\n[R] Renovar Cliente (Resetar 30 dias)");
        console.log("[S] Resetar Senha (Gerar Provisória)");
        console.log("[D] Desativar/Ativar Acesso");
        console.log("[V] Voltar ao Menu Principal");
        
        rl.question('\nEscolha uma opção (ou o número do cliente): ', (choice) => {
            if (choice.toLowerCase() === 'v') return process.exit(0);
            if (choice.toLowerCase() === 'r') return promptRenovacao(rows);
            if (choice.toLowerCase() === 's') return promptResetSenha(rows);
            if (choice.toLowerCase() === 'd') return promptToggle(rows);
            
            // Se digitou o número do cliente direto, vamos padrão para renovação/detalhe
            const index = parseInt(choice) - 1;
            if (rows[index]) {
                gerenciarCliente(rows[index]);
            } else {
                listarClientes();
            }
        });
    });
}

function promptRenovacao(rows) {
    rl.question('Digite o número do cliente para RENOVAR (30 dias): ', (num) => {
        const idx = parseInt(num) - 1;
        if (rows[idx]) {
            const email = rows[idx].email;
            firestore.collection('users').doc(email).update({
                ativo: 1,
                data_criacao: admin.firestore.FieldValue.serverTimestamp()
            }).then(() => {
                console.log(`\n✅ Assinatura de ${email} renovada na Nuvem por mais 30 dias!`);
                setTimeout(listarClientes, 2000);
            }).catch(err => console.error(err.message));
        } else {
            listarClientes();
        }
    });
}

function promptToggle(rows) {
    rl.question('Digite o número do cliente para Ativar/Desativar: ', (num) => {
        const idx = parseInt(num) - 1;
        if (rows[idx]) {
            const email = rows[idx].email;
            const novoStatus = rows[idx].ativo ? 0 : 1;
            firestore.collection('users').doc(email).update({
                ativo: novoStatus
            }).then(() => {
                console.log(`\n✅ Cliente ${email} agora está ${novoStatus ? 'ATIVO' : 'INATIVO'} na Nuvem.`);
                setTimeout(listarClientes, 2000);
            }).catch(err => console.error(err.message));
        } else {
            listarClientes();
        }
    });
}

function promptResetSenha(rows) {
    rl.question('Digite o número do cliente para RESETAR SENHA: ', async (num) => {
        const idx = parseInt(num) - 1;
        if (rows[idx]) {
            const email = rows[idx].email;
            console.log(`\n⏳ Gerando nova senha para ${email}...`);
            
            const charset = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%";
            let newPassword = "";
            for (let i = 0; i < 10; ++i) newPassword += charset.charAt(Math.floor(Math.random() * charset.length));

            try {
                // 1. Firebase Admin Update
                const userRecord = await admin.auth().getUserByEmail(email);
                await admin.auth().updateUser(userRecord.uid, { password: newPassword });

                // 2. Cloud Update
                firestore.collection('users').doc(email).update({
                    reset_obrigatorio: 1
                }).then(() => {
                    console.log('\n----------------------------------------');
                    console.log('🚀 NOVA SENHA GERADA COM SUCESSO NO CLOUD:');
                    console.log(`E-mail: ${email}`);
                    console.log(`Senha Provisória: ${newPassword}`);
                    console.log('----------------------------------------\n');
                    console.log('✅ Envie essa senha pelo WhatsApp do cliente.');
                    setTimeout(listarClientes, 5000);
                });
            } catch (e) {
                console.error("Erro ao resetar no Firebase:", e.message);
                setTimeout(listarClientes, 3000);
            }
        } else {
            listarClientes();
        }
    });
}

function gerenciarCliente(client) {
    console.log(`\nGerenciando: ${client.email}`);
    console.log(`Status atual: ${client.ativo ? 'Ativo' : 'Inativo'}`);
    rl.question('Deseja [R]enovação, Reset de [S]enha ou [T]oggle Status? ', (ans) => {
        if (ans.toLowerCase() === 'r') {
            firestore.collection('users').doc(client.email).update({
                ativo: 1,
                data_criacao: admin.firestore.FieldValue.serverTimestamp()
            }).then(() => {
                console.log("Renovado na Nuvem.");
                setTimeout(listarClientes, 1000);
            });
        } else if (ans.toLowerCase() === 's') {
            promptResetSenha([client]);
        } else if (ans.toLowerCase() === 't') {
            firestore.collection('users').doc(client.email).update({
                ativo: client.ativo ? 0 : 1
            }).then(() => {
                console.log("Status alterado na Nuvem.");
                setTimeout(listarClientes, 1000);
            });
        } else {
            listarClientes();
        }
    });
}

function cls() {
    process.stdout.write('\x1Bc');
}

listarClientes();
