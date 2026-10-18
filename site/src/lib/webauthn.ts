/**
 * Passkeys in the browser (owner console, Obsidian «24 Кабинет» §4.10). The server sends WebAuthn options
 * as JSON with base64url binary fields and takes the credential back in the same form; this module converts
 * both ways around navigator.credentials. The passkey can live on another device: the browser offers a QR
 * code for a phone (hybrid transport) — the phone does not need the WireGuard tunnel, only this browser does.
 */
import type { PasskeyCreationOptions, PasskeyRequestOptions } from "../shared/api-types.ts";

function toBuffer(s: string): ArrayBuffer {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64 + "===".slice((b64.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

function toB64url(buf: ArrayBuffer | null): string {
  if (!buf) return "";
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function passkeysSupported(): boolean {
  return typeof window !== "undefined" && "PublicKeyCredential" in window && Boolean(navigator.credentials);
}

/** True for «the person closed the prompt or it timed out»: shown as a calm message, not an error. */
export function isPasskeyCancel(err: unknown): boolean {
  return err instanceof DOMException && (err.name === "NotAllowedError" || err.name === "AbortError");
}

const descriptors = (list: Array<{ id: string; transports?: string[] }>): PublicKeyCredentialDescriptor[] =>
  list.map((c) => ({ type: "public-key", id: toBuffer(c.id), transports: c.transports as AuthenticatorTransport[] | undefined }));

export async function createPasskey(o: PasskeyCreationOptions) {
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: toBuffer(o.challenge),
      rp: o.rp,
      user: { id: toBuffer(o.user.id), name: o.user.name, displayName: o.user.displayName },
      pubKeyCredParams: o.pubKeyCredParams,
      timeout: o.timeout,
      attestation: o.attestation,
      authenticatorSelection: o.authenticatorSelection,
      excludeCredentials: descriptors(o.excludeCredentials),
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new DOMException("cancelled", "NotAllowedError");
  const r = cred.response as AuthenticatorAttestationResponse;
  return {
    id: cred.id,
    rawId: toB64url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: toB64url(r.clientDataJSON),
      attestationObject: toB64url(r.attestationObject),
      transports: typeof r.getTransports === "function" ? r.getTransports() : [],
    },
  };
}

export async function getPasskeyAssertion(o: PasskeyRequestOptions) {
  const cred = (await navigator.credentials.get({
    publicKey: {
      challenge: toBuffer(o.challenge),
      rpId: o.rpId,
      timeout: o.timeout,
      userVerification: o.userVerification,
      allowCredentials: descriptors(o.allowCredentials),
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new DOMException("cancelled", "NotAllowedError");
  const r = cred.response as AuthenticatorAssertionResponse;
  return {
    id: cred.id,
    rawId: toB64url(cred.rawId),
    type: cred.type,
    response: {
      clientDataJSON: toB64url(r.clientDataJSON),
      authenticatorData: toB64url(r.authenticatorData),
      signature: toB64url(r.signature),
      userHandle: r.userHandle ? toB64url(r.userHandle) : null,
    },
  };
}
