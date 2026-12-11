import assert from "node:assert/strict";
import { canonicalize } from "./src/crypto/canonicalize.js";
import {
  hashCredential,
  buildMerkleTree,
  generateMerkleProof,
  verifyMerkleProof,
} from "./src/crypto/merkle.js";
import {
  generateIssuerKeyPair,
  signPayload,
  verifySignature,
} from "./src/crypto/signer.js";

// 1. Verify key-order invariance during canonicalization
const credA = {
  id: "cred-1003",
  issuer: "did:example:university-a",
  recipient: "did:example:student-alex",
  credentialSubject: {
    degree: "B.Sc. Computer Science",
    honors: "First Class Honours",
    graduationYear: 2026,
  },
};

const credAReordered = {
  credentialSubject: {
    graduationYear: 2026,
    honors: "First Class Honours",
    degree: "B.Sc. Computer Science",
  },
  recipient: "did:example:student-alex",
  issuer: "did:example:university-a",
  id: "cred-1003",
};

assert.equal(canonicalize(credA), canonicalize(credAReordered));
assert.equal(hashCredential(credA), hashCredential(credAReordered));

// 2. Build a batch of 4 credentials and sign the Merkle root
const batchCredentials = [
  { id: "cred-1001", recipient: "student-1", degree: "B.Sc. Mathematics" },
  { id: "cred-1002", recipient: "student-2", degree: "B.Sc. Physics" },
  credA,
  { id: "cred-1004", recipient: "student-4", degree: "B.Sc. Software Engineering" },
];

const leafHashes = batchCredentials.map(hashCredential);
const tree = buildMerkleTree(leafHashes);
const issuerKeys = generateIssuerKeyPair();

const rootAttestation = {
  batchId: "batch-2026-q4",
  issuer: "did:example:university-a",
  merkleRoot: tree.root,
  issuedAt: "2026-12-11T00:00:00.000Z",
};

const rootSignature = signPayload(canonicalize(rootAttestation), issuerKeys.privateKeyPem);

// 3. Generate proof for credential index 2 (credA) and verify both Merkle proof & signature
const targetIndex = 2;
const merkleProof = generateMerkleProof(tree, targetIndex);

const validRootSig = verifySignature(
  canonicalize(rootAttestation),
  rootSignature,
  issuerKeys.publicKeyPem
);
const validInclusion = verifyMerkleProof({
  credential: credAReordered,
  proof: merkleProof.proof,
  expectedRoot: tree.root,
});

assert.equal(validRootSig, true, "Issuer root signature should be valid");
assert.equal(validInclusion, true, "Merkle inclusion proof should be valid");

// 4. Confirm tampering with a claim invalidates Merkle verification
const tamperedCred = {
  ...credA,
  credentialSubject: {
    ...credA.credentialSubject,
    degree: "Ph.D. Computer Science",
  },
};

const tamperedInclusion = verifyMerkleProof({
  credential: tamperedCred,
  proof: merkleProof.proof,
  expectedRoot: tree.root,
});

assert.equal(tamperedInclusion, false, "Tampered credential must fail verification");

console.log("All crypto checks passed.");
console.log("Merkle Root:", tree.root);
console.log("Proof steps for index 2:", merkleProof.proof.length);