import { MockAdapter } from "./mock.js";

export async function createAdapter({ backend, dataDir, logger = console }) {
  const selected = backend ?? "mock";

  if (selected === "mock") {
    return new MockAdapter({ dataDir, logger });
  }

  if (selected === "sdk") {
    const { SdkAdapter } = await import("./sdk.js");
    return new SdkAdapter({ logger });
  }

  throw new Error(
    `Unknown backend "${selected}". Use FORMFERRY_BACKEND=mock or FORMFERRY_BACKEND=sdk.`,
  );
}
