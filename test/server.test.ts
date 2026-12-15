import app from '../src/app.js'
import { isHandledError } from '../src/shared/errors.js'
import config from '../src/config/env.js'
import request from 'supertest'
import { createSigner } from 'fast-jwt'
import { got, HTTPError, TimeoutError } from './got-mock.js'
import fs from 'node:fs'
import { join } from 'node:path'
import { db as drizzleDb } from '../src/database/database.js'
import { organismeCertificateur, parcellaires } from '../src/database/schema/index.js'
import { eq } from 'drizzle-orm'

import agencebioOperator from './fixtures/providers/agence-bio-operateur.json' with { type: 'json' }
import _records from './fixtures/providers/records.json' with { type: 'json' }
const [, record] = _records
import parcelles from './fixtures/providers/parcelles.json' with { type: 'json' }
import records from './fixtures/providers/records.json' with { type: 'json' }
import parcellesPatched from './fixtures/providers/parcelles-patched.json' with { type: 'json' }
import { normalizeOperator } from '../src/shared/outputs/operator.js'
import { single, multi } from './fixtures/telepac-expectations.js'
import geofoliaParcelles from './fixtures/geofolia-parcelles.js'

import { normalizeRecord } from '../src/shared/outputs/record.js'
import { surfaceForFeatureCollection, recordToApi } from '../src/shared/outputs/api.js'
import { getCachedUserProfile, getHistoryUser, signAccessToken } from '../src/modules/auth/auth.service.js'
import type { CartoBioUser } from '@agencebio/cartobio-types'
import { collectValidationResult, createImportJob, processFullJob } from '../src/modules/imports/imports.service.js'
import { asStoredParcelles, loadRecordFixture, expectDeepCloseTo } from './utils.js'
import { asAgenceBioOperator, asDBRecordWithParcelles } from './factories.js'

const sign = (user: { id: number }): string => signAccessToken(user.id)

const fakeOcToken = 'aaaa-bbbb-cccc-dddd'
const fakeOc = { id: 999, nom: 'CartobiOC', numeroControleEu: 'FR-BIO-999' }
const fakeUser = {
  id: 1,
  prenom: 'Tonio',
  nom: 'Est',
  test: true,
  organismeCertificateur: fakeOc,
  mainGroup: { id: 2 }
}
const USER_DOC_AUTH_TOKEN = sign(fakeUser)
const USER_DOC_AUTH_HEADER = `Bearer ${USER_DOC_AUTH_TOKEN}`

const otherFakeOc = { id: 1111, nom: 'Certificator', numeroControleEu: 'FR-BIO-1111' }
const otherFakeUser = {
  id: 2,
  prenom: 'Tania',
  nom: 'Ouest',
  test: true,
  mainGroup: { id: 2 },
  organismeCertificateur: otherFakeOc
}
const OTHER_USER_DOC_AUTH_TOKEN = sign(otherFakeUser)
const OTHER_OC_AUTH_TOKEN = 'zzzz-zzzz-zzzz-zzzz'

const mockOnError = vi.fn()
vi.mock('../src/modules/auth/auth.service.js', async (importOriginal) => ({
  ...(await importOriginal()),
  getCachedUserProfile: vi.fn(),
  getHistoryUser: vi.fn()
}))
const testUsers = { 1: fakeUser, 2: otherFakeUser } as unknown as Record<string, CartoBioUser>
vi.mocked(getCachedUserProfile).mockImplementation(async (id) => testUsers[id]!)
vi.mocked(getHistoryUser).mockImplementation(async (id) => testUsers[id]!)
vi.mock('../src/modules/imports/imports.service.js', async (importOriginal) => ({
  ...(await importOriginal()),
  collectValidationResult: vi.fn(),
  createImportJob: vi.fn(),
  processFullJob: vi.fn().mockResolvedValue(undefined),
  addErrorJob: vi.fn(),
  updateJobError: vi.fn()
}))

let apiRecordExpect: Awaited<ReturnType<typeof recordToApi>>
// start and stop server
beforeAll(async () => {
  const returnRecordToApi = await recordToApi(
    normalizeRecord(asDBRecordWithParcelles({ parcelles: asStoredParcelles(parcelles), ...record }))
  )
  apiRecordExpect = expectDeepCloseTo<typeof returnRecordToApi>(JSON.parse(JSON.stringify(returnRecordToApi)))
  apiRecordExpect.parcellaire.features.forEach((f) => {
    delete f.properties.dateAjout
    delete f.properties.dateMiseAJour
  })

  app.addHook('onError', async (req, res, error) => {
    if (isHandledError(error)) {
      return
    }

    mockOnError(error)
  })
  return app.ready()
})
afterAll(() => app.close())
afterEach(() => {
  vi.clearAllMocks()
  for (const mock of [got.get, got.post, got.__mocks.get, got.__mocks.post]) mock.mockReset()
})

describe('GET /', () => {
  test('responds with a 404', async () => {
    return request(app.server)
      .get('/')
      .type('json')
      .then((response) => {
        expect(response.status).toEqual(404)
        expect(mockOnError).not.toHaveBeenCalled()
        expect(response.header['content-type']).toBe('application/json; charset=utf-8')
        expect(response.body).toHaveProperty('error', 'Not Found')
      })
  })
})

describe('GET /api/version', () => {
  test('responds with package.json version value', async () => {
    return request(app.server)
      .get('/api/version')
      .type('json')
      .then((response) => {
        expect(response.body).toHaveProperty('version', config.get('version'))
      })
  })

  test('responds with not found', async () => {
    return request(app.server)
      .get('/api/v1/version')
      .type('json')
      .then((response) => {
        expect(response.status).toEqual(404)
      })
  })
})

