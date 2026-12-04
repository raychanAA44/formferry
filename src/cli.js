#!/usr/bin/env node
import path from "node:path";
import { createAdapter } from "./adapters/index.js";
import { assertKnownFlags, parseArgv, requireStringFlag } from "./lib/args.js";
import { readJson } from "./lib/fsutil.js";
import { fixturePath, resolveDataDir, resolveStatsPath } from "./lib/paths.js";
import { parseFieldList, PROFILE_FIELDS } from "./lib/profile.js";
import { validatePolicy } from "./lib/policy.js";
import { FormFerryService } from "./services/formferry.js";

const USAGE = `FormFerry - privacy form filling with purpose-bound consent

Usage:
  formferry enroll  [--profile <file>] [--label <name>] [--data-dir <dir>]
  formferry request --request <file> [--identity <did>]
  formferry request --requester <name> --purpose <purpose> --fields <a,b,c>
  formferry audit   [--json]
  formferry stats   [--json] [--out <file>]
  formferry help
  formferry --version

Common options:
  --backend mock|sdk     Backend override (default: FORMFERRY_BACKEND or mock)
  --data-dir <dir>       Mock vault / local artifact directory
  --policy <file>        Consent policy JSON (default: fixtures/policies/consent-policy.json)
  --json                 Machine-readable output where supported
  --help                 Show this help

Examples:
  node src/cli.js enroll
  node src/cli.js request --request fixtures/requests/hackathon-registration.json
  node src/cli.js request --request fixtures/requests/shipping.json
  node src/cli.js audit
  node src/cli.js stats

The default mock backend makes no network calls and uses fictional demo data only.
Set FORMFERRY_BACKEND=sdk and T3N_API_KEY to use the real Terminal 3 SDK.
`;

const COMMON_FLAGS = ["backend", "data-dir", "policy", "help"];

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function formatFields(fields) {
  return fields.length > 0 ? fields.join(", ") : "(none)";
}

function formatWithheld(withheldFields) {
  if (withheldFields.length === 0) {
    return "(none)";
  }
  return withheldFields
    .map((entry) => `${entry.field} - ${entry.reason}`)
    .join("; ");
}

async function loadPolicy(flags) {
  const policyPath =
    typeof flags.policy === "string"
      ? path.resolve(process.cwd(), flags.policy)
      : fixturePath("policies", "consent-policy.json");
  return validatePolicy(await readJson(policyPath));
}

async function resolveRequest(flags) {
  if (typeof flags.request === "string" && flags.request.trim() !== "") {
    return readJson(path.resolve(process.cwd(), flags.request.trim()));
  }

  return {
    requester: requireStringFlag(flags, "requester"),
    purpose: requireStringFlag(flags, "purpose"),
    requestedFields: parseFieldList(requireStringFlag(flags, "fields")),
    reason: typeof flags.reason === "string" ? flags.reason : "",
  };
}

async function commandEnroll({ flags, service }) {
  assertKnownFlags(flags, [...COMMON_FLAGS, "profile", "label", "json"]);
  const profilePath =
    typeof flags.profile === "string"
      ? path.resolve(process.cwd(), flags.profile)
      : fixturePath("profiles", "alex-demo.json");
  const profile = await readJson(profilePath);
  const result = await service.enroll({
    profile,
    label: typeof flags.label === "string" ? flags.label : undefined,
  });

  if (flags.json) {
    printJson(result);
    return;
  }

  console.log(`Enrolled ${result.identity.label}`);
  console.log(`  DID:     ${result.identity.did}`);
  console.log(`  Storage: ${result.storage}`);
  console.log(`  Fields:  ${formatFields(PROFILE_FIELDS)}`);
  console.log(`  Profile source: ${profilePath}`);
}

