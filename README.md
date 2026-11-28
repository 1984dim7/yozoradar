# Yozoradar — Global 3D Sky & Agentic Observatory

Yozoradar combines real-time multi-layer cloud forecasts, 360° terrain horizon profiles, 3D building silhouettes, astronomical ephemeris, and directional light-pollution modeling into a single browser-native 3D observatory.

Live URL (GitHub Pages): `https://dim7.jp/yozoradar/`

Built for stargazers, astrophotographers, and sunset chasers — and conforming to the **Open Agentic Web (MVP Profile 0.3)** specification.

## One-Click Launch (macOS)

Double-click **`Launch Prestar.command`** in Finder. It starts the local server automatically and opens `http://localhost:5173` in your default browser.

*(First run on macOS may require right-click → **Open** once to allow execution.)*

## Key Features

- **Real-Time GLSL 3D Sky & 3-Layer Clouds**: Atmospheric scattering from daylight through golden-hour sunset/sunrise to deep night, with procedural high cirrus, mid altocumulus, and low stratus driven by Open-Meteo hourly layers.
- **Real Sky Ephemeris**: `astronomy-engine` positions the Sun, Moon phase, Milky Way galactic plane, visible planets, and bright catalog stars accurately for any latitude, longitude, and timestamp.
- **360° Terrain & 3D Building Silhouettes**: Ray-marches AWS Terrarium elevation tiles out to 34 km and fetches nearby OpenStreetMap building footprints via Overpass API to frame urban skylines and mountain ridges.
- **Global VIIRS Light Pollution & Bortle Simulator**: A bundled 0.1° NASA VIIRS Black Marble radiance grid (280 KB, `public/data/viirs_lights_0p1.png`) feeds a Walker's-law skyglow model, so rural towns, coasts and islands worldwide get their own zenith SQM, Bortle class and directional horizon domes (falls back to a 55-city model until it decodes). The Bortle slider still overrides everything.
- **Constellations & Target Finder**: 26 stick-figure constellations rotate in the same J2000 frame as the starfield. **Find** jumps to Orion, Saturn, the Milky Way core, Vega, 天の川, すばる, sunset… and to the next time a target clears the real terrain + building skyline (optionally in astronomical darkness).
- **Live Cloud Cross-Check**: NASA GIBS geostationary clean-IR (GOES-East/West, Himawari) and RainViewer radar overlays in the map drawer, plus public webcam / satellite viewer links.
- **Night-Lit 3D Cities**: OSM buildings with procedural window glow, glass reflections, roof-edge rim light, street-level bounce and aerial-perspective fog.
- **NASA Milky Way Map**: the Milky Way background of NASA SVS *Deep Star Maps 2020* (Gaia DR2 / Hipparcos-2 / Tycho-2, public domain) is lazy-loaded as `public/data/milkyway_4k.webp` and cross-faded over the procedural Milky Way; Eye mode renders it rod-desaturated, Photo mode with the warm core and faint H-alpha. Build it with `npm run build:milkyway` (registration to the J2000 / galactic basis is checked by `npm run verify:milkyway`).
- **Deep-Sky Objects & Meteor Showers**: 39 galaxies, nebulae and clusters (M31, M42, M45, M13, M57, NGC 7000, LMC/SMC, ω Cen…) drawn at their true J2000 size and position angle by morphology-specific GLSL, searchable in **Find**; 14 IMO meteor showers are activated from the timeline's solar longitude and launch meteors from their real radiants (plus sporadics).
- **Free Move**: `WASD`/arrows walk, `Space`/`E` rise, `Shift`/`Q` sink (up to 450 m above ground within 450 m of the origin), `R` returns to the observation point. Far terrain is re-projected so ridgelines keep their true angles while you move.
- **Cinema Mode & Auto-Pan**: `H` hides every overlay and `P` slowly pans for clean 60 fps sunset-to-Milky-Way recordings. Other shortcuts: `K` timelapse, `M` meteors, `C` constellations, `L` labels, `?` help.
- **Nearby Clear & Dark Sky Radar**: Scans 12 surrounding directions (55 km and 110 km) in a single batch query to recommend where skies are clearest tonight.
- **Zero-Cost Open Agentic Web Runtime (BYOK)**: Publishes `/agent-manifest.json`, `/networks/prestar_sky.network.json`, and `/links.json` with a client-side multi-agent runtime (`sky_concierge`, `weather_analyst`, `astronomy_planner`) that runs directly in the browser using visitor-supplied API keys (or **Keyless Instant Brief** with no API key). 9 site actions including `aim_at_target`, `set_display_options` and `get_live_cloud_crosscheck`.
- **Cross-Site Peer Demo (WWAW 0.3 §3.2)**: `links.json` declares the `aurora_space_weather_desk` peer (`public/peers/aurora-desk/`). The concierge may delegate to it only after a per-origin consent modal; the peer's manifest/network are fetched with CORS and run sandboxed (instructions only, no Prestar actions). Point the peer `url` at any HTTPS + CORS `agent-manifest.json` to link a real third-party site.

## Development & Static Deployment

```bash
npm install
npm run dev      # Local development with CORS headers enabled
npm run build    # Outputs static site to dist/
npm run verify   # build + OAW artifact sync + J2000 basis + light-grid + Milky Way registration + sky catalogs
npm run build:light-grid   # regenerate public/data/viirs_lights_0p1.png from NASA GIBS
npm run build:milkyway     # NASA SVS 4851 Milky Way -> public/data/milkyway_4k.webp
                           # (if SVS refuses the scripted download: save milkyway_2020_4k.exr from
                           #  https://svs.gsfc.nasa.gov/4851 in a browser, then add -- --input <file>)
```

Push to `main` to deploy automatically to GitHub Pages via `.github/workflows/deploy.yml`.

## Data Sources & Attribution

All data is keyless and free: Open-Meteo (forecast & geocoding), AWS Terrain Tiles (Terrarium DEM), © OpenStreetMap contributors via Overpass API (with the maps.mail.ru public mirror as a hedged fallback), CARTO Dark Matter basemap, NASA VIIRS Black Marble 2016 night lights and NASA GIBS geostationary imagery (NOAA GOES, JMA Himawari; public domain), and RainViewer radar.
