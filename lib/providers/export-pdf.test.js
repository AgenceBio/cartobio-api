const exportPdf = require('./export-pdf')
const generatePdfContent = require('./generate-pdf-content')
const utils = require('./utils-pdf')
const pool = require('../db.js')
const { get } = require('got')
const agencebioOperator = require('./__fixtures__/agence-bio-operateur.json')
const parcellesJSON = require('./__fixtures__/parcelles.json')
const { randomUUID } = require('crypto')
const { AttestationsProductionsStatus, AttestationsProductionsType } = require('../enums.js')
const fs = require('fs')
const os = require('os')
const path = require('path')
const AdmZip = require('adm-zip')

const parcelles = parcellesJSON.map(p => ({
  ...p,
  name: 'test'
}))

jest.mock('./utils-pdf', () => ({
  getAllParcelles: jest.fn()
}))

jest.mock('./generate-pdf-content', () => ({
  createPdfContent: jest.fn()
}))

describe('Generation du PDF', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(require('../config'), 'get').mockReturnValue('/tmp')
  })

  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('on jette une exception si aucune parcelle', async () => {
    pool.query.mockResolvedValue({
      rows: []
    }).mockResolvedValueOnce({
      rows: []
    }).mockResolvedValueOnce({
      rows: []
    }).mockResolvedValueOnce({
      rows: [agencebioOperator]
    })
    get.mockReturnValue({
      async json () {
        return agencebioOperator
      }
    })
    utils.getAllParcelles
      .mockResolvedValueOnce([])
    const UUID = randomUUID()
    let hasTrown = false
    try {
      const gen = exportPdf.generatePDF('123', UUID)
      await gen.next()
    } catch (e) {
      console.error(e)
      hasTrown = true
    }

    expect(hasTrown).toEqual(true)

    expect(pool.query).toHaveBeenNthCalledWith(1,
      expect.stringContaining('SELECT'),
      [UUID, AttestationsProductionsType.COMPLET])
    expect(pool.query).toHaveBeenNthCalledWith(2,
      expect.stringContaining('INSERT'),
      [UUID, AttestationsProductionsType.COMPLET, AttestationsProductionsStatus.STARTED, null])
    expect(pool.query).toHaveBeenNthCalledWith(3,
      expect.stringContaining('SELECT'),
      [UUID])
    expect(pool.query).toHaveBeenNthCalledWith(4,
      expect.stringContaining('INSERT'),
      [UUID, AttestationsProductionsType.COMPLET, AttestationsProductionsStatus.ERROR, null])

    expect(pool.query).toHaveBeenCalledTimes(4)
  })

  it('on jette une exception si parcelle sans culture', async () => {
    pool.query.mockResolvedValue({
      rows: []
    }).mockResolvedValueOnce({
      rows: []
    }).mockResolvedValueOnce({
      rows: []
    }).mockResolvedValueOnce({
      rows: [agencebioOperator]
    })
    get.mockReturnValue({
      async json () {
        return agencebioOperator
      }
    })
    const tmpParcelles = parcelles.map((p) => ({ ...p }))

    tmpParcelles[0].cultures = [{ CPF: '' }]
    utils.getAllParcelles
      .mockResolvedValueOnce(tmpParcelles)
    const UUID = randomUUID()
    let hasTrown = false
    try {
      const gen = exportPdf.generatePDF('123', UUID)
      await gen.next()
    } catch (e) {
      console.error(e)
      hasTrown = true
    }

    expect(hasTrown).toEqual(true)

    expect(pool.query).toHaveBeenNthCalledWith(1,
      expect.stringContaining('SELECT'),
      [UUID, AttestationsProductionsType.COMPLET])
    expect(pool.query).toHaveBeenNthCalledWith(2,
      expect.stringContaining('INSERT'),
      [UUID, AttestationsProductionsType.COMPLET, AttestationsProductionsStatus.STARTED, null])
    expect(pool.query).toHaveBeenNthCalledWith(3,
      expect.stringContaining('SELECT'),
      [UUID])
    expect(pool.query).toHaveBeenNthCalledWith(4,
      expect.stringContaining('INSERT'),
      [UUID, AttestationsProductionsType.COMPLET, AttestationsProductionsStatus.ERROR, null])

    expect(pool.query).toHaveBeenCalledTimes(4)
  })

  it("on stock en base les resultat en cas d'exception", async () => {
    pool.query.mockResolvedValue({
      rows: []
    }).mockResolvedValueOnce({
      rows: []
    }).mockResolvedValueOnce({
      rows: []
    }).mockResolvedValueOnce({
      rows: [agencebioOperator]
    })
    get.mockReturnValue({
      async json () {
        return agencebioOperator
      }
    })

    utils.getAllParcelles
      .mockResolvedValueOnce(parcelles)
    generatePdfContent.createPdfContent.mockImplementation(() => { throw new Error('TEST') })
    const UUID = randomUUID()
    let hasTrown = false
    const gen = exportPdf.generatePDF('123', UUID)

    try {
      await gen.next()
      await gen.next()
    } catch (e) {
      console.error(e)
      hasTrown = true
    }

    expect(hasTrown).toEqual(true)

    expect(pool.query).toHaveBeenNthCalledWith(1,
      expect.stringContaining('SELECT'),
      [UUID, AttestationsProductionsType.COMPLET])
    expect(pool.query).toHaveBeenNthCalledWith(2,
      expect.stringContaining('INSERT'),
      [UUID, AttestationsProductionsType.COMPLET, AttestationsProductionsStatus.STARTED, null])
    expect(pool.query).toHaveBeenNthCalledWith(3,
      expect.stringContaining('SELECT'),
      [UUID])
    expect(pool.query).toHaveBeenNthCalledWith(4,
      expect.stringContaining('INSERT'),
      [UUID, AttestationsProductionsType.COMPLET, AttestationsProductionsStatus.ERROR, null])

    expect(pool.query).toHaveBeenCalledTimes(4)
  })

  it('on stock en base les resultat en cas de succès', async () => {
    pool.query.mockResolvedValue({
      rows: []
    }).mockResolvedValueOnce({
      rows: []
    }).mockResolvedValueOnce({
      rows: []
    }).mockResolvedValueOnce({
      rows: [agencebioOperator]
    })
    get.mockReturnValue({
      async json () {
        return agencebioOperator
      }
    })
    utils.getAllParcelles
      .mockResolvedValueOnce(parcelles)

    jest.spyOn(fs.promises, 'writeFile').mockResolvedValue(undefined)
    generatePdfContent.createPdfContent.mockResolvedValue([{ save: () => 'save', saveAsBase64: () => 'save-as-base-64' }])
    const UUID = randomUUID()
    const gen = exportPdf.generatePDF('123', UUID)

    const count = (await gen.next()).value
    expect(count).toEqual(3)
    const res = (await gen.next()).value

    expect(pool.query).toHaveBeenNthCalledWith(1,
      expect.stringContaining('SELECT'),
      [UUID, AttestationsProductionsType.COMPLET])
    expect(pool.query).toHaveBeenNthCalledWith(2,
      expect.stringContaining('INSERT'),
      [UUID, AttestationsProductionsType.COMPLET, AttestationsProductionsStatus.STARTED, null])
    expect(pool.query).toHaveBeenNthCalledWith(3,
      expect.stringContaining('SELECT'),
      [UUID])
    expect(pool.query).toHaveBeenNthCalledWith(4,
      expect.stringContaining('INSERT'),
      [UUID, AttestationsProductionsType.COMPLET, AttestationsProductionsStatus.GENERATED, expect.stringContaining(UUID)])

    expect(pool.query).toHaveBeenCalledTimes(4)

    expect(res).toEqual('save-as-base-64')
  })

  it('on ne regenere pas le pdf si il existe deja', async () => {
    pool.query.mockResolvedValue({
      rows: []
    }).mockResolvedValueOnce({
      rows: [{ path: 'test' }]
    }).mockResolvedValueOnce({
      rows: []
    }).mockResolvedValueOnce({
      rows: [agencebioOperator]
    })
    get.mockReturnValue({
      async json () {
        return agencebioOperator
      }
    })
    utils.getAllParcelles
      .mockResolvedValueOnce(parcelles)

    jest.spyOn(fs.promises, 'readFile').mockResolvedValue(Buffer.from('test-file'))

    const UUID = randomUUID()
    const gen = exportPdf.generatePDF('123', UUID)

    const count = (await gen.next()).value
    expect(count).toEqual(0)
    const res = (await gen.next()).value

    expect(pool.query).toHaveBeenNthCalledWith(1,
      expect.stringContaining('SELECT'),
      [UUID, AttestationsProductionsType.COMPLET])

    expect(pool.query).toHaveBeenCalledTimes(1)

    expect(res).toEqual(Buffer.from('test-file').toString('base64'))
  })

  it('on regenere le pdf si le boolean force est a true', async () => {
    pool.query.mockResolvedValue({
      rows: []
    }).mockResolvedValueOnce({
      rows: []
    }).mockResolvedValueOnce({
      rows: [agencebioOperator]
    })
    get.mockReturnValue({
      async json () {
        return agencebioOperator
      }
    })
    utils.getAllParcelles
      .mockResolvedValueOnce(parcelles)

    jest.spyOn(fs.promises, 'writeFile').mockResolvedValue(undefined)
    generatePdfContent.createPdfContent.mockResolvedValue([{ save: () => 'save', saveAsBase64: () => 'save-as-base-64' }])

    const UUID = randomUUID()
    const gen = exportPdf.generatePDF('123', UUID, true)

    const count = (await gen.next()).value
    expect(count).toEqual(3)
    const res = (await gen.next()).value

    expect(pool.query).toHaveBeenNthCalledWith(1,
      expect.stringContaining('INSERT'),
      [UUID, AttestationsProductionsType.COMPLET, AttestationsProductionsStatus.STARTED, null])
    expect(pool.query).toHaveBeenNthCalledWith(2,
      expect.stringContaining('SELECT'),
      [UUID])
    expect(pool.query).toHaveBeenNthCalledWith(3,
      expect.stringContaining('INSERT'),
      [UUID, AttestationsProductionsType.COMPLET, AttestationsProductionsStatus.GENERATED, expect.stringContaining(UUID)])

    expect(pool.query).toHaveBeenCalledTimes(3)

    expect(res).toEqual('save-as-base-64')
  })

  it("regenere le pdf si le fichier n'existe pas malgré la ligne en BDD", async () => {
    pool.query.mockResolvedValue({
      rows: []
    }).mockResolvedValueOnce({
      rows: [{ path: 'test' }]
    }).mockResolvedValueOnce({
      rows: []
    }).mockResolvedValueOnce({
      rows: [agencebioOperator]
    })
    get.mockReturnValue({
      async json () {
        return agencebioOperator
      }
    })
    utils.getAllParcelles
      .mockResolvedValueOnce(parcelles)

    generatePdfContent.createPdfContent.mockResolvedValue([{ save: () => 'save', saveAsBase64: () => 'save-as-base-64' }])
    jest.spyOn(fs.promises, 'writeFile').mockResolvedValue(undefined)
    jest.spyOn(fs.promises, 'readFile').mockRejectedValue(new Error('Erreur de test readFile'))

    const UUID = randomUUID()
    const gen = exportPdf.generatePDF('123', UUID)

    const count = (await gen.next()).value
    expect(count).toEqual(0)
    const res = (await gen.next()).value

    expect(pool.query).toHaveBeenNthCalledWith(1,
      expect.stringContaining('SELECT'),
      [UUID, AttestationsProductionsType.COMPLET])
    expect(pool.query).toHaveBeenNthCalledWith(2,
      expect.stringContaining('INSERT'),
      [UUID, AttestationsProductionsType.COMPLET, AttestationsProductionsStatus.ERROR, null])
    expect(pool.query).toHaveBeenNthCalledWith(3,
      expect.stringContaining('SELECT'),
      [UUID])
    expect(pool.query).toHaveBeenNthCalledWith(4,
      expect.stringContaining('INSERT'),
      [UUID, AttestationsProductionsType.COMPLET, AttestationsProductionsStatus.GENERATED, expect.stringContaining(UUID)])

    expect(pool.query).toHaveBeenCalledTimes(4)

    expect(res).toEqual('save-as-base-64')
  })

  describe('zip des attestations PAC', () => {
    let directory

    beforeEach(() => {
      directory = fs.mkdtempSync(path.join(os.tmpdir(), 'zip-'))
    })

    afterEach(() => {
      fs.rmSync(directory, { recursive: true, force: true })
    })

    it('sert le zip depuis le cache sans regénérer', async () => {
      const details = path.join(directory, 'details.pdf')
      const complet = path.join(directory, 'complet.pdf')
      fs.writeFileSync(details, 'pdf-details')
      fs.writeFileSync(complet, 'pdf-complet')

      pool.query.mockResolvedValue({
        rows: []
      }).mockResolvedValueOnce({
        rows: [{ path: details }]
      }).mockResolvedValueOnce({
        rows: [{ path: complet }]
      }).mockResolvedValueOnce({
        rows: [{ numerobio: '123', annee_reference_controle: 2025 }]
      })

      const gen = exportPdf.generatePDF('123', randomUUID(), false, true, true)

      expect((await gen.next()).value).toEqual(0)
      const res = (await gen.next()).value

      const entries = new AdmZip(Buffer.from(res, 'base64')).getEntries()
      const content = Object.fromEntries(entries.map((e) => [e.entryName, e.getData().toString()]))
      expect(content).toEqual({
        'cartobio_attestation_PAC_2025_123.pdf': 'pdf-details',
        'cartobio_liste_PAC_2025_123.pdf': 'pdf-complet'
      })
      expect(pool.query).toHaveBeenCalledTimes(3)
      expect(generatePdfContent.createPdfContent).not.toHaveBeenCalled()
    })

    it('regénère si une des deux attestations manque au cache', async () => {
      pool.query.mockResolvedValue({
        rows: []
      }).mockResolvedValueOnce({
        rows: []
      }).mockResolvedValueOnce({
        rows: [{ path: path.join(directory, 'complet.pdf') }]
      }).mockResolvedValueOnce({
        rows: []
      }).mockResolvedValueOnce({
        rows: []
      }).mockResolvedValueOnce({
        rows: [agencebioOperator]
      })
      get.mockReturnValue({
        async json () {
          return agencebioOperator
        }
      })
      utils.getAllParcelles.mockResolvedValueOnce(parcelles)
      jest.spyOn(fs.promises, 'writeFile').mockResolvedValue(undefined)
      generatePdfContent.createPdfContent.mockResolvedValue([
        { save: async () => new Uint8Array(Buffer.from('pdf-1')), saveAsBase64: () => '' },
        { save: async () => new Uint8Array(Buffer.from('pdf-2')), saveAsBase64: () => '' }
      ])

      const UUID = randomUUID()
      const gen = exportPdf.generatePDF('123', UUID, false, true, true)

      expect((await gen.next()).value).toEqual(3)
      await gen.next()

      expect(generatePdfContent.createPdfContent).toHaveBeenCalled()
      expect(pool.query).toHaveBeenNthCalledWith(3,
        expect.stringContaining('INSERT'),
        [UUID, AttestationsProductionsType.PACDETAILS, AttestationsProductionsStatus.STARTED, null])
    })

    it('génère le zip en mémoire avec les deux pdf', async () => {
      pool.query.mockResolvedValue({
        rows: []
      }).mockResolvedValueOnce({
        rows: []
      }).mockResolvedValueOnce({
        rows: []
      }).mockResolvedValueOnce({
        rows: []
      }).mockResolvedValueOnce({
        rows: []
      }).mockResolvedValueOnce({
        rows: [agencebioOperator]
      })
      get.mockReturnValue({
        async json () {
          return agencebioOperator
        }
      })
      utils.getAllParcelles.mockResolvedValueOnce(parcelles)
      const writeFile = jest.spyOn(fs.promises, 'writeFile').mockResolvedValue(undefined)
      generatePdfContent.createPdfContent.mockResolvedValue([
        { save: async () => new Uint8Array(Buffer.from('pdf-1')), saveAsBase64: () => '' },
        { save: async () => new Uint8Array(Buffer.from('pdf-2')), saveAsBase64: () => '' }
      ])

      const UUID = randomUUID()
      const gen = exportPdf.generatePDF('123', UUID, false, false, true)

      expect((await gen.next()).value).toEqual(3)
      const res = (await gen.next()).value

      const entries = new AdmZip(Buffer.from(res, 'base64')).getEntries()
      const content = Object.fromEntries(entries.map((e) => [e.entryName.replace(/_PAC_.*\.pdf$/, ''), e.getData().toString()]))
      expect(content).toEqual({
        cartobio_attestation: 'pdf-1',
        cartobio_liste: 'pdf-2'
      })
      expect(writeFile).toHaveBeenCalledTimes(2)
      expect(pool.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT'),
        [UUID, AttestationsProductionsType.PACDETAILS, AttestationsProductionsStatus.GENERATED, path.resolve('/tmp', `${UUID}_complet_0.pdf`)])
      expect(pool.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT'),
        [UUID, AttestationsProductionsType.PACCOMPLET, AttestationsProductionsStatus.GENERATED, path.resolve('/tmp', `${UUID}_complet_1.pdf`)])
    })
  })
})
