# Terminal 3 research notes

Research date: **2026-12-04**

Live verification: a real testnet key was used on **2026-12-04**. The SDK
backend, tenant maps, activity log, balance, org/agent identities, and consent
flow all ran against the live API. See [`LIVE_RUN.md`](./LIVE_RUN.md) and
[`TRACTION.md`](./TRACTION.md). Assumptions 1, 2, 7, and 8 below are resolved.

## Outcome

The official Terminal 3 developer documentation was **reachable**. No fallback
to the product description was needed.

- `https://docs.terminal3.io` - working documentation site (used for this
  research).
- `https://developers.terminal3.io` - returned HTTP 404 during research.
- `https://terminal3.io` - marketing site; it links to the developer docs.

The real SDK is:

- **Package:** `@terminal3/t3n-sdk`
- **Language:** TypeScript / JavaScript (npm, ESM)
- **Version inspected:** `5.45.0` (published npm package and its bundled
  `dist/index.d.ts`)
- **Stateless sibling package:** `@terminal3/t3n-client` (since
  `@terminal3/t3n-sdk` 5.31.0 / `testnet-v1.0.12`; the SDK re-exports the same
  names)

Because the SDK is an npm package, FormFerry is built as a plain Node.js ESM
project (no TypeScript build step, no runtime dependencies in mock mode).

No Terminal 3 account, API key, organisation, or real credential was created
during this work, per the task constraints. Findings below are from public docs
and the published package. The mock backend is the tested path; the real SDK
adapter is implemented against confirmed signatures but has not been run
against a live funded tenant.

## Sources

Primary documentation index:

- <https://docs.terminal3.io/llms.txt>
- <https://docs.terminal3.io/llms-full.txt>

SDK and API reference:

- <https://docs.terminal3.io/developers/adk/reference>
- <https://docs.terminal3.io/developers/adk/changelog>
- <https://docs.terminal3.io/developers/adk/tips/common-errors>

Quickstart and environment setup:

- <https://docs.terminal3.io/developers/adk/get-started/quickstart>
- <https://docs.terminal3.io/developers/adk/get-started/prerequisites/set-up-dev-env>
- <https://docs.terminal3.io/developers/adk/get-started/prerequisites/request-test-tokens>
- <https://docs.terminal3.io/developers/adk/get-started/create-organisation>

Identity, storage, and audit:

- <https://docs.terminal3.io/t3n/how-t3n-works/did>
- <https://docs.terminal3.io/intro/components/did>
- <https://docs.terminal3.io/t3n/how-t3n-works/z-namespace>
- <https://docs.terminal3.io/developers/adk/tips/create-kv-maps>
- <https://docs.terminal3.io/developers/adk/tips/seed-api-key>
- <https://docs.terminal3.io/developers/adk/tips/get-activity-log>
- <https://docs.terminal3.io/developers/adk/reference> (audit section)

Selective disclosure, TEE contracts, and delegation:

- <https://docs.terminal3.io/intro/components/vc>
- <https://docs.terminal3.io/developers/adk/use-cases/private-doc-scanner>
- <https://docs.terminal3.io/t3n/how-t3n-works/tees>
- <https://docs.terminal3.io/t3n/use-cases/delegate-access-to-agent>
- <https://docs.terminal3.io/developers/adk/get-started/member-delegation>

Published npm package used to confirm exact signatures:

- <https://registry.npmjs.org/@terminal3/t3n-sdk>
- <https://registry.npmjs.org/@terminal3/t3n-sdk/-/t3n-sdk-5.45.0.tgz>

## Auth model: API key bootstraps a DID

The quickstart pattern is:

```ts
setEnvironment("testnet");
const apiKey = process.env.T3N_API_KEY!;
const wasmComponent = await loadWasmComponent();
const address = eth_get_address(apiKey);
const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor("testnet"),
  wasmComponent,
  handlers: { EthSign: metamask_sign(address, undefined, apiKey) },
});
await t3n.handshake();
const did = await t3n.authenticate(createEthAuthInput(address));
const tenantDid = did.value; // did:t3n:...
```

What this means:

- Auth uses **both** an API key and a DID, but not as two independent login
  methods:
  - `T3N_API_KEY` is the credential the user gets from the T3 claim page.
  - The key is used to derive an Ethereum address (`eth_get_address`) and to
    sign the login challenge (`metamask_sign`).
  - After the encrypted session handshake, `authenticate()` returns the DID
    (`did:t3n:...`).
- **There is no separate `createIdentity()` method** for a human tenant in the
  ADK. The network generates the `did:t3n` identity on first onboarding; the
  SDK reads it back from `authenticate()`. The docs explicitly warn not to
  hard-code or derive the tenant DID.
