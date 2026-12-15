import * as cartobio from '../../shared/parcellaires/parcellaires.service.js'
import { deleteRecordAttestations } from '../exports/exports.service.js'
import { findValidAttestationProduction } from '../exports/exports.repository.js'
import type { AttestationProduction } from '../exports/exports.types.js'
import { findMixite, updateMixite } from '../../shared/parcellaires/parcellaires.repository.js'
import * as repository from './audits.repository.js'
import { logger } from '../../config/logger.js'
import { db, firstRow } from '../../database/database.js'
import { AttestationsProductionsType, CertificationState, EventType } from '@agencebio/cartobio-types'
import type {
  AgenceBioNormalizedOperator,
  CartoBioUser,
  OrganismeCertificateur,
  DeleteFeatureBody,
  FeatureInput,
  HistoryEntry,
  NormalizedRecord,
  RecordInfosBody
} from '@agencebio/cartobio-types'
import type { DBOperatorRecord, DBOperatorRecordWithParcelles } from '../../shared/parcellaires/parcellaires.types.js'
import type { NodePgDatabase } from 'drizzle-orm/node-postgres'
import { createNewEvent } from '../../shared/outputs/history.js'
import { InvalidRequestApiError, NotFoundApiError, getErrorCode } from '../../shared/errors.js'
import { getRandomFeatureId } from '../../shared/outputs/features.js'
import { assertConversionNiveau } from './audits.utils.js'
import type { AuditRecordChanges } from './audits.types.js'

type FeatureId = string | number
type OptionalOperator = AgenceBioNormalizedOperator | null | undefined

type AuditUser = CartoBioUser & { organismeCertificateur?: OrganismeCertificateur }
type AuditContext = {
  user: AuditUser | null
  record: NormalizedRecord
  operator?: OptionalOperator
  ifUnmodifiedSince?: string
}

export async function deleteRecord(record: NormalizedRecord): Promise<void> {
  await repository.softDeleteRecord(record.record_id)
  await deleteRecordAttestations(record.record_id).catch((error: unknown): void =>
    logger.error({ err: error }, `Suppression des attestations du parcellaire ${record.record_id} en échec`)
  )
}

export async function markFeatureControlled(recordId: string, id: FeatureId, userId: number): Promise<void> {
  await repository.insertParcelleControle(recordId, id, userId)
}

export async function markFeatureUncontrolled(recordId: string, id: FeatureId, userId: number): Promise<void> {
  await repository.deleteParcelleControle(recordId, id, userId)
}

function getOc(user: AuditUser | null, operator: OptionalOperator): { id: number | null; label: string | null } {
  return {
    id: user?.organismeCertificateur?.id || operator?.organismeCertificateur?.id || null,
    label: user?.organismeCertificateur?.nom || operator?.organismeCertificateur?.nom || null
  }
}

export async function updateAuditRecordState(
  {
    user,
    record,
    operator,
    ifUnmodifiedSince
  }: {
    user: AuditUser
    record: NormalizedRecord
    operator?: OptionalOperator
    ifUnmodifiedSince?: string
  },
  patch: RecordInfosBody & { certification_state?: CertificationState }
): Promise<DBOperatorRecordWithParcelles> {
  const { certification_state: state } = patch
  const dateDebut = patch.certification_date_debut ?? record.certification_date_debut
  const dateFin = patch.certification_date_fin ?? record.certification_date_fin
  if (state === CertificationState.CERTIFIED && (!dateDebut || !dateFin))
    throw new InvalidRequestApiError('Les dates de certification sont manquantes.')
  if (dateDebut && dateFin && dateDebut >= dateFin)
    throw new InvalidRequestApiError(
      'La date de début de validité du certificat doit être antérieure à la date de fin de validité de celui-ci.'
    )
  const changes: AuditRecordChanges = { updated_at: new Date(), ...patch }

  if (record.oc_id === null) {
    const oc = getOc(user, operator)
    if (oc.id) {
      changes.oc_id = oc.id
      changes.oc_label = oc.label
    }
  }
  let historyEntry: HistoryEntry | null = null
  if (state) {
    historyEntry = createNewEvent(EventType.CERTIFICATION_STATE_CHANGE, { state }, { user, record })
    if (state === CertificationState.AUDITED && !('audit_date' in changes)) {
      changes.audit_date = new Date().toISOString().slice(0, 10)
    }
    if (state === CertificationState.CERTIFIED && !('mixite' in changes)) {
      changes.mixite = await findMixite(db, record.record_id)
    }
  }

  let rows
  try {
    rows = await db.transaction((tx) =>
      repository.updateAuditRecord(tx, record.record_id, changes, historyEntry, ifUnmodifiedSince)
    )
    if (state === CertificationState.CERTIFIED && record.certification_state !== CertificationState.CERTIFIED) {
      void cartobio.notifyCertificationComplete(record)
    }
  } catch (error) {
    if (getErrorCode(error) === '23505')
      throw new InvalidRequestApiError("Un parcellaire ne peut pas avoir deux versions avec la même date d'audit.", {
        cause: error
      })
    throw error
  }
  return joinRecordParcelles(firstRow(rows))
}

async function joinRecordParcelles(record: DBOperatorRecord): Promise<DBOperatorRecordWithParcelles> {
  return cartobio.withHistoryUsers(await cartobio.joinRecordParcelles(record))
}

async function updateOperator(
  tx: NodePgDatabase,
  record: NormalizedRecord,
  historyEntry: HistoryEntry | null,
  user: AuditUser | null,
  operator: OptionalOperator,
  ifUnmodifiedSince: string | undefined
): Promise<DBOperatorRecord[]> {
  const oc = getOc(user, operator)
  return repository.setOperatorUpdatedAt(tx, record.record_id, historyEntry, oc.id, oc.label, ifUnmodifiedSince)
}

