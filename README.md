# FormFerry

FormFerry is a small, runnable privacy form-filling agent built for the
**Terminal 3 Build+Scale Agent Micro Grant**.

A person stores their profile once in a private vault. A third party asks for
specific fields for a stated purpose. FormFerry releases **only the fields that
were both requested and consented for that purpose**, tells the person exactly
what was withheld and why, and appends an auditable consent record.

The default backend is a local mock so the whole project runs with no account,
key, network, or dependency. An opt-in real Terminal 3 backend uses the
official `@terminal3/t3n-sdk` npm package.

> All demo data is fictional. The profile belongs to **Alex Demo**
> (`alex.demo@example.com`, `+1-555-0100`, `Example City`). Never put real
> personal data in this repository.

---

## The problem

Every event registration, shipping form, or onboarding flow asks for a
different collection of personal fields. People either over-share (all fields
go everywhere) or retype the same data into every form. Consent is usually a
single checkbox with no record of what was actually sent.

FormFerry separates three things:

1. **Storage** - one profile in a private vault.
2. **Policy** - which fields a purpose is allowed to see.
3. **Disclosure** - a per-request package containing only the intersection of
   requested and allowed fields, with an explicit withheld list and an
   append-only consent record.

Example policies in this repo:

| Purpose | Allowed fields | Withheld fields |
| - | - | - |
| `hackathon-registration` | name, email, organization, bio | phone, city |
| `shipping` | name, phone, city | email, organization, bio |

A registration request may ask for all six fields; FormFerry still releases
only the four consented fields. The disclosure JSON delivered to the requester
does not contain the withheld field names or values. The receipt and audit log
record the withheld field names and reasons for the profile owner.

---

## How Terminal 3 is used

Research notes, source URLs, confirmed calls, and remaining assumptions are in
[T3_NOTES.md](T3_NOTES.md).

The real backend uses Terminal 3's ADK:

- **Identity** - `T3nClient` authenticates with a `T3N_API_KEY`, then
  `authenticate()` returns the account's `did:t3n:...` identity. There is no
  separate "create identity" call for a person in the ADK; the first
  successful authentication is the identity creation step.
- **Private storage** - `TenantClient` writes each profile field to a private
  tenant KV map (`z:<tenant-id>:formferry-profile`) through the tenant
  management surface. A second private map holds the FormFerry consent ledger.
- **Audit** - each disclosure appends a consent record through the adapter's
  `logAccess()` method. In SDK mode the record is written to the private
  consent-log map. T3N also maintains its own platform audit and activity logs
  for audited dispatches; FormFerry's consent ledger is a separate application
  record.
- **Selective disclosure** - FormFerry computes the requested/allowed
  intersection in its policy layer before creating the disclosure package.

### Honest boundaries

- In **mock mode**, nothing touches Terminal 3. Data lives in a local JSON
  file and the CLI prints a clear `MOCK MODE` notice.
- In **SDK mode**, profile fields and consent records are stored in private
  T3N tenant maps. T3N encrypts data in transit and at rest, but the current
  adapter reads the fields back to the local process and filters them there.
  Policy enforcement is **not yet inside a TEE contract**, so a production
  deployment should move the policy engine into a TEE contract and use member
  delegation for requesters. The code marks the relevant TODOs.
- No Terminal 3 account or API key was created while building this repo, per
  the grant constraints. The SDK adapter is implemented against the public
  docs and the published SDK 5.45.0 TypeScript definitions, but it has not
  been live-tested against a funded tenant. The mock path is fully tested.

### What changes when real credentials are plugged in

1. Install the SDK: `npm install @terminal3/t3n-sdk`.
2. Export `FORMFERRY_BACKEND=sdk`, `T3N_API_KEY=...`, and optionally
   `T3N_ENV=testnet|sandbox|production`.
3. `enroll` authenticates the tenant, receives a `did:t3n:...`, creates the
   private profile map if needed, and writes one entry per profile field.
4. `request` reads the profile from the private map, applies the same policy,
   writes local disclosure/receipt artifacts, and appends the consent record
   to the T3N consent-log map.