- Agent and service identities are separate: `createAgent(orgDid, name, ...)`
  mints an org-owned agent DID, and `createService(orgDid, name, ...)` creates a
  service DID with an API key. FormFerry does not create either; it works with
  the user's own tenant.
- The documented environment variable is exactly **`T3N_API_KEY`**. The key is
  shown once on the claim page.

Source quotes:

- "Never hardcode or derive your tenant DID ... just an opaque ID the platform
  assigns on first sign-in." — quickstart.
- "When you first onboard to the T3N Network, the network automatically
  generates your unique `did:t3n` identity." —
  <https://docs.terminal3.io/t3n/how-t3n-works/did>

## Private data storage

T3N stores tenant data in namespaced KV maps:

- A local tail such as `formferry-profile` is stored as
  `z:<tenant-id>:formferry-profile`.
- Maps are created with the `TenantClient`:
  `tenant.maps.create({ tail, visibility, writers, readers })`.
- `visibility: "private"` is for sensitive data. Public maps must use a
  `public:` tail and must never hold PII.
- `readers`/`writers` govern **tenant contracts**. The owner can write via the
  control plane even if the map's writer ACL is contract-only.
- `tenant.executeControl("map-entry-set", { map_name, key, value })` is the
  documented control-plane write path. The SDK also exposes first-class
  `maps.entrySet(...)` and `maps.entryGet(...)` helpers.

Exact signatures confirmed from the published `@terminal3/t3n-sdk@5.45.0`
typings (`package/dist/index.d.ts`):

```ts
tenant.maps.create(input: MapCreateInput, opts?: TenantTargetOptions): Promise<unknown>
tenant.maps.entrySet(tail: string, key: string, value: string, opts?): Promise<void>
tenant.maps.entryGet(tail: string, key: string, opts?): Promise<string | null>
tenant.maps.getStatus(tail: string, opts?): Promise<MapLifecycleStatus>

interface MapCreateInput {
  tail: string;
  visibility: MapVisibility;
  writers: WriterSet;       // "all" | { only: number[] }
  readers?: ReaderSet;      // "all" | { only: number[] }
  keyValidator?: unknown;
}
```

Important documented caveats:

- The create-map guide and the SDK typings agree that omitting `readers` is a
  footgun: the runtime defaults it to deny-all, so the map can be created but
  not read. FormFerry always sets `readers` explicitly.
- `map-entry-get` requires a paired contract-side registration of at least
  1.24.0 for the optional tenant argument, according to the SDK typings. This
  must be verified on the target node.
- Sensitive reads inside a TEE contract use the `kv-store` host interface
  (`kv_store::get`), so a production design should read through a contract
  rather than the owner control plane.

## Retrieval and sharing

There is no public ADK method named `shareProfileFields` or
`retrieveSelectedFields`. The closest official primitives are:

1. **Verifiable Presentations with selective disclosure.** T3's Smart VC
   documentation says VPs are shared with a specific verifier and that
   zero-knowledge proofs enable selective disclosure. This is the eventual
   standards-based path for presenting selected claims.
2. **TEE contract evaluation.** The Private Document Vault / Private Doc
   Scanner pattern stores user data in a vault contract and lets an agent ask
   yes/no or threshold questions such as "net pay at least 3,000?". The agent
   never sees the underlying value. This is the right place to enforce a
   consent policy in production.
3. **Member delegation.** `client.updateMemberDelegation(...)`, `fanOutGrant`,
   and `readOnlyScopes` grant an agent exactly the contract functions it needs.
   This is the scoped, revocable authorization path for a requester.

For the current small project, FormFerry implements the purpose-to-fields
policy in its own policy layer, then writes the filtered disclosure. That is a
real, testable product behaviour, but it is not TEE-enforced. `src/adapters/sdk.js`
labels the production hardening TODOs.

## Audit

Confirmed APIs:

- `client.getAuditEvents(opts?)` reads the caller's own audit events. Options:
  `{ pii_did?, limit?, cursor? }`. The return is an `AuditPage` with
  `AuditBatch[]`; each batch has `committed` and `events`. Read `committed`
  before treating an event as durable.
- `client.getActivityLog(opts?)` reads the caller's organisation-wide agent
  activity log. It is metadata only (DIDs, contract, function, outcome), not
  call arguments or payloads. It is admin-scoped for an org admin, otherwise
  limited to the caller's own activity.
- Contract dispatches are audited automatically. A contract can attach
  `custom` labels to its own activity entry for filtering.
- `getAuditEvents()` and `getActivityLog()` are not the same thing: the former
  is the caller's detailed PII-inclusive audit trail; the latter is org-level
  metadata.

