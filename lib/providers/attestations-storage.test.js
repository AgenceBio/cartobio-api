const fs = require('fs')
const os = require('os')
const path = require('path')
const { S3Client } = require('@aws-sdk/client-s3')
const config = require('../config')
const storage = require('./attestations-storage')

const mockSend = jest.fn()
jest.mock('@aws-sdk/client-s3', () => {
  const command = (name) => jest.fn().mockImplementation((input) => ({ name, input }))
  return {
    S3Client: jest.fn().mockImplementation(() => ({ send: (...a) => mockSend(...a) })),
    PutObjectCommand: command('put'),
    GetObjectCommand: command('get'),
    ListObjectsV2Command: command('list'),
    DeleteObjectsCommand: command('delete')
  }
})

function useConfig (values) {
  jest.spyOn(config, 'get').mockImplementation((key) => {
    if (!(key in values)) throw new Error(`clé de conf inattendue : ${key}`)
    return values[key]
  })
}

const S3_CONFIG = {
  'attestationsProductions.storage': 's3',
  'attestationsProductions.s3.endpoint': 'https://s3.exemple.org',
  'attestationsProductions.s3.region': 'us-east-1',
  'attestationsProductions.s3.forcePathStyle': true,
  'attestationsProductions.s3.accessKeyId': 'cle',
  'attestationsProductions.s3.secretAccessKey': 'secret',
  'attestationsProductions.s3.bucket': 'cartobio',
  'attestationsProductions.s3.prefix': 'attestations/'
}

const DAY_MS = 24 * 3600 * 1000

