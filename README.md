# AI Film Studio

A modular AI filmmaking production platform: film idea, character/prop/location image library, annotated Markdown assets, visual screenplay editor, storyboard, first/last frame continuity, video generation, post-production and export.

> **Current status:** architecture and development specifications committed; the application source is **not yet implemented**.

## Key integration modes

- **ChatGPT Work + custom MCP (subject to account/workspace permissions)**: send draft screenplay/asset metadata and accessible file binaries to review. Chats/images are **not automatically readable** through MCP.
- **ChatGPT Desktop / Work / Codex folder exchange**: export Markdown and actual images to a user-approved folder, then Local Bridge syncs it to Review Inbox.
- **Direct API generation**: Gemini, Claude, Grok for compatible text tasks; image/video through providers with verified capabilities. All generations reviewable and versioned.

## Architecture documents

1. [Master implementation blueprint](docs/AI_FILM_STUDIO_MASTER_PLAN.md)
2. [ChatGPT Work/MCP, Desktop Bridge and media ingestion](docs/WORK_AND_MCP_INTEGRATION.md)
3. [Script Studio UX and domain specification](docs/SCRIPT_STUDIO_UX_AND_DOMAIN.md)
4. [Milestones and maintainability rules](docs/IMPLEMENTATION_ROADMAP.md)
5. [Viggle & Kling video APIs and generation workflows](docs/VIDEO_PROVIDERS_VIGGLE_KLING.md)
6. [Bidirectional ChatGPT Work MCP: read project context, continue scene, submit revisions](docs/CHATGPT_WORK_BIDIRECTIONAL_MCP.md)

## Recommended first implementation milestone

Implement M0 and M1: pnpm/Turborepo, Next.js + NestJS + Postgres/Redis/MinIO, Markdown/image importing, secure storage, review and approved asset versions, optional local bridge and MCP draft gateway.

**Important:** No generated images, videos or credentials should be committed to Git. Full AI workflows should only be enabled after provider capabilities and rights are verified.
