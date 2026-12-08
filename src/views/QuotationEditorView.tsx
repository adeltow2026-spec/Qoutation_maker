import React, { useState, useEffect, useRef } from 'react';
import {
  Quotation,
  ScopeItem,
  ScopeCategory,
  CategoryRowItem,
  Customer,
  Product,
  CompanySettings,
  UserProfile,
} from '../types';
import {
  formatMoney,
  createBlankScope,
  createBlankCategory,
  createBlankRow,
  calculateScopeDirectCost,
  calculateScopeOverhead,
  calculateScopeProductionCost,
  calculateScopeSuggestedPrice,
  getScopeFinalUnitPrice,
  calculateScopeLineTotal,
  calculateQuotationTotals,
  calculateCategoryTotal,
  CATEGORY_THEMES,
  parsePaymentMilestones,
} from '../utils/formatters';
import { ProductPickerModal } from '../components/ProductPickerModal';
import { FormattedDescription } from '../components/FormattedDescription';
import { InternalCostingSpreadsheet } from '../components/InternalCostingSpreadsheet';
import { compressImageFile } from '../utils/documentSuite';
import {
  DEFAULT_PAYMENT_TERMS,
  sanitizePaymentTerms,
  sanitizeStandardTerms,
} from '../utils/storage';
import {
  Plus,
  Trash2,
  Package,
  Layers,
  FileDown,
  RotateCcw,
  Building2,
  Calendar,
  DollarSign,
  User,
  HelpCircle,
  ArrowRight,
  Printer,
  ChevronRight,
  Tag,
  AlignLeft,
  Image as ImageIcon,
  Upload,
  Check,
  UserCheck,
  Clock,
  FileCheck2,
  ChevronDown,
  ChevronUp,
  Lock,
  Unlock,
  Eye,
  Copy,
  Save,
  Loader2,
} from 'lucide-react';

export const DEFAULT_COMMERCIAL_CLAUSE =
  '• Material Availability & Market Fluctuation: Market availability is highly fluctuated; please decide promptly on existing materials.\n• Price Validity & Delay in Confirmation: If the client\'s decision or confirmation is delayed, the contractor shall adjust the price according to prevailing market rates upon contract signing, due to high market price fluctuations and supplier stock availability.\n• Design & Sample Approvals: Delays in confirming the design and approved physical samples directly cause an increase in the quotation invoice and affect delivery schedules.';

interface QuotationEditorViewProps {
  initialQuotation: Quotation;
  customers: Customer[];
  products: Product[];
  settings: CompanySettings;
  users?: UserProfile[];
  currentUserId?: string;
  isAdmin?: boolean;
  isReadOnly?: boolean;
  onOpenUserModal?: () => void;
  onAutoSaveQuotation: (quote: Quotation, showSuccessToast?: boolean) => Promise<boolean> | Promise<void> | void;
  onDuplicateQuote?: (quote: Quotation) => void;
  onReset: () => void;
  onOpenCustomerModal: () => void;
  onOpenProductModal: () => void;
  onPrintQuote: (quote: Quotation) => void;
}

