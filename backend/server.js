// server.js — Runner LOCAL do V8PRO (desenvolvimento na sua máquina).
//
//   npm install   (dentro de backend/)
//   npm start     (sobe em http://localhost:3001)
//
// Em produção o mesmo app roda como Cloud Function (ver
// backend/functions/index.js) atrás do rewrite /api/** do Hosting.
// O frontend é servido daqui apenas no modo local; em produção
// quem serve o frontend é o Firebase Hosting.
require('dotenv').config();
const express = require('express');
const path = require('path');

const app = require('./functions/src/app');

const PORT = process.env.PORT || 3001;
const HOST = '0.0.0.0';

// Servir o frontend (só no modo local)
app.use(express.static(path.join(__dirname, '../frontend')));

app.listen(PORT, HOST, () => {
    console.log(`🚀 V8PRO LOCAL na porta ${PORT} — http://localhost:${PORT}`);
});

process.on('unhandledRejection', (reason) => {
    console.error('⚠️ [UNHANDLED REJECTION]:', reason);
});
