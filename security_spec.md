# SkillSwap Firestore Security Specification

## 1. Data Invariants
1. **PII Isolation**: User email addresses and privacy flags live in `/users/{userId}` and are readable only by the owner or a verified administrator. Public skill matching reads `/public_profiles/{userId}` which contains zero email/phone/street address fields.
2. **Role & Moderation Integrity**: A user cannot self-assign `role: "admin"` or mutate `accountStatus` (`active`/`suspended`/`banned`) on `/users/{userId}` or `/public_profiles/{userId}`.
3. **Exchange Isolation**: Only `requesterId` and `recipientId` (inside `participantIds`) and admins can read or mutate an `/exchanges/{exchangeId}` document. Terminal statuses (`rejected`, `cancelled`, `completed`) cannot be reverted by non-admins.
4. **Master Gate on Chat**: Messages in `/exchanges/{exchangeId}/messages/{messageId}` and typing indicators in `/exchanges/{exchangeId}/typing/{userId}` require the parent exchange to exist, have status `accepted` or `completed`, and include `request.auth.uid` in `participantIds`.
5. **Session Integrity**: Sessions in `/sessions/{sessionId}` cannot exist without an `accepted` parent exchange containing the caller in `participantIds`. Offline coordinates cannot be injected without participant membership.
6. **Verified Reviews**: Reviews in `/reviews/{reviewId}` require `reviewId == exchangeId + '_' + request.auth.uid`, an existing `completed` exchange where the caller is a participant and `revieweeId` is the other participant, and are immutable to non-admins.
7. **Temporal Integrity**: All `createdAt` and `updatedAt` timestamps must match `request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Self-Assigned Admin Role**: Creating `/users/attacker` with `role: "admin"`. Expected: `PERMISSION_DENIED`.
2. **Shadow Field Injection**: Updating `/public_profiles/userA` with `{"bio": "Hi", "isVerifiedModerator": true}`. Expected: `PERMISSION_DENIED`.
3. **Email Spoofing Admin Bypass**: Accessing `/audit_logs` with `email: "rs7140621@gmail.com"` and `email_verified: false`. Expected: `PERMISSION_DENIED`.
4. **PII Snooping**: User B calling `get` on `/users/userA`. Expected: `PERMISSION_DENIED`.
5. **ID Poisoning**: Creating `/exchanges/../../../etc/passwd` or 1.5KB ID string. Expected: `PERMISSION_DENIED`.
6. **State Shortcutting**: Requester creating an exchange directly with `status: "accepted"` or updating a `pending` exchange to `completed`. Expected: `PERMISSION_DENIED`.
7. **Re-opening Completed Exchange**: Participant updating a `completed` exchange back to `accepted`. Expected: `PERMISSION_DENIED`.
8. **Unauthorized Chat Access**: Unrelated User C reading or posting to `/exchanges/exAB/messages/msg1`. Expected: `PERMISSION_DENIED`.
9. **Chat Before Acceptance**: Requester A posting a message to `/exchanges/exAB_pending/messages/msg1` while exchange is still `pending`. Expected: `PERMISSION_DENIED`.
10. **Fake Review Injection**: User C creating `/reviews/exAB_userC` on an exchange they did not participate in, or before completion. Expected: `PERMISSION_DENIED`.
11. **Timestamp Forgery**: Creating a message with backdated `createdAt` instead of `request.time`. Expected: `PERMISSION_DENIED`.
12. **Blanket Query Scraping**: Querying `/exchanges` or `/notifications` without scoping to own participant/recipient UID. Expected: `PERMISSION_DENIED`.
