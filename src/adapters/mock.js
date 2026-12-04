import { randomUUID } from "node:crypto";
import path from "node:path";
import { T3ClientAdapter } from "./base.js";
import { readJsonIfExists, writeJsonAtomic } from "../lib/fsutil.js";
import { validateProfile } from "../lib/profile.js";

const EMPTY_STORE = Object.freeze({
  version: 1,
  backend: "mock",
  identities: [],
  profiles: {},
  accessLog: [],
});

function freshStore() {
  return {
    ...EMPTY_STORE,
    identities: [],
    profiles: {},
    accessLog: [],
  };
}

export class MockAdapter extends T3ClientAdapter {
  constructor({ dataDir, logger = console, notice = true } = {}) {
    super();
    if (!dataDir) {
      throw new Error("MockAdapter requires a data directory.");
    }
    this.dataDir = path.resolve(dataDir);
    this.storePath = path.join(this.dataDir, "store.json");
    this.logger = logger;
    this.queue = Promise.resolve();
    if (notice) {
      this.logger.error(
        `[MOCK MODE] Using a local JSON vault at ${this.storePath}. No Terminal 3 network calls are made.`,
      );
      this.logger.error(
        "[MOCK MODE] Set FORMFERRY_BACKEND=sdk and T3N_API_KEY to use the real T3N SDK.",
      );
    }
  }

  get backendName() {
    return "mock";
  }

  describeStorage() {
    return `local JSON vault at ${this.storePath}`;
  }

  async #load() {
    const store = await readJsonIfExists(this.storePath, null);
    if (!store) {
      return freshStore();
    }
    return {
      ...freshStore(),
      ...store,
      identities: Array.isArray(store.identities) ? store.identities : [],
      profiles: store.profiles && typeof store.profiles === "object" ? store.profiles : {},
      accessLog: Array.isArray(store.accessLog) ? store.accessLog : [],
    };
  }

  async #save(store) {
    await writeJsonAtomic(this.storePath, store);
  }

  #mutate(mutator) {
    const operation = this.queue.then(async () => {
      const store = await this.#load();
      const result = await mutator(store);
      await this.#save(store);
      return result;
    });
    this.queue = operation.catch(() => {});
    return operation;
  }

  async createIdentity({ label = "Alex Demo" } = {}) {
    return this.#mutate((store) => {
      const identity = {
        did: `did:t3n:mock:${randomUUID().replaceAll("-", "").slice(0, 32)}`,
        label,
        backend: "mock",
        createdAt: new Date().toISOString(),
      };
      store.identities.push(identity);
      return structuredClone(identity);
    });
  }

  async storeProfile(identityDid, profile) {
    const cleanProfile = validateProfile(profile);
    return this.#mutate((store) => {
      const identity = store.identities.find((item) => item.did === identityDid);
      if (!identity) {
        throw new Error(`Unknown identity "${identityDid}". Run enroll first.`);
      }
      const record = {
        identityDid,
        profile: cleanProfile,
        updatedAt: new Date().toISOString(),
      };
      store.profiles[identityDid] = record;
      return structuredClone(record);
    });
  }

  async getProfile(identityDid) {
    await this.queue;
    const store = await this.#load();
    const record = store.profiles[identityDid];
    return record ? structuredClone(record.profile) : null;
  }

  async logAccess(accessRecord) {
    return this.#mutate((store) => {
      const entry = {
        ...structuredClone(accessRecord),
        id: accessRecord.id ?? `audit-${randomUUID().slice(0, 12)}`,
        backend: "mock",
        seq: store.accessLog.length + 1,
        timestamp: accessRecord.timestamp ?? new Date().toISOString(),
      };
      store.accessLog.push(entry);
      return structuredClone(entry);
    });
  }

  async getAuditLog() {
    await this.queue;
    const store = await this.#load();
    return structuredClone(store.accessLog);
  }

  async listIdentities() {
    await this.queue;
    const store = await this.#load();
    return structuredClone(store.identities);
  }

  async getLatestIdentity() {
    await this.queue;
    const store = await this.#load();
    const identity = store.identities.at(-1);
    return identity ? structuredClone(identity) : null;
  }
}
