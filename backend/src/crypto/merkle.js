import crypto from "node:crypto";
import { canonicalize } from "./canonicalize.js";

export function sha256Hex(input) {
  return crypto.createHash("sha256").update(input).digest("hex");
}

/**
 * Hash a credential payload after canonicalizing its JSON structure.
 */
export function hashCredential(credential) {
  const canonicalJson = canonicalize(credential);
  return sha256Hex(canonicalJson);
}

function hashLeaf(leafHex) {
  return sha256Hex(Buffer.concat([Buffer.from([0x00]), Buffer.from(leafHex, "hex")]));
}

function hashPair(leftHex, rightHex) {
  return sha256Hex(
    Buffer.concat([
      Buffer.from([0x01]),
      Buffer.from(leftHex, "hex"),
      Buffer.from(rightHex, "hex"),
    ])
  );
}

/**
 * Build a Merkle tree from an array of pre-hashed hex digests (leafHashes).
 * Returns the root hash and all tree levels (index 0 = leaf layer).
 */
export function buildMerkleTree(leafHashes) {
  if (!Array.isArray(leafHashes) || leafHashes.length === 0) {
    throw new Error("leafHashes must be a non-empty array");
  }

  const levels = [];
  let currentLevel = leafHashes.map(hashLeaf);
  levels.push(currentLevel);

  while (currentLevel.length > 1) {
    const nextLevel = [];
    for (let i = 0; i < currentLevel.length; i += 2) {
      const left = currentLevel[i];
      const right = i + 1 < currentLevel.length ? currentLevel[i + 1] : left;
      nextLevel.push(hashPair(left, right));
    }
    currentLevel = nextLevel;
    levels.push(currentLevel);
  }

  return {
    root: levels[levels.length - 1][0],
    levels,
  };
}

/**
 * Generate a Merkle inclusion proof for the credential at `leafIndex`.
 * Each proof step records the sibling hash and which side ('left' or 'right')
 * the sibling sits on relative to the running hash.
 */
export function generateMerkleProof(tree, leafIndex) {
  const { levels } = tree;
  const leafCount = levels[0].length;

  if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= leafCount) {
    throw new RangeError(`leafIndex ${leafIndex} out of bounds (0..${leafCount - 1})`);
  }

  const proof = [];
  let idx = leafIndex;

  for (let level = 0; level < levels.length - 1; level++) {
    const nodes = levels[level];
    const isRightNode = idx % 2 === 1;
    const siblingIndex = isRightNode ? idx - 1 : idx + 1;
    const siblingHash = siblingIndex < nodes.length ? nodes[siblingIndex] : nodes[idx];

    proof.push({
      position: isRightNode ? "left" : "right",
      hash: siblingHash,
    });

    idx = Math.floor(idx / 2);
  }

  return {
    leafIndex,
    leafHash: levels[0][leafIndex],
    proof,
  };
}

/**
 * Verify that `credential` (or its raw `credentialHash`) belongs to `expectedRoot`
 * using the supplied `proof` steps.
 */
export function verifyMerkleProof({ credential, credentialHash, proof, expectedRoot }) {
  const baseHash = credentialHash ?? hashCredential(credential);
  let computedHash = hashLeaf(baseHash);

  for (const step of proof) {
    if (step.position === "left") {
      computedHash = hashPair(step.hash, computedHash);
    } else if (step.position === "right") {
      computedHash = hashPair(computedHash, step.hash);
    } else {
      throw new Error(`Invalid proof step position: ${step.position}`);
    }
  }

  const computedBuf = Buffer.from(computedHash, "hex");
  const expectedBuf = Buffer.from(expectedRoot, "hex");

  if (computedBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(computedBuf, expectedBuf);
}