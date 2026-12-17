import { canonicalize } from "../crypto/canonicalize.js";
import { hashCredential, verifyMerkleProof } from "../crypto/merkle.js";
import { verifySignature } from "../crypto/signer.js";

export async function verifyCredentialOnChain({ credential, proof, rootAttestation, rootSignature, issuerPublicKey, store, now = Date.now() }) {
  const credentialHash = hashCredential(credential);
  const schemaOk = Boolean(credential.id && credential.issuer);
  const validFromOk = !credential.validFrom || Date.parse(credential.validFrom) <= now;
  const validUntilOk = !credential.validUntil || Date.parse(credential.validUntil) > now;
  const anchoredBatch = await store.getBatch(rootAttestation.merkleRoot);
  const anchorMatch = Boolean(anchoredBatch &&
    anchoredBatch.rootAttestation.merkleRoot === rootAttestation.merkleRoot &&
    anchoredBatch.batchId === rootAttestation.batchId &&
    anchoredBatch.onChainIssuer.toLowerCase() === String(rootAttestation.evmIssuer ?? "").toLowerCase());
  const issuerSignature = Boolean(issuerPublicKey && verifySignature(canonicalize(rootAttestation), rootSignature, issuerPublicKey));
  let merkleInclusion = false;
  try {
    merkleInclusion = verifyMerkleProof({ credential, credentialHash, proof, expectedRoot: rootAttestation.merkleRoot });
  } catch { merkleInclusion = false; }
  const notRevoked = !(await store.isRevoked(credentialHash));
  const checks = { schemaAndExpiry: Boolean(schemaOk && validFromOk && validUntilOk), schema: schemaOk, validFrom: validFromOk, validUntil: validUntilOk, merkleInclusion, anchorMatch, issuerSignature, notRevoked };
  const valid = Object.values(checks).every(Boolean);
  const expired = Boolean(credential.validUntil && Number.isFinite(Date.parse(credential.validUntil)) && Date.parse(credential.validUntil) <= now);
  const status = valid ? "valid" : !notRevoked ? "revoked" : expired ? "expired" : "invalid";
  const diagnostics = [];
  if (!schemaOk) diagnostics.push({ check: "schema", reason: "Credential requires id and issuer fields." });
  if (!validFromOk) diagnostics.push({ check: "validFrom", reason: "Credential validity has not started." });
  if (!validUntilOk) diagnostics.push({ check: "validUntil", reason: expired ? "Credential validity has expired." : "Credential expiration is invalid." });
  if (!merkleInclusion) diagnostics.push({ check: "merkleInclusion", reason: "Credential hash did not match the Merkle proof and root." });
  if (!anchorMatch) diagnostics.push({ check: "anchorMatch", reason: "Root attestation did not match an anchored registry record." });
  if (!issuerSignature) diagnostics.push({ check: "issuerSignature", reason: "Ed25519 root attestation signature did not verify." });
  if (!notRevoked) diagnostics.push({ check: "notRevoked", reason: "Credential hash is recorded as revoked." });
  return { valid, status, credentialHash, checks, diagnostics };
}
