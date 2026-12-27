# Fiche voyageur

1. Remplissez `config.json` (nom du logement, adresse, votre nom, votre e-mail de contact).
2. `npm install`, puis `npm run setup` crée `.env` et affiche votre mot de passe hôte.
3. `npm start`, puis ouvrez http://localhost:3000/admin (Node 22.9 ou plus récent).

## Mise en ligne sur Vercel
- Connectez un espace **Vercel Blob privé** au projet : les fiches y sont enregistrées, déjà chiffrées par le site.
- Variables, pour la production seulement : `ADMIN_PASSWORD`, `DATA_KEY`, `CRON_SECRET` (16 caractères aléatoires ou plus). `BASE_URL` est utile seulement avec un domaine personnel.
- La tâche quotidienne de `vercel.json` supprime les fiches de plus de 6 mois. Une seconde tâche importe les réservations iCal (`/api/sync`, même `CRON_SECRET`).
- Conservez `DATA_KEY` dans un endroit sûr : sans elle, les fiches sont illisibles. Ne publiez jamais `.env`.
- Dans l’espace hôte, ajoutez une annonce avec le lien iCal Airbnb et/ou Booking.com. Les séjours importés reçoivent automatiquement un lien de fiche voyageur. Les anciennes données restent lisibles : `listings` est ajouté au fichier chiffré, sans migration manuelle.

Sur un serveur Node classique, les fiches sont enregistrées dans `DATA_DIR` (disque persistant et HTTPS nécessaires). Les calendriers sont aussi relus au démarrage, toutes les 30 minutes, et à l’ouverture de `/admin` s’ils datent de plus de 30 minutes.
