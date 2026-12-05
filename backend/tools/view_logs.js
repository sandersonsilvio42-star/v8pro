const fs = require('fs');
const path = require('path');

const logFile = path.join(__dirname, '..', 'server.log');

// Cores ANSI
const colors = {
    reset: "\x1b[0m",
    red: "\x1b[31m",
    green: "\x1b[32m",
    yellow: "\x1b[33m",
    blue: "\x1b[34m",
    cyan: "\x1b[36m",
    white: "\x1b[37m",
    dim: "\x1b[2m"
};

function colorize(line) {
    if (line.includes('❌') || line.includes('⚠️') || 
        line.toLowerCase().includes('erro') || line.toLowerCase().includes('falhou')) {
        return colors.red + line + colors.reset;
    }
    if (line.includes('✅') || line.includes('🚀') || 
        line.toLowerCase().includes('success') || line.toLowerCase().includes('concluída')) {
        return colors.green + line + colors.reset;
    }
    if (line.includes('🔍') || line.includes('🔄')) {
        return colors.cyan + line + colors.reset;
    }
    if (line.includes('📦') || line.includes('💰')) {
        return colors.yellow + line + colors.reset;
    }
    return colors.white + line + colors.reset;
}

console.log(colors.cyan + "=== MONITOR DE LOGS V8PRO GESTÃO ===" + colors.reset);
console.log(colors.dim + "Pressione CTRL+C para sair do monitor e voltar ao menu\n" + colors.reset);

if (!fs.existsSync(logFile)) {
    fs.writeFileSync(logFile, '');
}

// Ler o arquivo inicial
let content = fs.readFileSync(logFile, 'utf8');
content.split('\n').forEach(line => {
    if (line.trim()) console.log(colorize(line));
});

// Assistir mudanças
fs.watchFile(logFile, { interval: 500 }, (curr, prev) => {
    if (curr.mtime > prev.mtime) {
        const newContent = fs.readFileSync(logFile, 'utf8');
        const lines = newContent.split('\n');
        const prevLines = content.split('\n');
        
        if (lines.length > prevLines.length) {
            lines.slice(prevLines.length - 1).forEach(line => {
                if (line.trim() && !content.includes(line)) {
                    console.log(colorize(line));
                }
            });
            content = newContent;
        }
    }
});
