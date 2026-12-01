#!/usr/bin/env node
/**
 * Purge des PDF de plus de 2 jours :
 *   - pdf/ : PDF intermédiaires de createPdfContent, pas tous supprimés après fusion (comportement d'origine du script)
 *   - attestations : là où ATTESTATIONS_PRODUCTIONS_STORAGE les range (dossier local ou bucket S3)
 * En S3, une règle de cycle de vie sur le préfixe peut remplacer la 2e partie, pas la 1re.
 */
const path = require('path')
const config = require('../lib/config.js')
const { checkConfig, purge, purgeLocalDirectory } = require('../lib/providers/attestations-storage.js')

const TWO_DAYS_MS = 2 * 24 * 60 * 60 * 1000
const INTERMEDIATES_DIRECTORY = 'pdf'

;(async function () {
  if (process.argv[2] === '-h' || process.argv[2] === '--help') {
    console.log('Usage: node delete-pdf.js (-h|--help)')
    process.exit(0)
  }

  try {
    // conf. invalide (ex. STORAGE=S3) : on s'arrête au lieu de purger au mauvais endroit
    checkConfig()

    const intermediates = await purgeLocalDirectory(INTERMEDIATES_DIRECTORY, TWO_DAYS_MS)
    console.log(`${INTERMEDIATES_DIRECTORY}/ : ${intermediates} PDF intermédiaire(s) supprimé(s)`)

    // en local dans le même dossier : déjà fait ci-dessus
    const sameDirectory = config.get('attestationsProductions.storage') === 'local' &&
      path.resolve(config.get('attestationsProductions.directory')) === path.resolve(INTERMEDIATES_DIRECTORY)
    if (!sameDirectory) {
      const attestations = await purge(TWO_DAYS_MS)
      console.log(`attestations : ${attestations} supprimée(s)`)
    }
  } catch (e) {
    console.error(e)
    process.exit(1)
  }
})()
