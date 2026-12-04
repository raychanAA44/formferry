import { randomUUID } from "node:crypto";
import path from "node:path";
import { writeJsonAtomic } from "../lib/fsutil.js";
import { evaluateDisclosure } from "../lib/policy.js";
import { validateProfile } from "../lib/profile.js";

function newIds(now) {
  const token = randomUUID().replaceAll("-", "").slice(0, 10);
  const compact = now.replaceAll("-", "").replaceAll(":", "").replace(".", "").slice(0, 15);
  return {
    disclosureId: `disc-${compact}-${token}`,
    receiptId: `rcpt-${compact}-${token}`,
    consentRecordId: `consent-${compact}-${token}`,
  };
}

export class FormFerryService {
  constructor({ adapter, policy, dataDir, statsPath, logger = console }) {
    this.adapter = adapter;
    this.policy = policy;
    this.dataDir = dataDir;
    this.statsPath = statsPath;
    this.logger = logger;
  }

  async enroll({ profile, label }) {
    const cleanProfile = validateProfile(profile);
    const identity = await this.adapter.createIdentity({
      label: label ?? cleanProfile.name,
    });
    const stored = await this.adapter.storeProfile(identity.did, cleanProfile);

    return {
      identity,
      profile: stored.profile,
      updatedAt: stored.updatedAt,
      storage: this.adapter.describeStorage(),
    };
  }

  async request({ request, identityDid }) {
    const identity = identityDid
      ? { did: identityDid }
      : await this.adapter.getLatestIdentity();

    if (!identity) {
      throw new Error("No enrolled identity found. Run `formferry enroll` first.");
    }

    const requestedFields = Array.isArray(request?.requestedFields)
      ? request.requestedFields
      : undefined;
    const profile = await this.adapter.getProfile(identity.did, requestedFields);
    if (!profile) {
      throw new Error(
        `No stored profile found for ${identity.did}. Run enroll or pass a valid --identity.`,
      );
    }

    const evaluation = evaluateDisclosure({
      policy: this.policy,
      profile,
      request,
    });

    const now = new Date().toISOString();
    const ids = newIds(now);
    const disclosurePath = path.join(
      this.dataDir,
      "disclosures",
      `${ids.disclosureId}.json`,
    );
    const receiptPath = path.join(this.dataDir, "receipts", `${ids.receiptId}.json`);

    const disclosure = {
      schema: "formferry.disclosure.v1",
      disclosureId: ids.disclosureId,
      createdAt: now,
      subjectDid: identity.did,
      requester: evaluation.request.requester,
      purpose: evaluation.request.purpose,
      purposeDescription: evaluation.purposeDescription,
      policyVersion: evaluation.policyVersion,
      sharedFields: evaluation.sharedFields,
      data: evaluation.data,
      withheldCount: evaluation.withheldFields.length,
      receiptId: ids.receiptId,
      notice:
        "Only the fields under data are released. The withheld fields and their reasons are recorded in the subject's receipt and audit log.",
    };

    const receipt = {
      schema: "formferry.receipt.v1",
      receiptId: ids.receiptId,
      disclosureId: ids.disclosureId,
      createdAt: now,
      subjectDid: identity.did,
      requester: evaluation.request.requester,
      purpose: evaluation.request.purpose,
      requestedFields: evaluation.request.requestedFields,
      sharedFields: evaluation.sharedFields,
      withheldFields: evaluation.withheldFields,
      fieldsNotRequested: evaluation.fieldsNotRequested,
      decision: evaluation.decision,
      policyVersion: evaluation.policyVersion,
      consent: {
        recordId: ids.consentRecordId,
        basis: "standing-purpose-policy",
        decision: evaluation.decision,
        recordedAt: now,
      },
    };

    const auditRecord = {
      id: ids.consentRecordId,
      type: "consent.disclosure",
      timestamp: now,
      subjectDid: identity.did,
      requester: evaluation.request.requester,
      purpose: evaluation.request.purpose,
      requestedFields: evaluation.request.requestedFields,
      sharedFields: evaluation.sharedFields,
      withheldFields: evaluation.withheldFields,
      decision: evaluation.decision,
      policyVersion: evaluation.policyVersion,
      disclosureId: ids.disclosureId,
      disclosureFile: path.relative(this.dataDir, disclosurePath),
      receiptFile: path.relative(this.dataDir, receiptPath),
      backend: this.adapter.backendName,
    };

    await writeJsonAtomic(disclosurePath, disclosure);
    await writeJsonAtomic(receiptPath, receipt);
    const audit = await this.adapter.logAccess(auditRecord);

    return {
      disclosure,
      receipt,
      audit,
      paths: {
        disclosure: disclosurePath,
        receipt: receiptPath,
      },
    };
  }

  async audit() {
    return this.adapter.getAuditLog();
  }

  async stats() {
    const identities = await this.adapter.listIdentities();
    const auditLog = await this.adapter.getAuditLog();
    const requestRecords = auditLog.filter(
      (entry) => entry.type === "consent.disclosure",
    );

    const byPurpose = {};
    for (const record of requestRecords) {
      byPurpose[record.purpose] = (byPurpose[record.purpose] ?? 0) + 1;
    }

    const stats = {
      generatedAt: new Date().toISOString(),
      backend: this.adapter.backendName,
      uniqueIdentitiesEnrolled: new Set(identities.map((identity) => identity.did)).size,
      requestsServed: requestRecords.length,
      fieldsShared: requestRecords.reduce(
        (total, record) => total + (record.sharedFields?.length ?? 0),
        0,
      ),
      fieldsWithheld: requestRecords.reduce(
        (total, record) => total + (record.withheldFields?.length ?? 0),
        0,
      ),
      partialDisclosures: requestRecords.filter(
        (record) => record.decision === "partial",
      ).length,
      byPurpose,
    };

    await writeJsonAtomic(this.statsPath, stats);
    return { stats, path: this.statsPath };
  }
}