describe('GET /api/v2/user/verify', async () => {
  test('responds with cartobio decoded token Authorization', async () => {
    return request(app.server)
      .get('/api/v2/user/verify')
      .type('json')
      .set('Authorization', USER_DOC_AUTH_HEADER)
      .then((response) => {
        expect(response.status).toEqual(200)
        const { id, nom, prenom, mainGroup, organismeCertificateur } = fakeUser
        expect(response.body).toMatchObject({ id, nom, prenom, mainGroup, organismeCertificateur })
      })
  })

  test('responds bad with an access_token query string value', async () => {
    return request(app.server)
      .get('/api/v2/user/verify')
      .query({ access_token: USER_DOC_AUTH_TOKEN })
      .type('json')
      .then((response) => {
        expect(response.status).toEqual(401)
      })
  })

  test('responds with an OC token Authorization', async () => {
    const postMock = vi.mocked(got.post)

    postMock.mockReturnValueOnce({
      async json() {
        return fakeOc
      }
    })

    return request(app.server)
      .get('/api/v2/user/verify')
      .set('Authorization', fakeOcToken)
      .type('json')
      .then((response) => {
        expect(response.status).toEqual(200)
        expect(response.body).toMatchObject(fakeOc)
      })
  })

  test('handle AgenceBio upstream errors', async () => {
    const postMock = vi.mocked(got.post)
    postMock.mockReturnValueOnce({
      async json() {
        throw new HTTPError({ statusCode: 500 })
      }
    })
    const response = await request(app.server).get('/api/v2/user/verify').set('Authorization', fakeOcToken).type('json')

    expect(response.status).toEqual(502)
    expect(mockOnError).toHaveBeenCalled()
    expect(response.body).toMatchObject({
      error: 'Bad Gateway',
      message: "Erreur serveur : Le portail d'authentification de l'Agence Bio n'a pas pu être contacté."
    })
  })
})

describe('GET /api/v2/test', () => {
  test('fails when JWT is missing, or invalid', async () => {
    const response = await request(app.server).get('/api/v2/test').type('json')

    expect(response.status).toEqual(401)
    expect(mockOnError).not.toHaveBeenCalled()
    expect(response.header['content-type']).toBe('application/json; charset=utf-8')
    expect(response.body).toMatchObject({
      error: 'Unauthorized',
      message: "Accès refusé : un jeton d'API est nécessaire pour accéder à ce contenu."
    })
  })

  test('fails when JWT cannot be verified', async () => {
    const sign = createSigner({ key: 'aaaaa' })
    const wrongUserToken = sign(fakeUser)

    const response = await request(app.server)
      .get('/api/v2/test')
      .type('json')
      .set('Authorization', `Bearer ${wrongUserToken}`)

    expect(response.status).toEqual(401)
    expect(mockOnError).not.toHaveBeenCalled()
    expect(response.header['content-type']).toBe('application/json; charset=utf-8')
    expect(response.body).toMatchObject({
      error: 'Unauthorized',
      message: "Accès refusé : ce jeton n'est plus valide (FAST_JWT_INVALID_SIGNATURE)."
    })
  })

  test('responds well with an Authorization header', async () => {
    const response = await request(app.server)
      .get('/api/v2/test')
      .type('json')
      .set('Authorization', USER_DOC_AUTH_HEADER)

    expect(response.status).toEqual(200)
    expect(response.header['content-type']).toBe('application/json; charset=utf-8')
    expect(response.body).toEqual({ message: 'OK' })
  })

  test('responds bad with an access_token query string value', async () => {
    const response = await request(app.server)
      .get('/api/v2/test')
      .query({ access_token: USER_DOC_AUTH_TOKEN })
      .type('json')

    expect(response.status).toEqual(401)
  })
})

describe('GET /api/v2/certification/parcellaire/:numeroBio', () => {
  const postMock = vi.mocked(got.post)
  const getMock = vi.mocked(got.get)

  beforeEach(() => loadRecordFixture())
  afterEach(() => {
    postMock.mockReset()
    getMock.mockReset()
  })

  test('it responds with 404 when no operator is found on AgenceBio API', async () => {
    getMock.mockReturnValueOnce({
      async json() {
        const response = { statusCode: 404, statusMessage: 'Not Found' }
        const error = new HTTPError(response)
        error.response = response
        throw error
      }
    })

    const res = await request(app.server)
      .get('/api/v2/certification/parcellaire/1234')
      .set('Authorization', USER_DOC_AUTH_HEADER)

    expect(res.status).toBe(404)
    expect(mockOnError).not.toHaveBeenCalled()
  })

  test('it responds with 200 when a parcellaire is found', async () => {
    getMock.mockReturnValueOnce({
      async json() {
        return agencebioOperator
      }
    })

    const res = await request(app.server)
      .get('/api/v2/certification/parcellaire/99999')
      .set('Authorization', USER_DOC_AUTH_HEADER)

    expect(res.status).toBe(200)
    expect(res.body).toMatchObject(apiRecordExpect)
  })

  test('it works with an oc token', async () => {
    getMock.mockReturnValueOnce({
      async json() {
        return agencebioOperator
      }
    })

    postMock.mockReturnValueOnce({
      async json() {
        return fakeOc
      }
    })

    const response = await request(app.server)
      .get('/api/v2/certification/parcellaire/99999')
      .set('Authorization', fakeOcToken)
      .type('json')

    expect(response.status).toEqual(200)
    expect(response.body).toMatchObject(apiRecordExpect)
  })

  test('it fails with a non-matching user token', async () => {
    getMock.mockReturnValueOnce({
      async json() {
        return agencebioOperator
      }
    })

    const response = await request(app.server)
      .get('/api/v2/certification/parcellaire/99999')
      .set('Authorization', `Bearer ${OTHER_USER_DOC_AUTH_TOKEN}`)
      .type('json')

    expect(response.status).toEqual(401)
    expect(mockOnError).not.toHaveBeenCalled()
    expect(response.body).toMatchObject({
      error: 'Unauthorized',
      message: "Accès refusé : vous n'êtes pas autorisé·e à accéder à ce contenu avec vos identifiants."
    })
  })

  test('it fails with a non-matching oc token', async () => {
    getMock.mockReturnValueOnce({
      async json() {
        return agencebioOperator
      }
    })

    postMock.mockReturnValueOnce({
      async json() {
        return otherFakeOc
      }
    })

    const response = await request(app.server)
      .get('/api/v2/certification/parcellaire/99999')
      .set('Authorization', OTHER_OC_AUTH_TOKEN)
      .type('json')

    expect(response.status).toEqual(401)
    expect(mockOnError).not.toHaveBeenCalled()
    expect(response.body).toMatchObject({
      error: 'Unauthorized',
      message: "Accès refusé : vous n'êtes pas autorisé·e à accéder à ce contenu avec vos identifiants."
    })
  })
})

