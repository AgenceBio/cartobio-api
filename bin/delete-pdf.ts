#!/usr/bin/env node

import path from 'node:path'
import { db } from '../src/database/database.js'
import { findKeptAttestationsPaths } from '../src/modules/exports/exports.repository.js'
import {
  checkAttestationsStorageConfig,
  listAttestations,
  parseS3Ref,
  removeAttestations
} from '../src/modules/exports/attestations-storage.js'

if (process.argv[2] === '-h' || process.argv[2] === '--help') {
  console.log('Usage: npm run cron:clean-pdf')
  process.exit(0)
}

const oneHourInMs = 60 * 60 * 1000

try {
  checkAttestationsStorageConfig()
  const keptRefs = new Set(
    (await findKeptAttestationsPaths()).map((ref) => (parseS3Ref(ref) ? ref : path.resolve(ref)))
  )
  const attestations = await listAttestations()
  const versions = new Map<string, Array<{ ref: string; version: number }>>()
  for (const { ref, name } of attestations) {
    const match = /^(.+_(?:complet|PAC)_\d+)_(\d+)\.pdf$/i.exec(name)
    if (!match?.[1] || !match[2]) continue
    versions.set(match[1], [...(versions.get(match[1]) ?? []), { ref, version: Number(match[2]) }])
  }
  for (const fileVersions of versions.values()) {
    fileVersions
      .sort((a, b) => b.version - a.version)
      .slice(0, 2)
      .forEach(({ ref }) => keptRefs.add(ref))
  }

  const deletedRefs = attestations
    .filter(({ ref, lastModified }) => !keptRefs.has(ref) && Date.now() - lastModified.getTime() >= oneHourInMs)
    .map(({ ref }) => ref)
  await removeAttestations(deletedRefs)

  console.log(deletedRefs.length, 'PDF supprimés')
} finally {
  await db.$client.end()
}