export const QuotationEditorView: React.FC<QuotationEditorViewProps> = ({
  initialQuotation,
  customers,
  products,
  settings,
  users = [],
  currentUserId,
  isAdmin = false,
  isReadOnly = false,
  onOpenUserModal,
  onAutoSaveQuotation,
  onDuplicateQuote,
  onReset,
  onOpenCustomerModal,
  onOpenProductModal,
  onPrintQuote,
}) => {
  const resolveQuoteDefaults = (sourceQuote: Quotation): Quotation => {
    const hasDuplicatePaymentText = Boolean(
      sourceQuote.notes &&
        (sourceQuote.notes.includes('Payment Terms:') || sourceQuote.notes.includes('60% in advance')) &&
        sourceQuote.notes.includes('Completion of Works')
    );

    const cleanNotes = hasDuplicatePaymentText
      ? (settings.defaultNotes || DEFAULT_COMMERCIAL_CLAUSE)
      : (sourceQuote.notes ?? settings.defaultNotes ?? DEFAULT_COMMERCIAL_CLAUSE);

    const matchedCustomer = customers.find((c) => c.id === sourceQuote.customerId);

    return {
      ...sourceQuote,
      customerName:
        sourceQuote.customerName !== undefined
          ? sourceQuote.customerName
          : matchedCustomer?.name || '',
      customerPhone:
        sourceQuote.customerPhone !== undefined
          ? sourceQuote.customerPhone
          : matchedCustomer?.phone || '',
      customerContactPerson:
        sourceQuote.customerContactPerson !== undefined
          ? sourceQuote.customerContactPerson
          : matchedCustomer?.contactPerson || '',
      notes: cleanNotes,
      paymentTerms: sanitizePaymentTerms(sourceQuote.paymentTerms ?? settings.paymentTerms),
      completionTerms:
        sourceQuote.completionTerms ??
        settings.completionTerms ??
        'The timeline will be explained in the contract.',
      terms: sanitizeStandardTerms(sourceQuote.terms ?? settings.defaultTerms),
    };
  };

  const [quote, setQuote] = useState<Quotation>(() => resolveQuoteDefaults(initialQuotation));
  const [activeTab, setActiveTab] = useState<'internal' | 'client'>('internal');
  const [showCustomTerms, setShowCustomTerms] = useState(false);
  const [isQuoteNoUnlocked, setIsQuoteNoUnlocked] = useState(
    () => (initialQuotation.status || 'Draft') === 'Draft'
  );
  const [isSaving, setIsSaving] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  
  // Salesperson state
  const defaultSalesPerson =
    users.find((u) => u.id === currentUserId)?.name ||
    initialQuotation.salesPerson ||
    'Adel';

  const [salesPersonMode, setSalesPersonMode] = useState<string>(
    initialQuotation.salesPerson || defaultSalesPerson
  );
  const [salesPersonCustom, setSalesPersonCustom] = useState<string>('');

  // Modal for adding from library
  const [pickerModalOpen, setPickerModalOpen] = useState(false);
  const [pickerTarget, setPickerTarget] = useState<{ scopeIndex: number; catIndex: number } | null>(null);

  const activeQuoteIdRef = useRef<string>(initialQuotation.id);
  const lastRemoteUpdatedAtRef = useRef<string>(initialQuotation.updatedAt || '');
  const hasLocalEditsRef = useRef<boolean>(false);
  const lastLocalEditTimeRef = useRef<number>(0);

  // Sync when a different quotation is opened OR when a newer remote update arrives from another device
  useEffect(() => {
    const incomingId = initialQuotation.id;
    const incomingUpdatedAt = initialQuotation.updatedAt || '';

    if (incomingId !== activeQuoteIdRef.current) {
      activeQuoteIdRef.current = incomingId;
      lastRemoteUpdatedAtRef.current = incomingUpdatedAt;
      hasLocalEditsRef.current = false;
      setIsQuoteNoUnlocked((initialQuotation.status || 'Draft') === 'Draft');
      setJustSaved(false);
      setQuote(resolveQuoteDefaults(initialQuotation));
      return;
    }

    // If another device updated this quotation (or photo hydration completed), apply when user isn't actively typing
    const msSinceLocalEdit = Date.now() - lastLocalEditTimeRef.current;
    const remoteChanged =
      incomingUpdatedAt && incomingUpdatedAt !== lastRemoteUpdatedAtRef.current;
    const photoHydrated = initialQuotation.scopes.some((s, idx) => {
      const localUrl = quote.scopes[idx]?.photoUrl || '';
      return s.photoUrl && s.photoUrl !== localUrl && localUrl.startsWith('photo://');
    });

    if ((remoteChanged && msSinceLocalEdit > 1800) || photoHydrated) {
      lastRemoteUpdatedAtRef.current = incomingUpdatedAt;
      hasLocalEditsRef.current = false;
      setQuote(resolveQuoteDefaults(initialQuotation));
    }
  }, [initialQuotation]);

  const markLocalEdit = () => {
    hasLocalEditsRef.current = true;
    lastLocalEditTimeRef.current = Date.now();
  };

  // Sync salesperson selection without resetting quote content
  useEffect(() => {
    const existingUser = users.find((u) => u.name === initialQuotation.salesPerson);
    if (existingUser) {
      setSalesPersonMode(existingUser.name);
      setSalesPersonCustom('');
    } else if (
      initialQuotation.salesPerson === 'Adel' ||
      initialQuotation.salesPerson === 'Sales Team' ||
      initialQuotation.salesPerson === 'Admin User'
    ) {
      setSalesPersonMode(initialQuotation.salesPerson);
      setSalesPersonCustom('');
    } else if (initialQuotation.salesPerson) {
      setSalesPersonMode('Other');
      setSalesPersonCustom(initialQuotation.salesPerson);
    } else {
      const activeName = users.find((u) => u.id === currentUserId)?.name || 'Adel';
      setSalesPersonMode(activeName);
      setSalesPersonCustom('');
    }
  }, [initialQuotation.id, initialQuotation.salesPerson, users, currentUserId]);

  // Per-scope photo upload handlers (compressed before saving to /photos/{photoId})
  const handleScopePhotoUpload = async (
    scopeIndex: number,
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    if (isReadOnly) return;
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 900, 0.65);
      markLocalEdit();
      handleUpdateScopeField(scopeIndex, 'photoUrl', compressed);
    } catch (err) {
      console.error('Failed to compress scope photo:', err);
    } finally {
      e.target.value = '';
    }
  };

  const handleRemoveScopePhoto = (scopeIndex: number) => {
    if (isReadOnly) return;
    markLocalEdit();
    setQuote((prev) => {
      const nextScopes = [...prev.scopes];
      nextScopes[scopeIndex] = {
        ...nextScopes[scopeIndex],
        photoUrl: '',
        photoCaption: '',
      };
      return { ...prev, scopes: nextScopes };
    });
  };

  const [overheadPct, setOverheadPct] = useState<number>(settings.overheadPct ?? 30);
  const [markupPct, setMarkupPct] = useState<number>(settings.markupPct ?? 40);
  const [expandedSpecs, setExpandedSpecs] = useState<Record<number, boolean>>({});

  const toggleScopeSpecs = (idx: number) => {
    setExpandedSpecs((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  const vatPct = quote.vatPct ?? settings.tax ?? 5;

  // Calculate live financial summary
  const totals = calculateQuotationTotals(quote.scopes, vatPct, overheadPct, markupPct);

  // Update customer and always replace Name, Phone, Contact Person, and Address from selected customer (clearing empty fields)
  const handleCustomerChange = (customerId: number) => {
    if (isReadOnly) return;
    markLocalEdit();
    const cust = customers.find((c) => c.id === customerId);
    setQuote((prev) => ({
      ...prev,
      customerId,
      customerName: cust?.name || '',
      customerPhone: cust?.phone || '',
      customerContactPerson: cust?.contactPerson || '',
      address: cust?.address || '',
    }));
  };

  // Scope mutations
  const handleAddScope = () => {
    if (isReadOnly) return;
    markLocalEdit();
    const newScope = createBlankScope(`Scope Item ${quote.scopes.length + 1}`);
    setQuote((prev) => ({
      ...prev,
      scopes: [...prev.scopes, newScope],
    }));
  };

  const handleDeleteScope = (scopeIndex: number) => {
    if (isReadOnly) return;
    if (quote.scopes.length <= 1) {
      return;
    }
    markLocalEdit();
    setQuote((prev) => ({
      ...prev,
      scopes: prev.scopes.filter((_, i) => i !== scopeIndex),
    }));
  };

  const handleUpdateScopeField = (
    scopeIndex: number,
    field: keyof ScopeItem,
    value: any
  ) => {
    if (isReadOnly) return;
    markLocalEdit();
    setQuote((prev) => {
      const nextScopes = [...prev.scopes];
      nextScopes[scopeIndex] = {
        ...nextScopes[scopeIndex],
        [field]: value,
      };
      return { ...prev, scopes: nextScopes };
    });
  };

  // Category mutations
  const handleAddCategory = (scopeIndex: number) => {
    if (isReadOnly) return;
    markLocalEdit();
    setQuote((prev) => {
      const nextScopes = [...prev.scopes];
      const targetScope = { ...nextScopes[scopeIndex] };
      targetScope.categories = [
        ...targetScope.categories,
        createBlankCategory(`Category ${targetScope.categories.length + 1}`),
      ];
      nextScopes[scopeIndex] = targetScope;
      return { ...prev, scopes: nextScopes };
    });
  };

  const handleDeleteCategory = (scopeIndex: number, catIndex: number) => {
    if (isReadOnly) return;
    markLocalEdit();
    setQuote((prev) => {
      const nextScopes = [...prev.scopes];
      const targetScope = { ...nextScopes[scopeIndex] };
      if (targetScope.categories.length <= 1) {
        return prev;
      }
      targetScope.categories = targetScope.categories.filter((_, i) => i !== catIndex);
      nextScopes[scopeIndex] = targetScope;
      return { ...prev, scopes: nextScopes };
    });
  };

  const handleUpdateCategoryName = (scopeIndex: number, catIndex: number, name: string) => {
    if (isReadOnly) return;
    markLocalEdit();
    setQuote((prev) => {
      const nextScopes = [...prev.scopes];
      const targetScope = { ...nextScopes[scopeIndex] };
      const targetCats = [...targetScope.categories];
      targetCats[catIndex] = { ...targetCats[catIndex], name };
      targetScope.categories = targetCats;
      nextScopes[scopeIndex] = targetScope;
      return { ...prev, scopes: nextScopes };
    });
  };

  // Row mutations
  const handleAddBlankRow = (scopeIndex: number, catIndex: number) => {
    if (isReadOnly) return;
    markLocalEdit();
    setQuote((prev) => {
      const nextScopes = [...prev.scopes];
      const targetScope = { ...nextScopes[scopeIndex] };
      const targetCats = [...targetScope.categories];
      const targetRows = [...targetCats[catIndex].rows, createBlankRow('', 1, 0, 'pcs')];
      targetCats[catIndex] = { ...targetCats[catIndex], rows: targetRows };
      targetScope.categories = targetCats;
      nextScopes[scopeIndex] = targetScope;
      return { ...prev, scopes: nextScopes };
    });
  };

  const handleDeleteRow = (scopeIndex: number, catIndex: number, rowIndex: number) => {
    if (isReadOnly) return;
    markLocalEdit();
    setQuote((prev) => {
      const nextScopes = [...prev.scopes];
      const targetScope = { ...nextScopes[scopeIndex] };
      const targetCats = [...targetScope.categories];
      if (targetCats[catIndex].rows.length <= 1) {
        targetCats[catIndex].rows = [createBlankRow('', 1, 0, 'pcs')];
      } else {
        targetCats[catIndex].rows = targetCats[catIndex].rows.filter((_, i) => i !== rowIndex);
      }
      targetScope.categories = targetCats;
      nextScopes[scopeIndex] = targetScope;
      return { ...prev, scopes: nextScopes };
    });
  };

  const handleUpdateRowField = (
    scopeIndex: number,
    catIndex: number,
    rowIndex: number,
    field: keyof CategoryRowItem,
    value: any
  ) => {
    if (isReadOnly) return;
    markLocalEdit();
    setQuote((prev) => {
      const nextScopes = [...prev.scopes];
      const targetScope = { ...nextScopes[scopeIndex] };
      const targetCats = [...targetScope.categories];
      const targetRows = [...targetCats[catIndex].rows];
      targetRows[rowIndex] = {
        ...targetRows[rowIndex],
        [field]: value,
      };
      targetCats[catIndex] = { ...targetCats[catIndex], rows: targetRows };
      targetScope.categories = targetCats;
      nextScopes[scopeIndex] = targetScope;
      return { ...prev, scopes: nextScopes };
    });
  };

  // Select item from library for a row (auto-fills description, unit, and unit cost!)
  const handleSelectProductForRow = (
    scopeIndex: number,
    catIndex: number,
    rowIndex: number,
    productId: string
  ) => {
    if (isReadOnly) return;
    const prod = products.find((p) => p.id === productId);
    if (!prod) return;

    markLocalEdit();
    setQuote((prev) => {
      const nextScopes = [...prev.scopes];
      const targetScope = { ...nextScopes[scopeIndex] };
      const targetCats = [...targetScope.categories];
      const targetRows = [...targetCats[catIndex].rows];

      targetRows[rowIndex] = {
        ...targetRows[rowIndex],
        productId: prod.id,
        productCode: prod.code,
        desc: prod.desc,
        unit: prod.unit || 'pcs',
        cost: prod.price,
      };

      targetCats[catIndex] = { ...targetCats[catIndex], rows: targetRows };
      targetScope.categories = targetCats;
      nextScopes[scopeIndex] = targetScope;
      return { ...prev, scopes: nextScopes };
    });
  };

  // Open modal to add multiple library products into a category
  const handleOpenPickerForCategory = (scopeIndex: number, catIndex: number) => {
    if (isReadOnly) return;
    setPickerTarget({ scopeIndex, catIndex });
    setPickerModalOpen(true);
  };

  // Handle items selected from the modal
  const handleInsertSelectedProducts = (selectedProducts: Product[]) => {
    if (isReadOnly || !pickerTarget || selectedProducts.length === 0) return;
    const { scopeIndex, catIndex } = pickerTarget;

    markLocalEdit();
    setQuote((prev) => {
      const nextScopes = [...prev.scopes];
      const targetScope = { ...nextScopes[scopeIndex] };
      const targetCats = [...targetScope.categories];
      const currentRows = [...targetCats[catIndex].rows];

      const cleanedRows =
        currentRows.length === 1 && !currentRows[0].desc && currentRows[0].cost === 0
          ? []
          : currentRows;

      const newRows: CategoryRowItem[] = selectedProducts.map((prod) => ({
        id: 'row_' + Math.random().toString(36).substring(2, 9),
        productId: prod.id,
        productCode: prod.code,
        desc: prod.desc,
        qty: 1,
        cost: prod.price,
        unit: prod.unit || 'pcs',
      }));

      targetCats[catIndex] = {
        ...targetCats[catIndex],
        rows: [...cleanedRows, ...newRows],
      };
      targetScope.categories = targetCats;
      nextScopes[scopeIndex] = targetScope;
      return { ...prev, scopes: nextScopes };
    });
  };

  // Build normalized quotation payload
  const getCurrentQuotationPayload = (): Quotation => {
    const activeSalesPerson =
      salesPersonMode === 'Other' ? salesPersonCustom.trim() || 'Team Member' : salesPersonMode;

    return {
      ...quote,
      salesPerson: activeSalesPerson,
      subtotal: totals.subtotal,
      vatPct: totals.vatPct,
      vatAmount: totals.vatAmount,
      total: totals.grandTotal,
      updatedAt: new Date().toISOString(),
    };
  };

  // Automatic background save to Cloud Firestore whenever editable fields change
  const autoSaveCallbackRef = useRef(onAutoSaveQuotation);
  autoSaveCallbackRef.current = onAutoSaveQuotation;
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (isReadOnly || !hasLocalEditsRef.current) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }
    autoSaveTimerRef.current = setTimeout(() => {
      autoSaveTimerRef.current = null;
      const payload = getCurrentQuotationPayload();
      lastRemoteUpdatedAtRef.current = payload.updatedAt;
      hasLocalEditsRef.current = false;
      autoSaveCallbackRef.current(payload);
    }, 750);
    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
    };
  }, [quote, salesPersonMode, salesPersonCustom, overheadPct, markupPct, isReadOnly]);

  const handleManualSave = async () => {
    if (isReadOnly || isSaving) return;
    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
      autoSaveTimerRef.current = null;
    }
    setIsSaving(true);
    setJustSaved(false);
    const payload = getCurrentQuotationPayload();
    lastRemoteUpdatedAtRef.current = payload.updatedAt;
    hasLocalEditsRef.current = false;
    try {
      const ok = await onAutoSaveQuotation(payload, true);
      if (ok !== false) {
        setJustSaved(true);
        setTimeout(() => setJustSaved(false), 2500);
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handlePrint = () => {
    const payload = getCurrentQuotationPayload();
    if (!isReadOnly && hasLocalEditsRef.current) {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
        autoSaveTimerRef.current = null;
      }
      lastRemoteUpdatedAtRef.current = payload.updatedAt;
      hasLocalEditsRef.current = false;
      void onAutoSaveQuotation(payload, false);
    }
    onPrintQuote(payload);
  };

  const targetCategoryName =
    pickerTarget !== null
      ? `${quote.scopes[pickerTarget.scopeIndex]?.name || 'Scope'} → ${
          quote.scopes[pickerTarget.scopeIndex]?.categories[pickerTarget.catIndex]?.name || 'Category'
        }`
      : 'Category';

  return (
    <div className="p-2.5 sm:p-5 md:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-6">
      {/* View-Only Banner when viewing another team member's quotation */}
      {isReadOnly && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start sm:items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-amber-100 text-amber-800 border border-amber-300 flex items-center justify-center shrink-0">
              <Eye className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-amber-950">
                View-Only Mode — Created by {quote.salesPerson || 'Team Member'} ({quote.quoteNo})
              </h3>
              <p className="text-[11px] text-amber-800 mt-0.5">
                Only the creator or an administrator can edit this quotation. You can inspect all items, print/export PDF, or duplicate it under your own quotation number.
              </p>
            </div>
          </div>
          {onDuplicateQuote && (
            <button
              type="button"
              onClick={() => onDuplicateQuote(quote)}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs font-bold text-white bg-amber-700 hover:bg-amber-800 rounded-lg transition-colors cursor-pointer shrink-0"
            >
              <Copy className="w-3.5 h-3.5" />
              Duplicate as My Quote
            </button>
          )}
        </div>
      )}

      {/* Quotation Header & Master Details Card */}
      <section className="bg-white rounded-xl shadow-sm border border-slate-200 p-3.5 sm:p-5 md:p-6 space-y-4 sm:space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 pb-3 sm:pb-4 gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-blue-50 text-blue-600 border border-blue-200 flex items-center justify-center font-bold">
              QT
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">Quotation Information</h2>
              <p className="text-xs text-slate-500">Customer reference and validity details</p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2.5 bg-blue-50/70 px-3 py-1.5 rounded-xl border border-blue-200">
            <label htmlFor="quotation-number-input" className="text-xs font-bold text-blue-950 flex items-center gap-1 shrink-0">
              {isQuoteNoUnlocked && !isReadOnly ? (
                <Unlock className="w-3 h-3 text-emerald-700" />
              ) : (
                <Lock className="w-3 h-3 text-blue-700" />
              )}
              <span>Quotation No:</span>
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="quotation-number-input"
                type="text"
                value={quote.quoteNo}
                disabled={isReadOnly || !isQuoteNoUnlocked}
                onChange={(e) => {
                  if (isReadOnly || !isQuoteNoUnlocked) return;
                  markLocalEdit();
                  setQuote({ ...quote, quoteNo: e.target.value });
                }}
                placeholder="e.g. QT-2026-00045"
                className="px-2.5 py-1 text-xs sm:text-sm font-mono font-extrabold text-blue-900 bg-white border border-blue-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600 shadow-2xs min-w-[150px] sm:min-w-[170px] disabled:bg-blue-50/60 disabled:text-blue-950 disabled:cursor-not-allowed"
                title={
                  isReadOnly
                    ? 'View-only quotation'
                    : isQuoteNoUnlocked
                      ? 'Editable — click Lock when finished'
                      : 'Locked — click Unlock to edit quotation number'
                }
              />
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => setIsQuoteNoUnlocked((prev) => !prev)}
                  title={isQuoteNoUnlocked ? 'Lock quotation number' : 'Unlock to edit quotation number'}
                  className={`px-2 py-1 text-[11px] font-bold rounded-lg border flex items-center gap-1 transition-colors cursor-pointer ${
                    isQuoteNoUnlocked
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-300 hover:bg-emerald-100'
                      : 'bg-white text-blue-800 border-blue-200 hover:bg-blue-100'
                  }`}
                >
                  {isQuoteNoUnlocked ? (
                    <>
                      <Lock className="w-3 h-3" />
                      <span>Lock</span>
                    </>
                  ) : (
                    <>
                      <Unlock className="w-3 h-3" />
                      <span>Unlock</span>
                    </>
                  )}
                </button>
              )}
              {!isReadOnly && isQuoteNoUnlocked && (
                <button
                  type="button"
                  onClick={() => {
                    markLocalEdit();
                    const seq = Math.floor(1000 + Math.random() * 9000);
                    const activeUser = users.find((u) => u.id === currentUserId);
                    const prefix = (activeUser?.quotePrefix || settings.quotePrefix || 'QT').trim();
                    const generated = `${prefix}-${new Date().getFullYear()}-${String(seq).padStart(5, '0')}`;
                    setQuote({ ...quote, quoteNo: generated });
                  }}
                  title="Regenerate standard quotation number sequence"
                  className="p-1.5 text-slate-500 hover:text-blue-700 hover:bg-blue-100 rounded-lg border border-blue-200 bg-white transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>

        <fieldset disabled={isReadOnly} className="contents">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {/* Customer Selection (Directory) */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-slate-700">
                Select Customer <span className="text-red-500">*</span>
              </label>
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={onOpenCustomerModal}
                  className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" /> New Customer
                </button>
              )}
            </div>
            <select
              value={quote.customerId}
              onChange={(e) => handleCustomerChange(Number(e.target.value))}
              className="w-full px-3 py-2 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 disabled:opacity-75"
            >
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.contactPerson ? ` — ${c.contactPerson}` : ''}
                </option>
              ))}
            </select>
          </div>

          {/* Project Reference */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Project / Job Reference
            </label>
            <input
              type="text"
              value={quote.project}
              onChange={(e) => {
                markLocalEdit();
                setQuote({ ...quote, project: e.target.value });
              }}
              placeholder="e.g. Marina Bay Tower - Glazing Package"
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 disabled:opacity-75"
            />
          </div>

          {/* Currency */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Currency</label>
            <select
              value={quote.currency}
              onChange={(e) => {
                markLocalEdit();
                setQuote({ ...quote, currency: e.target.value });
              }}
              className="w-full px-3 py-2 text-xs font-semibold bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 disabled:opacity-75"
            >
              <option value="AED">AED — United Arab Emirates Dirham</option>
              <option value="USD">USD — US Dollar ($)</option>
              <option value="EUR">EUR — Euro (€)</option>
              <option value="GBP">GBP — British Pound (£)</option>
              <option value="SAR">SAR — Saudi Riyal</option>
              <option value="QAR">QAR — Qatari Riyal</option>
            </select>
          </div>

          {/* Editable Quotation Client Name */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Client / Company Name
            </label>
            <input
              type="text"
              value={quote.customerName || ''}
              onChange={(e) => {
                markLocalEdit();
                setQuote({ ...quote, customerName: e.target.value });
              }}
              placeholder="Client or company name on quotation..."
              className="w-full px-3 py-2 text-xs font-medium bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 disabled:opacity-75"
            />
          </div>

          {/* Editable Quotation Phone Number */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Phone Number
            </label>
            <input
              type="text"
              value={quote.customerPhone || ''}
              onChange={(e) => {
                markLocalEdit();
                setQuote({ ...quote, customerPhone: e.target.value });
              }}
              placeholder="+971 50 000 0000"
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 disabled:opacity-75"
            />
          </div>

          {/* Editable Contact Person / Attn (Optional) */}
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Contact Person / Attn <span className="text-slate-400 font-normal">(Optional)</span>
            </label>
            <input
              type="text"
              value={quote.customerContactPerson || ''}
              onChange={(e) => {
                markLocalEdit();
                setQuote({ ...quote, customerContactPerson: e.target.value });
              }}
              placeholder="e.g. Eng. Ahmed Hassan"
              className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 disabled:opacity-75"
            />
          </div>

          {/* Address / Location */}
          <div className="md:col-span-2">
            <label className="block text-xs font-bold text-slate-700 mb-1.5">
              Address / Location
            </label>
            <textarea
              rows={2}
              value={quote.address}
              onChange={(e) => {
                markLocalEdit();
                setQuote({ ...quote, address: e.target.value });
              }}
              placeholder="Area, villa/building, city (leave blank if not applicable)..."
              className="w-full p-2.5 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 resize-none disabled:opacity-75"
            />
          </div>

          {/* Dates & Sales Rep */}
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Quote Date</label>
                <input
                  type="date"
                  value={quote.date}
                  onChange={(e) => {
                    markLocalEdit();
                    setQuote({ ...quote, date: e.target.value });
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg disabled:opacity-75"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Valid Until</label>
                <input
                  type="date"
                  value={quote.validUntil}
                  onChange={(e) => {
                    markLocalEdit();
                    setQuote({ ...quote, validUntil: e.target.value });
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg disabled:opacity-75"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-bold text-slate-600 flex items-center gap-1">
                  {!isAdmin && <Lock className="w-3 h-3 text-slate-400" />}
                  <span>Estimator / Sales Person</span>
                </label>
                {onOpenUserModal && isAdmin && (
                  <button
                    type="button"
                    onClick={onOpenUserModal}
                    className="text-[10px] text-blue-600 hover:text-blue-800 font-semibold cursor-pointer"
                  >
                    Manage Team
                  </button>
                )}
              </div>
              <div className="flex gap-2">
                <select
                  value={salesPersonMode}
                  disabled={!isAdmin || isReadOnly}
                  onChange={(e) => {
                    if (!isAdmin || isReadOnly) return;
                    const val = e.target.value;
                    if (val === '__manage__') {
                      if (onOpenUserModal) onOpenUserModal();
                      return;
                    }
                    markLocalEdit();
                    setSalesPersonMode(val);
                    if (val !== 'Other') {
                      setQuote((prev) => ({ ...prev, salesPerson: val }));
                    } else if (salesPersonCustom) {
                      setQuote((prev) => ({ ...prev, salesPerson: salesPersonCustom }));
                    }
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg font-medium disabled:opacity-75 disabled:cursor-not-allowed"
                >
                  {users && users.length > 0 ? (
                    users.map((u) => (
                      <option key={u.id} value={u.name}>
                        {u.name} ({u.role})
                      </option>
                    ))
                  ) : (
                    <>
                      <option value="Adel">Adel (Managing Estimator)</option>
                      <option value="Touch Of Wood Sales Team">Touch Of Wood Sales Team</option>
                    </>
                  )}
                  <option value="Other">Custom Estimator Name...</option>
                  {isAdmin && <option value="__manage__">Manage Team Members...</option>}
                </select>
                {salesPersonMode === 'Other' && (
                  <input
                    type="text"
                    value={salesPersonCustom}
                    disabled={!isAdmin || isReadOnly}
                    onChange={(e) => {
                      if (!isAdmin || isReadOnly) return;
                      const val = e.target.value;
                      markLocalEdit();
                      setSalesPersonCustom(val);
                      setQuote((prev) => ({ ...prev, salesPerson: val }));
                    }}
                    placeholder="Enter name"
                    className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg disabled:opacity-75"
                  />
                )}
              </div>
            </div>
          </div>
        </div>
        </fieldset>
      </section>

      {/* Main Costing Workspace Tabs */}
      <section className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        {/* Tab Switcher */}
        <div className="flex border-b border-slate-200 bg-slate-50/70 px-2 sm:px-6 pt-2 sm:pt-3 overflow-x-auto no-scrollbar">
          <button
            type="button"
            onClick={() => setActiveTab('internal')}
            className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-5 py-2.5 sm:py-3 text-xs font-bold border-b-2 transition-all cursor-pointer shrink-0 ${
              activeTab === 'internal'
                ? 'border-blue-600 text-blue-700 bg-white rounded-t-lg shadow-xs'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-blue-100 text-blue-700 flex items-center justify-center text-[10px] font-extrabold shrink-0">
              1
            </span>
            <span className="hidden sm:inline">Internal Costing &amp; Estimation (Sales &amp; Production)</span>
            <span className="sm:hidden">1. Scope Costing</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('client')}
            className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-5 py-2.5 sm:py-3 text-xs font-bold border-b-2 transition-all cursor-pointer shrink-0 ${
              activeTab === 'client'
                ? 'border-blue-600 text-blue-700 bg-white rounded-t-lg shadow-xs'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center text-[10px] font-extrabold shrink-0">
              2
            </span>
            <span className="hidden sm:inline">Client Quotation (Final Review &amp; Client Pricing)</span>
            <span className="sm:hidden">2. Client Quote</span>
          </button>
        </div>

        {/* Tab 1: Internal Costing & Estimation (Option 1: Classic Hierarchical WBS Excel Sheet) */}
        {activeTab === 'internal' && (
          <fieldset disabled={isReadOnly} className="contents">
            <InternalCostingSpreadsheet
              quote={quote}
              products={products}
              overheadPct={overheadPct}
              setOverheadPct={(pct) => {
                if (isReadOnly) return;
                markLocalEdit();
                setOverheadPct(pct);
              }}
              markupPct={markupPct}
              setMarkupPct={(pct) => {
                if (isReadOnly) return;
                markLocalEdit();
                setMarkupPct(pct);
              }}
              expandedSpecs={expandedSpecs}
              toggleScopeSpecs={toggleScopeSpecs}
              onOpenPickerForCategory={handleOpenPickerForCategory}
              onAddScope={handleAddScope}
              onDeleteScope={handleDeleteScope}
              onUpdateScopeField={handleUpdateScopeField}
              onScopePhotoUpload={handleScopePhotoUpload}
              onRemoveScopePhoto={handleRemoveScopePhoto}
              onAddCategory={handleAddCategory}
              onDeleteCategory={handleDeleteCategory}
              onUpdateCategoryName={handleUpdateCategoryName}
              onAddBlankRow={handleAddBlankRow}
              onDeleteRow={handleDeleteRow}
              onUpdateRowField={handleUpdateRowField}
              onSelectProductForRow={handleSelectProductForRow}
            />
          </fieldset>
        )}

        {/* Tab 2: Client Quotation (Consolidated Line Items & Pricing) */}
        {activeTab === 'client' && (
          <div className="p-6 space-y-6">
            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200">
              <h3 className="text-sm font-bold text-slate-900">Client-Facing Line Items</h3>
              <p className="text-xs text-slate-500 mt-1">
                Each internal scope is automatically consolidated into a professional line item.
                Your salesperson can accept the suggested price (inc. {overheadPct}% overheads and{' '}
                {markupPct}% markup) or manually override the final client rate below.
              </p>
            </div>

            {/* Full-Width Client Items Table */}
            <div className="space-y-4">
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-2xs">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-[11px] font-bold text-slate-600 uppercase tracking-wider border-b border-slate-200">
                      <th className="py-3 px-3 w-10 text-center">#</th>
                      <th className="py-3 px-4">Scope Description</th>
                      <th className="py-3 px-3 w-20 text-center">Qty</th>
                      <th className="py-3 px-3 w-20 text-center">Unit</th>
                      <th className="py-3 px-4 w-40 text-right">
                        Suggested Unit Price
                        <span className="block text-[10px] text-slate-400 font-normal">
                          (+{markupPct}% markup)
                        </span>
                      </th>
                      <th className="py-3 px-4 w-44 text-left">
                        Final Client Price
                        <span className="block text-[10px] text-emerald-600 font-normal">
                          (Manual Override)
                        </span>
                      </th>
                      <th className="py-3 px-4 w-36 text-right">Total ({quote.currency})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {quote.scopes.map((scope, scopeIndex) => {
                      const suggestedPrice = calculateScopeSuggestedPrice(
                        scope,
                        overheadPct,
                        markupPct
                      );
                      const finalUnitPrice = getScopeFinalUnitPrice(scope, overheadPct, markupPct);
                      const lineTotal = calculateScopeLineTotal(scope, overheadPct, markupPct);

                      return (
                        <tr key={scope.id} className="hover:bg-slate-50/70 transition-colors">
                          <td className="py-3.5 px-3 text-center font-bold text-slate-500">
                            {scopeIndex + 1}
                          </td>
                          <td className="py-3.5 px-4">
                            <div className="font-bold text-slate-900 text-sm">{scope.name}</div>
                            {scope.description ? (
                              <div className="bg-slate-50/80 p-2.5 rounded-lg border border-slate-200/70 mt-1.5">
                                <FormattedDescription description={scope.description} />
                              </div>
                            ) : (
                              <div className="text-[11px] text-slate-400 italic mt-0.5">
                                No technical description added (will only print title)
                              </div>
                            )}

                            {/* Scope Photo Attached Preview in Tab 2 */}
                            {scope.photoUrl && (
                              <div className="mt-2 flex items-center gap-3 p-2 bg-slate-50/90 rounded-lg border border-slate-200 max-w-sm">
                                <div className="w-14 h-14 bg-white rounded border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center p-0.5 shadow-2xs">
                                  <img
                                    src={scope.photoUrl}
                                    alt={scope.photoCaption || scope.name}
                                    className="max-h-full max-w-full object-contain"
                                    referrerPolicy="no-referrer"
                                  />
                                </div>
                                <div className="text-[10px] text-slate-600 min-w-0">
                                  <div className="font-bold text-slate-800 flex items-center gap-1">
                                    <ImageIcon className="w-3 h-3 text-amber-700 shrink-0" />
                                    Scope Visual Attached
                                  </div>
                                  <div className="text-slate-500 truncate mt-0.5" title={scope.photoCaption}>
                                    {scope.photoCaption || 'Reference drawing / photo'}
                                  </div>
                                </div>
                              </div>
                            )}

                            <div className="text-[10px] text-slate-400 mt-1.5 flex items-center gap-1">
                              <span className="font-semibold">Categories:</span>
                              {scope.categories.map((c) => c.name).filter(Boolean).join(' • ')}
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-center font-bold text-slate-800 text-sm">
                            {scope.qty}
                          </td>
                          <td className="py-3.5 px-3 text-center text-slate-600 font-medium">{scope.unit}</td>
                          <td className="py-3.5 px-4 text-right font-mono font-semibold text-slate-600">
                            {formatMoney(suggestedPrice)}
                          </td>
                          <td className="py-3.5 px-4">
                            {(() => {
                              const effectivePrice =
                                scope.clientPrice !== null && scope.clientPrice !== undefined
                                  ? scope.clientPrice
                                  : Number(suggestedPrice.toFixed(2));
                              return (
                                <input
                                  type="number"
                                  dir="ltr"
                                  min="0"
                                  step="0.01"
                                  disabled={isReadOnly}
                                  value={effectivePrice === 0 ? '' : effectivePrice}
                                  onFocus={(e) => e.currentTarget.select()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    if (raw === '') {
                                      handleUpdateScopeField(scopeIndex, 'clientPrice', null);
                                      return;
                                    }
                                    const parsed = parseFloat(raw);
                                    handleUpdateScopeField(
                                      scopeIndex,
                                      'clientPrice',
                                      Number.isFinite(parsed) ? Math.max(0, parsed) : 0
                                    );
                                  }}
                                  placeholder={formatMoney(suggestedPrice)}
                                  className="w-full px-3 py-1.5 text-xs font-mono font-bold text-left text-emerald-700 bg-emerald-50/50 border border-emerald-300 rounded-lg focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 shadow-2xs disabled:opacity-75 disabled:cursor-not-allowed"
                                />
                              );
                            })()}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono font-bold text-slate-900 text-sm">
                            {formatMoney(lineTotal)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Financial Calculation Summary (Moved Down Below Table) */}
            <div className="bg-slate-50/90 rounded-xl border border-slate-200 p-5 sm:p-6 space-y-5 shadow-2xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-200 pb-4 gap-3">
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-full bg-blue-600 inline-block"></span>
                    <span>Financial Summary &amp; Milestone Rates</span>
                  </h4>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Consolidated subtotal, VAT calculation, and automated payment milestone schedule
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {!isReadOnly && (
                    <button
                      type="button"
                      onClick={() => void handleManualSave()}
                      disabled={isSaving}
                      className={`px-4 py-2.5 text-xs font-bold rounded-lg flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer disabled:opacity-70 ${
                        justSaved
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : 'bg-blue-600 hover:bg-blue-700 text-white'
                      }`}
                    >
                      {isSaving ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : justSaved ? (
                        <Check className="w-4 h-4" />
                      ) : (
                        <Save className="w-4 h-4" />
                      )}
                      <span>{isSaving ? 'Saving...' : justSaved ? 'Saved' : 'Save Quotation'}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handlePrint}
                    className="px-5 py-2.5 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg flex items-center justify-center gap-2 shadow-sm transition-colors cursor-pointer shrink-0"
                  >
                    <Printer className="w-4 h-4" />
                    <span>Preview &amp; Print Quotation</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                {/* Left Card: Subtotal, VAT, Grand Total */}
                <div className="lg:col-span-5 bg-white p-4 rounded-xl border border-slate-200 shadow-2xs space-y-3">
                  <div className="flex justify-between text-xs text-slate-600">
                    <span className="font-medium">Subtotal:</span>
                    <span className="font-mono font-bold text-slate-900">
                      {formatMoney(totals.subtotal)} {quote.currency}
                    </span>
                  </div>

                  <div className="flex justify-between items-center text-xs text-slate-600">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium">VAT:</span>
                      <input
                        type="number"
                        dir="ltr"
                        min="0"
                        step="0.1"
                        disabled={isReadOnly}
                        value={quote.vatPct === 0 ? '' : quote.vatPct}
                        placeholder="0"
                        onFocus={(e) => e.target.select()}
                        onChange={(e) => {
                          if (isReadOnly) return;
                          markLocalEdit();
                          const v = e.target.value;
                          setQuote({
                            ...quote,
                            vatPct: v === '' ? 0 : Math.max(0, parseFloat(v) || 0),
                          });
                        }}
                        className="w-14 px-2 py-0.5 text-xs text-left font-mono font-bold bg-slate-50 border border-slate-300 rounded focus:bg-white focus:ring-1 focus:ring-blue-500 disabled:opacity-75"
                      />
                      <span className="font-bold">%</span>
                    </div>
                    <span className="font-mono font-bold text-slate-900">
                      {formatMoney(totals.vatAmount)} {quote.currency}
                    </span>
                  </div>

                  <div className="border-t-2 border-slate-900 pt-2.5 flex justify-between items-baseline font-bold text-slate-900">
                    <span className="text-sm uppercase tracking-wide">Grand Total:</span>
                    <div className="text-right">
                      <span className="text-xl sm:text-2xl font-mono text-blue-700 font-black">
                        {formatMoney(totals.grandTotal)}
                      </span>
                      <span className="text-xs text-slate-500 ml-1.5 font-bold">
                        {quote.currency}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Right Card: Payment Timeline Milestone Rates */}
                <div className="lg:col-span-7 bg-white p-4 rounded-xl border border-slate-200 shadow-2xs space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-amber-600" />
                      Payment Timeline Milestone Schedule
                    </span>
                    <span className="text-[10px] font-semibold text-slate-400">
                      Auto-Calculated Rates
                    </span>
                  </div>

                  {(() => {
                    const milestones = parsePaymentMilestones(quote.paymentTerms, totals.grandTotal);
                    return (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        {milestones.map((m, idx) => (
                          <div
                            key={idx}
                            className="bg-amber-50/70 border border-amber-200/80 rounded-lg p-2.5 flex flex-col justify-between"
                          >
                            <div className="flex items-start gap-1.5 mb-1.5">
                              <span className="font-bold text-amber-950 font-mono shrink-0 bg-amber-200/70 border border-amber-300/80 px-1.5 py-0.2 rounded text-[10px]">
                                {m.percent}%
                              </span>
                              <span className="text-slate-800 font-semibold text-[11px] leading-snug line-clamp-2" title={m.label}>
                                {m.label}
                              </span>
                            </div>
                            <div className="text-right pt-1.5 border-t border-amber-200/70 font-mono font-bold text-amber-950 text-xs">
                              {formatMoney(m.amount)} {quote.currency}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })()}

                  <div className="flex flex-wrap items-center justify-between pt-1.5 border-t border-slate-100 text-[10.5px] text-slate-500 gap-2">
                    <div>
                      <span className="font-semibold text-slate-700">Completion Timeline:</span>{' '}
                      <span>{quote.completionTerms || 'The timeline will be explained in the contract.'}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        document.getElementById('commercial-terms-section')?.scrollIntoView({ behavior: 'smooth' });
                      }}
                      className="text-blue-600 hover:text-blue-800 font-semibold cursor-pointer"
                    >
                      Edit Contract Terms Below ↓
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Direct Commercial Notes Editor in Client Quotation Tab */}
            <div className="bg-blue-50/40 rounded-xl border border-blue-200/90 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-bold text-blue-950 flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-600"></span>
                  Commercial Notes &amp; Special Conditions (Printed on Client Quotation)
                </label>
                <span className="text-[10px] text-blue-700 font-bold bg-white px-2 py-0.5 rounded border border-blue-200">
                  Syncs with Print &amp; Bottom Section
                </span>
              </div>
              <fieldset disabled={isReadOnly} className="contents">
              <textarea
                rows={4}
                value={quote.notes}
                onChange={(e) => {
                  markLocalEdit();
                  setQuote({ ...quote, notes: e.target.value });
                }}
                placeholder="Enter special scope notes, market fluctuation conditions, sample approval remarks, site access requirements, or client instructions..."
                className="w-full p-3 text-xs bg-white border border-blue-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 leading-relaxed text-slate-800 font-normal disabled:opacity-75"
              />
              {!isReadOnly && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] text-slate-500 font-semibold">Quick Presets:</span>
                    <button
                      type="button"
                      onClick={() => {
                        markLocalEdit();
                        setQuote((prev) => ({ ...prev, notes: DEFAULT_COMMERCIAL_CLAUSE }));
                      }}
                      className="px-2.5 py-1 text-[11px] bg-blue-600 hover:bg-blue-700 text-white rounded font-medium cursor-pointer shadow-2xs transition-colors"
                    >
                      Market Fluctuation &amp; Delay Clause
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        markLocalEdit();
                        setQuote((prev) => ({
                          ...prev,
                          notes:
                            '• Material Availability: Market availability is highly fluctuated; please decide promptly on existing materials with supplier re-check.\n• Approval Timeline: Delay in confirming shop drawings and finish samples will cause price adjustments according to current supplier rates.',
                        }));
                      }}
                      className="px-2.5 py-1 text-[11px] bg-white hover:bg-slate-100 text-slate-700 rounded border border-slate-300 font-medium cursor-pointer transition-colors"
                    >
                      Material &amp; Sample Notice
                    </button>
                  </div>
                  {quote.notes && (
                    <button
                      type="button"
                      onClick={() => {
                        markLocalEdit();
                        setQuote((prev) => ({ ...prev, notes: '' }));
                      }}
                      className="text-[11px] text-red-600 hover:text-red-800 font-medium cursor-pointer"
                    >
                      Clear Notes
                    </button>
                  )}
                </div>
              )}
              </fieldset>
            </div>
          </div>
        )}
      </section>

      {/* Commercial Terms & Notes Section */}
      <section id="commercial-terms-section" className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="bg-slate-50 border-b border-slate-200 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-blue-50 text-blue-700 rounded-lg">
              <FileCheck2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Commercial Notes, Payment Terms &amp; Contract Conditions
              </h3>
              <p className="text-xs text-slate-500">
                All details entered here are directly printed onto the official quotation document &amp; PDF
              </p>
            </div>
          </div>

          {/* Quick Reset to Company Defaults */}
          {!isReadOnly && (
            <button
              type="button"
              onClick={() => {
                markLocalEdit();
                setQuote((prev) => ({
                  ...prev,
                  paymentTerms: sanitizePaymentTerms(settings.paymentTerms),
                  completionTerms:
                    settings.completionTerms ||
                    'The timeline will be explained in the contract.',
                  notes: settings.defaultNotes || prev.notes,
                  terms: sanitizeStandardTerms(settings.defaultTerms || prev.terms),
                }));
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg shadow-2xs transition-colors cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
              Reset to Company Defaults
            </button>
          )}
        </div>

        <div className="p-6 space-y-6">
          <fieldset disabled={isReadOnly} className="contents">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Box 1: Commercial Notes & Special Conditions */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-full bg-blue-600"></span>
                  Commercial Notes &amp; Special Project Conditions
                </label>
                <span className="text-[10px] text-blue-700 uppercase font-bold bg-blue-50 px-2 py-0.5 rounded border border-blue-200">
                  Printed in Commercial Box
                </span>
              </div>

              {!isReadOnly &&
                quote.notes &&
                (quote.notes.includes('Payment Terms:') || quote.notes.includes('60% in advance')) &&
                quote.notes.includes('Completion of Works') && (
                  <div className="p-2.5 bg-amber-50 border border-amber-300 rounded-lg flex items-center justify-between text-xs text-amber-900 gap-2">
                    <span>
                      <strong>Notice:</strong> Old duplicate payment terms found in this notes field.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        markLocalEdit();
                        setQuote((prev) => ({ ...prev, notes: DEFAULT_COMMERCIAL_CLAUSE }));
                      }}
                      className="px-2.5 py-1 text-[11px] bg-amber-600 hover:bg-amber-700 text-white font-bold rounded cursor-pointer whitespace-nowrap shadow-2xs"
                    >
                      Replace with Market Fluctuation Clause
                    </button>
                  </div>
                )}

              <textarea
                rows={5}
                value={quote.notes}
                onChange={(e) => {
                  markLocalEdit();
                  setQuote({ ...quote, notes: e.target.value });
                }}
                placeholder="Enter special scope notes, market fluctuation conditions, sample approval remarks, site access requirements, or client instructions..."
                className="w-full p-3 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 leading-relaxed font-normal disabled:opacity-75"
              />

              {!isReadOnly && (
                <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] text-slate-400 font-semibold mr-0.5">Quick Presets:</span>
                    <button
                      type="button"
                      onClick={() => {
                        markLocalEdit();
                        setQuote((prev) => ({ ...prev, notes: DEFAULT_COMMERCIAL_CLAUSE }));
                      }}
                      className="px-2.5 py-0.5 text-[10.5px] bg-blue-50 hover:bg-blue-100 text-blue-800 rounded border border-blue-300 font-semibold cursor-pointer shadow-2xs transition-colors"
                    >
                      Market Fluctuation &amp; Delay Clause
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        markLocalEdit();
                        setQuote((prev) => ({
                          ...prev,
                          notes:
                            '• Material Availability: Market availability is highly fluctuated; please decide promptly on existing materials with supplier re-check.\n• Approval Timeline: Delay in confirming shop drawings and finish samples will cause price adjustments according to current supplier rates.',
                        }));
                      }}
                      className="px-2.5 py-0.5 text-[10.5px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded border border-slate-300 font-medium cursor-pointer transition-colors"
                    >
                      Material &amp; Sample Notice
                    </button>
                  </div>
                  {quote.notes && (
                    <button
                      type="button"
                      onClick={() => {
                        markLocalEdit();
                        setQuote((prev) => ({ ...prev, notes: '' }));
                      }}
                      className="text-[10.5px] text-red-600 hover:text-red-800 font-medium cursor-pointer"
                    >
                      Clear Notes
                    </button>
                  )}
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                Custom commercial notes are highlighted in an elegant blue box on official quotation prints and PDFs.
              </p>
            </div>

            {/* Box 2: Payment Terms & Milestones */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-amber-600" />
                  Payment Terms &amp; Milestones
                </label>
                <span className="text-[10px] text-amber-700 uppercase font-bold bg-amber-50 px-2 py-0.5 rounded border border-amber-200">
                  Printed in Payment Box
                </span>
              </div>
              <textarea
                rows={5}
                value={quote.paymentTerms || ''}
                onChange={(e) => {
                  markLocalEdit();
                  setQuote({ ...quote, paymentTerms: e.target.value });
                }}
                placeholder="1. 60% Advance Payment (Payable upon contract signing)&#10;2. 30% Second Payment (Payable prior to material delivery to site)&#10;3. 10% Final Payment (Upon issuance of the Finish Certificate)"
                className="w-full p-3 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-600 leading-relaxed font-mono disabled:opacity-75"
              />
              {!isReadOnly && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  <span className="text-[10px] text-slate-400 font-semibold mr-1">Quick Presets:</span>
                  <button
                    type="button"
                    onClick={() => {
                      markLocalEdit();
                      setQuote((prev) => ({
                        ...prev,
                        paymentTerms: DEFAULT_PAYMENT_TERMS,
                      }));
                    }}
                    className="px-2 py-0.5 text-[10.5px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded border border-slate-300 font-medium cursor-pointer"
                  >
                    60 / 30 / 10%
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      markLocalEdit();
                      setQuote((prev) => ({
                        ...prev,
                        paymentTerms:
                          '1. 50% Advance Payment (Payable upon contract signing)\n2. 40% Second Payment (Payable prior to material delivery to site)\n3. 10% Final Payment (Upon issuance of the Finish Certificate)',
                      }));
                    }}
                    className="px-2 py-0.5 text-[10.5px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded border border-slate-300 font-medium cursor-pointer"
                  >
                    50 / 40 / 10%
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      markLocalEdit();
                      setQuote((prev) => ({
                        ...prev,
                        paymentTerms:
                          '1. 70% Advance Payment (Payable upon contract signing)\n2. 30% Final Payment (Upon issuance of the Finish Certificate)',
                      }));
                    }}
                    className="px-2 py-0.5 text-[10.5px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded border border-slate-300 font-medium cursor-pointer"
                  >
                    70 / 30%
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      markLocalEdit();
                      setQuote((prev) => ({
                        ...prev,
                        paymentTerms: '1. 100% Advance Payment (Payable upon contract signing)',
                      }));
                    }}
                    className="px-2 py-0.5 text-[10.5px] bg-slate-100 hover:bg-slate-200 text-slate-700 rounded border border-slate-300 font-medium cursor-pointer"
                  >
                    100% Advance
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Box 3: Work Completion Timeline */}
          <div className="bg-amber-50/50 p-4 rounded-xl border border-amber-200/80 space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                <Calendar className="w-3.5 h-3.5 text-amber-700" />
                Completion of Works Schedule &amp; Production Timeline
              </label>
              <span className="text-[10px] text-amber-800 font-semibold">Printed on Bottom of Payment Box</span>
            </div>
            <input
              type="text"
              value={quote.completionTerms || ''}
              onChange={(e) => {
                markLocalEdit();
                setQuote({ ...quote, completionTerms: e.target.value });
              }}
              placeholder="The timeline will be explained in the contract."
              className="w-full px-3 py-2 text-xs bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-600 text-slate-800 font-medium disabled:opacity-75"
            />
          </div>
          </fieldset>

          {/* Box 4: Standard Contract Clauses & Terms */}
          <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50/50">
            <button
              type="button"
              onClick={() => setShowCustomTerms((prev) => !prev)}
              className="w-full px-4 py-3 bg-slate-50 hover:bg-slate-100 text-left flex items-center justify-between cursor-pointer border-b border-slate-200/60"
            >
              <div className="flex items-center gap-2">
                <FileCheck2 className="w-4 h-4 text-slate-600" />
                <span className="text-xs font-bold text-slate-800">
                  Standard Terms &amp; Conditions (11 Contract Clauses)
                </span>
                <span className="text-[10px] px-2 py-0.5 bg-slate-200/80 text-slate-700 font-bold rounded">
                  {showCustomTerms ? 'Hide' : isReadOnly ? 'View Clauses' : 'Click to Customize for this Quote'}
                </span>
              </div>
              {showCustomTerms ? <ChevronUp className="w-4 h-4 text-slate-500" /> : <ChevronDown className="w-4 h-4 text-slate-500" />}
            </button>

            {showCustomTerms && (
              <div className="p-4 bg-white space-y-2 border-t border-slate-200">
                <p className="text-[11px] text-slate-500">
                  Edit or add clauses specifically for this customer/quotation. Defaults to company standard terms.
                </p>
                <textarea
                  rows={8}
                  disabled={isReadOnly}
                  value={quote.terms || ''}
                  onChange={(e) => {
                    if (isReadOnly) return;
                    markLocalEdit();
                    setQuote({ ...quote, terms: e.target.value });
                  }}
                  placeholder="1. Our offer covers only the scope of works...&#10;2. This Quotation Based on your key plan..."
                  className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 leading-relaxed disabled:opacity-75"
                />
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Sticky Bottom Action Bar (All edits auto-save in the background) */}
      <div className="sticky bottom-4 z-20 bg-white/95 backdrop-blur-md p-4 rounded-xl border border-slate-200 shadow-xl flex flex-col sm:flex-row items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onReset}
            className="px-4 py-2 text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors cursor-pointer"
          >
            New Quotation
          </button>
          {isReadOnly && onDuplicateQuote && (
            <button
              type="button"
              onClick={() => onDuplicateQuote(quote)}
              className="px-4 py-2 text-xs font-bold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 rounded-lg flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              Duplicate as My Quote
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!isReadOnly && (
            <button
              type="button"
              onClick={() => void handleManualSave()}
              disabled={isSaving}
              className={`px-4 py-2 text-xs font-bold rounded-lg shadow-sm flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-70 ${
                justSaved
                  ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                  : 'bg-blue-600 hover:bg-blue-700 text-white'
              }`}
            >
              {isSaving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : justSaved ? (
                <Check className="w-4 h-4" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              {isSaving ? 'Saving...' : justSaved ? 'Saved' : 'Save Quotation'}
            </button>
          )}
          <button
            type="button"
            onClick={handlePrint}
            className="px-5 py-2 text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 rounded-lg shadow-md flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            Preview &amp; Print / PDF
          </button>
        </div>
      </div>

      {/* Product Picker Modal */}
      <ProductPickerModal
        isOpen={pickerModalOpen}
        onClose={() => setPickerModalOpen(false)}
        products={products}
        onSelectProducts={handleInsertSelectedProducts}
        targetCategoryName={targetCategoryName}
        onOpenNewProductModal={onOpenProductModal}
        currency={quote.currency}
      />
    </div>
  );
};
