import { AppDatabase } from '../types';

export const DEFAULT_COMPLETION_TIMELINE = 'The timeline will be explained in the contract.';
export const DEFAULT_COMPANY_PHONE = '+97126504708';

export const DEFAULT_PAYMENT_TERMS =
  '1. 60% Advance Payment (Payable upon contract signing)\n' +
  '2. 30% Second Payment (Payable prior to material delivery to site)\n' +
  '3. 10% Final Payment (Upon issuance of the Finish Certificate)';

export const DEFAULT_STANDARD_TERMS = `1. Our offer covers only the scope of works mentioned in the quotation based on the above Bill of Quantities and Any Additional items required and not mentioned above will be considered as a variation order.
2. This Quotation Based on your key plan, If any Different on site actual dimension it will Affect price.
3. This Quotation Based on your design, If any Different on the design will Affect price.
4. Excluded All civil works.
5. We should have 24/7 access to the project site and our team should be allowed to work at all hours.
6. The above proposal includes Supply and Installations.
7. All Electrical Work Extra Charge as per Site Condition.
8. Charging for delivery Sample and Pickup Sample (200 AED).
9. The accountability of the approval laminate sheet is on the client. Sample has to be confirmed for this work.
10. Please read the contract carefully.`;

export function sanitizeCompletionTerms(value?: string): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return DEFAULT_COMPLETION_TIMELINE;
  if (/^20\s+working\s+days\b/i.test(trimmed)) {
    return DEFAULT_COMPLETION_TIMELINE;
  }
  return trimmed;
}

export function sanitizePaymentTerms(value?: string): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return DEFAULT_PAYMENT_TERMS;
  const isLegacyDefault =
    /progressive\s+painting/i.test(trimmed) ||
    /progressive\s+bill\s+prior\s+delivery/i.test(trimmed) ||
    /along\s+with\s+the\s+order\s+confirmation/i.test(trimmed) ||
    /along\s+with\s+signed\s+quotation\s*&\s*order\s+confirmation/i.test(trimmed);
  if (isLegacyDefault) {
    return DEFAULT_PAYMENT_TERMS;
  }
  return trimmed;
}

const REMOVED_VENEER_CLAUSE_RE =
  /walnut,\s*oak,\s*ash|b(?:ee|ea)ch\s*veneer|another\s+select\s+veneer/i;

export function sanitizeStandardTerms(value?: string): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return DEFAULT_STANDARD_TERMS;
  if (!REMOVED_VENEER_CLAUSE_RE.test(trimmed)) {
    return trimmed;
  }
  const filtered = trimmed
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !REMOVED_VENEER_CLAUSE_RE.test(line));

  let seq = 1;
  return filtered
    .map((line) => {
      if (/^\d+\.\s*/.test(line)) {
        return line.replace(/^\d+\.\s*/, `${seq++}. `);
      }
      return line;
    })
    .join('\n');
}

export function sanitizeCompanyPhone(value?: string): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return DEFAULT_COMPANY_PHONE;
  const digitsOnly = trimmed.replace(/\s+/g, '');
  if (
    digitsOnly === '+97125501234' ||
    digitsOnly === '97125501234' ||
    digitsOnly === '+97126504708' ||
    digitsOnly === '97126504708'
  ) {
    return DEFAULT_COMPANY_PHONE;
  }
  return trimmed;
}

export function exportDatabaseBackup(db: AppDatabase): void {
  const jsonStr = JSON.stringify(db, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `docusuit-v2-backup-${new Date().toISOString().split('T')[0]}.json`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(url);
    if (a.parentNode) a.parentNode.removeChild(a);
  }, 1000);
}
