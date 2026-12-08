import { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  WORKSPACE_ID,
  BOOTSTRAPPED_ADMIN_EMAIL,
  FIREBASE_PROJECT_ID,
  FIRESTORE_DATABASE_ID,
  inviteKeyFromEmail,
  OperationType,
  handleFirestoreError,
} from '../firebase';
import {
  AppDatabase,
  CompanySettings,
  Customer,
  PrintAuditLog,
  Product,
  ProjectDocumentSuite,
  Quotation,
  TeamInvite,
  UserProfile,
} from '../types';
import {
  extractPhotosFromDocumentSuite,
  extractPhotosFromQuotation,
} from './firestorePhotos';
import { sanitizeCompanyPhone, sanitizeCompletionTerms } from './storage';

export function toValidDocId(raw: string, fallbackPrefix = 'doc'): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_\-]/g, '_')
    .slice(0, 120);
  return cleaned || `${fallbackPrefix}_${Date.now().toString(36)}`;
}

// Recursively strips undefined keys so Firestore never rejects payloads
function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return value;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function clampStr(value: unknown, maxLen: number, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  return String(value).slice(0, maxLen);
}

function safeNum(value: unknown, fallback = 0): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// Per-document write serialization queue so rapid auto-save + manual Save never race
// two concurrent setDoc() calls on the same new document (which would fail serverCreatedAt immutability)
const docWriteQueues = new Map<string, Promise<void>>();

function enqueueDocWrite<T>(key: string, task: () => Promise<T>): Promise<T> {
  const prev = docWriteQueues.get(key) || Promise.resolve();
  const next = prev.catch(() => {}).then(task);
  const tail = next.then(
    () => undefined,
    () => undefined
  );
  docWriteQueues.set(key, tail);
  tail.finally(() => {
    if (docWriteQueues.get(key) === tail) {
      docWriteQueues.delete(key);
    }
  });
  return next;
}

function deriveInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'U';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

export function isBootstrappedAdminEmail(email?: string | null): boolean {
  return (email || '').trim().toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
}

export interface EnsureProfileResult {
  approved: boolean;
  isAdmin: boolean;
  profile: UserProfile;
}

