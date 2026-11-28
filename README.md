# Prestar — Global 3D Sky & Agentic Observatory

Prestar combines real-time multi-layer cloud forecasts, 360° terrain horizon profiles, 3D building silhouettes, astronomical ephemeris, and directional light-pollution modeling into a single browser-native 3D observatory.

Built for stargazers, astrophotographers, and sunset chasers — and conforming to the **Open Agentic Web (MVP Profile 0.3)** specification.

## One-Click Launch (macOS)

Double-click **`Launch Prestar.command`** in Finder. It starts the local server automatically and opens `http://localhost:5173` in your default browser.

*(First run on macOS may require right-click → **Open** once to allow execution.)*

## Key Features

- **Real-Time GLSL 3D Sky & 3-Layer Clouds**: Atmospheric scattering from daylight through golden-hour sunset/sunrise to deep night, with procedural high cirrus, mid altocumulus, and low stratus driven by Open-Meteo hourly layers.
- **Real Sky Ephemeris**: `astronomy-engine` positions the Sun, Moon phase, Milky Way galactic plane, visible planets, and bright catalog stars accurately for any latitude, longitude, and timestamp.
- **360° Terrain & 3D Building Silhouettes**: Ray-marches AWS Terrarium elevation tiles out to 34 km and fetches nearby OpenStreetMap building footprints via Overpass API to frame urban skylines and mountain ridges.
- **Directional Light Pollution & Bortle Simulator**: Estimates urban horizon skyglow domes and lets you simulate Bortle 1–9 conditions.
- **Nearby Clear & Dark Sky Radar**: Scans 12 surrounding directions (55 km and 110 km) in a single batch query to recommend where skies are clearest tonight.
- **Zero-Cost Open Agentic Web Runtime (BYOK)**: Publishes `/agent-manifest.json`, `/networks/prestar_sky.network.json`, and `/links.json` with a client-side multi-agent runtime (`sky_concierge`, `weather_analyst`, `astronomy_planner`) that runs directly in the browser using visitor-supplied API keys (or **Keyless Instant Brief** with no API key).

## Development & Static Deployment

```bash
npm install
npm run dev      # Local development with CORS headers enabled
npm run build    # Outputs static site to dist/
```

Push to `main` to deploy automatically to GitHub Pages via `.github/workflows/deploy.yml`.
