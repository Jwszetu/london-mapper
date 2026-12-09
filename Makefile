HOST ?= greenhouse
REMOTE_DIR ?= ~/london-mapper

.PHONY: help dev dev-down dev-logs deploy-env status logs backup-db test

help:
	@echo "London Mapper — Dev & Greenhouse Ops"
	@echo "  make dev          Start local dev stack (scrapers OFF, isolated dev DB, seeded multi-source fixtures)"
	@echo "  make dev-down     Stop local dev stack"
	@echo "  make dev-logs     Tail local dev backend/frontend logs"
	@echo "  make deploy-env   Sync local .env to $(HOST) (chmod 600) and reload backend"
	@echo "  make status       Show container status and Tailscale Funnel URL on $(HOST)"
	@echo "  make logs         Tail Docker Compose logs on $(HOST)"
	@echo "  make backup-db    Download a consistent SQLite backup from $(HOST) into ./backups/"
	@echo "  make test         Run backend Go tests and frontend production build locally"

dev:
	docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
	@echo "Local dev stack running at http://localhost:5173 (scrapers OFF, seeded multi-source dev DB)."

dev-down:
	docker compose -f docker-compose.yml -f docker-compose.dev.yml down

dev-logs:
	docker compose -f docker-compose.yml -f docker-compose.dev.yml logs -f --tail=50 backend frontend

deploy-env:
	@test -f .env || (echo "Error: local .env not found" && exit 1)
	rsync -avz .env $(HOST):$(REMOTE_DIR)/.env
	ssh $(HOST) "chmod 600 $(REMOTE_DIR)/.env && cd $(REMOTE_DIR) && docker compose up -d backend"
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
