import { ethers } from "ethers";

const ANCHOR_REGISTRY_ABI = [
  "function authorizedIssuers(address) view returns (bool)",
  "function setIssuerAuthorization(address issuer, bool authorized)",
  "function publishRoot(bytes32 merkleRoot, string batchId)",
  "function revokeCredential(bytes32 credentialHash)",
  "function isRootAnchored(bytes32 merkleRoot) view returns (bool)",
  "function getBatch(bytes32 merkleRoot) view returns (address issuer, string batchId, uint64 publishedAt, bool exists)",
  "function isCredentialRevoked(bytes32 credentialHash) view returns (bool)",
];

function toBytes32(hexOrBytes32) {
  const normalized = hexOrBytes32.startsWith("0x") ? hexOrBytes32 : `0x${hexOrBytes32}`;
  if (!ethers.isHexString(normalized, 32)) {
    throw new Error(`Invalid bytes32 value: ${hexOrBytes32}`);
  }
  return normalized;
}

export class AnchorStore {
  constructor({
    rpcUrl = process.env.RPC_URL ?? "http://127.0.0.1:8545",
    contractAddress = process.env.ANCHOR_REGISTRY_ADDRESS,
    signerPrivateKey = process.env.ISSUER_PRIVATE_KEY,
  } = {}) {
    if (!contractAddress) {
      throw new Error("ANCHOR_REGISTRY_ADDRESS is required for on-chain AnchorStore");
    }
    if (!signerPrivateKey) {
      throw new Error("ISSUER_PRIVATE_KEY is required for on-chain AnchorStore");
    }

    this.provider = new ethers.JsonRpcProvider(rpcUrl);
    this.signer = new ethers.Wallet(signerPrivateKey, this.provider);
    this.contract = new ethers.Contract(contractAddress, ANCHOR_REGISTRY_ABI, this.signer);

    // Off-chain metadata & Ed25519 issuer public keys
    this.issuers = new Map(); // issuerId -> publicKeyPem
    this.batchMetadata = new Map(); // merkleRootHex -> { batchId, issuerId, rootAttestation, rootSignature, issuedAt, txHash }
  }

  registerIssuer(issuerId, publicKeyPem) {
    this.issuers.set(issuerId, publicKeyPem);
  }

  getIssuerPublicKey(issuerId) {
    return this.issuers.get(issuerId) ?? null;
  }

  async publishBatch({ batchId, issuerId, rootAttestation, rootSignature, issuedAt }) {
    const rootBytes32 = toBytes32(rootAttestation.merkleRoot);
    const tx = await this.contract.publishRoot(rootBytes32, batchId);
    const receipt = await tx.wait();

    this.batchMetadata.set(rootAttestation.merkleRoot, {
      batchId,
      issuerId,
      rootAttestation,
      rootSignature,
      issuedAt,
      txHash: receipt.hash,
    });

    return receipt.hash;
  }

  async getBatch(merkleRoot) {
    const rootBytes32 = toBytes32(merkleRoot);
    const [issuerAddr, batchId, publishedAt, exists] = await this.contract.getBatch(rootBytes32);
    if (!exists) {
      return null;
    }

    const cached = this.batchMetadata.get(merkleRoot);
    return {
      batchId,
      onChainIssuer: issuerAddr,
      publishedAt: Number(publishedAt),
      rootAttestation: cached?.rootAttestation ?? {
        batchId,
        issuer: cached?.issuerId,
        merkleRoot,
      },
      rootSignature: cached?.rootSignature ?? null,
      txHash: cached?.txHash ?? null,
    };
  }

  async revokeCredential(credentialHash) {
    const hashBytes32 = toBytes32(credentialHash);
    const tx = await this.contract.revokeCredential(hashBytes32);
    const receipt = await tx.wait();
    return receipt.hash;
  }

  async isRevoked(credentialHash) {
    const hashBytes32 = toBytes32(credentialHash);
    return Boolean(await this.contract.isCredentialRevoked(hashBytes32));
  }
}