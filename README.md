# Hash-Cred

Hash-Cred is a self-sovereign identity and decentralized credential verification monorepo. It combines off-chain credential payloads with on-chain anchors so holders can present portable proof bundles without publishing their credential contents.

## Architecture

1. An issuer submits W3C-compliant credential payloads to the backend.
2. The backend canonicalizes each payload into deterministic JSON, hashes it, and builds a Merkle tree for the batch.
3. The issuer signs the canonical batch attestation with Ed25519 and publishes the Merkle root to `AnchorRegistry.sol`.
4. The backend returns each credential with its hash, Merkle proof, attestation, and signature.
5. A holder stores these proof bundles locally in the React wallet and presents one to a verifier.
6. The verifier checks credential validity, Merkle inclusion, the Ed25519 signature, the on-chain root, and revocation status.

`AnchorRegistry.sol` stores Merkle root metadata and credential revocations. Credential payloads and proofs remain off-chain; only the batch root and revocation state are written to the chain.

## Repository Layout

```text
Hash-Cred/
├── chain/          # Foundry contracts, deployment scripts, tests, and Makefile
├── backend/        # Express API, canonicalization, Merkle, signing, and registry modules
├── frontend/       # React + Vite holder wallet and verifier interface
├── .env.example    # Shared configuration template
├── Makefile        # Common install, dev, test, build, and cleanup tasks
└── .github/        # Root CI workflow
```

- [chain/README.md](./chain/README.md) — Foundry contracts, `AnchorRegistry.sol`, Anvil/Sepolia deployment, and Cast workflows.
- [backend/README.md](./backend/README.md) — Express API setup, environment variables, cryptographic modules, and issuance/verification flow.
- [frontend/README.md](./frontend/README.md) — React + Vite setup, holder wallet, verifier UI, and development commands.

## Prerequisites

- Git
- Node.js 20 or newer with npm
- Foundry: `forge`, `anvil`, and `cast`

## Quickstart

Install dependencies:

```bash
make install
```

Run the local stack:

```bash
make dev
```

This starts local Anvil when needed, discovers or deploys and validates `AnchorRegistry`, writes a per-chain manifest, then starts the backend and frontend. No contract address needs to be copied into `.env`. Local auto-deployment is loopback-only; public deployments remain an explicit operator action.

The detailed commands are `make backend`, `make frontend`, `make chain`, `make deploy-local`, and `make deploy-sepolia`.

Run the common checks:

```bash
make test
make build
```

For detailed environment setup, API usage, test commands, and Anvil/Sepolia deployment steps, follow the component READMEs linked above.
