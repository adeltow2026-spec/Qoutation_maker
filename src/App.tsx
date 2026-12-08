import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore';
import {
  auth,
  db as firestoreDb,
  WORKSPACE_ID,
  OperationType,
  handleFirestoreError,
  createStaffAuthAccount,
  sendStaffPasswordReset,
} from './firebase';
import {
  AppDatabase,
  Quotation,
  Customer,
  Product,
  CompanySettings,
  UserProfile,
  PrintAuditLog,
  ProjectDocumentSuite,
  TeamInvite,
} from './types';
import {
  exportDatabaseBackup,
  sanitizeCompletionTerms,
  sanitizeCompanyPhone,
  sanitizePaymentTerms,
  sanitizeStandardTerms,
} from './utils/storage';
import {
  generateQuoteNumber,
  createBlankScope,
  calculateQuotationTotals,
} from './utils/formatters';
import {
  createDocumentSuiteFromQuotation,
  canEditLockedContractTerms,
  getLinkedQuotationIds,
} from './utils/documentSuite';
import {
  hydrateQuotationPhotos,
  hydrateDocumentSuitePhotos,
  registerCachedPhoto,
} from './utils/firestorePhotos';
import {
  ensureUserProfileAndApproval,
  seedInitialCloudDataIfEmpty,
  saveCompanySettingsToCloud,
  incrementCloudCounter,
  saveCustomerToCloud,
  deleteCustomerFromCloud,
  saveProductToCloud,
  deleteProductFromCloud,
  batchReplaceProductsInCloud,
  saveQuotationToCloud,
  deleteQuotationFromCloud,
  saveDocumentSuiteToCloud,
  deleteDocumentSuiteFromCloud,
  saveUserDraftToCloud,
  savePrintLogToCloud,
  saveTeamInviteToCloud,
  deleteTeamInviteFromCloud,
  updateTeamMemberInCloud,
  deleteTeamMemberFromCloud,
  provisionAdminCreatedTeamMember,
  isBootstrappedAdminEmail,
} from './utils/firestoreService';
import { Sidebar, PageId } from './components/Sidebar';
import { Header } from './components/Header';
import { ToastContainer, ToastMessage } from './components/Toast';
import { CustomerModal } from './components/CustomerModal';
import { ProductModal } from './components/ProductModal';
import { UserModal } from './components/UserModal';
import { LoginScreen } from './components/LoginScreen';
import { GoogleDriveSyncModal } from './components/GoogleDriveSyncModal';
import { PrintPreviewModal } from './components/PrintPreviewModal';
import {
  DocumentSuitePrintModal,
  PrintableSuiteTarget,
} from './components/DocumentSuitePrintModal';
import { ConfirmModal } from './components/ConfirmModal';
import { DashboardView } from './views/DashboardView';
import { QuotationEditorView } from './views/QuotationEditorView';
import { QuotationsListView } from './views/QuotationsListView';
import { DocumentSuiteView } from './views/DocumentSuiteView';
import { CustomersView } from './views/CustomersView';
import { ProductsView } from './views/ProductsView';
import { ReportsView } from './views/ReportsView';
import { SettingsView } from './views/SettingsView';
import { INITIAL_DATABASE } from './data/seedData';
import { Loader2 } from 'lucide-react';

