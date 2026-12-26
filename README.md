# Fiche voyageur

1. Remplissez `config.json` (nom du logement, adresse, votre nom, votre e-mail de contact).
2. `npm install`, puis `npm run setup` crée `.env` et affiche votre mot de passe hôte.
3. `npm start`, puis ouvrez http://localhost:3000/admin (Node 22.9 ou plus récent).

## Mise en ligne sur Vercel
- Connectez un espace **Vercel Blob privé** au projet : les fiches y sont enregistrées, déjà chiffrées par le site.
- Variables, pour la production seulement : `ADMIN_PASSWORD`, `DATA_KEY`, `CRON_SECRET` (16 caractères aléatoires ou plus). `BASE_URL` est utile seulement avec un domaine personnel.
- La tâche quotidienne de `vercel.json` supprime les fiches de plus de 6 mois.
- Conservez `DATA_KEY` dans un endroit sûr : sans elle, les fiches sont illisibles. Ne publiez jamais `.env`.

Sur un serveur Node classique, les fiches sont enregistrées dans `DATA_DIR` (disque persistant et HTTPS nécessaires).
