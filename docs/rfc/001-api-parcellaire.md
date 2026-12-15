---
title: API d'envoi des parcellaires
date: 2023-04-12
updated_at: 2026-10-27
contributors:
  - Laetita L (Ecocert)
  - Maud R (CartoBio)
  - Thomas P (CartoBio)
  - Hugo B (CartoBio)
---

# Mise en place d'une API Parcellaire

Les Organismes de Certification (OC) transmettent des informations de Productions à l'Agence Bio via API. CartoBio propose d'étendre cette démarche au Parcellaire, avec ou sans information géographique associée.

La mise en place de cette API constitue une première étape pour échanger automatiquement des informations entre système d'information, d'abord dans le sens "OC vers CartoBio".

## Envoi via API

Les parcellaires seront télétransmis à un rythme hebdomadaire voire journalier, sauf dérogation auprès de l'INAO.

```bash
curl --data-binary '@/chemin/vers/parcellaire.json' \
  -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: ...' \
  https://cartobio.agencebio.org/api/v2/certification/parcelles
```

### MAJ Mai 2026

Afin de répondre à la problématique des traitements longs et coûteux en ressources, nous avons mis en place une architecture adaptée autour de deux mécanismes complémentaires :

1. **Polling pattern pour le suivi des traitements asynchrones**
   - Lorsqu'un utilisateur envoie une requête, celle-ci n'est plus traitée immédiatement en mode synchrone.
   - À la place, un **job asynchrone** est créé et un identifiant unique est renvoyé au client.
   - L'utilisateur peut ensuite interroger régulièrement l'endpoint `/api/v3/import/jobs/{id}` pour récupérer l'état du traitement (`pending`, `error`, `done`, `created`) et accéder aux résultats dès qu'ils sont disponibles.
   - Ce mécanisme évite les **timeouts**, améliore la **robustesse du système** et permet de mieux **gérer la charge serveur**.

### MAJ Octobre 2026

Chaque appel transmet **un seul parcellaire** : le corps de la requête est un objet JSON (`numeroBio`, `numeroClient`, `dateAudit`, `parcelles`...), et non plus un tableau ou une suite de parcellaires. Pour envoyer plusieurs opérateurs, faire un appel par opérateur.

Conséquences :

- le statut `207 Multi-Status` n'est plus renvoyé : le parcellaire est soit accepté (`202`), soit refusé (`400`) ;
- un corps qui n'est pas un objet JSON contenant un tableau `parcelles` est refusé en `400` ; un job est tout de même créé (statut en erreur) pour tracer l'envoi et son `jobId` est renvoyé ;
- la taille du corps de la requête est limitée à 50 Mo (au-delà : `413 Payload Too Large`).

### Authentification

L'entête `Authorization` contient le jeton de service fourni par
l'Agence Bio pour s'authentifier sur l'API notifications.
Ce même jeton fonctionne avec l'API CartoBio, en preproduction
et en production.

Ce jeton peut être testé sur l'API notifications sur
le chemin `/api/oc/check-token`.

### Réponses

#### Codes HTTP

| Code HTTP | Message HTTP            | Signification                                                                                                            |
| --------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `202`     | `Accepted`              | Les données d'entrée sont validées et le processus d'import va se lancer.                                                |
| `400`     | `Bad Request`           | Le fichier JSON est invalide ou certaines données sont incorrectes et donc le traitement ne se lancera pas.              |
| `401`     | `Unauthorized`          | Le jeton d'`Authorization` est manquant, refusé par le portail de l'Agence Bio, ou révoqué.                              |
| `404`     | `Not Found`             | L'appel utilise un autre verbe HTTP que `POST` (route inconnue).                                                         |
| `413`     | `Payload Too Large`     | Le corps de la requête dépasse 50 Mo.                                                                                    |
| `500`     | `Internal Server Error` | Une erreur inattendue s'est produite de notre côté. Un bug doit être résolu pour qu'une nouvelle requête puisse aboutir. |
| `502`     | `Bad Gateway`           | Le portail de l'Agence Bio n'a pas pu vérifier le jeton (indisponible) : réessayer plus tard.                            |

