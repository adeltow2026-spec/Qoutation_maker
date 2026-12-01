# DocuSuit V2 Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Default Deny**: Every unmatched path under `/databases/{database}/documents` is strictly denied for all reads and writes.
2. **Email Verification Mandatory**: Every read/write by any authenticated user requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Bootstrapped Admin**: `adel.tow.2026@gmail.com` (with `email_verified == true`) or UIDs present in `/admins/{uid}` have full admin privileges.
4. **Team Membership Gate**: Only approved team members (having an approved `/teamDirectory/{uid}` record) or Admin can access shared company data (`settings`, `customers`, `products`, `quotations`, `documentSuites`, `photos`).
5. **View-Only Team Access & Ownership Locking**:
   - Approved team members may `get`/`list` all `quotations` and `documentSuites` in workspace `tow_main`.
   - Only the creator (`existing().ownerUid == request.auth.uid`) or Admin may `update` or `delete` a quotation or document suite.
   - Non-admin creators **cannot** modify `ownerUid`, `ownerEmail`, `quoteNo`, `salesPerson`, or `serverCreatedAt` on a quotation after creation.
   - Non-admin creators **cannot** modify `ownerUid`, `ownerEmail`, `contract.contractNo`, or `serverCreatedAt` on a document suite after creation.
6. **PII Isolation**: `/users/{uid}` (containing personal email and phone) is strictly readable/writable only by `uid == request.auth.uid` or Admin. Team-visible display info lives in `/teamDirectory/{uid}` without PII.
7. **Photo Separation**: All photos are stored as standalone `/photos/{photoId}` documents (`dataUrl.size() <= 900000`) with `ownerUid == request.auth.uid`, keeping parent quotation/suite documents far below Firestore's 1 MB limit.
8. **Admin-Protected Company Settings**: Only Admin can modify letterhead, pricing defaults, contract locked fees, or UAE public holidays in `/settings/company`. Approved team members may only increment sequential counters (`nextQuote`, `nextCustomer`, `nextContract`, `updatedAt`).

## 2. The "Dirty Dozen" Attack Payloads (All MUST Return `PERMISSION_DENIED`)
1. **Unverified Admin Email Spoof**: Auth token has `email: "adel.tow.2026@gmail.com"` with `email_verified: false` attempting read/write on `/settings/company`.
2. **Self-Role Escalation on Registration**: Regular user creating `/teamDirectory/{uid}` with `{ approved: true, isAdmin: true }`.
3. **Shadow / Ghost Field Injection**: Owner updating `/quotations/{id}` with extra undeclared field `{ isVerified: true }`.
4. **Cross-Owner Quotation Edit**: Approved Team Member B attempting to update Team Member A's quotation (`ownerUid != request.auth.uid`).
5. **Quotation Number Tampering**: Owner attempting to change `quoteNo` or `salesPerson` after creation.
6. **Owner UID Spoofing on Create**: User A creating a quotation with `ownerUid: "user_b_uid"`.
7. **PII Blanket Read Attack**: Team Member B attempting `get` on `/users/{userA_uid}` to read User A's private email/phone.
8. **Locked Contract Fee Tampering**: Non-admin team member attempting to update `contractDefaults` inside `/settings/company`.
9. **ID Poisoning Attack**: User attempting to create `/quotations/../../admin_hack` or a 200-char ID.
10. **Oversized Photo / Resource Exhaustion**: User attempting to write a `dataUrl` exceeding `900000` bytes into `/photos/{id}`.
11. **Timestamp Forgery**: User creating `/quotations/{id}` with a backdated `serverCreatedAt` instead of `request.time`.
12. **Audit Log Tampering**: Regular team member attempting to update or delete an entry in `/printLogs/{logId}`.