async function refreshMixiteIfCertified(tx: NodePgDatabase, record: NormalizedRecord): Promise<void> {
  if (record.certification_state === CertificationState.CERTIFIED) await updateMixite(tx, record.record_id)
}

export async function patchFeatureCollection(
  { user, record, operator, ifUnmodifiedSince }: AuditContext,
  input: FeatureInput[]
): Promise<DBOperatorRecordWithParcelles> {
  assertConversionNiveau(record.certification_state, input, false)
  const features = input.map((feature) => ({ ...feature, id: feature.id || getRandomFeatureId() }))
  const historyEntry = createNewEvent(EventType.FEATURE_COLLECTION_UPDATE, { features }, { user, record })
  const updatedRecord = await db.transaction(async (tx) => {
    const rows = await updateOperator(tx, record, historyEntry, user, operator, ifUnmodifiedSince)
    for (const feature of features) {
      await repository.patchFeature(tx, record.record_id, feature.id, feature)
    }
    await refreshMixiteIfCertified(tx, record)
    return firstRow(rows)
  })
  return joinRecordParcelles(updatedRecord)
}

export async function updateFeature(
  { featureId, user, record, operator, ifUnmodifiedSince }: AuditContext & { featureId: FeatureId },
  { properties, geometry }: FeatureInput
): Promise<DBOperatorRecordWithParcelles> {
  const matchingFeature = record.parcelles.features.find(({ id }) => id === String(featureId))
  if (!matchingFeature) throw new NotFoundApiError('Parcelle introuvable')
  assertConversionNiveau(record.certification_state, [{ properties, geometry }], false)
  const historyEntry = createNewEvent(EventType.FEATURE_UPDATE, { features: [matchingFeature] }, { user, record })
  const updatedRecord = await db.transaction(async (tx) => {
    const rows = await updateOperator(tx, record, historyEntry, user, operator, ifUnmodifiedSince)
    await repository.updateFeatureById(tx, record.record_id, String(featureId), properties ?? {}, geometry)
    await refreshMixiteIfCertified(tx, record)
    return firstRow(rows)
  })
  return joinRecordParcelles(updatedRecord)
}

export async function deleteSingleFeature(
  {
    featureId,
    user,
    record,
    operator,
    ifUnmodifiedSince
  }: {
    featureId: FeatureId
    user: AuditUser
    record: NormalizedRecord
    operator?: OptionalOperator
    ifUnmodifiedSince?: string
  },
  { reason }: DeleteFeatureBody
): Promise<DBOperatorRecordWithParcelles> {
  const matchingFeature = record.parcelles.features.find(({ id }) => id === String(featureId))
  if (!matchingFeature) throw new NotFoundApiError('Parcelle introuvable')
  const historyEntry = createNewEvent(
    EventType.FEATURE_DELETE,
    { features: [matchingFeature], metadata: { reason, feature: matchingFeature } },
    { user, record }
  )
  const updatedRecord = await db.transaction(async (tx) => {
    await repository.deleteFeature(tx, record.record_id, String(featureId))
    const rows = await updateOperator(tx, record, historyEntry, user, operator, ifUnmodifiedSince)
    await refreshMixiteIfCertified(tx, record)
    return firstRow(rows)
  })
  return joinRecordParcelles(updatedRecord)
}

export async function addRecordFeature(
  { user, record, operator, ifUnmodifiedSince }: AuditContext,
  feature: FeatureInput
): Promise<DBOperatorRecordWithParcelles> {
  assertConversionNiveau(record.certification_state, [feature], true)
  const id = getRandomFeatureId()
  const historyEntry = createNewEvent(
    EventType.FEATURE_CREATE,
    {
      features: [{ ...feature, id }],
      description: `Parcelle ${feature.properties?.cadastre} ajoutée`
    },
    { user, record }
  )
  const updatedRecord = await db.transaction(async (tx) => {
    await repository.addFeature(tx, record.record_id, id, feature)
    const rows = await updateOperator(tx, record, historyEntry, user, operator, ifUnmodifiedSince)
    await refreshMixiteIfCertified(tx, record)
    return firstRow(rows)
  })
  return joinRecordParcelles(updatedRecord)
}

export async function createFeaturesFromOther(
  user: AuditUser | null,
  record: NormalizedRecord,
  operator: OptionalOperator,
  input: FeatureInput[],
  from: FeatureId[],
  ifUnmodifiedSince?: string
): Promise<DBOperatorRecordWithParcelles> {
  assertConversionNiveau(record.certification_state, input, true)
  const features = input.map((feature) => ({ ...feature, id: getRandomFeatureId() }))
  const historyEntry = createNewEvent(
    EventType.FEATURE_CREATE,
    { features, description: 'Parcelles ajoutées' },
    { user, record }
  )
  const updatedRecord = await db.transaction(async (tx) => {
    await repository.softDeleteFeatures(tx, record.record_id, from)
    await repository.addFeaturesFromOther(tx, record.record_id, features, from)
    const rows = await updateOperator(tx, record, historyEntry, user, operator, ifUnmodifiedSince)
    await refreshMixiteIfCertified(tx, record)
    return firstRow(rows)
  })
  return joinRecordParcelles(updatedRecord)
}

export async function getAttestationProduction(
  recordId: string,
  type: AttestationsProductionsType
): Promise<AttestationProduction | null> {
  return findValidAttestationProduction(recordId, type)
}
