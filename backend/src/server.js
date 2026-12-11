import crypto from "node:crypto";
import express from "express";
import cors from "cors";
import { canonicalize } from "./crypto/canonicalize.js";
import {
  hashCredential,
  buildMerkleTree,
  generateMerkleProof,
  verifyMerkleProof,
} from "./crypto/merkle.js";
import {
  generateIssuerKeyPair,
  signPayload,
  verifySignature,
} from "./crypto/signer.js";
import { AnchorStore } from "./registry/anchorStore.js";

const app = express();
app.use(cors());
app.use(express.json());

const store = new AnchorStore();

const defaultIssuerId = "did:example:university-a";
const defaultKeys = generateIssuerKeyPair();
store.registerIssuer(defaultIssuerId, defaultKeys.publicKeyPem);

app.get("/api/health", (_req, res) => {
  res.json({
    ok: true,
    defaultIssuerId,
    signerAddress: store.signer.address,
    contractAddress: store.contract.target,
  });
});

app.post("/api/issue", async (req, res) => {
  try {
    const { issuerId = defaultIssuerId, batchId, credentials } = req.body ?? {};

    if (!Array.isArray(credentials) || credentials.length === 0) {
      return res.status(400).json({ error: "credentials must be a non-empty array" });
    }

    let issuerPublicKey = store.getIssuerPublicKey(issuerId);
    let issuerPrivateKey = null;

    if (issuerId === defaultIssuerId) {
      issuerPrivateKey = defaultKeys.privateKeyPem;
    } else {
      const generated = generateIssuerKeyPair();
      issuerPublicKey = generated.publicKeyPem;
      issuerPrivateKey = generated.privateKeyPem;
      store.registerIssuer(issuerId, issuerPublicKey);
    }

    const leafHashes = credentials.map(hashCredential);
    const tree = buildMerkleTree(leafHashes);
    const resolvedBatchId = batchId ?? `batch-${crypto.randomUUID().slice(0, 8)}`;
    const issuedAt = new Date().toISOString();

    const rootAttestation = {
      batchId: resolvedBatchId,
      issuer: issuerId,
      merkleRoot: tree.root,
      issuedAt,
    };

    const rootSignature = signPayload(canonicalize(rootAttestation), issuerPrivateKey);

    const txHash = await store.publishBatch({
      batchId: resolvedBatchId,
      issuerId,
      rootAttestation,
      rootSignature,
      issuedAt,
    });

    const issuedBundles = credentials.map((credential, index) => {
      const proofBundle = generateMerkleProof(tree, index);
      return {
        credential,
        credentialHash: leafHashes[index],
        merkleProof: proofBundle.proof,
        leafIndex: proofBundle.leafIndex,
        rootAttestation,
        rootSignature,
      };
    });

    return res.status(201).json({
      batchId: resolvedBatchId,
      merkleRoot: tree.root,
      txHash,
      rootAttestation,
      rootSignature,
      issuerPublicKey,
      bundles: issuedBundles,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post("/api/revoke", async (req, res) => {
  try {
    const { credentialHash, credential } = req.body ?? {};
    const targetHash = credentialHash ?? (credential ? hashCredential(credential) : null);

    if (!targetHash) {
      return res.status(400).json({ error: "Provide credentialHash or credential" });
    }

    const txHash = await store.revokeCredential(targetHash);
    return res.json({ revoked: true, credentialHash: targetHash, txHash });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

app.post("/api/verify", async (req, res) => {
  try {
    const { credential, proof, rootAttestation, rootSignature } = req.body ?? {};

    if (!credential || !Array.isArray(proof) || !rootAttestation || !rootSignature) {
      return res.status(400).json({
        error: "Request requires credential, proof, rootAttestation, and rootSignature",
      });
    }

    const credentialHash = hashCredential(credential);

    const now = Date.now();
    const validFromOk = !credential.validFrom || Date.parse(credential.validFrom) <= now;
    const validUntilOk = !credential.validUntil || Date.parse(credential.validUntil) > now;
    const schemaAndExpiry = Boolean(
      credential.id && credential.issuer && validFromOk && validUntilOk
    );

    const anchoredBatch = await store.getBatch(rootAttestation.merkleRoot);
    const anchorMatch = Boolean(
      anchoredBatch &&
        anchoredBatch.rootAttestation.merkleRoot === rootAttestation.merkleRoot &&
        (!anchoredBatch.rootAttestation.issuer ||
          anchoredBatch.rootAttestation.issuer === rootAttestation.issuer)
    );

    const issuerPublicKey = store.getIssuerPublicKey(rootAttestation.issuer);
    const issuerSignature = Boolean(
      issuerPublicKey &&
        verifySignature(canonicalize(rootAttestation), rootSignature, issuerPublicKey)
    );

    let merkleInclusion = false;
    try {
      merkleInclusion = verifyMerkleProof({
        credential,
        credentialHash,
        proof,
        expectedRoot: rootAttestation.merkleRoot,
      });
    } catch {
      merkleInclusion = false;
    }

    const notRevoked = !(await store.isRevoked(credentialHash));

    const checks = {
      schemaAndExpiry,
      merkleInclusion,
      anchorMatch,
      issuerSignature,
      notRevoked,
    };

    const valid = Object.values(checks).every(Boolean);

    return res.json({
      valid,
      credentialHash,
      checks,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

const PORT = process.env.PORT ?? 4000;
app.listen(PORT, () => {
  console.log(`Credential verification API running on http://localhost:${PORT}`);
});
