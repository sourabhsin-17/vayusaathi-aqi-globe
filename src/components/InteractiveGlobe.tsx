import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  ChevronDown,
  ChevronUp,
  Clock,
  Cloud,
  Compass,
  Flame,
  GitCompare,
  Grid,
  LocateFixed,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  Sun,
  Wind,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { ALL_MONITORED_CITIES } from '../lib/aqiCities';
import { fetchBatchCitiesLiveAqi, type LiveCityAqiEntry } from '../lib/airQualityService';
import { CPCB_CATEGORY_STYLES, getCpcbBandByIndex } from '../lib/cpcb';
import { createRealisticEarthTextures } from '../lib/earthTextures';
import {
  computeUtcSunSubsolarCoords,
  latLngToVector3Coords,
  vector3ToLatLngCoords,
} from '../lib/globeMath';
import { buildShortGlobeSummary, degreesToCompass } from '../lib/intelEngine';
import { fetchGlobeCityExplanation } from '../lib/platformApi';
import type {
  AirQualitySnapshot,
  FireHotspot,
  GlobePollutantLayer,
  HourlyForecastPoint,
  IndianLocation,
  Language,
} from '../types/vayu';

interface InteractiveGlobeProps {
  selectedLocation: IndianLocation;
  snapshot?: AirQualitySnapshot | null;
  hotspots?: FireHotspot[];
  onSelectLocation: (loc: IndianLocation) => void;
  onDetectGps: () => void;
  isLocating: boolean;
  lang: Language;
}

const GLOBE_RADIUS = 1.0;

const GLOBE_REGION_TARGETS = [
  { id: 'india', labelEn: 'India', labelHi: 'भारत', lat: 21.5, lng: 78.9, dist: 2.55 },
  { id: 'asia', labelEn: 'Asia', labelHi: 'एशिया', lat: 30.0, lng: 112.0, dist: 2.85 },
  { id: 'europe', labelEn: 'Europe', labelHi: 'यूरोप', lat: 48.8, lng: 10.0, dist: 2.7 },
  { id: 'americas', labelEn: 'Americas', labelHi: 'अमेरिका', lat: 22.0, lng: -80.0, dist: 3.05 },
  { id: 'africa', labelEn: 'Africa/ME', labelHi: 'अफ्रीका/ME', lat: 10.0, lng: 28.0, dist: 2.95 },
  { id: 'oceania', labelEn: 'Oceania', labelHi: 'ओशिनिया', lat: -28.0, lng: 145.0, dist: 2.8 },
];

const PRIORITY_HUB_IDS = new Set([
  'in-delhi',
  'in-mumbai',
  'in-bengaluru',
  'in-chennai',
  'in-kolkata',
  'in-hyderabad',
  'in-jaipur',
  'in-lucknow',
  'in-patna',
  'in-ahmedabad',
  'in-pune',
  'in-srinagar',
  'in-guwahati',
  'gl-london',
  'gl-paris',
  'gl-zurich',
  'gl-new-york',
  'gl-san-francisco',
  'gl-mexico-city',
  'gl-sao-paulo',
  'gl-cairo',
  'gl-dubai',
  'gl-nairobi',
  'gl-tokyo',
  'gl-beijing',
  'gl-singapore',
  'gl-sydney',
]);

const POLLUTANT_LAYERS: Array<{ id: GlobePollutantLayer; label: string }> = [
  { id: 'usAqi', label: 'US AQI' },
  { id: 'pm25', label: 'PM2.5' },
  { id: 'pm10', label: 'PM10' },
  { id: 'no2', label: 'NO₂' },
  { id: 'o3', label: 'O₃' },
  { id: 'so2', label: 'SO₂' },
  { id: 'co', label: 'CO' },
];

function pollutantColorHex(layer: GlobePollutantLayer, val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '#64748b';
  const ratio =
    layer === 'usAqi'
      ? val / 150
      : layer === 'pm25'
      ? val / 60
      : layer === 'pm10'
      ? val / 100
      : layer === 'no2'
      ? val / 80
      : layer === 'o3'
      ? val / 100
      : layer === 'so2'
      ? val / 40
      : val / 1200;

  if (ratio <= 0.35) return '#34d399'; // clean
  if (ratio <= 0.7) return '#38bdf8'; // satisfactory
  if (ratio <= 1.15) return '#fbbf24'; // moderate
  if (ratio <= 1.75) return '#fb923c'; // poor
  return '#fb7185'; // severe/very poor
}

function extractLayerValue(entry: LiveCityAqiEntry | undefined, layer: GlobePollutantLayer): number | null {
  if (!entry) return null;
  switch (layer) {
    case 'usAqi':
      return entry.usAqi;
    case 'pm25':
      return entry.pm25;
    case 'pm10':
      return entry.pm10;
    case 'no2':
      return entry.no2;
    case 'o3':
      return entry.o3;
    case 'so2':
      return entry.so2;
    case 'co':
      return entry.co;
  }
}

function latLngToVector3(lat: number, lng: number, radius: number, out: THREE.Vector3): THREE.Vector3 {
  const { x, y, z } = latLngToVector3Coords(lat, lng, radius);
  return out.set(x, y, z);
}

function vector3ToLatLng(point: THREE.Vector3): { lat: number; lng: number } {
  return vector3ToLatLngCoords(point);
}

function computeUtcSunDirection(now = new Date(), out = new THREE.Vector3()): THREE.Vector3 {
  const { lat, lng } = computeUtcSunSubsolarCoords(now);
  return latLngToVector3(lat, lng, 1, out).normalize();
}