describe('GET /api/v2/audits/:recordId', () => {
  beforeEach(() => loadRecordFixture())

  test('it works with a matching user token', async () => {
    got.get.mockReturnValueOnce({
      async json() {
        return agencebioOperator
      }
    })

    const response = await request(app.server)
      .get('/api/v2/audits/054f0d70-c3da-448f-823e-81fcf7c11112')
      .set('Authorization', USER_DOC_AUTH_HEADER)
      .type('json')

    const expectedRecord = normalizeRecord(
      asDBRecordWithParcelles({ parcelles: asStoredParcelles(parcelles), ...record })
    )

    // we cleanup fixtures stuff
    delete (expectedRecord as Partial<typeof expectedRecord>).oc_id
    delete (expectedRecord as Partial<typeof expectedRecord>).oc_label
    expectedRecord.parcelles.features.forEach((f) => {
      delete f.properties.createdAt
      delete f.properties.updatedAt
    })
    expectedRecord.audit_history.sort((a, b) => a.date.localeCompare(b.date))
    expect(response.status).toEqual(200)
    expect(response.body).toMatchObject(expectDeepCloseTo(expectedRecord))
  })

  test('it is not supposed to work with a valid oc token', async () => {
    got.get.mockReturnValueOnce({
      async json() {
        return agencebioOperator
      }
    })

    got.post.mockReturnValueOnce({
      async json() {
        return fakeOc
      }
    })

    const response = await request(app.server)
      .get('/api/v2/audits/054f0d70-c3da-448f-823e-81fcf7c11112')
      .set('Authorization', fakeOcToken)
      .type('json')

    expect(response.status).toEqual(401)
    expect(mockOnError).not.toHaveBeenCalled()
    expect(response.body).toMatchObject({
      error: 'Unauthorized',
      message: "Accès refusé : un jeton d'API est nécessaire pour accéder à ce contenu."
    })
  })

  test('it fails with an inexisting record', async () => {
    got.get.mockReturnValueOnce({
      async json() {
        const response = { statusCode: 404, statusMessage: 'Not Found' }
        const error = new HTTPError(response)
        error.response = response
        throw error
      }
    })

    const res = await request(app.server)
      .get('/api/v2/audits/aaaaaaaa-c3da-448f-823e-81fcf7c2bf6e')
      .set('Authorization', USER_DOC_AUTH_HEADER)

    expect(res.status).toBe(404)
  })

  test('it fails with a non-matching user token', async () => {
    got.get.mockReturnValueOnce({
      async json() {
        return agencebioOperator
      }
    })

    const response = await request(app.server)
      .get('/api/v2/audits/054f0d70-c3da-448f-823e-81fcf7c11112')
      .set('Authorization', `Bearer ${OTHER_USER_DOC_AUTH_TOKEN}`)
      .type('json')

    expect(response.status).toEqual(401)
    expect(mockOnError).not.toHaveBeenCalled()
    expect(response.body).toMatchObject({
      error: 'Unauthorized',
      message: "Accès refusé : vous n'êtes pas autorisé·e à accéder à ce contenu avec vos identifiants."
    })
  })
})

describe('DELETE /api/v2/audits/:recordId', () => {
  beforeEach(() => loadRecordFixture())

  test('it refuses a non-matching user token and keeps the record', async () => {
    vi.mocked(got.get).mockReset()
    got.get.mockReturnValueOnce({
      async json() {
        return agencebioOperator
      }
    })

    const response = await request(app.server)
      .delete('/api/v2/audits/054f0d70-c3da-448f-823e-81fcf7c11112')
      .set('Authorization', `Bearer ${OTHER_USER_DOC_AUTH_TOKEN}`)

    expect(response.status).toEqual(403)
    const [stored] = await drizzleDb
      .select({ deletedAt: parcellaires.deletedAt })
      .from(parcellaires)
      .where(eq(parcellaires.recordId, '054f0d70-c3da-448f-823e-81fcf7c11112'))
    expect(stored?.deletedAt).toBeNull()
  })
})

