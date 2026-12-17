import assert from "node:assert/strict";

const baseUrl = process.env.HASHCRED_API_URL || "http://127.0.0.1:4000";
const healthResponse = await fetch(`${baseUrl}/api/health`);
assert.equal(healthResponse.ok, true, "backend health must respond");
const health = await healthResponse.json();
assert.equal(health.readiness.rpcStatus, "READY");
assert.equal(health.readiness.registryValidationStatus, "READY");
assert.equal(health.readiness.issuerAuthorizationStatus, "READY");
assert.equal(health.readiness.transactionSubmissionStatus, "READY");

async function post(path, body) {
  const response = await fetch(`${baseUrl}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await response.json();
  assert.equal(response.ok, true, `${path} failed: ${JSON.stringify(data)}`);
  return data;
}

const issued = await post("/api/issue", {
  batchId: `integration-${Date.now()}`,
  credentials: [{ id: `credential-${Date.now()}`, issuer: "did:example:university-a", credentialSubject: { degree: "Integration test" } }],
});
assert.match(issued.txHash, /^0x[0-9a-f]{64}$/i);
assert.equal(issued.transaction.status, 1);
assert.ok(issued.transaction.blockNumber > 0);
const bundle = issued.bundles[0];
const verificationRequest = { credential: bundle.credential, proof: bundle.merkleProof, rootAttestation: bundle.rootAttestation, rootSignature: bundle.rootSignature, issuerPublicKey: bundle.issuerPublicKey };
const valid = await post("/api/verify", verificationRequest);
assert.equal(valid.valid, true);
assert.equal(valid.checks.merkleInclusion, true);
assert.equal(valid.checks.anchorMatch, true);
assert.equal(valid.checks.issuerSignature, true);

const revoked = await post("/api/revoke", { credentialHash: bundle.credentialHash });
assert.equal(revoked.revoked, true);
assert.match(revoked.txHash, /^0x[0-9a-f]{64}$/i);
const afterRevocation = await post("/api/verify", verificationRequest);
assert.equal(afterRevocation.valid, false);
assert.equal(afterRevocation.status, "revoked");

console.log(`Blockchain end-to-end checks passed on chain ${health.readiness.chainId}: anchor ${issued.txHash}, revoke ${revoked.txHash}.`);