function buildCartographicGraticule(radius: number): THREE.BufferGeometry {
  const positions: number[] = [];
  const pA = new THREE.Vector3();
  const pB = new THREE.Vector3();

  const lats = [-75, -60, -45, -30, -23.44, -15, 0, 15, 23.44, 30, 45, 60, 75];
  const lonSteps = 96;
  for (const lat of lats) {
    for (let i = 0; i < lonSteps; i += 1) {
      const l1 = -180 + (i / lonSteps) * 360;
      const l2 = -180 + ((i + 1) / lonSteps) * 360;
      latLngToVector3(lat, l1, radius, pA);
      latLngToVector3(lat, l2, radius, pB);
      positions.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
    }
  }

  const latSteps = 64;
  for (let lng = -180; lng < 180; lng += 15) {
    for (let j = 0; j < latSteps; j += 1) {
      const a1 = -80 + (j / latSteps) * 160;
      const a2 = -80 + ((j + 1) / latSteps) * 160;
      latLngToVector3(a1, lng, radius, pA);
      latLngToVector3(a2, lng, radius, pB);
      positions.push(pA.x, pA.y, pA.z, pB.x, pB.y, pB.z);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return geo;
}

const _tmpVec = new THREE.Vector3();
const _upVec = new THREE.Vector3(0, 1, 0);
const _targetCamDir = new THREE.Vector3();
const _curCamDir = new THREE.Vector3();
const _dummyObj = new THREE.Object3D();
const _dotFlatQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
const _surfaceQuat = new THREE.Quaternion();
const _tempColor = new THREE.Color();

export function InteractiveGlobe({
  selectedLocation,
  snapshot,
  hotspots = [],
  onSelectLocation,
  onDetectGps,
  isLocating,
  lang,
}: InteractiveGlobeProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [prefersReducedMotion] = useState(() =>
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
  const [autoSpin, setAutoSpin] = useState(() => !prefersReducedMotion);
  const [showClouds, setShowClouds] = useState(true);
  const [showWindParticles, setShowWindParticles] = useState(true);
  const [showPollutionHaze, setShowPollutionHaze] = useState(true);
  const [showFiresOnGlobe, setShowFiresOnGlobe] = useState(true);
  const [showGrid, setShowGrid] = useState(false);
  const [utcSunMode, setUtcSunMode] = useState(false);
  const [hudCollapsed, setHudCollapsed] = useState(false);
  const [hoverCityName, setHoverCityName] = useState<string | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);

  const [pollutantLayer, setPollutantLayer] = useState<GlobePollutantLayer>('usAqi');
  const [cityReadings, setCityReadings] = useState<Record<string, LiveCityAqiEntry>>({});
  const [timeSliderIndex, setTimeSliderIndex] = useState<number | null>(null);

  // City-to-City comparison on the globe
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareSearch, setCompareSearch] = useState('');
  const [compareCity, setCompareCity] = useState<IndianLocation | null>(null);
  const [compareReading, setCompareReading] = useState<LiveCityAqiEntry | null>(null);

  // Short AI environmental explanation for selected city
  const [aiSummary, setAiSummary] = useState<string>('');
  const [aiSummaryMode, setAiSummaryMode] = useState<'ai' | 'fallback'>('fallback');
  const [aiLoading, setAiLoading] = useState(false);

  const selectedRef = useRef(selectedLocation);
  const prevCoordsRef = useRef<{ lat: number; lng: number } | null>(null);
  selectedRef.current = selectedLocation;

  const onSelectRef = useRef(onSelectLocation);
  onSelectRef.current = onSelectLocation;

  const autoSpinRef = useRef(autoSpin);
  autoSpinRef.current = autoSpin;

  const windParamsRef = useRef<{ dirDeg: number; speedKmh: number; visible: boolean }>({
    dirDeg: snapshot?.weather.windDirectionDeg ?? 285,
    speedKmh: snapshot?.weather.windSpeedKmh ?? 12,
    visible: showWindParticles,
  });

  // Timeline series combining past24 + hourly48
  const timelinePoints = useMemo<HourlyForecastPoint[]>(() => {
    if (!snapshot) return [];
    const past = snapshot.past24 ?? [];
    const future = snapshot.hourly48 ?? snapshot.hourly24 ?? [];
    return [...past, ...future];
  }, [snapshot]);

  const currentIdxInTimeline = snapshot?.past24?.length ?? 0;

  // Reset time slider cleanly when city changes
  useEffect(() => {
    setTimeSliderIndex(null);
  }, [selectedLocation.id]);

  const activeTimePoint = useMemo<HourlyForecastPoint | null>(() => {
    if (timeSliderIndex === null || timelinePoints.length === 0) return null;
    return timelinePoints[Math.min(timelinePoints.length - 1, Math.max(0, timeSliderIndex))] ?? null;
  }, [timeSliderIndex, timelinePoints]);

  const displayedAqi = activeTimePoint ? activeTimePoint.usAqi : snapshot?.current.usAqi ?? null;
  const displayedPm25 = activeTimePoint ? activeTimePoint.pm25 : snapshot?.current.pm25 ?? null;
  const displayedPm10 = activeTimePoint ? activeTimePoint.pm10 : snapshot?.current.pm10 ?? null;
  const displayedWindSpeed = activeTimePoint
    ? activeTimePoint.windSpeedKmh
    : snapshot?.weather.windSpeedKmh ?? null;
  const displayedWindDir = activeTimePoint
    ? activeTimePoint.windDirectionDeg ?? snapshot?.weather.windDirectionDeg ?? null
    : snapshot?.weather.windDirectionDeg ?? null;

  windParamsRef.current = {
    dirDeg: displayedWindDir ?? 285,
    speedKmh: displayedWindSpeed ?? 12,
    visible: showWindParticles,
  };

  // Batch fetch live global hub AQI so all globe markers are color-coded in real time
  useEffect(() => {
    const controller = new AbortController();
    const priorityCities = ALL_MONITORED_CITIES.filter((c) => PRIORITY_HUB_IDS.has(c.id));
    void fetchBatchCitiesLiveAqi(priorityCities, { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted) {
          setCityReadings((prev) => ({ ...prev, ...res }));
        }
      })
      .catch(() => {
        // Ignore silent hub hydrate errors
      });
    return () => controller.abort();
  }, []);

  // Fetch live AQI for comparison city if picked
  useEffect(() => {
    if (!compareCity) {
      setCompareReading(null);
      return;
    }
    const existing = cityReadings[compareCity.id];
    if (existing) {
      setCompareReading(existing);
      return;
    }
    const controller = new AbortController();
    void fetchBatchCitiesLiveAqi([compareCity], { signal: controller.signal })
      .then((res) => {
        if (!controller.signal.aborted && res[compareCity.id]) {
          setCompareReading(res[compareCity.id]);
          setCityReadings((prev) => ({ ...prev, ...res }));
        }
      })
      .catch(() => {
        // Fallback silently
      });
    return () => controller.abort();
  }, [compareCity, cityReadings]);

  // Fetch short AI environmental explanation whenever city snapshot changes
  useEffect(() => {
    if (!snapshot) {
      setAiSummary('');
      return;
    }
    const localSummary = buildShortGlobeSummary(snapshot, lang);
    setAiSummary(localSummary);
    setAiSummaryMode('fallback');
    setAiLoading(true);
    let active = true;
    void fetchGlobeCityExplanation(snapshot, lang)
      .then((res) => {
        if (!active) return;
        setAiSummary(res.summary);
        setAiSummaryMode(res.mode);
      })
      .catch(() => {
        // Keep deterministic summary
      })
      .finally(() => {
        if (active) setAiLoading(false);
      });
    return () => {
      active = false;
    };
  }, [snapshot?.location.id, snapshot?.observationTimestampIso, lang]);

  // Imperative Three.js refs
  const focusLocationTriggerRef = useRef<(() => void) | null>(null);
  const flyToCoordsTriggerRef = useRef<((lat: number, lng: number, dist: number) => void) | null>(null);
  const zoomTriggerRef = useRef<((factor: number) => void) | null>(null);
  const cloudToggleTriggerRef = useRef<((visible: boolean) => void) | null>(null);
  const hazeToggleTriggerRef = useRef<((visible: boolean, usAqi: number) => void) | null>(null);
  const gridToggleTriggerRef = useRef<((visible: boolean) => void) | null>(null);
  const lightingToggleTriggerRef = useRef<((useUtcSun: boolean) => void) | null>(null);
  const beaconColorTriggerRef = useRef<((hex: string) => void) | null>(null);
  const markerLayerUpdateRef = useRef<
    ((readings: Record<string, LiveCityAqiEntry>, layer: GlobePollutantLayer) => void) | null
  >(null);
  const hotspotsUpdateRef = useRef<((items: FireHotspot[], visible: boolean) => void) | null>(null);
  const compareArcTriggerRef = useRef<
    ((fromLat: number, fromLng: number, toLat: number, toLng: number) => void) | null
  >(null);
  const clearCompareArcRef = useRef<(() => void) | null>(null);
  const requestRenderRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (autoSpin || showWindParticles) {
      requestRenderRef.current?.();
    }
  }, [autoSpin, showWindParticles]);

  useEffect(() => {
    focusLocationTriggerRef.current?.();
  }, [selectedLocation.latitude, selectedLocation.longitude]);

  useEffect(() => {
    cloudToggleTriggerRef.current?.(showClouds);
  }, [showClouds]);

  useEffect(() => {
    hazeToggleTriggerRef.current?.(showPollutionHaze, displayedAqi ?? 55);
  }, [showPollutionHaze, displayedAqi]);

  useEffect(() => {
    gridToggleTriggerRef.current?.(showGrid);
  }, [showGrid]);

  useEffect(() => {
    lightingToggleTriggerRef.current?.(utcSunMode);
  }, [utcSunMode]);

  useEffect(() => {
    const aqiVal = displayedAqi ?? 60;
    const band = getCpcbBandByIndex(aqiVal);
    const accentHex = CPCB_CATEGORY_STYLES[band.key]?.accentHex ?? '#38BDF8';
    beaconColorTriggerRef.current?.(accentHex);
  }, [displayedAqi, selectedLocation.id]);

  useEffect(() => {
    markerLayerUpdateRef.current?.(cityReadings, pollutantLayer);
  }, [cityReadings, pollutantLayer]);

  useEffect(() => {
    hotspotsUpdateRef.current?.(hotspots, showFiresOnGlobe);
  }, [hotspots, showFiresOnGlobe]);

  useEffect(() => {
    if (compareCity) {
      compareArcTriggerRef.current?.(
        selectedLocation.latitude,
        selectedLocation.longitude,
        compareCity.latitude,
        compareCity.longitude
      );
    } else {
      clearCompareArcRef.current?.();
    }
  }, [compareCity, selectedLocation.latitude, selectedLocation.longitude]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    let isSoftwareGl = false;

    try {
      const probe = document.createElement('canvas').getContext('webgl2');
      const fallbackGl = probe ?? document.createElement('canvas').getContext('webgl');
      if (!fallbackGl) {
        setWebglUnavailable(true);
        return;
      }
      if (probe) {
        const ext = probe.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
        const gpu = String(probe.getParameter(param));
        probe.getExtension('WEBGL_lose_context')?.loseContext();
        isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } else {
        isSoftwareGl = true;
      }

      const width = Math.max(280, container.clientWidth || 720);
      const height = Math.max(280, container.clientHeight || 460);

      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.18;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.shadowMap.enabled = !isSoftwareGl;
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.domElement.style.touchAction = 'none';
      container.appendChild(renderer.domElement);
    } catch {
      setWebglUnavailable(true);
      return;
    }

    const width = Math.max(280, container.clientWidth || 720);
    const height = Math.max(280, container.clientHeight || 460);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#030712');

    const camera = new THREE.PerspectiveCamera(33, width / height, 0.1, 70);
    latLngToVector3(selectedRef.current.latitude, selectedRef.current.longitude, 2.65, camera.position);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    scene.environmentIntensity = 0.28;
    pmremGenerator.dispose();

    const sunDir = computeUtcSunDirection(new Date());
    const orbitalSunDir = camera.position
      .clone()
      .normalize()
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.55)
      .add(new THREE.Vector3(0, 0.28, 0))
      .normalize();

    const hemiLight = new THREE.HemisphereLight('#bae6fd', '#081226', 1.05);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#fff8ef', 2.45);
    keyLight.position.copy(orbitalSunDir).multiplyScalar(8);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight('#38bdf8', 0.45);
    rimLight.position.copy(orbitalSunDir).multiplyScalar(-5).add(new THREE.Vector3(0, 1.8, 0));
    scene.add(rimLight);

    const globeGroup = new THREE.Group();
    scene.add(globeGroup);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const {
      colorMap,
      normalMap,
      bumpMap,
      roughnessMap,
      nightLightsMap,
      cloudMap,
      starSpriteMap,
    } = createRealisticEarthTextures(maxAniso);

    const earthGeo = new THREE.SphereGeometry(GLOBE_RADIUS, 128, 84);
    const earthUniforms = {
      uSunDirection: { value: orbitalSunDir.clone() },
      uDayNightMix: { value: 0.22 },
    };

    const earthMat = new THREE.MeshPhysicalMaterial({
      map: colorMap,
      normalMap,
      normalScale: new THREE.Vector2(1.65, 1.65),
      bumpMap,
      bumpScale: 0.024,
      roughnessMap,
      roughness: 1.0,
      metalness: 0.02,
      clearcoat: 0.14,
      clearcoatRoughness: 0.28,
      emissive: new THREE.Color('#ffcb75'),
      emissiveMap: nightLightsMap,
      emissiveIntensity: 0.45,
    });

    earthMat.onBeforeCompile = (shader) => {
      shader.uniforms.uSunDirection = earthUniforms.uSunDirection;
      shader.uniforms.uDayNightMix = earthUniforms.uDayNightMix;
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
           varying vec3 vGlobeWorldNormal;
           varying vec3 vGlobeWorldPos;`
        )
        .replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
           vGlobeWorldNormal = normalize(mat3(modelMatrix) * objectNormal);`
        )
        .replace(
          '#include <worldpos_vertex>',
          `#include <worldpos_vertex>
           vGlobeWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
           uniform vec3 uSunDirection;
           uniform float uDayNightMix;
           varying vec3 vGlobeWorldNormal;
           varying vec3 vGlobeWorldPos;`
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
           vec3 globeN = normalize(vGlobeWorldNormal);
           vec3 globeV = normalize(cameraPosition - vGlobeWorldPos);
           float sunDot = dot(globeN, normalize(uSunDirection));
           float viewRim = pow(1.0 - clamp(dot(globeN, globeV), 0.0, 1.0), 4.6);
           float dayFactor = smoothstep(-0.25, 0.35, sunDot);
           vec3 rayleighHaze = vec3(0.32, 0.65, 0.99);
           diffuseColor.rgb = mix(diffuseColor.rgb, rayleighHaze, viewRim * (0.12 + 0.26 * dayFactor));
           float twilight = exp(-pow(sunDot / 0.14, 2.0)) * uDayNightMix;
           diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.96, 0.50, 0.24), twilight * 0.22);`
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
           float nightDot = dot(normalize(vGlobeWorldNormal), normalize(uSunDirection));
           float nightMask = mix(0.18, smoothstep(0.10, -0.22, nightDot), uDayNightMix);
           totalEmissiveRadiance *= nightMask;
           float darkSide = smoothstep(0.06, -0.45, nightDot) * uDayNightMix;
           totalEmissiveRadiance += diffuseColor.rgb * vec3(0.06, 0.11, 0.20) * darkSide;`
        );
    };

    const earthMesh = new THREE.Mesh(earthGeo, earthMat);
    earthMesh.layers.enable(1);
    globeGroup.add(earthMesh);

    // Cloud shadow & tropospheric cloud deck
    const cloudShadowGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.0045, 72, 54);
    const cloudShadowMat = new THREE.MeshBasicMaterial({
      map: cloudMap,
      color: new THREE.Color('#020617'),
      transparent: true,
      opacity: 0.14,
      depthWrite: false,
    });
    const cloudShadowMesh = new THREE.Mesh(cloudShadowGeo, cloudShadowMat);
    cloudShadowMesh.rotation.y = -0.012;
    cloudShadowMesh.renderOrder = 1;
    globeGroup.add(cloudShadowMesh);

    const cloudGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.012, 88, 64);
    const cloudMat = new THREE.MeshStandardMaterial({
      map: cloudMap,
      transparent: true,
      opacity: 0.4,
      roughness: 0.92,
      metalness: 0.0,
      depthWrite: false,
    });
    const cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    cloudMesh.renderOrder = 2;
    globeGroup.add(cloudMesh);

    // Atmospheric Pollution Intensity Layer (localized tint shell around Earth responsive to active AQI)
    const pollutionShellGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.022, 64, 48);
    const pollutionShellMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color('#f59e0b'),
      transparent: true,
      opacity: 0.05,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pollutionShellMesh = new THREE.Mesh(pollutionShellGeo, pollutionShellMat);
    pollutionShellMesh.renderOrder = 2;
    globeGroup.add(pollutionShellMesh);

    // Animated Wind-Direction Particle Streamlines on Sphere
    const windCount = isSoftwareGl ? 160 : 400;
    const windLats = new Float32Array(windCount);
    const windLngs = new Float32Array(windCount);
    const windPos = new Float32Array(windCount * 3);
    for (let i = 0; i < windCount; i += 1) {
      windLats[i] = -68 + ((i * 37.1) % 136);
      windLngs[i] = -180 + ((i * 73.7) % 360);
      latLngToVector3(windLats[i], windLngs[i], GLOBE_RADIUS * 1.026, _tmpVec);
      windPos[i * 3] = _tmpVec.x;
      windPos[i * 3 + 1] = _tmpVec.y;
      windPos[i * 3 + 2] = _tmpVec.z;
    }
    const windGeo = new THREE.BufferGeometry();
    const windPosAttr = new THREE.BufferAttribute(windPos, 3);
    windGeo.setAttribute('position', windPosAttr);
    const windMat = new THREE.PointsMaterial({
      size: 0.022,
      map: starSpriteMap,
      color: '#7dd3fc',
      transparent: true,
      opacity: 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const windPoints = new THREE.Points(windGeo, windMat);
    windPoints.renderOrder = 4;
    globeGroup.add(windPoints);

    // 15° Cartographic Graticule
    const graticuleGeo = buildCartographicGraticule(GLOBE_RADIUS * 1.0025);
    const graticuleMat = new THREE.LineBasicMaterial({
      color: '#38BDF8',
      transparent: true,
      opacity: 0.11,
      depthWrite: false,
    });
    const graticuleLines = new THREE.LineSegments(graticuleGeo, graticuleMat);
    graticuleLines.visible = false;
    graticuleLines.renderOrder = 2;
    globeGroup.add(graticuleLines);

    // Airglow & Rayleigh Atmosphere
    const airglowGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.032, 64, 48);
    const airglowMat = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: { uSunDirection: { value: sunDir.clone() } },
      vertexShader: `
        varying vec3 vWNorm;
        varying vec3 vVDir;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWNorm = normalize(mat3(modelMatrix) * normal);
          vVDir = normalize(cameraPosition - wp.xyz);
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDirection;
        varying vec3 vWNorm;
        varying vec3 vVDir;
        void main() {
          float rim = pow(clamp(0.56 - dot(normalize(vWNorm), normalize(vVDir)), 0.0, 1.0), 4.0);
          float nightSide = smoothstep(0.08, -0.38, dot(normalize(vWNorm), normalize(uSunDirection)));
          gl_FragColor = vec4(0.18, 0.78, 0.62, rim * nightSide * 0.24);
        }
      `,
    });
    const airglowMesh = new THREE.Mesh(airglowGeo, airglowMat);
    globeGroup.add(airglowMesh);

    const atmoGeo = new THREE.SphereGeometry(GLOBE_RADIUS * 1.068, 72, 54);
    const atmoMat = new THREE.ShaderMaterial({
      transparent: true,
      side: THREE.BackSide,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      uniforms: {
        uSunDirection: { value: sunDir.clone() },
        uDayGlow: { value: new THREE.Color('#60a5fa') },
        uHorizonGlow: { value: new THREE.Color('#1d4ed8') },
        uSunsetGlow: { value: new THREE.Color('#f59e0b') },
      },
      vertexShader: `
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vWorldNormal = normalize(mat3(modelMatrix) * normal);
          vViewDir = normalize(cameraPosition - worldPos.xyz);
          gl_Position = projectionMatrix * viewMatrix * worldPos;
        }
      `,
      fragmentShader: `
        uniform vec3 uSunDirection;
        uniform vec3 uDayGlow;
        uniform vec3 uHorizonGlow;
        uniform vec3 uSunsetGlow;
        varying vec3 vWorldNormal;
        varying vec3 vViewDir;
        void main() {
          vec3 N = normalize(vWorldNormal);
          vec3 V = normalize(vViewDir);
          float fresnel = pow(clamp(0.58 - dot(N, V), 0.0, 1.0), 3.4);
          float sunDot = dot(N, normalize(uSunDirection));
          float sunSide = smoothstep(-0.32, 0.78, sunDot);
          float terminatorBand = exp(-pow(sunDot / 0.18, 2.0));
          vec3 col = mix(uHorizonGlow, uDayGlow, sunSide);
          col = mix(col, uSunsetGlow, terminatorBand * 0.30);
          float alpha = fresnel * (0.20 + 0.74 * sunSide);
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });
    const atmoMesh = new THREE.Mesh(atmoGeo, atmoMat);
    globeGroup.add(atmoMesh);

    // Starfield
    const starCount = 1900;
    const starPositions = new Float32Array(starCount * 3);
    const starColors = new Float32Array(starCount * 3);
    const galTilt = new THREE.Euler(1.08, 0.42, 0.25);
    const starVec = new THREE.Vector3();
    for (let i = 0; i < starCount; i += 1) {
      const r = 13.5 + ((i * 73) % 21) * 0.9;
      if (i < 750) {
        const angle = ((i * 137.508) % 360) * (Math.PI / 180);
        const spreadLat = ((((i * 31) % 100) / 100) - 0.5) * 0.34;
        starVec.set(r * Math.cos(spreadLat) * Math.cos(angle), r * Math.sin(spreadLat), r * Math.cos(spreadLat) * Math.sin(angle));
        starVec.applyEuler(galTilt);
      } else {
        const theta = ((i * 137.508) % 360) * (Math.PI / 180);
        const phi = Math.acos(1 - (2 * (i + 0.5)) / starCount);
        starVec.set(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta));
      }
      starPositions[i * 3] = starVec.x;
      starPositions[i * 3 + 1] = starVec.y;
      starPositions[i * 3 + 2] = starVec.z;
      const brightness = 0.42 + ((i * 19) % 52) / 100;
      starColors[i * 3] = 0.85 * brightness;
      starColors[i * 3 + 1] = 0.92 * brightness;
      starColors[i * 3 + 2] = 1.0 * brightness;
    }
    const starPointsGeo = new THREE.BufferGeometry();
    starPointsGeo.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
    starPointsGeo.setAttribute('color', new THREE.BufferAttribute(starColors, 3));
    const starPointsMat = new THREE.PointsMaterial({
      size: 0.13,
      map: starSpriteMap,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      sizeAttenuation: true,
    });
    const starField = new THREE.Points(starPointsGeo, starPointsMat);
    scene.add(starField);

    // City Telemetry Nodes (color-coded dynamically per AQI/pollutant layer)
    const cityCount = ALL_MONITORED_CITIES.length;
    const nodeRingGeo = new THREE.RingGeometry(0.0056, 0.0102, 16);
    const nodeCoreGeo = new THREE.CircleGeometry(0.0042, 12);
    const nodeRingMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    const nodeCoreMat = new THREE.MeshBasicMaterial({
      color: '#ffffff',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.96,
    });

    const cityRingsInst = new THREE.InstancedMesh(nodeRingGeo, nodeRingMat, cityCount);
    const cityCoresInst = new THREE.InstancedMesh(nodeCoreGeo, nodeCoreMat, cityCount);
    cityRingsInst.renderOrder = 4;
    cityCoresInst.renderOrder = 5;

    const clickableProxies: THREE.Mesh[] = [];
    const proxyGeo = new THREE.SphereGeometry(0.026, 8, 8);
    const proxyMat = new THREE.MeshBasicMaterial({ visible: false });

    ALL_MONITORED_CITIES.forEach((city, idx) => {
      latLngToVector3(city.latitude, city.longitude, GLOBE_RADIUS + 0.0028, _tmpVec);
      const normalDir = _tmpVec.clone().normalize();
      _surfaceQuat.setFromUnitVectors(_upVec, normalDir).multiply(_dotFlatQuat);
      _dummyObj.position.copy(_tmpVec);
      _dummyObj.quaternion.copy(_surfaceQuat);
      _dummyObj.scale.setScalar(1);
      _dummyObj.updateMatrix();
      cityRingsInst.setMatrixAt(idx, _dummyObj.matrix);
      cityCoresInst.setMatrixAt(idx, _dummyObj.matrix);

      _tempColor.set(city.countryGroup === 'India' ? '#fbbf24' : '#38bdf8');
      cityRingsInst.setColorAt(idx, _tempColor);
      cityCoresInst.setColorAt(idx, _tempColor);

      const hitProxy = new THREE.Mesh(proxyGeo, proxyMat);
      hitProxy.position.copy(_tmpVec);
      hitProxy.layers.set(1);
      hitProxy.userData = { city };
      clickableProxies.push(hitProxy);
      globeGroup.add(hitProxy);
    });
    cityRingsInst.instanceMatrix.needsUpdate = true;
    cityCoresInst.instanceMatrix.needsUpdate = true;
    if (cityRingsInst.instanceColor) cityRingsInst.instanceColor.needsUpdate = true;
    if (cityCoresInst.instanceColor) cityCoresInst.instanceColor.needsUpdate = true;
    cityRingsInst.computeBoundingSphere();
    cityCoresInst.computeBoundingSphere();
    globeGroup.add(cityRingsInst, cityCoresInst);

    // Fire Hotspot Markers Group (NASA EONET / FIRMS)
    const maxFires = 60;
    const fireGeo = new THREE.CircleGeometry(0.0075, 12);
    const fireMat = new THREE.MeshBasicMaterial({
      color: '#ff4d4d',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const fireInst = new THREE.InstancedMesh(fireGeo, fireMat, maxFires);
    fireInst.count = 0;
    fireInst.renderOrder = 6;
    globeGroup.add(fireInst);

    // Active Selected Target Reticle
    const activeGroup = new THREE.Group();
    const activeOuterRingGeo = new THREE.RingGeometry(0.02, 0.027, 28);
    const activeOuterRingMat = new THREE.MeshBasicMaterial({
      color: '#38BDF8',
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    const activeOuterRing = new THREE.Mesh(activeOuterRingGeo, activeOuterRingMat);
    activeOuterRing.rotation.x = -Math.PI / 2;
    activeOuterRing.position.y = 0.0022;

    const activeInnerDiscGeo = new THREE.CircleGeometry(0.0075, 16);
    const activeInnerDiscMat = new THREE.MeshBasicMaterial({ color: '#5DCAA5', side: THREE.DoubleSide });
    const activeInnerDisc = new THREE.Mesh(activeInnerDiscGeo, activeInnerDiscMat);
    activeInnerDisc.rotation.x = -Math.PI / 2;
    activeInnerDisc.position.y = 0.0026;

    const activeBeamGeo = new THREE.CylinderGeometry(0.0014, 0.0014, 0.052, 8);
    const activeBeamMat = new THREE.MeshBasicMaterial({ color: '#E6EDF7', transparent: true, opacity: 0.85 });
    const activeBeam = new THREE.Mesh(activeBeamGeo, activeBeamMat);
    activeBeam.position.y = 0.028;

    const activeBeaconGeo = new THREE.OctahedronGeometry(0.0095, 0);
    const activeBeaconMat = new THREE.MeshStandardMaterial({
      color: '#38BDF8',
      emissive: '#1D9E75',
      emissiveIntensity: 0.95,
      roughness: 0.2,
      metalness: 0.4,
    });
    const activeBeacon = new THREE.Mesh(activeBeaconGeo, activeBeaconMat);
    activeBeacon.position.y = 0.058;

    activeGroup.add(activeOuterRing, activeInnerDisc, activeBeam, activeBeacon);

    function placeOnSphere(obj: THREE.Object3D, lat: number, lng: number, radiusOffset = 0) {
      latLngToVector3(lat, lng, GLOBE_RADIUS + radiusOffset, obj.position);
      _tmpVec.copy(obj.position).normalize();
      obj.quaternion.setFromUnitVectors(_upVec, _tmpVec);
    }

    placeOnSphere(activeGroup, selectedRef.current.latitude, selectedRef.current.longitude, 0.0028);
    prevCoordsRef.current = { lat: selectedRef.current.latitude, lng: selectedRef.current.longitude };
    globeGroup.add(activeGroup);

    // Geodesic flight arc + Comparison arc
    let flightArcGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const flightArcMat = new THREE.LineBasicMaterial({ color: '#38BDF8', transparent: true, opacity: 0.72 });
    const flightArcLine = new THREE.Line(flightArcGeo, flightArcMat);
    flightArcLine.visible = false;
    globeGroup.add(flightArcLine);

    let compareArcGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]);
    const compareArcMat = new THREE.LineBasicMaterial({ color: '#fbbf24', transparent: true, opacity: 0.92 });
    const compareArcLine = new THREE.Line(compareArcGeo, compareArcMat);
    compareArcLine.visible = false;
    globeGroup.add(compareArcLine);

    const buildArcPoints = (fromLat: number, fromLng: number, toLat: number, toLng: number) => {
      const startVec = latLngToVector3(fromLat, fromLng, GLOBE_RADIUS + 0.006, new THREE.Vector3());
      const endVec = latLngToVector3(toLat, toLng, GLOBE_RADIUS + 0.006, new THREE.Vector3());
      const chordDist = startVec.distanceTo(endVec);
      if (chordDist < 0.04) return null;
      const arcApex = 1.0 + Math.min(0.36, chordDist * 0.2);
      const pts: THREE.Vector3[] = [];
      const steps = 56;
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const p = new THREE.Vector3().lerpVectors(startVec, endVec, t).normalize();
        const lift = Math.sin(Math.PI * t) * (arcApex - 1.0);
        p.multiplyScalar(GLOBE_RADIUS + 0.006 + lift);
        pts.push(p);
      }
      return pts;
    };

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enablePan = false;
    controls.enableZoom = true;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.055;
    controls.minDistance = 1.28;
    controls.maxDistance = 4.8;
    controls.rotateSpeed = 0.68;
    controls.zoomSpeed = 0.82;

    let transitionActive = false;
    let targetDist = 2.72;

    const startFocusOnSelected = () => {
      const curLat = selectedRef.current.latitude;
      const curLng = selectedRef.current.longitude;
      if (prevCoordsRef.current) {
        const pts = buildArcPoints(prevCoordsRef.current.lat, prevCoordsRef.current.lng, curLat, curLng);
        if (pts) {
          flightArcGeo.dispose();
          flightArcGeo = new THREE.BufferGeometry().setFromPoints(pts);
          flightArcLine.geometry = flightArcGeo;
          flightArcLine.visible = true;
        } else {
          flightArcLine.visible = false;
        }
      }
      prevCoordsRef.current = { lat: curLat, lng: curLng };

      placeOnSphere(activeGroup, curLat, curLng, 0.0028);
      latLngToVector3(curLat, curLng, 1, _targetCamDir).normalize();
      targetDist = Math.min(2.72, Math.max(1.75, camera.position.length()));
      transitionActive = true;
      requestRender();
    };

    const updateCityMarkerColors = (readings: Record<string, LiveCityAqiEntry>, layer: GlobePollutantLayer) => {
      ALL_MONITORED_CITIES.forEach((city, idx) => {
        const entry = readings[city.id];
        const val = extractLayerValue(entry, layer);
        const hex = entry
          ? pollutantColorHex(layer, val)
          : city.countryGroup === 'India'
          ? '#fbbf24'
          : '#38bdf8';
        _tempColor.set(hex);
        cityRingsInst.setColorAt(idx, _tempColor);
        cityCoresInst.setColorAt(idx, _tempColor);
      });
      if (cityRingsInst.instanceColor) cityRingsInst.instanceColor.needsUpdate = true;
      if (cityCoresInst.instanceColor) cityCoresInst.instanceColor.needsUpdate = true;
      requestRender();
    };

    const updateFireHotspots = (items: FireHotspot[], visible: boolean) => {
      fireInst.visible = visible;
      const count = visible ? Math.min(maxFires, items.length) : 0;
      fireInst.count = count;
      for (let i = 0; i < count; i += 1) {
        const h = items[i];
        latLngToVector3(h.latitude, h.longitude, GLOBE_RADIUS + 0.0045, _tmpVec);
        const normalDir = _tmpVec.clone().normalize();
        _surfaceQuat.setFromUnitVectors(_upVec, normalDir).multiply(_dotFlatQuat);
        _dummyObj.position.copy(_tmpVec);
        _dummyObj.quaternion.copy(_surfaceQuat);
        _dummyObj.scale.setScalar(h.upwindRisk === 'upwind' ? 1.45 : 1.0);
        _dummyObj.updateMatrix();
        fireInst.setMatrixAt(i, _dummyObj.matrix);
      }
      fireInst.instanceMatrix.needsUpdate = true;
      requestRender();
    };

    focusLocationTriggerRef.current = startFocusOnSelected;
    flyToCoordsTriggerRef.current = (lat, lng, dist) => {
      latLngToVector3(lat, lng, 1, _targetCamDir).normalize();
      targetDist = dist;
      transitionActive = true;
      requestRender();
    };
    zoomTriggerRef.current = (factor) => {
      _targetCamDir.copy(camera.position).normalize();
      targetDist = Math.max(1.28, Math.min(4.6, camera.position.length() * factor));
      transitionActive = true;
      requestRender();
    };
    cloudToggleTriggerRef.current = (visible) => {
      cloudMesh.visible = visible;
      cloudShadowMesh.visible = visible;
      requestRender();
    };
    hazeToggleTriggerRef.current = (visible, usAqi) => {
      pollutionShellMesh.visible = visible;
      const opacity = Math.min(0.24, Math.max(0.03, (usAqi / 350) * 0.22));
      pollutionShellMat.opacity = opacity;
      pollutionShellMat.color.set(
        usAqi <= 50 ? '#34d399' : usAqi <= 100 ? '#38bdf8' : usAqi <= 200 ? '#f59e0b' : '#f43f5e'
      );
      requestRender();
    };
    gridToggleTriggerRef.current = (visible) => {
      graticuleLines.visible = visible;
      requestRender();
    };
    lightingToggleTriggerRef.current = (useUtcSun) => {
      if (useUtcSun) {
        hemiLight.intensity = 0.52;
        keyLight.intensity = 2.85;
        keyLight.position.copy(sunDir).multiplyScalar(8);
        rimLight.position.copy(sunDir).multiplyScalar(-5).add(new THREE.Vector3(0, 1.8, 0));
        earthUniforms.uSunDirection.value.copy(sunDir);
        earthUniforms.uDayNightMix.value = 1.0;
        atmoMat.uniforms.uSunDirection.value.copy(sunDir);
        airglowMat.uniforms.uSunDirection.value.copy(sunDir);
        earthMat.emissiveIntensity = 1.5;
      } else {
        const curCamSun = camera.position
          .clone()
          .normalize()
          .applyAxisAngle(new THREE.Vector3(0, 1, 0), 0.52)
          .add(new THREE.Vector3(0, 0.25, 0))
          .normalize();
        hemiLight.intensity = 1.05;
        keyLight.intensity = 2.45;
        keyLight.position.copy(curCamSun).multiplyScalar(8);
        rimLight.position.copy(curCamSun).multiplyScalar(-5).add(new THREE.Vector3(0, 1.8, 0));
        earthUniforms.uSunDirection.value.copy(curCamSun);
        earthUniforms.uDayNightMix.value = 0.22;
        atmoMat.uniforms.uSunDirection.value.copy(curCamSun);
        airglowMat.uniforms.uSunDirection.value.copy(curCamSun);
        earthMat.emissiveIntensity = 0.45;
      }
      requestRender();
    };
    beaconColorTriggerRef.current = (hex) => {
      activeOuterRingMat.color.set(hex);
      activeBeaconMat.color.set(hex);
      activeBeaconMat.emissive.set(hex);
      requestRender();
    };
    markerLayerUpdateRef.current = updateCityMarkerColors;
    hotspotsUpdateRef.current = updateFireHotspots;
    compareArcTriggerRef.current = (fLat, fLng, tLat, tLng) => {
      const pts = buildArcPoints(fLat, fLng, tLat, tLng);
      if (!pts) {
        compareArcLine.visible = false;
        return;
      }
      compareArcGeo.dispose();
      compareArcGeo = new THREE.BufferGeometry().setFromPoints(pts);
      compareArcLine.geometry = compareArcGeo;
      compareArcLine.visible = true;
      requestRender();
    };
    clearCompareArcRef.current = () => {
      compareArcLine.visible = false;
      requestRender();
    };
    requestRenderRef.current = requestRender;

    controls.addEventListener('start', () => {
      transitionActive = false;
    });

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();
    let pointerDownPos = { x: 0, y: 0 };
    let lastHoverCheck = 0;

    const updatePointer = (ev: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const handlePointerDown = (ev: PointerEvent) => {
      pointerDownPos = { x: ev.clientX, y: ev.clientY };
    };

    const handlePointerMove = (ev: PointerEvent) => {
      const now = performance.now();
      if (now - lastHoverCheck < 60) return;
      lastHoverCheck = now;
      updatePointer(ev);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(clickableProxies, false);
      if (hits.length > 0) {
        const city = hits[0].object.userData.city as IndianLocation | undefined;
        renderer.domElement.style.cursor = 'pointer';
        setHoverCityName(city ? `${city.name}, ${city.state}` : null);
      } else {
        renderer.domElement.style.cursor = 'grab';
        setHoverCityName(null);
      }
    };

    const handlePointerUp = (ev: PointerEvent) => {
      const dist = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
      if (dist > 6) return;
      updatePointer(ev);
      raycaster.setFromCamera(pointer, camera);
      const pinHits = raycaster.intersectObjects(clickableProxies, false);
      if (pinHits.length > 0) {
        const city = pinHits[0].object.userData.city as IndianLocation | undefined;
        if (city) {
          onSelectRef.current(city);
          return;
        }
      }
      const earthHits = raycaster.intersectObject(earthMesh, false);
      if (earthHits.length > 0) {
        const { lat, lng } = vector3ToLatLng(earthHits[0].point);
        const ns = lat >= 0 ? 'N' : 'S';
        const ew = lng >= 0 ? 'E' : 'W';
        onSelectRef.current({
          id: `globe-${lat}-${lng}`,
          name: `Globe Pin (${Math.abs(lat).toFixed(1)}°${ns}, ${Math.abs(lng).toFixed(1)}°${ew})`,
          state: `${Math.abs(lat).toFixed(2)}°${ns}, ${Math.abs(lng).toFixed(2)}°${ew}`,
          latitude: Math.max(-85, Math.min(85, lat)),
          longitude: lng,
        });
      }
    };

    const handlePointerLeave = () => setHoverCityName(null);
    const handleContextLost = (ev: Event) => {
      ev.preventDefault();
      disposed = true;
      setWebglUnavailable(true);
    };

    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.addEventListener('pointerdown', handlePointerDown);
    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerup', handlePointerUp);
    renderer.domElement.addEventListener('pointerleave', handlePointerLeave);
    renderer.domElement.addEventListener('pointercancel', handlePointerLeave);
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    let rafId = 0;
    let timeoutId = 0;
    let disposed = false;
    let renderBusy = false;
    let renderDirty = false;
    const clock = new THREE.Clock();

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      if (!sync) {
        timeoutId = window.setTimeout(cb, 80);
        return;
      }
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          timeoutId = window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          timeoutId = window.setTimeout(cb, 80);
        }
      };
      timeoutId = window.setTimeout(poll, 5);
    }

    function requestRender() {
      if (disposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      rafId = requestAnimationFrame(() => {
        if (disposed) return;
        renderDirty = false;
        const delta = Math.min(0.1, clock.getDelta());

        const { dirDeg, speedKmh, visible: windVis } = windParamsRef.current;
        windPoints.visible = windVis;
        if (windVis && !prefersReducedMotion) {
          // Zero-allocation wind particle advection on spherical tangent
          const rad = ((dirDeg + 180) * Math.PI) / 180;
          const baseSpeed = Math.max(4, Math.min(28, speedKmh)) * 0.45 * delta;
          const dLat = Math.cos(rad) * baseSpeed;
          const dLng = Math.sin(rad) * baseSpeed;
          const arr = windPosAttr.array as Float32Array;
          for (let i = 0; i < windCount; i += 1) {
            let lat = windLats[i] + dLat * (0.7 + (i % 5) * 0.14);
            let lng = windLngs[i] + dLng * (0.7 + (i % 4) * 0.15);
            if (lat > 72) lat = -70;
            if (lat < -72) lat = 70;
            if (lng > 180) lng -= 360;
            if (lng < -180) lng += 360;
            windLats[i] = lat;
            windLngs[i] = lng;
            const phi = (90 - lat) * (Math.PI / 180);
            const theta = (lng + 180) * (Math.PI / 180);
            const r = GLOBE_RADIUS * 1.026;
            arr[i * 3] = -r * Math.sin(phi) * Math.cos(theta);
            arr[i * 3 + 1] = r * Math.cos(phi);
            arr[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
          }
          windPosAttr.needsUpdate = true;
        }

        if (!isSoftwareGl && !prefersReducedMotion) {
          cloudMesh.rotation.y += delta * 0.011;
          cloudShadowMesh.rotation.y = cloudMesh.rotation.y - 0.012;
          activeBeacon.rotation.y += delta * 0.9;
        }

        if (transitionActive) {
          const curLen = camera.position.length();
          _curCamDir.copy(camera.position).normalize();
          const alpha = 1 - Math.exp(-5.2 * delta);
          _curCamDir.lerp(_targetCamDir, alpha).normalize();
          const nextLen = THREE.MathUtils.damp(curLen, targetDist, 5.2, delta);
          camera.position.copy(_curCamDir).multiplyScalar(nextLen);
          if (_curCamDir.distanceTo(_targetCamDir) < 0.008 && Math.abs(nextLen - targetDist) < 0.01) {
            transitionActive = false;
          }
        } else if (autoSpinRef.current && !isSoftwareGl && !prefersReducedMotion) {
          camera.position.applyAxisAngle(_upVec, delta * 0.085);
        }

        controls.update();
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (
            !disposed &&
            (renderDirty ||
              transitionActive ||
              (!isSoftwareGl && !prefersReducedMotion && (autoSpinRef.current || windParamsRef.current.visible)))
          ) {
            requestRender();
          }
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    controls.addEventListener('change', requestRender);

    const handleResize = () => {
      if (!container || disposed) return;
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 460;
      if (w <= 0 || h <= 0) return;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => handleResize()) : null;
    resizeObserver?.observe(container);
    window.addEventListener('resize', handleResize);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      disposed = true;
      requestRenderRef.current = null;
      cancelAnimationFrame(rafId);
      clearTimeout(timeoutId);
      resizeObserver?.disconnect();
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown);
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerup', handlePointerUp);
      renderer.domElement.removeEventListener('pointerleave', handlePointerLeave);
      renderer.domElement.removeEventListener('pointercancel', handlePointerLeave);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      controls.dispose();
      colorMap.dispose();
      normalMap.dispose();
      bumpMap.dispose();
      roughnessMap.dispose();
      nightLightsMap.dispose();
      cloudMap.dispose();
      starSpriteMap.dispose();
      envTex.dispose();
      earthGeo.dispose();
      earthMat.dispose();
      cloudShadowGeo.dispose();
      cloudShadowMat.dispose();
      cloudGeo.dispose();
      cloudMat.dispose();
      pollutionShellGeo.dispose();
      pollutionShellMat.dispose();
      windGeo.dispose();
      windMat.dispose();
      graticuleGeo.dispose();
      graticuleMat.dispose();
      airglowGeo.dispose();
      airglowMat.dispose();
      atmoGeo.dispose();
      atmoMat.dispose();
      starPointsGeo.dispose();
      starPointsMat.dispose();
      nodeRingGeo.dispose();
      nodeCoreGeo.dispose();
      nodeRingMat.dispose();
      nodeCoreMat.dispose();
      fireGeo.dispose();
      fireMat.dispose();
      proxyGeo.dispose();
      proxyMat.dispose();
      activeOuterRingGeo.dispose();
      activeOuterRingMat.dispose();
      activeInnerDiscGeo.dispose();
      activeInnerDiscMat.dispose();
      activeBeamGeo.dispose();
      activeBeamMat.dispose();
      activeBeaconGeo.dispose();
      activeBeaconMat.dispose();
      flightArcGeo.dispose();
      flightArcMat.dispose();
      compareArcGeo.dispose();
      compareArcMat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [prefersReducedMotion]);

  const compareMatches = useMemo(() => {
    const q = compareSearch.trim().toLowerCase();
    if (!q) return [];
    return ALL_MONITORED_CITIES.filter(
      (c) =>
        c.id !== selectedLocation.id &&
        (c.name.toLowerCase().includes(q) || c.state.toLowerCase().includes(q))
    ).slice(0, 6);
  }, [compareSearch, selectedLocation.id]);

  const ns = selectedLocation.latitude >= 0 ? 'N' : 'S';
  const ew = selectedLocation.longitude >= 0 ? 'E' : 'W';
  const band = getCpcbBandByIndex(displayedAqi ?? 50);

  return (
    <div className="space-y-3">
      {/* Multi-Pollutant Layer + Region Fly-To Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[11px] font-semibold text-[#9FB0C7] mr-1">
            {lang === 'hi' ? 'स्तर:' : 'Layer:'}
          </span>
          {POLLUTANT_LAYERS.map((layer) => (
            <button
              key={layer.id}
              type="button"
              onClick={() => setPollutantLayer(layer.id)}
              aria-pressed={pollutantLayer === layer.id}
              className={`min-h-[28px] rounded-md border px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                pollutantLayer === layer.id
                  ? 'border-[#38BDF8] bg-[#38BDF8] text-[#070B12]'
                  : 'border-white/12 bg-[#0C1322] text-[#E6EDF7] hover:border-[#38BDF8]/60'
              }`}
            >
              {layer.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {GLOBE_REGION_TARGETS.map((tgt) => (
            <button
              key={tgt.id}
              type="button"
              onClick={() => {
                setAutoSpin(false);
                flyToCoordsTriggerRef.current?.(tgt.lat, tgt.lng, tgt.dist);
              }}
              className="min-h-[28px] rounded-md border border-white/12 bg-[#0C1322] px-2 py-0.5 text-[11px] font-medium text-[#E6EDF7] hover:border-[#38BDF8] hover:bg-[#182947] whitespace-nowrap"
            >
              {lang === 'hi' ? tgt.labelHi : tgt.labelEn}
            </button>
          ))}
        </div>
      </div>

      {/* 3D WebGL Viewport (or 2D Fallback) */}
      <div className="globe-canvas-stage relative h-[380px] sm:h-[470px] w-full overflow-hidden rounded-2xl border border-white/15 bg-[#02040d]">
        {webglUnavailable ? (
          <div className="flex h-full flex-col justify-between p-4">
            <p className="text-xs font-semibold text-[#38BDF8]">
              WebGL 3D unavailable — 2D coordinate fallback active
            </p>
            <svg viewBox="0 0 360 180" className="my-2 h-full max-h-[290px] w-full rounded-xl border border-white/10 bg-[#070B1A]">
              {ALL_MONITORED_CITIES.filter((c) => PRIORITY_HUB_IDS.has(c.id)).map((city) => {
                const reading = cityReadings[city.id];
                const hex = reading
                  ? pollutantColorHex(pollutantLayer, extractLayerValue(reading, pollutantLayer))
                  : '#38bdf8';
                return (
                  <circle
                    key={city.id}
                    cx={city.longitude + 180}
                    cy={90 - city.latitude}
                    r={city.id === selectedLocation.id ? 4.5 : 2.6}
                    fill={hex}
                    className="cursor-pointer"
                    onClick={() => onSelectLocation(city)}
                  />
                );
              })}
            </svg>
          </div>
        ) : (
          <div
            ref={mountRef}
            className="h-full w-full"
            role="region"
            aria-label="Interactive 3D Earth Environmental Globe"
          />
        )}

        {/* Top-Left Live HUD Badge */}
        <div className="pointer-events-none absolute left-3 top-3 sm:left-4 sm:top-4 rounded-xl border border-[#38BDF8]/35 bg-[#0C1322]/95 px-3 py-2 text-xs text-[#E6EDF7]">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-[#38BDF8]">{selectedLocation.name}</span>
            {displayedAqi !== null ? (
              <span className="font-mono-tabular text-[11px] font-bold text-[#5DCAA5]">
                AQI {displayedAqi}
              </span>
            ) : null}
          </div>
          <p className="font-mono-tabular text-[10px] text-[#9FB0C7]">
            {Math.abs(selectedLocation.latitude).toFixed(2)}°{ns},{' '}
            {Math.abs(selectedLocation.longitude).toFixed(2)}°{ew}
            {activeTimePoint ? ` · ${activeTimePoint.hourLabel}` : ''}
          </p>
          {hoverCityName ? (
            <p className="mt-0.5 text-[11px] font-medium text-amber-300">{hoverCityName}</p>
          ) : null}
        </div>

        {/* Top-Right Compact Legend + Compare Toggle */}
        <div className="absolute right-3 top-3 flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setCompareOpen((v) => !v)}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-semibold ${
              compareOpen || compareCity
                ? 'border-amber-400/60 bg-[#182947] text-amber-300'
                : 'border-white/15 bg-[#0C1322]/95 text-[#E6EDF7] hover:border-[#38BDF8]'
            }`}
          >
            <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{lang === 'hi' ? 'तुलना' : 'Compare'}</span>
          </button>
        </div>

        {/* Collapsible Bottom Control Dock (Zero backdrop-blur over WebGL canvas) */}
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center max-w-[96%]">
          <button
            type="button"
            onClick={() => setHudCollapsed((prev) => !prev)}
            aria-expanded={!hudCollapsed}
            className="mb-1.5 inline-flex min-h-[30px] items-center gap-1 rounded-md border border-white/15 bg-[#0C1322]/95 px-2.5 py-1 text-[11px] font-medium text-[#E6EDF7] hover:bg-[#182947] whitespace-nowrap"
          >
            {hudCollapsed ? (
              <>
                <ChevronUp className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
                <span>{lang === 'hi' ? 'नियंत्रण' : 'Controls'}</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
                <span>{lang === 'hi' ? 'छिपाएं' : 'Hide'}</span>
              </>
            )}
          </button>

          {!hudCollapsed ? (
            <div className="flex flex-wrap items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#0C1322]/95 px-2.5 py-2 text-[11px] text-[#E6EDF7]">
              <button
                type="button"
                onClick={() => setAutoSpin((p) => !p)}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-md border border-white/12 bg-[#070B12] px-2 py-1 font-medium hover:bg-[#182947]"
              >
                {autoSpin ? <Pause className="h-3 w-3 text-[#38BDF8]" /> : <Play className="h-3 w-3 text-[#38BDF8]" />}
                <span>{autoSpin ? (lang === 'hi' ? 'रोकें' : 'Pause') : (lang === 'hi' ? 'घुमाएं' : 'Spin')}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowWindParticles((p) => !p)}
                aria-pressed={showWindParticles}
                className={`inline-flex min-h-[30px] items-center gap-1 rounded-md border px-2 py-1 font-medium ${
                  showWindParticles
                    ? 'border-[#38BDF8]/50 bg-[#182947] text-[#E6EDF7]'
                    : 'border-white/12 bg-[#070B12] text-[#9FB0C7]'
                }`}
              >
                <Wind className="h-3 w-3 text-[#38BDF8]" />
                <span>{lang === 'hi' ? 'हवा' : 'Wind'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowPollutionHaze((p) => !p)}
                aria-pressed={showPollutionHaze}
                className={`inline-flex min-h-[30px] items-center gap-1 rounded-md border px-2 py-1 font-medium ${
                  showPollutionHaze
                    ? 'border-amber-400/50 bg-[#182947] text-[#E6EDF7]'
                    : 'border-white/12 bg-[#070B12] text-[#9FB0C7]'
                }`}
              >
                <span>{lang === 'hi' ? 'धुंध परत' : 'Aerosol'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowFiresOnGlobe((p) => !p)}
                aria-pressed={showFiresOnGlobe}
                className={`inline-flex min-h-[30px] items-center gap-1 rounded-md border px-2 py-1 font-medium ${
                  showFiresOnGlobe
                    ? 'border-rose-400/50 bg-[#182947] text-[#E6EDF7]'
                    : 'border-white/12 bg-[#070B12] text-[#9FB0C7]'
                }`}
              >
                <Flame className="h-3 w-3 text-rose-400" />
                <span>{lang === 'hi' ? 'आग' : 'Fires'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowClouds((p) => !p)}
                aria-pressed={showClouds}
                className={`inline-flex min-h-[30px] items-center gap-1 rounded-md border px-2 py-1 font-medium ${
                  showClouds ? 'border-[#38BDF8]/50 bg-[#182947]' : 'border-white/12 bg-[#070B12] text-[#9FB0C7]'
                }`}
              >
                <Cloud className="h-3 w-3 text-[#38BDF8]" />
                <span>{lang === 'hi' ? 'बादल' : 'Clouds'}</span>
              </button>

              <button
                type="button"
                onClick={() => setUtcSunMode((p) => !p)}
                aria-pressed={utcSunMode}
                className={`inline-flex min-h-[30px] items-center gap-1 rounded-md border px-2 py-1 font-medium ${
                  utcSunMode ? 'border-[#38BDF8]/50 bg-[#182947]' : 'border-white/12 bg-[#070B12] text-[#9FB0C7]'
                }`}
              >
                <Sun className="h-3 w-3 text-[#38BDF8]" />
                <span>{utcSunMode ? (lang === 'hi' ? 'दिन/रात' : 'Day/Night') : (lang === 'hi' ? 'सूर्य' : 'Clear Orbit')}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowGrid((p) => !p)}
                aria-pressed={showGrid}
                className={`inline-flex min-h-[30px] items-center gap-1 rounded-md border px-2 py-1 font-medium ${
                  showGrid ? 'border-[#38BDF8]/50 bg-[#182947]' : 'border-white/12 bg-[#070B12] text-[#9FB0C7]'
                }`}
              >
                <Grid className="h-3 w-3 text-[#38BDF8]" />
              </button>

              <button
                type="button"
                onClick={() => zoomTriggerRef.current?.(0.76)}
                aria-label="Zoom in globe"
                className="inline-flex min-h-[30px] items-center rounded-md border border-white/12 bg-[#070B12] px-2 py-1 hover:bg-[#15243B]"
              >
                <ZoomIn className="h-3 w-3 text-[#38BDF8]" />
              </button>
              <button
                type="button"
                onClick={() => zoomTriggerRef.current?.(1.3)}
                aria-label="Zoom out globe"
                className="inline-flex min-h-[30px] items-center rounded-md border border-white/12 bg-[#070B12] px-2 py-1 hover:bg-[#15243B]"
              >
                <ZoomOut className="h-3 w-3 text-[#38BDF8]" />
              </button>
              <button
                type="button"
                onClick={() => focusLocationTriggerRef.current?.()}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-md border border-white/12 bg-[#070B12] px-2 py-1 hover:bg-[#15243B]"
              >
                <Compass className="h-3 w-3 text-[#38BDF8]" />
              </button>
              <button
                type="button"
                onClick={onDetectGps}
                disabled={isLocating}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-md bg-[#38BDF8] px-2 py-1 font-semibold text-[#070B12] hover:bg-[#7DD3FC]"
              >
                <LocateFixed className="h-3 w-3 text-[#070B12]" />
                <span>GPS</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setAutoSpin(true);
                  flyToCoordsTriggerRef.current?.(20.0, 45.0, 3.25);
                }}
                aria-label="Reset globe view"
                className="inline-flex min-h-[30px] items-center rounded-md border border-white/12 bg-[#070B12] px-2 py-1 hover:bg-[#15243B]"
              >
                <RotateCcw className="h-3 w-3 text-[#38BDF8]" />
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {/* Historical / Forecast Time Machine Slider */}
      {timelinePoints.length > 6 ? (
        <div className="rounded-xl border border-white/12 bg-[#0C1322] px-3.5 py-2.5 text-xs space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[#E6EDF7]">
              <Clock className="h-3.5 w-3.5 text-[#38BDF8]" aria-hidden="true" />
              {lang === 'hi' ? 'प्रदूषण टाइम मशीन (-24h से +48h)' : 'Pollution Time Machine (-24h to +48h)'}
            </span>
            <div className="flex items-center gap-2 font-mono-tabular text-[11px]">
              <span className="text-[#5DCAA5]">
                {activeTimePoint
                  ? `${activeTimePoint.timeIso.replace('T', ' ')} · AQI ${activeTimePoint.usAqi} · PM2.5 ${activeTimePoint.pm25}`
                  : lang === 'hi'
                  ? 'लाइव वर्तमान रीडिंग'
                  : 'Live Current Observation'}
              </span>
              {timeSliderIndex !== null ? (
                <button
                  type="button"
                  onClick={() => setTimeSliderIndex(null)}
                  className="rounded border border-white/15 px-1.5 py-0.5 text-[10px] text-[#38BDF8] hover:bg-[#182947]"
                >
                  {lang === 'hi' ? 'लाइव पर लौटें' : 'Reset Live'}
                </button>
              ) : null}
            </div>
          </div>
          <input
            type="range"
            min={0}
            max={timelinePoints.length - 1}
            value={timeSliderIndex ?? Math.min(timelinePoints.length - 1, currentIdxInTimeline)}
            onChange={(e) => setTimeSliderIndex(Number(e.target.value))}
            aria-label="Pollution time machine slider"
            className="w-full cursor-pointer"
          />
        </div>
      ) : null}

      {/* City-to-City Globe Comparator Drawer */}
      {compareOpen || compareCity ? (
        <div className="rounded-xl border border-amber-400/35 bg-[#0C1322] p-3.5 text-xs space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-amber-300 inline-flex items-center gap-1.5">
              <GitCompare className="h-3.5 w-3.5" />
              {lang === 'hi' ? 'शहर-दर-शहर तुलना (ग्लोब आर्क)' : 'City-to-City Globe Comparison'}
            </span>
            <button
              type="button"
              onClick={() => {
                setCompareCity(null);
                setCompareOpen(false);
                setCompareSearch('');
              }}
              aria-label="Close comparison"
              className="rounded p-1 text-[#9FB0C7] hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <input
            type="text"
            value={compareSearch}
            onChange={(e) => setCompareSearch(e.target.value)}
            placeholder={lang === 'hi' ? 'तुलना के लिए शहर खोजें (जैसे Tokyo, Mumbai)...' : 'Search city to compare (e.g. Tokyo, Mumbai, London)...'}
            className="w-full rounded-lg border border-white/15 bg-[#101A2C] px-3 py-1.5 text-xs text-[#E6EDF7] focus:border-[#38BDF8] focus:outline-none"
          />
          {compareMatches.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {compareMatches.map((city) => (
                <button
                  key={city.id}
                  type="button"
                  onClick={() => {
                    setCompareCity(city);
                    setCompareSearch('');
                  }}
                  className="rounded-lg border border-white/15 bg-[#142138] px-2.5 py-1 text-[11px] text-[#E6EDF7] hover:border-amber-400"
                >
                  {city.name}, {city.state}
                </button>
              ))}
            </div>
          ) : null}
          {compareCity && snapshot ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <div className="rounded-lg border border-[#38BDF8]/35 bg-[#101A2C] p-2.5">
                <p className="text-[11px] text-[#9FB0C7]">{selectedLocation.name}</p>
                <p className="font-mono-tabular text-base font-bold text-[#38BDF8]">
                  US AQI {snapshot.current.usAqi} · PM2.5 {snapshot.current.pm25} µg/m³
                </p>
              </div>
              <div className="rounded-lg border border-amber-400/35 bg-[#101A2C] p-2.5">
                <p className="text-[11px] text-[#9FB0C7]">{compareCity.name}</p>
                <p className="font-mono-tabular text-base font-bold text-amber-300">
                  {compareReading
                    ? `US AQI ${compareReading.usAqi} · PM2.5 ${compareReading.pm25} µg/m³`
                    : 'Fetching live AQI...'}
                </p>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Rich Selected City Intelligence Card (Globe Panel Contract) */}
      {snapshot ? (
        <div className="rounded-xl border border-white/12 bg-[#0C1322] p-3.5 text-xs space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="font-semibold text-[#E6EDF7]">
                {selectedLocation.name}, {selectedLocation.state}
              </span>
              <span className="ml-2 rounded border border-white/15 bg-[#142138] px-1.5 py-0.5 font-mono-tabular text-[10px] text-[#38BDF8]">
                {lang === 'hi' ? band.labelHi : band.labelEn}
              </span>
            </div>
            <span className="font-mono-tabular text-[10px] text-[#9FB0C7]">
              {snapshot.sourceName} · {snapshot.observationTimestampIso.replace('T', ' ')}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono-tabular text-[11px]">
            <div className="rounded-lg bg-[#101A2C] px-2.5 py-1.5 border border-white/10">
              <span className="text-[#9FB0C7] block text-[10px]">PM2.5 / PM10</span>
              <strong className="text-[#E6EDF7]">
                {displayedPm25 ?? '--'} / {displayedPm10 ?? '--'} µg/m³
              </strong>
            </div>
            <div className="rounded-lg bg-[#101A2C] px-2.5 py-1.5 border border-white/10">
              <span className="text-[#9FB0C7] block text-[10px]">NO₂ / O₃ / SO₂</span>
              <strong className="text-[#E6EDF7]">
                {snapshot.current.no2 ?? '--'} / {snapshot.current.o3 ?? '--'} / {snapshot.current.so2 ?? '--'}
              </strong>
            </div>
            <div className="rounded-lg bg-[#101A2C] px-2.5 py-1.5 border border-white/10">
              <span className="text-[#9FB0C7] block text-[10px]">Temp / Humidity</span>
              <strong className="text-[#E6EDF7]">
                {snapshot.weather.temperatureC ?? '--'}°C · {snapshot.weather.humidityPct ?? '--'}%
              </strong>
            </div>
            <div className="rounded-lg bg-[#101A2C] px-2.5 py-1.5 border border-white/10">
              <span className="text-[#9FB0C7] block text-[10px]">Wind Vector</span>
              <strong className="text-[#E6EDF7]">
                {displayedWindSpeed ?? '--'} km/h {degreesToCompass(displayedWindDir)}
              </strong>
            </div>
          </div>

          <div className="flex items-start gap-2 rounded-lg border border-[#38BDF8]/25 bg-[#101A2C] px-3 py-2">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#38BDF8] mt-0.5" aria-hidden="true" />
            <p className="text-[11px] leading-relaxed text-[#E6EDF7]">
              {aiLoading && !aiSummary ? 'Analyzing atmospheric snapshot...' : aiSummary}{' '}
              <span className="text-[10px] text-[#9FB0C7]">
                ({aiSummaryMode === 'ai' ? 'AI summary' : 'Rule summary'} ·{' '}
                {snapshot.verification?.groundCheck.status === 'matched'
                  ? `${snapshot.verification.groundCheck.outdoorSensorCount} ground sensor(s) checked`
                  : 'CAMS model estimate'}
                )
              </span>
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
