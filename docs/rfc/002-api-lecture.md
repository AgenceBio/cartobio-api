---
title: API de lecture des parcellaires
date: 2023-12-05
updated_at: 2025-10-02
contributors:
  - Maud R (CartoBio)
  - Thomas P (CartoBio)
  - Hugo B (CartoBio)
---

# Mise en place d'une API de lecture des parcellaires

La mise en place de cette API constitue un mécanisme pour récupérer les données géographique d'un parcellaire opérateur, ainsi que de ses dernières informations de certification.

## Proposition

### Accès via API HTTP

```bash
curl -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: ...' \
  https://cartobio.agencebio.org/api/v2/certification/parcellaire/:numeroBio
```

### Authentification

L'entête `Authorization` contient le jeton de service fourni par
l'Agence Bio pour s'authentifier sur l'API notifications.
Ce même jeton fonctionne avec l'API CartoBio, en preproduction
et en production.

Ce jeton peut être testé sur l'API notifications sur
le chemin `/api/oc/check-token`.

### Filtres et versions

Par défaut, l'API renvoie les données de la version la plus récemment modifiée du parcellaire.
Il est possible de spécifier des filtres pour obtenir les données d'une version spécifique.

| Paramètre                | Type     | Description                                                                                            | Numero bio | ALL |
| ------------------------ | -------- | ------------------------------------------------------------------------------------------------------ | ---------- | --- |
| `anneeAudit`             | `string` | Année de l'audit                                                                                       | Oui        | Oui |
| `statut`                 | `string` | Statut de certification ([cf. statuts de certification](#valeurs-possibles--statuts-de-certification)) | Oui        | Oui |
| `anneeReferenceControle` | `number` | Année de référence du contrôle                                                                         | Non        | Oui |
| `limit`                  | `number` | Nombre de résultat à retourner                                                                         | Non        | Oui |
| `start`                  | `number` | Index du premier résultat à retourner (offset de pagination)                                           | Non        | Oui |

Les paramètres optionnels limit et start permettent de définir une pagination des résultats. `limit` vaut 100 par défaut et 1000 au maximum ; le lien `_links.next` donne la page suivante.

Un OC ne lit que les parcellaires de ses opérateurs actuels. Si le dernier parcellaire a été créé par un autre OC, les notes d'audit, demandes, annotations et commentaires de parcelle sont masqués.

```bash
curl -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  -H 'Authorization: ...' \
  https://cartobio.agencebio.org/api/v2/certification/parcellaire/:numeroBio?anneeAudit=2024&statut=OPERATOR_DRAFT
```

Il est possible de récupérer les données de tous les opérateurs d'un organisme de certification en une seule requête.
Dans ce cas, une liste d'objets est retournée. Un seul objet est retourné par opérateur, et les mêmes filtres
sont disponibles.

```bash
curl -H 'Accept: application/json' \
  -H 'Content-Type: application/json' \
  -H 'Authorization
    https://cartobio.agencebio.org/api/v2/certification/parcellaires?anneeAudit=2024&statut=OPERATOR_DRAFT
```

### Réponses

#### Codes HTTP

| Code HTTP | Message HTTP            | Signification                                                                                                            |
| --------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `200`     | `OK`                    | Tout s'est bien passé.                                                                                                   |
| `400`     | `Bad Request`           | Paramètre de requête invalide.                                                                                           |
| `401`     | `Unauthorized`          | Le jeton d'`Authorization` est manquant, refusé ou révoqué, ou l'opérateur n'est pas (ou plus) client de cet OC.         |
| `404`     | `Not Found`             | Opérateur inconnu, aucun parcellaire trouvé pour ce numéro bio, ou verbe HTTP autre que `GET` (route inconnue).          |
| `500`     | `Internal Server Error` | Une erreur inattendue s'est produite de notre côté. Un bug doit être résolu pour qu'une nouvelle requête puisse aboutir. |
| `502`     | `Bad Gateway`           | Le portail de l'Agence Bio n'a pas pu vérifier le jeton (indisponible) : réessayer plus tard.                            |

En cas de statut `200`, un objet JSON représentant l'opérateur, son parcellaire et son statut de certification.

#### Propriétés de la réponse

Pour `/parcellaire/:numeroBio`, la réponse est directement l'objet décrit ci-dessous.

Pour `/parcellaires`, la réponse est un objet JSON contenant deux clés principales :

- **`data`** : la liste des objets décrits ci-dessous
- **`_links`** : un objet optionnel qui contient les URLs de pagination
  - `prev` : URL de la page précédente si disponible
  - `next` : URL de la page suivante si disponible

##### Structure de `data`

| Clé                                    | Type                                     | Description                                                                                          |
| -------------------------------------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `numeroBio`                            | `string`                                 | Numéro bio de l'opérateur                                                                            |
| `version_name`                         | `string`                                 | Nom de la version                                                                                    |
| `certification`                        | `object`                                 | -                                                                                                    |
| `certification.statut`                 | `string`                                 | Statut du parcellaire ([cf. statuts de certification](#valeurs-possibles--statuts-de-certification)) |
| `certification.dateAudit`              | `string`                                 | Date de l'audit s'il a eu lieu (au format [ISO 8601])                                                |
| `certification.dateDebut`              | `string`                                 | Date de début de validité de certification du parcellaire (au format [ISO 8601])                     |
| `certification.dateFin`                | `string`                                 | Date de fin de validité de certification du parcellaire (au format [ISO 8601])                       |
| `certification.demandesAudit`          | `string`                                 | Mémo à l'intention de l'exploitant                                                                   |
| `certification.notesAudit`             | `string`                                 | Notes final de l'audit                                                                               |
| `certification.anneeReferenceControle` | `number`                                 | Annee de la reference controle                                                                       |
| `parcellaire`                          | [`FeatureCollection`][FeatureCollection] | Le parcellaire géographique (voir [ci-après](#format-du-parcellaire))                                |

#### Format du parcellaire

Le parcellaire est représenté en utilisant le [format standardisé **GeoJSON**][GeoJSON], par un objet de type [`FeatureCollection`][FeatureCollection].

- chaque parcelle est un objet de type [`Feature`][Feature]
- la clé standard `geometry` est forcément de type [`Polygon`][Polygon]
- la clé standard `properties` est utilisée sur chaque `Feature` pour enregistrer les données de chaque parcelles

##### Propriétés obligatoires

| Clé                | Type     | Description                                                                                                             |
| ------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------- |
| `id`               | `string` | Identifiant de la parcelle                                                                                              |
| `commune`          | `string` | Code INSEE de la commune                                                                                                |
| `cultures`         | `array`  | Liste des cultures en place ([cf. Cultures](#cultures))                                                                 |
| `niveauConversion` | `string` | Niveau de conversion en Agriculture Biologique ([cf. niveaux de conversion](#valeurs-possibles--niveaux-de-conversion)) |
| `dateEngagement`   | `string` | Date d'engagement en Agriculture Biologique de la parcelle (si applicable) (au format [ISO 8601])                       |
| `commentaire`      | `string` | Notes d'audit spécifiques à la parcelle                                                                                 |
| `annotations`      | `json`   | Liste d'étiquettes ([cf. Annotations](#valeurs-possibles--annotations))                                                 |
| `surface`          | `float`  | Surface totale de la parcelle (en hectare) calculée à partir de ses contours géographiques                              |

##### Propriétés facultatives

| Clé                   | Type     | Description                                                                                        |
| --------------------- | -------- | -------------------------------------------------------------------------------------------------- |
| `dateAjout`           | `string` | Date d'ajout sur CartoBio (au format [ISO 8601])                                                   |
| `dateMiseAJour`       | `string` | Date de modification sur CartoBio (au format [ISO 8601])                                           |
| `nom`                 | `string` | Nom de la parcelle                                                                                 |
| `numeroPacage`        | `string` | Numéro PACAGE                                                                                      |
| `numeroIlotPAC`       | `number` | Numéro de l'ilôt PAC                                                                               |
| `numeroParcellePAC`   | `number` | Numéro de la parcelle PAC                                                                          |
| `referenceCadastrale` | `string` | Références cadastrales complètes (code INSEE + préfixe + section + numéro), séparées par un espace |

##### Cultures

| Clé         | Type     | Description                                                                               |
| ----------- | -------- | ----------------------------------------------------------------------------------------- |
| `cpf`       | `string` | Code CPF de la culture[^cpf]                                                              |
| `surface`   | `float`  | (facultatif) Surface de la culture. Utile en cas de multi-cultures sur une même parcelle. |
| `unite`     | `enum`   | (facultatif) Unité exprimée de la surface. Par défaut, en _hectare_.                      |
| `variete`   | `string` | (facultatif) Variété de la culture                                                        |
| `dateSemis` | `string` | (facultatif) Date de semis (au format [ISO 8601])                                         |

#### Valeurs possibles : statuts de certification

| Valeur                  | Description                 |
| ----------------------- | --------------------------- |
| `OPERATOR_DRAFT`        | Parcellaire importé         |
| `AUDITED`               | Contrôle terminé            |
| `PENDING_CERTIFICATION` | En attente de certification |
| `CERTIFIED`             | Certifié                    |

#### Valeurs possibles : niveaux de conversion

| Valeur | Description                                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------------------------------ |
| `CONV` | Conventionnel                                                                                                            |
| `C0`   | Conventionnel                                                                                                            |
| `C1`   | Conversion 1<sup>ère</sup> année                                                                                         |
| `C2`   | Conversion 2<sup>ème</sup> année                                                                                         |
| `C3`   | Conversion 3<sup>ème</sup> année                                                                                         |
| `AB`   | Agriculture Biologique                                                                                                   |
| `AB?`  | Engagée en AB, mais niveau indéterminé (C1, C2, C3 ou AB) tant qu'il n'est pas précisé par l'organisme de certification. |

#### Valeurs possibles : unités

| Valeur | Description          |
| ------ | -------------------- |
| `ha`   | Hectare (par défaut) |
| `%`    | Pourcentage          |

#### Valeurs possibles : annotations

| Clés                   | Valeurs possibles      | Description             |
| ---------------------- | ---------------------- | ----------------------- |
| `reduction-conversion` | `accepted`, `rejected` | Réduction de conversion |
| `downgraded`           | `accepted`, `rejected` | Déclassement            |
| `risky`                | `true`                 | À risque                |
| `sampled`              | `true`                 | Prélèvement effectué    |
| `surveyed`             | `true`                 | Visitée                 |

#### Exemple

Exemple de fichier JSON relatif à un audit de 1 parcelles avec 1 culture permanente, et 2 cultures prévues.

```json
{
  "numeroBio": "9999",
  "certification": {
    "statut": "CERTIFIED",
    "dateDebut": "2023-05-14",
    "dateFin": "2024-11-14",
    "demandesAudit": "Memo à l'intention de l'exploitant",
    "notesAudit": "Notes final d'audit"
  },
  "parcellaire": {
    "type": "FeatureCollection",
    "features": [
      {
        "id": 45742,
        "geometry": {
          "type": "Polygon",
          "coordinates": [...]
        },
        "properties": {
          "id": 45742,
          "annotations": { "surveyed": true },
          "commentaire": "Visitée, Prélèvement effectué",
          "commune": "97411",
          "dateAjout": "2022-03-13:37:42Z",
          "dateEngagement": "2022-12-31",
          "dateMiseAJour": "2023-01-01T12:34:56Z",
          "cultures": [
            {
              "cpf": "01.21.12",
              "surface": 1.00,
              "unite": "ha",
              "variete": "Chardonnay"
            },
            {
              "cpf": "01.19.10.7",
              "surface": 0.30,
              "unite": "ha",
              "variete": "trèfle incarnat",
              "dateSemis": "2023-03-15"
            },
            {
              "cpf": "01.19.10.7",
              "variete": "trèfle lotier",
              "dateSemis": "2023-03-15"
            }
          ],
          "niveauConversion": "AB",
          "nom": "Haut de la colline",
          "numeroPacage": "999100540",
          "numeroIlotPAC": "1",
          "numeroParcellesPAC": "3",
          "referenceCadastrale": "97411000BP0885"
        }
      }
    ]
  }
}
```

[^cpf]: Selon l'extension de la nomenclature CPF gérée par l'Agence Bio. Elle garantit que opérateurs _et_ organismes de certification décrivent l'assolement d'une manière commune.

[GeoJSON]: https://geojson.org/
[ISO 8601]: https://www.iso.org/iso-8601-date-and-time-format.html
[FeatureCollection]: https://datatracker.ietf.org/doc/html/rfc7946#section-3.3
[Feature]: https://datatracker.ietf.org/doc/html/rfc7946#section-3.2
[Polygon]: https://datatracker.ietf.org/doc/html/rfc7946#section-3.1.6
