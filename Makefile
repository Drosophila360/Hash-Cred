-include .env

.PHONY: install dev test build clean

install:
	npm ci --prefix backend
	npm ci --prefix frontend

dev:
	@set -eu; \
	test -f .env || { echo "Create .env from .env.example before running the local stack."; exit 1; }; \
	trap 'kill $$$$ANVIL_PID $$$$BACKEND_PID $$$$FRONTEND_PID 2>/dev/null || true' EXIT INT TERM; \
	anvil > /tmp/hashcred-anvil.log 2>&1 & ANVIL_PID=$$!; \
	npm run dev --prefix backend & BACKEND_PID=$$!; \
	npm run dev --prefix frontend & FRONTEND_PID=$$!; \
	wait

test:
	npm test --prefix backend
	npm run lint --prefix frontend
	$(MAKE) -C chain test

build:
	npm run build --prefix frontend
	$(MAKE) -C chain build

clean:
	rm -rf backend/node_modules frontend/node_modules frontend/dist chain/out chain/cache
