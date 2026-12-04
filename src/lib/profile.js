export const PROFILE_FIELDS = [
  "name",
  "email",
  "phone",
  "city",
  "organization",
  "bio",
];

export function isProfileField(field) {
  return PROFILE_FIELDS.includes(field);
}

export function validateProfile(profile) {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) {
    throw new Error("Profile must be a JSON object.");
  }

  const unknown = Object.keys(profile).filter((key) => !isProfileField(key));
  if (unknown.length > 0) {
    throw new Error(`Profile contains unsupported field(s): ${unknown.join(", ")}`);
  }

  const missing = PROFILE_FIELDS.filter(
    (field) => typeof profile[field] !== "string" || profile[field].trim() === "",
  );
  if (missing.length > 0) {
    throw new Error(`Profile is missing non-empty field(s): ${missing.join(", ")}`);
  }

  return Object.fromEntries(PROFILE_FIELDS.map((field) => [field, profile[field]]));
}

export function parseFieldList(value) {
  if (typeof value !== "string") {
    throw new Error("--fields must be a comma-separated string.");
  }
  const fields = value
    .split(",")
    .map((field) => field.trim())
    .filter(Boolean);

  if (fields.length === 0) {
    throw new Error("--fields must name at least one field.");
  }

  const unique = [...new Set(fields)];
  const unknown = unique.filter((field) => !isProfileField(field));
  if (unknown.length > 0) {
    throw new Error(`Unknown profile field(s): ${unknown.join(", ")}`);
  }

  return unique;
}
