# VIDEO GENERATION — Viggle & Kling Integration Specification
Date: 2026-11-11 | Source-of-truth guide for AI Film Studio implementers

## 1. Scope and workflow
AI Film Studio builds **shot-based video** after approved screenplay, characters, props, locations, storyboard and first/last frames.
```text
Approved Shot + pinned AssetVersions + prompt
  -> Prompt Composer -> Validate ProviderCapabilities -> Cost Estimate
  -> Generation Job -> Submit Provider Task -> Poll/Callback
  -> Download result to MinIO/S3 -> ffprobe -> QC/Review
  -> Approved VideoTake -> Frame Extraction -> Timeline
```
The app must offer provider selection at workspace, project and shot level. Fallback must require user consent if provider change affects cost/capabilities. Unsupported parameters must return validation errors, not be silently dropped.

## 2. Provider decision matrix
| Use case | Provider/workflow | Notes |
|---|---|---|
| Fixed start and end image | Kling 3.0 Image to Video | first frame required, last frame optional in the documented route |
| Single image + prompt / visual references | Viggle Reference to Video / H3 | dedicated reference input, native audio, verify model restrictions |
| Character follows a motion sample | Viggle Video Remix (JST-1) | character image and motion video; separate from H3 |
| Image + driving video character replacement | Viggle-Animate | verify image/video limits before submitting |
| Short text-to-video shot | Supported model from provider registry | only enable when verified from provider's model/API |
| Multi-shot directed video | Kling 3.0 (multi_shot) | validate total duration and per-shot prompts |

Kling versions vary: **do not apply Kling 3.0 duration/resolution rules to Kling 2.6**. Viggle workflows also differ; do not conflate Remix, Reference, Animate and first/last-frame modes.

## 3. Official API references (verified 2026-11-11)
- Viggle developer portal: https://viggle.ai/developers
- Viggle API quickstart: https://docs.viggle.ai/v1/guides/quickstart-reference-to-video
- Viggle video remix: https://viggle.ai/developers?language=curl&workflow=remix
- Kling image-to-video 3.0: https://kling.ai/document-api/apiReference/model/imageToVideo
- Kling 2.6 reference: https://kling.ai/document-api/api/video/2-6/image-to-video
- Provider capabilities and prices must be verified from live official docs when coding, not hard-coded from this planning document.

## 4. Kling 3.0 — first/last frame implementation
Official create endpoint shown by docs:
`POST https://api-singapore.klingai.com/image-to-video/kling-3.0`
Headers `Authorization: Bearer <API_KEY>`, `Content-Type: application/json`.

**Request shape based on official API:**
```json
{
  "contents": [
    {"type": "prompt", "text": "Lia turns toward the camera, slow dolly in, preserve the outfit and jade pendant."},
    {"type": "first_frame", "url": "https://SIGNED_IMAGE_URL/start.png"},
    {"type": "last_frame", "url": "https://SIGNED_IMAGE_URL/end.png"}
  ],
  "settings": {"resolution": "1080p", "duration": 6, "audio": "off", "multi_shot": false},
  "options": {"callback_url": "https://YOUR_DOMAIN/api/v1/provider-callbacks/kling", "external_task_id": "FILM_SHOT_JOB_ID"}
}
```
The URLs above are **placeholders**, not real files. Backend generates short-lived reachable asset URLs when provider requires URLs; never expose permanent public media or keys. Docs list durations 3–15 seconds, resolutions 720p/1080p/4k, `audio=native|off` for Kling 3.0; enforce combinations using model capability registry. First-frame-only is allowed; **last-frame-only is not**. The provider docs describe up to three Elements, if enabled and prepared via an element API.

Sample cURL skeleton:
```bash
curl -fsS -X POST "https://api-singapore.klingai.com/image-to-video/kling-3.0" \
  -H "Authorization: Bearer $KLING_API_KEY" \
  -H "Content-Type: application/json" \
  --data @./kling-request.json
```
Expected task response fields include `data.id` and `data.status` submitted/processing/succeeded/failed. Official tasks query route `GET https://api-singapore.klingai.com/tasks`; consult current docs for filter/query parameters and returned result media URLs; write a contract test against real sandbox/account before enabling. Callback: verify provider's documented callback protocol/authentication and re-fetch trusted job status before accepting it; never blindly trust inbound callback payload.

## 5. Viggle — Reference to Video (H3 family)
Official request example:
```bash
curl --fail-with-body -sS "https://apis.viggle.ai/v1/videos" \
  -H "Authorization: Bearer $VIGGLE_API_KEY" \
  -F 'prompt=keep the same outfit and walk forward' \
  -F 'quality=high' \
  -F 'reference_video=@./reference.mp4' \
  -F 'duration_s=5'
```
The official docs show `POST /v1/videos` with prompt, quality, reference images/video, and `GET /v1/videos/{video_id}` for status. Status can become `ready`, `failed`, or `cancelled`; output `video_url` is temporary. With image references: `reference_image` uploads or `reference_image_url`, up to four; the reference-to-video quickstart says these cannot be mixed with first/last-frame fields in one request. A model with first/last control needs a **separate capability-verified request mode**, not an inferred field on reference-to-video. Official quickstart lists duration 5–15 seconds for this workflow.

