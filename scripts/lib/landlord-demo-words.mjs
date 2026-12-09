// What the three-minute reading of the sample lease says at each beat (it is also the caption, EN and FR, WebVTT).
// Landlord side, the lease alone, the fictitious cast: every name and amount of the lease is invented (« DOCUMENT FICTIF »).
// The report is a reading aid, never a legal verdict (C.c.Q. art. 1899 and 1904 are cited; a lawyer validates).

export const BEATS = [
  "intro",
  "library",
  "lease",
  "check",
  "running",
  "finding",
  "citation",
  "landlord",
  "quote",
  "pdf",
  "seal",
  "outro",
];

/** Words per minute of the macOS voices used for the narrated file (scripts/lib/take.mjs SPEECH_RATE). */
export const SPEECH_WORDS_PER_MINUTE = { en: 175, fr: 165 };

export const WORDS = {
  intro: {
    en: "A landlord in Montréal is about to rent out a flat. Before signing, he wants his lease read the way a careful person would read it. This is Verikora, with a sample lease: every name and every amount in it is invented.",
    fr: "Un locateur de Montréal s'apprête à louer un logement. Avant de signer, il veut que son bail soit lu comme le ferait une personne minutieuse. Voici Verikora, avec un bail témoin : chaque nom et chaque montant y est inventé.",
  },
  library: {
    en: "His library holds one document, the sample lease. Nothing else is here: no applicant, no pay stub, no personal file. The demo shows one lease and nothing about anyone. Everything you see is public demo data.",
    fr: "Sa bibliothèque contient un seul document, le bail témoin. Rien d'autre : aucun candidat, aucun relevé de paie, aucun dossier personnel. La démonstration montre un bail, et rien sur personne. Tout ce que vous voyez est une donnée de démonstration publique.",
  },
  lease: {
    en: "Verikora keeps the lease exactly as it was written and shows its text. The term, the monthly rent, the heating included, and the mandatory notice of the Tribunal administratif du logement, the TAL, are all there to read. He can scroll through it as slowly as he likes.",
    fr: "Verikora garde le bail tel qu'il a été écrit et en montre le texte. La durée, le loyer mensuel, le chauffage inclus et l'avis obligatoire du Tribunal administratif du logement, le TAL, s'y lisent tels quels. Il peut la parcourir aussi lentement qu'il le souhaite.",
  },
  check: {
    en: "He asks for the Québec lease check. Each check is a traced run of Sovkora, the engine behind Verikora, and it applies a written set of rules to this lease, one rule at a time.",
    fr: "Il demande la vérification de bail québécoise. Chaque vérification est une exécution tracée de Sovkora, le moteur derrière Verikora, qui applique à ce bail un ensemble de règles écrites, une règle à la fois.",
  },
  running: {
    en: "The engine is working. In this recording the wait is sped up, and that is the only thing that is sped up. Nothing is cut, and the numbers on the screen are the engine's own answer.",
    fr: "Le moteur travaille. Dans cet enregistrement, l'attente est accélérée, et c'est la seule chose qui l'est. Rien n'est coupé, et les chiffres à l'écran sont la réponse même du moteur.",
  },
  finding: {
    en: "The report comes back with a blocking finding: some clauses of this lease are forbidden. One bars children from the flat. One asks for a security deposit at signing. One asks for twelve postdated cheques. The report shows each finding with its severity.",
    fr: "Le rapport revient avec un constat bloquant : certaines clauses de ce bail sont interdites. L'une interdit les enfants dans le logement. Une autre exige un dépôt de sécurité à la signature. Une autre demande douze chèques postdatés. Le rapport montre chaque constat avec sa gravité.",
  },
  citation: {
    en: "Every finding says where the rule comes from. The Civil Code of Québec forbids these clauses, in articles 1899 and 1904. The report names the articles, so the landlord can check them himself instead of taking a machine's word for it.",
    fr: "Chaque constat dit d'où vient la règle. Le Code civil du Québec interdit ces clauses, aux articles 1899 et 1904. Le rapport nomme les articles, pour que le locateur puisse les vérifier lui-même plutôt que de croire une machine sur parole.",
  },
  landlord: {
    en: "The report is written for the landlord. It explains what these clauses cost the person who wrote them: they have no effect, and they expose the lease to a challenge before the Tribunal administratif du logement.",
    fr: "Le rapport est écrit pour le locateur. Il explique ce que ces clauses coûtent à celui qui les a écrites : elles sont sans effet, et elles exposent le bail à une contestation devant le Tribunal administratif du logement.",
  },
  quote: {
    en: "Each finding quotes the passage of the lease it relied on, word for word, and shows where it is. Nothing is concluded without a quote that anyone can find in the document. If the engine is unsure, it says so, and it never guesses.",
    fr: "Chaque constat cite le passage du bail sur lequel il s'appuie, mot pour mot, et indique où il se trouve. Rien n'est conclu sans une citation que chacun peut retrouver dans le document. Si le moteur hésite, il le dit, et il ne devine jamais.",
  },
  pdf: {
    en: "The landlord downloads the signed PDF of the report. It is the copy he can keep, send to his lawyer, or show if the application is ever unavailable.",
    fr: "Le locateur télécharge le PDF signé du rapport. C'est la copie qu'il peut conserver, envoyer à son avocat, ou montrer si l'application est un jour indisponible.",
  },
  seal: {
    en: "He drops that PDF into the seal check. The seal verifies: the file is the one Verikora produced, and no one has changed a word of it since.",
    fr: "Il dépose ce PDF dans la vérification du sceau. Le sceau est vérifié : le fichier est bien celui que Verikora a produit, et personne n'en a modifié un mot depuis.",
  },
  outro: {
    en: "That is the whole reading, in about three minutes. Verikora helps the landlord see what to fix. It does not replace a lawyer, and what it says on the law is to be validated by one.",
    fr: "Voilà toute la lecture, en environ trois minutes. Verikora aide le locateur à voir ce qu'il faut corriger. Il ne remplace pas un avocat, et ce qu'il dit du droit doit être validé par un avocat.",
  },
};
