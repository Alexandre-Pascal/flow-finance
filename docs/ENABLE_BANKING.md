# Enable Banking — intégration

## Prérequis

1. Compte [Enable Banking](https://enablebanking.com/sign-in)
2. App **Production** avec clé `.pem` et ID application
3. Comptes liés via **Activate by linking accounts**
4. App déployée en **HTTPS** (Vercel) — `localhost` refusé en Production

## Variables d'environnement

```env
ENABLE_BANKING_APP_ID=uuid-de-votre-app
ENABLE_BANKING_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"
ENABLE_BANKING_REDIRECT_URL=https://votre-app.vercel.app/api/bank/callback
ENABLE_BANKING_ASPSP_NAME=Crédit Agricole Toulouse 31
ENABLE_BANKING_ASPSP_COUNTRY=FR
NEXT_PUBLIC_APP_URL=https://votre-app.vercel.app
CRON_SECRET=secret-aleatoire-pour-cron
```

### Choix de région CA

L'UI Paramètres propose les caisses listées dans `src/lib/enable-banking/aspsps.ts` (Toulouse 31 et Nord Midi-Pyrénées). Le nom exact doit correspondre à Enable Banking ; `ENABLE_BANKING_ASPSP_NAME` sert de fallback si `?aspsp=` est absent.

### Lier les comptes famille (mode restreint)

1. Chaque personne se connecte avec son compte Google.
2. Elle choisit sa région CA et lance OAuth.
3. Dans le Control Panel Enable Banking → **Activate by linking accounts**, lier le compte bancaire de la personne à ton app.

Sans cette étape, l'OAuth peut échouer ou ne renvoyer aucun compte.

## Endpoints

| Route | Méthode | Description |
|-------|---------|-------------|
| `/api/bank/connect` | GET | Démarre OAuth → redirect banque |
| `/api/bank/callback` | GET | Callback OAuth, crée comptes + sync initiale |
| `/api/bank/sync` | GET, POST | Sync cron (GET) ou manuelle utilisateur (POST, session) |

### Cron Vercel

Configuré dans [`vercel.json`](../vercel.json) — **6h UTC** quotidien (`0 6 * * *`).

- Vercel invoque la route en **GET** (pas POST).
- Vercel envoie `Authorization: Bearer <CRON_SECRET>` si la variable est définie.
- Le cron utilise `SUPABASE_SERVICE_ROLE_KEY` (client admin) pour sync tous les utilisateurs actifs.
- La sync manuelle depuis **Paramètres** (« Synchroniser ») reste un POST avec la session utilisateur (`strategy: default`, incrémentale). « Resynchroniser tout l'historique » utilise `?full=1` (`strategy: longest` + remap).

#### Déclencher manuellement

Il n’y a **pas** de bouton « Run » fiable dans le dashboard Vercel (Observability → Cron Jobs sert surtout au monitoring). Utiliser :

**CLI** (recommandé — nécessite CLI ≥ 54, pas la version globale ancienne) :

```bash
npx vercel@latest crons run /api/bank/sync
```

**curl** (équivalent à l’appel cron) :

```bash
curl -i "https://votre-app.vercel.app/api/bank/sync" \
  -H "Authorization: Bearer $CRON_SECRET"
```

Réponse attendue : `200` avec `{"synced":N,"users":M}`.

**Dans l’app** : Paramètres → « Synchroniser » (sync du compte connecté uniquement, pas le cron multi-utilisateurs).

#### Vérifier les logs

Vercel → Observability → `/api/bank/sync` → Logs, ou filtre `requestPath:/api/bank/sync`.

## Flux technique

1. **JWT RS256** signé avec la clé privée (`src/lib/enable-banking/jwt.ts`)
2. `POST /auth` → URL de redirection banque
3. `POST /sessions` avec `code` → `session_id` + comptes
4. `GET /accounts/{uid}/transactions` avec `strategy=longest` puis `default`

### Sync incrémentale

Le cron (`strategy=default`) utilise `accounts.last_transactions_synced_at` (pas `updated_at`, qui est réinitialisé à chaque refresh de solde) avec un chevauchement de 3 jours pour rattraper les transactions postées en retard. Première sync : pas de `date_from` (historique complet).

## Limites connues

| Limite | Détail |
|--------|--------|
| Consentement | ~180 jours, puis Paramètres → « Reconnecter » (comptes et historique conservés) |
| Historique | Souvent 90j en sync background après fenêtre initiale |
| Mode restreint | Uniquement les comptes que **vous** avez liés dans le Control Panel |
| Coût | 0 € en usage perso restreint |

## Pages légales

Requises pour Enable Banking Production (URLs HTTPS) :

- `/fr/privacy` — [`src/app/[locale]/privacy/page.tsx`](../src/app/[locale]/privacy/page.tsx)
- `/fr/terms` — [`src/app/[locale]/terms/page.tsx`](../src/app/[locale]/terms/page.tsx)

## Module code

```
src/lib/enable-banking/
├── jwt.ts      # Authentification API
├── client.ts   # HTTP wrappers
├── types.ts    # Mappers
└── sync.ts     # Sync → Supabase
```
