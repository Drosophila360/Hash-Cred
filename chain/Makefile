-include ../.env

.PHONY: remove install test build deploy-anchor-registry deploy-anchor-registry-sepolia

ACCOUNT ?= devAccount
SEPOLIA_SENDER ?= 0x802602c50f220BAc74354ee3Cf9A1e1C94c91803

# Remove modules
remove :; rm -rf .gitmodules && rm -rf .git/modules/* && rm -rf lib && touch .gitmodules && git add . && git commit -m "modules"

# Install modules
install :; forge install foundry-rs/forge-std

# Run the contract test suite
test :; forge test -vvv

# Build the contracts
build :; forge build

# Local discovery and deployment. Reuses a validated deployment and keeps a node it starts alive.
deploy-anchor-registry:
	cd .. && HASHCRED_AUTO_DEPLOY_LOCAL=true node backend/scripts/dev.mjs --infra-only

# Deploy to Sepolia testnet
deploy-anchor-registry-sepolia:
	@forge script script/DeployAnchorRegistry.s.sol:DeployAnchorRegistry \
	--rpc-url sepolia \
	--account $(ACCOUNT) \
	--sender $(SEPOLIA_SENDER) \
	--broadcast \
	--verify \
	--etherscan-api-key sepolia \
	-vvvv
	@cd .. && HASHCRED_REGISTER_NETWORK_NAME=sepolia node --env-file=.env backend/scripts/register-broadcast.mjs
