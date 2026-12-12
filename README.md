# AI Film Studio

**Language: [English](README.md) · [Tiếng Việt](README.vi.md)**

A local pilot for an AI-assisted film production workflow: briefs, screenplay planning, reviewed image assets, production tasks, mock generation and MP4 export. Mock mode lets you study the workflow without paid AI calls. The original specifications are in [`docs`](docs), and [implementation status](docs/IMPLEMENTATION_STATUS.md) records what works and what still needs development.

Maintained by [NCKH-LongT](https://github.com/NCKH-LongT) and [truonglongkt2021](https://github.com/truonglongkt2021). The current project-owned code and documentation are shared for noncommercial study and research under [PolyForm Noncommercial 1.0.0](LICENSE).

## At a glance

| Component | Responsibility |
| --- | --- |
| `apps/web` | Project, screenplay, asset library and AI Studio UI |
| `apps/api` | API, permissions, review workflows and persistence |
| `apps/ai-worker`, `apps/media-worker`, `apps/render-worker` | AI jobs, media jobs and rendering |
| `apps/mcp-server`, `apps/local-bridge` | MCP integration and local-folder bridge |
| `packages` | Shared schemas and libraries |
| `docs` | Guides, architecture, status and screenshots |

**Screenshots:** [Dashboard](docs/screenshots/01-dashboard.png) · [Script Studio](docs/screenshots/03-script-studio.png) · [AI Studio](docs/screenshots/04-ai-studio.png).

> This is a local pilot. External services such as OpenAI, Gemini, Google Drive, Firebase, BytePlus and video providers need separate configuration and may incur charges. Keep keys and private media out of Git.

## Requirements

- Node.js 22, Corepack and pnpm 12.18.0
- Docker Compose, Docker daemon, `jq`, `sha256sum`
- About 5 GB free for images and test media

## Run locally

```bash
cp .env.example .env
# Replace JWT_SECRET with a private random value before starting.
docker compose up -d postgres redis minio
corepack enable
pnpm install --frozen-lockfile
pnpm db:generate
pnpm db:migrate
pnpm dev
```

Open http://localhost:43180 and sign in with an account created by an admin. Public registration is closed; see [admin bootstrap and account management](docs/ADMIN_USERS.md). The API health endpoint is http://localhost:43181/v1/health. The S3 console is at http://localhost:43191. The local object store uses the Silo distribution because the upstream MinIO community container image is not currently available; its S3 endpoint is compatible with this pilot.

For an all-container run, after configuring `.env`:

```bash
docker compose build api
docker compose --profile app up -d --no-build
docker compose --profile app ps
```

The web and API use ports 43180 and 43181. Do not run the host development servers at the same time as the app containers.

## Verify

```bash
pnpm check
pnpm test:smoke
pnpm test:zip
pnpm test:drive-group
pnpm test:production
pnpm test:production-source
pnpm test:episode
pnpm test:bridge
pnpm test:generation
pnpm test:ai-studio
pnpm test:frames
pnpm test:video
pnpm test:render
pnpm test:recovery
```

The integration scripts require the API, database, Redis, object store and three workers. They generate disposable users and projects; `test:render` checks a 60-second MP4 with `ffprobe`. Provider tests use mocks and never make paid calls. GitHub Actions runs static checks; Jenkinsfile runs unit tests, typecheck, app and Docker builds, then deploys `main` on the same server using one `.env` Secret File. Run the integration scripts separately when needed. See [Jenkins deployment](docs/JENKINS_DEPLOY.md) for setup.

Create a project with a synopsis, genre, target duration, audience, visual style, language and aspect ratio. In **AI Studio**, copy the BytePlus-style screenplay prompt to ChatGPT/Work and submit the resulting text as a reviewable draft through the web or MCP. You can also prompt for a mock story outline or image candidate. Review a story draft to create episodes/scenes; send an image candidate to Review Inbox, then approve it as an immutable asset. Mock mode needs no API key. OpenAI mode uses the server-side `OPENAI_API_KEY`, `ENABLE_PAID_PROVIDERS=true` and explicit confirmation for each request; no paid requests are made by tests. The local pilot does not embed ChatGPT/ChatGPT Work in an iframe. See the [usage guide](docs/USER_GUIDE.md) and [BytePlus script workflow](docs/BYTEPLUS_SCRIPT_WORKFLOW.md).

`node scripts/capture-ui.mjs` creates sample records, checks browser autosave and pinned asset mentions, then writes screenshots to `docs/screenshots`. `node examples/make-sample-import.mjs /tmp/film-sample` creates a non-sensitive import package you can zip and upload.

## Local Bridge and MCP

The Local Bridge CLI is an optional client for a folder chosen by the user:

```bash
pnpm --filter @film/local-bridge dev pair http://localhost:43181 PAIR_CODE /absolute/path/to/export PROJECT_ID
pnpm --filter @film/local-bridge dev scan /absolute/path/to/export
pnpm --filter @film/local-bridge dev watch /absolute/path/to/export
```

Generate the pairing code in the web app. Bridge stores its device token and SQLite outbox in `.filmstudio/` outside Git. For local MCP development, set `MCP_LOCAL_DEV=true`, run `pnpm --filter @film/mcp-server dev`, and authenticate with a user JWT on loopback. Remote MCP uses the web origin's HTTPS `/mcp` endpoint and OAuth; see the [project and external AI MCP guide](docs/PROJECT_AND_EXTERNAL_AI_MCP.md).

## Storage and recovery

```bash
scripts/backup-local.sh backups/$(date +%Y%m%d-%H%M%S)
scripts/restore-local.sh backups/BACKUP_DIRECTORY
```

These are cold snapshots of the PostgreSQL, Redis and object-store Compose volumes. They stop running Compose services, verify archive checksums on restore, and restart the services that were running. Restore replaces the volumes for the same Compose project; take a new backup first. Keep backups outside Git and protect them like private media.

## Documents

- [Source architecture and development guide (Vietnamese)](docs/CODE_GUIDE.md)
- [MCP shot, timeline, quota and resource features](docs/UPDATE_FEATURES.md)
- [Local usage guide (Vietnamese)](docs/USER_GUIDE.md)
- [Google Drive asset import](docs/DRIVE_ASSET_IMPORT.md)
- [Firebase image storage and ChatGPT Work upload](docs/FIREBASE_IMAGE_WORKFLOW.md)
- [Job monitor and temporary Redis logs](docs/JOB_MONITOR.md)
- [Image prompt catalog](docs/IMAGE_PROMPT_CATALOG.md)
- [Script and prompt import into the production map](docs/PRODUCTION_TWO_FILE_IMPORT.md)
- [BytePlus-style script workflow (Vietnamese)](docs/BYTEPLUS_SCRIPT_WORKFLOW.md)
- [Implementation roadmap](docs/IMPLEMENTATION_ROADMAP.md)
- [Current status and gaps](docs/IMPLEMENTATION_STATUS.md)
- [Master plan](docs/AI_FILM_STUDIO_MASTER_PLAN.md)
- [Script Studio UX/domain](docs/SCRIPT_STUDIO_UX_AND_DOMAIN.md)
- [Work and MCP integration](docs/WORK_AND_MCP_INTEGRATION.md)
- [Bidirectional MCP](docs/CHATGPT_WORK_BIDIRECTIONAL_MCP.md)
- [Project features and external AI MCP connection (Vietnamese)](docs/PROJECT_AND_EXTERNAL_AI_MCP.md)
- [Video provider workflows](docs/VIDEO_PROVIDERS_VIGGLE_KLING.md)

Keep API keys, `.env`, personal media and backups out of Git. Paid provider calls require both `ENABLE_PAID_PROVIDERS=true` and a deliberate request from the UI/API.

### Approval from Liêm Studio

OAuth clients with `film:review` can use `film_import_approved_episodes` to import and approve the exact reviewed script in one serializable transaction. It uses the script-transfer document and `baseRevision`, requires project REVIEWER permission, rejects partial/changed episode contents and automatic image mapping, and returns immutable `approvedVersions`. Identical retries reuse an existing version. Ordinary imports remain drafts. Deploy API and MCP together; Liêm Studio queues the approval and waits for the receipt before dependent media generation.

Asset catalog versions now include `sourceItemId` and `sha256` so clients can reconcile an image approval after a lost response against the actual reviewed Inbox item. This adds no provider calls or billing.


## License and contributions

Original project code and documentation in the current version are available under [PolyForm Noncommercial 1.0.0](LICENSE) for noncommercial study, research, testing, modification and distribution. Commercial use requires a separate agreement with the rights holder via [NCKH-LongT](https://github.com/NCKH-LongT). This is a source-available license, not OSI open source. Earlier copies distributed under Apache 2.0 retain the rights granted to those copies; changing this repository's license does not revoke them. Third-party packages, APIs, prompts, sample material and other assets keep their own terms.

Issues and pull requests for reproducible bugs, documentation and mock-mode improvements are welcome. Run `pnpm check` before proposing code changes. Do not submit credentials, personal media or private project data; report security concerns privately to the maintainers via GitHub.
