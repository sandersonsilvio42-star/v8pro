// Credencial via ../functions/src/admin.js (ver README).
const { admin, firestore } = require('../functions/src/admin');

async function check() {
    const email = 'tecsanderson42@gmail.com';

    try {
        const user = await admin.auth().getUserByEmail(email);
        console.log('=== FIREBASE AUTH ===');
        console.log('email :', user.email);
        console.log('uid   :', user.uid);
        console.log('disabled:', user.disabled);
    } catch(e) { console.log('AUTH ERROR:', e.message); }

    try {
        const doc = await firestore.collection('users').doc(email).get();
        console.log('\n=== FIRESTORE users/' + email + ' ===');
        if (doc.exists) {
            const d = doc.data();
            console.log('ativo            :', d.ativo);
            console.log('reset_obrigatorio:', d.reset_obrigatorio);
            const dc = d.data_criacao;
            const dcStr = dc?.toDate ? dc.toDate().toISOString() : String(dc);
            console.log('data_criacao     :', dcStr);
            if (dc?.toDate) {
                const dias = Math.floor((Date.now() - dc.toDate().getTime()) / (1000*60*60*24));
                console.log('dias desde criacao:', dias);
            }
        } else {
            console.log('DOCUMENTO NAO EXISTE');
        }
    } catch(e) { console.log('FIRESTORE ERROR:', e.message); }
}

check().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