describe('stockage des attestations', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    storage._reset()
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  describe('parseS3Ref', () => {
    it('découpe bucket et clé', () => {
      expect(storage.parseS3Ref('s3://cartobio/attestations/a.pdf')).toEqual({ bucket: 'cartobio', key: 'attestations/a.pdf' })
    })

    it('renvoie null pour un chemin local', () => {
      expect(storage.parseS3Ref('/usr/src/app/pdf/a.pdf')).toBeNull()
    })

    it('rejette une réf. S3 sans clé', () => {
      expect(() => storage.parseS3Ref('s3://cartobio/')).toThrow()
      expect(() => storage.parseS3Ref('s3://cartobio')).toThrow()
    })
  })

  describe('checkConfig', () => {
    it('accepte le local sans rien d\'autre', () => {
      useConfig({ 'attestationsProductions.storage': 'local' })
      expect(() => storage.checkConfig()).not.toThrow()
    })

    it('accepte une conf. S3 complète', () => {
      useConfig(S3_CONFIG)
      expect(() => storage.checkConfig()).not.toThrow()
    })

    it.each([
      ['un mode inconnu', { 'attestationsProductions.storage': 'S3' }, /local ou s3/],
      ['un bucket vide', { 'attestationsProductions.s3.bucket': '' }, /BUCKET/],
      ['un préfixe vide', { 'attestationsProductions.s3.prefix': '' }, /PREFIX/],
      ['un préfixe sans / final', { 'attestationsProductions.s3.prefix': 'attestations' }, /PREFIX/],
      ['une seule des deux clés', { 'attestationsProductions.s3.secretAccessKey': '' }, /les deux ou aucune/]
    ])('refuse %s', (_, override, message) => {
      useConfig({ ...S3_CONFIG, ...override })
      expect(() => storage.checkConfig()).toThrow(message)
    })
  })

  describe('local', () => {
    let directory

    beforeEach(async () => {
      directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'attestations-'))
      useConfig({ 'attestationsProductions.storage': 'local', 'attestationsProductions.directory': directory })
    })

    afterEach(async () => {
      await fs.promises.rm(directory, { recursive: true, force: true })
    })

    it('écrit puis relit le fichier', async () => {
      const ref = await storage.save('a.pdf', Buffer.from('%PDF-test'))
      expect(ref).toEqual(path.resolve(directory, 'a.pdf'))
      expect((await storage.read(ref)).toString()).toEqual('%PDF-test')
      expect(mockSend).not.toHaveBeenCalled()
    })

    it('refuse un nom qui sort du dossier', async () => {
      await expect(storage.save('../a.pdf', 'x')).rejects.toThrow(/invalide/)
    })

    it('purge seulement les pdf trop vieux', async () => {
      const now = Date.now()
      const old = path.join(directory, 'vieux.pdf')
      const recent = path.join(directory, 'recent.pdf')
      const other = path.join(directory, 'vieux.txt')
      for (const f of [old, recent, other]) await fs.promises.writeFile(f, 'x')
      const threeDaysAgo = new Date(now - 3 * DAY_MS)
      await fs.promises.utimes(old, threeDaysAgo, threeDaysAgo)
      await fs.promises.utimes(other, threeDaysAgo, threeDaysAgo)

      expect(await storage.purge(2 * DAY_MS, now)).toEqual(1)
      expect(fs.existsSync(old)).toBe(false)
      expect(fs.existsSync(recent)).toBe(true)
      expect(fs.existsSync(other)).toBe(true)
    })

    it('purge un autre dossier (pdf intermédiaires) sans toucher à la conf.', async () => {
      const intermediates = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'intermediaires-'))
      const old = path.join(intermediates, '123-uuid-date-2.pdf')
      await fs.promises.writeFile(old, 'x')
      const threeDaysAgo = new Date(Date.now() - 3 * DAY_MS)
      await fs.promises.utimes(old, threeDaysAgo, threeDaysAgo)

      expect(await storage.purgeLocalDirectory(intermediates, 2 * DAY_MS)).toEqual(1)
      expect(fs.existsSync(old)).toBe(false)
      await fs.promises.rm(intermediates, { recursive: true, force: true })
    })

    it('continue la purge si un fichier disparaît entre-temps', async () => {
      const old = path.join(directory, 'vieux.pdf')
      await fs.promises.writeFile(old, 'x')
      const stat = fs.promises.stat
      jest.spyOn(fs.promises, 'stat').mockImplementationOnce(async () => {
        throw Object.assign(new Error('disparu'), { code: 'ENOENT' })
      }).mockImplementation(stat)

      await expect(storage.purge(0, Date.now() + 1000)).resolves.toEqual(0)
    })
  })

  describe('s3', () => {
    beforeEach(() => useConfig(S3_CONFIG))

    it('construit le client avec la conf.', async () => {
      mockSend.mockResolvedValue({})
      await storage.save('a.pdf', 'x')

      expect(S3Client).toHaveBeenCalledWith(expect.objectContaining({
        endpoint: 'https://s3.exemple.org',
        region: 'us-east-1',
        forcePathStyle: true,
        credentials: { accessKeyId: 'cle', secretAccessKey: 'secret' }
      }))
    })

    it('envoie le pdf dans le bucket et renvoie une réf. s3://', async () => {
      mockSend.mockResolvedValue({})
      const content = Buffer.from('%PDF-test')
      const ref = await storage.save('a.pdf', content)

      expect(ref).toEqual('s3://cartobio/attestations/a.pdf')
      expect(mockSend).toHaveBeenCalledWith({
        name: 'put',
        input: { Bucket: 'cartobio', Key: 'attestations/a.pdf', Body: content, ContentType: 'application/pdf' }
      })
    })

    it('relit un objet s3', async () => {
      mockSend.mockResolvedValue({ Body: { transformToByteArray: async () => new Uint8Array(Buffer.from('%PDF-test')) } })
      const content = await storage.read('s3://cartobio/attestations/a.pdf')

      expect(content.toString()).toEqual('%PDF-test')
      expect(mockSend).toHaveBeenCalledWith({
        name: 'get',
        input: { Bucket: 'cartobio', Key: 'attestations/a.pdf' }
      })
    })

    it('propage l\'erreur d\'un objet absent', async () => {
      mockSend.mockRejectedValueOnce(Object.assign(new Error('absent'), { name: 'NoSuchKey' }))
      await expect(storage.read('s3://cartobio/attestations/a.pdf')).rejects.toThrow('absent')
    })

    it('relit encore une réf. locale déjà en BDD (passage local -> s3)', async () => {
      jest.spyOn(fs.promises, 'readFile').mockResolvedValue(Buffer.from('ancien'))
      expect((await storage.read('/usr/src/app/pdf/a.pdf')).toString()).toEqual('ancien')
      expect(mockSend).not.toHaveBeenCalled()
    })

    it('purge les objets trop vieux, page par page', async () => {
      const now = Date.now()
      const old = new Date(now - 3 * DAY_MS)
      const recent = new Date(now - 3600 * 1000)
      mockSend
        .mockResolvedValueOnce({
          Contents: [{ Key: 'attestations/a.pdf', LastModified: old }, { Key: 'attestations/b.pdf', LastModified: recent }],
          IsTruncated: true,
          NextContinuationToken: 'suite'
        })
        .mockResolvedValueOnce({}) // delete page 1
        .mockResolvedValueOnce({
          Contents: [{ Key: 'attestations/c.pdf', LastModified: old }, { Key: 'attestations/d.txt', LastModified: old }],
          IsTruncated: false
        })
        .mockResolvedValueOnce({}) // delete page 2

      expect(await storage.purge(2 * DAY_MS, now)).toEqual(2)
      expect(mockSend).toHaveBeenNthCalledWith(1, {
        name: 'list',
        input: { Bucket: 'cartobio', Prefix: 'attestations/', ContinuationToken: undefined }
      })
      expect(mockSend).toHaveBeenNthCalledWith(2, {
        name: 'delete',
        input: { Bucket: 'cartobio', Delete: { Objects: [{ Key: 'attestations/a.pdf' }], Quiet: true } }
      })
      expect(mockSend).toHaveBeenNthCalledWith(3, {
        name: 'list',
        input: { Bucket: 'cartobio', Prefix: 'attestations/', ContinuationToken: 'suite' }
      })
      expect(mockSend).toHaveBeenNthCalledWith(4, {
        name: 'delete',
        input: { Bucket: 'cartobio', Delete: { Objects: [{ Key: 'attestations/c.pdf' }], Quiet: true } }
      })
    })

    it('remonte les clés que DeleteObjects n\'a pas supprimées', async () => {
      const old = new Date(Date.now() - 3 * DAY_MS)
      mockSend
        .mockResolvedValueOnce({
          Contents: [{ Key: 'attestations/a.pdf', LastModified: old }, { Key: 'attestations/b.pdf', LastModified: old }],
          IsTruncated: false
        })
        .mockResolvedValueOnce({ Errors: [{ Key: 'attestations/b.pdf', Code: 'AccessDenied' }] })

      await expect(storage.purge(2 * DAY_MS)).rejects.toThrow(/1 supprimée\(s\), 1 en échec \(attestations\/b.pdf: AccessDenied\)/)
    })

    it('refuse de tourner sans bucket', async () => {
      useConfig({ ...S3_CONFIG, 'attestationsProductions.s3.bucket': '' })
      await expect(storage.save('a.pdf', 'x')).rejects.toThrow(/BUCKET/)
      await expect(storage.purge(2 * DAY_MS)).rejects.toThrow(/BUCKET/)
      expect(mockSend).not.toHaveBeenCalled()
    })
  })
})
