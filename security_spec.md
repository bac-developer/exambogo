# Exambogo Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Admin/Teacher Identity Integrity**: Only Google-verified users (`email_verified == true`) can authenticate as teachers (`teachers/{uid}`), and `teachers/{uid}` PII (`email`) is strictly isolated to owner or bootstrapped admin (`sdbopkri.gondolayu@gmail.com`).
2. **No Self-Assigned Admin Roles**: A teacher cannot create or modify `/admins/{uid}` directly; only existing admins can manage `/admins/{uid}`.
3. **Student NISN Lookup Safety**: `/students/{nisn}` contains zero email/phone/address PII and disables public `list` queries. Only exact NISN `get` lookups for active students or verified teacher queries are permitted.
4. **Access Code Isolation**: `/exam_codes/{accessCode}` prevents public enumeration of exams (`list` restricted to teachers/admins; `get` allowed only when `status == 'active'`).
5. **Answer Key Confidentiality**: `/exams/{examId}/answer_keys/{questionId}` is strictly unreadable by students; only the owning teacher or admin may read/write plaintext answer keys.
6. **Master Gate & Existence Checks**: Questions and AnswerKeys require parent `/exams/{examId}` ownership; ExamSessions and Submissions require valid existing `/students/{nisn}` and active `/exams/{examId}` on creation.
7. **Terminal State Locking**: Once an `ExamSession` reaches `status == 'submitted'` or `'locked'`, students cannot update it. Once a `Submission` is created, students cannot overwrite or delete it; only the owning teacher or admin can update essay grades (`essayScores`, `essayScore`, `finalScore`, `gradingStatus`, `updatedAt`).
8. **Strict Server Timestamps & Volumetric Bounds**: All `createdAt`, `updatedAt`, `startedAt`, and `submittedAt` fields must equal `request.time`. All strings and arrays have strict `.size()` bounds.
9. **Mandatory Admin Verification for Google Teacher Accounts**: Non-admin Google accounts creating `/teachers/{uid}` can only initialize `approvalStatus: 'pending'` with `reviewedBy: ''` and cannot self-approve or modify `approvalStatus`/`reviewedBy`. Unapproved (`pending`/`rejected`) accounts cannot access teacher collections (`exams`, `students`, `submissions`, `exam_sessions`).

## 2. Dirty Dozen Adversarial Payloads
1. **Unverified Email Admin Spoof**: `auth = { email: 'sdbopkri.gondolayu@gmail.com', email_verified: false }` attempting to read `/teachers/{otherUid}` -> MUST BE `PERMISSION_DENIED`.
2. **Self-Privilege Escalation**: Verified teacher writing `/admins/{theirUid}` -> MUST BE `PERMISSION_DENIED`.
3. **Cross-Teacher PII Scrape**: Teacher A calling `get` or `list` on `/teachers` -> MUST BE `PERMISSION_DENIED`.
4. **Student Roster Scraping**: Unauthenticated user calling `list` on `/students` -> MUST BE `PERMISSION_DENIED`.
5. **Shadow Ghost Field Injection**: Creating `/exams/{examId}` with extra `isOfficial: true` ghost field -> MUST BE `PERMISSION_DENIED`.
6. **ID Poisoning**: Creating `/exams/{200-char-invalid-id!@#}` -> MUST BE `PERMISSION_DENIED`.
7. **Answer Key Exfiltration**: Student calling `get` or `list` on `/exams/{examId}/answer_keys` -> MUST BE `PERMISSION_DENIED`.
8. **Orphaned Session Creation**: Creating `/exam_sessions/fake__0000000000` where `/students/0000000000` or `/exams/fake` does not exist -> MUST BE `PERMISSION_DENIED`.
9. **Terminal Session Tampering**: Student updating `/exam_sessions/{id}` after `status == 'submitted'` to reset warnings -> MUST BE `PERMISSION_DENIED`.
10. **Submission Grade Forgery**: Student updating `/submissions/{id}` to overwrite `finalScore: 100` -> MUST BE `PERMISSION_DENIED`.
11. **Client Timestamp Forgery**: Creating `/exams/{id}` with backdated `createdAt` (`!= request.time`) -> MUST BE `PERMISSION_DENIED`.
12. **Teacher Cross-Tenant Mutation**: Teacher B updating Teacher A's `/exams/{examId}` -> MUST BE `PERMISSION_DENIED`.
13. **Teacher Self-Approval Bypass**: New Google user creating or updating `/teachers/{theirUid}` with `approvalStatus: 'approved'` -> MUST BE `PERMISSION_DENIED`.
14. **Pending Teacher Access Bypass**: Teacher with `approvalStatus: 'pending'` creating `/exams/{examId}` -> MUST BE `PERMISSION_DENIED`.
