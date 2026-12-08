import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { db, WORKSPACE_ID, OperationType, handleFirestoreError } from '../firebase';
import { ProjectDocumentSuite, Quotation } from '../types';

export const PHOTO_REF_PREFIX = 'photo://';
export type PhotoLookup = Map<string, string> | Record<string, string>;
const MAX_PHOTO_DATA_URL_LENGTH = 390_000;

// Fast deterministic hash so uploading the same photo twice reuses the same /photos/{photoId}
function hashString(str: string): string {
  let h1 = 0xdeadbeef ^ str.length;
  let h2 = 0x41c6ce57 ^ str.length;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const combined = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return combined.toString(36);
}

// Re-compresses a dataUrl if it exceeds the 390 KB safety budget (well below Firestore's 1 MB & rule 900 KB caps)
async function ensureWithinPhotoLimit(dataUrl: string): Promise<string> {
  if (dataUrl.length <= MAX_PHOTO_DATA_URL_LENGTH) return dataUrl;
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(dataUrl.slice(0, MAX_PHOTO_DATA_URL_LENGTH));
    img.onload = () => {
      const renderAt = (maxDim: number, q: number): string => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, width);
        canvas.height = Math.max(1, height);
        const ctx = canvas.getContext('2d');
        if (!ctx) return dataUrl.slice(0, MAX_PHOTO_DATA_URL_LENGTH);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', q);
      };

      let compressed = renderAt(900, 0.65);
      if (compressed.length > MAX_PHOTO_DATA_URL_LENGTH) {
        compressed = renderAt(680, 0.52);
      }
      if (compressed.length > MAX_PHOTO_DATA_URL_LENGTH) {
        compressed = renderAt(500, 0.42);
      }
      resolve(
        compressed.length <= MAX_PHOTO_DATA_URL_LENGTH
          ? compressed
          : compressed.slice(0, MAX_PHOTO_DATA_URL_LENGTH)
      );
    };
    img.src = dataUrl;
  });
}

// Local memory cache to avoid redundant uploads of already-persisted photos
const uploadedPhotoIdByDataHash = new Map<string, string>();
const localPhotoDataById = new Map<string, string>();
const inFlightPhotoUploads = new Map<string, Promise<string>>();

export function registerCachedPhoto(photoId: string, dataUrl: string): void {
  localPhotoDataById.set(photoId, dataUrl);
  uploadedPhotoIdByDataHash.set(hashString(dataUrl), photoId);
}

