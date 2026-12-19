import type {
  Bespok3dCredentials,
  Bespok3dPreparedEnrollment,
  Bespok3dU1EnrollmentResult,
} from './bespok3d';

export const BESPOK3D_CREDENTIAL_RECORD_VERSION = 1;

interface Bespok3dCredentialRecordBase extends Bespok3dPreparedEnrollment {
  version: typeof BESPOK3D_CREDENTIAL_RECORD_VERSION;
  printerId: string;
  label: string;
}

interface Bespok3dEnrollmentCredentialRecord extends Bespok3dCredentialRecordBase {
  sshHostKeySha256: string;
}

export interface Bespok3dPreparedCredentialRecord extends Bespok3dEnrollmentCredentialRecord {
  status: 'prepared';
}

export interface Bespok3dEnrolledCredentialRecord
  extends Bespok3dEnrollmentCredentialRecord, Bespok3dCredentials {
  status: 'enrolled';
  daemonVersion: string;
  jinniVersion: string;
}

export interface Bespok3dPairingCredentialRecord
  extends Bespok3dCredentialRecordBase, Bespok3dCredentials {
  status: 'pending';
  daemonVersion: string;
}

export interface Bespok3dPairedCredentialRecord
  extends Omit<Bespok3dPairingCredentialRecord, 'status'> {
  status: 'paired';
  printerUuid: string;
}

export type Bespok3dAuthorizedCredentialRecord =
  | Bespok3dEnrolledCredentialRecord
  | Bespok3dPairedCredentialRecord;

export type Bespok3dCredentialRecord =
  | Bespok3dPreparedCredentialRecord
  | Bespok3dPairingCredentialRecord
  | Bespok3dAuthorizedCredentialRecord;

export function hasBespok3dAccess(
  record: Bespok3dCredentialRecord | null,
): record is Bespok3dAuthorizedCredentialRecord {
  return record?.status === 'enrolled' || record?.status === 'paired';
}

const IDENTITY = /^helix-[a-f0-9-]{36}$/;
const TOKEN = /^[a-f0-9]{64}$/;
const SSH_FINGERPRINT = /^SHA256:[A-Za-z0-9+/]{43}$/;
const CERTIFICATE_FINGERPRINT = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/;
const PRINTER_ID = /^[A-Za-z0-9._-]{1,128}$/;

export function bespok3dCredentialStorageKey(printerId: string): string {
  if (!PRINTER_ID.test(printerId)) throw new Error('Printer identity is invalid.');
  return `helix.bespok3d.${printerId}`;
}

export function createPreparedBespok3dCredentialRecord(
  printerId: string,
  sshHostKeySha256: string,
  label: string,
  credentials: Bespok3dPreparedEnrollment,
): Bespok3dPreparedCredentialRecord {
  const normalized = normalizeBespok3dCredentialRecord({
    version: BESPOK3D_CREDENTIAL_RECORD_VERSION,
    status: 'prepared',
    printerId,
    sshHostKeySha256,
    label,
    ...credentials,
  });
  if (normalized?.status !== 'prepared') throw new Error('Prepared Bespok3d credentials are invalid.');
  return normalized;
}

export function createEnrolledBespok3dCredentialRecord(
  prepared: Bespok3dPreparedCredentialRecord,
  result: Bespok3dU1EnrollmentResult,
): Bespok3dEnrolledCredentialRecord {
  const normalized = normalizeBespok3dCredentialRecord({
    ...prepared,
    status: 'enrolled',
    certificatePem: result.certificatePem,
    certificateSha256: result.certificateSha256,
    daemonVersion: result.daemonVersion,
    jinniVersion: result.jinniVersion,
  });
  if (normalized?.status !== 'enrolled') throw new Error('Enrolled Bespok3d credentials are invalid.');
  return normalized;
}

export function normalizeBespok3dCredentialRecord(
  raw: unknown,
): Bespok3dCredentialRecord | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.version !== BESPOK3D_CREDENTIAL_RECORD_VERSION) return null;
  if (typeof record.printerId !== 'string' || !PRINTER_ID.test(record.printerId)) return null;
  if (typeof record.identity !== 'string' || !IDENTITY.test(record.identity)) return null;
  if (typeof record.token !== 'string' || !TOKEN.test(record.token)) return null;
  if (
    typeof record.label !== 'string'
    || !record.label.trim()
    || record.label.length > 64
    || [...record.label].some((character) => /[\u0000-\u001f\u007f]/.test(character))
  ) return null;

  const base: Bespok3dCredentialRecordBase = {
    version: BESPOK3D_CREDENTIAL_RECORD_VERSION,
    printerId: record.printerId,
    identity: record.identity,
    token: record.token,
    label: record.label,
  };
  const sshHostKeySha256 = typeof record.sshHostKeySha256 === 'string'
    && SSH_FINGERPRINT.test(record.sshHostKeySha256) ? record.sshHostKeySha256 : null;
  if (record.status === 'prepared') {
    return sshHostKeySha256 ? { ...base, status: 'prepared', sshHostKeySha256 } : null;
  }

  if (
    typeof record.certificatePem !== 'string'
    || !record.certificatePem.includes('-----BEGIN CERTIFICATE-----')
    || typeof record.certificateSha256 !== 'string'
    || !CERTIFICATE_FINGERPRINT.test(record.certificateSha256)
    || typeof record.daemonVersion !== 'string'
    || !record.daemonVersion.trim()
  ) return null;
  const access = {
    ...base,
    certificatePem: record.certificatePem,
    certificateSha256: record.certificateSha256,
    daemonVersion: record.daemonVersion,
  };
  if (record.status === 'pending') return { ...access, status: 'pending' };
  if (record.status === 'paired' && typeof record.printerUuid === 'string' && record.printerUuid.trim()) {
    return { ...access, status: 'paired', printerUuid: record.printerUuid };
  }
  if (record.status === 'enrolled' && sshHostKeySha256
    && typeof record.jinniVersion === 'string' && record.jinniVersion.trim()) {
    return { ...access, status: 'enrolled', sshHostKeySha256, jinniVersion: record.jinniVersion };
  }
  return null;
}
