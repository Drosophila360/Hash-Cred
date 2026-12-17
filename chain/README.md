# Hash-Cred Chain

Foundry workspace for the on-chain portion of Hash-Cred. It publishes credential batch Merkle roots and records credential revocations.

## Contract

`src/AnchorRegistry.sol` defines `AnchorRegistry`:

- The deployer becomes the initial admin and authorized issuer.
- The admin can transfer admin rights and grant or revoke issuer authorization.
- Authorized issuers publish unique, nonzero Merkle roots with a batch identifier.
- Authorized issuers revoke credential hashes permanently.
- Public views expose root metadata, root anchoring status, and revocation status.
- Events provide an audit trail for admin changes, issuer changes, root publication, and revocation.

The deployer remains authorized after an admin transfer; authorization is managed independently.

## Project Files

- `script/DeployAnchorRegistry.s.sol` deploys `AnchorRegistry` with the active Foundry broadcaster.
- `foundry.toml` defines source/output/library paths plus named Sepolia RPC and Etherscan configuration.
- `Makefile` provides validated local discovery/deployment and explicit Sepolia deployment shortcuts.
- `test/AnchorRegistry.t.sol` covers authorization, publication, revocation, and deployment behavior.

## Setup

Install Foundry, then install the test dependency:

```bash
forge install foundry-rs/forge-std
```

The equivalent Make target is:

```bash
make install
```

Create the repository-root `.env` for Sepolia operations:

```dotenv
SEPOLIA_RPC_URL=
ETHERSCAN_API_KEY=
ACCOUNT=
SEPOLIA_SENDER=
```

Do not commit `.env` or private keys. The Makefile loads the root file automatically.

## Keystore and RPC

Create a local encrypted Foundry keystore:

```bash
cast wallet import devAccount --interactive
```

The command prompts for the private key and an encryption password. Use the account name in `ACCOUNT`; `SEPOLIA_SENDER` must be its corresponding address.

For local development, the root `make dev` workflow uses Anvil's unlocked development account through JSON-RPC; it does not put an Anvil private key in source or `.env`. Never use an Anvil account on a public network.

## Build and Test

```bash
forge fmt
forge build
forge test
forge test -vvv
```

The test suite uses Foundry cheatcodes and does not require a live network.

## Local Deployment

From the repository root, start the complete local stack:

```bash
make dev
```

The orchestrator compiles the contract, revalidates the chain-specific manifest and Foundry broadcast receipts, and only deploys if no compatible deployment is present. It records the deployment in `chain/deployments/<chainId>.json` and appends registration actions to `audit.jsonl`. It rejects non-loopback RPC endpoints for automatic deployment.

To run only local chain discovery/deployment:

```bash
make deploy-local
```

The local deployment target reuses a validated contract and keeps a newly started Anvil process alive until Ctrl+C. `make -C chain deploy-anchor-registry` is an equivalent target.

## Sepolia Deployment

Confirm the keystore, RPC endpoint, sender address, and Etherscan key, then run:

```bash
make deploy-anchor-registry-sepolia
```

The target uses `--account`, `--sender`, `--broadcast`, and `--verify`; after a successful broadcast it validates the transaction receipt and writes the per-chain deployment manifest. Public deployment is never invoked by `make dev`. You can override defaults per invocation:

```bash
make deploy-anchor-registry-sepolia ACCOUNT=issuer-key SEPOLIA_SENDER=0x...
```

## Contract Interaction with Cast

Use the deployed address in these examples:

```bash
export REGISTRY=0x...

# Read root and revocation state
cast call "$REGISTRY" "isRootAnchored(bytes32)(bool)" 0x...
cast call "$REGISTRY" "isCredentialRevoked(bytes32)(bool)" 0x...

# Publish a root from an authorized issuer
cast send "$REGISTRY" \
  "publishRoot(bytes32,string)" \
  0x... \
  "batch-2026-01" \
  --rpc-url http://127.0.0.1:8545 \
  --account devAccount

# Revoke a credential hash
cast send "$REGISTRY" \
  "revokeCredential(bytes32)" \
  0x... \
  --rpc-url http://127.0.0.1:8545 \
  --account devAccount
```

For Sepolia, replace the RPC URL with `--rpc-url sepolia` and use the configured keystore account.

## Make Targets

| Target | Purpose |
| --- | --- |
| `make install` | Install `forge-std` |
| `make test` | Run the Foundry test suite |
| `make build` | Compile the contracts |
| `make deploy-anchor-registry` | Discover/reuse or deploy on local Anvil |
| `make deploy-anchor-registry-sepolia` | Deploy and verify on Sepolia |
| `make remove` | Destructive legacy cleanup that removes git submodules and commits the result; do not use on an active worktree |
