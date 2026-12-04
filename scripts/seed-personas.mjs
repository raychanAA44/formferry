#!/usr/bin/env node
import { readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createAdapter } from "../src/adapters/index.js";
import { readJson } from "../src/lib/fsutil.js";
import { fixturePath, resolveDataDir, resolveStatsPath } from "../src/lib/paths.js";
import { validatePolicy } from "../src/lib/policy.js";
import { FormFerryService } from "../src/services/formferry.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const personasDir = path.join(projectRoot, "fixtures", "profiles", "personas");
const reportPath = path.join(projectRoot, "traction-seed-report.json");
const doubleRequestPersonas = Number(process.env.SEED_DOUBLE_REQUESTS ?? 5);

const backend = process.env.FORMFERRY_BACKEND ?? "mock";
if (backend !== "sdk") {
  throw new Error("This seeding script is for the real backend; set FORMFERRY_BACKEND=sdk.");
}

const adapter = await createAdapter({
  backend,
  dataDir: resolveDataDir(),
  logger: console,
});
const policy = validatePolicy(await readJson(fixturePath("policies", "consent-policy.json")));
const service = new FormFerryService({
  adapter,
  policy,
  dataDir: resolveDataDir(),
  statsPath: resolveStatsPath(),
});

const requestTemplates = {
  "hackathon-registration": await readJson(
    fixturePath("requests", "hackathon-registration.json"),
  ),
  shipping: await readJson(fixturePath("requests", "shipping.json")),
};

const personaFiles = (await readdir(personasDir))
  .filter((file) => file.endsWith(".json"))
  .sort();
if (personaFiles.length !== 15) {
  throw new Error(`Expected 15 persona fixtures, found ${personaFiles.length}.`);
}

const existingIdentities = await adapter.listIdentities();
const identityByLabel = new Map(existingIdentities.map((identity) => [identity.label, identity]));
const existingAudit = await service.audit();
const processed = new Set(
  existingAudit.map((entry) => `${entry.subjectDid}:${entry.purpose}`),
);

const report = {
  generatedAt: new Date().toISOString(),
  backend,
  policyVersion: String(policy.version),
  personas: [],
  totals: {
    personaFixtures: personaFiles.length,
    identitiesEnrolledNow: 0,
    identitiesReused: 0,
    requestsProcessedNow: 0,
    requestsSkippedExisting: 0,
    byPurpose: {},
  },
};

for (const [index, file] of personaFiles.entries()) {
  const profile = await readJson(path.join(personasDir, file));
  const label = profile.name;
  let identity = identityByLabel.get(label);
  let enrolledNow = false;

  if (identity) {
    report.totals.identitiesReused += 1;
    console.log(`[${index + 1}/${personaFiles.length}] reuse ${label} ${identity.did}`);
  } else {
    const enrolled = await service.enroll({ profile, label });
    identity = enrolled.identity;
    identityByLabel.set(label, identity);
    enrolledNow = true;
    report.totals.identitiesEnrolledNow += 1;
    console.log(`[${index + 1}/${personaFiles.length}] enrolled ${label} ${identity.did}`);
  }

  const requests = [
    { purpose: "hackathon-registration", request: requestTemplates["hackathon-registration"] },
  ];
  if (index < doubleRequestPersonas) {
    requests.push({ purpose: "shipping", request: requestTemplates.shipping });
  }

  const personaReport = {
    file,
    label,
    did: identity.did,
    kind: identity.kind ?? null,
    organizationDid: identity.organizationDid ?? null,
    enrolledNow,
    requests: [],
  };

  for (const { purpose, request } of requests) {
    const key = `${identity.did}:${purpose}`;
    if (processed.has(key)) {
      report.totals.requestsSkippedExisting += 1;
      personaReport.requests.push({ purpose, skipped: "already in audit log" });
      console.log(`  skip ${purpose} (already recorded)`);
      continue;
    }

    const result = await service.request({ request, identityDid: identity.did });
    processed.add(key);
    report.totals.requestsProcessedNow += 1;
    report.totals.byPurpose[purpose] = (report.totals.byPurpose[purpose] ?? 0) + 1;
    personaReport.requests.push({
      purpose,
      decision: result.audit.decision,
      disclosureId: result.disclosure.disclosureId,
      sharedFields: result.disclosure.sharedFields,
      withheldCount: result.audit.withheldFields.length,
      auditSeq: result.audit.seq,
    });
    console.log(
      `  ${purpose}: ${result.audit.decision}, shared=${result.disclosure.sharedFields.join(",")}`,
    );
  }

  report.personas.push(personaReport);
}

report.totals.personasSeeded = report.personas.length;
report.totals.identitiesInRegistry = identityByLabel.size;
const personaDids = report.personas.map((persona) => persona.did);
report.totals.auditRecordsForPersonas = [...processed].filter((key) =>
  personaDids.some((did) => key.startsWith(`${did}:`)),
).length;

await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log("");
console.log(JSON.stringify(report.totals, null, 2));
console.log(`Report: ${reportPath}`);
