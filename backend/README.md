# HashCred Backend

Node.js and Express credential API. It signs credential attestations with Ed25519 and submits Merkle-root and revocation transactions through the EVM `AnchorRegistry` using ethers.

## Local development

From the repository root:

```bash
npm ci --prefix backend
npm ci --prefix frontend
make dev
```

`make dev` starts Anvil on loopback (`127.0.0.1:8545`, chain ID `31337`) if it is not already running. It compiles the Foundry project, validates and reuses a current registry deployment where possible, and deploys the existing Foundry script only when local auto-deployment is enabled and no valid deployment exists. It registers the deployment, starts the API, waits for transaction readiness, then starts Vite. Ctrl+C stops only processes started by the command.

`npm run dev --prefix backend` can also attach to an Anvil node that is already running on loopback. It discovers the matching chain manifest and uses the manifest deployer through Anvil's unlocked JSON-RPC account; it does not deploy a contract. If no local Anvil is detected, the API starts and reports the configured readiness state.

Separate commands are available: `make backend`, `make frontend`, `make chain`, and `make deploy-local`. `make deploy-local` performs discovery/deployment and keeps an Anvil node it started alive. Public-network deployment remains a separate operator action: `make deploy-sepolia`.

## Environment variables

The backend reads the repository-root `.env` if present. The unified local workflow sets its local RPC and Anvil development signer in the backend process; the signer is not written to `.env` or sent to the frontend.

| Variable | Use | Notes |
| --- | --- | --- |
| `PORT` | Optional | API port; defaults to `4000`. |
| `RPC_URL` | Backend | Explicit EVM JSON-RPC HTTP(S) URL. No network is assumed. |
| `ISSUER_PRIVATE_KEY` | Backend | EVM transaction signer, separate from Ed25519 credential signing. Keep secret. |
| `ISSUER_ADDRESS`, `HASHCRED_LOCAL_DEV` | Local workflow only | The orchestrator uses an Anvil-unlocked account over loopback JSON-RPC. The backend accepts this mode only when the RPC identifies as Anvil on a loopback host. |
| `ANCHOR_REGISTRY_ADDRESS` | Migration override | Optional explicit address; must be accompanied by `ANCHOR_REGISTRY_DEPLOYMENT_TX`. Prefer discovery manifests. |
| `ANCHOR_REGISTRY_DEPLOYMENT_TX` | Migration override | Successful deployment transaction hash for the explicit address on the selected RPC chain. |
| `HASHCRED_LOCAL_RPC_URL` | Dev orchestrator | Optional loopback Anvil endpoint; defaults to `http://127.0.0.1:8545`. |
| `HASHCRED_LOCAL_CHAIN_ID` | Dev orchestrator | Optional local Anvil chain ID; defaults to `31337`. |
| `HASHCRED_AUTO_DEPLOY_LOCAL` | Dev orchestrator | Must be `true`; set internally by `make dev` and `make deploy-local`. The orchestrator rejects non-loopback hosts. |

`ANCHOR_REGISTRY_ADDRESS` is no longer needed for local development. The backend discovers the deployment manifest for the RPC chain and rechecks its receipt, chain ID, bytecode and interface on-chain. A stale Anvil manifest is rejected after a reset.

## Readiness and discovery

`GET /api/health` refreshes discovery and reports independently:

- `rpcStatus`, `chainId`, and `networkName`;
- `registryDiscoveryStatus`, `registryValidationStatus`, and the selected deployment;
- `issuerAuthorizationStatus` and `transactionSubmissionStatus`;
- a safe diagnostic and `lastCheckedAt` timestamp.

Statuses use `READY`, `NOT_CONFIGURED`, `DISCOVERING`, `INVALID`, `UNAVAILABLE`, or `UNAUTHORIZED`. API health remains available when Anvil or another RPC is unavailable. Blockchain-dependent writes are blocked unless the transaction signer is authorized. `POST /api/infrastructure/refresh` performs a read-only rediscovery from the local deployment registry and Foundry broadcast records; it accepts no address or signing instructions.

The deployment registry is stored per chain under `chain/deployments/<chainId>.json`; `audit.jsonl` records registration operations. Discovery considers successful Foundry CREATE receipts for the expected contract and network, validates candidates, then selects the highest successful block with an address tie-break. Current chain state is always checked, so the persisted manifest alone never makes the API ready.

The Foundry artifact ABI must contain the registry's required functions and events, the deployed bytecode must contain the required function selectors, and read calls must succeed. Deployment transaction status, address, deployer and block are checked against RPC. Contract compatibility is tracked as `hashcred-anchor-registry-v1`.

## Credential API

- `POST /api/issue` hashes credentials, builds a Merkle tree, signs the root attestation with Ed25519, submits `publishRoot`, waits for a successful receipt, and returns transaction evidence with proof bundles.
- `POST /api/verify` checks schema and dates, Ed25519 signature, Merkle inclusion, the on-chain batch root and issuer, and on-chain revocation state.
- `POST /api/revoke` submits `revokeCredential` and waits for a successful receipt.

The Ed25519 key pair is currently generated in process memory. Bundles contain the public key so cryptographic verification can survive a backend restart, but this does not create a trusted DID-to-key mapping. The API also has no caller authentication; production issuer identity and access control must be added before exposing issuance or revocation publicly.

## Deployment and migration

For local Anvil, use `make dev`; it automatically creates and validates `chain/deployments/31337.json`. To operate the API against an existing public deployment, use the chain's Foundry broadcast records to discover it or provide `ANCHOR_REGISTRY_ADDRESS` together with `ANCHOR_REGISTRY_DEPLOYMENT_TX`, `RPC_URL`, and an authorized `ISSUER_PRIVATE_KEY`. Existing configurations with only a manually copied address must add the deployment transaction hash or migrate to a deployment manifest. Never use an Anvil key on a public network.

Public deployment is never automatic. Set `SEPOLIA_RPC_URL`, `ACCOUNT`, and `SEPOLIA_SENDER` in root `.env`, then run `make deploy-sepolia` from the repository root. A keystore is preferred; deployment addresses and receipts should be registered in the per-chain manifest before configuring the backend.

## Tests

```bash
npm test --prefix backend
npm run test:integration --prefix backend # requires make dev already running
make -C chain test
npm run build --prefix frontend
```

Backend unit/API checks cover missing and invalid settings, unavailable RPC, invalid and stale deployments, missing bytecode, wrong chain ID, failed deployment receipts, multiple candidate ordering, interface validation, registration audit, unauthorized transactions, receipt confirmation, and successful/unsuccessful on-chain verification. The integration test exercises actual Anvil issuance, verification and revocation.
