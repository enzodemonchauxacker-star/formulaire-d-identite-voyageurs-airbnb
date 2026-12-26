// Crée le fichier .env avec un mot de passe et une clé de chiffrement aléatoires.
const fs = require('fs'), crypto = require('crypto');
if (fs.existsSync('.env')) { console.log('.env existe déjà, rien n’a été modifié.'); process.exit(0); }
const pass = crypto.randomBytes(12).toString('base64url');
fs.writeFileSync('.env', `ADMIN_PASSWORD=${pass}\nDATA_KEY=${crypto.randomBytes(32).toString('hex')}\nBASE_URL=http://localhost:3000\nPORT=3000\n`, { mode: 0o600 });
console.log('Fichier .env créé.\nMot de passe de l’espace hôte : ' + pass);