#### Réponse

En cas de statut `202`, un objet représente le nombre d'objets traités.

| Chemin                  | Type    | Description                                  |
| ----------------------- | ------- | -------------------------------------------- |
| `jobId`                 | integer | id du job d'import                           |
| `nbObjetRecus`          | integer | nombre d'objets reçus                        |
| `nbObjetAcceptes`       | integer | nombre d'objets acceptés                     |
| `nbObjetRefuses`        | integer | nombre d'objets refusés                      |
| `listeNumeroBioValides` | array   | liste des numéros bios qui vont être traités |

```json
{
  "jobId": 26,
  "nbObjetRecus": 1,
  "nbObjetAcceptes": 1,
  "nbObjetRefuses": 0,
  "listeNumeroBioValides": ["181932"]
}
```

En cas de statut `400`, un objet représente le parcellaire refusé. Aucune donnée n'est enregistrée.

| Chemin            | Type    | Description                                     |
| ----------------- | ------- | ----------------------------------------------- |
| `jobId`           | integer | id du job d'import                              |
| `nbObjetRecus`    | integer | nombre d'objets reçus                           |
| `nbObjetAcceptes` | integer | nombre d'objets acceptes                        |
| `nbObjetRefuses`  | integer | nombre d'objets refuses                         |
| `listeProblemes`  | array   | liste des entrées qui ne vont pas etre traitées |

Chaque entrée de `listeProblemes` :

| Chemin      | Type   | Description                                                         |
| ----------- | ------ | ------------------------------------------------------------------- |
| `numeroBio` | string | numéro bio concerné (absent si le numéro bio lui-même est manquant) |
| `code`      | string | code d'erreur (voir tableau des cas d'erreur)                       |
| `message`   | string | message d'erreur détaillé                                           |

> `listeProblemes` est peuplé lors de la **validation initiale**, avant le traitement asynchrone du job. Il ne contient que des anomalies de type `erreur` empêchant le traitement d'un opérateur. Les `warning` n'apparaissent pas ici : ils sont disponibles uniquement dans le résultat du job (`GET /api/v3/import/jobs/:id`).

```json
{
  "jobId": 26,
  "nbObjetRecus": 1,
  "nbObjetAcceptes": 0,
  "nbObjetRefuses": 1,
  "listeProblemes": [
    {
      "numeroBio": "181934",
      "code": "OC_MISMATCH",
      "message": "Numéro client différent"
    }
  ]
}
```

Si le JSON est invalide, ou s'il ne contient pas de tableau `parcelles`, aucun job n'est créé et l'erreur suit le format commun de l'API :

```json
{
  "statusCode": 400,
  "code": "INVALID_API_REQUEST",
  "error": "Bad Request",
  "message": "Requête invalide - parcelles : Entrée invalide : tableau attendu, indéfini reçu",
  "details": [
    {
      "location": "body",
      "path": "parcelles",
      "message": "Entrée invalide : tableau attendu, indéfini reçu"
    }
  ]
}
```

#### Différents cas d'erreur

##### Validation de l'opérateur

| Cas de refus                           | Code                 | Message d'erreur                                                 |
| -------------------------------------- | -------------------- | ---------------------------------------------------------------- |
| Numéro bio inconnu                     | `UNKNOWN_NUMERO_BIO` | `Numéro bio inconnu du portail de notification`                  |
| Numéro bio sans activité de production | `NOT_PRODUCTION`     | `Numéro bio sans notification liée à une activité de production` |
| Aucun organisme certificateur          | `NO_OC`              | `Aucun organisme certificateur pour ce numéro bio.`              |
| Numéro client ne correspond pas        | `OC_MISMATCH`        | `Numéro client différent`                                        |
| Json mal formaté                       | -                    | `Le fichier JSON est invalide.`                                  |

##### Validation des dates du parcellaire

