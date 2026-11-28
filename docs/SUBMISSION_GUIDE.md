# Yozoradar — Open Agentic Web Challenge Submission Guide

**Target Hackathon:** Open Agentic Web Challenge (Devpost)  
**Submission Deadline:** January 11, 2027 (8:00 AM PT / January 12, 01:00 JST)
**Public URL:** `https://dim7.jp/yozoradar/`

---

## 1. Pre-Submission Checklist

- [ ] **Public Deployed URL** (GitHub Pages or Cloudflare Pages over HTTPS with CORS enabled)
- [ ] **Public Agent Manifest**: `<PUBLIC_URL>/agent-manifest.json` returns `200 OK` with `Access-Control-Allow-Origin: *`
- [ ] **Declarative Agent Network**: `<PUBLIC_URL>/networks/prestar_sky.network.json` returns valid JSON (`sky_concierge`, `weather_analyst`, `astronomy_planner`)
- [ ] **Peer Link Map**: `<PUBLIC_URL>/links.json` returns valid JSON
- [ ] **A2A Discovery Card**: `<PUBLIC_URL>/.well-known/agent-card.json` returns valid JSON (enabled via `public/.nojekyll`)
- [ ] **Browser-Native Runtime & BYOK Settings**: Tested live in browser with an Otari / Gemini / OpenAI API key, plus Keyless Instant Brief for visitors without keys
- [ ] **YouTube Demo Video (< 2:00)**: Public unlisted/public link showing live site + multi-agent orchestration + 3D sky viewport changes
- [ ] **Screenshots (3–5 high-res captures)**: Sunset glow over mountains, Milky Way over dark sky, Tokyo urban buildings + light dome, Sky Agent trace + BYOK panel, Location/Radar drawer

---

## 2. Ready-to-Paste Devpost Story Draft (English)

### Tagline
> A zero-cost, browser-native 3D sky & sunset observatory where a multi-agent network analyzes live weather, terrain, buildings, and light pollution to drive a real-time WebGL sky.

### Inspiration
Stargazers, astrophotographers, and sunset chasers currently have to mentally stitch together five disconnected apps before every trip: cloud-layer maps, light pollution atlases, planetarium software, terrain horizon tools, and street maps. We asked: what if any coordinate on Earth could be simulated in 3D in real time—with an Open Agentic Web concierge that reasons across weather, ephemeris, and terrain and steers the sky viewport for you?

### What it does
Yozoradar turns any latitude and longitude on Earth into an interactive 360° 3D sky observatory directly in the browser:
- **Real-Time GLSL Atmospheric Sky & 3-Layer Clouds**: Renders Rayleigh/Mie twilight scattering, Sun/Moon halos, and procedural high cirrus, mid altocumulus, and low stratus driven by 72-hour Open-Meteo hourly forecasts.
- **Exact Celestial & Milky Way Synchronization**: Uses `astronomy-engine` and an exact J2000 equatorial-to-horizontal basis to align 5,700+ stars, planets, Moon phase, and a multi-scale Great Rift Milky Way with zero drift.
- **Physical Moonlight & Urban Light Dome Extinction**: Models non-linear lunar glare and directional city light-pollution domes (e.g., Tokyo/Kanto east of Mt. Fuji) that wash out low-altitude stars locally.
- **360° Terrain & 3D Building Silhouettes**: Ray-marches AWS Terrarium elevation tiles out to 34 km and extrudes nearby OpenStreetMap building footprints via Overpass API.
- **Nearby Clear & Dark Sky Radar**: Batch-queries 12 surrounding directions (55–110 km) to rank where skies are clearest and darkest tonight.
- **Open Agentic Web (MVP Profile 0.3) Multi-Agent Network**: Publishes `agent-manifest.json` and `prestar_sky.network.json` (`sky_concierge` → `weather_analyst`, `astronomy_planner`) running natively in the browser via visitor-supplied BYOK credentials—zero server cost, zero developer API bill.

