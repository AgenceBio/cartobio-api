import fs from 'node:fs'
import path from 'node:path'
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client
} from '@aws-sdk/client-s3'
import config from '../../config/env.js'
import type { StoredAttestation } from './exports.types.js'

const S3_SCHEME = 's3://'

let s3Client: S3Client | null = null

const isS3 = (): boolean => config.get('attestationsProductions.storage') === 's3'

export function checkAttestationsStorageConfig(): void {
  if (!isS3()) return
  if (!config.get('attestationsProductions.s3.bucket')) {
    throw new Error('ATTESTATIONS_PRODUCTIONS_STORAGE=s3 mais ATTESTATIONS_PRODUCTIONS_S3_BUCKET vide')
  }
  if (!config.get('attestationsProductions.s3.prefix').endsWith('/')) {
    throw new Error('ATTESTATIONS_PRODUCTIONS_S3_PREFIX doit être non vide et finir par /')
  }
  const accessKeyId = config.get('attestationsProductions.s3.accessKeyId')
  const secretAccessKey = config.get('attestationsProductions.s3.secretAccessKey')
  if (Boolean(accessKeyId) !== Boolean(secretAccessKey)) {
    throw new Error('ATTESTATIONS_PRODUCTIONS_S3_ACCESS_KEY_ID et _SECRET_ACCESS_KEY : les deux ou aucune')
  }
}

function getS3(): S3Client {
  if (!s3Client) {
    checkAttestationsStorageConfig()
    const accessKeyId = config.get('attestationsProductions.s3.accessKeyId')
    const secretAccessKey = config.get('attestationsProductions.s3.secretAccessKey')
    s3Client = new S3Client({
      endpoint: config.get('attestationsProductions.s3.endpoint') || undefined,
      region: config.get('attestationsProductions.s3.region'),
      forcePathStyle: config.get('attestationsProductions.s3.forcePathStyle'),
      credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
      requestChecksumCalculation: 'WHEN_REQUIRED'
    })
  }
  return s3Client
}

export function resetS3Client(): void {
  s3Client = null
}

export function parseS3Ref(ref: string): { bucket: string; key: string } | null {
  if (!ref.startsWith(S3_SCHEME)) return null
  const rest = ref.slice(S3_SCHEME.length)
  const index = rest.indexOf('/')
  if (index <= 0 || index === rest.length - 1) throw new Error(`Référence S3 invalide : ${ref}`)
  return { bucket: rest.slice(0, index), key: rest.slice(index + 1) }
}

export async function saveAttestation(name: string, content: Uint8Array): Promise<string> {
  if (path.basename(name) !== name) throw new Error(`Nom d'attestation invalide : ${name}`)

  if (isS3()) {
    const bucket = config.get('attestationsProductions.s3.bucket')
    const key = `${config.get('attestationsProductions.s3.prefix')}${name}`
    await getS3().send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: content, ContentType: 'application/pdf' })
    )
    return `${S3_SCHEME}${bucket}/${key}`
  }

  const file = path.resolve(config.get('attestationsProductions.directory'), name)
  await fs.promises.writeFile(file, content)
  return file
}

export async function readAttestation(ref: string): Promise<Buffer> {
  const object = parseS3Ref(ref)
  if (!object) return fs.promises.readFile(ref)

  const response = await getS3().send(new GetObjectCommand({ Bucket: object.bucket, Key: object.key }))
  if (!response.Body) throw new Error(`Attestation S3 vide : ${ref}`)
  return Buffer.from(await response.Body.transformToByteArray())
}

export async function attestationExists(ref: string): Promise<boolean> {
  const object = parseS3Ref(ref)
  try {
    if (!object) await fs.promises.access(ref)
    else await getS3().send(new HeadObjectCommand({ Bucket: object.bucket, Key: object.key }))
    return true
  } catch {
    return false
  }
}

export async function listAttestations(namePrefix = ''): Promise<StoredAttestation[]> {
  if (!isS3()) {
    const directory = config.get('attestationsProductions.directory')
    const names = (await fs.promises.readdir(directory)).filter(
      (name) => name.startsWith(namePrefix) && name.toLowerCase().endsWith('.pdf')
    )
    const attestations: StoredAttestation[] = []
    for (const name of names) {
      const ref = path.resolve(directory, name)
      try {
        const stats = await fs.promises.stat(ref)
        if (stats.isFile()) attestations.push({ ref, name, lastModified: stats.mtime })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      }
    }
    return attestations
  }

  const bucket = config.get('attestationsProductions.s3.bucket')
  const prefix = config.get('attestationsProductions.s3.prefix')
  const attestations: StoredAttestation[] = []
  let token: string | undefined
  do {
    const page = await getS3().send(
      new ListObjectsV2Command({ Bucket: bucket, Prefix: `${prefix}${namePrefix}`, ContinuationToken: token })
    )
    for (const { Key: key, LastModified: lastModified } of page.Contents ?? []) {
      if (!key?.toLowerCase().endsWith('.pdf') || !lastModified) continue
      attestations.push({ ref: `${S3_SCHEME}${bucket}/${key}`, name: key.slice(prefix.length), lastModified })
    }
    token = page.IsTruncated ? page.NextContinuationToken : undefined
  } while (token)
  return attestations
}

export async function removeAttestations(refs: string[]): Promise<void> {
  const keysByBucket = new Map<string, string[]>()
  const localFiles: string[] = []
  for (const ref of refs) {
    const object = parseS3Ref(ref)
    if (!object) localFiles.push(ref)
    else keysByBucket.set(object.bucket, [...(keysByBucket.get(object.bucket) ?? []), object.key])
  }

  await Promise.all(localFiles.map((file) => fs.promises.rm(file, { force: true })))

  const failures: string[] = []
  for (const [bucket, keys] of keysByBucket) {
    for (let index = 0; index < keys.length; index += 1000) {
      const response = await getS3().send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: keys.slice(index, index + 1000).map((Key) => ({ Key })), Quiet: true }
        })
      )
      failures.push(...(response.Errors ?? []).map(({ Key, Code }) => `${Key ?? '?'}: ${Code ?? '?'}`))
    }
  }
  if (failures.length) {
    throw new Error(`Suppression S3 : ${failures.length} en échec (${failures.slice(0, 5).join(', ')})`)
  }
}
