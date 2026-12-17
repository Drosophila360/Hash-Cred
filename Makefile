-include .env

.PHONY: install dev backend frontend chain deploy-local deploy-sepolia test test-integration build clean

install:
	npm ci --prefix backend
	npm ci --prefix frontend

dev:
	HASHCRED_AUTO_DEPLOY_LOCAL=true node backend/scripts/dev.mjs

backend:
	npm run dev --prefix backend

frontend:
	npm run dev --prefix frontend

chain:
	anvil --chain-id 31337

deploy-local:
	HASHCRED_AUTO_DEPLOY_LOCAL=true node backend/scripts/dev.mjs --infra-only

deploy-sepolia:
	$(MAKE) -C chain deploy-anchor-registry-sepolia

test:
	npm test --prefix backend
	npm run lint --prefix frontend
	$(MAKE) -C chain test

test-integration:
	npm run test:integration --prefix backend

build:
	npm run build --prefix frontend
	$(MAKE) -C chain build

clean:
	rm -rf backend/node_modules frontend/node_modules frontend/dist chain/out chain/cache