FormFerry's `logAccess()` currently appends a consent record to a private
tenant map. That is an application-level ledger, not T3's native audit event
stream. T3N maintains its own native audit and activity logs for audited
dispatches; whether every map control call appears in those logs still needs
live verification. The production TODO is to emit a TEE contract call whose
response carries a `custom` label, so the consent decision appears in T3N's
native activity log as well.

## How the adapter maps to these findings

| FormFerry operation | Real T3 implementation | Status |
| - | - | - |
| `createIdentity` | `handshake()` + `authenticate(createEthAuthInput(address))`, read `did.value` | Confirmed flow; live tenant not tested |
| `storeProfile` | `maps.create` for a private map + `maps.entrySet` per field | Confirmed signatures; ACL semantics need live verification |
| `getProfile` | `maps.entryGet` per field | Confirmed signature; node/contract version requirement needs verification |
| `logAccess` | Append to a private consent-log map via `entryGet` + `entrySet` | Confirmed signatures; concurrency/native-audit TODOs |
| `getAuditLog` | Read the same private consent-log map | Works as an app ledger; not T3's native audit read |
| (future) native audit read | `client.getAuditEvents({ pii_did, limit, cursor })` | Documented; not wired into the CLI yet |
| (future) requester authorization | Member delegation / `readOnlyScopes` / TEE contract function | Documented; not implemented |
| (future) selective disclosure proof | Verifiable Presentation with ZK selective disclosure | Documented T3 capability; not implemented |

## Environment variables

Confirmed or directly documented:

- `T3N_API_KEY` - API key from the T3 claim page. Required for the real SDK
  backend. Never commit it.
- `T3N_ENV` - FormFerry's name for the cluster environment; values
  `sandbox`, `testnet`, `production` are used by the SDK typings and docs.
  The SDK's public default is `testnet`.

FormFerry-only variables:

- `FORMFERRY_BACKEND` - `mock` (default) or `sdk`.
- `FORMFERRY_DATA_DIR` - local vault/artifact directory.
- `FORMFERRY_T3_PROFILE_MAP` - optional real-mode profile map tail.
- `FORMFERRY_T3_AUDIT_MAP` - optional real-mode consent-log map tail.
- `FORMFERRY_STATS_PATH` - optional default stats output path.

## Assumptions and TODOs that need live verification

These are the items explicitly marked in code where relevant. They are not
invented SDK signatures; they are operational questions the public docs do not
fully answer.

1. **Map availability without a TEE contract.** The docs show `maps.create` and
   `maps.entrySet` in a tenant with contracts. It is not proven here that the
   owner control plane can create and read a private map immediately on a
   fresh tenant with no contract deployed. Verify against a claimed key.
2. **`map-entry-get` version requirement.** The SDK typings state that reading
   with the optional tenant argument requires a paired contract-side
   registration of 1.24.0 or later. Verify the node version and whether
   `entryGet` works without it.
3. **Map ACL choice.** FormFerry currently creates private maps with
   `readers: "all"` so the owner client can read back entries without a
   deployed contract. This means every contract in that tenant may read the
   map. Before production, deploy the FormFerry TEE contract and scope readers
   to `{ only: [contractId] }`.
4. **Consent-log concurrency.** The real adapter stores the consent ledger as
   one JSON array under one map key. This is fine for a single CLI writer but
   is a lost-update race with concurrent writers and cannot be appended to by a
   contract. Use one entry per record plus an index, or native T3N audit
   custom labels.
5. **Native audit integration.** T3N audits audited dispatches automatically;
   FormFerry does not yet read `getAuditEvents()` in the CLI or emit contract
   `custom` labels. The local consent ledger is the current audit source. It is
   not confirmed that every map control call appears in `getAuditEvents()` or
   `getActivityLog()`; verify on a live tenant.
6. **TEE enforcement.** The policy is applied in the local process. A
   production privacy claim should move the policy into a TEE contract and use
   delegation so the raw profile never returns to the caller.
7. **Live test completed.** The real SDK path has now been executed against
   testnet with a claimed key. No additional Terminal 3 accounts were created;
   the 15 demo personas are org-owned agent DIDs under the single tenant.
   Results and remaining limitations are in `LIVE_RUN.md`.
8. **Org requirement.** The docs say an organisation is needed for agents and
   funding, but FormFerry uses only the user's own tenant. Whether a
   tenant-only account can use all map operations without creating an
   organisation is not explicitly shown and needs verification.

## What was deliberately not done

- No Terminal 3 account or API key was created.
- No real personal data was used. All fixtures are fictional (`Alex Demo`,
  `example.com`, `+1-555-0100`, `Example City`).
- No SDK call signature was invented and presented as real. Confirmed calls
  are used in `src/adapters/sdk.js`; assumptions are marked `TODO` with the
  question to verify.
- No claim that the local demo statistics represent real adoption.
