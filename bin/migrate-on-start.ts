#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import config from '../src/config/env.js'

if (!config.get('migrations.onStart')) {
  console.log('MIGRATIONS_ON_START=false : pas de migration au démarrage (npm run db:migrate avant le déploiement)')
  process.exit(0)
}

const { status, signal, error } = spawnSync('npm', ['run', 'db:migrate'], { stdio: 'inherit' })
if (error) console.error(`Migrations non lancées : ${error.message}`)
if (signal) console.error(`Migrations arrêtées par ${signal}`)
process.exit(status ?? 1)
