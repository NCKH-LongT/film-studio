# AI Film Studio — Script Studio UX & Domain Specification
**Implementation-ready UX / screenplay engine contract** — 2026-11-11

## 1. Product principles
Build an approachable **script-first** workspace that works for nontechnical filmmakers and for power users:
- One film -> Series Bible -> Episodes -> Scenes -> Shots. Narrative text is separate from structured production metadata.
- **Story with visual references**: `@asset` links are stable typed references to a pinned AssetVersion, never raw plain text mentions.
- Assets can be created before story (`Assets -> Story`) or extracted from story (`Story -> Assets`); user chooses flow.
- Script is editable without regenerating images/video; revisions mark only impacted downstream outputs `STALE`, not delete.
- Human approvals at script, master assets, storyboard, and final video. AI suggestions are drafts.
- UI must show current action, source, job state, cost estimate and next step; users can always exit/resume.

## 2. Information architecture & navigation
```
Studio
├── Dashboard
├── Project
│   ├── Overview / Production Status
│   ├── Film Bible (premise, style, world, continuity rules)
│   ├── Asset Library (Character, Prop, Location, Costume)
│   ├── Script Studio
│   │   ├── Idea & Brief
│   │   ├── Story Outline
│   │   ├── Episode Board
│   │   ├── Scene Editor
│   │   ├── Shot Breakdown
│   │   └── Script Versions & Compare
│   ├── Storyboard
│   ├── Frame Continuity
│   ├── Video Takes
│   ├── Timeline & Audio
│   ├── Render & Publish
│   ├── Review Inbox
│   └── Project Settings
└── Workspace Settings / Integrations / Costs / Members
```

### Screen layout: desktop
```
+----------------------------------------------------------------------------+
| Project / Episode / Breadcrumbs       Unsaved? Synced?   Review | Generate |
+----------------------+---------------------------------+-------------------+
| LEFT (240-280px)     | CENTER (fluid min 600px)        | RIGHT (300-360px) |
| Episodes             | Rich Script Editor              | Inspector          |
| Scene tree           | Script cards/paragraphs         | Selected @assets   |
| Scene order          | Dialogue/action/camera          | Character images   |
| Shot list            | @mention rich chips             | Context/continuity |
| Status chips         | Inline comments and suggestions | AI prompt preview  |
+----------------------+---------------------------------+-------------------+
| Bottom optional drawer: generation jobs / costs / error details / versions |
+----------------------------------------------------------------------------+
```
Responsive: at medium width inspector becomes slide-over; on mobile read/review mode first, advanced shot editing later. Keyboard shortcuts, draggable scene order with accessible move buttons, dark/light theme, sticky scene navigator, autosave status, search/filter.

### Script Studio top-level progressive disclosure
Simple mode defaults to 4 steps:
1. **Idea**: premise, tone, audience, genre, number/length of episodes, language, style.
2. **Outline**: story arc + episode beat cards; generate/accept/rewrite one beat.
3. **Script**: scenes with action/dialogue; asset chips and scene side panel.
4. **Production**: shot list/storyboard; ready-to-generate checklist.
Advanced fields (lens, continuity delta, reference weights, model parameters) hide in Inspector, not on initial creation page.

### Wireframe interaction example
- Click episode EP01 -> scene tree updates, select SC03 -> editor and context inspect.
- Type `@` -> asset mention popover grouped by Character, Prop, Location, Costume with thumbnail and status; fuzzy search, arrow keys, enter; `Create new asset` option.
- Mention node stores `assetId` and `pinnedVersionId`; click opens preview with variants and usage, not inline raw markup.
- Clicking `Generate Scene` opens drawer with generation source `ChatGPT Work import` / `Gemini` / `Claude` / `Grok`, prompt preview, estimated tokens/cost and editable constraints.
- Selecting AI output shows **inline diff**; Apply Selected Changes, Reject, Regenerate; never silently replace user's text.
- Changes show impact panel: `3 shots affected, 1 storyboard outdated, 2 approved videos unaffected` (calculated dependency graph).
- Sticky status: Draft / Needs Review / Approved / Stale / Failed and provenance.
- Scene properties inspector contains heading, location @asset, time-of-day, participants, props/costume states, continuity notes, camera goals, runtime budget, script references.
- Shot breakdown offers `manual` or `AI suggestion` and split/merge/reorder. Shot preview shows First, Last, Actual Last, take status.