async function commandRequest({ flags, service }) {
  assertKnownFlags(flags, [
    ...COMMON_FLAGS,
    "request",
    "requester",
    "purpose",
    "fields",
    "reason",
    "identity",
    "json",
  ]);

  const request = await resolveRequest(flags);
  const result = await service.request({
    request,
    identityDid: typeof flags.identity === "string" ? flags.identity : undefined,
  });

  if (flags.json) {
    printJson(result);
    return;
  }

  const { disclosure, receipt, audit } = result;
  console.log(`Disclosure ${disclosure.disclosureId}`);
  console.log(`  Requester: ${disclosure.requester}`);
  console.log(`  Purpose:   ${disclosure.purpose} - ${disclosure.purposeDescription}`);
  console.log(`  Subject:   ${disclosure.subjectDid}`);
  console.log(`  Shared (${disclosure.sharedFields.length}): ${formatFields(disclosure.sharedFields)}`);
  console.log(
    `  Withheld (${receipt.withheldFields.length}): ${formatWithheld(receipt.withheldFields)}`,
  );
  console.log(`  Decision:  ${receipt.decision}`);
  console.log("  Released data:");
  console.log(
    JSON.stringify(disclosure.data, null, 2)
      .split("\n")
      .map((line) => `    ${line}`)
      .join("\n"),
  );
  console.log(`  Disclosure JSON: ${result.paths.disclosure}`);
  console.log(`  Receipt:         ${result.paths.receipt}`);
  console.log(`  Consent record:  ${audit.id} (seq ${audit.seq})`);
}

async function commandAudit({ flags, service }) {
  assertKnownFlags(flags, [...COMMON_FLAGS, "json"]);
  const entries = await service.audit();

  if (flags.json) {
    printJson(entries);
    return;
  }

  if (entries.length === 0) {
    console.log("Audit log is empty. Run enroll and request first.");
    return;
  }

  console.log(`Audit log (${entries.length} record${entries.length === 1 ? "" : "s"})`);
  entries.forEach((entry, index) => {
    console.log("");
    console.log(`${index + 1}. ${entry.timestamp} ${entry.id} [${entry.decision ?? "record"}]`);
    console.log(`   Requester: ${entry.requester}`);
    console.log(`   Purpose:   ${entry.purpose}`);
    console.log(`   Shared:    ${formatFields(entry.sharedFields ?? [])}`);
    console.log(`   Withheld:  ${formatWithheld(entry.withheldFields ?? [])}`);
    if (entry.disclosureFile) {
      console.log(`   Files:     ${entry.disclosureFile}, ${entry.receiptFile}`);
    }
  });
}

async function commandStats({ flags, service }) {
  assertKnownFlags(flags, [...COMMON_FLAGS, "json", "out"]);
  const { stats, path: statsPath } = await service.stats();

  if (flags.json) {
    printJson(stats);
    return;
  }

  console.log("FormFerry stats");
  console.log(`  Backend:                   ${stats.backend}`);
  console.log(`  Unique identities enrolled: ${stats.uniqueIdentitiesEnrolled}`);
  console.log(`  Requests served:            ${stats.requestsServed}`);
  console.log(`  Fields shared:              ${stats.fieldsShared}`);
  console.log(`  Fields withheld:            ${stats.fieldsWithheld}`);
  console.log(`  Partial disclosures:        ${stats.partialDisclosures}`);
  const purposes = Object.entries(stats.byPurpose);
  console.log(
    `  Requests by purpose:        ${
      purposes.length === 0
        ? "(none)"
        : purposes.map(([purpose, count]) => `${purpose}=${count}`).join(", ")
    }`,
  );
  console.log(`  Wrote:                      ${statsPath}`);
}

async function main() {
  const { command, flags } = parseArgv(process.argv.slice(2));

  if (flags.version) {
    console.log("formferry 0.1.0");
    return;
  }

  if (flags.help || command === "help" || command === "--help" || command === null) {
    process.stdout.write(USAGE);
    return;
  }

  const backend = typeof flags.backend === "string" ? flags.backend : process.env.FORMFERRY_BACKEND ?? "mock";
  const dataDir = resolveDataDir(
    typeof flags["data-dir"] === "string" ? flags["data-dir"] : process.env.FORMFERRY_DATA_DIR,
  );
  const policy = await loadPolicy(flags);
  const statsPath = resolveStatsPath(
    typeof flags.out === "string" ? flags.out : process.env.FORMFERRY_STATS_PATH,
  );

  const adapter = await createAdapter({ backend, dataDir, logger: console });
  const service = new FormFerryService({
    adapter,
    policy,
    dataDir,
    statsPath,
    logger: console,
  });

  const context = { flags, service, dataDir, statsPath, adapter };

  switch (command) {
    case "enroll":
      await commandEnroll(context);
      break;
    case "request":
      await commandRequest(context);
      break;
    case "audit":
      await commandAudit(context);
      break;
    case "stats":
      await commandStats(context);
      break;
    default:
      throw new Error(`Unknown command "${command}". Run \`formferry help\` for usage.`);
  }
}

main().catch((error) => {
  console.error(`Error: ${error.message}`);
  if (process.env.FORMFERRY_DEBUG) {
    console.error(error.stack);
  }
  process.exitCode = 1;
});
