import { createPublicKey, verify as verifySignature } from "node:crypto";

export interface FirebaseIdentity {
  uid: string;
  email?: string;
}

interface FirebaseClaims {
  iss?: string;
  aud?: string;
  sub?: string;
  user_id?: string;
  email?: string;
  exp?: number;
  iat?: number;
  auth_time?: number;
}

interface CertificateCache {
  expiresAt: number;
  certificates: Record<string, string>;
}

let certificateCache: CertificateCache | null = null;
let certificateRequest: Promise<Record<string, string>> | null = null;

const certificateUrl = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";

async function getCertificates(): Promise<Record<string, string>> {
  if (certificateCache && certificateCache.expiresAt > Date.now()) {
    return certificateCache.certificates;
  }
  if (certificateRequest) return certificateRequest;

  certificateRequest = (async () => {
    const response = await fetch(certificateUrl, { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error("Firebase signing certificates could not be loaded.");
    const certificates = await response.json() as Record<string, string>;
    const cacheControl = response.headers.get("cache-control") || "";
    const maxAge = Number(cacheControl.match(/max-age=(\d+)/i)?.[1] || 3600);
    certificateCache = {
      certificates,
      expiresAt: Date.now() + Math.max(60, Math.min(maxAge, 86400)) * 1000
    };
    return certificates;
  })();

  try {
    return await certificateRequest;
  } finally {
    certificateRequest = null;
  }
}

function decodeJsonPart<T>(part: string): T {
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as T;
}

export async function verifyFirebaseIdToken(token: string, projectId: string): Promise<FirebaseIdentity> {
  if (!projectId) throw new Error("FIREBASE_PROJECT_ID is not configured.");
  const parts = token.split(".");
  if (parts.length !== 3 || parts.some((part) => !part)) {
    throw new Error("The Firebase ID token is malformed.");
  }

  const header = decodeJsonPart<{ alg?: string; kid?: string }>(parts[0]);
  const claims = decodeJsonPart<FirebaseClaims>(parts[1]);
  if (header.alg !== "RS256" || !header.kid) {
    throw new Error("The Firebase ID token uses an unsupported signing algorithm.");
  }

  const now = Math.floor(Date.now() / 1000);
  if (
    claims.aud !== projectId ||
    claims.iss !== "https://securetoken.google.com/" + projectId ||
    typeof claims.sub !== "string" ||
    !claims.sub ||
    claims.sub.length > 128 ||
    typeof claims.exp !== "number" ||
    claims.exp <= now - 60 ||
    typeof claims.iat !== "number" ||
    claims.iat > now + 300 ||
    typeof claims.auth_time !== "number" ||
    claims.auth_time > now + 300 ||
    (claims.user_id && claims.user_id !== claims.sub)
  ) {
    throw new Error("The Firebase ID token is expired or belongs to another project.");
  }

  const certificates = await getCertificates();
  const certificate = certificates[header.kid];
  if (!certificate) throw new Error("The Firebase ID token signing key is not recognised.");

  const signedContent = Buffer.from(parts[0] + "." + parts[1]);
  const signature = Buffer.from(parts[2], "base64url");
  const valid = verifySignature("RSA-SHA256", signedContent, createPublicKey(certificate), signature);
  if (!valid) throw new Error("The Firebase ID token signature is invalid.");

  return {
    uid: claims.sub,
    ...(typeof claims.email === "string" ? { email: claims.email } : {})
  };
}
