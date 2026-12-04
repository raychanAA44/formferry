export function parseArgv(argv) {
  const positionals = [];
  const flags = {};

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--") {
      positionals.push(...argv.slice(index + 1));
      break;
    }
    if (!argument.startsWith("--")) {
      positionals.push(argument);
      continue;
    }

    const equalsIndex = argument.indexOf("=");
    if (equalsIndex >= 0) {
      const key = argument.slice(2, equalsIndex);
      flags[key] = argument.slice(equalsIndex + 1);
      continue;
    }

    const key = argument.slice(2);
    const next = argv[index + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags[key] = next;
      index += 1;
    } else {
      flags[key] = true;
    }
  }

  return {
    command: positionals[0] ?? null,
    positionals: positionals.slice(1),
    flags,
  };
}

export function assertKnownFlags(flags, allowed) {
  const allowedSet = new Set(allowed);
  const unknown = Object.keys(flags).filter((flag) => !allowedSet.has(flag));
  if (unknown.length > 0) {
    throw new Error(`Unknown option(s): ${unknown.map((flag) => `--${flag}`).join(", ")}`);
  }
}

export function requireStringFlag(flags, name) {
  const value = flags[name];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`--${name} requires a non-empty value.`);
  }
  return value.trim();
}