### Viggle Video Remix / motion transfer
Documented `POST https://apis.viggle.ai/v1/renders` with `image_url` and `motion_video_url` via multipart form; then `GET /v1/videos/{render_id}`:
```bash
curl -fsS -X POST "https://apis.viggle.ai/v1/renders" \
  -H "Authorization: Bearer $VIGGLE_API_KEY" \
  -F "image_url=$SIGNED_CHARACTER_IMAGE_URL" \
  -F "motion_video_url=$SIGNED_MOTION_VIDEO_URL"
```
Viggle's developer docs specify idempotency on draft-based JSON Render, **not guaranteed on multipart Render**; use a local submission ledger and reconcile before retry. Do not submit unknown retries that could incur duplicate cost. Different Viggle workflows may have their own task/result endpoints.

### Viggle MCP is not Film Studio MCP
Viggle also offers an MCP experience for character-motion videos (https://viggle.ai/meme/mcp). Treat it as an optional creative tool, not as Film Studio's own script state, asset approvals or project memory.

## 6. Worker adapter contracts
```ts
type VideoWorkflow =
  | "text_to_video"
  | "image_to_video"
  | "first_last_frame"
  | "reference_to_video"
  | "motion_transfer";

interface VideoGenerationInput {
  projectId: string;
  episodeId: string;
  sceneId: string;
  shotId: string;
  promptCompositionId: string;
  workflow: VideoWorkflow;
  provider: "kling" | "viggle" | string;
  model: string;
  firstFrameVersionId?: string;
  lastFrameVersionId?: string;
  referenceImageVersionIds?: string[];
  motionVideoAssetVersionId?: string;
  durationSec: number;
  resolution: string;
  aspectRatio: string;
  audioMode: "off" | "native";
  idempotencyKey: string;
}

interface VideoAdapter {
  getCapabilities(model: string, workflow: VideoWorkflow): Promise<ProviderCapabilities>;
  validate(input: VideoGenerationInput): Promise<void>;
  estimateCost(input: VideoGenerationInput): Promise<CostEstimate>;
  submit(input: VideoGenerationInput): Promise<{providerJobId: string; rawStatus: string}>;
  poll(providerJobId: string): Promise<ProviderVideoResult>;
  normalizeError(error: unknown): ProviderError;
}
```
`VideoGenerationInput` uses **pinned asset versions**, never free-form front-end paths. Adapter resolves secure provider-readable signed media URLs. Store `providerJobId`, workflow, timestamps, request fingerprint, estimated/actual cost, retry count, result checksum, error code, model parameters, and source frame IDs.

## 7. Queue, reliability and media persistence
- `POST /v1/shots/:shotId/video-generations`: validate refs and capabilities, estimate cost and require explicit action, enqueue.
- Queue states: draft → queued → submitted → processing → ready → review → approved / rejected; with failed, canceled, stale.
- Persist provider job ID immediately; on crash restart poll before resubmit. Rate limits/backoff/timeouts per provider. Avoid duplicate billable tasks.
- On ready, backend downloads MP4 immediately into private object storage; verify content length/MIME/magic/ffprobe; sign local review URLs. Viggle docs say output links typically expire after 1 hour; do not leave assets hosted only by provider.
- After approved take, FFmpeg extracts actual last frame; expected last vs actual last kept separately. Linked next shot becomes stale if upstream approved take changes.
- Provider costs are **estimates until confirmed**; do not assume fixed current pricing. Video quality and interpolation are model-dependent and require human visual QC.
- Store users' usage rights/consent for motion reference source images/videos.

## 8. Video Generator UI/UX
```text
[Episode > Scene > Shot]    [Story reference] [Cost balance]
First Frame  | Last Frame | Motion Reference  | Prompts
Provider: Kling 3.0 / Viggle H3 / Viggle Remix (capability-filtered)
Duration | Resolution | Audio | Advanced
[Estimate price] [Generate candidate]
Job: Queued → Processing → Ready
Take #1 / #2 / #3 (compare, accept, retry)
Actual Last Frame [Use as next shot first frame?]
```
Default simple mode hides unavailable params; advanced mode shows capabilities and why a workflow cannot accept a given reference. Do not auto-select provider without previewing the change. Include shot-level cost ledger, history, and generation queue.

## 9. Implementation test scenarios
- Kling: first+last request has correct contents; missing first rejects; task ID persisted; failed status recoverable.
- Viggle H3: reference-to-video request uses actual documented multipart fields, poll return normalized; first-last never silently passed into reference API.
- Viggle Remix: character reference + motion sample; multipart idempotency conservative on uncertain network failure.
- API key never reaches browser/logs; cross-workspace media access denied.
- Temporary result URLs downloaded promptly and preserved in MinIO/S3; invalid video file rejected.
- A/B comparison of two takes and last-frame extraction in UI; past approvals preserved.
- Network tests mocked, one sandbox smoke test per provider with billing explicitly enabled by user.
