# FormFerry live run on Terminal 3 testnet

Date: **2026-12-04**
Backend: `FORMFERRY_BACKEND=sdk`, `T3N_ENV=testnet`
SDK: installed with `npm install @terminal3/t3n-sdk` (resolved **5.45.0**)
Key handling: the API key was loaded from `./.env` with
`set -a; . ./.env; set +a` and was never printed, logged, or copied into any
other file.

All people in this repository are fictional. No real personal data was used.

---

## Phase 1 - live connectivity

### What worked

| Step | Result |
|---|---|
| `npm install @terminal3/t3n-sdk` | Installed 5.45.0; mock mode still has no network dependency. |
| Mock smoke tests before live work | **4/4 PASS**. |
| `t3n.handshake()` + `t3n.authenticate(createEthAuthInput(address))` | Worked. |
| **Tenant DID** | **`did:t3n:ed088ee70857499e03f11e41b83540e04789f389`** |
| `tenant.tenant.me()` | `label: "testnet-dev"`, `status: "active"`. |
| `tenant.maps.create/getStatus/entrySet/entryGet` | Worked on the fresh tenant with no TEE contract deployed. |
| `t3n.getBalance()` | Worked. |
| `t3n.getActivityLog()` | Worked; one page returned 20 entries, newest `seq_no` 419894, `next_seq` 419838 at capture time. |
| `t3n.getUsage()` | Call worked but returned **zero ledger entries** even though calls were being billed and the balance was moving. Balance from `getBalance()` is the reliable figure. |
| `formferry enroll` (Alex Demo) | Worked; profile written to the tenant map per field. |
| Two fixture requests | Both worked: registration shared `name,email,organization,bio` and withheld `phone,city`; shipping shared `name,phone,city` and withheld `email,organization,bio`. |
| `formferry audit` | Returned the expected consent records. |
| `formferry stats` | Matched the audit log and wrote `stats.json`. |

Phase 1 final counts before seeding: **1 identity, 2 requests, 7 fields
shared, 5 fields withheld, 2 partial disclosures**, one request per supported
purpose.

### Adapter fixes made, and why

1. **Lost update in the consent log (found live).**
   The first run of the two fixture requests was intentionally parallel. Both
   processes read an empty consent-log array and both wrote `seq: 1`; one
   record was silently lost. The real adapter now serialises the
   read-modify-write with a cross-process local file lock
   (`withLocalLock` in `src/adapters/sdk.js`). After the fix, sequential
   requests produced `seq: 1` and `seq: 2`, and the final audit contains one
   record per request.
   Remaining limitation: this lock is local to one machine. It does not make
   the single-JSON-array audit log safe for two hosts or for contract writes.

2. **Multiple real identities without creating new accounts.**
   The original adapter could only ever return the one tenant DID. To support
   the 15 fictional personas without claiming more Terminal 3 accounts, the
   adapter now:
   - treats the first enrollment as the tenant identity (Alex Demo);
   - creates later identities as **org-owned agent DIDs** through
     `t3n.createAgent(orgDid, label)`;
   - records them in the private map `formferry-identities` so they survive
     process restarts;
   - stores profiles under per-DID keys (`<did>:<field>`) instead of one
     shared profile, with a legacy fallback for the first tenant profile.

   The organisation was created automatically on the first agent enrollment:
   `FormFerry Demo` = `did:t3n:6f861662ba6118615da75c684e7979db0fdf8712`.
   Agent API keys returned by `createAgent()` were discarded and never written
   to disk. These agents are identity records; FormFerry's read/write calls
   still run under the tenant session.

3. **Credit-aware call reduction.**
   The adapter caches a map's `active` status for the life of the process, and
   `getProfile()` now reads only the fields named in the request instead of all
   six profile fields. The service passes the requested field list through.
   This removed repeated `map-get-status` calls and unnecessary
   `map-entry-get` calls during seeding.

Mock tests were run again after these changes: **4/4 PASS**.

### Remaining issues

