#!/usr/bin/env node
/**
 * Appelé par prestart : db-migrate up, sauf si MIGRATIONS_ON_START=false.
 * MIGRATIONS_ON_START est lu par la conf (donc aussi depuis .env), pas seulement l'env du shell.
 * Migrations hors démarrage : npm run migrate (1 seule fois, avant de déployer le code).
 */
const { spawnSync } = require('node:child_process')
const config = require('../lib/config.js')

const onStart = config.get('migrations.onStart')
if (typeof onStart !== 'boolean') {
  // ex. MIGRATIONS_ON_START=0 ou no : on refuse plutôt que de jouer les migrations sans le vouloir
  console.error(`MIGRATIONS_ON_START invalide (${JSON.stringify(onStart)}) : true ou false attendu`)
  process.exit(1)
}

if (!onStart) {
  console.log('MIGRATIONS_ON_START=false : pas de db-migrate au démarrage (npm run migrate avant le déploiement)')
  process.exit(0)
}

const { status, signal, error } = spawnSync(
  process.execPath,
  [require.resolve('db-migrate/bin/db-migrate'), 'up'],
  { stdio: 'inherit' }
)
if (error) console.error(`db-migrate non lancé : ${error.message}`)
if (signal) console.error(`db-migrate arrêté par ${signal}`)
process.exit(status ?? 1)