describe('POST /api/v2/convert/telepac/geojson', () => {
  test('it converts a L93 zipped archive into WGS84 GeoJSON', () => {
    return request(app.server)
      .post('/api/v2/convert/telepac/geojson')
      .type('json')
      .set('Authorization', USER_DOC_AUTH_HEADER)
      .attach('archive', 'test/fixtures/telepac-parcelles.zip')
      .then((response) => {
        expect(response.status).toEqual(200)
        expect(response.body.features).toHaveLength(45)
        expect(response.body).toHaveProperty('features.0.type', 'Feature')
      })
  })

  test.each(['telepac-multi-2024v4.xml', 'telepac-multi-2024v3.xml'])(
    'it converts a L93 multi-feature XML %s to WGS84 GeoJSON',
    (filename) => {
      return request(app.server)
        .post('/api/v2/convert/telepac/geojson')
        .type('json')
        .set('Authorization', USER_DOC_AUTH_HEADER)
        .attach('archive', `test/fixtures/${filename}`)
        .then((response) => {
          expect(response.status).toEqual(200)
          expect(response.body).toMatchObject(multi)
        })
    }
  )

  test.each(['telepac-single-2024v3.xml', 'telepac-single-2024v4.xml'])(
    'it converts a L93 single-feature XML %s to WGS84 GeoJSON',
    (filename) => {
      return request(app.server)
        .post('/api/v2/convert/telepac/geojson')
        .type('json')
        .set('Authorization', USER_DOC_AUTH_HEADER)
        .attach('archive', `test/fixtures/${filename}`)
        .then((response) => {
          expect(response.status).toEqual(200)
          expect(response.body).toMatchObject(single)
        })
    }
  )

  test('it fails when sending a non-recognized file', async () => {
    const response = await request(app.server)
      .post('/api/v2/convert/telepac/geojson')
      .type('json')
      .set('Authorization', USER_DOC_AUTH_HEADER)
      .attach('archive', 'test/fixtures/parcels.json')

    expect(response.status).toEqual(400)
    expect(mockOnError).not.toHaveBeenCalled()
    expect(response.body).toMatchObject({
      error: 'Bad Request',
      message: 'Format de fichier non-reconnu.'
    })
  })

  test.each(['geofolia-parcelles.zip', 'anygeo/anygeo-test.zip'])(
    'it fails when sending a non-recognized format (%s)',
    async (filepath) => {
      const response = await request(app.server)
        .post('/api/v2/convert/telepac/geojson')
        .type('json')
        .set('Authorization', USER_DOC_AUTH_HEADER)
        .attach('archive', `test/fixtures/${filepath}`)

      expect(response.status).toEqual(400)
      expect(mockOnError).not.toHaveBeenCalled()
      expect(response.body).toMatchObject({
        error: 'Bad Request',
        message: 'Il ne s\'agit pas d\'un fichier Telepac "Parcelles déclarées" ou "Parcelles instruites".'
      })
    }
  )

  test('it fails without auth', async () => {
    const response = await request(app.server)
      .post('/api/v2/convert/telepac/geojson')
      .type('json')
      .attach('archive', 'test/fixtures/telepac-multi-2024v4.xml')

    expect(response.status).toEqual(401)
    expect(mockOnError).not.toHaveBeenCalled()
    expect(response.body).toMatchObject({
      error: 'Unauthorized',
      message: "Accès refusé : un jeton d'API est nécessaire pour accéder à ce contenu."
    })
  })
})

describe('POST /api/v2/convert/geofolia/geojson', () => {
  test('it converts a Geofolia zipped archive into WGS84 GeoJSON', () => {
    const expectation = geofoliaParcelles

    return request(app.server)
      .post('/api/v2/convert/geofolia/geojson')
      .type('json')
      .set('Authorization', USER_DOC_AUTH_HEADER)
      .attach('archive', 'test/fixtures/geofolia-parcelles.zip')
      .then((response) => {
        expect(response.status).toEqual(200)
        expect(response.body).toEqual(expectation)
      })
  })

  test('it fails without auth', async () => {
    const response = await request(app.server)
      .post('/api/v2/convert/geofolia/geojson')
      .type('json')
      .attach('archive', 'test/fixtures/geofolia-parcelles.zip')

    expect(response.status).toEqual(401)
    expect(mockOnError).not.toHaveBeenCalled()
    expect(response.body).toMatchObject({
      error: 'Unauthorized',
      message: "Accès refusé : un jeton d'API est nécessaire pour accéder à ce contenu."
    })
  })
})

describe('HEAD/GET /api/v2/import/geofolia/:numeroBio', () => {
  const getMock = vi.mocked(got.get)
  const postMock = vi.mocked(got.post)
  const archive = fs.readFileSync('test/fixtures/geofolia-parcelles.zip')
  const expectation = geofoliaParcelles
  const mockGeofoliaPost = (...responses: unknown[]) => {
    postMock.mockImplementation(((url: string) =>
      url.endsWith('/oauth2/v2.0/token')
        ? {
            async json() {
              return { access_token: 'test-token' }
            }
          }
        : responses.shift()) as never)
  }

  describe('HEAD /api/v2/import/geofolia/:numeroBio', () => {
    beforeEach(() => loadRecordFixture())
    afterEach(() => {
      getMock.mockReset()
      postMock.mockReset()
    })
    beforeAll(() => {
      getMock.mockReset()
      postMock.mockReset()
    })

    test('it fails without auth (head)', async () => {
      const response = await request(app.server).head('/api/v2/import/geofolia/99999').type('json')

      expect(response.status).toEqual(401)
      expect(mockOnError).not.toHaveBeenCalled()
    })

    test('it should return a 502 with unavailable remote server', async () => {
      // setup operator
      getMock.mockReturnValueOnce({
        async json() {
          return agencebioOperator
        }
      })

      mockGeofoliaPost({
        async json() {
          throw new HTTPError({
            statusCode: 500
          })
        }
      })

      const response = await request(app.server)
        .head('/api/v2/import/geofolia/99999')
        .type('json')
        .set('Authorization', USER_DOC_AUTH_HEADER)

      expect(response.status).toEqual(502)
      expect(mockOnError).toHaveBeenCalled()
    })

    test('it checks the availability of a customer on Geofolink', () => {
      // setup operator
      getMock.mockReturnValueOnce({
        async json() {
          return agencebioOperator
        }
      })

      mockGeofoliaPost({
        async json() {
          return []
        }
      })

      return request(app.server)
        .head('/api/v2/import/geofolia/99999')
        .type('json')
        .set('Authorization', USER_DOC_AUTH_HEADER)
        .then((response) => {
          expect(response.status).toEqual(204)
        })
    })

    test('it did not find any relevant SIRET on Geofolink', () => {
      // setup operator
      getMock.mockReturnValueOnce({
        async json() {
          return agencebioOperator
        }
      })

      mockGeofoliaPost({
        async json() {
          const response = { statusCode: 404, statusMessage: 'Not Found' }
          const error = new HTTPError(response)
          error.response = response
          throw error
        }
      })

      return request(app.server)
        .head('/api/v2/import/geofolia/99999')
        .type('json')
        .set('Authorization', USER_DOC_AUTH_HEADER)
        .then((response) => {
          expect(response.status).toEqual(404)
        })
    })
  })

  describe('GET /api/v2/import/geofolia/:numeroBio', () => {
    beforeEach(async () => {
      await loadRecordFixture()
      mockGeofoliaPost()
    })
    afterEach(() => {
      getMock.mockReset()
      postMock.mockReset()
    })
    beforeAll(() => {
      getMock.mockReset()
      postMock.mockReset()
    })

    test('it fails without auth (get)', async () => {
      const response = await request(app.server).get('/api/v2/import/geofolia/99999').type('json')

      expect(response.status).toEqual(401)
      expect(mockOnError).not.toHaveBeenCalled()
      expect(response.body).toMatchObject({
        error: 'Unauthorized',
        message: "Accès refusé : un jeton d'API est nécessaire pour accéder à ce contenu."
      })
    })

    test('it requests a working archive on Geofolink', () => {
      // setup operator
      getMock.mockReturnValueOnce({
        async json() {
          return agencebioOperator
        }
      })

      getMock.mockReturnValueOnce({
        async json() {
          return [
            {
              id: 'order-1',
              identificationCodes: ['999999999']
            }
          ]
        }
      })

      getMock.mockReturnValueOnce({
        async buffer() {
          return archive
        }
      })

      return request(app.server)
        .get('/api/v2/import/geofolia/99999')
        .type('json')
        .set('Authorization', USER_DOC_AUTH_HEADER)
        .then((response) => {
          expect(response.status).toEqual(200)
          expect(response.body).toEqual(expectation)
        })
    })

    test('it requests a working archive on Geofolink, but asks to come back later (because it is not ready yet)', () => {
      // setup operator
      getMock.mockReturnValueOnce({
        async json() {
          return agencebioOperator
        }
      })

      getMock.mockReturnValueOnce({
        async json() {
          return []
        }
      })

      return request(app.server)
        .get('/api/v2/import/geofolia/99999')
        .type('json')
        .set('Authorization', USER_DOC_AUTH_HEADER)
        .then((response) => {
          expect(response.status).toEqual(202)
        })
    })
  })
})

