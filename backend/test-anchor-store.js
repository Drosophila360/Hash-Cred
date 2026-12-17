import assert from "node:assert/strict";
import { Wallet } from "ethers";
import { AnchorStore } from "./src/registry/anchorStore.js";
import { canonicalize } from "./src/crypto/canonicalize.js";
import { hashCredential, buildMerkleTree, generateMerkleProof } from "./src/crypto/merkle.js";
import { generateIssuerKeyPair, signPayload } from "./src/crypto/signer.js";
import { verifyCredentialOnChain } from "./src/registry/verifyCredential.js";

const key = Wallet.createRandom().privateKey;
const address = "0x0000000000000000000000000000000000000001";
const defaults = { rpcUrl: "http://127.0.0.1:8545", contractAddress: address, signerPrivateKey: key };

assert.throws(() => new AnchorStore({ ...defaults, rpcUrl: "not a url" }), /RPC_URL must be an absolute HTTP\(S\) URL/);
assert.throws(() => new AnchorStore({ ...defaults, rpcUrl: "ftp://localhost" }), /RPC_URL must be an absolute HTTP\(S\) URL/);
assert.throws(() => new AnchorStore({ ...defaults, contractAddress: "" }), /ANCHOR_REGISTRY_ADDRESS/);

function createStore({ receiptStatus = 1, authorized = true } = {}) {
  const tx = { hash: `0x${"a".repeat(64)}`, wait: async () => ({ hash: `0x${"a".repeat(64)}`, blockNumber: 12, status: receiptStatus }) };
  const contract = {
    publishRoot: async () => { if (!authorized) throw new Error("AnchorRegistry__NotAuthorizedIssuer"); return tx; },
    revokeCredential: async () => tx,
    getBatch: async () => [address, "batch-test", 12n, true],
    isCredentialRevoked: async () => false,
  };
  const provider = { getNetwork: async () => ({ chainId: 31337n }), getCode: async () => "0x6000" };
  const signer = { address };
  return new AnchorStore({ ...defaults, provider, signer, contract });
}

const rootAttestation = { merkleRoot: "ab".repeat(32), issuer: "did:test", batchId: "batch-test" };
const store = createStore();
const txHash = await store.publishBatch({ batchId: "batch-test", issuerId: "did:test", rootAttestation, rootSignature: "sig", issuedAt: "now" });
assert.equal(txHash, `0x${"a".repeat(64)}`);
assert.deepEqual(store.lastTransaction, { txHash, blockNumber: 12, status: 1 });
assert.equal((await store.getBatch(rootAttestation.merkleRoot)).batchId, "batch-test");

await assert.rejects(() => createStore({ receiptStatus: 0 }).publishBatch({ batchId: "b", issuerId: "i", rootAttestation, rootSignature: "s", issuedAt: "now" }), /Anchor transaction was not successful/);
await assert.rejects(() => createStore({ authorized: false }).publishBatch({ batchId: "b", issuerId: "i", rootAttestation, rootSignature: "s", issuedAt: "now" }), /NotAuthorizedIssuer/);
const unavailable = createStore();
unavailable.contract.publishRoot = async () => ({ wait: async () => { throw new Error("RPC unavailable"); } });
await assert.rejects(() => unavailable.publishBatch({ batchId: "b", issuerId: "i", rootAttestation, rootSignature: "s", issuedAt: "now" }), /RPC unavailable/);

const credential = { id: "credential-1", issuer: "did:test", credentialSubject: { name: "Test" } };
const tree = buildMerkleTree([hashCredential(credential)]);
const keys = generateIssuerKeyPair();
const attestation = { batchId: "verify-batch", issuer: "did:test", evmIssuer: address, merkleRoot: tree.root, issuedAt: "now" };
const signature = signPayload(canonicalize(attestation), keys.privateKeyPem);
const verifyStore = {
  getBatch: async () => ({ batchId: "verify-batch", onChainIssuer: address, rootAttestation: { merkleRoot: tree.root } }),
  isRevoked: async () => false,
};
const valid = await verifyCredentialOnChain({ credential, proof: generateMerkleProof(tree, 0).proof, rootAttestation: attestation, rootSignature: signature, issuerPublicKey: keys.publicKeyPem, store: verifyStore });
assert.equal(valid.valid, true);
assert.equal(valid.checks.anchorMatch, true);
const invalid = await verifyCredentialOnChain({ credential, proof: [], rootAttestation: { ...attestation, evmIssuer: "0x0000000000000000000000000000000000000002" }, rootSignature: signature, issuerPublicKey: keys.publicKeyPem, store: verifyStore });
assert.equal(invalid.valid, false);
assert.equal(invalid.checks.anchorMatch, false);
verifyStore.isRevoked = async () => true;
const revoked = await verifyCredentialOnChain({ credential, proof: generateMerkleProof(tree, 0).proof, rootAttestation: attestation, rootSignature: signature, issuerPublicKey: keys.publicKeyPem, store: verifyStore });
assert.equal(revoked.status, "revoked");

console.log("AnchorStore configuration and transaction checks passed.");
