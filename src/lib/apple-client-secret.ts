import { createHash, createSign } from "crypto";

/**
 * Sign in with Apple has no static client secret. The "secret" is a JWT signed with
 * the .p8 key, and Apple rejects any that expire more than six months after issue.
 * Creating one at startup meant Apple sign-in failed (invalid_client) once a
 * process ran that long. Instead, create one on demand and replace it daily.
 */

export const APPLE_SECRET_LIFETIME_SECONDS = 180 * 24 * 60 * 60;
export const APPLE_SECRET_REFRESH_SECONDS = 24 * 60 * 60;

export interface AppleKeyConfig {
  teamId: string;
  keyId: string;
  /** The Services ID. */
  clientId: string;
  /** PEM contents of the .p8 key. */
  privateKey: string;
}

/** Apple settings from AUTH_APPLE_* env vars, or null if Apple sign-in isn't configured. */
export function appleKeyConfigFromEnv(env: Record<string, string | undefined> = process.env): AppleKeyConfig | null {
  const { AUTH_APPLE_ID, AUTH_APPLE_TEAM_ID, AUTH_APPLE_KEY_ID, AUTH_APPLE_KEY_CONTENTS } = env;
  if (!AUTH_APPLE_ID || !AUTH_APPLE_KEY_CONTENTS) return null;
  return {
    clientId: AUTH_APPLE_ID,
    teamId: AUTH_APPLE_TEAM_ID ?? "",
    keyId: AUTH_APPLE_KEY_ID ?? "",
    // The key is stored on one line in .env with \n (or \\n) for line breaks.
    privateKey: AUTH_APPLE_KEY_CONTENTS.replace(/\\\\n/g, "\n").replace(/\\n/g, "\n"),
  };
}

export function createAppleClientSecret(config: AppleKeyConfig, issuedAt: number): string {
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "ES256", kid: config.keyId });
  const payload = encode({
    iss: config.teamId,
    iat: issuedAt,
    exp: issuedAt + APPLE_SECRET_LIFETIME_SECONDS,
    aud: "https://appleid.apple.com",
    sub: config.clientId,
  });
  const signer = createSign("SHA256");
  signer.update(`${header}.${payload}`);
  const signature = signer.sign({ key: config.privateKey, dsaEncoding: "ieee-p1363" }, "base64url");
  return `${header}.${payload}.${signature}`;
}

let cached: { secret: string; issuedAt: number; fingerprint: string } | null = null;

/** A current client secret: reused for a day, then replaced long before Apple's limit. */
export function getAppleClientSecret(config: AppleKeyConfig, now = Math.floor(Date.now() / 1000)): string {
  const fingerprint = createHash("sha256").update(JSON.stringify(config)).digest("hex");
  const age = cached ? now - cached.issuedAt : Infinity;
  // Also regenerate if the clock has moved backwards: Apple rejects an iat in the future.
  if (!cached || cached.fingerprint !== fingerprint || age < 0 || age >= APPLE_SECRET_REFRESH_SECONDS) {
    cached = { secret: createAppleClientSecret(config, now), issuedAt: now, fingerprint };
  }
  return cached.secret;
}

/**
 * Options for next-auth's Apple provider with `clientSecret` as a getter. Auth.js
 * merges provider options afresh on every request, reading the getter each time,
 * so the secret stays current without rebuilding the (static) Auth.js config.
 */
export function appleProviderOptions(config: AppleKeyConfig) {
  return {
    clientId: config.clientId,
    get clientSecret() {
      return getAppleClientSecret(config);
    },
    allowDangerousEmailAccountLinking: true,
  };
}
