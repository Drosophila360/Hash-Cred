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
    rpcUrl = process.env.RPC_URL,
    contractAddress = process.env.ANCHOR_REGISTRY_ADDRESS,
    signerPrivateKey = process.env.ISSUER_PRIVATE_KEY,
    signerAddress = null,
    contractAbi = ANCHOR_REGISTRY_ABI,
    provider = null,
    signer = null,
    contract = null,
  } = {}) {
    const missing = [];
    if (!rpcUrl) missing.push("RPC_URL");
    if (!contractAddress) missing.push("ANCHOR_REGISTRY_ADDRESS");
    if (missing.length) throw new Error(`Missing blockchain configuration: ${missing.join(", ")}`);
    try {
      const parsedRpcUrl = new URL(rpcUrl);
      if (!["http:", "https:"].includes(parsedRpcUrl.protocol)) throw new Error("Unsupported protocol");
    } catch {
      throw new Error("RPC_URL must be an absolute HTTP(S) URL");
    }
    if (!ethers.isAddress(contractAddress)) throw new Error("ANCHOR_REGISTRY_ADDRESS must be a valid EVM address");

    try {
      this.provider = provider ?? new ethers.JsonRpcProvider(rpcUrl);
      this.signer = signer ?? (signerPrivateKey ? new ethers.Wallet(signerPrivateKey, this.provider) : null);
    } catch {
      throw new Error("ISSUER_PRIVATE_KEY must be a valid EVM private key");
    }
    this.contract = contract ?? new ethers.Contract(contractAddress, contractAbi, this.signer ?? this.provider);
    this.signerAddress = signerAddress ?? this.signer?.address ?? null;

    // Off-chain metadata & Ed25519 issuer public keys
    this.issuers = new Map(); // issuerId -> publicKeyPem
    this.batchMetadata = new Map(); // merkleRootHex -> { batchId, issuerId, rootAttestation, rootSignature, issuedAt, txHash }
    this.lastTransaction = null;
  }

  registerIssuer(issuerId, publicKeyPem) {
    this.issuers.set(issuerId, publicKeyPem);
  }

  getIssuerPublicKey(issuerId) {
    return this.issuers.get(issuerId) ?? null;
  }

  async publishBatch({ batchId, issuerId, rootAttestation, rootSignature, issuedAt }) {
    if (!this.signer) throw new Error("ISSUER_PRIVATE_KEY is required for transaction submission");
    const rootBytes32 = toBytes32(rootAttestation.merkleRoot);
    const tx = await this.contract.publishRoot(rootBytes32, batchId);
    const receipt = await tx.wait();

    if (receipt.status !== 1) throw new Error("Anchor transaction was not successful");
    const evidence = { txHash: receipt.hash ?? tx.hash, blockNumber: receipt.blockNumber, status: receipt.status };
    this.lastTransaction = evidence;
    this.batchMetadata.set(rootAttestation.merkleRoot, {
      batchId,
      issuerId,
      rootAttestation,
      rootSignature,
      issuedAt,
      ...evidence,
    });
    return evidence.txHash;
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
      blockNumber: cached?.blockNumber ?? null,
      transactionStatus: cached?.status ?? null,
    };
  }

  async revokeCredential(credentialHash) {
    if (!this.signer) throw new Error("ISSUER_PRIVATE_KEY is required for transaction submission");
    const hashBytes32 = toBytes32(credentialHash);
    const tx = await this.contract.revokeCredential(hashBytes32);
    const receipt = await tx.wait();
    if (receipt.status !== 1) throw new Error("Revocation transaction was not successful");
    this.lastTransaction = { txHash: receipt.hash ?? tx.hash, blockNumber: receipt.blockNumber, status: receipt.status };
    return this.lastTransaction.txHash;
  }

  async isRevoked(credentialHash) {
    const hashBytes32 = toBytes32(credentialHash);
    return Boolean(await this.contract.isCredentialRevoked(hashBytes32));
  }
}
