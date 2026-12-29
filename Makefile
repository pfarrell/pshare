SHELL := /bin/bash

.PHONY: deploy

# Deploys both layers, backend first, from a fresh checkout. This is what
# `fugue worker` runs for bach's Deploy button, so it must not ask for input.
# The node version comes from .nvmrc; NVM_BIN goes first on PATH so that no
# other node on the caller's PATH wins.
deploy:
	source "$${NVM_DIR:-$$HOME/.nvm}/nvm.sh" --no-use && \
	nvm install && \
	export PATH="$$NVM_BIN:$$PATH" && \
	node -v && \
	npm ci --include=dev && \
	(cd server && npm ci --include=dev) && \
	npm run full-deploy