describe('POST /api/v2/convert/anygeo/geojson', () => {
  test('it fails without auth (get)', async () => {
    const response = await request(app.server).post('/api/v2/convert/anygeo/geojson').type('json')

    expect(response.status).toEqual(401)
    expect(mockOnError).not.toHaveBeenCalled()
    expect(response.body).toMatchObject({
      error: 'Unauthorized',
      message: "Accès refusé : un jeton d'API est nécessaire pour accéder à ce contenu."
    })
  })

  test.each([
    'anygeo-test.kml',
    'anygeo-test.geojson',
    'anygeo-test.gpkg',
    'anygeo-test.gpkg.zip',
    'anygeo-test.kmz',
    'anygeo-test.zip'
  ])('it responds to %s with 2 features', (filename) => {
    return request(app.server)
      .post('/api/v2/convert/anygeo/geojson')
      .attach('archive', `test/fixtures/anygeo/${filename}`)
      .type('json')
      .set('Authorization', USER_DOC_AUTH_HEADER)
      .then(async (response) => {
        expect(response.status).toEqual(200)
        expect(await surfaceForFeatureCollection(response.body)).toBeCloseTo(456681.77564219804 + 390972.0511883315, 1)
        expect(response.body.features).toHaveLength(2)
        expect(response.body.features.at(0)).toHaveProperty('properties', {
          id: expect.toBeAFeatureId()
        })
      })
  })

  test('it responds to anygeo-test-cartobio.json with 2 features and their properties', async () => {
    return request(app.server)
      .post('/api/v2/convert/anygeo/geojson')
      .attach('archive', 'test/fixtures/anygeo/anygeo-test-cartobio.json')
      .type('json')
      .set('Authorization', USER_DOC_AUTH_HEADER)
      .then(async (response) => {
        expect(response.status).toEqual(200)
        expect(await surfaceForFeatureCollection(response.body)).toBeCloseTo(456681.77564219804 + 390972.0511883315, 1)
        expect(response.body.features).toHaveLength(2)
        expect(response.body.features.at(0)).toHaveProperty('properties', {
          id: expect.toBeAFeatureId(),
          COMMUNE: '89118',
          COMMUNE_LABEL: null,
          NOM: 'ilôt 22 - Coulanges-la-Vineuse / Jachère Côte de Groix Milieu',
          PACAGE: null,
          annotations: [],
          auditeur_notes: null,
          cadastre: ['70421000ZP0072'],
          commentaires: null,
          conversion_niveau: 'CONV',
          cultures: [
            {
              CPF: '01.91',
              id: '257665e8-91ff-4cb1-b606-a1f4c0d1e8f3',
              surface: '1.17'
            }
          ]
        })
        expect(response.body.features.at(1)).toHaveProperty('properties', {
          id: expect.toBeAFeatureId(),
          COMMUNE: '89118',
          COMMUNE_LABEL: 'Coulanges-la-Vineuse',
          NOM: 'Coulanges-la-vineuse Montfaucon (Moussu) / AOP Bourgogne Coulanges la vineuse Rouge',
          NUMERO_I: 19,
          NUMERO_P: 1,
          PACAGE: '089156290',
          annotations: [
            {
              code: 'surveyed',
              date: '2024-04-23T07:56:23.315Z',
              id: '40be59a3-6749-49c4-bb11-1e7b5767779f'
            }
          ],
          auditeur_notes: null,
          cadastre: null,
          commentaires: null,
          conversion_niveau: 'AB',
          cultures: [
            {
              CPF: '01.21.12',
              TYPE: 'VRC',
              id: '72ac54ce-3c22-47b8-9093-f64983bea580',
              surface: '0.3',
              variete: 'Pinot Noir'
            }
          ],
          engagement_date: '2019-12-20'
        })
      })
  })

  test.each(['geofolia-parcelles.zip', '../../package.json', 'anygeo/anygeo-test.xlsx'])(
    'it fails with non-anygeo file %s',
    async (filepath) => {
      const response = await request(app.server)
        .post('/api/v2/convert/anygeo/geojson')
        .attach('archive', `test/fixtures/${filepath}`)
        .type('json')
        .set('Authorization', USER_DOC_AUTH_HEADER)

      expect(response.status).toEqual(400)
      expect(mockOnError).not.toHaveBeenCalled()
      expect(response.body).toMatchObject({
        error: 'Bad Request',
        message: 'Format de fichier non-reconnu.'
      })
    }
  )
})

