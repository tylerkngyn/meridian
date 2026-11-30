# Meridian

An interactive geography study app built with React, TypeScript and Vite. Browse a 3D globe or 2D map, locate countries from country or capital prompts, name places in a timed Blitz run, and review mistakes on a personal heatmap.

## Run locally

Use Node **22.14 or newer**. The checked-in `.nvmrc` selects the version used by CI.

```bash
nvm use
npm ci
npm run dev
```

Open the local URL printed by Vite. No credentials are required: without Supabase configuration, a guest identity and game history are stored in this browser. If browser storage is blocked or full, gameplay remains available and saves report an error.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the development server |
| `npm run lint` | Lint with warnings treated as failures |
| `npm run typecheck` | Check application, configuration and test types |
| `npm test` | Run regression tests with Node's built-in test runner |
| `npm run build` | Type-check and create `dist/` |
| `npm run preview` | Preview the production build locally |
| `npm run check` | Run every check used by CI |

Tests use Node's experimental TypeScript stripping in Node 22.14; its experimental-feature notice is expected. No test framework installation is required.

## Features and data scope

- **Browse:** search atlas countries and territories, inspect static country details, and display capital markers.
- **Locate:** choose 1–150 targets, prompted by country or capital. Random practice covers the curated 150-country set; heatmap practice prioritizes previously quizzed places by miss rate.
- **Blitz:** name atlas countries/territories or their known capitals. Common country aliases and accent-insensitive spellings are accepted.
- **Study:** separate country and capital heatmaps show misses relative to times asked. Untested places remain gray.
- **Views:** 3D loads separately from the main interface. Rendering/loading failures fall back to the 2D map.

`src/data/countryCatalog.ts` combines the bundled `world-atlas` geometry, curated Locate metadata and extra capital names. Browse and Blitz share this catalog; Locate eligibility is explicit. The atlas includes territories and disputed regions, and omits some small countries. These banks are not a list of every sovereign state.

Country statistics and descriptions in `public/data/` are static snapshots, not live data. Check their accuracy before treating them as current reference material. Capital coordinates are bundled locally. Web fonts and flag images may require network access.

## Optional Supabase setup

1. Create a Supabase project and enable Email and Anonymous sign-in in Authentication settings.
2. Run [`supabase/schema.sql`](supabase/schema.sql) in the project's SQL editor. The script can be rerun to add the fields required by this version.
3. Copy the example configuration:

   ```bash
   cp .env.example .env
   ```

4. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` to the project's URL and public anon key, then restart Vite.

`VITE_` values are included in the browser bundle. Use the public anon key; keep service-role credentials out of the frontend. Session tables use row-level security to restrict users to their own records.

With Supabase configured, sign in or choose **Continue as guest** to record progress. Playing while signed out reports that progress cannot be saved. Local browser guests and Supabase accounts have separate histories; existing guest history is not automatically transferred when signing in.

## Saving and offline behavior

Quiz and Blitz use the same session store:

- A successful cloud save is mirrored in browser storage with the **same record ID**.
- Failed cloud saves are retained locally and marked pending; the UI distinguishes local, synced and pending results.
- Refreshing the corresponding history retries pending uploads and merges local/cloud records by ID.
- Storage failures are reported instead of displaying a successful save.
- Older cloud schemas report an update instruction rather than silently dropping fields.

The prototype's older Blitz implementation generated separate IDs for local mirrors and cloud records. Existing installations may therefore show duplicate legacy runs after merging; those records are preserved. New saves use shared IDs.

## Code structure

```text
src/
  App.tsx                    Connects navigation, game hooks and panels
  state/appState.ts          Exclusive screens and navigation reducer
  components/AppHeader.tsx   Header, view/content controls and search slot
  components/WorldMap.tsx    Renderer selection and globe fallback
  components/GlobeView.tsx   Three.js globe and camera controls
  components/FlatMapView.tsx D3 map and pointer interactions
  components/PanelModal.tsx  Focus-managed setup dialog
  hooks/useQuiz.ts           Locate lifecycle and persistence
  hooks/useBlitz.ts          Blitz lifecycle and persistence
  hooks/useMissStats.ts      User history and heatmap aggregation
  contexts/                 Authentication provider and context
  data/countryCatalog.ts    Shared atlas identities and game metadata
  data/countryMetadata.ts   Curated Locate names/capitals
  lib/quizState.ts          Pure scoring and round transitions
  lib/blitzGame.ts          Guess matching and bank preparation
  lib/runLifecycle.ts       Run ownership and stale-save protection
  lib/sessionStore.ts       Shared local/cloud persistence
supabase/schema.sql         Tables, indexes and ownership policies
tests/                      Navigation, gameplay, data and storage regressions
.github/workflows/ci.yml    Build, lint, type checks and tests
```

Navigation has one screen at a time: `browse`, `quiz-setup`, `quiz`, `blitz-setup`, `blitz`, or `study`. Each game owns its internal phases. Event handlers perform transitions; effects handle external synchronization such as authentication, history and saved preferences.

## Preparing a first GitHub push

Run `npm run check` before committing. Commit source, the lockfile, `.env.example`, tests and CI. Local `.env` files, `node_modules/`, `dist/` and generated reports are ignored.

The repository can start with a single reviewed baseline commit, followed by small changes that each pass CI. GitHub hosting is separate from deploying the website: deploy the generated `dist/` with a static host, and set the same public Supabase environment variables during its build if cloud history is needed.