## 3. Required script data model

```text
Project
 └─ SeriesBibleVersion {premise,styleGuide,characterRules,worldRules}
 └─ Episode {number,title,targetRuntime}
     └─ ScriptVersion {version,markdown,structuredJson,reviewStatus,parentVersionId}
     └─ Scene {stableId,order,title,locationAssetId,timeOfDay,summary,status}
         └─ Shot {stableId,order,duration,camera,motion,dialogue,action,status}
StoryAssetLink {scriptVersionId,sceneId?,shotId?,assetId,pinnedVersionId,role}
SceneAssetState {sceneId,assetId,variantId,owner,condition,position}
ScriptChangeSet {baseVersionId,proposedPatch,summary,affectedRefs,status}
PromptComposition {targetType,targetId,assetVersionRefs,templateVersion,contextHash,output}
```
Storage: canonical structured JSON + Markdown projection; editor state JSON for rich mention nodes. Define explicit parser/serializer and schema migrations. **Never derive IDs solely from display names.** Snapshot approved versions immutable. Use optimistic concurrency/revision IDs; conflict dialog on concurrent edits.

Example scene schema:
```json
{
  "schemaVersion":"1.0",
  "sceneId":"EP01-SC03",
  "episodeId":"EP01",
  "heading":"INT. KINGDOM GROUP OFFICE - DAY",
  "locationRef":{"assetId":"LOC_OFFICE_001","versionId":"v1"},
  "characters":[{"assetId":"CHAR_LIA_001","versionId":"v3","costumeId":"COSTUME_LIA_SUIT"}],
  "props":[{"assetId":"PROP_JADE_001","versionId":"v1","state":"held_by_lia"}],
  "summary":"Lia confronts her family",
  "actionBlocks":[{"id":"a1","text":"Lia picks up the pendant."}],
  "dialogue":[{"id":"d1","speakerAssetId":"CHAR_LIA_001","text":"This time I choose my destiny."}],
  "shots":[{"shotId":"EP01-SC03-SH01","durationSec":6,"camera":"medium_dolly_in"}],
  "reviewStatus":"draft"
}
```

## 4. Writing pipeline
```
Film Brief -> Bible Draft -> Outline -> Episode Beats -> Scene Cards
   -> Screenplay (dialogue/action) -> Asset Extraction & Linking
   -> Shot Breakdown -> Visual Prompt Composition -> Storyboard
   -> First/Last Frame -> Video Takes -> Timeline
```
All steps can be rerun **for selected scope only**. Jobs include `scope=project|episode|scene|shot`, input revision hash, cost estimate, prompt template version and status.

### Two supported starting modes
**A. Story-first:** user pastes 1-page premise, AI extracts candidate asset requirements; mapping UI compares suggestions with approved library and flags missing/duplicate assets. Only creates candidates after user request.
**B. Asset-first:** user picks approved characters/props/locations and sets `strictAssetMode`. AI writes story referencing only allowed IDs; new entities appear as proposals, not secretly generated images.

## 5. Prompt context and token optimization
- Text tasks route through provider interface: Work MCP data intake **is not a callable text LLM model**, while Gemini/Claude/Grok have supported API adapters.
- Separate request builders: `concept`, `episode_outline`, `scene_dialogue`, `asset_extract`, `shot_breakdown`, `image_prompt`, `video_prompt`.
- Build context packet: project style summary, current episode beats, current scene, relevant approved character mini-cards, active prop state, adjacent continuity snippets. Omit entire screenplay and unused images.
- Generate structured JSON using model-supported schema; locally validate and permit repair on explicit errors with bounded retries.
- Content-hash + template version cache; use native provider caching where actually supported, track cache hit and cost.
- Prefer targeted patch `replace dialogue d1` over regenerating entire scene or episode. Affected dependency graph only.
- Add `Cost Preview`: model, approximate input/output token estimate, per task charges when available; avoid claiming exact price for unknown APIs. Allow budget limit and no-API workflows.

