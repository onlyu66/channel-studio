# Security Specification (`security_spec.md`)

## 1. Data Invariants
1. **Default Deny & Verified Allowlisted Owner**: Every path is denied by default. A user may only access `/users/{uid}/...` if `request.auth != null`, `request.auth.uid == uid`, `request.auth.token.email_verified == true`, and `request.auth.token.email` is in the allowed emails list (`['ngoclinhthai8@gmail.com']`).
2. **Relational Parent Ownership (Master Gate)**: Subcollections under `/users/{uid}/channels/{channelId}/{subcollection}/{docId}` require that the parent channel `/users/{uid}/channels/{channelId}` exists and belongs to `uid`.
3. **Strict Schema & Key Validation**: Every `create` and `update` validates allowed and required keys via `isValid[Entity]`, enforces string length bounds and regex ID guards (`^[a-zA-Z0-9_\-]+$`), and verifies `ownerId == request.auth.uid`.
4. **Immutable Identity Fields**: `id`, `ownerId`, `channelId`, and `createdAt` cannot be modified during `update`.
5. **Read-Only Usage Collection**: `/users/{uid}/usage/{dateId}` allows `get` and `list` only for the verified owner (`resource.data.ownerId == request.auth.uid`), and strictly forbids client `write` (`allow write: if false`).

## 2. The "Dirty Dozen" Payloads
1. **Unauthenticated Write**: Writing to `/users/u1/channels/c1` with `auth == null` -> `PERMISSION_DENIED`.
2. **Unverified Email Spoof**: Writing with `email: 'ngoclinhthai8@gmail.com'` but `email_verified: false` -> `PERMISSION_DENIED`.
3. **Unauthorized Email**: Writing with `email: 'intruder@example.com'`, `email_verified: true` -> `PERMISSION_DENIED`.
4. **Cross-Tenant Read/Write**: User `u1` reading `/users/u2/channels/c1` -> `PERMISSION_DENIED`.
5. **Shadow Field Injection**: Creating a channel with an extra undeclared field `isAdmin: true` -> `PERMISSION_DENIED`.
6. **OwnerId Spoofing on Create**: Creating `/users/u1/channels/c1` with `ownerId: 'u2'` -> `PERMISSION_DENIED`.
7. **OwnerId Mutation on Update**: Updating `/users/u1/channels/c1` to change `ownerId` or `createdAt` -> `PERMISSION_DENIED`.
8. **Orphan Subcollection Write**: Creating `/users/u1/channels/nonexistent/outputs/o1` when parent channel does not exist -> `PERMISSION_DENIED`.
9. **ID Poisoning**: Creating a document with a 500-char ID or invalid characters -> `PERMISSION_DENIED`.
10. **Oversized String Payload**: Creating a channel with a 10,000-char `name` -> `PERMISSION_DENIED`.
11. **Client Usage Tampering**: Client attempting to create/update/delete `/users/u1/usage/2026-11-02` -> `PERMISSION_DENIED`.
12. **Invalid Status Enum**: Creating an `AgentOutput` with `status: 'hacked'` -> `PERMISSION_DENIED`.
