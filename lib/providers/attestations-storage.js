const fs = require('fs')
const path = require('path')
const config = require('../config')

// Stockage des attestations PDF : disque local (défaut) ou S3 (MinIO, AWS, etc.).
// Réf. stockée en BDD (attestations_productions.path) :
//   - local : chemin absolu
//   - s3    : s3://<bucket>/<clé>
// Lecture : on se fie au format de la réf., pas à la conf. courante
// => les réfs locales déjà en BDD restent lisibles après passage en S3.

const S3_PREFIX = 's3://'

/** @type {import('@aws-sdk/client-s3').S3Client|null} */
let s3Client = null

function isS3 () {
  return config.get('attestationsProductions.storage') === 's3'
}

/**
 * Contrôle de la conf. S3, à appeler au démarrage (server.js) et dans les scripts (bin/delete-pdf.js) :
 * une conf. incomplète doit bloquer le démarrage, pas faire échouer chaque génération.
 */
function checkConfig () {
  const storage = config.get('attestationsProductions.storage')
  if (storage !== 'local' && storage !== 's3') {
    throw new Error(`ATTESTATIONS_PRODUCTIONS_STORAGE=${storage} : local ou s3 attendu`)
  }
  if (!isS3()) return
  if (!config.get('attestationsProductions.s3.bucket')) {
    throw new Error('ATTESTATIONS_PRODUCTIONS_STORAGE=s3 mais ATTESTATIONS_PRODUCTIONS_S3_BUCKET vide')
  }
  // préfixe vide ou sans / final : la purge déborderait sur d'autres objets du bucket
  if (!config.get('attestationsProductions.s3.prefix').endsWith('/')) {
    throw new Error('ATTESTATIONS_PRODUCTIONS_S3_PREFIX doit être non vide et finir par /')
  }
  const accessKeyId = config.get('attestationsProductions.s3.accessKeyId')
  const secretAccessKey = config.get('attestationsProductions.s3.secretAccessKey')
  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    throw new Error('ATTESTATIONS_PRODUCTIONS_S3_ACCESS_KEY_ID et _SECRET_ACCESS_KEY : les deux ou aucune')
  }
}

function getS3 () {
  if (!s3Client) {
    checkConfig()
    const { S3Client } = require('@aws-sdk/client-s3')
    const accessKeyId = config.get('attestationsProductions.s3.accessKeyId')
    const secretAccessKey = config.get('attestationsProductions.s3.secretAccessKey')
    s3Client = new S3Client({
      endpoint: config.get('attestationsProductions.s3.endpoint') || undefined,
      region: config.get('attestationsProductions.s3.region'),
      forcePathStyle: config.get('attestationsProductions.s3.forcePathStyle'),
      // sans clés : chaîne d'identifiants par défaut du SDK (env AWS_*, rôle IAM, etc.)
      credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
      // somme de contrôle seulement si l'API l'exige : compatibilité S3 hors AWS (MinIO ancien, etc.)
      requestChecksumCalculation: 'WHEN_REQUIRED'
    })
  }
  return s3Client
}

/**
 * @param {string} ref
 * @returns {{ bucket: string, key: string }|null}
 */
function parseS3Ref (ref) {
  if (typeof ref !== 'string' || !ref.startsWith(S3_PREFIX)) return null
  const rest = ref.slice(S3_PREFIX.length)
  const i = rest.indexOf('/')
  if (i <= 0 || i === rest.length - 1) throw new Error(`Réf. S3 invalide : ${ref}`)
  return { bucket: rest.slice(0, i), key: rest.slice(i + 1) }
}

/**
 * Enregistre une attestation, renvoie la réf. à stocker en BDD.
 * @param {string} name ex. <recordId>_complet_0.pdf
 * @param {Uint8Array|string} content
 * @returns {Promise<string>}
 */
