# VayuSaathi — AI-Powered Air Quality & Environmental Intelligence Platform

**VayuSaathi** is an environmental intelligence platform built to answer three essential questions for families, commuters, schools, and communities:

1. **How polluted is the air around me right now?** (Search-first global city lookup, official CPCB 6-band ratings, multi-pollutant 3D Earth globe, and hyperlocal IDW heatmap with Sensor.Community ground pins)
2. **What will the air quality be like in the coming hours and days?** (6/12/24/48-hour AI & meteorological forecasting with uncertainty bands, 24h–1y historical trends stored in SQLite, and weather-pollution correlations)
3. **What should I do right now to protect myself and my family?** (Profile-tailored daily guidance, Clean-Air Route Finder via OSRM, Family & School safety schedules, smart alerts, NASA satellite fire intelligence, voice-enabled bilingual assistant, and community pollution reporting)

---

## Architecture Diagram

```mermaid
flowchart TD
    Browser["React + Vite + Three.js 3D Globe Client"] -->|"Live Air + Weather + Geocoding"| OpenMeteo["Open-Meteo (CAMS + ECMWF)"]
    Browser -->|"Ground Sensor Check"| SC["Sensor.Community Network"]
    Browser -->|"REST /api/*"| Express["Express Backend (server.ts) + Rate Limiter & TTL Cache"]
    Express -->|"Persistence"| SQLite["Node SQLite (.data/vayusaathi.db)"]
    Express -->|"Interactions API & JSON Schema"| Gemini["@google/genai (gemini-4-hydrogen)"]
    Express -->|"Active Wildfires"| NASA["NASA EONET / Optional FIRMS"]
    Express -->|"Alternative Paths + Waypoint PM2.5"| OSRM["OSRM Routing + Open-Meteo"]
    Express -.->|"Automatic Safe Fallback"| Fallback["Deterministic Rule-Based Engine"]
```

---

## Key Platform Modules

- **Upgraded 3D Earth Globe**: Multi-pollutant layer selector (AQI, PM2.5, PM10, NO2, O3, SO2, CO), atmospheric aerosol intensity shell, 400-particle animated 3D wind vector field, NASA satellite fire pins, `-24h` to `+48h` Time Machine playback slider, UTC day/night sun terminator toggle, city-to-city comparison geodesic arc, and AI city explainer.
- **Hyperlocal Pollution Heatmap & Ground Stations**: Inverse-distance-weighted (IDW) regional canvas heatmap overlaid with Open-Meteo neighborhood grid points, live Sensor.Community citizen station pins, district/city/region zoom filtering, and optional Google Maps switch.
- **AI-Powered AQI Prediction**: Computes `6h`, `12h`, `24h`, and `48h` forecasts with uncertainty ranges, potential spike detection, and meteorological drivers (wind, humidity, pressure, rainfall, boundary-layer cycle).
- **Historical Analytics & Correlations**: `24h`, `7d`, `30d`, `6m`, and `1y` charts merging Open-Meteo reanalysis with local SQLite observations, cleanest/peak day KPIs, Pearson weather-pollution correlations, side-by-side city comparisons, and CSV/JSON export.
- **Clean-Air Route Finder**: Fetches walking, cycling, and driving route alternatives via OSRM and estimates corridor PM2.5 exposure across sampled waypoints (clearly labeled as estimated exposure).
- **Pollution Source & Satellite Fire Intelligence**: Combines wind vectors, NO2/CO ratios, dust, and live NASA EONET / optional FIRMS thermal detections into cautious **"possible contributor"** insights without fabricating causality.
- **Smart Alerts, Saved Places & Family/School Safety**: Save Home, Office, and School locations, configure AQI/PM2.5 thresholds & quiet hours, review deduplicated alert history, and generate member-specific & school schedule matrices.
- **Voice-Enabled Bilingual Assistant & Community Reporting**: English & Hindi Q&A with Web Speech API voice input & speech synthesis read-aloud, plus geotagged community smoke/dust reporting with photo compression, duplicate detection (1.5 km / 2 h), and moderation flags.
- **Light & Dark Theme Switcher**: Instant theme toggle with full contrast compliance while keeping the WebGL Earth globe deep-space canvas crisp.

---

## Data Sources & Persistence

- **Air Quality**: `https://air-quality-api.open-meteo.com/v1/air-quality` (`pm2_5`, `pm10`, `us_aqi`, `nitrogen_dioxide`, `ozone`, `sulphur_dioxide`, `carbon_monoxide`, `dust`, `past_days=1`, `forecast_days=2`).
- **Weather**: `https://api.open-meteo.com/v1/forecast` (`temperature_2m`, `relative_humidity_2m`, `wind_speed_10m`, `wind_direction_10m`, `surface_pressure`, `visibility`, `precipitation`).
- **Citizen Ground Sensors**: `https://data.sensor.community/airrohr/v1/filter/box=...`
- **Satellite Fires**: NASA EONET v3 natural events API (`wildfires` category) + optional `NASA_FIRMS_MAP_KEY` VIIRS thermal CSV feed.
- **Routing**: `https://router.project-osrm.org/route/v1/...`
- **Local Database**: Built-in `node:sqlite` (`DatabaseSync` stored at `.data/vayusaathi.db`) persisting AQI history, saved locations, alert preferences & deduplicated logs, family profiles, community reports, and upstream source health.

---

## Environment Variables (`.env`)

- `GEMINI_API_KEY` *(optional)* — Enables Gemini server-side personalized plans, assistant answers, and globe summaries. Without it, deterministic fallback logic provides complete functionality.
- `GEMINI_MODEL` *(optional)* — Defaults to `gemini-4-hydrogen`.
- `NASA_FIRMS_MAP_KEY` *(optional)* — Enables high-resolution VIIRS active thermal detections; otherwise defaults to NASA EONET wildfires.
- `VITE_GOOGLE_MAPS_API_KEY` *(optional)* — Enables the Google Maps layer option alongside the built-in Hyperlocal Heatmap.

---

## How to Run & Test

```bash
# Install dependencies
npm install

# Run full unit test suite (CPCB breakpoints, forecasting, SQLite store, handlers)
npm test

# Typecheck
npm run lint

# Build production bundle
npm run build

# Start development server on port 3000
npm run dev
```

---

## Scientific Honesty & Limitations

- Open-Meteo regional CAMS grids (~40 km resolution) and interpolated IDW heatmaps estimate ambient background concentrations; localized roadside or construction dust plumes can differ.
- **No Indoor Sensor**: VayuSaathi never fabricates or displays an indoor AQI measurement.
- **Cautious Attribution**: Pollution source factors are always presented as **possible contributors** based on meteorological & pollutant signals, never proven causation.
- **Community Reports**: User-submitted reports are labeled **Community-reported (unverified)** and kept separate from satellite and ground-station observations.
- **Non-Medical Guidance**: All recommendations are general environmental protection information, not medical diagnoses or prescriptions.

