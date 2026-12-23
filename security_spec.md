# Security Specification — Tra cứu thông tin

## 1. Data Invariants
1. Existing `/admin_activity/{activityId}` rules remain strictly admin-only (`request.auth.token.email == 'trunghuynhvet@gmail.com' && request.auth.token.email_verified == true`), append-only (`create` only, no `update` or `delete`), with `actorUid == request.auth.uid` and `createdAt == request.time`.
2. Shared counter state lives at `/public_stats/global` (`statsId == 'global'`):
   - Public visitors and any account using the shared link may `get` `/public_stats/global` to display live shared totals. `allow list` is `false`.
   - Only `statsId == 'global'` may ever exist; all 6 integer buckets (`currentDrugLookups`, `currentProtocolLookups`, `currentOtherLookups`, `legacyDrugLookups`, `legacyProtocolLookups`, `legacyOtherLookups`) must be integers in `[0, 100000000]`, `lastEventId` must satisfy `isValidId()` and be at least 4 characters (`'init'` or a valid `requestId`), and `updatedAt` must equal `request.time`.
   - Once `/public_stats/global` exists, normal public updates may ONLY increment ONE of `currentDrugLookups`, `currentProtocolLookups`, or `currentOtherLookups` by `+1`, MUST leave all legacy counters unchanged, MUST update `lastEventId` to a previously non-existent `/lookup_events/{eventId}` created atomically in the exact same transaction/batch (`!exists(...) && existsAfter(...)`), and MUST match `getAfter(/databases/$(database)/documents/lookup_events/$(incoming().lastEventId)).data.category`.
   - Only a verified administrator (`isVerifiedAdmin()`) may update `legacyDrugLookups`, `legacyProtocolLookups`, `legacyOtherLookups` (leaving all `current*` counts and `lastEventId` unchanged).
   - Deletes on `/public_stats/{statsId}` are strictly forbidden (`allow delete: if false`).
3. Idempotent lookup receipts live at `/lookup_events/{eventId}`:
   - Contains zero PII and zero query/medical text: ONLY `{ category, createdAt }` where `category in ['drug', 'protocol', 'other']` and `createdAt == request.time`.
   - `eventId` must satisfy `isValidId(eventId)` and `eventId.size() >= 8`.
   - `allow get: if isValidId(eventId);` allows transactional idempotency checks (`tx.get(eventRef)`); `allow list: if false;` prevents event enumeration.
   - `allow create` requires `!exists(/databases/$(database)/documents/lookup_events/$(eventId))` and atomically enforces `getAfter(/databases/$(database)/documents/public_stats/global).data.lastEventId == eventId` so orphaned events cannot be created without updating the global counter.
   - `allow update, delete: if false;` guarantees every `requestId` can be counted at most once forever.

## 2. The "Dirty Dozen" Attack Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read or write on `/admin_activity/act-1`.
2. Non-admin or `email_verified: false` read/write on `/admin_activity/act-1` or legacy counter update on `/public_stats/global`.
3. Creating `/public_stats/other_doc` (`statsId != 'global'`).
4. Listing `/public_stats` or `/lookup_events` (`allow list: if false`).
5. Decrementing `currentDrugLookups` (`currentDrugLookups == existing().currentDrugLookups - 1`) on `/public_stats/global`.
6. Bulk-inflating `currentDrugLookups` by `+10` instead of `+1` on `/public_stats/global`.
7. Modifying `legacyDrugLookups` / `legacyProtocolLookups` / `legacyOtherLookups` as an unauthenticated user or non-admin on `/public_stats/global`.
8. Incrementing `/public_stats/global` (`currentDrugLookups + 1`) WITHOUT creating a matching `/lookup_events/{eventId}` in the same atomic transaction (`existsAfter` check fails).
9. Category mismatch: creating `/lookup_events/req_12345678` with `category: 'protocol'` while incrementing `currentDrugLookups` on `/public_stats/global` (`getAfter` category check fails).
10. Replay attack: reusing an already-existing `eventId` in `lastEventId` on `/public_stats/global` or overwriting `/lookup_events/req_12345678`.
11. Shadow/ghost field injection (`isAdmin: true`, `question: "leak"`, etc.) on `/public_stats/global`, `/lookup_events/{eventId}`, or `/admin_activity/{activityId}`.
12. Deleting `/public_stats/global` or `/lookup_events/req_12345678`, or forging `updatedAt` / `createdAt` != `request.time`.
