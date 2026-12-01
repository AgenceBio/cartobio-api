const AdmZip = require('adm-zip')
const { getAllParcelles } = require('./utils-pdf')
const { fetchOperatorByNumeroBio } = require('./agence-bio.js')

const pool = require('../db.js')
const { AttestationsProductionsStatus, AttestationsProductionsType } = require('../enums')
const { createPdfContent } = require('./generate-pdf-content')
const attestationsStorage = require('./attestations-storage')

/**
 *
 * @param {import('crypto').UUID} recordId
 * @param {AttestationsProductionsStatus} status
 * @param {AttestationsProductionsType} type
 * @param {string} path
 */
function updateAttestationsProductions (recordId, status, type, path = null) {
  return pool.query(
    `INSERT INTO attestations_productions (record_id, type, status, path)
    VALUES ($1, $2, $3, $4)
    ON CONFLICT (record_id, type)
    DO UPDATE SET status = $3, path = $4, updated_at = CURRENT_TIMESTAMP`,
    [recordId, type, status, path]
  )
}

/**
 *
 * @param {import('crypto').UUID} recordId
 * @param {AttestationsProductionsType} type
 */
async function getAttestationProduction (recordId, type) {
  const { rows } = await pool.query(
    `SELECT path FROM attestations_productions ap
    JOIN cartobio_operators co ON co.record_id = ap.record_id
    WHERE ap.record_id = $1
    AND ap.updated_at > co.updated_at
    AND ap.status = 'generated'
    AND ap.type = $2
    `, [recordId, type]
  )

  return rows && rows.length > 0 ? rows[0] : null
}

/**
 *
 * @param {string} numeroBio
 * @param {import('crypto').UUID} recordId
 * @param {boolean} force
 * @param {boolean} pac
 * @param {boolean} zip
 */
