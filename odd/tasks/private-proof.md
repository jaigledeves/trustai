# Feature: private-proof

**Objective:** certify a PDF without the file leaving the user's device.
**Branches:** one per delivery, first `feat/private-proof-format`. **Delivery:** four stacked-to-main pull requests. **Tests:** vitest (`pnpm test` per package), TDD.

## Specs

- S1: The browser computes the SHA-256 and sends only the hash, the size and the type. The file is never sent.
- S2: Ancrux may know the file hash ("huella simple"). There is no user-held key.
- S3: A new `dtr-3` format carries the mode (full or private) inside the anchored data, plus a random value. New full certifications also move to `dtr-3`, which closes the finding of the guessable file name.
- S4: `ancrux-proof-2` shows the mode to whoever verifies. `dtr-1` and `dtr-2` records and `ancrux-proof-1` keep working unchanged.
- S5: The API gets a route that receives only the hash. The stored copy becomes optional in the database.
- S6: The user picks the mode when certifying. Steps in private mode: choose, confirm, anchor. No AI analysis.
- S7: Private records do not offer verification by uploading the file; the check runs in the browser or the CLI.
- S8: The screens say that Ancrux cannot check that the file is a valid PDF or what it says, and that there is no copy if the user loses it.
- S9: If the file is already certified in the organization, that record is shown. A private record cannot become a full one.
- S10: First version: PDF up to 10 MB. The contract does not change.

## Tasks

- [x] T1 (S3, S4): `dtr-3` and `ancrux-proof-2` in `dtr-core`, ADR-017. Inline. RED 18 failed, GREEN 143 passed. Commit `1910221`. S3 is complete once T2 emits the format.
- [x] T2 (S1, S3, S5, S9): API route, migration, `dtr-3` emission in both modes, proof package. Inline. High risk: migration and public contract. RED 13 failed, GREEN 390 passed; e2e pass; S-DTR-18 fails only inside its full file, also on main, because earlier tests leave the analysis queue busy (one job every 2 s).
- [x] T2b: a discarded record does not block certifying the same file again. Inline. High risk: deletes the stored copy of a discarded record when the new one is private.
- [x] T3 (S1, S6, S7, S8, S9, S10): web flow. Inline. RED 19 failed, GREEN 472 passed; private flow checked end to end in a real browser. Branch `feat/private-proof-web`.
- [x] T4 (S4, S7, S8): CLI output and documentation. Inline. RED 9 failed, GREEN 46 CLI and 476 web. Branch `feat/private-proof-docs`.

## Log

- L1 (2026-12-22), user on "¿Preparo esa propuesta?": "adelante". After the proposal and "¿Vamos con la huella simple?": "ok".
- Assumption: the random value is created by the server when the record is confirmed; it is stored, and never published in the proof package.
- 2026-12-22, user on "¿Mergeo el #59 y sigo?": "dale". PR #59 merged; T2 on `feat/private-proof-api`.
- T2 decisions: `POST /assets/private`; an upload to verify a private record gets 409 `private_record`; a duplicate returns the existing record with its own mode; drafts created before this change keep their version.
- T2 fixed a CLI regression early (T4 scope): it dropped the block number of `ancrux-proof-2` packages.
- Open for T3: a private record has no file name, so the list and the filename search show nothing for it.
- 2026-12-22, independent verification of T2: no data, hash or compatibility defect. Fixed: a simultaneous upload could leave a stored copy behind a private record; concurrent duplicates returned 500; stale format names in the web, the CLI and the docs. Pre-existing and left open: concurrent confirms can return two different hashes, and a discarded record blocks certifying the same file again.
- 2026-12-22, native review of T2 (`bd63b54`): approved. Follow-up fixed: a retry now removes a copy that a failed cleanup left behind.
- 2026-12-22, user on PR #60: "dale". Merged and deployed. User on "si el único registro de ese archivo está descartado, se cree uno nuevo en el modo elegido": "dale" (T2b).
- 2026-12-22, independent verifier on T2b (`a758b81`): failed. Overlapping confirm, discard and re-register could invalidate a confirmed hash, and a full record could lose its copy. Redesigned: the copy is stored or removed inside the transaction that creates the record, and every draft write checks the state (confirm also checks `updatedAt`), else 409. This also closes the concurrent confirmations that returned two hashes.
- 2026-12-22, recheck of `8fe0761`: the findings are fixed (0 bad in 400 rounds, before 40), but storing the copy inside the transaction exhausted a small connection pool (3 connections, 40 uploads, 1 s storage: 10 errors). Final design: each upload has its own storage key and is stored before the transaction; only the removal of a replaced copy stays inside. Same measurement: 50 uploads, no errors, 1.5 s. Searching by file name no longer matches private records. GREEN 404 unit and e2e, except the known `S-DTR-18`.
- Accepted limit: a storage failure while removing the losing copy of a simultaneous upload leaves an encrypted object that no record refers to. It is logged.
- 2026-12-22, native review of T2b (`7076a1b`): approved. Follow-up fixed: an upload that fails for any other reason also removes its copy, unless the record was in fact created.
- 2026-12-22, user on "¿Mergeo el #61 y sigo con la pantalla?": "dale". PR #61 merged (`42d4091`) and deployed.
- T3 decisions: full stays the default mode. The browser checks the size and the PDF signature before hashing, because a file that fails them could be certified but never verified. A duplicate opens the existing record and says if it has the other mode. The public page of a private record offers only the independent verification.
- T3 also fixed: the public page said "El archivo que subiste coincide" before anyone uploaded a file; a duplicate of a certified record showed no notice; `e2e/public-verify.spec.ts` looked for a text that no longer existed (CI does not run these specs).
- 2026-12-22, T3 checked with the real API, PostgreSQL, MinIO and a local chain: record certified as `dtr-3` with no copy and no name; no request carried the file, its name or its content; a visitor verified it and sent POST requests only to the chain.
- 2026-12-22, user on "¿Mergeo el #62 y sigo con la última entrega?": "dale". PR #62 merged (`a32c296`) and live.
- T4 decisions: the CLI and the browser panel show the anchored mode only when every step is correct, because only then is it proven. The JSON output gains an optional `mode`. The built CLI verified a real private record created with the local services.
- T4 also fixed: `15-Posicionamiento.md` used the name `ancrux-proof-2` for a future idea (now `ancrux-proof-3`); ADR-012 to ADR-017 were missing in `docs/architecture/decisions.md`; one broken link in the README.
- 2026-12-22, native review of T4 (`f57b399`): approved. Its four suggestions were applied: a test that an unproven mode is never shown, a comment on that rule, and two clearer test names.