| Cas de refus                                                           | Code                               | Message d'erreur                                                                                            |
| ---------------------------------------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `dateCertificationDebut` invalide                                      | `INVALID_DATE_CERTIFICATION_DEBUT` | `champ dateCertificationDebut incorrect`                                                                    |
| `dateCertificationFin` invalide                                        | `INVALID_DATE_CERTIFICATION_FIN`   | `champ dateCertificationFin incorrect`                                                                      |
| `dateAudit` invalide                                                   | `INVALID_DATE_AUDIT`               | `champ dateAudit incorrect`                                                                                 |
| `dateCertificationDebut` postérieure ou égale à `dateCertificationFin` | `INVALID_CERTIFICATION_DATES`      | `La date de début de validité du certificat doit être antérieure à la date de fin de validité de celui-ci.` |

##### Validation des parcelles

> Les cas de type **`erreur`** provoquent le rejet de la parcelle concernée. Ils alimentent le tableau `errors` dans le résultat du job.  
> Les cas de type **`warning`** n'empêchent pas l'import mais signalent une correction automatique ou une donnée manquante non bloquante. Ils alimentent le tableau `warning` dans le résultat du job.

| Cas                                           | Code                         | Type    | Message                                                                                 |
| --------------------------------------------- | ---------------------------- | ------- | --------------------------------------------------------------------------------------- |
| `etatProduction` invalide                     | `INVALID_ETAT_PRODUCTION`    | erreur  | `champ etatProduction incorrect`                                                        |
| `dateEngagement` absente pour une conversion  | `MISSING_DATE_ENGAGEMENT`    | erreur  | `Champ date dengagement obligatoire lorsque que la parcelle est en conversion`          |
| `dateEngagement` invalide                     | `INVALID_DATE_ENGAGEMENT`    | erreur  | `champ dateEngagement incorrect`                                                        |
| Cultures absentes                             | `MISSING_CULTURES`           | erreur  | `cultures absentes`                                                                     |
| `codeCPF` inconnu                             | `INVALID_CPF`                | erreur  | `cultures inconnues: <liste des codes>`                                                 |
| Géométrie mal formatée                        | `INVALID_GEOM`               | erreur  | `champ geom incorrect : <détail>`                                                       |
| Géométrie absente                             | `MISSING_GEOM`               | warning | `Parcelle <id> n'a pas de géométrie`                                                    |
| Géométrie hors zone autorisée                 | `GEOM_OUT_OF_BOUNDS`         | warning | `Parcelle <id> en dehors des régions autorisées`                                        |
| Géométrie corrigée                            | `GEOM_CORRECTED`             | warning | `Ces parcelles ont été corrigées : <liste des id>`                                      |
| Géométrie invalide acceptée mais non corrigée | `GEOM_INVALID_NOT_CORRECTED` | warning | `Ces parcelles n'ont pas été corrigées mais sont invalides : <liste des id>`            |
| En attente pac ignoré mais parcelle acceptée  | `PAC_PENDING_WITH_ILOT`      | warning | `Parcelle <id> acceptée mais ne peut être en attente PAC car un ilôt PAC est renseigné` |

### Suivi des jobs d'import (polling)

#### `GET /api/v3/import/jobs/:id`

Retourne l'état courant d'un job d'import.

##### Codes HTTP jobs import

| Code HTTP | Signification                              |
| --------- | ------------------------------------------ |
| `200`     | Job trouvé, statut retourné.               |
| `404`     | Aucun job ne correspond à cet identifiant. |

##### Statuts possibles

| Statut    | Description                                    |
| --------- | ---------------------------------------------- |
| `CREATED` | Job créé, pas encore démarré.                  |
| `PENDING` | Job en cours de traitement.                    |
| `DONE`    | Traitement terminé avec succès.                |
| `ERROR`   | Une erreur est survenue pendant le traitement. |

##### Réponse `PENDING` ou `CREATED`

```json
{
  "status": "PENDING",
  "created": "2026-03-17T10:00:00.000Z"
}
```

##### Réponse `DONE`

Le champ `result` contient le détail du traitement.

**`errors`** : tableau d'objets à 3 éléments `[numeroBio, message, code]`. Chaque entrée correspond à une anomalie bloquante : la parcelle concernée n'est **pas** importée.