5. `audit` and `stats` read the consent-log map instead of the mock JSON store.
6. The local JSON profile store is no longer used. Local artifacts are still
   written under `FORMFERRY_DATA_DIR` so the disclosure can be delivered and
   the receipt retained.

Before production, verify the TODO-marked items in `src/adapters/sdk.js`:
map ACLs, map-entry-get node/contract version requirements, concurrent audit
writes, and moving policy evaluation into a TEE contract.

---

## Architecture

```text
                         fixtures/profile, policy, requests
                                      |
                                      v
+------------------+       +----------------------+       +------------------+
|      CLI         |------>|  FormFerryService    |------>| Policy engine    |
| enroll/request/  |       |  enroll/request/     |       | purpose -> fields|
| audit/stats      |<------|  audit/stats         |<------| intersection     |
+------------------+       +----------+-----------+       +------------------+
                                      |
                                      v
                          +--------------------------+
                          | T3ClientAdapter interface|
                          | createIdentity           |
                          | storeProfile             |
                          | getProfile               |
                          | logAccess (+ audit read) |
                          +------------+-------------+
                                       |
                     +-----------------+-----------------+
                     |                                   |
                     v                                   v
           +-------------------+              +---------------------+
           | MockAdapter       |              | SdkAdapter          |
           | local JSON file   |              | @terminal3/t3n-sdk  |
           | default, no net   |              | T3N private KV maps |
           +-------------------+              +---------------------+
```

### Disclosure package

`request` writes two local artifacts:

- `disclosures/<id>.json` - what the requester receives: requester, purpose,
  subject DID, policy version, shared field names, and only the shared values.
  It contains **no withheld field names or values**, only `withheldCount`.
- `receipts/<id>.json` - the subject's record: requested fields, shared
  fields, withheld fields with reasons, decision, and a consent record id.

The CLI prints both the released data and the full withheld list. The audit
log contains the requester, purpose, shared fields, withheld fields, decision,
policy version, and artifact paths.

---

## Quickstart

Requirements: Node.js 18.17 or newer. No third-party packages are needed for
the default mock mode.

```bash
node --version
./demo.sh
npm test
```

`demo.sh` clears `.formferry-demo/`, enrolls Alex Demo, makes a registration
request, makes a shipping request, prints the audit log, prints stats, writes
`stats.json`, and prints it.

### Manual flow

```bash
# 1. Create a demo identity and store the fictional profile
node src/cli.js enroll --profile fixtures/profiles/alex-demo.json

# 2. Ask for the event registration disclosure
node src/cli.js request \
  --request fixtures/requests/hackathon-registration.json

# 3. Ask for the shipping disclosure
node src/cli.js request \
  --request fixtures/requests/shipping.json

# 4. Inspect the consent/audit trail
node src/cli.js audit

# 5. Print stats and write stats.json
node src/cli.js stats
```

Expected result after a clean demo:

- Registration: shared `name, email, organization, bio`; withheld `phone, city`.
- Shipping: shared `name, phone, city`; withheld `email, organization, bio`.
- Audit: 2 records, one per request.
- Stats: 1 unique identity enrolled, 2 requests served.

Use `--json` on `request`, `audit`, and `stats` for machine-readable output.

### Inline request

```bash
node src/cli.js request \
  --requester "Example Shipping Co" \
  --purpose shipping \
  --fields name,phone,city
```

### Using the real Terminal 3 SDK

```bash
npm install @terminal3/t3n-sdk

export FORMFERRY_BACKEND=sdk
export T3N_API_KEY="<key from the T3 claim page>"
export T3N_ENV=testnet

node src/cli.js enroll
node src/cli.js request --request fixtures/requests/shipping.json
node src/cli.js audit
node src/cli.js stats
```

The SDK backend is activated only when `FORMFERRY_BACKEND=sdk` is explicit and
`T3N_API_KEY` is present. If `FORMFERRY_BACKEND` is unset, FormFerry stays on
the local mock backend even when a key happens to be in the environment. If
the backend is explicitly `sdk` but the key is missing, FormFerry fails with a
clear error rather than silently using the mock store. See
[.env.example](.env.example).

