// Web Push sem dependências: cifra (RFC 8291, aes128gcm) e assinatura VAPID (RFC 8292) com WebCrypto.
export const te = new TextEncoder();
export const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const deB64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
export const junta = (...partes: Uint8Array[]) => {
  const out = new Uint8Array(partes.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of partes) { out.set(p, i); i += p.length; }
  return out;
};

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, bytes: number) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, bytes * 8));
}

// RFC 8291 (aes128gcm): cifra a mensagem para a chave do aparelho
export async function cifrar(mensagem: Uint8Array, p256dh: string, auth: string, salt = crypto.getRandomValues(new Uint8Array(16)), local?: CryptoKeyPair) {
  const uaPublic = deB64u(p256dh);
  const segredoAuth = deB64u(auth);
  const par = local || await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", par.publicKey));
  const chaveUa = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: chaveUa }, par.privateKey, 256));
  const ikm = await hkdf(segredoAuth, ecdh, junta(te.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, te.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, te.encode("Content-Encoding: nonce\0"), 12);
  const chave = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cifrado = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, chave, junta(mensagem, new Uint8Array([2]))));
  const cab = new Uint8Array(16 + 4 + 1 + asPublic.length);
  cab.set(salt, 0);
  new DataView(cab.buffer).setUint32(16, 4096);
  cab[20] = asPublic.length;
  cab.set(asPublic, 21);
  return junta(cab, cifrado);
}

const chaves = new Map<string, CryptoKey>();
export async function assinaturaVapid(endpoint: string, publica: string, privadaJwk: string, sujeito: string) {
  let chaveVapid = chaves.get(privadaJwk);
  if (!chaveVapid) { chaveVapid = await crypto.subtle.importKey("jwk", JSON.parse(privadaJwk), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]); chaves.set(privadaJwk, chaveVapid); }
  const cab = b64u(te.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const corpo = b64u(te.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: sujeito })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, chaveVapid, te.encode(cab + "." + corpo)));
  return `vapid t=${cab}.${corpo}.${b64u(sig)}, k=${publica}`;
}