### How we built it
- **Frontend & 3D**: Vite, React, TypeScript, MapLibre GL JS, and Three.js with custom GLSL sky dome, starfield extinction, and lunar phase shaders.
- **Zero-Cost Open Data**: Open-Meteo Forecast & Geocoding APIs, AWS Open Data Terrarium DEM tiles, OpenStreetMap Overpass API, and `astronomy-engine`.
- **Open Agentic Web Runtime**: Conforming `agent-manifest.json`, Neuro SAN-compatible network JSON, `links.json`, `.well-known/agent-card.json`, and an in-browser tool-calling runtime with localStorage BYOK profiles (Mozilla Otari, OpenAI, Gemini, OpenRouter) plus Keyless Instant Brief.

### Challenges we ran into
- Keeping stars, projected labels, and the GLSL Milky Way locked together without handedness inversion across latitudes and timelapse playback.
- Modeling realistic urban horizon domes (so sites like Lake Yamanaka show strong eastern Tokyo skyglow while keeping western mountain skies darker) and local per-star magnitude extinction from moonlight and clouds.
- Running global terrain ray-marching, OSM extrusion, and 12-point radar batching entirely client-side with zero backend or paid APIs.

### Accomplishments that we're proud of
- $0 infrastructure cost even at viral traffic—static hosting + browser-side rendering + BYOK inference.
- Seamless bridge between natural-language multi-agent reasoning and live 3D camera/time/location control.

### What's next
- Higher-resolution global NASA VIIRS radiance tiles for rural dark-sky accuracy.
- Real-time geostationary satellite cloud imagery (Himawari / GOES) and licensed webcam calibration for short-term cloud-shape prediction.
- Cross-site peer linking (A2A / WWAW) with travel, transit, and campsite agent sites.

---

## 3. 110-Second Demo Video Storyboard

*Tip: Compose or layer a clean ambient/cinematic track underneath—smooth pacing wins judges fast.*

- **0:00 – 0:15 (Hook & Visual Wow)**: Start at **Lake Yamanaka (Mt. Fuji)** at sunset. Scrub the 72h timeline smoothly into golden hour, showing crimson light under high cirrus clouds and the Mt. Fuji terrain silhouette, then into deep night as stars and the Milky Way emerge.
- **0:15 – 0:35 (Directional Light Pollution & Eye/Photo Toggle)**: Pan East at Lake Yamanaka to show the realistic Tokyo/Kanto skyglow dome washing out low eastern stars; pan West to show darker mountain skies; toggle **Eye ⇄ Photo** mode and drag the Bortle slider to simulate dark skies.
- **0:35 – 0:55 (3D Urban Skyline)**: Jump to **Tokyo (Shibuya Sky)** to showcase 3D OSM building silhouettes framing the horizon and blocking low stars.
- **0:55 – 1:30 (Open Agentic Web Multi-Agent Demo)**: Open **Sky Agent** → show **Inspect Manifest (`agent-manifest.json`)** & **BYOK Settings** → ask: *"Scan nearby directions from here and move to the clearest dark-sky spot for tonight."* Show the multi-agent trace (`sky_concierge` → `weather_analyst` → `scan_nearby_clear_skies` → `set_location` → `set_camera_view`) automatically moving the 3D observatory and aiming at the night sky.
- **1:30 – 1:50 (Global Scale & Zero-Cost Architecture)**: Quick hop to **Mauna Kea** or **Atacama Plateau** showing southern-hemisphere Galactic Core overhead + closing slide summarizing **100% Client-Side · Open Data · WWAW MVP 0.3 · $0 Server Cost**.

---

## 4. Publishing to GitHub Pages (When Ready)

```bash
# 1. Create a public GitHub repo (yozoradar) and push main:
gh repo create yozoradar --public --source=. --remote=origin --push

# 2. In GitHub repo Settings -> Pages -> Source: select "GitHub Actions"
# The included .github/workflows/deploy.yml will build & publish automatically.
```

After deployment, verify CORS and public artifacts:
```bash
curl -sI https://dim7.jp/yozoradar/agent-manifest.json
curl -s https://dim7.jp/yozoradar/.well-known/agent-card.json
```