describe('GET /api/v2/certification/search', () => {
  const getMock = vi.mocked(got.get)

  const mockResultsOrder = (...results: unknown[]) => {
    results.forEach((result) => {
      getMock.mockReturnValueOnce({
        async json() {
          return result
        }
      })
    })
  }

  describe('with search', () => {
    beforeEach(() => loadRecordFixture())
    beforeEach(() =>
      mockResultsOrder({
        nbTotal: 1,
        operateurs: [{ ...agencebioOperator, siret: '12345678912345' }]
      })
    )
    afterEach(() => getMock.mockReset())

    test('search numero bio', async () => {
      return request(app.server)
        .post('/api/v2/certification/search')
        .type('json')
        .send({ input: '99999' })
        .set('Authorization', USER_DOC_AUTH_HEADER)
        .then((response) => {
          expect(response.body).toMatchObject({
            pagination: {
              total: 1,
              page: 1,
              page_max: 1
            },
            records: [
              {
                ...normalizeOperator(asAgenceBioOperator({ ...agencebioOperator, siret: '12345678912345' })),
                dateEngagement: '',
                datePremierEngagement: null,
                record_id: '054f0d70-c3da-448f-823e-81fcf7c2bf6e',
                certification_state: 'PENDING_CERTIFICATION',
                audit_date: '2023-09-07'
              }
            ]
          })
        })
    })

    test('search without match', async () => {
      const response = await request(app.server)
        .post('/api/v2/certification/search')
        .type('json')
        .send({ input: 'aucun opérateur ne porte ce nom' })
        .set('Authorization', USER_DOC_AUTH_HEADER)

      expect(response.status).toBe(200)
      expect(response.body).toMatchObject({
        pagination: { total: 0, page: 1, page_max: 1 },
        records: []
      })
    })

    test('search nom', () => {
      return request(app.server)
        .post('/api/v2/certification/search')
        .type('json')
        .send({ input: 'test' })
        .set('Authorization', USER_DOC_AUTH_HEADER)
        .then((response) => {
          expect(response.body).toMatchObject({
            pagination: {
              total: 1,
              page: 1,
              page_max: 1
            },
            records: [
              {
                ...normalizeOperator(asAgenceBioOperator({ ...agencebioOperator, siret: '12345678912345' })),
                dateEngagement: '',
                datePremierEngagement: null,
                record_id: '054f0d70-c3da-448f-823e-81fcf7c2bf6e',
                certification_state: 'PENDING_CERTIFICATION',
                audit_date: '2023-09-07'
              }
            ]
          })
        })
    })

    test('search siret', () => {
      return request(app.server)
        .post('/api/v2/certification/search')
        .type('json')
        .send({ input: '12345678912345' })
        .set('Authorization', USER_DOC_AUTH_HEADER)
        .then((response) => {
          expect(response.body).toMatchObject({
            pagination: {
              total: 1,
              page: 1,
              page_max: 1
            },
            records: [
              {
                ...normalizeOperator(asAgenceBioOperator({ ...agencebioOperator, siret: '12345678912345' })),
                dateEngagement: '',
                datePremierEngagement: null,
                record_id: '054f0d70-c3da-448f-823e-81fcf7c2bf6e',
                certification_state: 'PENDING_CERTIFICATION',
                audit_date: '2023-09-07'
              }
            ]
          })
        })
    })
  })
})

describe('PATCH /api/v2/audits/:recordId/parcelles', () => {
  const fakeAbToken = 'abtoken-bbbb-cccc-dddd'
  const getMock = vi.mocked(got.get)
  const postMock = vi.mocked(got.post)

  beforeEach(async () => {
    await loadRecordFixture()
    // 1. fetchAuthToken
    postMock.mockReturnValueOnce({
      async json() {
        return { token: fakeAbToken }
      }
    })

    // 2. enforceRecord + fetchOperatorById
    getMock.mockReturnValueOnce({
      async json() {
        return agencebioOperator
      }
    })
  })

  afterEach(() => {
    getMock.mockReset()
    postMock.mockReset()
  })

  test('it updates only the patched properties of the features', async () => {
    const patchedRecordExpectation = normalizeRecord(
      asDBRecordWithParcelles({
        ...record,
        parcelles: asStoredParcelles(parcellesPatched)
      })
    )
    patchedRecordExpectation.parcelles.features.forEach((parcelle) => {
      delete parcelle.properties.updatedAt
      delete parcelle.properties.createdAt
    }) // we don't know

    const transaction = vi.spyOn(drizzleDb, 'transaction')
    const response = await request(app.server)
      .patch('/api/v2/audits/054f0d70-c3da-448f-823e-81fcf7c2bf6e/parcelles')
      .set('Authorization', USER_DOC_AUTH_HEADER)
      .type('json')
      .send({
        type: 'FeatureCollection',
        features: [
          {
            id: 1,
            properties: {
              cultures: [
                {
                  id: '5910f110-96cb-4557-957c-fb77cae8695f',
                  CPF: '01.21.12'
                }
              ]
            }
          },
          {
            id: 2,
            properties: {
              cultures: [
                {
                  id: '5910f110-96cb-4557-957c-fb77cae8695f',
                  CPF: '01.21.12'
                }
              ]
            }
          }
        ]
      })

    expect(response.status).toBe(200)
    expect(response.body.audit_history).toHaveLength(2)
    expect(transaction).toHaveBeenCalled()
    transaction.mockRestore()
    expect(response.body.parcelles).toMatchObject(expectDeepCloseTo(patchedRecordExpectation.parcelles))
  })

  test('it fails if if-unmodified-since does not match', async () => {
    const updatedDiff = new Date().getTime() - 1000 * 60 * 5 // there should be less than 5 minutes since fixture loading
    const ifModifiedSince = new Date(updatedDiff).toUTCString()
    const response = await request(app.server)
      .patch('/api/v2/audits/054f0d70-c3da-448f-823e-81fcf7c2bf6e/parcelles')
      .set('Authorization', USER_DOC_AUTH_HEADER)
      .set('If-Unmodified-Since', ifModifiedSince)
      .send({
        type: 'FeatureCollection',
        features: []
      })

    expect(response.status).toBe(412)
  })

  test('it works if if-unmodified-since matches', async () => {
    const updatedDiff = new Date().getTime() + 1000 * 60 * 5 // there should be less than 5 minutes since fixture loading
    const ifModifiedSince = new Date(updatedDiff).toUTCString()
    const response = await request(app.server)
      .patch('/api/v2/audits/054f0d70-c3da-448f-823e-81fcf7c2bf6e/parcelles')
      .set('Authorization', USER_DOC_AUTH_HEADER)
      .set('If-Unmodified-Since', ifModifiedSince)
      .send({
        type: 'FeatureCollection',
        features: []
      })

    expect(response.status).toBe(200)
  })
})

