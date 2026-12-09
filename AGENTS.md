# London Mapper — Agent Instructions

## Repository overview

Full-stack London reverse-commute & SpareRoom discovery app:

- **`backend/`** — Go HTTP API, TfL transit graph & Dijkstra router, Valhalla isochrone proxy, SQLite store (WAL mode, auth/RBAC, saved filters/groups, SpareRoom scraper & auto-drip scheduler).
  - Test: `cd backend && go test ./...`
  - Build: `cd backend && go build ./cmd/server`
- **`frontend/`** — React + TypeScript + Vite + Tailwind + MapLibre GL + deck.gl SPA.
  - Build / typecheck: `npm --prefix frontend run build`
  - Dev: `npm --prefix frontend run dev`
- **`valhalla/`** — Local pedestrian isochrone engine config (`docker-compose.yml`).
- **`docs/`** — Canonical architecture, API contract, and design documentation.
- **Deployment:** Docker Compose (`frontend` nginx + `backend` + `valhalla`) deployed to home server `greenhouse` (user `jowi`) via GitHub Actions self-hosted runner (`.github/workflows/ci-cd.yml`) and exposed via Tailscale Funnel.

## Documentation and planning artifacts

**Canonical project documentation lives in tracked paths** (`docs/`, source, tests). Personal pre-ship notes live in **`.jowi/`** (gitignored). Do not confuse the two.

### Where to write what

| User intent | Write here | Do **not** write here |
|-------------|------------|-----------------------|
| Workshop, spitball, "save this to come back to", design notes not ready to ship | `.jowi/ideas/workshop/<slug>.md` (one file per topic) | `docs/`, `docs/workshops/`, or any tracked path |
| Active idea with folder structure (brainstorm → plans → requirements) | `.jowi/ideas/{draft,ongoing}/<idea-name>/` | `docs/` until promoted |
| Architecture / API / operator reference that ships with the repo | `docs/` (or next to the code it describes) | `.jowi/` |
| Session capture tied to an ongoing idea | `.jowi/ideas/ongoing/<idea>/notes/` | Random new files under `docs/` |

### Workshop files (common mistake)

When the user asks for a **workshop file**, **workshop notes**, or to **capture a design for later**:

1. Create **one markdown file**: `.jowi/ideas/workshop/<short-slug>.md`
2. Add a row to [`.jowi/ideas/workshop/README.md`](.jowi/ideas/workshop/README.md) index
3. **Never** create `docs/workshops/`, `docs/*Workshop*.md`, or similar tracked paths unless the user **explicitly** asks to promote content into `docs/`
4. **Never** link gitignored `.jowi/` files from tracked `docs/` until content is promoted

Optional front matter at the top of a workshop file:

```markdown
# Title

- **Captured:** YYYY-MM-DD
- **Promote to:** draft/my-idea (when ready)
- **Related:** links to tracked docs or code
```

### Promoting sandbox → repo

Only when the user asks to **promote**, **land in docs**, or **make canonical**:

1. Distill from `.jowi/ideas/…` into the appropriate tracked location (`docs/`, `backend/`, `frontend/`)
2. Follow build and test rules in this file and [`docs/architecture-and-data.md`](docs/architecture-and-data.md)
3. Move the idea tier if applicable (`ongoing/` → `completed/`) per [`.jowi/AGENTS.md`](.jowi/AGENTS.md)

### Working inside `.jowi/`

Full sandbox rules (one idea at a time, brainstorm boundaries, tier moves, **phases = dev/test order not staggered production**): **[`.jowi/AGENTS.md`](.jowi/AGENTS.md)** and **[`.jowi/ideas/README.md`](.jowi/ideas/README.md)**.

When the user opens or references `.jowi/`, read those files before writing anything there.

## Git — agents never commit (critical)

**Agents must never run mutating git commands.** This applies to the whole repo and is non-negotiable.

### Forbidden (never run)

`git add`, `git commit`, `git push`, `git pull`, `git merge`, `git rebase`, `git cherry-pick`, `git reset`, `git restore` (when used to stage/unstage or discard on the user's behalf), `git checkout` (when switching branches or restoring files), `git stash`, `git tag`, `git branch` / `git switch` (create/delete), `git update-ref`, and any other command that changes git state, remotes, or the working tree on the user's behalf.

Do **not** run these even when the user invokes `/gcm` or `/commit-plan`, even when changes are staged, and even if other instructions say to commit when asked. Those skills **only output** commands for the user to copy and run locally.

### Allowed (read-only inspection only)

For `/gcm`, `/commit-plan`, or when the user asks what changed: `git status`, `git diff`, `git diff --staged`, `git log`, and similar **read-only** commands to inspect state. Stop there — output the plan or message; the user runs mutating commands.

### When the user wants an actual commit

They must say so **explicitly** and **outside** `/gcm` and `/commit-plan` (e.g. "run the commit", "execute that git commit command"). Even then, prefer giving them the exact command to run unless they clearly want the agent to execute it. Default: **output only, never execute.**
