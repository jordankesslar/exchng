SHELL := /bin/sh
COMPOSE := docker compose

.PHONY: help install dev up down logs seed migrate test lint typecheck e2e smoke reset

help:
	@echo "install   install workspace dependencies"
	@echo "up        build and start the full local stack"
	@echo "dev       start stack in watch mode"
	@echo "down      stop the stack"
	@echo "logs      tail all service logs"
	@echo "migrate   run prisma migrations (one-shot job)"
	@echo "seed      seed coins, pairs, users, tiers, products, admin"
	@echo "test      unit + property tests"
	@echo "e2e       end-to-end suite against a running stack"
	@echo "smoke     websocket fan-out and auth boundary checks"
	@echo "lint      lint and typecheck all packages"
	@echo "reset     tear down and delete volumes"

install:
	pnpm install

up:
	$(COMPOSE) up -d --build
	$(COMPOSE) run --rm migrate
	$(COMPOSE) run --rm seed

dev:
	$(COMPOSE) -f docker-compose.yml -f docker-compose.dev.yml up --build

down:
	$(COMPOSE) down

logs:
	$(COMPOSE) logs -f --tail=200

migrate:
	$(COMPOSE) run --rm migrate

seed:
	$(COMPOSE) run --rm seed

test:
	pnpm test

e2e:
	pnpm e2e

smoke:
	pnpm smoke:ws
	pnpm smoke:auth

lint:
	pnpm lint
	pnpm typecheck

reset:
	$(COMPOSE) down -v
