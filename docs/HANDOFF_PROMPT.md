# Prestar — External Agent Handoff Prompt & Pre-Launch Backlog

> **How to use:** Copy everything from `--- START HANDOFF PROMPT ---` onward and paste it into your external coding agent (e.g., Opus) to continue development with minimal token usage.

--- START HANDOFF PROMPT ---

You are taking over pre-launch engineering on **Prestar**, a global, zero-cost, browser-native 3D Sky, Stargazing & Sunset Observatory in `/Users/dim7/Desktop/Prestar`, targeting the **Open Agentic Web Challenge** (Devpost deadline: **January 11, 2027**).

Do NOT re-explore the whole repo blindly—use the codebase map and invariants below, implement the requested P0/P1/P2 improvements cleanly, and run the verification commands at the end.

---

## 1. Non-Negotiable Architecture & Hackathon Constraints

1. **Strictly $0 Server / API Cost**:
   - Static SPA deployable to GitHub Pages (`.github/workflows/deploy.yml`, `< 1 GB`, `base: './'`) or Cloudflare Pages.
   - All external data MUST remain keyless, CORS-enabled, and free without credit card billing risk (Open-Meteo, AWS Terrarium DEM tiles, OSM Overpass, Carto Dark Matter basemap).
   - All LLM inference MUST remain strictly **BYOK** (visitor's own API key in `localStorage`) + **Keyless Instant Brief** fallback. Never embed, log, or leak API keys in URLs, manifests, or traces.
2. **Open Agentic Web (MVP Profile 0.3) Conformance**:
   - Preserve and keep in sync:
     - `public/agent-manifest.json`
     - `public/networks/prestar_sky.network.json` (`sky_concierge`, `weather_analyst`, `astronomy_planner`)
     - `public/links.json`
     - `public/.well-known/agent-card.json`, `public/.nojekyll`, `public/_headers`
   - Any new user-facing capability that makes sense for the concierge should also be exposed via `SITE_TOOL_SCHEMAS` in `src/agent/runtime.ts`, `siteActions` in `src/App.tsx`, and declared in `agent-manifest.json` + `prestar_sky.network.json`.
3. **Celestial & Shader Math Invariants (DO NOT BREAK)**:
   - `src/lib/astronomy.ts` defines a right-handed J2000 Equatorial frame (`raDecToEquatorialUnit`) and `computeEquatorialToHorizontalBasis(latDeg, lstDeg)` returning `[eX, eY, eZ]` with `det = +1`.
   - `src/components/SkyCanvas.tsx` rotates the `THREE.Points` starfield by `eqToHorMat4` and passes `uHorToEq = transpose(mat3(eqToHorMat4))` to the sky dome shader so stars, labels, and the GLSL Milky Way share the exact same celestial frame with zero drift.
   - `SKY_FRAGMENT_SHADER` and `STAR_VERTEX_SHADER` share `SHARED_NOISE_GLSL` (`evalCloudLayerMask`, `sampleLightGlow`) so stars disappear accurately behind procedural clouds, moonlight glare (`pow(uMoonIllum, 2.35)` + angular separation `rho`), solar twilight, and directional city light domes.

---

## 2. Current Codebase Map

- `src/App.tsx` — Top-level state (`location`, `forecast`, `terrain`, `buildings`, `currentMs`, `viewMode: 'eye' | 'photo'`), timelapse loop, and `siteActions` bindings for the browser agent runtime.
- `src/components/SkyCanvas.tsx` — Full-viewport Three.js renderer: custom GLSL sky dome (Rayleigh/Mie scattering, Great Rift Milky Way, 3-layer clouds, directional light domes), 5,700+ starfield with per-star local limiting magnitude extinction, phase-shaded Moon sprite, 3D terrain horizon ring (`r=600`), extruded 3D OSM buildings (`0–550m`), and projected 2D compass/object labels.
- `src/components/LocationDrawer.tsx` — MapLibre GL JS picker, Open-Meteo geocoding search, GPS button, Bortle simulator slider, **Nearby Clear Sky Radar** UI, and 8 curated global presets.
- `src/components/TelemetryPanel.tsx` — Stargazing & Sunset Glow scores, 3-layer cloud bars, Moon/Humidity/Elevation/Bortle stats, and quick Sun / Milky Way / Moon aim buttons.
- `src/components/TimelineBar.tsx` — 72-hour scrubber, play/pause timelapse, hourly score strip, and **Best Sunset / Best Stars** jump buttons.
- `src/components/AgentPanel.tsx` — Open Agentic Web concierge chat, live execution trace pills, BYOK settings panel (Otari / OpenAI / Gemini / OpenRouter / Custom), manifest inspector, and **Keyless Instant Brief**.
- `src/agent/runtime.ts` — `BrowserAgentRuntime` executing multi-agent delegation and registered `SiteActionHandlers`.
- `src/lib/astronomy.ts` — `astronomy-engine` ephemeris, 110+ bright star catalog, J2000 & IAU Galactic basis math.
- `src/lib/weather.ts` — Open-Meteo 72h forecast fetcher + Stargazing/Sunset scoring + `findBestWindows`.
- `src/lib/terrain.ts` — AWS Terrarium DEM tile sampler & 34 km 120-ray horizon ray-marcher.
- `src/lib/buildings.ts` — OSM Overpass API building footprint fetcher & height estimator.
- `src/lib/lightPollution.ts` — Global metro light-dome model (`azimuthGlow[72]`, Bortle 1–9).
- `src/lib/nearbySpots.ts` — Single-batch 12-direction Open-Meteo clear-sky radar.
- `src/lib/presets.ts` & `src/lib/types.ts` — Preset locations & shared TypeScript interfaces.

---

## 3. Prioritized Pre-Launch Task List (Implement in Order)

### P0 — High-Impact Polish Before Public Soft-Launch
1. **Constellation Lines & Celestial Target Finder**:
   - Add stick-figure constellation line segments (`THREE.LineSegments`) for ~20–30 iconic constellations (Orion, Ursa Major, Cassiopeia, Scorpius, Cygnus, Sagittarius, Crux, Lyra, Leo, Taurus, etc.) rotated in the exact same `eqToHorMat4` J2000 group as `starPoints`, with a header toggle (`Constellations`).
   - Add a compact target search/jump (e.g., jump & aim camera to Orion, Milky Way Core, Saturn, Jupiter, Moon, or Sunset, or find the exact next hour when a target rises above the local terrain/building horizon).
2. **Real Global Light Pollution Data Upgrade (VIIRS / Global Grid)**:
   - Upgrade `src/lib/lightPollution.ts` beyond the 50-city list by bundling a compact quantized global radiance grid (e.g., an indexed binary/PNG asset in `public/data/` under ~3–8 MB derived from NASA VIIRS / World Atlas 2015, or an expanded regional radiance dataset) so rural towns, coastal strips, and remote islands worldwide get accurate Bortle and directional horizon glow—while keeping the manual Bortle override slider working cleanly.
3. **UI/UX & Mobile Responsive Refinement**:
   - Ensure mobile viewports (`< 768px`) have clean access to key telemetry (cloud layers, Moon, Bortle) without crowding the 3D sky.
   - Add a sleek, unobtrusive first-run hint / quick-action bar (or `?` help popover) explaining drag-to-look, scroll-to-zoom, and Eye vs Photo mode, plus smooth transitions when switching locations.

### P1 — Differentiators for Hackathon Judging & Real-World Utility
4. **Geostationary Satellite Cloud / Live Sky Calibration**:
   - Add an optional satellite IR/visible cloud layer preview (e.g., free public NOAA GOES / JMA Himawari or RainViewer/Open-Meteo radar overlay in the MapLibre drawer) and/or a link/preview panel for nearby public sky webcams (e.g., Windy Webcams if keyless/free tier permits, or curated observatory cams) so users can cross-check simulated clouds against reality.
5. **Richer Urban Structures (Window Glow + Optional PLATEAU Support)**:
   - Enhance 3D OSM buildings in `SkyCanvas.tsx` with subtle distance fog, roof-edge highlights, and faint warm window/street-level ambient bounce during twilight/night so Tokyo/NYC skylines look crisp instead of flat dark blocks.
   - Optionally support loading Japanese MLIT **PLATEAU** 3D city tiles / GeoJSON building heights where available while falling back seamlessly to OSM worldwide.
6. **Cross-Site Open Agentic Web Peer Demo**:
   - Add at least one optional peer-network link example (or test harness in `links.json` + consent modal in `src/agent/runtime.ts`) demonstrating cross-origin peer loading per WWAW MVP Profile 0.3 section 3.2, as judges specifically evaluate Open Agentic Web interoperability.

### P2 — Performance, Recording & Launch Readiness
7. **Bundle Splitting & Mobile WebGL Performance**:
   - Configure `build.rollupOptions.output.manualChunks` in `vite.config.ts` to split `three` and `maplibre-gl` into separate chunks (eliminating the >500 kB chunk warning) and tune pixel ratio / star count on low-power mobile GPUs.
8. **Cinema / Recording Mode (For the < 2 min Devpost Video)**:
   - Add a keyboard shortcut (`H`) and subtle toggle to hide all HUD overlays ("Cinema Mode") + an optional smooth auto-pan toggle so the creator can record clean 60fps sunset-to-Milky-Way timelapses for YouTube & Instagram Reels.

---

## 4. Required Verification Before Finishing Any Task

Run and confirm all of these pass with zero errors:

1. **TypeScript & Vite Production Build**:
   ```bash
   cd /Users/dim7/Desktop/Prestar && npm run build
   ```
2. **Open Agentic Web Artifact Validation**:
   ```bash
   node -e "const fs = require('fs'); for (const f of ['dist/agent-manifest.json', 'dist/networks/prestar_sky.network.json', 'dist/links.json', 'dist/.well-known/agent-card.json']) { JSON.parse(fs.readFileSync(f, 'utf8')); console.log('VALID:', f); }"
   ```
3. **J2000 Coordinate Basis Sync Check**:
   Verify `computeEquatorialToHorizontalBasis` still has `det === +1` and `< 1e-4` error against `equToHorizontal` for Sirius, Vega, Polaris, Antares, and Galactic Core.
4. **Visual Browser Check**:
   Start `npm run dev -- --port 5173` and inspect at desktop (`1280×800`) and mobile (`390×844`) viewports with zero console/WebGL errors.

--- END HANDOFF PROMPT ---
