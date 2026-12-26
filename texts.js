module.exports = {
  fr: {
    title: 'Fiche voyageur', lead: 'Chaque adulte du séjour remplit sa propre fiche avant l’arrivée.', arrival: 'Arrivée', departure: 'Départ',
    you: 'Votre identité', last: 'Nom', first: 'Prénoms', nationality: 'Nationalité', choose: 'Choisir', stateless: 'Apatride', phone: 'Téléphone mobile',
    police: 'Fiche individuelle de police', policeHint: 'La loi française demande ces informations aux voyageurs de nationalité étrangère.',
    birthDate: 'Date de naissance', birthPlace: 'Lieu de naissance', email: 'E-mail', address: 'Domicile habituel',
    children: 'Enfants de moins de 15 ans (facultatif)', childrenHint: 'Un enfant par ligne : nom et prénom. Un seul adulte les déclare.',
    signature: 'Signature', signatureHint: 'Signez avec le doigt ou la souris.', clear: 'Effacer la signature', submit: 'Envoyer ma fiche',
    fix: 'Certaines informations sont à corriger. Pensez à signer de nouveau.', required: 'Ce champ est obligatoire.', badPhone: 'Numéro invalide. Exemple : +33 6 12 34 56 78', badDate: 'Date invalide.', badEmail: 'Adresse e-mail invalide.', needSignature: 'Votre signature est nécessaire.',
    thanks: 'Fiche envoyée', thanksText: 'Merci, votre hôte l’a bien reçue. Un autre adulte vous accompagne ?', another: 'Remplir une autre fiche',
    expired: 'Lien indisponible', expiredText: 'Ce lien n’est plus valable. Demandez-en un nouveau à votre hôte.',
    privacy: 'Vos données',
    privacyText: (h, c) => `${h} est responsable de ces données. Elles servent à gérer votre séjour et, pour les voyageurs étrangers, à établir la fiche individuelle de police, transmise aux autorités sur demande. Elles sont chiffrées et supprimées après 6 mois. Pour y accéder, les corriger ou demander leur effacement : ${c}. Vous pouvez aussi saisir la CNIL (cnil.fr). Aucune photo de pièce d’identité ni donnée bancaire ne vous est demandée ici.`
  },
  en: {
    title: 'Guest registration', lead: 'Each adult staying fills in their own form before arrival.', arrival: 'Arrival', departure: 'Departure',
    you: 'Your identity', last: 'Last name', first: 'First names', nationality: 'Nationality', choose: 'Select', stateless: 'Stateless', phone: 'Mobile phone',
    police: 'Police registration form', policeHint: 'French law requires these details from guests who are not French nationals.',
    birthDate: 'Date of birth', birthPlace: 'Place of birth', email: 'Email', address: 'Home address',
    children: 'Children under 15 (optional)', childrenHint: 'One child per line: last name and first name. Only one adult needs to list them.',
    signature: 'Signature', signatureHint: 'Sign with your finger or mouse.', clear: 'Clear signature', submit: 'Send my form',
    fix: 'Some details need correcting. Please sign again too.', required: 'This field is required.', badPhone: 'Invalid number. Example: +44 7700 900123', badDate: 'Invalid date.', badEmail: 'Invalid email address.', needSignature: 'Your signature is required.',
    thanks: 'Form sent', thanksText: 'Thank you, your host has received it. Is another adult travelling with you?', another: 'Fill in another form',
    expired: 'Link unavailable', expiredText: 'This link is no longer valid. Ask your host for a new one.',
    privacy: 'Your data',
    privacyText: (h, c) => `${h} is responsible for this data. It is used to manage your stay and, for non-French guests, to complete the police registration form, given to the authorities on request. It is encrypted and deleted after 6 months. To access, correct or erase it: ${c}. You can also contact the French data protection authority (cnil.fr). You are never asked for a photo of your ID or for bank details here.`
  }
};