---

## CLI reference

```text
formferry enroll  [--profile <file>] [--label <name>] [--data-dir <dir>]
formferry request --request <file> [--identity <did>]
formferry request --requester <name> --purpose <purpose> --fields <a,b,c>
formferry audit   [--json]
formferry stats   [--json] [--out <file>]
formferry help
```

Common options: `--backend mock|sdk`, `--data-dir <dir>`,
`--policy <file>`, `--json`, `--help`.

Defaults:

- Backend: `FORMFERRY_BACKEND` or `mock`.
- Policy: `fixtures/policies/consent-policy.json`.
- Mock vault: `.formferry/` at the repo root.
- Stats file: `stats.json` at the repo root.

Every `enroll` in mock mode creates a new mock DID. The demo clears its own
data directory first so the counts are reproducible.

---

## Policy fixtures

Edit `fixtures/policies/consent-policy.json` to change what a purpose may see.
Each purpose has `allowedFields` and optional `deniedFields` reasons:

```json
{
  "version": "1.0",
  "purposes": {
    "shipping": {
      "description": "Deliver a physical item to the profile owner.",
      "allowedFields": ["name", "phone", "city"],
      "deniedFields": {
        "bio": "A bio is not required to deliver a physical item."
      }
    }
  }
}
```

Rules enforced by the policy validator:

- Field names must be one of `name`, `email`, `phone`, `city`,
  `organization`, `bio`.
- A purpose cannot both allow and deny the same field.
- Reason strings must be non-empty.

Request fixtures live in `fixtures/requests/`. They name a requester, a
purpose, and the requested fields.

---

## Smoke tests

```bash
npm test
```

The smoke test drives the real CLI in a temporary mock vault and prints
`PASS` or `FAIL` for:

1. The registration disclosure contains name and email, and never contains
   `phone` or `city` anywhere in its JSON.
2. The shipping disclosure contains phone and city, and never contains `bio`.
3. The audit log gains one record per request with requester, purpose, shared
   fields, and withheld fields.
4. Stats count 1 identity and 2 requests, and `stats.json` is written.

---

## Project layout

```text
src/
  cli.js                    command-line interface
  adapters/
    base.js                 adapter contract (the four required operations)
    mock.js                 local JSON implementation, default
    sdk.js                  real @terminal3/t3n-sdk implementation
    index.js                backend factory
  lib/
    policy.js               policy validation + disclosure intersection
    profile.js              profile field schema
    args.js, fsutil.js, paths.js
  services/
    formferry.js            enroll/request/audit/stats orchestration
fixtures/
  profiles/alex-demo.json
  policies/consent-policy.json
  requests/*.json
scripts/smoke-test.mjs
demo.sh
README.md
T3_NOTES.md
.env.example
```

---

## Privacy and security notes

- The mock vault is a plaintext JSON file and is gitignored. It is for demos
  and tests only. Do not put real personal data in it.
- Withheld values never enter the disclosure JSON. Withheld field names and
  reasons are kept in the owner's receipt and audit record.
- The audit log is append-only by application convention in mock mode. It is
  not tamper-evident. In SDK mode, T3N's own audit trail and private map
  controls provide stronger guarantees, but the consent ledger still needs
  the production hardening described in `src/adapters/sdk.js`.
- The repository contains only fictional data. No T3 account, API key, or
  real credential is included.

## Adoption metrics

Any adoption numbers in `stats.json` are **from local demo runs**, not real
users. FormFerry does not send telemetry and this repository does not claim
external adoption. The grant entry should be judged on the runnable tool and
the real Terminal 3 integration path, not on local demo counts.

## Research

See [T3_NOTES.md](T3_NOTES.md) for exact source URLs, the confirmed SDK name,
auth model, storage operations, audit APIs, and the list of assumptions that
still require a live tenant.

## License

MIT. See [LICENSE](LICENSE).