export default function App() {
  // Firebase Authentication & Workspace Approval state
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [selfDirectoryDoc, setSelfDirectoryDoc] = useState<UserProfile | null>(null);

  // Cloud Firestore real-time state
  const [settings, setSettings] = useState<CompanySettings>(INITIAL_DATABASE.settings);
  const [counters, setCounters] = useState({
    nextQuote: INITIAL_DATABASE.nextQuote,
    nextCustomer: INITIAL_DATABASE.nextCustomer,
    nextContract: INITIAL_DATABASE.nextContract,
  });
  const [teamUsers, setTeamUsers] = useState<UserProfile[]>([]);
  const [adminUserEmails, setAdminUserEmails] = useState<Record<string, string>>({});
  const [teamInvites, setTeamInvites] = useState<TeamInvite[]>([]);
  const [customers, setCustomers] = useState<Customer[]>(INITIAL_DATABASE.customers);
  const [products, setProducts] = useState<Product[]>(INITIAL_DATABASE.library);
  const [rawQuotes, setRawQuotes] = useState<Quotation[]>([]);
  const [rawSuites, setRawSuites] = useState<ProjectDocumentSuite[]>([]);
  const [photoMap, setPhotoMap] = useState<Record<string, string>>({});
  const [rawDraft, setRawDraft] = useState<Quotation | null>(null);
  const [printLogs, setPrintLogs] = useState<PrintAuditLog[]>([]);
  const [cloudHydrated, setCloudHydrated] = useState(false);

  // Navigation & UI state
  const [currentPage, setCurrentPage] = useState<PageId>('new');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(() => {
    if (typeof window !== 'undefined') {
      return window.innerWidth >= 1024;
    }
    return true;
  });

  // Modals state
  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [customerToEdit, setCustomerToEdit] = useState<Customer | null>(null);
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [productToEdit, setProductToEdit] = useState<Product | null>(null);
  const [driveModalOpen, setDriveModalOpen] = useState(false);
  const [userModalOpen, setUserModalOpen] = useState(false);

  const [confirmModal, setConfirmModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    confirmVariant?: 'danger' | 'primary' | 'warning';
    onConfirm: () => void;
  }>({
    isOpen: false,
    title: '',
    message: '',
    onConfirm: () => {},
  });

  // Print & Document Suite preview state
  const [printingQuote, setPrintingQuote] = useState<Quotation | null>(null);
  const [initialActiveSuiteId, setInitialActiveSuiteId] = useState<string | null>(null);
  const [printingSuite, setPrintingSuite] = useState<{
    suite: ProjectDocumentSuite;
    target: PrintableSuiteTarget;
  } | null>(null);

  const addToast = useCallback(
    (type: ToastMessage['type'], title: string, message?: string) => {
      const newToast: ToastMessage = {
        id: 'toast_' + Math.random().toString(36).substring(2, 9),
        type,
        title,
        message,
      };
      setToasts((prev) => [...prev, newToast]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== newToast.id));
      }, 3200);
    },
    []
  );

  const dismissToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const [authVerificationTick, setAuthVerificationTick] = useState(0);

  const formatCloudErrorMessage = useCallback((err: unknown, fallback: string): string => {
    try {
      const raw = err instanceof Error ? err.message : String(err || '');
      if (raw.startsWith('{')) {
        const parsed = JSON.parse(raw);
        if (parsed?.error) {
          const msg = String(parsed.error);
          if (msg.toLowerCase().includes('permission')) {
            const op = parsed.operationType ? `${parsed.operationType} ` : '';
            const ver =
              parsed.authInfo?.emailVerified === false ? ' [email not verified in token]' : '';
            const diag = parsed.diagnostic ? ` [${parsed.diagnostic}]` : '';
            return `${fallback} (Permission denied on ${op}${parsed.path || 'cloud record'}${ver}${diag})`;
          }
          return `${fallback} (${msg.slice(0, 110)})`;
        }
      }
      if (raw.toLowerCase().includes('permission')) {
        return `${fallback} (Permission denied — try signing out and back in)`;
      }
    } catch {
      // Fallback below
    }
    return fallback;
  }, []);

  // Listen to Firebase Auth state
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      editorInitializedRef.current = false;
      setOptimisticSuites({});
      if (!user) {
        setSelfDirectoryDoc(null);
        setCloudHydrated(false);
        setRawDraft(null);
        setRawQuotes([]);
        setRawSuites([]);
      }
    });
    return () => unsub();
  }, []);

  // Ensure /teamDirectory/{uid}, /users/{uid}, and /admins/{uid} exist & listen live to own approval status
  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified) {
      setSelfDirectoryDoc(null);
      return;
    }

    let cancelled = false;
    let unsubSelf: (() => void) | null = null;
    setProfileLoading(true);

    (async () => {
      try {
        const res = await ensureUserProfileAndApproval(firebaseUser);
        if (cancelled) return;
        setSelfDirectoryDoc(res.profile);

        // Live listener on own teamDirectory doc so Admin approval unlocks the app automatically!
        unsubSelf = onSnapshot(
          doc(firestoreDb, 'teamDirectory', firebaseUser.uid),
          (snap) => {
            if (!snap.exists()) return;
            const data = snap.data();
            setSelfDirectoryDoc({
              id: firebaseUser.uid,
              uid: firebaseUser.uid,
              name: data.name || firebaseUser.displayName || 'Team Member',
              email: firebaseUser.email || '',
              role: data.role || 'Project Estimator',
              avatarInitials: data.avatarInitials || 'U',
              quotePrefix: data.quotePrefix || '',
              approved: Boolean(data.approved),
              isAdmin:
                Boolean(data.isAdmin) || isBootstrappedAdminEmail(firebaseUser.email),
            });
          },
          (err) => {
            handleFirestoreError(err, OperationType.GET, `teamDirectory/${firebaseUser.uid}`);
          }
        );
      } catch (err) {
        console.error('Profile bootstrap failed:', err);
      } finally {
        if (!cancelled) setProfileLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (unsubSelf) unsubSelf();
    };
  }, [firebaseUser?.uid, firebaseUser?.emailVerified, authVerificationTick]);

  const isAdmin = Boolean(
    firebaseUser?.emailVerified &&
      (selfDirectoryDoc?.isAdmin || isBootstrappedAdminEmail(firebaseUser?.email))
  );
  const isApproved = Boolean(
    firebaseUser?.emailVerified && (isAdmin || selfDirectoryDoc?.approved === true)
  );

  const currentUser: UserProfile = useMemo(() => {
    if (selfDirectoryDoc) return selfDirectoryDoc;
    return {
      id: firebaseUser?.uid || 'guest',
      uid: firebaseUser?.uid,
      name: firebaseUser?.displayName || firebaseUser?.email?.split('@')[0] || 'Team Member',
      email: firebaseUser?.email || '',
      role: isAdmin ? 'Managing Director' : 'Project Estimator',
      avatarInitials: 'AD',
      quotePrefix: isAdmin ? 'AD' : 'QT',
      isAdmin,
      approved: isApproved,
    };
  }, [selfDirectoryDoc, firebaseUser, isAdmin, isApproved]);

  // Attach Real-Time Cloud Firestore Listeners once user is verified & approved
  const seededRef = useRef(false);

  useEffect(() => {
    if (!firebaseUser || !firebaseUser.emailVerified || !isApproved) {
      return;
    }

    let cancelled = false;
    const unsubs: Array<() => void> = [];

    const startListeners = async () => {
      // One-time cloud bootstrap for Admin if Firestore workspace is empty
      if (isAdmin && !seededRef.current) {
        seededRef.current = true;
        try {
          const didSeed = await seedInitialCloudDataIfEmpty(
            firebaseUser.uid,
            firebaseUser.email || '',
            INITIAL_DATABASE
          );
          if (didSeed && !cancelled) {
            addToast(
              'success',
              'Cloud Database Initialized',
              'Your company catalog, customers, and documents are now synced in Cloud Firestore.'
            );
          }
        } catch (err) {
          console.error('Cloud seed check failed:', err);
        }
      }

      if (cancelled) return;

      // 1. Company Settings & Counters (settings/company)
      unsubs.push(
        onSnapshot(
          doc(firestoreDb, 'settings', 'company'),
          (snap) => {
            if (snap.exists()) {
              const data = snap.data();
              setSettings({
                ...INITIAL_DATABASE.settings,
                ...data,
                phone: sanitizeCompanyPhone(data.phone),
                completionTerms: sanitizeCompletionTerms(data.completionTerms),
                paymentTerms: sanitizePaymentTerms(data.paymentTerms),
                defaultTerms: sanitizeStandardTerms(data.defaultTerms),
              } as CompanySettings);
              setCounters({
                nextQuote: Math.max(1, Number(data.nextQuote) || 1),
                nextCustomer: Math.max(1, Number(data.nextCustomer) || 1),
                nextContract: Math.max(1, Number(data.nextContract) || 1),
              });
            }
            setCloudHydrated(true);
          },
          (err) => handleFirestoreError(err, OperationType.GET, 'settings/company')
        )
      );

      // 2. Team Directory
      unsubs.push(
        onSnapshot(
          query(
            collection(firestoreDb, 'teamDirectory'),
            where('workspaceId', '==', WORKSPACE_ID)
          ),
          (snap) => {
            const list: UserProfile[] = snap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                uid: d.id,
                name: data.name || 'Team Member',
                email: d.id === firebaseUser.uid ? firebaseUser.email || '' : '',
                role: data.role || 'Project Estimator',
                avatarInitials: data.avatarInitials || 'U',
                quotePrefix: data.quotePrefix || '',
                approved: Boolean(data.approved),
                isAdmin: Boolean(data.isAdmin),
              };
            });
            setTeamUsers(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'teamDirectory')
        )
      );

      // 3. Pre-Approved Team Invites & Staff Emails (Admin only)
      if (isAdmin) {
        unsubs.push(
          onSnapshot(
            collection(firestoreDb, 'teamInvites'),
            (snap) => {
              const list: TeamInvite[] = snap.docs.map((d) => {
                const data = d.data();
                return {
                  id: d.id,
                  email: data.email || '',
                  name: data.name || '',
                  role: data.role || 'Project Estimator',
                  quotePrefix: data.quotePrefix || '',
                  approved: Boolean(data.approved),
                };
              });
              setTeamInvites(list);
            },
            (err) => handleFirestoreError(err, OperationType.LIST, 'teamInvites')
          )
        );

        unsubs.push(
          onSnapshot(
            collection(firestoreDb, 'users'),
            (snap) => {
              const map: Record<string, string> = {};
              snap.docs.forEach((d) => {
                const data = d.data();
                if (typeof data.email === 'string') {
                  map[d.id] = data.email;
                }
              });
              setAdminUserEmails(map);
            },
            (err) => handleFirestoreError(err, OperationType.LIST, 'users')
          )
        );
      }

      // 4. Customers Directory
      unsubs.push(
        onSnapshot(
          query(
            collection(firestoreDb, 'customers'),
            where('workspaceId', '==', WORKSPACE_ID)
          ),
          (snap) => {
            const list: Customer[] = snap.docs
              .map((d) => {
                const data = d.data();
                return {
                  id: Number(data.id) || 1,
                  name: data.name || '',
                  customerType: (data.customerType === 'company' ? 'company' : 'individual') as
                    | 'individual'
                    | 'company',
                  contactPerson: data.contactPerson || '',
                  email: data.email || '',
                  phone: data.phone || '',
                  address: data.address || '',
                  trn: data.trn || '',
                  emiratesId: data.emiratesId || '',
                  notes: data.notes || '',
                  ownerUid: data.ownerUid,
                };
              })
              .sort((a, b) => a.id - b.id);
            setCustomers(list.length > 0 ? list : INITIAL_DATABASE.customers);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'customers')
        )
      );

      // 5. Online Material & Product Library
      unsubs.push(
        onSnapshot(
          query(
            collection(firestoreDb, 'products'),
            where('workspaceId', '==', WORKSPACE_ID)
          ),
          (snap) => {
            const list: Product[] = snap.docs.map((d) => {
              const data = d.data();
              return {
                id: d.id,
                code: data.code || '',
                desc: data.desc || '',
                category: data.category || 'General',
                unit: data.unit || 'pcs',
                price: Number(data.price) || 0,
                tax: Number(data.tax) || 0,
                notes: data.notes || '',
                ownerUid: data.ownerUid,
              };
            });
            setProducts(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'products')
        )
      );

      // 6. Separated Photos Folder (/photos/{photoId})
      unsubs.push(
        onSnapshot(
          query(
            collection(firestoreDb, 'photos'),
            where('workspaceId', '==', WORKSPACE_ID)
          ),
          (snap) => {
            const nextMap: Record<string, string> = {};
            snap.docs.forEach((d) => {
              const data = d.data();
              if (typeof data.dataUrl === 'string' && data.dataUrl.length > 0) {
                nextMap[d.id] = data.dataUrl;
                registerCachedPhoto(d.id, data.dataUrl);
              }
            });
            setPhotoMap(nextMap);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'photos')
        )
      );

      // 7. Quotations (Real-Time across all team devices)
      unsubs.push(
        onSnapshot(
          query(
            collection(firestoreDb, 'quotations'),
            where('workspaceId', '==', WORKSPACE_ID)
          ),
          (snap) => {
            const list: Quotation[] = snap.docs
              .map((d) => {
                const data = d.data();
                return {
                  ...data,
                  id: d.id,
                  completionTerms: sanitizeCompletionTerms(data.completionTerms),
                  paymentTerms: sanitizePaymentTerms(data.paymentTerms),
                  terms: sanitizeStandardTerms(data.terms),
                } as Quotation;
              })
              .sort((a, b) => {
                const tA = new Date(a.updatedAt || a.createdAt || 0).getTime();
                const tB = new Date(b.updatedAt || b.createdAt || 0).getTime();
                return tA - tB;
              });
            setRawQuotes(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'quotations')
        )
      );

      // 8. Project Document Suites (Real-Time across all team devices)
      unsubs.push(
        onSnapshot(
          query(
            collection(firestoreDb, 'documentSuites'),
            where('workspaceId', '==', WORKSPACE_ID)
          ),
          (snap) => {
            const list: ProjectDocumentSuite[] = snap.docs
              .map((d) => ({ ...d.data(), id: d.id } as ProjectDocumentSuite))
              .sort((a, b) => {
                const tA = new Date(a.updatedAt || a.createdAt || 0).getTime();
                const tB = new Date(b.updatedAt || b.createdAt || 0).getTime();
                return tB - tA;
              });
            setRawSuites(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'documentSuites')
        )
      );

      // 9. Per-User Draft (userDrafts/{uid})
      unsubs.push(
        onSnapshot(
          doc(firestoreDb, 'userDrafts', firebaseUser.uid),
          (snap) => {
            if (snap.exists()) {
              const data = snap.data();
              const loadedDraft = (data.draft as Quotation) || null;
              setRawDraft(
                loadedDraft
                  ? {
                      ...loadedDraft,
                      completionTerms: sanitizeCompletionTerms(loadedDraft.completionTerms),
                      paymentTerms: sanitizePaymentTerms(loadedDraft.paymentTerms),
                      terms: sanitizeStandardTerms(loadedDraft.terms),
                    }
                  : null
              );
            } else {
              setRawDraft(null);
            }
          },
          (err) => handleFirestoreError(err, OperationType.GET, `userDrafts/${firebaseUser.uid}`)
        )
      );

      // 10. Print Audit Logs
      const printLogsQuery = isAdmin
        ? query(collection(firestoreDb, 'printLogs'), where('workspaceId', '==', WORKSPACE_ID))
        : query(collection(firestoreDb, 'printLogs'), where('ownerUid', '==', firebaseUser.uid));

      unsubs.push(
        onSnapshot(
          printLogsQuery,
          (snap) => {
            const list: PrintAuditLog[] = snap.docs
              .map((d) => ({ ...d.data(), id: d.id } as PrintAuditLog))
              .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
            setPrintLogs(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'printLogs')
        )
      );
    };

    void startListeners();

    return () => {
      cancelled = true;
      unsubs.forEach((fn) => fn());
    };
  }, [firebaseUser?.uid, firebaseUser?.emailVerified, isApproved, isAdmin, addToast]);

  // Hydrate photo:// references back into displayable data URLs from /photos/{photoId}
  const quotes = useMemo(
    () => rawQuotes.map((q) => hydrateQuotationPhotos(q, photoMap)),
    [rawQuotes, photoMap]
  );

  const documentSuites = useMemo(
    () => rawSuites.map((s) => hydrateDocumentSuitePhotos(s, photoMap)),
    [rawSuites, photoMap]
  );

  const draft = useMemo(
    () => (rawDraft ? hydrateQuotationPhotos(rawDraft, photoMap) : null),
    [rawDraft, photoMap]
  );

  // Build personal quotation number reflecting the logged-in user
  const resolvePersonalPrefix = useCallback(() => {
    const personal = (currentUser.quotePrefix || '').trim();
    if (personal) return personal;
    return settings.quotePrefix || 'QT';
  }, [currentUser.quotePrefix, settings.quotePrefix]);

  const createNewEmptyQuote = useCallback(
    (seqOverride?: number): Quotation => {
      const today = new Date().toISOString().split('T')[0];
      const nextMonth = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
        .toISOString()
        .split('T')[0];
      const firstCust = customers[0];
      const seq = seqOverride ?? counters.nextQuote;
      const quoteNo = generateQuoteNumber(seq, new Date().getFullYear(), resolvePersonalPrefix());
      const initialScopes = [
        createBlankScope(
          '1. Custom Wood Joinery & Wall Cladding Package',
          'Supply, fabrication, and installation of custom veneer wall panelling in approved Walnut/Oak finish, matching architectural submittal drawings, acoustic backing, and concealed sub-frame fixings.'
        ),
        createBlankScope(
          '2. Decorative Reception Counter & Feature Joinery',
          'Supply and installation of bespoke reception counter with solid wood edging, approved laminate sheet finish, internal storage shelving, and cable management ports.'
        ),
      ];
      const initialTotals = calculateQuotationTotals(
        initialScopes,
        settings.tax,
        settings.overheadPct,
        settings.markupPct
      );

      const safeOwnerUid =
        firebaseUser?.uid || (currentUser.id && currentUser.id !== 'guest' ? currentUser.id : '');
      const safeOwnerEmail = (firebaseUser?.email || currentUser.email || '').trim().toLowerCase();

      return {
        id: 'q_' + Math.random().toString(36).substring(2, 9) + Date.now().toString(36),
        ownerUid: safeOwnerUid,
        ownerEmail: safeOwnerEmail,
        quoteNo,
        customerId: firstCust ? firstCust.id : 1,
        customerName: firstCust ? firstCust.name : '',
        customerPhone: firstCust ? firstCust.phone || '' : '',
        customerContactPerson: firstCust ? firstCust.contactPerson || '' : '',
        project: 'Interior Joinery & Fit-out Package',
        address: firstCust ? firstCust.address || '' : '',
        date: today,
        validUntil: nextMonth,
        salesPerson: currentUser.name || 'Team Member',
        currency: settings.currency || 'AED',
        notes: settings.defaultNotes || '',
        paymentTerms: sanitizePaymentTerms(settings.paymentTerms),
        completionTerms:
          settings.completionTerms || 'The timeline will be explained in the contract.',
        terms: sanitizeStandardTerms(settings.defaultTerms),
        scopes: initialScopes,
        subtotal: initialTotals.subtotal,
        vatPct: initialTotals.vatPct,
        vatAmount: initialTotals.vatAmount,
        total: initialTotals.grandTotal,
        status: 'Draft',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
    },
    [customers, counters.nextQuote, resolvePersonalPrefix, settings, firebaseUser, currentUser]
  );

  // Active quotation open in the Editor
  const [activeQuotation, setActiveQuotation] = useState<Quotation>(() => createNewEmptyQuote(1));
  const editorInitializedRef = useRef(false);

  // Once cloud settings/quotes finish initial load, initialize activeQuotation with correct sequence & user prefix
  useEffect(() => {
    if (!cloudHydrated || !isApproved) return;
    if (!editorInitializedRef.current) {
      editorInitializedRef.current = true;
      if (draft) {
        setActiveQuotation(draft);
      } else {
        setActiveQuotation(createNewEmptyQuote());
      }
    }
  }, [cloudHydrated, isApproved, draft, createNewEmptyQuote]);

  // Keep activeQuotation synchronized with live Firestore updates (e.g. from another device or photo hydration)
  const liveActiveQuotation = useMemo(() => {
    const fromCloud = quotes.find((q) => q.id === activeQuotation.id);
    if (!fromCloud) return hydrateQuotationPhotos(activeQuotation, photoMap);
    return fromCloud;
  }, [quotes, activeQuotation, photoMap]);

  const isActiveQuoteReadOnly = Boolean(
    !isAdmin &&
      liveActiveQuotation.ownerUid &&
      liveActiveQuotation.ownerUid !== 'guest' &&
      firebaseUser?.uid &&
      liveActiveQuotation.ownerUid !== firebaseUser.uid
  );

  // =========================================================================
  // CLOUD FIRESTORE MUTATION HANDLERS (Auto-Save in Background)
  // =========================================================================

  // Automatic background quotation save
  const knownSavedQuoteIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    knownSavedQuoteIdsRef.current = new Set(rawQuotes.map((q) => q.id));
  }, [rawQuotes]);

  const handleAutoSaveQuotation = useCallback(
    async (quoteToSave: Quotation, showSuccessToast = false): Promise<boolean> => {
      if (!firebaseUser || !isApproved) return false;

      // Enforce View-Only on teammates' quotations for non-admins
      if (
        !isAdmin &&
        quoteToSave.ownerUid &&
        quoteToSave.ownerUid !== 'guest' &&
        quoteToSave.ownerUid !== firebaseUser.uid
      ) {
        return false;
      }

      const isBrandNew = !knownSavedQuoteIdsRef.current.has(quoteToSave.id);
      const resolvedOwnerUid =
        quoteToSave.ownerUid && quoteToSave.ownerUid !== 'guest'
          ? quoteToSave.ownerUid
          : firebaseUser.uid;
      const resolvedOwnerEmail = (quoteToSave.ownerEmail || firebaseUser.email || '')
        .trim()
        .toLowerCase();

      const stamped: Quotation = {
        ...quoteToSave,
        ownerUid: resolvedOwnerUid,
        ownerEmail: resolvedOwnerEmail,
        salesPerson: quoteToSave.salesPerson || currentUser.name,
      };

      setActiveQuotation(stamped);

      try {
        await saveQuotationToCloud(
          stamped,
          firebaseUser.uid,
          (firebaseUser.email || '').trim().toLowerCase(),
          isAdmin
        );
        if (isBrandNew) {
          knownSavedQuoteIdsRef.current.add(stamped.id);
          try {
            await incrementCloudCounter('nextQuote', counters.nextQuote + 1);
          } catch (counterErr) {
            console.warn('Non-fatal nextQuote counter increment skipped:', counterErr);
          }
        }
        if (showSuccessToast) {
          addToast('success', 'Quotation Saved', `${stamped.quoteNo} synced to Cloud Firestore.`);
        }
        return true;
      } catch (err) {
        console.error('Auto-save quotation failed:', err);
        addToast(
          'error',
          'Sync Error',
          formatCloudErrorMessage(err, 'Could not save quotation changes to cloud.')
        );
        return false;
      }
    },
    [
      firebaseUser,
      isApproved,
      isAdmin,
      currentUser.name,
      counters.nextQuote,
      addToast,
      formatCloudErrorMessage,
    ]
  );

  const handleResetQuotation = () => {
    const newQ = createNewEmptyQuote();
    setActiveQuotation(newQ);
    if (firebaseUser) {
      void saveUserDraftToCloud(firebaseUser.uid, null).catch(() => {});
    }
    setCurrentPage('new');
    addToast('info', 'New Quotation Ready', newQ.quoteNo);
  };

  const handleOpenQuoteInEditor = (quote: Quotation) => {
    setActiveQuotation(quote);
    setCurrentPage('new');
  };

  const handleDuplicateQuote = async (quote: Quotation) => {
    if (!firebaseUser) return;
    const newQuoteNo = generateQuoteNumber(
      counters.nextQuote,
      new Date().getFullYear(),
      resolvePersonalPrefix()
    );
    const nowIso = new Date().toISOString();
    const duplicated: Quotation = {
      ...quote,
      id: 'q_' + Math.random().toString(36).substring(2, 9) + Date.now().toString(36),
      ownerUid: firebaseUser.uid,
      ownerEmail: (firebaseUser.email || '').trim().toLowerCase(),
      salesPerson: currentUser.name,
      quoteNo: newQuoteNo,
      date: nowIso.split('T')[0],
      status: 'Draft',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    setActiveQuotation(duplicated);
    setCurrentPage('new');
    try {
      await saveQuotationToCloud(
        duplicated,
        firebaseUser.uid,
        (firebaseUser.email || '').trim().toLowerCase(),
        isAdmin
      );
      knownSavedQuoteIdsRef.current.add(duplicated.id);
      try {
        await incrementCloudCounter('nextQuote', counters.nextQuote + 1);
      } catch (counterErr) {
        console.warn('Non-fatal nextQuote counter increment skipped:', counterErr);
      }
      addToast('success', 'Quotation Duplicated', `Created ${newQuoteNo} under your account.`);
    } catch (err) {
      console.error('Duplicate quote failed:', err);
      addToast(
        'error',
        'Duplicate Failed',
        formatCloudErrorMessage(err, 'Could not create duplicate quotation in cloud.')
      );
    }
  };

  const handleDeleteQuote = (id: string) => {
    const target = quotes.find((q) => q.id === id);
    if (!isAdmin && target?.ownerUid && target.ownerUid !== firebaseUser?.uid) {
      addToast('warning', 'View-Only', 'Only the creator or administrator can delete this quotation.');
      return;
    }
    setConfirmModal({
      isOpen: true,
      title: 'Delete Quotation?',
      message: `Are you sure you want to delete ${target?.quoteNo || 'this quotation'}? This action cannot be undone.`,
      confirmText: 'Delete Quotation',
      confirmVariant: 'danger',
      onConfirm: async () => {
        try {
          await deleteQuotationFromCloud(id);
          if (activeQuotation.id === id) {
            setActiveQuotation(createNewEmptyQuote());
          }
          addToast('info', 'Quotation Deleted', target?.quoteNo);
        } catch (err) {
          console.error('Delete quote failed:', err);
          addToast('error', 'Delete Failed', 'Could not delete quotation.');
        }
      },
    });
  };

  // Customer Management
  const handleSaveCustomer = async (customerData: Omit<Customer, 'id'>, editId?: number) => {
    if (!firebaseUser) return;
    try {
      if (editId) {
        await saveCustomerToCloud({ ...customerData, id: editId }, firebaseUser.uid, false);
        addToast('success', 'Customer Updated', customerData.name);
      } else {
        const newId = Math.max(
          counters.nextCustomer,
          ...customers.map((c) => c.id + 1),
          1
        );
        await saveCustomerToCloud({ ...customerData, id: newId }, firebaseUser.uid, true);
        try {
          await incrementCloudCounter('nextCustomer', newId + 1);
        } catch (counterErr) {
          console.warn('Non-fatal nextCustomer counter increment skipped:', counterErr);
        }
        addToast('success', 'Customer Added', customerData.name);
      }
    } catch (err) {
      console.error('Save customer failed:', err);
      addToast(
        'error',
        'Save Failed',
        formatCloudErrorMessage(err, 'Could not save customer to cloud.')
      );
    }
  };

  const handleDeleteCustomer = (id: number) => {
    if (customers.length <= 1) {
      addToast('warning', 'Action Blocked', 'You must keep at least one customer in your directory.');
      return;
    }
    const cust = customers.find((c) => c.id === id);
    if (!isAdmin && cust?.ownerUid && cust.ownerUid !== firebaseUser?.uid) {
      addToast('warning', 'Protected Record', 'Only the creator or administrator can delete this customer.');
      return;
    }
    setConfirmModal({
      isOpen: true,
      title: 'Delete Customer?',
      message: `Remove "${cust?.name || 'this customer'}" from your directory?`,
      confirmText: 'Delete Customer',
      confirmVariant: 'danger',
      onConfirm: async () => {
        try {
          await deleteCustomerFromCloud(id);
          addToast('info', 'Customer Deleted', cust?.name);
        } catch (err) {
          console.error('Delete customer failed:', err);
          addToast('error', 'Delete Failed', 'Could not delete customer.');
        }
      },
    });
  };

  // Online Material & Product Library
  const handleSaveProduct = async (productData: Omit<Product, 'id'>, editId?: string) => {
    if (!firebaseUser) return;
    try {
      if (editId) {
        const existing = products.find((p) => p.id === editId);
        if (!isAdmin && existing?.ownerUid && existing.ownerUid !== firebaseUser.uid) {
          addToast('warning', 'Protected Item', 'Only the creator or administrator can edit this library item.');
          return;
        }
        await saveProductToCloud({ ...productData, id: editId }, firebaseUser.uid, false);
        addToast('success', 'Product Updated', productData.desc);
      } else {
        const newProduct: Product = {
          ...productData,
          id: 'p_' + Math.random().toString(36).substring(2, 9) + Date.now().toString(36),
        };
        await saveProductToCloud(newProduct, firebaseUser.uid, true);
        addToast('success', 'Product Added to Online Library', productData.desc);
      }
    } catch (err) {
      console.error('Save product failed:', err);
      addToast('error', 'Save Failed', 'Could not save product to cloud.');
    }
  };

  const handleDeleteProduct = (id: string) => {
    const prod = products.find((p) => p.id === id);
    if (!isAdmin && prod?.ownerUid && prod.ownerUid !== firebaseUser?.uid) {
      addToast('warning', 'Protected Item', 'Only the creator or administrator can delete this product.');
      return;
    }
    setConfirmModal({
      isOpen: true,
      title: 'Delete Product?',
      message: `Remove "${prod?.desc || 'this item'}" from your online product library?`,
      confirmText: 'Delete Product',
      confirmVariant: 'danger',
      onConfirm: async () => {
        try {
          await deleteProductFromCloud(id);
          addToast('info', 'Product Removed', prod?.desc);
        } catch (err) {
          console.error('Delete product failed:', err);
          addToast('error', 'Delete Failed', 'Could not remove product.');
        }
      },
    });
  };

  const handleImportGoogleDriveProducts = async (
    importedProducts: Product[],
    mode: 'replace' | 'merge'
  ) => {
    if (!firebaseUser) return;
    try {
      if (mode === 'replace') {
        if (!isAdmin) {
          addToast('warning', 'Admin Only', 'Only the administrator can replace the entire library.');
          return;
        }
        await batchReplaceProductsInCloud(
          importedProducts,
          products.map((p) => p.id),
          firebaseUser.uid,
          'replace'
        );
        addToast(
          'success',
          'Online Product Library Replaced',
          `Synced ${importedProducts.length} items to Cloud Firestore.`
        );
      } else {
        const mergedToWrite: Product[] = importedProducts.map((newProd) => {
          const match = products.find(
            (p) =>
              (p.code && newProd.code && p.code.toLowerCase() === newProd.code.toLowerCase()) ||
              p.desc.toLowerCase() === newProd.desc.toLowerCase()
          );
          return match ? { ...match, ...newProd, id: match.id } : newProd;
        });
        await batchReplaceProductsInCloud(mergedToWrite, [], firebaseUser.uid, 'merge');
        addToast(
          'success',
          'Google Sheet Synced Online',
          `Updated ${mergedToWrite.length} items across all team devices.`
        );
      }
    } catch (err) {
      console.error('Google Drive product sync failed:', err);
      addToast('error', 'Sync Failed', 'Could not update online product library.');
    }
  };

  // Company Settings (Admin only)
  const handleSaveSettings = async (newSettings: CompanySettings) => {
    if (!isAdmin) {
      addToast('warning', 'Admin Only', 'Only the administrator can modify company settings.');
      return;
    }
    try {
      await saveCompanySettingsToCloud(newSettings, counters);
      addToast('success', 'Settings Saved', 'Updated across all devices in real time.');
    } catch (err) {
      console.error('Save settings failed:', err);
      addToast('error', 'Save Failed', 'Could not update company settings.');
    }
  };

  const handleResetAllData = () => {
    if (!isAdmin || !firebaseUser) return;
    setConfirmModal({
      isOpen: true,
      title: 'Reset Settings & Library to Defaults?',
      message:
        'This will restore factory default company settings and sample products in Cloud Firestore.',
      confirmText: 'Restore Defaults',
      confirmVariant: 'danger',
      onConfirm: async () => {
        try {
          await saveCompanySettingsToCloud(INITIAL_DATABASE.settings, counters);
          await batchReplaceProductsInCloud(
            INITIAL_DATABASE.library,
            products.map((p) => p.id),
            firebaseUser.uid,
            'replace'
          );
          addToast('info', 'Factory Defaults Restored');
        } catch (err) {
          console.error('Reset failed:', err);
          addToast('error', 'Reset Failed', 'Could not restore defaults.');
        }
      },
    });
  };

  // Document Suite Management (Debounced auto-save for rapid edits, immediate for creation)
  const suiteSaveTimerRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const [optimisticSuites, setOptimisticSuites] = useState<Record<string, ProjectDocumentSuite>>({});

  // Clear optimistic override once Firestore snapshot echoes back matching/newer updatedAt
  useEffect(() => {
    setOptimisticSuites((prev) => {
      const next = { ...prev };
      let changed = false;
      for (const [id, opt] of Object.entries(next) as Array<[string, ProjectDocumentSuite]>) {
        const remote = documentSuites.find((s) => s.id === id);
        if (remote && (remote.updatedAt || '') >= (opt.updatedAt || '')) {
          delete next[id];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [documentSuites]);

  const displayedSuites = useMemo(() => {
    const map = new Map<string, ProjectDocumentSuite>();
    documentSuites.forEach((s) => map.set(s.id, s));
    (Object.values(optimisticSuites) as ProjectDocumentSuite[]).forEach((s) => map.set(s.id, s));
    return Array.from(map.values()).sort((a, b) => {
      const tA = new Date(a.updatedAt || a.createdAt || 0).getTime();
      const tB = new Date(b.updatedAt || b.createdAt || 0).getTime();
      return tB - tA;
    });
  }, [documentSuites, optimisticSuites]);

  const handleSaveDocumentSuite = useCallback(
    (suiteToSave: ProjectDocumentSuite, isNew?: boolean, showSuccessToast?: boolean) => {
      if (!firebaseUser || !isApproved) return;
      if (
        !isAdmin &&
        !isNew &&
        suiteToSave.ownerUid &&
        suiteToSave.ownerUid !== 'guest' &&
        suiteToSave.ownerUid !== firebaseUser.uid
      ) {
        return;
      }

      const resolvedOwnerUid =
        suiteToSave.ownerUid && suiteToSave.ownerUid !== 'guest'
          ? suiteToSave.ownerUid
          : firebaseUser.uid;
      const resolvedOwnerEmail = (suiteToSave.ownerEmail || firebaseUser.email || '')
        .trim()
        .toLowerCase();

      const stamped: ProjectDocumentSuite = {
        ...suiteToSave,
        ownerUid: resolvedOwnerUid,
        ownerEmail: resolvedOwnerEmail,
        createdBy: suiteToSave.createdBy || currentUser.name,
      };

      setOptimisticSuites((prev) => ({ ...prev, [stamped.id]: stamped }));

      const persist = async () => {
        try {
          await saveDocumentSuiteToCloud(
            stamped,
            firebaseUser.uid,
            (firebaseUser.email || '').trim().toLowerCase(),
            isAdmin
          );
          if (isNew) {
            try {
              await incrementCloudCounter('nextContract', counters.nextContract + 1);
            } catch (counterErr) {
              console.warn('Non-fatal nextContract counter increment skipped:', counterErr);
            }
          }
          if (showSuccessToast && !isNew) {
            addToast('success', 'Contract Saved', `${stamped.contract.contractNo} synced to cloud.`);
          }
        } catch (err) {
          console.error('Save document suite failed:', err);
          addToast(
            'error',
            'Sync Error',
            formatCloudErrorMessage(err, 'Could not save document suite to cloud.')
          );
        }
      };

      if (isNew) {
        addToast('success', 'Document Suite Created', stamped.contract.contractNo);
        void persist();
      } else if (showSuccessToast) {
        if (suiteSaveTimerRef.current[stamped.id]) {
          clearTimeout(suiteSaveTimerRef.current[stamped.id]);
        }
        void persist();
      } else {
        if (suiteSaveTimerRef.current[stamped.id]) {
          clearTimeout(suiteSaveTimerRef.current[stamped.id]);
        }
        suiteSaveTimerRef.current[stamped.id] = setTimeout(() => {
          void persist();
        }, 700);
      }
    },
    [
      firebaseUser,
      isApproved,
      isAdmin,
      currentUser.name,
      counters.nextContract,
      addToast,
      formatCloudErrorMessage,
    ]
  );

  const handleDeleteDocumentSuite = (suiteId: string) => {
    const target = displayedSuites.find((s) => s.id === suiteId);
    if (!isAdmin && target?.ownerUid && target.ownerUid !== firebaseUser?.uid) {
      addToast('warning', 'View-Only', 'Only the creator or administrator can delete this suite.');
      return;
    }
    setConfirmModal({
      isOpen: true,
      title: 'Delete Project Document Suite?',
      message: `Remove "${target?.projectTitle || target?.contract.contractNo || 'this project suite'}" including all its Sample Confirmations, VOs, Finish Certificates, and Progress Reports?`,
      confirmText: 'Delete Suite',
      confirmVariant: 'danger',
      onConfirm: async () => {
        try {
          await deleteDocumentSuiteFromCloud(suiteId);
          setOptimisticSuites((prev) => {
            const next = { ...prev };
            delete next[suiteId];
            return next;
          });
          addToast('info', 'Document Suite Deleted', target?.contract.contractNo);
        } catch (err) {
          console.error('Delete suite failed:', err);
          addToast('error', 'Delete Failed', 'Could not delete document suite.');
        }
      },
    });
  };

  const handleOpenOrCreateSuiteFromQuote = (quote: Quotation) => {
    const existing = displayedSuites.find((s) => getLinkedQuotationIds(s).includes(quote.id));
    if (existing) {
      setInitialActiveSuiteId(existing.id);
      setCurrentPage('documents');
      return;
    }

    const cust = customers.find((c) => c.id === quote.customerId);
    const created = createDocumentSuiteFromQuotation(
      quote,
      cust,
      settings,
      counters.nextContract,
      currentUser
    );
    handleSaveDocumentSuite(created, true);
    setInitialActiveSuiteId(created.id);
    setCurrentPage('documents');
  };

  // Team Management Handlers
  const handleSaveUser = async (user: UserProfile) => {
    if (!firebaseUser) return;
    try {
      if (isAdmin) {
        await updateTeamMemberInCloud(user.id, {
          name: user.name,
          role: user.role,
          avatarInitials: user.avatarInitials,
          quotePrefix: user.quotePrefix,
          approved: user.approved,
        });
      } else if (user.id === firebaseUser.uid) {
        await updateTeamMemberInCloud(user.id, {
          name: user.name,
          role: user.role,
          avatarInitials: user.avatarInitials,
        });
      }
      addToast('success', 'Team Profile Updated', user.name);
    } catch (err) {
      console.error('Update team member failed:', err);
      addToast('error', 'Update Failed', 'Could not update team member profile.');
    }
  };

  const handleDeleteUser = (userId: string) => {
    if (!isAdmin) return;
    const userToDelete = teamUsers.find((u) => u.id === userId);
    setConfirmModal({
      isOpen: true,
      title: 'Remove Team Member?',
      message: `Remove "${userToDelete?.name || 'this member'}" from workspace access?`,
      confirmText: 'Remove Member',
      confirmVariant: 'danger',
      onConfirm: async () => {
        try {
          await deleteTeamMemberFromCloud(userId);
          addToast('info', 'Team Member Removed', userToDelete?.name);
        } catch (err) {
          console.error('Remove team member failed:', err);
          addToast('error', 'Remove Failed', 'Could not remove team member.');
        }
      },
    });
  };

  const handleCreateStaffAccount = async (params: {
    email: string;
    password: string;
    name: string;
    role: string;
    quotePrefix: string;
  }) => {
    if (!isAdmin) return;
    try {
      const created = await createStaffAuthAccount(params.email, params.password, params.name);
      await provisionAdminCreatedTeamMember({
        uid: created.uid,
        email: created.email,
        name: params.name,
        role: params.role,
        quotePrefix: params.quotePrefix,
      });
      addToast('success', 'Staff Account Created', `${params.name} (${created.email})`);
    } catch (err: any) {
      const code = err?.code;
      let msg = err?.message || 'Could not create staff account.';
      if (code === 'auth/email-already-in-use') {
        msg = 'An account with this email already exists. Use Reset Password instead.';
      } else if (code === 'auth/weak-password') {
        msg = 'Password must be at least 6 characters.';
      } else if (code === 'auth/invalid-email') {
        msg = 'Invalid email address format.';
      } else if (code === 'auth/operation-not-allowed') {
        msg = 'Enable Email/Password sign-in in Firebase Console first.';
      }
      addToast('error', 'Staff Creation Failed', msg);
      throw new Error(msg);
    }
  };

  const handleSendPasswordReset = async (email: string) => {
    if (!isAdmin || !email) return;
    try {
      await sendStaffPasswordReset(email);
      addToast('success', 'Password Reset Sent', `Reset link emailed to ${email}.`);
    } catch (err: any) {
      console.error('Password reset failed:', err);
      addToast('error', 'Reset Failed', err?.message || 'Could not send reset email.');
    }
  };

  const handleSaveInvite = async (invite: Omit<TeamInvite, 'id'>) => {
    if (!isAdmin) return;
    try {
      await saveTeamInviteToCloud(invite);
      addToast('success', 'Staff Pre-Approved', `${invite.email} (Prefix: ${invite.quotePrefix})`);
    } catch (err) {
      console.error('Save invite failed:', err);
      addToast('error', 'Invite Failed', 'Could not save staff pre-approval.');
    }
  };

  const handleDeleteInvite = async (inviteId: string) => {
    if (!isAdmin) return;
    try {
      await deleteTeamInviteFromCloud(inviteId);
      addToast('info', 'Pre-Approval Removed');
    } catch (err) {
      console.error('Delete invite failed:', err);
    }
  };

  const handleRecordPrintLog = async (log: PrintAuditLog) => {
    if (!firebaseUser) return;
    try {
      await savePrintLogToCloud(log, firebaseUser.uid);
    } catch (err) {
      console.error('Save print log failed:', err);
    }
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      editorInitializedRef.current = false;
      addToast('info', 'Signed Out', 'You have been signed out safely.');
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  const handleRefreshVerification = async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    if (auth.currentUser.emailVerified) {
      // Force-refresh JWT so Firestore rules immediately see request.auth.token.email_verified == true
      await auth.currentUser.getIdToken(true);
      setFirebaseUser(auth.currentUser);
      setAuthVerificationTick((n) => n + 1);
    }
  };

  // Backup Snapshot Object for Reports export
  const fullDatabaseSnapshot: AppDatabase = useMemo(
    () => ({
      settings,
      customers,
      library: products,
      quotes,
      documentSuites: displayedSuites,
      draft,
      nextQuote: counters.nextQuote,
      nextCustomer: counters.nextCustomer,
      nextContract: counters.nextContract,
      users: teamUsers,
      currentUserId: currentUser.id,
      printLogs,
    }),
    [
      settings,
      customers,
      products,
      quotes,
      displayedSuites,
      draft,
      counters,
      teamUsers,
      currentUser.id,
      printLogs,
    ]
  );

  // Loading Splash while Firebase Auth checks session
  if (!authReady || (firebaseUser && firebaseUser.emailVerified && profileLoading)) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <Loader2 className="w-8 h-8 text-blue-400 animate-spin mx-auto" />
          <p className="text-xs font-semibold text-slate-300 tracking-wide">
            Connecting to DocuSuit Cloud...
          </p>
        </div>
      </div>
    );
  }

  // Gate 1: Not signed in
  if (!firebaseUser) {
    return (
      <>
        <LoginScreen settings={settings} />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  // Gate 2: Email not yet verified
  if (!firebaseUser.emailVerified) {
    return (
      <>
        <LoginScreen
          settings={settings}
          pendingUser={firebaseUser}
          needsEmailVerification
          onRefreshVerification={handleRefreshVerification}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  // Gate 3: Awaiting Administrator Approval
  if (!isApproved) {
    return (
      <>
        <LoginScreen
          settings={settings}
          pendingUser={firebaseUser}
          needsAdminApproval
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const targetCustomerForPrint = printingQuote
    ? customers.find((c) => c.id === printingQuote.customerId)
    : undefined;

  return (
    <>
      <div
        id="app-root-shell"
        className={`flex min-h-screen bg-slate-100 text-slate-900 font-['Plus_Jakarta_Sans',sans-serif] ${
          printingQuote || printingSuite ? 'no-print' : ''
        }`}
      >
        {/* Sidebar Navigation */}
        <Sidebar
          currentPage={currentPage}
          onNavigate={(page) => setCurrentPage(page)}
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
          draftCount={draft ? 1 : 0}
          quotesCount={quotes.length}
          documentSuitesCount={displayedSuites.length}
          productsCount={products.length}
          customersCount={customers.length}
          logoUrl={settings.logoUrl}
          currentUser={currentUser}
          onOpenUserModal={() => setUserModalOpen(true)}
        />

        {/* Main Content Area */}
        <div className="flex-1 flex flex-col min-w-0 overflow-y-auto">
          <Header
            currentPage={currentPage}
            onNewQuotation={handleResetQuotation}
            onOpenLibraryModal={() => {
              setProductToEdit(null);
              setProductModalOpen(true);
            }}
            isSidebarOpen={isSidebarOpen}
            onToggleSidebar={() => setIsSidebarOpen((prev) => !prev)}
            currentUser={currentUser}
            onOpenUserModal={() => setUserModalOpen(true)}
          />

          <main className="flex-1 pb-16">
            {currentPage === 'dashboard' && (
              <DashboardView
                quotes={quotes}
                customers={customers}
                products={products}
                draft={draft}
                currency={settings.currency}
                currentUser={currentUser}
                isAdmin={isAdmin}
                onNewQuotation={handleResetQuotation}
                onOpenQuote={handleOpenQuoteInEditor}
                onDeleteQuote={handleDeleteQuote}
                onPrintQuote={(q) => setPrintingQuote(q)}
                onNavigateToDraft={() => {
                  if (draft) {
                    setActiveQuotation(draft);
                    setCurrentPage('new');
                  }
                }}
              />
            )}

            {currentPage === 'new' && (
              <QuotationEditorView
                initialQuotation={liveActiveQuotation}
                customers={customers}
                products={products}
                settings={settings}
                users={teamUsers}
                currentUserId={currentUser.id}
                isAdmin={isAdmin}
                isReadOnly={isActiveQuoteReadOnly}
                onOpenUserModal={() => setUserModalOpen(true)}
                onAutoSaveQuotation={handleAutoSaveQuotation}
                onDuplicateQuote={handleDuplicateQuote}
                onReset={handleResetQuotation}
                onOpenCustomerModal={() => {
                  setCustomerToEdit(null);
                  setCustomerModalOpen(true);
                }}
                onOpenProductModal={() => {
                  setProductToEdit(null);
                  setProductModalOpen(true);
                }}
                onPrintQuote={(q) => setPrintingQuote(q)}
              />
            )}

            {currentPage === 'quotations' && (
              <QuotationsListView
                quotes={quotes}
                customers={customers}
                currentUser={currentUser}
                isAdmin={isAdmin}
                linkedQuoteIds={
                  new Set(displayedSuites.flatMap((s) => getLinkedQuotationIds(s)))
                }
                onNewQuotation={handleResetQuotation}
                onOpenQuote={handleOpenQuoteInEditor}
                onDuplicateQuote={handleDuplicateQuote}
                onDeleteQuote={handleDeleteQuote}
                onPrintQuote={(q) => setPrintingQuote(q)}
                onCreateDocumentSuite={handleOpenOrCreateSuiteFromQuote}
              />
            )}

            {currentPage === 'documents' && (
              <DocumentSuiteView
                suites={displayedSuites}
                quotes={quotes}
                customers={customers}
                settings={settings}
                currentUser={currentUser}
                nextContractSeq={counters.nextContract}
                initialActiveSuiteId={initialActiveSuiteId}
                onClearInitialSuite={() => setInitialActiveSuiteId(null)}
                onSaveSuite={handleSaveDocumentSuite}
                onDeleteSuite={handleDeleteDocumentSuite}
                onPrintDocument={(suite, target) => setPrintingSuite({ suite, target })}
              />
            )}

            {currentPage === 'customers' && (
              <CustomersView
                customers={customers}
                quotes={quotes}
                onAddCustomer={() => {
                  setCustomerToEdit(null);
                  setCustomerModalOpen(true);
                }}
                onEditCustomer={(cust) => {
                  setCustomerToEdit(cust);
                  setCustomerModalOpen(true);
                }}
                onDeleteCustomer={handleDeleteCustomer}
              />
            )}

            {currentPage === 'products' && (
              <ProductsView
                products={products}
                currency={settings.currency}
                onAddProduct={() => {
                  setProductToEdit(null);
                  setProductModalOpen(true);
                }}
                onEditProduct={(prod) => {
                  setProductToEdit(prod);
                  setProductModalOpen(true);
                }}
                onDeleteProduct={handleDeleteProduct}
                onOpenGoogleDriveSync={() => setDriveModalOpen(true)}
              />
            )}

            {currentPage === 'reports' && (
              <ReportsView
                quotes={quotes}
                customers={customers}
                products={products}
                currency={settings.currency}
                onExportBackup={() => exportDatabaseBackup(fullDatabaseSnapshot)}
                onImportBackup={async (imported) => {
                  if (!isAdmin || !firebaseUser) {
                    addToast('warning', 'Admin Only', 'Only the administrator can restore cloud backups.');
                    return;
                  }
                  try {
                    if (imported.settings) {
                      await saveCompanySettingsToCloud(imported.settings, {
                        nextQuote: Math.max(counters.nextQuote, imported.nextQuote || 1),
                        nextCustomer: Math.max(counters.nextCustomer, imported.nextCustomer || 1),
                        nextContract: Math.max(counters.nextContract, imported.nextContract || 1),
                      });
                    }
                    for (const c of imported.customers || []) {
                      await saveCustomerToCloud(c, firebaseUser.uid, false);
                    }
                    if (Array.isArray(imported.library) && imported.library.length > 0) {
                      await batchReplaceProductsInCloud(
                        imported.library,
                        [],
                        firebaseUser.uid,
                        'merge'
                      );
                    }
                    for (const q of imported.quotes || []) {
                      await saveQuotationToCloud(q, firebaseUser.uid, firebaseUser.email || '', true);
                    }
                    for (const s of imported.documentSuites || []) {
                      await saveDocumentSuiteToCloud(s, firebaseUser.uid, firebaseUser.email || '', true);
                    }
                    addToast('success', 'Cloud Backup Restored', 'All records synced to Firestore.');
                  } catch (err) {
                    console.error('Backup restore failed:', err);
                    addToast('error', 'Restore Failed', 'Could not restore all backup records.');
                  }
                }}
              />
            )}

            {currentPage === 'settings' && (
              <SettingsView
                settings={settings}
                canEditContractLocks={canEditLockedContractTerms(currentUser)}
                onSaveSettings={handleSaveSettings}
                onResetAllData={handleResetAllData}
                onOpenUserModal={() => setUserModalOpen(true)}
              />
            )}
          </main>
        </div>

        {/* Customer Modal */}
        <CustomerModal
          isOpen={customerModalOpen}
          onClose={() => setCustomerModalOpen(false)}
          onSave={handleSaveCustomer}
          customerToEdit={customerToEdit}
        />

        {/* Product Modal */}
        <ProductModal
          isOpen={productModalOpen}
          onClose={() => setProductModalOpen(false)}
          onSave={handleSaveProduct}
          productToEdit={productToEdit}
          currency={settings.currency}
        />

        {/* Google Drive & Sheets Sync Modal */}
        <GoogleDriveSyncModal
          isOpen={driveModalOpen}
          onClose={() => setDriveModalOpen(false)}
          onImportProducts={handleImportGoogleDriveProducts}
          currentProductCount={products.length}
        />

        {/* User / Team Access & Approvals Modal */}
        <UserModal
          isOpen={userModalOpen}
          onClose={() => setUserModalOpen(false)}
          users={
            isAdmin
              ? teamUsers.map((u) => ({
                  ...u,
                  email: u.email || adminUserEmails[u.id] || '',
                }))
              : teamUsers
          }
          teamInvites={teamInvites}
          currentUserId={currentUser.id}
          isAdmin={isAdmin}
          printLogs={printLogs}
          onSaveUser={handleSaveUser}
          onDeleteUser={handleDeleteUser}
          onCreateStaffAccount={handleCreateStaffAccount}
          onSendPasswordReset={handleSendPasswordReset}
          onSaveInvite={handleSaveInvite}
          onDeleteInvite={handleDeleteInvite}
          onLogout={handleLogout}
        />
      </div>

      {/* Print / PDF Fullscreen Modal Overlay */}
      {printingQuote && (
        <PrintPreviewModal
          quotation={printingQuote}
          customer={targetCustomerForPrint}
          settings={settings}
          currentUser={currentUser}
          onRecordPrintLog={handleRecordPrintLog}
          onClose={() => setPrintingQuote(null)}
        />
      )}

      {/* Document Suite Print / PDF Fullscreen Modal Overlay */}
      {printingSuite && (
        <DocumentSuitePrintModal
          suite={printingSuite.suite}
          target={printingSuite.target}
          settings={settings}
          onClose={() => setPrintingSuite(null)}
        />
      )}

      {/* Global In-App Confirmation Modal */}
      <ConfirmModal
        isOpen={confirmModal.isOpen}
        title={confirmModal.title}
        message={confirmModal.message}
        confirmText={confirmModal.confirmText}
        confirmVariant={confirmModal.confirmVariant}
        onConfirm={confirmModal.onConfirm}
        onCancel={() => setConfirmModal((prev) => ({ ...prev, isOpen: false }))}
      />

      {/* Global Toast Notifications */}
      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </>
  );
}