| Chemin      | Type   | Description                                |
| ----------- | ------ | ------------------------------------------ |
| `numeroBio` | string | numéro bio concerné                        |
| `message`   | string | message d'erreur détaillé                  |
| `code`      | string | code d'erreur (voir tableau de validation) |

**`warnings`** : tableau de tableau à 2 éléments `[numeroBio, warnings[]]`. Chaque entrée correspond à une anomalie non-bloquante : la parcelle concernée est importée.

Chaque objet dans le tableau `warnings` :

| Chemin      | Type   | Description                                       |
| ----------- | ------ | ------------------------------------------------- |
| `numeroBio` | string | numéro bio concerné                               |
| `code`      | string | code d'avertissement (voir tableau de validation) |
| `message`   | string | message détaillé                                  |

> Un même `numeroBio` peut apparaître à la fois dans `numeroBioValid` et avoir des entrées dans `warning` : ses parcelles ont été importées malgré les avertissements.

```json
{
  "status": "DONE",
  "nbObjetsRecus": 3,
  "nbObjetsAcceptes": 2,
  "nbObjetsRefuses": 1,
  "result": {
    "count": 3,
    "errors": [
      {
        "numeroBio": "181934",
        "message": "cultures inconnues: 01.13.49.967565",
        "code": "INVALID_CPF"
      }
    ],
    "warning": [
      [
        "181932",
        [
          {
            "numeroBio": "181932",
            "code": "MISSING_GEOM",
            "message": "Parcelle 45742 n'a pas de géométrie"
          }
        ]
      ],
      [
        "181933",
        [
          {
            "numeroBio": "181933",
            "code": "GEOM_CORRECTED",
            "message": "Ces parcelles ont été corrigées : 45800, 45801"
          }
        ]
      ]
    ],
    "numeroBioError": ["181934"],
    "numeroBioValid": [
      { "numeroBio": "181932", "nbParcelles": 3 },
      { "numeroBio": "181933", "nbParcelles": 1 }
    ]
  },
  "ended": "2026-04-13T05:00:53.272Z"
}
```

##### Réponse `ERROR`

```json
{
  "status": "ERROR",
  "error": { "name": "Error", "message": "Le fichier JSON est invalide." },
  "ended": "2026-03-17T10:01:05.000Z"
}
```

---

### Consultation des imports

#### `GET /api/v3/import/parcellaire-imports`

Liste paginée des imports de l'OC authentifié.

##### Paramètres query

| Paramètre      | Type   | Description                                                         |
| -------------- | ------ | ------------------------------------------------------------------- |
| `status`       | string | Filtre par statut (ex. `DONE,ERROR`). Valeurs séparées par virgule. |
| `from`         | string | Date de début (ISO 8601).                                           |
| `to`           | string | Date de fin (ISO 8601).                                             |
| `withPayload`  | bool   | Inclure le payload brut (`true`/`false`, défaut `false`).           |
| `withRejected` | bool   | Uniquement les imports comportant au moins un objet refusé.         |
| `page`         | number | Numéro de page (défaut `1`).                                        |
| `limit`        | number | Taille de page (défaut `20`, maximum `100`).                        |

##### Réponse

```json
{
  "data": [
    {
      "jobId": 4,
      "status": "DONE",
      "createdAt": "2026-04-13T04:57:53.587Z",
      "endedAt": "2026-04-13T04:57:53.824Z",
      "nbObjetsRecus": 1,
      "nbObjetsAcceptes": 0,
      "nbObjetsRefuses": 1,
      "result": {
        "count": 1,
        "errors": [
          {
            "numeroBio": "181932",
            "message": "cultures inconnues: 01.13.49.967565",
            "code": "INVALID_CPF"
          }
        ],
        "warning": [],
        "numeroBioError": ["181932"],
        "numeroBioValid": []
      },
      "payload": null
    }
  ],
  "meta": {
    "total": 1,
    "page": 1,
    "limit": 20
  },
  "_links": {
    "prev": null,
    "next": null
  }
}
```

---

#### `GET /api/v3/import/parcellaire-imports/:id`

