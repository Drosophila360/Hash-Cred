# Hash-Cred Backend

Node.js and Express API for issuing W3C-style credential payloads, building Merkle proofs, signing batch attestations with Ed25519, and publishing or checking state through `AnchorRegistry`.

## Requirements

- Node.js 20 or newer
- A running EVM JSON-RPC endpoint
- A deployed `AnchorRegistry`
- An issuer account authorized by that registry

## Setup

Install dependencies and configure the runtime environment:

```bash
cd backend
npm install
```

From the repository root, copy the shared configuration template and set the required values:

```bash
cp .env.example .env
```

The relevant variables are:

```dotenv
PORT=4000
RPC_URL=http://127.0.0.1:8545
ANCHOR_REGISTRY_ADDRESS=
ISSUER_PRIVATE_KEY=
```

`ANCHOR_REGISTRY_ADDRESS` and `ISSUER_PRIVATE_KEY` are required at startup. Never commit a private key or use a funded account's key for local development.

Start the API:

```bash
npm start
```

The API listens on `http://localhost:4000` by default.

## Environment Variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `PORT` | No | HTTP port; defaults to `4000` |
| `RPC_URL` | No | EVM JSON-RPC endpoint; defaults to `http://127.0.0.1:8545` |
| `ANCHOR_REGISTRY_ADDRESS` | Yes | Deployed `AnchorRegistry` address |
| `ISSUER_PRIVATE_KEY` | Yes | EVM private key for the authorized issuer account |

## Modules

- `src/crypto/canonicalize.js` deterministically sorts JSON object keys and removes undefined properties so equivalent payloads serialize identically.
- `src/crypto/merkle.js` canonicalizes and hashes credentials, builds a SHA-256 Merkle tree, creates inclusion proofs, and verifies proofs.
- `src/crypto/signer.js` generates Ed25519 PEM key pairs, signs canonicalized payloads, and verifies base64 signatures.
- `src/registry/anchorStore.js` connects to `AnchorRegistry` with ethers, publishes roots, records revocations, reads chain state, and keeps issuer keys and batch metadata in memory.
- `src/server.js` exposes the HTTP API and coordinates issuance, verification, and revocation.

## API

### Health

```http
GET /api/health
```

Returns API status, the default issuer identifier, signer address, and contract address.

### Issue a Batch

```http
POST /api/issue
Content-Type: application/json

{
  "batchId": "batch-2026-01",
  "credentials": [
    {
      "id": "credential-001",
      "issuer": "did:example:university-a",
      "credentialSubject": {
        "degree": "B.Sc. Computer Science"
      }
    }
  ]
}
```

The endpoint hashes each credential, builds the Merkle tree, signs the root attestation, publishes the root on-chain, and returns a proof bundle for every credential.

### Verify a Credential

```http
POST /api/verify
Content-Type: application/json

{
  "credential": {},
  "proof": [],
  "rootAttestation": {},
  "rootSignature": ""
}
```

Verification checks payload fields and validity dates, Merkle inclusion, the on-chain root, the Ed25519 issuer signature, and revocation status.

### Revoke a Credential

```http
POST /api/revoke
Content-Type: application/json

{
  "credentialHash": "<sha256-credential-hash>"
}
```

The request may instead provide `credential`; the API derives its hash before submitting the revocation transaction.

## Credential Flow

1. The API canonicalizes each W3C credential payload and hashes it.
2. It builds a Merkle tree and generates one inclusion proof per credential.
3. It canonicalizes and Ed25519-signs the batch attestation containing the issuer, batch ID, root, and issuance time.
4. `AnchorStore` submits `publishRoot` using the configured authorized issuer account.
5. The response returns the credential, hash, proof, attestation, issuer public key, and root signature.
6. Verification recomputes the credential hash and proof, verifies the attestation signature, confirms the root exists on-chain, and checks revocation status.

## Tests

Run the offline crypto checks:

```bash
node test-crypto.js
```

These checks cover canonicalization, Merkle proof generation and tamper detection, and Ed25519 signatures.