describe('GET /api/v2/import/evv/:numeroEvv+:numeroBio', () => {
  const xmlEvv = fs.readFileSync(join(import.meta.dirname, 'fixtures', 'providers', 'cvi-evv.xml'), {
    encoding: 'utf8'
  })
  const xmlParcellaire = fs.readFileSync(join(import.meta.dirname, 'fixtures', 'providers', 'cvi-parcellaire.xml'), {
    encoding: 'utf8'
  })

  beforeEach(() => {
    got.get.mockReturnValueOnce({
      async json() {
        return agencebioOperator
      }
    })
  })

  test('it should return a feature collection', async () => {
    got.__mocks.get.mockReturnValueOnce({
      async text() {
        return xmlEvv
      }
    })
    got.__mocks.get.mockReturnValueOnce({
      async text() {
        return xmlParcellaire
      }
    })

    const res = await request(app.server)
      .get('/api/v2/import/evv/01234+99999')
      .set('Authorization', USER_DOC_AUTH_HEADER)

    expect(res.status).toBe(200)
    expect(res.body).toHaveProperty('features.0.properties.cadastre', ['95476000AI0520'])
  })

  test('it should return a 404 with an unknown operator', async () => {
    got.__mocks.get.mockReturnValueOnce({
      async text() {
        const response = { statusCode: 404, statusMessage: 'Not Found' }
        const error = new HTTPError(response)
        error.response = response
        throw error
      }
    })

    const res = await request(app.server)
      .get('/api/v2/import/evv/01234+99999')
      .set('Authorization', USER_DOC_AUTH_HEADER)

    expect(res.status).toBe(404)
    expect(res.body).toMatchObject({
      error: 'Not Found',
      message: 'Ce numéro EVV est introuvable'
    })
  })

  test('it should return a 404 with empty features', async () => {
    got.__mocks.get.mockReturnValueOnce({
      async text() {
        return xmlEvv
      }
    })
    got.__mocks.get.mockReturnValueOnce({
      async text() {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><parcellaire><listePcv></listePcv></parcellaire>'
      }
    })

    const res = await request(app.server)
      .get('/api/v2/import/evv/01234+99999')
      .set('Authorization', USER_DOC_AUTH_HEADER)

    expect(res.status).toBe(404)
    expect(res.body).toMatchObject({
      error: 'Not Found',
      message: 'Ce numéro EVV ne retourne pas de parcelles.'
    })
  })

  test('it should return a 401 with a non-matching evv/siret', async () => {
    got.__mocks.get.mockReturnValueOnce({
      async text() {
        return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><evv><numero>01234</numero><siret>1111111111</siret><libelle>test viti</libelle></evv>'
      }
    })

    const res = await request(app.server)
      .get('/api/v2/import/evv/01234+99999')
      .set('Authorization', USER_DOC_AUTH_HEADER)

    expect(res.status).toBe(401)
    expect(mockOnError).not.toHaveBeenCalled()
    expect(res.body).toMatchObject({
      error: 'Unauthorized',
      message: "Accès refusé : les numéros SIRET du nCVI et de l'opérateur Agence Bio ne correspondent pas."
    })
  })

  test('it should return a 502 with an unavailable remote server', async () => {
    got.__mocks.get.mockReturnValueOnce({
      async text() {
        throw new TimeoutError()
      }
    })

    const res = await request(app.server)
      .get('/api/v2/import/evv/01234+99999')
      .set('Authorization', USER_DOC_AUTH_HEADER)

    expect(res.status).toBe(502)
    expect(mockOnError).toHaveBeenCalled()
    expect(res.body.message).toMatch("Impossible de communiquer avec l'API CVI")
  })
})