export async function ensureUserProfileAndApproval(
  firebaseUser: User,
  preferredName?: string
): Promise<EnsureProfileResult> {
  const uid = firebaseUser.uid;
  const email = (firebaseUser.email || '').trim().toLowerCase();
  // Ensure Firestore receives a fresh JWT reflecting email_verified=true right after verification
  if (firebaseUser.emailVerified && typeof firebaseUser.getIdToken === 'function') {
    await firebaseUser.getIdToken(true).catch(() => {});
  }
  const displayName = (
    preferredName ||
    firebaseUser.displayName ||
    email.split('@')[0] ||
    'Team Member'
  )
    .trim()
    .slice(0, 120);

  const isBootAdmin = isBootstrappedAdminEmail(email);

  // 1. Ensure bootstrapped admin marker exists
  if (isBootAdmin) {
    const adminPath = `admins/${uid}`;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', uid));
      if (!adminSnap.exists()) {
        await setDoc(doc(db, 'admins', uid), {
          uid,
          email,
          createdAt: serverTimestamp(),
        });
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, adminPath);
    }
  }

  // 2. Check existing directory entry and any admin pre-approval invite
  let dirData: Record<string, any> | null = null;
  const dirPath = `teamDirectory/${uid}`;
  try {
    const dirSnap = await getDoc(doc(db, 'teamDirectory', uid));
    if (dirSnap.exists()) {
      dirData = dirSnap.data();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, dirPath);
  }

  let inviteData: Record<string, any> | null = null;
  if (!isBootAdmin && email) {
    const inviteKey = inviteKeyFromEmail(email);
    const invitePath = `teamInvites/${inviteKey}`;
    try {
      const inviteSnap = await getDoc(doc(db, 'teamInvites', inviteKey));
      if (inviteSnap.exists()) {
        inviteData = inviteSnap.data();
      }
    } catch {
      // No invite found or not yet invited — safe to continue as pending
      inviteData = null;
    }
  }

  const invitedApproved = Boolean(inviteData?.approved === true);
  const resolvedName = clampStr(
    dirData?.name || inviteData?.name || displayName,
    120,
    'Team Member'
  );
  const resolvedRole = clampStr(
    dirData?.role || inviteData?.role || (isBootAdmin ? 'Managing Director' : 'Project Estimator'),
    100,
    'Project Estimator'
  );
  const resolvedPrefix = clampStr(
    dirData?.quotePrefix || inviteData?.quotePrefix || (isBootAdmin ? 'AD' : deriveInitials(resolvedName)),
    20
  );
  const resolvedInitials = clampStr(
    dirData?.avatarInitials || deriveInitials(resolvedName),
    8,
    'U'
  );
  // Verify actual /admins/{uid} marker so client isAdmin always matches Firestore Rules isAdmin()
  let hasAdminDoc = isBootAdmin;
  if (!isBootAdmin && dirData?.isAdmin === true) {
    try {
      const admSnap = await getDoc(doc(db, 'admins', uid));
      hasAdminDoc = admSnap.exists();
    } catch {
      hasAdminDoc = false;
    }
  }
  const resolvedIsAdmin = isBootAdmin || hasAdminDoc;
  const resolvedApproved = resolvedIsAdmin || Boolean(dirData?.approved === true) || invitedApproved;

  // 3. Create or activate teamDirectory entry
  if (!dirData) {
    try {
      await setDoc(doc(db, 'teamDirectory', uid), {
        uid,
        workspaceId: WORKSPACE_ID,
        name: resolvedName,
        role: resolvedRole,
        avatarInitials: resolvedInitials,
        quotePrefix: resolvedPrefix,
        approved: resolvedApproved,
        isAdmin: resolvedIsAdmin,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, dirPath);
    }
  } else if (!dirData.approved && resolvedApproved) {
    try {
      await updateDoc(doc(db, 'teamDirectory', uid), {
        approved: true,
        name: resolvedName,
        role: resolvedRole,
        quotePrefix: resolvedPrefix,
        avatarInitials: resolvedInitials,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, dirPath);
    }
  }

  // 4. Upsert private PII profile in /users/{uid}
  const userPath = `users/${uid}`;
  try {
    const userSnap = await getDoc(doc(db, 'users', uid));
    const nowIso = new Date().toISOString();
    if (!userSnap.exists()) {
      await setDoc(doc(db, 'users', uid), {
        uid,
        email: clampStr(email, 254),
        phone: '',
        name: resolvedName,
        role: resolvedRole,
        quotePrefix: resolvedPrefix,
        lastLogin: nowIso,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'users', uid), {
        name: resolvedName,
        role: resolvedRole,
        quotePrefix: resolvedPrefix,
        lastLogin: nowIso,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }

  return {
    approved: resolvedApproved,
    isAdmin: resolvedIsAdmin,
    profile: {
      id: uid,
      uid,
      name: resolvedName,
      email,
      role: resolvedRole,
      avatarInitials: resolvedInitials,
      quotePrefix: resolvedPrefix,
      isAdmin: resolvedIsAdmin,
      approved: resolvedApproved,
      lastLogin: new Date().toISOString(),
    },
  };
}

function buildSettingsPayload(
  settings: CompanySettings,
  counters: { nextQuote: number; nextCustomer: number; nextContract: number }
) {
  return stripUndefined({
    workspaceId: WORKSPACE_ID,
    name: clampStr(settings.name || 'Touch of Wood Decoration Works LLC', 200),
    logoText: clampStr(settings.logoText || 'TOW', 60),
    logoUrl: clampStr(settings.logoUrl || '/touch_of_wood_logo.jpg', 100000),
    phone: clampStr(sanitizeCompanyPhone(settings.phone), 60),
    email: clampStr(settings.email || 'tow@touchofwood.ae', 254),
    address: clampStr(settings.address || 'Musaffah ICAD, Abu Dhabi, UAE', 400),
    trn: clampStr(settings.trn || '', 60),
    website: clampStr(settings.website || '', 200),
    tax: Math.min(100, Math.max(0, Number(settings.tax) || 0)),
    currency: clampStr(settings.currency || 'AED', 16),
    quotePrefix: clampStr(settings.quotePrefix || 'QT', 24),
    overheadPct: Math.min(500, Math.max(0, Number(settings.overheadPct) || 0)),
    markupPct: Math.min(500, Math.max(0, Number(settings.markupPct) || 0)),
    completionTerms: clampStr(sanitizeCompletionTerms(settings.completionTerms), 2000),
    paymentTerms: clampStr(settings.paymentTerms || '', 3000),
    defaultNotes: clampStr(settings.defaultNotes || '', 6000),
    defaultTerms: clampStr(settings.defaultTerms || '', 10000),
    authorizedSignatoryName: clampStr(settings.authorizedSignatoryName || 'Adel', 120),
    authorizedSignatoryTitle: clampStr(settings.authorizedSignatoryTitle || 'Managing Director', 120),
    bankDetails: settings.bankDetails || null,
    emailAlerts: null,
    contractDefaults: settings.contractDefaults || null,
    uaePublicHolidays: Array.isArray(settings.uaePublicHolidays)
      ? settings.uaePublicHolidays.slice(0, 100)
      : null,
    nextQuote: Math.max(1, Number(counters.nextQuote) || 1),
    nextCustomer: Math.max(1, Number(counters.nextCustomer) || 1),
    nextContract: Math.max(1, Number(counters.nextContract) || 1),
    updatedAt: serverTimestamp(),
  });
}

export async function saveCompanySettingsToCloud(
  settings: CompanySettings,
  counters: { nextQuote: number; nextCustomer: number; nextContract: number }
): Promise<void> {
  const path = 'settings/company';
  try {
    await setDoc(doc(db, 'settings', 'company'), buildSettingsPayload(settings, counters));
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function incrementCloudCounter(
  field: 'nextQuote' | 'nextCustomer' | 'nextContract',
  nextValue: number
): Promise<void> {
  const path = 'settings/company';
  try {
    await updateDoc(doc(db, 'settings', 'company'), {
      [field]: Math.max(1, Math.floor(nextValue)),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function saveCustomerToCloud(
  customer: Customer,
  ownerUid: string,
  isNew: boolean
): Promise<void> {
  const docId = `cust_${Math.max(1, Math.floor(customer.id))}`;
  const path = `customers/${docId}`;
  try {
    const ref = doc(db, 'customers', docId);
    const existsSnap = isNew ? null : await getDoc(ref);
    if (!existsSnap || !existsSnap.exists()) {
      await setDoc(
        ref,
        stripUndefined({
          id: Math.max(1, Math.floor(customer.id)),
          workspaceId: WORKSPACE_ID,
          ownerUid,
          name: clampStr(customer.name, 200, 'Customer'),
          customerType: customer.customerType === 'company' ? 'company' : 'individual',
          contactPerson: clampStr(customer.contactPerson || '', 150),
          email: clampStr(customer.email || '', 254),
          phone: clampStr(customer.phone || '', 60),
          address: clampStr(customer.address || '', 500),
          trn: clampStr(customer.trn || '', 60),
          emiratesId: clampStr(customer.emiratesId || '', 60),
          notes: clampStr(customer.notes || '', 2000),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      await updateDoc(
        ref,
        stripUndefined({
          name: clampStr(customer.name, 200, 'Customer'),
          customerType: customer.customerType === 'company' ? 'company' : 'individual',
          contactPerson: clampStr(customer.contactPerson || '', 150),
          email: clampStr(customer.email || '', 254),
          phone: clampStr(customer.phone || '', 60),
          address: clampStr(customer.address || '', 500),
          trn: clampStr(customer.trn || '', 60),
          emiratesId: clampStr(customer.emiratesId || '', 60),
          notes: clampStr(customer.notes || '', 2000),
          updatedAt: serverTimestamp(),
        })
      );
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteCustomerFromCloud(customerId: number): Promise<void> {
  const docId = `cust_${Math.max(1, Math.floor(customerId))}`;
  const path = `customers/${docId}`;
  try {
    await deleteDoc(doc(db, 'customers', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveProductToCloud(
  product: Product,
  ownerUid: string,
  isNew: boolean
): Promise<void> {
  const docId = toValidDocId(product.id, 'p');
  const path = `products/${docId}`;
  try {
    const ref = doc(db, 'products', docId);
    const existsSnap = isNew ? null : await getDoc(ref);
    if (!existsSnap || !existsSnap.exists()) {
      await setDoc(
        ref,
        stripUndefined({
          id: docId,
          workspaceId: WORKSPACE_ID,
          ownerUid,
          code: clampStr(product.code || '', 80),
          desc: clampStr(product.desc || 'Item', 500, 'Item'),
          category: clampStr(product.category || 'General', 120),
          unit: clampStr(product.unit || 'pcs', 40, 'pcs'),
          price: Math.max(0, Number(product.price) || 0),
          tax: Math.min(100, Math.max(0, Number(product.tax) || 0)),
          notes: clampStr(product.notes || '', 1000),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    } else {
      await updateDoc(
        ref,
        stripUndefined({
          code: clampStr(product.code || '', 80),
          desc: clampStr(product.desc || 'Item', 500, 'Item'),
          category: clampStr(product.category || 'General', 120),
          unit: clampStr(product.unit || 'pcs', 40, 'pcs'),
          price: Math.max(0, Number(product.price) || 0),
          tax: Math.min(100, Math.max(0, Number(product.tax) || 0)),
          notes: clampStr(product.notes || '', 1000),
          updatedAt: serverTimestamp(),
        })
      );
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteProductFromCloud(productId: string): Promise<void> {
  const docId = toValidDocId(productId, 'p');
  const path = `products/${docId}`;
  try {
    await deleteDoc(doc(db, 'products', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function batchReplaceProductsInCloud(
  nextProducts: Product[],
  existingProductIds: string[],
  ownerUid: string,
  mode: 'replace' | 'merge'
): Promise<void> {
  try {
    const operations: Array<() => Promise<void>> = [];
    if (mode === 'replace') {
      const nextIdSet = new Set(nextProducts.map((p) => toValidDocId(p.id, 'p')));
      for (const oldId of existingProductIds) {
        if (!nextIdSet.has(oldId)) {
          operations.push(() => deleteProductFromCloud(oldId));
        }
      }
    }
    for (const prod of nextProducts) {
      operations.push(() => saveProductToCloud(prod, ownerUid, false));
    }
    // Execute in small parallel chunks to avoid bursting
    for (let i = 0; i < operations.length; i += 10) {
      await Promise.all(operations.slice(i, i + 10).map((fn) => fn()));
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'products');
  }
}

async function resolveTokenEmail(fallbackEmail: string): Promise<string> {
  try {
    const tokenRes = await auth.currentUser?.getIdTokenResult();
    if (typeof tokenRes?.claims?.email === 'string' && tokenRes.claims.email.trim()) {
      return tokenRes.claims.email.trim();
    }
  } catch {
    // Fallback below
  }
  return (auth.currentUser?.email || fallbackEmail || '').trim();
}

function isPermissionDeniedError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error || '');
  const code = (error as { code?: string } | null)?.code || '';
  return (
    code.toLowerCase().includes('permission') || raw.toLowerCase().includes('permission')
  );
}

function stripInlineDataUri(url: unknown, maxLen = 500): string {
  const s = clampStr(url || '', maxLen);
  return s.startsWith('data:') ? '' : s;
}

function sanitizeScopesForFirestore(scopes: Quotation['scopes']): Quotation['scopes'] {
  return (Array.isArray(scopes) ? scopes : []).slice(0, 150).map((scope) => ({
    ...scope,
    photoUrl: stripInlineDataUri(scope?.photoUrl, 500),
    photoCaption: clampStr(scope?.photoCaption || '', 300),
  }));
}

function validateQuotationPayloadLocally(
  payload: Record<string, unknown>,
  quoteId: string,
  expectedUid: string
): string[] {
  const fails: string[] = [];
  const idRe = /^[a-zA-Z0-9_-]+$/;
  const keys = Object.keys(payload);
  const reqKeys = [
    'id', 'workspaceId', 'ownerUid', 'quoteNo', 'customerId', 'currency', 'scopes',
    'subtotal', 'vatPct', 'vatAmount', 'total', 'status', 'updatedAt', 'serverUpdatedAt',
  ];
  const allowedKeys = new Set([
    ...reqKeys,
    'ownerEmail', 'customerName', 'customerPhone', 'customerContactPerson',
    'project', 'address', 'date', 'validUntil', 'salesPerson', 'notes',
    'paymentTerms', 'completionTerms', 'terms', 'templatePhotoUrl', 'templatePhotoCaption',
    'createdAt', 'serverCreatedAt',
  ]);
  for (const k of reqKeys) {
    if (!(k in payload)) fails.push(`missing:${k}`);
  }
  for (const k of keys) {
    if (!allowedKeys.has(k)) fails.push(`extra:${k}`);
  }
  if (payload.id !== quoteId || !idRe.test(String(payload.id || ''))) fails.push('bad:id');
  if (payload.workspaceId !== WORKSPACE_ID) fails.push('bad:workspaceId');
  if (payload.ownerUid !== expectedUid || !idRe.test(String(payload.ownerUid || ''))) {
    fails.push('bad:ownerUid');
  }
  if (typeof payload.customerId !== 'number' || !Number.isFinite(payload.customerId)) {
    fails.push('bad:customerId');
  }
  const checkReqStr = (field: string, minLen: number, maxLen: number) => {
    const v = payload[field];
    if (typeof v !== 'string' || v.length < minLen || v.length > maxLen) {
      fails.push(`bad:${field}`);
    }
  };
  const checkOptStr = (field: string, maxLen: number) => {
    if (!(field in payload) || payload[field] === undefined || payload[field] === null) return;
    const v = payload[field];
    if (typeof v !== 'string' || v.length > maxLen) {
      fails.push(`bad:${field}`);
    }
  };
  checkReqStr('quoteNo', 1, 80);
  checkReqStr('currency', 1, 16);
  checkReqStr('updatedAt', 1, 64);
  checkOptStr('ownerEmail', 254);
  checkOptStr('customerName', 200);
  checkOptStr('customerPhone', 60);
  checkOptStr('customerContactPerson', 150);
  checkOptStr('project', 300);
  checkOptStr('address', 500);
  checkOptStr('date', 32);
  checkOptStr('validUntil', 32);
  checkOptStr('salesPerson', 120);
  checkOptStr('notes', 10000);
  checkOptStr('paymentTerms', 5000);
  checkOptStr('completionTerms', 3000);
  checkOptStr('terms', 12000);
  checkOptStr('templatePhotoUrl', 1000);
  checkOptStr('templatePhotoCaption', 300);
  checkOptStr('createdAt', 64);

  if (!Array.isArray(payload.scopes) || payload.scopes.length > 150) {
    fails.push('bad:scopes');
  } else if (
    payload.scopes.length > 0 &&
    (typeof payload.scopes[0] !== 'object' ||
      payload.scopes[0] === null ||
      Array.isArray(payload.scopes[0]))
  ) {
    fails.push('bad:scopes0');
  }
  for (const numField of ['subtotal', 'vatPct', 'vatAmount', 'total'] as const) {
    if (typeof payload[numField] !== 'number' || !Number.isFinite(payload[numField] as number)) {
      fails.push(`bad:${numField}`);
    }
  }
  if (typeof payload.vatPct === 'number' && (payload.vatPct < 0 || payload.vatPct > 100)) {
    fails.push('bad:vatPctRange');
  }
  if (!['Draft', 'Sent', 'Approved', 'Rejected'].includes(String(payload.status))) {
    fails.push('bad:status');
  }
  return fails;
}

function buildChangedOnlyUpdate(
  existingData: Record<string, any> | undefined,
  fullUpdate: Record<string, unknown>
): Record<string, unknown> {
  if (!existingData) return fullUpdate;
  const changed: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(fullUpdate)) {
    if (key === 'updatedAt' || key === 'serverUpdatedAt') {
      changed[key] = val;
      continue;
    }
    const prev = existingData[key];
    const same =
      prev === val ||
      (typeof prev === 'object' &&
        typeof val === 'object' &&
        prev !== null &&
        val !== null &&
        JSON.stringify(prev) === JSON.stringify(val));
    if (!same) {
      changed[key] = val;
    }
  }
  return changed;
}

async function buildPermissionDiagnostic(
  error: unknown,
  resolvedUid: string,
  ownerEmailSent: string,
  debugPayload?: Record<string, unknown>,
  quoteIdForCheck?: string,
  existingData?: Record<string, any>,
  meta?: { isAdmin?: boolean; attemptMode?: string }
): Promise<string | undefined> {
  if (!isPermissionDeniedError(error)) return undefined;
  const parts: string[] = [];
  if (meta?.attemptMode) {
    parts.push(`try=${meta.attemptMode}`);
  }
  if (meta?.isAdmin !== undefined) {
    parts.push(`adm=${meta.isAdmin ? 1 : 0}`);
  }
  let tokenVerified: unknown = undefined;
  let tokenEmail = '';
  try {
    const tokenRes = await auth.currentUser?.getIdTokenResult();
    tokenVerified = tokenRes?.claims?.email_verified;
    tokenEmail = typeof tokenRes?.claims?.email === 'string' ? tokenRes.claims.email : '';
    parts.push(`tokVer=${String(tokenVerified)}`);
    if (!tokenEmail) {
      parts.push('tokEmail=MISSING');
    } else if (tokenEmail !== ownerEmailSent) {
      parts.push(`emailCaseDiff=${tokenEmail.toLowerCase() === ownerEmailSent.toLowerCase()}`);
    }
  } catch {
    parts.push('tokErr');
  }
  let dirApproved: boolean | null = null;
  try {
    const dirSnap = await getDoc(doc(db, 'teamDirectory', resolvedUid));
    if (!dirSnap.exists()) {
      parts.push('dir=MISSING');
    } else {
      const d = dirSnap.data();
      dirApproved = Boolean(d?.approved);
      parts.push(`dirApp=${dirApproved}`);
    }
  } catch {
    parts.push('dirReadErr');
  }

  if (existingData) {
    const ownerMatch = existingData.ownerUid === resolvedUid;
    parts.push(`own=${ownerMatch ? 1 : 0}`);
    const sc = existingData.serverCreatedAt;
    const scTag = !sc
      ? 'NONE'
      : typeof sc === 'object' && typeof sc.toMillis === 'function'
        ? 'TS'
        : typeof sc;
    parts.push(`sc=${scTag}`);
  }

  if (debugPayload) {
    const fieldSummary: Record<string, string> = {};
    for (const [k, v] of Object.entries(debugPayload)) {
      if (Array.isArray(v)) {
        fieldSummary[k] = `array(${v.length})`;
      } else if (typeof v === 'string') {
        fieldSummary[k] = `string(${v.length})`;
      } else if (v === null) {
        fieldSummary[k] = 'null';
      } else if (typeof v === 'object') {
        fieldSummary[k] = (v as { constructor?: { name?: string } }).constructor?.name || 'object';
      } else {
        fieldSummary[k] = `${typeof v}(${String(v)})`;
      }
    }
    const mergedForCheck = existingData
      ? { ...existingData, ...debugPayload }
      : debugPayload;
    const localFails = quoteIdForCheck
      ? validateQuotationPayloadLocally(mergedForCheck, quoteIdForCheck, resolvedUid)
      : [];
    if (localFails.length > 0) {
      parts.push(`fail=${localFails.slice(0, 3).join('|')}`);
    } else if (quoteIdForCheck) {
      parts.push('payloadOk');
    }
    const diffKeys = existingData
      ? Object.keys(buildChangedOnlyUpdate(existingData, debugPayload))
      : Object.keys(debugPayload);
    if (existingData && diffKeys.length > 0) {
      parts.push(`diff=${diffKeys.slice(0, 4).join(',')}`);
    }
    console.error('[DocuSuit Firestore Permission Diagnostic]', {
      projectId: FIREBASE_PROJECT_ID,
      databaseId: FIRESTORE_DATABASE_ID,
      authUid: auth.currentUser?.uid,
      authEmail: auth.currentUser?.email,
      authEmailVerified: auth.currentUser?.emailVerified,
      tokenEmail,
      tokenVerified,
      dirApproved,
      isAdmin: meta?.isAdmin,
      attemptMode: meta?.attemptMode,
      existingOwnerUid: existingData?.ownerUid,
      existingKeys: existingData ? Object.keys(existingData) : undefined,
      diffKeys,
      localFails,
      payloadKeys: Object.keys(debugPayload),
      fieldSummary,
    });
  }

  return parts.join(', ');
}

export async function saveQuotationToCloud(
  quote: Quotation,
  currentUid: string,
  currentEmail: string,
  isAdmin: boolean
): Promise<void> {
  const docId = toValidDocId(quote.id, 'q');
  const path = `quotations/${docId}`;
  const resolvedUid = auth.currentUser?.uid || currentUid;
  const resolvedEmail = await resolveTokenEmail(currentEmail);

  return enqueueDocWrite(path, async () => {
    const detached = await extractPhotosFromQuotation(quote, resolvedUid);
    const nowIso = new Date().toISOString();
    let opType: OperationType = OperationType.GET;
    let lastAttemptedPayload: Record<string, unknown> | undefined;
    let lastExistingData: Record<string, any> | undefined;
    let lastAttemptMode = 'init';

    try {
      const ref = doc(db, 'quotations', docId);
      const snap = await getDocFromServer(ref).catch(() => getDoc(ref));

      const safeScopes = sanitizeScopesForFirestore(detached.scopes);
      const safeTemplatePhotoUrl = stripInlineDataUri(detached.templatePhotoUrl, 500);

      const buildUpdatePayload = (
        existingData: Record<string, any>,
        legacyCompat = false
      ): Record<string, unknown> => {
        const nextQuoteNo = clampStr(
          (detached.quoteNo || '').trim() || existingData?.quoteNo || 'QT-2026-00001',
          80
        );
        const updatePayload: Record<string, unknown> = {
          customerId: Math.max(1, Math.floor(safeNum(detached.customerId, 1))),
          project: clampStr(detached.project || '', 300),
          address: clampStr(detached.address || '', 500),
          date: clampStr(detached.date || '', 32),
          validUntil: clampStr(detached.validUntil || '', 32),
          currency: clampStr((detached.currency || 'AED').trim() || 'AED', 16),
          notes: clampStr(detached.notes || '', 10000),
          paymentTerms: clampStr(detached.paymentTerms || '', 5000),
          completionTerms: clampStr(sanitizeCompletionTerms(detached.completionTerms), 3000),
          terms: clampStr(detached.terms || '', 12000),
          templatePhotoUrl: safeTemplatePhotoUrl,
          templatePhotoCaption: clampStr(detached.templatePhotoCaption || '', 300),
          scopes: safeScopes,
          subtotal: safeNum(detached.subtotal, 0),
          vatPct: Math.min(100, Math.max(0, safeNum(detached.vatPct, 0))),
          vatAmount: safeNum(detached.vatAmount, 0),
          total: safeNum(detached.total, 0),
          status: ['Draft', 'Sent', 'Approved', 'Rejected'].includes(detached.status)
            ? detached.status
            : 'Draft',
          updatedAt: nowIso,
          serverUpdatedAt: serverTimestamp(),
        };

        if (!legacyCompat) {
          updatePayload.customerName = clampStr(detached.customerName || '', 200);
          updatePayload.customerPhone = clampStr(detached.customerPhone || '', 60);
          updatePayload.customerContactPerson = clampStr(
            detached.customerContactPerson || '',
            150
          );
          if (nextQuoteNo !== existingData?.quoteNo) {
            updatePayload.quoteNo = nextQuoteNo;
          }
          // Only Admin can override salesPerson after creation, and only when it actually changed
          const nextSalesPerson = clampStr(
            (detached.salesPerson || '').trim() || existingData?.salesPerson || 'Team Member',
            120
          );
          if (isAdmin && nextSalesPerson !== existingData?.salesPerson) {
            updatePayload.salesPerson = nextSalesPerson;
          }
        }
        return updatePayload;
      };

      const buildFullMergedUpdateDoc = (
        existingData: Record<string, any>,
        fullUpd: Record<string, unknown>
      ): Record<string, unknown> => {
        const merged: Record<string, unknown> = {
          id: existingData.id || docId,
          workspaceId: existingData.workspaceId || WORKSPACE_ID,
          ownerUid: existingData.ownerUid || resolvedUid,
          quoteNo:
            (fullUpd.quoteNo as string | undefined) ||
            existingData.quoteNo ||
            clampStr((detached.quoteNo || '').trim() || 'QT-2026-00001', 80),
          ...fullUpd,
        };
        if ('ownerEmail' in existingData) merged.ownerEmail = existingData.ownerEmail;
        if ('salesPerson' in existingData && !('salesPerson' in fullUpd)) {
          merged.salesPerson = existingData.salesPerson;
        }
        if ('createdAt' in existingData) merged.createdAt = existingData.createdAt;
        if ('serverCreatedAt' in existingData) {
          merged.serverCreatedAt = existingData.serverCreatedAt;
        }
        return stripUndefined(merged);
      };

      const runUpdateWithFallbacks = async (existingData: Record<string, any>) => {
        opType = OperationType.UPDATE;
        lastExistingData = existingData;
        if (!isAdmin && existingData?.ownerUid && existingData.ownerUid !== resolvedUid) {
          throw new Error(
            'This quotation belongs to another team member (View-Only). Use "Duplicate as My Quote" to edit your own copy.'
          );
        }
        const fullUpd = stripUndefined(buildUpdatePayload(existingData, false));
        const minimalFullUpd = buildChangedOnlyUpdate(existingData, fullUpd);
        lastAttemptMode = 'upd';
        lastAttemptedPayload = minimalFullUpd;
        try {
          await updateDoc(ref, minimalFullUpd);
        } catch (updateErr) {
          if (isPermissionDeniedError(updateErr)) {
            // Fallback 1: Full-document setDoc (preserves every immutable field verbatim)
            // protects against any partial-updateDoc rules merge edge case
            const mergedDoc = buildFullMergedUpdateDoc(existingData, fullUpd);
            lastAttemptMode = 'set';
            lastAttemptedPayload = mergedDoc;
            try {
              await setDoc(ref, mergedDoc);
            } catch (setFallbackErr) {
              if (isPermissionDeniedError(setFallbackErr)) {
                const legacyUpd = buildChangedOnlyUpdate(
                  existingData,
                  stripUndefined(buildUpdatePayload(existingData, true))
                );
                lastAttemptMode = 'leg';
                lastAttemptedPayload = legacyUpd;
                await updateDoc(ref, legacyUpd);
              } else {
                throw setFallbackErr;
              }
            }
          } else {
            throw updateErr;
          }
        }
      };

      const buildCreatePayload = (legacyCompat = false): Record<string, unknown> => {
        const safeEmail = clampStr(resolvedEmail, 254);
        const base: Record<string, unknown> = {
          id: docId,
          workspaceId: WORKSPACE_ID,
          ownerUid: resolvedUid,
          ownerEmail: safeEmail,
          quoteNo: clampStr((detached.quoteNo || '').trim() || 'QT-2026-00001', 80),
          customerId: Math.max(1, Math.floor(safeNum(detached.customerId, 1))),
          project: clampStr(detached.project || '', 300),
          address: clampStr(detached.address || '', 500),
          date: clampStr(detached.date || '', 32),
          validUntil: clampStr(detached.validUntil || '', 32),
          salesPerson: clampStr((detached.salesPerson || '').trim() || 'Team Member', 120),
          currency: clampStr((detached.currency || 'AED').trim() || 'AED', 16),
          notes: clampStr(detached.notes || '', 10000),
          paymentTerms: clampStr(detached.paymentTerms || '', 5000),
          completionTerms: clampStr(sanitizeCompletionTerms(detached.completionTerms), 3000),
          terms: clampStr(detached.terms || '', 12000),
          templatePhotoUrl: safeTemplatePhotoUrl,
          templatePhotoCaption: clampStr(detached.templatePhotoCaption || '', 300),
          scopes: safeScopes,
          subtotal: safeNum(detached.subtotal, 0),
          vatPct: Math.min(100, Math.max(0, safeNum(detached.vatPct, 0))),
          vatAmount: safeNum(detached.vatAmount, 0),
          total: safeNum(detached.total, 0),
          status: ['Draft', 'Sent', 'Approved', 'Rejected'].includes(detached.status)
            ? detached.status
            : 'Draft',
          createdAt: clampStr(detached.createdAt || nowIso, 64),
          updatedAt: nowIso,
          serverCreatedAt: serverTimestamp(),
          serverUpdatedAt: serverTimestamp(),
        };
        if (!legacyCompat) {
          base.customerName = clampStr(detached.customerName || '', 200);
          base.customerPhone = clampStr(detached.customerPhone || '', 60);
          base.customerContactPerson = clampStr(detached.customerContactPerson || '', 150);
        }
        return stripUndefined(base);
      };

      if (!snap.exists()) {
        opType = OperationType.CREATE;
        lastAttemptMode = 'crt';
        const createPayload = buildCreatePayload(false);
        lastAttemptedPayload = createPayload;
        try {
          await setDoc(ref, createPayload);
        } catch (createErr) {
          // If the doc already existed on the server (e.g. from another tab), switch cleanly to updateDoc
          const checkSnap = await getDocFromServer(ref)
            .catch(() => getDoc(ref))
            .catch(() => null);
          if (checkSnap && checkSnap.exists()) {
            await runUpdateWithFallbacks(checkSnap.data());
          } else if (isPermissionDeniedError(createErr)) {
            // Automatic fallback if an older live Firestore ruleset omits denormalized customer* fields
            const legacyPayload = buildCreatePayload(true);
            lastAttemptMode = 'crtLeg';
            lastAttemptedPayload = legacyPayload;
            await setDoc(ref, legacyPayload);
          } else {
            throw createErr;
          }
        }
      } else {
        await runUpdateWithFallbacks(snap.data());
      }
    } catch (error) {
      const diag = await buildPermissionDiagnostic(
        error,
        resolvedUid,
        resolvedEmail,
        lastAttemptedPayload,
        docId,
        lastExistingData,
        { isAdmin, attemptMode: lastAttemptMode }
      );
      handleFirestoreError(error, opType, path, diag);
    }
  });
}

export async function deleteQuotationFromCloud(quoteId: string): Promise<void> {
  const docId = toValidDocId(quoteId, 'q');
  const path = `quotations/${docId}`;
  try {
    await deleteDoc(doc(db, 'quotations', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveDocumentSuiteToCloud(
  suite: ProjectDocumentSuite,
  currentUid: string,
  currentEmail: string,
  isAdmin: boolean
): Promise<void> {
  const docId = toValidDocId(suite.id, 'suite');
  const path = `documentSuites/${docId}`;
  const resolvedUid = auth.currentUser?.uid || currentUid;
  const resolvedEmail = await resolveTokenEmail(currentEmail);

  return enqueueDocWrite(path, async () => {
    const detached = await extractPhotosFromDocumentSuite(suite, resolvedUid);
    const nowIso = new Date().toISOString();
    let opType: OperationType = OperationType.GET;
    let lastAttemptedPayload: Record<string, unknown> | undefined;
    let lastExistingData: Record<string, any> | undefined;

    try {
      const ref = doc(db, 'documentSuites', docId);
      const snap = await getDocFromServer(ref).catch(() => getDoc(ref));

      const buildUpdatePayload = (existingData: Record<string, any>): Record<string, unknown> => {
        const existingTerms = existingData?.contract?.terms || {};
        const lockedTermKeys = [
          'clientSuppliedMarkupPct',
          'additionalRevisionFee',
          'extraSampleSessionFee',
          'extraCustomSampleFee',
          'sampleSiteDeliveryFee',
          'postAcceptanceCalloutFee',
          'abortedSiteVisitFee',
          'factoryStorageDailyFee',
          'factoryStorageFreeDays',
          'voScopeCeiling',
          'warrantyYears',
          'cancellationFeePct',
          'liabilityCapPct',
        ] as const;

        const nextTerms: Record<string, unknown> = {
          ...(detached.contract?.terms || {}),
        };
        if (!isAdmin) {
          for (const key of lockedTermKeys) {
            if (existingTerms[key] !== undefined) {
              nextTerms[key] = existingTerms[key];
            } else {
              delete nextTerms[key];
            }
          }
        }

        const nextContract = isAdmin
          ? detached.contract
          : {
              ...detached.contract,
              contractNo: clampStr(
                detached.contract.contractNo || existingData?.contract?.contractNo || '',
                80
              ),
              terms: nextTerms,
            };

        const updatePayload: Record<string, unknown> = {
          linkedQuotationId: detached.linkedQuotationId
            ? clampStr(detached.linkedQuotationId, 128)
            : null,
          linkedQuotationIds: Array.isArray(detached.linkedQuotationIds)
            ? detached.linkedQuotationIds.slice(0, 50)
            : [],
          projectTitle: clampStr(detached.projectTitle || '', 300),
          updatedAt: nowIso,
          contract: nextContract,
          sampleConfirmations: (detached.sampleConfirmations || []).slice(0, 50),
          variationOrders: (detached.variationOrders || []).slice(0, 100),
          finishCertificates: (detached.finishCertificates || []).slice(0, 50),
          progressionReports: (detached.progressionReports || []).slice(0, 100),
          serverUpdatedAt: serverTimestamp(),
        };

        const nextCreatedBy = clampStr(
          (detached.createdBy || '').trim() || existingData?.createdBy || 'Team Member',
          120
        );
        if (isAdmin && nextCreatedBy !== existingData?.createdBy) {
          updatePayload.createdBy = nextCreatedBy;
        }
        return updatePayload;
      };

      const runSuiteUpdate = async (existingData: Record<string, any>) => {
        opType = OperationType.UPDATE;
        lastExistingData = existingData;
        if (!isAdmin && existingData?.ownerUid && existingData.ownerUid !== resolvedUid) {
          throw new Error(
            'This Document Suite belongs to another team member (View-Only). Use "Duplicate as My Contract" to edit your own copy.'
          );
        }
        const fullUpd = stripUndefined(buildUpdatePayload(existingData));
        const upd = buildChangedOnlyUpdate(existingData, fullUpd);
        lastAttemptedPayload = upd;
        try {
          await updateDoc(ref, upd);
        } catch (updateErr) {
          if (isPermissionDeniedError(updateErr)) {
            const mergedSuite: Record<string, unknown> = {
              id: existingData.id || docId,
              workspaceId: existingData.workspaceId || WORKSPACE_ID,
              ownerUid: existingData.ownerUid || resolvedUid,
              ...fullUpd,
            };
            if ('ownerEmail' in existingData) mergedSuite.ownerEmail = existingData.ownerEmail;
            if ('createdBy' in existingData && !('createdBy' in fullUpd)) {
              mergedSuite.createdBy = existingData.createdBy;
            }
            if ('createdAt' in existingData) mergedSuite.createdAt = existingData.createdAt;
            if ('serverCreatedAt' in existingData) {
              mergedSuite.serverCreatedAt = existingData.serverCreatedAt;
            }
            const cleanMerged = stripUndefined(mergedSuite);
            lastAttemptedPayload = cleanMerged;
            await setDoc(ref, cleanMerged);
          } else {
            throw updateErr;
          }
        }
      };

      if (!snap.exists()) {
        opType = OperationType.CREATE;
        const safeEmail = clampStr(resolvedEmail, 254);
        const createPayload = stripUndefined({
          id: docId,
          workspaceId: WORKSPACE_ID,
          ownerUid: resolvedUid,
          ownerEmail: safeEmail,
          linkedQuotationId: detached.linkedQuotationId
            ? clampStr(detached.linkedQuotationId, 128)
            : null,
          linkedQuotationIds: Array.isArray(detached.linkedQuotationIds)
            ? detached.linkedQuotationIds.slice(0, 50)
            : [],
          projectTitle: clampStr(detached.projectTitle || '', 300),
          createdBy: clampStr((detached.createdBy || '').trim() || 'Team Member', 120),
          createdAt: clampStr(detached.createdAt || nowIso, 64),
          updatedAt: nowIso,
          contract: detached.contract,
          sampleConfirmations: (detached.sampleConfirmations || []).slice(0, 50),
          variationOrders: (detached.variationOrders || []).slice(0, 100),
          finishCertificates: (detached.finishCertificates || []).slice(0, 50),
          progressionReports: (detached.progressionReports || []).slice(0, 100),
          serverCreatedAt: serverTimestamp(),
          serverUpdatedAt: serverTimestamp(),
        });
        lastAttemptedPayload = createPayload;
        try {
          await setDoc(ref, createPayload);
        } catch (createErr) {
          const checkSnap = await getDocFromServer(ref)
            .catch(() => getDoc(ref))
            .catch(() => null);
          if (checkSnap && checkSnap.exists()) {
            await runSuiteUpdate(checkSnap.data());
          } else {
            throw createErr;
          }
        }
      } else {
        await runSuiteUpdate(snap.data());
      }
    } catch (error) {
      const diag = await buildPermissionDiagnostic(
        error,
        resolvedUid,
        resolvedEmail,
        lastAttemptedPayload,
        undefined,
        lastExistingData,
        { isAdmin }
      );
      handleFirestoreError(error, opType, path, diag);
    }
  });
}

export async function deleteDocumentSuiteFromCloud(suiteId: string): Promise<void> {
  const docId = toValidDocId(suiteId, 'suite');
  const path = `documentSuites/${docId}`;
  try {
    await deleteDoc(doc(db, 'documentSuites', docId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveUserDraftToCloud(
  uid: string,
  draft: Quotation | null
): Promise<void> {
  const path = `userDrafts/${uid}`;
  try {
    const cleanDraft = draft ? await extractPhotosFromQuotation(draft, uid) : null;
    await setDoc(
      doc(db, 'userDrafts', uid),
      stripUndefined({
        ownerUid: uid,
        draft: cleanDraft,
        updatedAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function savePrintLogToCloud(
  log: PrintAuditLog,
  ownerUid: string
): Promise<void> {
  const docId = toValidDocId(log.id, 'log');
  const path = `printLogs/${docId}`;
  try {
    await setDoc(
      doc(db, 'printLogs', docId),
      stripUndefined({
        id: docId,
        workspaceId: WORKSPACE_ID,
        ownerUid,
        timestamp: clampStr(log.timestamp || new Date().toISOString(), 64),
        quoteNo: clampStr(log.quoteNo || 'QT', 80),
        customerName: clampStr(log.customerName || '', 200),
        project: clampStr(log.project || '', 300),
        totalAmount: Number(log.totalAmount) || 0,
        currency: clampStr(log.currency || 'AED', 16),
        printedByUserId: clampStr(log.printedByUserId || ownerUid, 128),
        printedByUserName: clampStr(log.printedByUserName || 'Team Member', 120),
        printedByUserEmail: clampStr(log.printedByUserEmail || 'user@touchofwood.ae', 254),
        actionType: log.actionType === 'pdf_download' ? 'pdf_download' : 'print',
        emailNotificationSent: Boolean(log.emailNotificationSent),
        emailNotificationError: log.emailNotificationError
          ? clampStr(log.emailNotificationError, 500)
          : null,
        createdAt: serverTimestamp(),
      })
    );
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveTeamInviteToCloud(invite: Omit<TeamInvite, 'id'>): Promise<void> {
  const cleanEmail = invite.email.trim().toLowerCase();
  const inviteId = inviteKeyFromEmail(cleanEmail);
  const path = `teamInvites/${inviteId}`;
  try {
    const ref = doc(db, 'teamInvites', inviteId);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        email: clampStr(cleanEmail, 254),
        name: clampStr(invite.name || cleanEmail.split('@')[0], 120),
        role: clampStr(invite.role || 'Project Estimator', 100),
        quotePrefix: clampStr(invite.quotePrefix || deriveInitials(invite.name || cleanEmail), 20),
        approved: Boolean(invite.approved),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        email: clampStr(cleanEmail, 254),
        name: clampStr(invite.name || cleanEmail.split('@')[0], 120),
        role: clampStr(invite.role || 'Project Estimator', 100),
        quotePrefix: clampStr(invite.quotePrefix || deriveInitials(invite.name || cleanEmail), 20),
        approved: Boolean(invite.approved),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteTeamInviteFromCloud(inviteId: string): Promise<void> {
  const path = `teamInvites/${inviteId}`;
  try {
    await deleteDoc(doc(db, 'teamInvites', inviteId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function updateTeamMemberInCloud(
  uid: string,
  patch: {
    name?: string;
    role?: string;
    quotePrefix?: string;
    avatarInitials?: string;
    approved?: boolean;
    isAdmin?: boolean;
  }
): Promise<void> {
  const path = `teamDirectory/${uid}`;
  try {
    const payload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (patch.name !== undefined) payload.name = clampStr(patch.name, 120, 'Team Member');
    if (patch.role !== undefined) payload.role = clampStr(patch.role, 100, 'Project Estimator');
    if (patch.quotePrefix !== undefined) payload.quotePrefix = clampStr(patch.quotePrefix, 20);
    if (patch.avatarInitials !== undefined) payload.avatarInitials = clampStr(patch.avatarInitials, 8);
    if (patch.approved !== undefined) payload.approved = Boolean(patch.approved);
    if (patch.isAdmin !== undefined) payload.isAdmin = Boolean(patch.isAdmin);
    await updateDoc(doc(db, 'teamDirectory', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteTeamMemberFromCloud(uid: string): Promise<void> {
  const path = `teamDirectory/${uid}`;
  try {
    await deleteDoc(doc(db, 'teamDirectory', uid));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function provisionAdminCreatedTeamMember(params: {
  uid: string;
  email: string;
  name: string;
  role: string;
  quotePrefix: string;
}): Promise<void> {
  const cleanName = clampStr(params.name.trim(), 120, 'Team Member');
  const cleanRole = clampStr(params.role.trim(), 100, 'Project Estimator');
  const cleanEmail = clampStr(params.email.trim().toLowerCase(), 254);
  const initials = clampStr(deriveInitials(cleanName), 8, 'U');
  const cleanPrefix = clampStr(
    (params.quotePrefix || initials).toUpperCase().replace(/[^A-Z0-9_-]/g, ''),
    20,
    initials
  );

  const dirPath = `teamDirectory/${params.uid}`;
  try {
    await setDoc(doc(db, 'teamDirectory', params.uid), {
      uid: params.uid,
      workspaceId: WORKSPACE_ID,
      name: cleanName,
      role: cleanRole,
      avatarInitials: initials,
      quotePrefix: cleanPrefix,
      approved: true,
      isAdmin: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, dirPath);
  }

  const userPath = `users/${params.uid}`;
  try {
    await setDoc(doc(db, 'users', params.uid), {
      uid: params.uid,
      email: cleanEmail,
      phone: '',
      name: cleanName,
      role: cleanRole,
      quotePrefix: cleanPrefix,
      lastLogin: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, userPath);
  }
}

// One-time bootstrap migration for Admin when Cloud Firestore is brand new
export async function seedInitialCloudDataIfEmpty(
  adminUid: string,
  adminEmail: string,
  localDb: AppDatabase
): Promise<boolean> {
  const settingsRef = doc(db, 'settings', 'company');
  try {
    const snap = await getDoc(settingsRef);
    if (snap.exists()) {
      return false;
    }

    // 1. Write Company Settings & Counters
    await saveCompanySettingsToCloud(localDb.settings, {
      nextQuote: Math.max(1, localDb.nextQuote || 1),
      nextCustomer: Math.max(1, localDb.nextCustomer || 1),
      nextContract: Math.max(1, localDb.nextContract || 1),
    });

    // 2. Batch write Customers
    const customers = localDb.customers || [];
    for (let i = 0; i < customers.length; i += 200) {
      const batch = writeBatch(db);
      customers.slice(i, i + 200).forEach((c) => {
        const docId = `cust_${Math.max(1, Math.floor(c.id))}`;
        batch.set(
          doc(db, 'customers', docId),
          stripUndefined({
            id: Math.max(1, Math.floor(c.id)),
            workspaceId: WORKSPACE_ID,
            ownerUid: adminUid,
            name: clampStr(c.name, 200, 'Customer'),
            email: clampStr(c.email || '', 254),
            phone: clampStr(c.phone || '', 60),
            address: clampStr(c.address || '', 500),
            trn: clampStr(c.trn || '', 60),
            emiratesId: clampStr(c.emiratesId || '', 60),
            notes: clampStr(c.notes || '', 2000),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      });
      await batch.commit();
    }

    // 3. Batch write Material & Product Library
    const products = localDb.library || [];
    for (let i = 0; i < products.length; i += 200) {
      const batch = writeBatch(db);
      products.slice(i, i + 200).forEach((p) => {
        const docId = toValidDocId(p.id, 'p');
        batch.set(
          doc(db, 'products', docId),
          stripUndefined({
            id: docId,
            workspaceId: WORKSPACE_ID,
            ownerUid: adminUid,
            code: clampStr(p.code || '', 80),
            desc: clampStr(p.desc || 'Item', 500, 'Item'),
            category: clampStr(p.category || 'General', 120),
            unit: clampStr(p.unit || 'pcs', 40, 'pcs'),
            price: Math.max(0, Number(p.price) || 0),
            tax: Math.min(100, Math.max(0, Number(p.tax) || 0)),
            notes: clampStr(p.notes || '', 1000),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      });
      await batch.commit();
    }

    // 4. Migrate existing Quotations (extracting any photos into /photos/{photoId})
    for (const q of localDb.quotes || []) {
      await saveQuotationToCloud(q, adminUid, adminEmail, true);
    }

    // 5. Migrate existing Document Suites (extracting any photos into /photos/{photoId})
    for (const s of localDb.documentSuites || []) {
      await saveDocumentSuiteToCloud(s, adminUid, adminEmail, true);
    }

    return true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'settings/company');
  }
}
