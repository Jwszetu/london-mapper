HOST ?= greenhouse
REMOTE_DIR ?= ~/london-mapper

.PHONY: help deploy-env status logs backup-db test

help:
	@echo "London Mapper — Greenhouse Ops"
	@echo "  make deploy-env   Sync local .env to $(HOST) (chmod 600) and reload backend"
	@echo "  make status       Show container status and Tailscale Funnel URL on $(HOST)"
	@echo "  make logs         Tail Docker Compose logs on $(HOST)"
	@echo "  make backup-db    Download a consistent SQLite backup from $(HOST) into ./backups/"
	@echo "  make test         Run backend Go tests and frontend production build locally"

deploy-env:
	@test -f .env || (echo "Error: local .env not found" && exit 1)
	rsync -avz --chmod=F600 .env $(HOST):$(REMOTE_DIR)/.env
	ssh $(HOST) "cd $(REMOTE_DIR) && docker compose up -d backend"
	@echo "Synced .env and reloaded backend on $(HOST)."

status:
	ssh $(HOST) "cd $(REMOTE_DIR) && docker compose ps && echo '' && tailscale funnel status"

logs:
	ssh $(HOST) "cd $(REMOTE_DIR) && docker compose logs -f --tail=50"

backup-db:
	@mkdir -p backups
	ssh $(HOST) "sudo python3 -c \"import sqlite3; src=sqlite3.connect('/home/jowi/london-mapper/backend/data/london_mapper.db'); dst=sqlite3.connect('/tmp/london_mapper_backup.db'); src.backup(dst); dst.close(); src.close()\""
	rsync -avz $(HOST):/tmp/london_mapper_backup.db backups/london_mapper_$$(date +%Y%m%d_%H%M%S).db
	ssh $(HOST) "rm -f /tmp/london_mapper_backup.db"
	@echo "Saved backup to ./backups/"

test:
	go -C backend test -v ./...
	npm --prefix frontend run build