describe('GET /api/v2/certification/parcellaires', () => {
  const postMock = vi.mocked(got.post)
  let expectedResult: Array<Awaited<ReturnType<typeof recordToApi>>>
  beforeEach(async () => {
    const copyRecord = [...records]
    expectedResult = await copyRecord.reverse().reduce(
      async (accPromise, record) => {
        const acc = await accPromise

        const normalizedRecord = normalizeRecord(
          asDBRecordWithParcelles({ parcelles: asStoredParcelles(parcelles), ...record })
        )
        const apiRecord = await recordToApi(normalizedRecord)
        const expectedRecord = expectDeepCloseTo<typeof apiRecord>(JSON.parse(JSON.stringify(apiRecord)))
        expectedRecord.parcellaire.features.forEach((f) => {
          delete f.properties.dateAjout
          delete f.properties.dateMiseAJour
        })
        if (acc.find((r) => r.numeroBio === expectedRecord.numeroBio)) {
          return acc
        } else {
          acc.push(expectedRecord)
          return acc
        }
      },
      Promise.resolve([] as Array<Awaited<ReturnType<typeof recordToApi>>>)
    )
    // 1. AUTHORIZATION check token
    postMock.mockReturnValueOnce({
      async json() {
        return fakeOc
      }
    })
    await loadRecordFixture()
  })
  afterEach(() => postMock.mockReset())

  test('it should return a list of parcellaire', async () => {
    const res = await request(app.server).get('/api/v2/certification/parcellaires').set('Authorization', fakeOcToken)

    expect(res.status).toBe(200)
    expect(res.body.data).toHaveLength(expectedResult.length)
    expect(res.body.data).toMatchObject(expectedResult)
  })

  test('we can filter on status', async () => {
    const res = await request(app.server)
      .get('/api/v2/certification/parcellaires?statut=CERTIFIED')
      .set('Authorization', fakeOcToken)

    expect(res.status).toBe(200)
    expect(res.body.data).toHaveLength(2)
  })

  test('we can filter on year', async () => {
    const res = await request(app.server)
      .get('/api/v2/certification/parcellaires?anneeAudit=2023')
      .set('Authorization', fakeOcToken)

    expect(res.status).toBe(200)
    expect(res.body.data).toHaveLength(1)
  })

  test("it should only return this oc's parcellaire", async () => {
    await drizzleDb.insert(organismeCertificateur).values({ id: 1, label: 'OC 1' }).onConflictDoNothing()
    await drizzleDb.update(parcellaires).set({ ocId: 1 }).where(eq(parcellaires.numeroBio, '99999'))
    const res = await request(app.server).get('/api/v2/certification/parcellaires').set('Authorization', fakeOcToken)

    expect(res.status).toBe(200)
    expect(res.body.data).toHaveLength(expectedResult.length - 1)
  })

  test('it should return a 401 without auth', async () => {
    const res = await request(app.server).get('/api/v2/certification/parcellaires')

    expect(res.status).toBe(401)
    expect(mockOnError).not.toHaveBeenCalled()
    expect(res.body).toMatchObject({
      error: 'Unauthorized',
      message: "Accès refusé : un jeton d'API est nécessaire pour accéder à ce contenu."
    })
  })
})

describe('POST /api/v2/certification/parcelles', () => {
  const postMock = vi.mocked(got.post)

  const fakePayload = { numeroBio: '123', numeroClient: '1', parcelles: [] }

  const collectValidationResultMocked = collectValidationResult
  const createImportJobMocked = createImportJob

  beforeEach(() => {
    postMock.mockReturnValueOnce({
      async json() {
        return fakeOc
      }
    })
  })

  afterEach(() => {
    postMock.mockReset()
  })

  test('it fails without auth', async () => {
    postMock.mockReset()
    postMock.mockRejectedValueOnce(new Error('Unauthorized'))

    const res = await request(app.server).post('/api/v2/certification/parcelles').send(fakePayload)

    expect(res.status).toBe(401)
    expect(res.body).toMatchObject({
      error: 'Unauthorized',
      message: "Accès refusé : un jeton d'API est nécessaire pour accéder à ce contenu."
    })
  })

  test('returns 202 when all records are valid', async () => {
    vi.mocked(collectValidationResultMocked).mockResolvedValue({
      errors: [],
      validItem: {
        numeroBio: '123',
        record: { numerobio: '123', parcelles: { type: 'FeatureCollection', features: [] } },
        warnings: []
      }
    })

    vi.mocked(createImportJobMocked).mockResolvedValue(42)

    const res = await request(app.server)
      .post('/api/v2/certification/parcelles')
      .set('Authorization', fakeOcToken)
      .send(fakePayload)

    expect(res.status).toBe(202)
    expect(res.body).toMatchObject({
      jobId: 42,
      nbObjetRecus: 1,
      nbObjetAcceptes: 1,
      nbObjetRefuses: 0,
      listeNumeroBioValides: ['123']
    })

    expect(processFullJob).toHaveBeenCalledWith(42, expect.any(Object))
  })

  test('returns 400 when all records are invalid', async () => {
    vi.mocked(collectValidationResultMocked).mockResolvedValue({
      validItem: null,
      errors: [
        {
          numeroBio: '123',
          message: 'Numéro bio inconnu du portail de notification',
          code: 'UNKNOWN_NUMERO_BIO'
        }
      ]
    })

    vi.mocked(createImportJobMocked).mockResolvedValue(44)

    const res = await request(app.server)
      .post('/api/v2/certification/parcelles')
      .set('Authorization', fakeOcToken)
      .send(fakePayload)

    expect(res.status).toBe(400)
    expect(res.body).toMatchObject({
      nbObjetRecus: 1,
      nbObjetAcceptes: 0,
      nbObjetRefuses: 1,
      listeProblemes: [
        {
          numeroBio: '123',
          code: 'UNKNOWN_NUMERO_BIO',
          message: 'Numéro bio inconnu du portail de notification'
        }
      ]
    })

    expect(processFullJob).not.toHaveBeenCalled()
  })
})

describe('GET /api/v2/operators', () => {
  const getMock = vi.mocked(got.get)

  afterEach(() => {
    getMock.mockReset()
  })

  test('it returns the correct list of operators for a given user', async () => {
    getMock.mockReturnValueOnce({
      async json() {
        return Array(5).fill(agencebioOperator)
      }
    })

    const response = await request(app.server)
      .get('/api/v2/operators')
      .set('Authorization', USER_DOC_AUTH_HEADER)
      .query({ limit: 5, offset: 0 })

    expect(response.status).toBe(200)
    expect(response.body).toHaveProperty('nbTotal', 5)
    expect(response.body).toHaveProperty('operators')
    expect(response.body.operators).toHaveLength(5)
    expect(response.body.operators[0]).toMatchObject(normalizeOperator(asAgenceBioOperator(agencebioOperator)))
  })
})