Détail d'un import.

##### Paramètres query

| Paramètre | Type | Description                                               |
| --------- | ---- | --------------------------------------------------------- |
| `payload` | bool | Inclure le payload brut (`true`/`false`, défaut `false`). |

Retourne `404` si l'import n'existe pas.

##### Réponse

```json
{
  "jobId": 4,
  "status": "DONE",
  "createdAt": "2026-04-13T04:57:53.587Z",
  "endedAt": "2026-04-13T04:57:53.824Z",
  "nbObjetsRecus": 1,
  "nbObjetsAcceptes": 0,
  "nbObjetsRefuses": 1,
  "result": {
    "count": 1,
    "errors": [
      {
        "numeroBio": "181932",
        "message": "cultures inconnues: 01.13.49.967565",
        "code": "INVALID_CPF"
      }
    ],
    "warning": [],
    "numeroBioError": ["181932"],
    "numeroBioValid": []
  },
  "payload": null
}
```

### Structure de fichier

#### Audit

| Chemin                   | Type    | Obligatoire | Description                                              |
| ------------------------ | ------- | ----------- | -------------------------------------------------------- |
| `numeroBio`              | string  | **oui**     | numéro bio de l'opérateur                                |
| `numeroClient`           | string  | **oui**     | numéro client de l'opérateur                             |
| `anneeReferenceControle` | integer | **oui**     | année de référence de l'audit AB                         |
| `anneeAssolement`        | integer | non         | année de l'assolement concerné [^1]                      |
| `dateAudit`              | string  | **oui**     | date d'audit au format [ISO 8601] (`YYYY-MM-DD`)         |
| `dateCertificationDebut` | string  | **oui**     | date de début de validité de certification des parcelles |
| `dateCertificationFin`   | string  | **oui**     | date de fin de validité de certification des parcelles   |
| `numeroPacage`           | string  | non         | numéro pacage de l'opérateur (si applicable)             |
| `commentaire`            | string  | non         | notes d'audit                                            |
| `parcelles`              | array   | **oui**     | liste d'éléments de type [Parcelle](#parcelle)           |

#### Parcelle