- The consent policy is still evaluated in the local process. It is not yet
  enforced inside a TEE contract, and the maps are created with
  `readers: "all"` as a deliberate stopgap. See the existing TODOs in
  `src/adapters/sdk.js`.
- The consent ledger is a single JSON array under one map key. The local lock
  fixes one-machine CLI concurrency, not distributed concurrency or
  contract-side appends.
- `getUsage()` returned an empty ledger page even while `getBalance()` dropped;
  per-operation charge history was therefore not available from the SDK. Only
  balance snapshots were used for the credit numbers below.
- The first balance measurement in this run was **18,427.229913** credits, not
  the nominal 20,000. That reading happened after the first live enrollment,
  the first two fixture requests, and probe calls, so it is not a clean
  starting balance. No earlier measurement exists.
- The T3 `getActivityLog()` rows for FormFerry's control-plane work are visible
  but generic (`tee:tenant/contracts`: `tenant-me`, `map-get-status`,
  `map-entry-set`, `map-entry-get`); FormFerry does not yet attach the
  documented contract `custom` labels.

---

## Phase 2 - traction seeding on the real backend

### Method

- 15 additional **fictional demo personas** were added as profile fixtures in
  `fixtures/profiles/personas/` (names end in `-Demo`, all emails use
  `example.org`, all phone numbers use the reserved `+1-555-01xx` range).
- Maya Chen-Demo was enrolled through the existing CLI; the other 14 were
  enrolled by `scripts/seed-personas.mjs`, which drives the same
  `FormFerryService` + `SdkAdapter` stack with one authenticated session.
- Every enrollment created a real org-owned agent DID; every disclosure request
  went through the real backend and wrote a real consent record to the tenant
  map.
- The seed script is resume-safe by label and by
  `(subjectDid, purpose)`, so re-running it does not create duplicate agents or
  duplicate consent records.
- Only the two purposes supported by `fixtures/policies/consent-policy.json`
  were used: `hackathon-registration` and `shipping`. No new purposes were
  invented.
- Request coverage: 5 personas received both purposes, 10 received one; plus
  Alex Demo's two phase 1 requests.

### Real numbers only

| Metrics | Value |
|---|---|
| Fictional personas seeded | **15** |
| Identities in the real backend | **16** (Alex Demo tenant + 15 agent DIDs) |
| Persona disclosure requests processed | **20** |
| Total consent records (including Alex Demo) | **22** |
| Requests by purpose | `hackathon-registration` **16**, `shipping` **6** |
| Failures during seeding | **0** (one intentional skip: Maya's registration was already recorded) |
| Credits immediately before the first persona enrollment | **16,573.199653** |
| Credits immediately after all 15 personas + 20 requests | **1,271.988797** |
| Credits consumed by phase 2 | **15,301.210856** |
| Credits consumed by the bulk seed run alone (14 enrollments + 19 requests) | **14,179.125944** |
| Final balance after audit/stats verification reads | **1,120.194906** |

Final `formferry stats` from the real backend:

```json
{
  "backend": "sdk",
  "uniqueIdentitiesEnrolled": 16,
  "requestsServed": 22,
  "fieldsShared": 82,
  "fieldsWithheld": 50,
  "partialDisclosures": 22,
  "byPurpose": {
    "hackathon-registration": 16,
    "shipping": 6
  }
}
```

Per-persona DIDs and request outcomes are listed in
[`TRACTION.md`](./TRACTION.md) and in `traction-seed-report.json`.

### Reproduce

```bash
set -a; . ./.env; set +a
npm test                                  # mock smoke tests, no network
node src/cli.js enroll                    # Alex Demo / tenant identity
node src/cli.js request --request fixtures/requests/hackathon-registration.json
node src/cli.js request --request fixtures/requests/shipping.json
node src/cli.js audit
node src/cli.js stats
node scripts/t3-status.mjs                # balance, activity, identity count (costs credits)
node scripts/seed-personas.mjs            # 15 personas; resume-safe (costs credits)
```