async function save (name, content) {
  if (path.basename(name) !== name) throw new Error(`Nom d'attestation invalide : ${name}`)

  if (isS3()) {
    const { PutObjectCommand } = require('@aws-sdk/client-s3')
    const s3 = getS3()
    const bucket = config.get('attestationsProductions.s3.bucket')
    const key = `${config.get('attestationsProductions.s3.prefix')}${name}`
    await s3.send(new PutObjectCommand({
      Bucket: bucket,
      Key: key,
      Body: content,
      ContentType: 'application/pdf'
    }))
    return `${S3_PREFIX}${bucket}/${key}`
  }

  const file = path.join(config.get('attestationsProductions.directory'), name)
  await fs.promises.writeFile(file, content)
  return path.resolve(file)
}

/**
 * Relit une attestation à partir de sa réf. BDD.
 * @param {string} ref
 * @returns {Promise<Buffer>}
 */
async function read (ref) {
  const object = parseS3Ref(ref)
  if (object) {
    const { GetObjectCommand } = require('@aws-sdk/client-s3')
    const response = await getS3().send(new GetObjectCommand({ Bucket: object.bucket, Key: object.key }))
    return Buffer.from(await response.Body.transformToByteArray())
  }
  return fs.promises.readFile(ref)
}

/**
 * Supprime les .pdf d'un dossier local plus vieux que maxAgeMs. Sert aussi pour les PDF intermédiaires de
 * createPdfContent (dossier pdf/), qui ne sont pas tous supprimés après fusion.
 * @param {string} directory
 * @param {number} maxAgeMs
 * @param {number} [now]
 * @returns {Promise<number>} nb de fichiers supprimés
 */
async function purgeLocalDirectory (directory, maxAgeMs, now = Date.now()) {
  const limit = now - maxAgeMs
  let deleted = 0
  for (const name of await fs.promises.readdir(directory)) {
    if (!name.toLowerCase().endsWith('.pdf')) continue
    const file = path.join(directory, name)
    try {
      const stats = await fs.promises.stat(file)
      if (stats.isFile() && stats.mtime.getTime() < limit) {
        await fs.promises.unlink(file)
        deleted++
      }
    } catch (e) {
      // supprimé entre readdir et stat/unlink (autre purge, génération en cours) : on continue
      if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ENOENT') throw e
    }
  }
  return deleted
}

/**
 * Purge des attestations plus vieilles que maxAgeMs, là où elles sont stockées (dossier local ou bucket).
 * @param {number} maxAgeMs
 * @param {number} [now]
 * @returns {Promise<number>} nb d'attestations supprimées
 */
async function purge (maxAgeMs, now = Date.now()) {
  if (!isS3()) {
    return purgeLocalDirectory(config.get('attestationsProductions.directory'), maxAgeMs, now)
  }

  const { ListObjectsV2Command, DeleteObjectsCommand } = require('@aws-sdk/client-s3')
  const s3 = getS3()
  const bucket = config.get('attestationsProductions.s3.bucket')
  const prefix = config.get('attestationsProductions.s3.prefix')
  const limit = now - maxAgeMs
  let deleted = 0
  const failures = []
  let token
  do {
    const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }))
    const old = (page.Contents ?? [])
      .filter((o) => o.Key.toLowerCase().endsWith('.pdf') && new Date(o.LastModified).getTime() < limit)
      .map((o) => ({ Key: o.Key }))
    // ListObjectsV2 renvoie max 1000 clés/page = limite de DeleteObjects
    if (old.length) {
      const response = await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: old, Quiet: true } }))
      // DeleteObjects répond 200 même si des clés n'ont pas été supprimées (droits, verrou...) : lire Errors
      const errors = response.Errors ?? []
      failures.push(...errors)
      deleted += old.length - errors.length
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined
  } while (token)

  if (failures.length) {
    const detail = failures.slice(0, 5).map((e) => `${e.Key}: ${e.Code}`).join(', ')
    throw new Error(`Purge S3 : ${deleted} supprimée(s), ${failures.length} en échec (${detail})`)
  }
  return deleted
}

module.exports = {
  checkConfig,
  parseS3Ref,
  purge,
  purgeLocalDirectory,
  read,
  save,
  // tests
  _reset () { s3Client = null }
}
