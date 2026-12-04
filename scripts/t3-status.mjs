import {
  T3nClient,
  TenantClient,
  setEnvironment,
  loadWasmComponent,
  resolveTrustAnchor,
  eth_get_address,
  metamask_sign,
  createEthAuthInput,
  getNodeUrl,
  formatTokens,
} from "@terminal3/t3n-sdk";

const envName = (process.env.T3N_ENV ?? "testnet").trim();
const apiKey = (process.env.T3N_API_KEY ?? "").trim();
if (!apiKey) throw new Error("missing T3N_API_KEY (load .env first)");

setEnvironment(envName);
const wasmComponent = await loadWasmComponent();
const address = eth_get_address(apiKey);
const t3n = new T3nClient({
  trustAnchor: await resolveTrustAnchor(envName),
  wasmComponent,
  handlers: { EthSign: metamask_sign(address, undefined, apiKey) },
});
await t3n.handshake();
const did = await t3n.authenticate(createEthAuthInput(address));
const tenantDid = did.value;
const tenant = new TenantClient({ t3n, baseUrl: getNodeUrl(), tenantDid });
const me = await tenant.tenant.me();
const organizations = await t3n.myOrgs();
const balance = await t3n.getBalance();
const usage = await t3n.getUsage({ limit: 20 });
const activity = await t3n.getActivityLog({ limit: 20 });

const identityMapTail = process.env.FORMFERRY_T3_IDENTITY_MAP ?? "formferry-identities";
const auditMapTail = process.env.FORMFERRY_T3_AUDIT_MAP ?? "formferry-consent-log";
let identities = [];
let auditEntries = 0;
try {
  const rawIdentities = await tenant.maps.entryGet(identityMapTail, "identities");
  if (rawIdentities) {
    const parsed = JSON.parse(rawIdentities);
    if (Array.isArray(parsed)) identities = parsed;
  }
} catch {
  identities = [];
}
try {
  const rawAudit = await tenant.maps.entryGet(auditMapTail, "consent-log");
  if (rawAudit) {
    const parsed = JSON.parse(rawAudit);
    if (Array.isArray(parsed)) auditEntries = parsed.length;
  }
} catch {
  auditEntries = 0;
}

console.log(
  JSON.stringify(
    {
      tenantDid,
      address,
      label: me.label,
      status: me.status,
      organizations: organizations.map((organization) => organization.value ?? organization),
      balance: {
        available: balance.available,
        reserved: balance.reserved,
        tokens: formatTokens(balance.available),
        creditExhausted: balance.credit_exhausted,
      },
      usageEntries: usage.entries.map((entry) => ({
        seq: entry.seq_no,
        kind: entry.kind,
        amount: entry.amount,
        direction: entry.direction,
        reason: entry.reason ?? null,
        note: entry.note ?? null,
      })),
      activityEntries: activity.entries.map((entry) => ({
        seq: entry.seq_no,
        timestampMs: entry.timestamp_ms,
        actor: entry.actor,
        contract: entry.contract,
        function: entry.function,
        outcome: entry.outcome,
      })),
      activityNextSeq: activity.next_seq ?? null,
      formferry: {
        identities: identities.length,
        identityDids: identities.map((identity) => identity.did),
        auditEntries,
      },
    },
    null,
    2,
  ),
);