## 6. Usability & accessibility details
- User can create project and write manually with **zero AI configuration**.
- Editor autosaves debounced to local draft and server, shows visible `Saving/Saved/Offline/Conflict`, offline recovery, undo/redo, export Markdown/JSON.
- Sidebar search scenes by title, character, location or status. Scenes drag reorder but persistent ordering server-side.
- Inline toolbar `Add dialogue`, `Add action`, `Attach asset`, `Generate suggestion`. Avoid nested modals; use drawer/inspector.
- Every generation form defaults intelligently from project settings, parameters expandable in Advanced.
- On job failure, preserve last result, explain recoverable action, show safe retry; no toast-only errors.
- Preview existing assets with alt text, zoom, image compare and provenance; selected reference is always visible.
- Accessible keyboard focus and screen-reader labels; test at 1280px, 1440px desktop, tablet and mobile review screens.
- Avoid one-click publish from Script Studio; review gate.

## 7. Frontend module contracts
```
features/script-studio/
  components/{EpisodeTree,SceneEditor,DialogueBlock,AssetMention,AssetPicker,SceneInspector,ShotList,ImpactPanel,VersionDiff,GenerationDrawer}
  hooks/{useScriptDraft,useAssetMentions,useSceneSelection,useAutosave,useGeneration}
  state/script-editor.store.ts
  api/script.api.ts
  models/script.types.ts
  validators/script.zod.ts
  utils/{serialize,deserialize,diff,context-packet}.ts
  tests/{unit,component,e2e}/
```
Only `packages/schemas` owns canonical schemas. Frontend receives typed OpenAPI client. Components should not directly call provider SDKs, queues, database or storage. No hidden global singleton states beyond scoped project/episode store.

## 8. Domain events and invalidation
- `script.version.created`, `script.version.approved`, `scene.changed`, `asset.version.approved`, `shot.changed`, `storyboard.approved`.
- Store dependency edges `sourceType/sourceId/sourceRevision -> targetType/targetId/targetRevision`.
- On edit, compute affected nodes; mark downstream `STALE` without deleting files. Explicit user action triggers regeneration.
- Changing character master must not silently mutate historically approved episode/shot references.
- Prevent circular frame dependencies; track expected last and actual last separately.

## 9. Acceptance criteria (UX + engine)
1. Create project without provider key; manually draft EP01 and autosave.
2. Select character from asset library via keyboard `@`; reload retains exact asset ID + version, thumbnail resolves.
3. Generate a scene with mocked provider; diff and apply only chosen paragraph, preserve rest.
4. Import Work/MCP Markdown -> review -> approve -> script version appears without overwriting existing approved script.
5. Story-first proposes missing prop; asset-first constrained mode references only approved IDs.
6. Edit a scene, impacted storyboard marked Stale and retained for comparison.
7. Two users editing same revision get conflict resolution, not silent lost update.
8. Mobile/tablet can read and approve; desktop can rearrange 100 scenes with practical performance.
9. LLM request only contains relevant selected asset cards, no unrelated 30-episode content.
10. Every UI action has loading, empty, error, success, offline and permissions states.

## 10. Design system tokens
Use consistent 8px spacing grid, typography tiers, contrast-compliant badges, neutral surfaces with one primary action color. Status uses color **plus label/icon**. Standard patterns: 280px side nav; inspector 320px; card radius 8-12px; button height >=36px; min touch targets for mobile; avoid heavy animation. Define tokens once in `packages/ui`, use dark mode first plus accessible light mode. Treat these as starting values, verify actual responsive layouts.

## 11. Quality gate per slice
Each feature PR: (a) data schema/migration, (b) API and validation, (c) UI with all states, (d) unit+integration+Playwright tests, (e) docs/screenshots, (f) no mock endpoint masked as production. Build one end-to-end vertical slice before introducing abstraction layers without demonstrated use.
