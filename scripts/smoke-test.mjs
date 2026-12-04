#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI = path.join(ROOT, "src", "cli.js");
const temporaryRoot = mkdtempSync(path.join(tmpdir(), "formferry-smoke-"));
const dataDir = path.join(temporaryRoot, "data");
const statsPath = path.join(temporaryRoot, "stats.json");

const env = {
  ...process.env,
  FORMFERRY_BACKEND: "mock",
  FORMFERRY_DATA_DIR: dataDir,
  FORMFERRY_STATS_PATH: statsPath,
  T3N_API_KEY: "",
};

const results = [];

function record(name, fn) {
  try {
    fn();
    results.push({ name, pass: true });
    console.log(`[PASS] ${name}`);
  } catch (error) {
    results.push({ name, pass: false, error });
    console.log(`[FAIL] ${name}`);
    console.log(`       ${error.message}`);
  }
}

function run(args) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    cwd: ROOT,
    env,
    encoding: "utf8",
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `command failed (${args.join(" ")}), status ${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
    );
  }
  return result;
}

function runJson(args) {
  const result = run([...args, "--json"]);
  try {
    return JSON.parse(result.stdout);
  } catch (error) {
    throw new Error(
      `expected JSON from \`${args.join(" ")} --json\`: ${error.message}\n${result.stdout}`,
    );
  }
}

function mustInclude(haystack, needles, label) {
  for (const needle of needles) {
    if (!haystack.includes(needle)) {
      throw new Error(`${label} missing "${needle}"`);
    }
  }
}

function mustExclude(haystack, needles, label) {
  for (const needle of needles) {
    if (haystack.includes(needle)) {
      throw new Error(`${label} unexpectedly contains "${needle}"`);
    }
  }
}

function findWithheld(entry, field) {
  return (entry.withheldFields ?? []).find((item) => item.field === field);
}

