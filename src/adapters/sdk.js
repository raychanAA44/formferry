import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, stat, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { T3ClientAdapter } from "./base.js";
import { isProfileField, PROFILE_FIELDS, validateProfile } from "../lib/profile.js";

const PROFILE_MAP_TAIL = "formferry-profile";
const IDENTITY_MAP_TAIL = "formferry-identities";
const AUDIT_MAP_TAIL = "formferry-consent-log";
const IDENTITIES_KEY = "identities";
const AUDIT_LOG_KEY = "consent-log";
const DEFAULT_ORG_NAME = "FormFerry Demo";
const VALID_ENVIRONMENTS = new Set(["sandbox", "testnet", "production"]);
const LOCK_DIR = path.join(os.tmpdir(), "formferry-t3-locks");
const LOCK_TIMEOUT_MS = 30000;

function isAlreadyExists(error) {
  return /already exists/i.test(String(error?.message ?? error));
}

function profileKey(identityDid, field) {
  return `${identityDid}:${field}`;
}

async function withLocalLock(name, operation) {
  await mkdir(LOCK_DIR, { recursive: true });
  const lockPath = path.join(
    LOCK_DIR,
    `${createHash("sha256").update(name).digest("hex")}.lock`,
  );
  const startedAt = Date.now();
  let handle = null;

  while (!handle) {
    try {
      handle = await open(lockPath, "wx");
    } catch (error) {
      if (error.code !== "EEXIST") {
        throw error;
      }
      try {
        const info = await stat(lockPath);
        if (Date.now() - info.mtimeMs > LOCK_TIMEOUT_MS) {
          await unlink(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() - startedAt > LOCK_TIMEOUT_MS) {
        throw new Error(
          `Timed out waiting for the local T3 write lock at ${lockPath}. Another FormFerry process may be stuck.`,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 50 + Math.random() * 100));
    }
  }

  try {
    return await operation();
  } finally {
    await handle.close().catch(() => {});
    await unlink(lockPath).catch(() => {});
  }
}

/**
 * Real Terminal 3 adapter.
 *
 * Everything below marked CONFIRMED was checked against the public T3 docs
 * (https://docs.terminal3.io) and the published @terminal3/t3n-sdk 5.45.0
 * type definitions. Everything marked TODO still needs verification against a
 * live tenant before it should be called production-ready.
 */
export class SdkAdapter extends T3ClientAdapter {
  constructor({ env = process.env, logger = console } = {}) {
    super();
    this.env = env;
    this.logger = logger;
    this.apiKey = (env.T3N_API_KEY ?? "").trim();
    this.environment = (env.T3N_ENV ?? "testnet").trim();
    this.profileMapTail = env.FORMFERRY_T3_PROFILE_MAP ?? PROFILE_MAP_TAIL;
    this.identityMapTail = env.FORMFERRY_T3_IDENTITY_MAP ?? IDENTITY_MAP_TAIL;
    this.auditMapTail = env.FORMFERRY_T3_AUDIT_MAP ?? AUDIT_MAP_TAIL;
    this.organizationName = env.FORMFERRY_T3_ORG_NAME ?? DEFAULT_ORG_NAME;
    this.sdk = null;
    this.t3n = null;
    this.tenant = null;
    this.identityDid = null;
    this.organizationDid = env.FORMFERRY_T3_ORG ?? null;
    this.readyMaps = new Set();

    if (!this.apiKey) {
      throw new Error(
        "FORMFERRY_BACKEND=sdk requires T3N_API_KEY. Get a key from the Terminal 3 claim page; do not commit it.",
      );
    }
    if (!VALID_ENVIRONMENTS.has(this.environment)) {
      throw new Error(
        `T3N_ENV must be one of ${[...VALID_ENVIRONMENTS].join(", ")}; got "${this.environment}".`,
      );
    }
  }

  get backendName() {
    return "sdk";
  }

  describeStorage() {
    const org = this.organizationDid ? `, org ${this.organizationDid}` : "";
    return `Terminal 3 tenant ${this.identityDid ?? "(not connected)"}${org} private maps`;
  }

  async #connect() {
    if (this.tenant) {
      return this.tenant;
    }

    let sdk;
    try {
      sdk = await import("@terminal3/t3n-sdk");
    } catch (error) {
      throw new Error(
        "The real T3 backend needs the SDK. Run `npm install @terminal3/t3n-sdk` (latest) and retry. " +
          `Underlying error: ${error.message}`,
      );
    }

    const {
      T3nClient,
      TenantClient,
      setEnvironment,
      loadWasmComponent,
      resolveTrustAnchor,
      eth_get_address,
      metamask_sign,
      createEthAuthInput,
      getNodeUrl,
    } = sdk;

    // CONFIRMED: quickstart flow.
    // https://docs.terminal3.io/developers/adk/get-started/quickstart
    setEnvironment(this.environment);
    const wasmComponent = await loadWasmComponent();
    const address = eth_get_address(this.apiKey);

    const t3n = new T3nClient({
      trustAnchor: await resolveTrustAnchor(this.environment),
      wasmComponent,
      handlers: {
        EthSign: metamask_sign(address, undefined, this.apiKey),
      },
    });

    await t3n.handshake();
    const did = await t3n.authenticate(createEthAuthInput(address));
    const tenantDid = did.value;

    // CONFIRMED: TenantClient setup.
    // https://docs.terminal3.io/developers/adk/get-started/prerequisites/set-up-dev-env
    const tenant = new TenantClient({
      t3n,
      baseUrl: getNodeUrl(),
      tenantDid,
    });
    await tenant.tenant.me();

    this.sdk = sdk;
    this.t3n = t3n;
    this.tenant = tenant;
    this.identityDid = tenantDid;
    return tenant;
  }

  async #ensureOrg() {
    await this.#connect();
    if (this.organizationDid) {
      return this.organizationDid;
    }

    const organizations = await this.t3n.myOrgs();
    if (organizations.length > 0) {
      this.organizationDid = organizations[0].value;
      return this.organizationDid;
    }

    const created = await this.t3n.createOrganisation(this.organizationName);
    this.organizationDid = created.value;
    return this.organizationDid;
  }

  async #ensureMap(tail) {
    const tenant = await this.#connect();
    if (this.readyMaps.has(tail)) {
      return;
    }

    // CONFIRMED: maps.getStatus(tail) and maps.create({...}).
    // https://docs.terminal3.io/developers/adk/tips/create-kv-maps
    let status = null;
    try {
      status = await tenant.maps.getStatus(tail);
    } catch {
      // TODO: docs say getStatus needs a paired contract-side registration
      // (1.24.0+). On clusters/node versions where it is unavailable, fall
      // through to create() and tolerate "already exists". Verify on the
      // target node before production use.
    }

    if (status === "active") {
      this.readyMaps.add(tail);
      return;
    }
    if (status === "deleting") {
      throw new Error(
        `The T3 map "${tail}" is still being deleted. Retry after deletion settles.`,
      );
    }

    try {
      await tenant.maps.create({
        tail,
        visibility: "private",
        writers: { only: [] },
        // TODO: `readers: "all"` is a stopgap so this owner client can read
        // entries back via maps.entryGet without deploying the FormFerry TEE
        // contract first. It means every contract in this tenant may read the
        // map. Before production: deploy the FormFerry policy TEE contract,
        // change readers to { only: [contractId] }, and move policy evaluation
        // inside the enclave. Verify the actual ACL semantics on a live node.
        readers: "all",
      });
    } catch (error) {
      if (!isAlreadyExists(error)) {
        throw error;
      }
    }
    this.readyMaps.add(tail);
  }

  async #readIdentities() {
    await this.#ensureMap(this.identityMapTail);
    const raw = await this.tenant.maps.entryGet(this.identityMapTail, IDENTITIES_KEY);
    if (!raw) {
      return [];
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(
        `The T3 identity registry entry "${IDENTITIES_KEY}" is not valid JSON; refusing to overwrite it.`,
      );
    }
    if (!Array.isArray(parsed)) {
      throw new Error(
        `The T3 identity registry entry "${IDENTITIES_KEY}" must be a JSON array.`,
      );
    }
    return parsed;
  }

  async #writeIdentities(identities) {
    await this.tenant.maps.entrySet(
      this.identityMapTail,
      IDENTITIES_KEY,
      JSON.stringify(identities),
    );
  }

  async #isKnownIdentity(identityDid) {
    if (identityDid === this.identityDid) {
      return true;
    }
    const identities = await this.#readIdentities();
    return identities.some((identity) => identity.did === identityDid);
  }

  async createIdentity({ label = "Alex Demo" } = {}) {
    await this.#connect();

    return withLocalLock(`${this.identityDid}:${this.identityMapTail}`, async () => {
      await this.#ensureMap(this.identityMapTail);
      const identities = await this.#readIdentities();

      if (identities.length === 0) {
        // CONFIRMED: there is no separate createIdentity() for the account
        // owner in the ADK. The first successful authenticate() returns the
        // did:t3n identity assigned to the tenant.
        // See https://docs.terminal3.io/t3n/how-t3n-works/did
        const identity = {
          did: this.identityDid,
          label,
          backend: "sdk",
          kind: "tenant",
          createdAt: new Date().toISOString(),
        };
        await this.#writeIdentities([identity]);
        return identity;
      }

      const organizationDid = await this.#ensureOrg();
      const agent = await this.t3n.createAgent(organizationDid, label);
      const identity = {
        did: agent.agentDid.value,
        label,
        backend: "sdk",
        kind: "agent",
        organizationDid,
        createdAt: new Date().toISOString(),
      };
      identities.push(identity);
      await this.#writeIdentities(identities);
      return identity;
    });
  }

  async storeProfile(identityDid, profile) {
    const cleanProfile = validateProfile(profile);
    await this.#connect();
    if (!(await this.#isKnownIdentity(identityDid))) {
      throw new Error(
        `The sdk backend can only write profiles for identities enrolled through it; unknown identity ${identityDid}.`,
      );
    }

    await this.#ensureMap(this.profileMapTail);

    // CONFIRMED: maps.entrySet(tail, key, value, opts?) writes UTF-8 key/value
    // entries through the tenant management surface.
    for (const [field, value] of Object.entries(cleanProfile)) {
      await this.tenant.maps.entrySet(
        this.profileMapTail,
        profileKey(identityDid, field),
        value,
      );
    }

    await this.tenant.maps.entrySet(
      this.profileMapTail,
      profileKey(identityDid, "_meta"),
      JSON.stringify({ updatedAt: new Date().toISOString(), backend: "sdk" }),
    );

    // TODO: storing one map entry per field is deliberate (selective release),
    // but the production design should encrypt each field under a key held by
    // the user and enforce reads through a TEE contract. The current private
    // map is encrypted at rest by T3N but is still readable by tenant
    // contracts allowed by the map ACL above.
    return { identityDid, profile: cleanProfile, updatedAt: new Date().toISOString() };
  }

  async getProfile(identityDid, fields = PROFILE_FIELDS) {
    await this.#connect();
    await this.#ensureMap(this.profileMapTail);

    const requested = [...new Set(fields)].filter((field) => isProfileField(field));
    const profile = {};
    for (const field of requested) {
      // CONFIRMED signature: entryGet(tail, key, opts?) -> string | null.
      const value = await this.tenant.maps.entryGet(
        this.profileMapTail,
        profileKey(identityDid, field),
      );
      if (value !== null) {
        profile[field] = value;
      }
    }

    if (Object.keys(profile).length === 0 && identityDid === this.identityDid) {
      for (const field of requested) {
        const legacy = await this.tenant.maps.entryGet(this.profileMapTail, field);
        if (legacy !== null) {
          profile[field] = legacy;
        }
      }
    }

    return Object.keys(profile).length > 0 ? profile : null;
  }

  async logAccess(accessRecord) {
    await this.#connect();
    await this.#ensureMap(this.auditMapTail);

    // CONFIRMED: entryGet/entrySet signatures from the published SDK typings.
    // The local lock serialises read-modify-write across FormFerry CLI
    // processes on this machine. It is not a distributed lock: two hosts
    // writing this tenant's map would still lose updates. TODO for production:
    // write one entry per record plus an append-only index, or emit a TEE
    // contract call whose response carries a `custom` label; T3N then records
    // that label in its native activity audit log.
    return withLocalLock(`${this.identityDid}:${this.auditMapTail}`, async () => {
      const raw = await this.tenant.maps.entryGet(this.auditMapTail, AUDIT_LOG_KEY);
      let entries = [];
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            entries = parsed;
          }
        } catch {
          throw new Error(
            `The T3 consent log entry "${AUDIT_LOG_KEY}" is not valid JSON; refusing to overwrite it.`,
          );
        }
      }

      const entry = {
        ...structuredClone(accessRecord),
        id: accessRecord.id ?? `audit-${randomUUID().slice(0, 12)}`,
        backend: "sdk",
        seq: entries.length + 1,
        timestamp: accessRecord.timestamp ?? new Date().toISOString(),
      };
      entries.push(entry);
      await this.tenant.maps.entrySet(
        this.auditMapTail,
        AUDIT_LOG_KEY,
        JSON.stringify(entries),
      );
      return structuredClone(entry);
    });
  }

  async getAuditLog() {
    await this.#connect();
    await this.#ensureMap(this.auditMapTail);
    const raw = await this.tenant.maps.entryGet(this.auditMapTail, AUDIT_LOG_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  }

  async listIdentities() {
    await this.#connect();
    const identities = await this.#readIdentities();
    if (identities.length > 0) {
      return identities;
    }
    return [
      {
        did: this.identityDid,
        label: "Terminal 3 tenant",
        backend: "sdk",
        kind: "tenant",
      },
    ];
  }

  async getLatestIdentity() {
    const identities = await this.listIdentities();
    return identities.at(-1) ?? null;
  }
}