export async function uploadPhotoIfNeeded(
  url: string | undefined | null,
  ownerUid: string,
  fileName?: string
): Promise<string> {
  if (!url) return '';
  if (url.startsWith(PHOTO_REF_PREFIX)) return url;
  if (!url.startsWith('data:image/')) {
    return url.slice(0, 480);
  }

  const safeDataUrl = await ensureWithinPhotoLimit(url);
  const hash = hashString(safeDataUrl);
  const cachedId = uploadedPhotoIdByDataHash.get(hash);
  if (cachedId) {
    return `${PHOTO_REF_PREFIX}${cachedId}`;
  }

  const photoId = `ph_${hash}_${safeDataUrl.length.toString(36)}`;
  const existingPromise = inFlightPhotoUploads.get(photoId);
  if (existingPromise) {
    return existingPromise;
  }

  const path = `photos/${photoId}`;
  const uploadTask = (async (): Promise<string> => {
    try {
      const photoRef = doc(db, 'photos', photoId);
      const existing = await getDoc(photoRef);
      if (existing.exists()) {
        registerCachedPhoto(photoId, safeDataUrl);
        return `${PHOTO_REF_PREFIX}${photoId}`;
      }

      await setDoc(photoRef, {
        id: photoId,
        workspaceId: WORKSPACE_ID,
        ownerUid,
        dataUrl: safeDataUrl,
        fileName: (fileName || 'photo.jpg').slice(0, 240),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      registerCachedPhoto(photoId, safeDataUrl);
      return `${PHOTO_REF_PREFIX}${photoId}`;
    } catch (error) {
      // If another device/tab created the exact same deterministic photoId concurrently, reuse it
      try {
        const retrySnap = await getDoc(doc(db, 'photos', photoId));
        if (retrySnap.exists()) {
          registerCachedPhoto(photoId, safeDataUrl);
          return `${PHOTO_REF_PREFIX}${photoId}`;
        }
      } catch {
        // Ignore retry check error and report original failure
      }
      handleFirestoreError(error, OperationType.CREATE, path);
    } finally {
      inFlightPhotoUploads.delete(photoId);
    }
  })();

  inFlightPhotoUploads.set(photoId, uploadTask);
  return uploadTask;
}

export function resolvePhotoUrl(
  url: string | undefined | null,
  photoMap?: PhotoLookup | null
): string {
  if (!url) return '';
  if (!url.startsWith(PHOTO_REF_PREFIX)) return url;
  const photoId = url.slice(PHOTO_REF_PREFIX.length);
  const fromMap =
    photoMap instanceof Map
      ? photoMap.get(photoId)
      : photoMap && typeof photoMap === 'object'
        ? photoMap[photoId]
        : undefined;
  return fromMap || localPhotoDataById.get(photoId) || '';
}

export async function extractPhotosFromQuotation(
  quote: Quotation,
  ownerUid: string
): Promise<Quotation> {
  const templatePhotoUrl = await uploadPhotoIfNeeded(
    quote.templatePhotoUrl,
    ownerUid,
    quote.templatePhotoCaption || 'quotation-reference.jpg'
  );

  const scopes = await Promise.all(
    (quote.scopes || []).map(async (scope) => {
      const photoUrl = await uploadPhotoIfNeeded(
        scope.photoUrl,
        ownerUid,
        scope.photoCaption || `${scope.name || 'scope'}.jpg`
      );
      return {
        ...scope,
        photoUrl,
      };
    })
  );

  return {
    ...quote,
    templatePhotoUrl,
    scopes,
  };
}

export function hydrateQuotationPhotos(
  quote: Quotation,
  photoMap?: PhotoLookup | null
): Quotation {
  return {
    ...quote,
    templatePhotoUrl: resolvePhotoUrl(quote.templatePhotoUrl, photoMap),
    scopes: (quote.scopes || []).map((scope) => ({
      ...scope,
      photoUrl: resolvePhotoUrl(scope.photoUrl, photoMap),
    })),
  };
}

export async function extractPhotosFromDocumentSuite(
  suite: ProjectDocumentSuite,
  ownerUid: string
): Promise<ProjectDocumentSuite> {
  const sampleConfirmations = await Promise.all(
    (suite.sampleConfirmations || []).map(async (sc) => ({
      ...sc,
      rows: await Promise.all(
        (sc.rows || []).map(async (row) => ({
          ...row,
          photoUrl: await uploadPhotoIfNeeded(row.photoUrl, ownerUid, row.photoFileName),
        }))
      ),
    }))
  );

  const finishCertificates = await Promise.all(
    (suite.finishCertificates || []).map(async (fc) => ({
      ...fc,
      snagItems: await Promise.all(
        (fc.snagItems || []).map(async (snag) => ({
          ...snag,
          photoUrl: await uploadPhotoIfNeeded(snag.photoUrl, ownerUid, snag.photoFileName),
        }))
      ),
      completionPhotos: await Promise.all(
        (fc.completionPhotos || []).map(async (p) => ({
          ...p,
          photoUrl: await uploadPhotoIfNeeded(p.photoUrl, ownerUid, p.fileName || p.caption),
        }))
      ),
    }))
  );

  const progressionReports = await Promise.all(
    (suite.progressionReports || []).map(async (pr) => ({
      ...pr,
      rows: await Promise.all(
        (pr.rows || []).map(async (row) => ({
          ...row,
          photoUrl: await uploadPhotoIfNeeded(row.photoUrl, ownerUid, row.photoFileName),
        }))
      ),
      progressPhotos: await Promise.all(
        (pr.progressPhotos || []).map(async (p) => ({
          ...p,
          photoUrl: await uploadPhotoIfNeeded(p.photoUrl, ownerUid, p.fileName || p.caption),
        }))
      ),
    }))
  );

  return {
    ...suite,
    sampleConfirmations,
    finishCertificates,
    progressionReports,
  };
}

export function hydrateDocumentSuitePhotos(
  suite: ProjectDocumentSuite,
  photoMap?: PhotoLookup | null
): ProjectDocumentSuite {
  return {
    ...suite,
    sampleConfirmations: (suite.sampleConfirmations || []).map((sc) => ({
      ...sc,
      rows: (sc.rows || []).map((row) => ({
        ...row,
        photoUrl: resolvePhotoUrl(row.photoUrl, photoMap),
      })),
    })),
    finishCertificates: (suite.finishCertificates || []).map((fc) => ({
      ...fc,
      snagItems: (fc.snagItems || []).map((snag) => ({
        ...snag,
        photoUrl: resolvePhotoUrl(snag.photoUrl, photoMap),
      })),
      completionPhotos: (fc.completionPhotos || []).map((p) => ({
        ...p,
        photoUrl: resolvePhotoUrl(p.photoUrl, photoMap),
      })),
    })),
    progressionReports: (suite.progressionReports || []).map((pr) => ({
      ...pr,
      rows: (pr.rows || []).map((row) => ({
        ...row,
        photoUrl: resolvePhotoUrl(row.photoUrl, photoMap),
      })),
      progressPhotos: (pr.progressPhotos || []).map((p) => ({
        ...p,
        photoUrl: resolvePhotoUrl(p.photoUrl, photoMap),
      })),
    })),
  };
}