async function * generatePDF (numeroBio, recordId, force = false, pac = false, zip = false) {
  const PDF_TYPES = pac || zip ? [AttestationsProductionsType.PACDETAILS, AttestationsProductionsType.PACCOMPLET] : [AttestationsProductionsType.COMPLET]
  const needZip = zip
  let yieldCount = true
  if (force) {
    await Promise.all(
      PDF_TYPES.map((type) =>
        updateAttestationsProductions(recordId, AttestationsProductionsStatus.STARTED, type)
      )
    )
  } else {
    const attestationsProductions = await Promise.all(
      PDF_TYPES.map((type) => getAttestationProduction(recordId, type))
    )
    const validAttestations = attestationsProductions.filter(Boolean)
    // zip : servi depuis le cache seulement si toutes les attestations attendues sont là
    const cacheUsable = needZip
      ? validAttestations.length === PDF_TYPES.length
      : validAttestations.length > 0

    if (cacheUsable) {
      try {
        yieldCount = false
        yield 0

        if (!needZip) {
          return (await attestationsStorage.read(validAttestations[0].path)).toString('base64')
        }

        const { rows: [operator] } = await pool.query(
          'SELECT numerobio, annee_reference_controle FROM cartobio_operators WHERE record_id = $1',
          [recordId]
        )
        const suffix = `${operator?.annee_reference_controle}_${operator?.numerobio}`

        const zip = new AdmZip()

        // mêmes noms qu'à la génération (plus bas), dans l'ordre de PDF_TYPES
        for (const [index, p] of attestationsProductions.entries()) {
          let newName
          if (index === 0) newName = `cartobio_attestation_PAC_${suffix}.pdf`
          else if (index === 1) newName = `cartobio_liste_PAC_${suffix}.pdf`
          else newName = `fichier_${index}.pdf`

          zip.addFile(newName, await attestationsStorage.read(p.path))
        }

        return zip.toBuffer().toString('base64')
      } catch (e) {
        console.error(e)
        await Promise.all(
          PDF_TYPES.map((type) =>
            updateAttestationsProductions(recordId, AttestationsProductionsStatus.ERROR, type)
          )
        )
      }
    } else {
      await Promise.all(
        PDF_TYPES.map((type) =>
          updateAttestationsProductions(recordId, AttestationsProductionsStatus.STARTED, type)
        )
      )
    }
  }

  const dataCurrentOperator = await fetchOperatorByNumeroBio(numeroBio)

  const query = /* sql */
  `SELECT co.version_name,
   co.audit_date,
   co.annee_reference_controle,
   co.mixite,
   co.oc_label,
   co.certification_date_debut,
   co.certification_date_fin,
   (
     SELECT STRING_AGG(t.numero_pacage::text, ', ' ORDER BY t.numero_pacage)
     FROM (
       SELECT DISTINCT NULLIF(TRIM(cp.numero_pacage::text), '') AS numero_pacage
       FROM cartobio_parcelles cp
       WHERE cp.record_id = co.record_id
     ) t
   ) AS numeros_pacage
  FROM cartobio_operators co
  WHERE co.record_id = $1`

  const { rows } = await pool.query(query, [recordId])

  const { metadata, ...record } = rows[0]

  const currentOperator = {
    ...dataCurrentOperator,
    metadata,
    ...record
  }
  const parcelles = await getAllParcelles(recordId, pac || zip)

  if (parcelles.length === 0) {
    console.error(`Aucune parcelle trouvée pour l'opérateur ${recordId}`)
    await Promise.all(
      PDF_TYPES.map((type) =>
        updateAttestationsProductions(recordId, AttestationsProductionsStatus.ERROR, type)
      )
    )
    throw new Error("Aucune parcelle, impossible de générer l'attestation du parcellaire")
  }

  if (parcelles.some((p) => {
    if (!Array.isArray(p.cultures) || p.cultures.length === 0) {
      return true
    }

    return !p.cultures.some((c) => !!c.CPF)
  })) {
    console.error(`Culture manquante pour l'opérateur ${recordId}`)
    await Promise.all(
      PDF_TYPES.map((type) =>
        updateAttestationsProductions(recordId, AttestationsProductionsStatus.ERROR, type)
      )
    )
    throw new Error("Culture manquante, impossible de générer l'attestation du parcellaire")
  }

  if (parcelles.some(p =>
    !p.name &&
    (p.nbilot == null || p.nbilot === '') &&
    (p.nbp == null || p.nbp === '') &&
    (p.refcad == null || (Array.isArray(p.refcad) && p.refcad.every((/** @type {string} */ r) => r === '' || r == null)))
  )) {
    console.error(`Nom manquant de parcelle pour l'opérateur ${recordId}`)
    await Promise.all(
      PDF_TYPES.map((type) =>
        updateAttestationsProductions(recordId, AttestationsProductionsStatus.ERROR, type)
      )
    )
    throw new Error("Nom manquant de parcelle, impossible de générer l'attestation du parcellaire")
  }

  if (yieldCount) {
    yield parcelles.length
  }
  try {
    const pdfs = await createPdfContent(numeroBio, recordId, parcelles, currentOperator, (pac || needZip))
    const savedPaths = []
    const contents = []

    for (const [index, pdf] of Array.from(pdfs.entries())) {
      const content = await pdf.save()
      contents.push(content)
      savedPaths.push(await attestationsStorage.save(`${recordId}_${pac ? 'PAC' : 'complet'}_${index}.pdf`, content))
    }
    await Promise.all(
      savedPaths.map((p, index) =>
        updateAttestationsProductions(recordId, AttestationsProductionsStatus.GENERATED, PDF_TYPES[index], p)
      )
    )

    if (!needZip) {
      return pdfs[0].saveAsBase64()
    }
    const zip = new AdmZip()
    // zip construit depuis les contenus en mémoire : pas de relecture du stockage
    contents.forEach((content, index) => {
      let newName
      if (index === 0) newName = `cartobio_attestation_PAC_${currentOperator.annee_reference_controle}_${currentOperator.numeroBio}.pdf`
      else if (index === 1) newName = `cartobio_liste_PAC_${currentOperator.annee_reference_controle}_${currentOperator.numeroBio}.pdf`
      else newName = `fichier_${index}.pdf`

      zip.addFile(newName, Buffer.from(content))
    })
    return zip.toBuffer().toString('base64')
  } catch (e) {
    await Promise.all(
      PDF_TYPES.map((type) =>
        updateAttestationsProductions(recordId, AttestationsProductionsStatus.ERROR, type)
      )
    )
    console.error(e)
    throw new Error("Une erreur s'est produite, impossible de générer l'attestation du parcellaire",{
      cause : e
    })
  }
}

module.exports = {
  generatePDF,
  getAttestationProduction
}
