# Fiche voyageur

1. Remplissez `config.json` (nom du logement, adresse, votre nom, votre e-mail de contact).
2. `npm run setup` crée `.env` et affiche votre mot de passe hôte.
3. `npm start`, puis ouvrez http://localhost:3000/admin (Node 22.9 ou plus récent, aucune dépendance).

## Mise en ligne
- Choisissez un hébergeur Node avec **HTTPS** et un **disque persistant** (VPS, Railway, Render avec disque). Un hébergement statique ou serverless ne convient pas.
- Variables à y définir : `ADMIN_PASSWORD`, `DATA_KEY`, `BASE_URL` (ex. `https://fiche.mondomaine.fr`), `DATA_DIR` (chemin du disque persistant).
- Conservez `DATA_KEY` dans un endroit sûr : sans elle, les fiches sont illisibles. Ne publiez jamais `.env`.