try {
  console.log("FormFerry smoke tests");
  console.log(`  data: ${dataDir}`);
  console.log("");

  const enroll = run(["enroll", "--profile", "fixtures/profiles/alex-demo.json"]);
  if (!enroll.stderr.includes("MOCK MODE")) {
    throw new Error("enroll did not print the MOCK MODE notice on stderr");
  }

  const registration = runJson([
    "request",
    "--request",
    "fixtures/requests/hackathon-registration.json",
  ]);
  const shipping = runJson([
    "request",
    "--request",
    "fixtures/requests/shipping.json",
  ]);

  const registrationFile = registration.paths.disclosure;
  const shippingFile = shipping.paths.disclosure;

  record(
    "1. Registration disclosure contains name and email, never phone or city",
    () => {
      const shared = registration.disclosure.sharedFields;
      mustInclude(shared, ["name", "email"], "registration sharedFields");
      mustInclude(
        Object.keys(registration.disclosure.data),
        ["name", "email"],
        "registration data",
      );

      const serialized = JSON.stringify(registration.disclosure);
      mustExclude(serialized, ["phone", "city"], "registration disclosure JSON");
      if (!existsSync(registrationFile)) {
        throw new Error(`disclosure file not written: ${registrationFile}`);
      }
      mustExclude(
        readFileSync(registrationFile, "utf8"),
        ["phone", "city"],
        "registration disclosure file",
      );

      if (!findWithheld(registration.receipt, "phone")) {
        throw new Error("registration receipt should record phone as withheld");
      }
      if (!findWithheld(registration.receipt, "city")) {
        throw new Error("registration receipt should record city as withheld");
      }
    },
  );

  record(
    "2. Shipping disclosure contains phone and city, never bio",
    () => {
      const shared = shipping.disclosure.sharedFields;
      mustInclude(shared, ["phone", "city"], "shipping sharedFields");
      mustInclude(
        Object.keys(shipping.disclosure.data),
        ["phone", "city"],
        "shipping data",
      );

      const serialized = JSON.stringify(shipping.disclosure);
      mustExclude(serialized, ["bio"], "shipping disclosure JSON");
      if (!existsSync(shippingFile)) {
        throw new Error(`disclosure file not written: ${shippingFile}`);
      }
      mustExclude(
        readFileSync(shippingFile, "utf8"),
        ["bio"],
        "shipping disclosure file",
      );

      if (!findWithheld(shipping.receipt, "bio")) {
        throw new Error("shipping receipt should record bio as withheld");
      }
    },
  );

  const audit = runJson(["audit"]);

  record(
    "3. Audit log gains one consent record per request with full details",
    () => {
      if (!Array.isArray(audit)) {
        throw new Error("audit --json did not return an array");
      }
      if (audit.length !== 2) {
        throw new Error(`expected 2 audit records, got ${audit.length}`);
      }

      for (const entry of audit) {
        if (entry.type !== "consent.disclosure") {
          throw new Error(`unexpected audit record type: ${entry.type}`);
        }
        for (const key of ["requester", "purpose", "sharedFields", "withheldFields"]) {
          if (entry[key] === undefined) {
            throw new Error(`audit record missing ${key}`);
          }
        }
        if (!Array.isArray(entry.sharedFields) || !Array.isArray(entry.withheldFields)) {
          throw new Error("audit sharedFields/withheldFields must be arrays");
        }
      }

      const registrationEntry = audit.find(
        (entry) => entry.purpose === "hackathon-registration",
      );
      const shippingEntry = audit.find((entry) => entry.purpose === "shipping");
      if (!registrationEntry || !shippingEntry) {
        throw new Error("audit log does not contain both purposes");
      }
      if (registrationEntry.requester !== "Example Hackathon Desk") {
        throw new Error("registration requester not recorded correctly");
      }
      if (shippingEntry.requester !== "Example Shipping Co") {
        throw new Error("shipping requester not recorded correctly");
      }
      mustInclude(registrationEntry.sharedFields, ["name", "email"], "registration audit");
      if (!findWithheld(registrationEntry, "phone") || !findWithheld(registrationEntry, "city")) {
        throw new Error("registration audit should record phone and city as withheld");
      }
      mustInclude(shippingEntry.sharedFields, ["phone", "city"], "shipping audit");
      if (!findWithheld(shippingEntry, "bio")) {
        throw new Error("shipping audit should record bio as withheld");
      }
    },
  );

  const stats = runJson(["stats", "--out", statsPath]);

  record(
    "4. Stats match the demo actions and stats.json is written",
    () => {
      if (stats.uniqueIdentitiesEnrolled !== 1) {
        throw new Error(
          `expected 1 unique identity, got ${stats.uniqueIdentitiesEnrolled}`,
        );
      }
      if (stats.requestsServed !== 2) {
        throw new Error(`expected 2 requests served, got ${stats.requestsServed}`);
      }
      if (stats.byPurpose?.["hackathon-registration"] !== 1) {
        throw new Error("stats missing the hackathon-registration request");
      }
      if (stats.byPurpose?.shipping !== 1) {
        throw new Error("stats missing the shipping request");
      }
      if (!existsSync(statsPath)) {
        throw new Error(`stats file not written: ${statsPath}`);
      }
      const written = JSON.parse(readFileSync(statsPath, "utf8"));
      if (written.uniqueIdentitiesEnrolled !== stats.uniqueIdentitiesEnrolled) {
        throw new Error("stats.json does not match printed stats (identities)");
      }
      if (written.requestsServed !== stats.requestsServed) {
        throw new Error("stats.json does not match printed stats (requests)");
      }
    },
  );
} catch (error) {
  console.error("");
  console.error(`Smoke setup failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  const passed = results.filter((result) => result.pass).length;
  const expected = 4;
  console.log("");
  console.log(`${passed}/${expected} smoke tests passed`);
  if (passed !== expected) {
    process.exitCode = 1;
  }
  rmSync(temporaryRoot, { recursive: true, force: true });
}
