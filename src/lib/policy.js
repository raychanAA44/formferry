import { isProfileField, PROFILE_FIELDS } from "./profile.js";

export function validatePolicy(policy) {
  if (!policy || typeof policy !== "object" || Array.isArray(policy)) {
    throw new Error("Consent policy must be a JSON object.");
  }
  if (typeof policy.version !== "string" && typeof policy.version !== "number") {
    throw new Error("Consent policy needs a string or number version.");
  }
  if (!policy.purposes || typeof policy.purposes !== "object" || Array.isArray(policy.purposes)) {
    throw new Error("Consent policy needs a purposes object.");
  }

  const purposes = Object.entries(policy.purposes);
  if (purposes.length === 0) {
    throw new Error("Consent policy must define at least one purpose.");
  }

  for (const [purposeName, purpose] of purposes) {
    if (!purpose || typeof purpose !== "object" || Array.isArray(purpose)) {
      throw new Error(`Purpose "${purposeName}" must be an object.`);
    }
    if (!Array.isArray(purpose.allowedFields)) {
      throw new Error(`Purpose "${purposeName}" needs an allowedFields array.`);
    }

    const allowed = new Set();
    for (const field of purpose.allowedFields) {
      if (!isProfileField(field)) {
        throw new Error(`Purpose "${purposeName}" allows unknown field "${field}".`);
      }
      if (allowed.has(field)) {
        throw new Error(`Purpose "${purposeName}" lists "${field}" twice.`);
      }
      allowed.add(field);
    }

    if (purpose.deniedFields !== undefined) {
      if (
        !purpose.deniedFields ||
        typeof purpose.deniedFields !== "object" ||
        Array.isArray(purpose.deniedFields)
      ) {
        throw new Error(`Purpose "${purposeName}" deniedFields must be an object.`);
      }
      for (const [field, reason] of Object.entries(purpose.deniedFields)) {
        if (!isProfileField(field)) {
          throw new Error(`Purpose "${purposeName}" denies unknown field "${field}".`);
        }
        if (allowed.has(field)) {
          throw new Error(`Purpose "${purposeName}" both allows and denies "${field}".`);
        }
        if (typeof reason !== "string" || reason.trim() === "") {
          throw new Error(`Purpose "${purposeName}" needs a non-empty reason for "${field}".`);
        }
      }
    }
  }

  return policy;
}

export function validateRequest(request) {
  if (!request || typeof request !== "object" || Array.isArray(request)) {
    throw new Error("Disclosure request must be a JSON object.");
  }
  if (typeof request.requester !== "string" || request.requester.trim() === "") {
    throw new Error("Disclosure request needs a non-empty requester.");
  }
  if (typeof request.purpose !== "string" || request.purpose.trim() === "") {
    throw new Error("Disclosure request needs a non-empty purpose.");
  }
  if (!Array.isArray(request.requestedFields) || request.requestedFields.length === 0) {
    throw new Error("Disclosure request needs a non-empty requestedFields array.");
  }

  const requestedFields = [];
  for (const field of request.requestedFields) {
    if (typeof field !== "string" || field.trim() === "") {
      throw new Error("requestedFields entries must be non-empty strings.");
    }
    const clean = field.trim();
    if (!requestedFields.includes(clean)) {
      requestedFields.push(clean);
    }
  }

  return {
    requester: request.requester.trim(),
    purpose: request.purpose.trim(),
    requestedFields,
    reason: typeof request.reason === "string" ? request.reason.trim() : "",
  };
}

export function evaluateDisclosure({ policy, profile, request }) {
  validatePolicy(policy);
  const cleanRequest = validateRequest(request);

  const purpose = policy.purposes[cleanRequest.purpose];
  if (!purpose) {
    const known = Object.keys(policy.purposes).sort().join(", ");
    throw new Error(
      `Unknown purpose "${cleanRequest.purpose}". Known purposes: ${known}.`,
    );
  }

  const allowed = new Set(purpose.allowedFields);
  const denied = purpose.deniedFields ?? {};
  const sharedFields = [];
  const withheldFields = [];
  const data = {};

  for (const field of cleanRequest.requestedFields) {
    if (!isProfileField(field)) {
      withheldFields.push({
        field,
        reason: "FormFerry does not store this field.",
      });
      continue;
    }

    if (!allowed.has(field)) {
      withheldFields.push({
        field,
        reason:
          denied[field] ??
          `The "${cleanRequest.purpose}" purpose is not consented to this field.`,
      });
      continue;
    }

    const value = profile?.[field];
    if (typeof value !== "string" || value.trim() === "") {
      withheldFields.push({
        field,
        reason: "The field is not present in the stored profile.",
      });
      continue;
    }

    sharedFields.push(field);
    data[field] = value;
  }

  const decision =
    sharedFields.length === 0 ? "denied" : withheldFields.length > 0 ? "partial" : "granted";

  return {
    request: cleanRequest,
    purposeDescription: purpose.description ?? "",
    policyVersion: String(policy.version),
    allowedFields: [...purpose.allowedFields],
    sharedFields,
    withheldFields,
    data,
    decision,
    fieldsNotRequested: PROFILE_FIELDS.filter(
      (field) => !cleanRequest.requestedFields.includes(field),
    ),
  };
}
