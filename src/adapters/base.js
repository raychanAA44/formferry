/**
 * Adapter contract for the private profile vault.
 *
 * Only four operations are required by the product:
 *   createIdentity, storeProfile, getProfile, logAccess.
 *
 * The extra read helpers keep the CLI backend-agnostic for `audit` and `stats`.
 * Implementations: MockAdapter (local JSON, default) and SdkAdapter
 * (@terminal3/t3n-sdk, opt-in with credentials).
 */
export class T3ClientAdapter {
  get backendName() {
    return "unconfigured";
  }

  async createIdentity(_options) {
    throw new Error("createIdentity() is not implemented");
  }

  async storeProfile(_identityDid, _profile) {
    throw new Error("storeProfile() is not implemented");
  }

  async getProfile(_identityDid, _fields) {
    throw new Error("getProfile() is not implemented");
  }

  async logAccess(_accessRecord) {
    throw new Error("logAccess() is not implemented");
  }

  async getAuditLog() {
    throw new Error("getAuditLog() is not implemented");
  }

  async listIdentities() {
    throw new Error("listIdentities() is not implemented");
  }

  async getLatestIdentity() {
    throw new Error("getLatestIdentity() is not implemented");
  }

  describeStorage() {
    return "unspecified storage";
  }
}
