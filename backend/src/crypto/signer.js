import crypto from "node:crypto";

/**
 * Generate an Ed25519 key pair encoded as PEM strings.
 */
export function generateIssuerKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  return {
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }),
  };
}

/**
 * Sign arbitrary UTF-8 data (such as a Merkle root hex string or claim payload)
 * using the issuer's Ed25519 private key. Returns a base64 signature.
 */
export function signPayload(payload, privateKeyPem) {
  const privateKey = crypto.createPrivateKey(privateKeyPem);
  const dataBuffer = Buffer.from(
    typeof payload === "string" ? payload : JSON.stringify(payload),
    "utf8"
  );
  return crypto.sign(null, dataBuffer, privateKey).toString("base64");
}

/**
 * Verify an Ed25519 base64 signature against `payload` and `publicKeyPem`.
 */
export function verifySignature(payload, signatureBase64, publicKeyPem) {
  try {
    const publicKey = crypto.createPublicKey(publicKeyPem);
    const dataBuffer = Buffer.from(
      typeof payload === "string" ? payload : JSON.stringify(payload),
      "utf8"
    );
    const signatureBuffer = Buffer.from(signatureBase64, "base64");
    return crypto.verify(null, dataBuffer, publicKey, signatureBuffer);
  } catch {
    return false;
  }
}