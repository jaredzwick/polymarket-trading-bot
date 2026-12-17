import { BuilderConfig } from "@polymarket/builder-signing-sdk";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export interface BuilderAttributionInput {
  builderSigningUrl?: string;
  builderSigningToken?: string;
  builderApiKey?: string;
  builderApiSecret?: string;
  builderApiPassphrase?: string;
}

export function validateBuilderSigningUrl(rawUrl: string): string {
  const url = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("POLYMARKET_BUILDER_SIGNING_URL must be a valid URL");
  }

  if (parsed.username || parsed.password) {
    throw new Error("POLYMARKET_BUILDER_SIGNING_URL must not contain embedded credentials");
  }

  const protocol = parsed.protocol.toLowerCase();
  const hostname = parsed.hostname.toLowerCase();
  if (!parsed.host || !hostname) {
    throw new Error("POLYMARKET_BUILDER_SIGNING_URL must include a valid host");
  }

  if (protocol === "https:" || (protocol === "http:" && LOOPBACK_HOSTS.has(hostname))) {
    return url;
  }

  throw new Error(
    "POLYMARKET_BUILDER_SIGNING_URL must use https:// (or http:// only for localhost/loopback)"
  );
}

export function buildOptionalBuilderConfig(
  input?: BuilderAttributionInput
): BuilderConfig | undefined {
  if (!input) return undefined;

  const signingUrl = (input.builderSigningUrl ?? "").trim();
  const signingToken = (input.builderSigningToken ?? "").trim();
  const apiKey = (input.builderApiKey ?? "").trim();
  const apiSecret = (input.builderApiSecret ?? "").trim();
  const apiPassphrase = (input.builderApiPassphrase ?? "").trim();

  if (!signingUrl && !signingToken && !apiKey && !apiSecret && !apiPassphrase) {
    return undefined;
  }

  if (signingUrl) {
    const validatedUrl = validateBuilderSigningUrl(signingUrl);
    return new BuilderConfig({
      remoteBuilderConfig: {
        url: validatedUrl,
        ...(signingToken ? { token: signingToken } : {}),
      },
    });
  }

  if (signingToken) {
    throw new Error("POLYMARKET_BUILDER_SIGNING_TOKEN requires POLYMARKET_BUILDER_SIGNING_URL");
  }

  if (!apiKey || !apiSecret || !apiPassphrase) {
    throw new Error(
      "Local Polymarket Builder credentials require POLYMARKET_BUILDER_API_KEY, POLYMARKET_BUILDER_API_SECRET, and POLYMARKET_BUILDER_API_PASSPHRASE"
    );
  }

  return new BuilderConfig({
    localBuilderCreds: {
      key: apiKey,
      secret: apiSecret,
      passphrase: apiPassphrase,
    },
  });
}
