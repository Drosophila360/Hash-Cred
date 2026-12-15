-include ../.env

.PHONY: remove install test build deploy-anchor-registry deploy-anchor-registry-sepolia

DEFAULT_ANVIL_KEY := 0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d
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

# Local deployment-anvil
deploy-anchor-registry:
	@cast rpc anvil_mine 0x1 --rpc-url http://localhost:8545 >/dev/null
	@forge script script/DeployAnchorRegistry.s.sol:DeployAnchorRegistry \
	--rpc-url http://localhost:8545 \
	--private-key $(DEFAULT_ANVIL_KEY) \
	--broadcast \
	-vvvv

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