| Chemin           | Type    | Obligatoire | Description                                                                                                                                                                           |
| ---------------- | ------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`             | string  | **oui**     | identifiant unique de parcelle (souvent appelé `PK`, `Primary Key` ou `Clé primaire`)                                                                                                 |
| `etatProduction` | enum    | **oui**     | `CONV`,`AB`, `C1`, `C2`, `C3` ou `NB`                                                                                                                                                 |
| `dateEngagement` | string  | non         | date d'engagement au format [ISO 8601] (`YYYY-MM-DD`), **obligatoire** pour les parcelles en conversion (voir si on peut avoir la date d'import et la date de conversion différencier |
| `numeroIlot`     | string  | non         | numéro d'ilot PAC (si applicable)                                                                                                                                                     |
| `numeroParcelle` | string  | non         | numéro de parcelle PAC (si applicable)                                                                                                                                                |
| `geom`           | string  | non         | coordonnées géographiques. Obligatoire si la parcelle est nouvelle. Équivalent du champ `geometry.coordinates` d'une [_feature_ GeoJSON]                                              |
| `commentaire`    | string  | non         | notes d'audit spécifiques à la parcelle                                                                                                                                               |
| `cultures`       | array   | **oui**     | liste d'éléments de type [Culture](#culture)                                                                                                                                          |
| `commune`        | number  | non         | Code commune de la parcelles                                                                                                                                                          |
| `nom`            | string  | non         | Nom de la parcelle                                                                                                                                                                    |
| `enAttentePac`   | boolean | non         | La parcelle fera l'objet de la prochaine déclaration PAC.                                                                                                                             |

#### Culture

| Chemin      | Type   | Obligatoire | Description                                       |
| ----------- | ------ | ----------- | ------------------------------------------------- |
| `codeCPF`   | string | **oui**     | code culture (nomenclature CPF Bio)               |
| `variete`   | string | non         | variété de culture (si applicable)                |
| `dateSemis` | string | non         | date de semis au format [ISO 8601] (`YYYY-MM-DD`) |
| `quantite`  | float  | non         | surface de la parcelle                            |
| `unite`     | enum   | non         | `ha` (hectare)                                    |

#### Exemple

Exemple de fichier JSON relatif à un audit de 2 parcelles. Elles comportent respectivement 1 et 2 cultures.

```json
[
  {
    "numeroBio": "110994",
    "numeroClient": "100012",
    "anneeReferenceControle": 2022,
    "anneeAssolement": 2022,
    "dateAudit": "2023-02-23",
    "dateCertificationDebut": "2023-03-01",
    "dateCertificationFin": "2024-12-31",
    "numeroPacage": "084012821",
    "commentaire": "",
    "parcelles": [
      {
        "id": "45742",
        "dateEngagement": "2018-01-01",
        "etatProduction": "AB",
        "numeroIlot": "28",
        "numeroParcelle": "1",
        "commentaire": "à revisiter l'année prochaine\nune autre ligne",
        "geom": "[[[4.8740990843182042,44.255949709765304],[4.8739614029301244,44.255016135661734],[4.8736532263747678,44.255001848456033],[4.8738004728368587,44.255928756333255],[4.8740990843182042,44.255949709765304]]]",
        "cultures": [
          {
            "codeCPF": "01.19.10.8",
            "variete": "syrah",
            "quantite": 0.25,
            "unite": "ha"
          }
        ],
        "nom": "test"
      },
      {
        "id": "45743",
        "dateEngagement": "2018-01-01",
        "etatProduction": "C1",
        "numeroIlot": "28",
        "numeroParcelle": "2",
        "cultures": [
          {
            "codeCPF": "01.21.12",
            "variete": "syrah",
            "quantite": 2,
            "unite": "ha"
          },
          {
            "codeCPF": "01.19.10.8",
            "quantite": 0.5,
            "unite": "ha",
            "commentaire": "pâturé par des moutons en été"
          }
        ]
      },
      {
        "id": "45744",
        "etatProduction": "AB",
        "numeroIlot": "28",
        "numeroParcelle": "3",
        "cultures": [
          {
            "codeCPF": "01.11.12",
            "variete": "rieti, mottet blanc",
            "dateSemis": "2023-10-10",
            "quantite": 10,
            "unite": "ha"
          },
          {
            "codeCPF": "01.11.95",
            "dateSemis": "2023-07-01",
            "quantite": 10,
            "unite": "ha"
          }
        ]
      }
    ]
  }
]
```

### Algorithme de mise à jour

#### Principe

L'API Parcellaire permet de mettre à jour les données d'un parcellaire, des parcelles et des cultures.
Un parcellaire est identifié par le couple `numeroBio` et `dateAudit`.
Si des données sont déjà enregistrées pour un parcellaire, les données sont mises à jour
avec les nouvelles valeurs. Pour supprimer une valeur existante pour un champ, il suffit donc d'envoyer une chaîne vide
`''` pour ce champ. Les champs non-requis par l'API peuvent être omis ou envoyés avec une valeur
`null`, ils ne seront pas modifiés.

### Parcelles

Le cas particulier des parcelles est traité de la manière suivante :

- si une parcelle avec le même identifiant est déjà enregistrée pour un opérateur, elle est mise à jour avec les nouvelles valeurs
- si aucune parcelle avec le même identifiant n'est pas déjà enregistrée pour un opérateur, elle est ajoutée
- si une parcelle est déjà enregistrée pour un opérateur mais qu'aucune parcelle avec le même identifiant n'est présente dans les données envoyées, elle est supprimée

## Implémentation technique

[`parseAPIParcellaireStream()` et `parcellaireStreamToDb()` dans `src/modules/imports/imports.service.js`](../../src/modules/imports/imports.service.js).

[GeoJSON]: https://geojson.org/
[ISO 8601]: https://www.iso.org/iso-8601-date-and-time-format.html

[^1]: si cette valeur n'est pas renseignée, on considère qu'elle équivaut à `anneeReferenceControle`.
