// src/SelectorPaysageWeb.jsx
import React, {
  useMemo,
  useRef,
  useState,
  useEffect,
  useCallback,
} from "react";
import { Map, AdvancedMarker, Pin, useMap } from "@vis.gl/react-google-maps";
import SearchBox from "./SearchBox";

/* ========= Config backend ========= */
// Définis VITE_BACKEND_URL dans ton .env (ex: http://localhost:8000)
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || "http://localhost:8000";

/* ========= Utilities ========= */

const CHUNK_SIZE = 100; // Limite pour éviter des URLs trop longues et rester raisonnable côté quota

function metersToLatDegrees(m) {
  return m / 111320;
}
function metersToLonDegrees(m, atLatDeg) {
  const cosLat = Math.cos((atLatDeg * Math.PI) / 180);
  const denom = 111320 * (cosLat === 0 ? 1e-9 : cosLat);
  return m / denom;
}

function buildGrid(latMin, latMax, lonMin, lonMax, stepMeters) {
  const latStepDeg = metersToLatDegrees(stepMeters);
  const midLat = (latMin + latMax) / 2;
  const lonStepDeg = metersToLonDegrees(stepMeters, midLat);

  const lats = [];
  for (let lat = latMin; lat <= latMax + 1e-12; lat += latStepDeg) {
    lats.push(+lat.toFixed(10));
  }
  const lons = [];
  for (let lon = lonMin; lon <= lonMax + 1e-12; lon += lonStepDeg) {
    lons.push(+lon.toFixed(10));
  }

  const points = [];
  lats.forEach((lat) => lons.forEach((lon) => points.push({ lat, lon })));
  return { lats, lons, points };
}

/**
 * Récupère les altitudes via la Maps JS API (ElevationService) -> pas de CORS.
 * @param {{lat:number, lon:number}[]} points
 * @param {(done:number,total:number)=>void} onProgress
 * @returns {Promise<number[]>}
 */
async function fetchElevations(points, onProgress) {
  if (!window.google?.maps) throw new Error("Google Maps JS API non chargée");
  const svc = new window.google.maps.ElevationService();

  const elevations = [];
  for (let i = 0; i < points.length; i += CHUNK_SIZE) {
    const chunk = points.slice(i, i + CHUNK_SIZE);

    // ElevationService attend {lat,lng}
    const locations = chunk.map((p) => ({ lat: p.lat, lng: p.lon }));

    const results = await new Promise((resolve, reject) => {
      svc.getElevationForLocations({ locations }, (res, status) => {
        if (status === "OK" && Array.isArray(res)) resolve(res);
        else reject(new Error(status || "Elevation error"));
      });
    });

    elevations.push(...results.map((r) => r.elevation));
    onProgress?.(Math.min(i + chunk.length, points.length), points.length);
  }
  return elevations;
}

function matrixToCSV(lats, lons, elevs) {
  const rows = [];
  rows.push(["", ...lons.map((v) => v.toFixed(8))].join(";"));
  for (let i = 0; i < lats.length; i++) {
    const start = i * lons.length;
    const rowElevs = elevs
      .slice(start, start + lons.length)
      .map((z) => (z ?? "").toString());
    rows.push([lats[i].toFixed(8), ...rowElevs].join(";"));
  }
  return rows.join("\n");
}

function downloadTextFile(filename, text) {
  const blob = new Blob([text], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

async function sendCsvToBackend(
  csvText,
  { zScale, center, triangulate, decimate, step_m, normalizeMin0 }
) {
  const fd = new FormData();
  fd.append(
    "csv_matrix",
    new File([csvText], "matrix.csv", { type: "text/csv" })
  );
  fd.append("z_scale", String(zScale));
  fd.append("center", center ? "1" : "0");
  fd.append("triangulate", triangulate ? "1" : "0");
  fd.append("decimate", String(decimate));
  fd.append("normalize_min0", normalizeMin0 ? "1" : "0");
  if (step_m && Number(step_m) > 0) {
    fd.append("step_m", String(step_m));
  }

  const res = await fetch(`${BACKEND_URL}/csv-to-obj`, {
    method: "POST",
    body: fd,
  });
  if (!res.ok) {
    const msg = await res.text();
    throw new Error(msg || "Erreur backend");
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "mesh.obj";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ========= Rectangle overlay (natif Google Maps) ========= */

function RectOverlay({ bounds, options }) {
  const map = useMap();
  const rectRef = useRef(null);

  // Stabilise les options pour éviter des recréations inutiles
  const stableOptions = useMemo(() => options, [JSON.stringify(options || {})]);

  useEffect(() => {
    if (!map || !window.google?.maps) return;

    if (!rectRef.current) {
      rectRef.current = new window.google.maps.Rectangle({
        map,
        clickable: false,
        ...stableOptions,
      });
    }

    if (bounds) {
      rectRef.current.setOptions({ map, bounds, ...stableOptions });
    } else {
      rectRef.current.setMap(null);
    }

    return () => {
      rectRef.current?.setMap?.(null);
      rectRef.current = null;
    };
  }, [map, bounds, stableOptions]);

  return null;
}

/* ========= Composant principal ========= */

export default function SelectorPaysageWeb({ mapId = "DEMO_MAP_ID" }) {
  // La clé API est fournie à <APIProvider> dans App.jsx via import.meta.env.VITE_GOOGLE_MAPS_API_KEY
  const [firstCorner, setFirstCorner] = useState(null);
  const [secondCorner, setSecondCorner] = useState(null);
  const [stepMeters, setStepMeters] = useState("50");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });

  // Options d’envoi vers backend
  const [zScale, setZScale] = useState("1.0");
  const [decimate, setDecimate] = useState("0.0");
  const [normalizeMin0, setNormalizeMin0] = useState(true);
  const [forceStepM, setForceStepM] = useState(""); // optionnel : impose step_m côté Blender
  const [triangulate, setTriangulate] = useState(true);
  const [centerMesh, setCenterMesh] = useState(true);

  const mapRef = useRef(null);

  const bbox = useMemo(() => {
    if (!firstCorner || !secondCorner) return null;
    const latMin = Math.min(firstCorner.lat, secondCorner.lat);
    const latMax = Math.max(firstCorner.lat, secondCorner.lat);
    const lonMin = Math.min(firstCorner.lng, secondCorner.lng);
    const lonMax = Math.max(firstCorner.lng, secondCorner.lng);
    return { latMin, latMax, lonMin, lonMax };
  }, [firstCorner, secondCorner]);

  const handleMapClick = useCallback(
    (e) => {
      const { latLng } = e.detail; // @vis.gl fournit {lat, lng}
      const coord = { lat: latLng.lat, lng: latLng.lng };
      if (!firstCorner) setFirstCorner(coord);
      else if (!secondCorner) setSecondCorner(coord);
      else
        alert(
          'Zone déjà sélectionnée. Clique sur "Réinitialiser" pour recommencer.'
        );
    },
    [firstCorner, secondCorner]
  );

  // 1) Génère CSV et télécharge localement (bouton existant)
  const exportCSV = useCallback(async () => {
    if (!bbox) return alert("Sélectionne deux coins de la carte.");
    const step = parseFloat(stepMeters);
    if (!(step > 0)) return alert("Le pas doit être un nombre > 0.");

    try {
      setBusy(true);
      setProgress({ done: 0, total: 0 });

      const { lats, lons, points } = buildGrid(
        bbox.latMin,
        bbox.latMax,
        bbox.lonMin,
        bbox.lonMax,
        step
      );

      setProgress({ done: 0, total: points.length });

      const elevs = await fetchElevations(points, (done, total) =>
        setProgress({ done, total })
      );

      const csv = matrixToCSV(lats, lons, elevs);
      downloadTextFile("paysage_altitudes.csv", csv);
      alert(`Export terminé — Grille: ${lats.length} x ${lons.length}`);
    } catch (err) {
      console.error(err);
      alert(`Erreur export: ${err.message || String(err)}`);
    } finally {
      setBusy(false);
    }
  }, [bbox, stepMeters]);

  // 2) Génère CSV -> envoie au backend -> télécharge OBJ
  const sendCsvForOBJ = useCallback(async () => {
    if (!bbox) return alert("Sélectionne deux coins de la carte.");
    const step = parseFloat(stepMeters);
    if (!(step > 0)) return alert("Le pas doit être un nombre > 0.");

    try {
      setBusy(true);
      setProgress({ done: 0, total: 0 });

      const { lats, lons, points } = buildGrid(
        bbox.latMin,
        bbox.latMax,
        bbox.lonMin,
        bbox.lonMax,
        step
      );
      setProgress({ done: 0, total: points.length });

      const elevs = await fetchElevations(points, (done, total) =>
        setProgress({ done, total })
      );

      const csvText = matrixToCSV(lats, lons, elevs);

      await sendCsvToBackend(csvText, {
        zScale: parseFloat(zScale) || 1.0,
        center: !!centerMesh,
        triangulate: !!triangulate,
        decimate: parseFloat(decimate) || 0.0,
        step_m: forceStepM ? parseFloat(forceStepM) : undefined,
        normalizeMin0: !!normalizeMin0,
      });
      // Pas d'alert ici, le téléchargement démarre automatiquement
    } catch (err) {
      console.error(err);
      alert(`Erreur backend: ${err.message || String(err)}`);
    } finally {
      setBusy(false);
    }
  }, [
    bbox,
    stepMeters,
    zScale,
    decimate,
    normalizeMin0,
    forceStepM,
    triangulate,
    centerMesh,
  ]);

  const reset = useCallback(() => {
    setFirstCorner(null);
    setSecondCorner(null);
    setProgress({ done: 0, total: 0 });
  }, []);

  const defaultCenter = { lat: 48.8566, lng: 2.3522 };

  const rectBounds = useMemo(() => {
    if (!bbox) return null;
    return {
      north: bbox.latMax,
      south: bbox.latMin,
      east: bbox.lonMax,
      west: bbox.lonMin,
    };
  }, [bbox]);

  return (
    <div style={{ height: "100vh", width: "100%", position: "relative" }}>
      {/* Barre de recherche (paysage) */}
      <div
        style={{
          position: "absolute",
          top: 10,
          left: 200,
          zIndex: 2,
          background: "white",
          borderRadius: 10,
          padding: 8,
          boxShadow: "0 6px 24px rgba(0,0,0,0.15)",
          display: "flex",
          gap: 8,
          alignItems: "center",
        }}
      >
        <SearchBox
          placeholder="Rechercher un lieu pour cadrer la zone…"
          onPlaceSelected={({ lat, lng }) => {
            const half = 0.1 * 1000; // 300 m
            const mLat = 111320,
              mLon = 111320 * Math.cos((lat * Math.PI) / 180);
            const dLat = half / mLat,
              dLon = half / mLon;
            setFirstCorner({ lat: lat - dLat, lng: lng - dLon });
            setSecondCorner({ lat: lat + dLat, lng: lng + dLon });
          }}
        />
      </div>

      <Map
        ref={mapRef}
        mapId={mapId}
        defaultCenter={defaultCenter}
        defaultZoom={12}
        onClick={handleMapClick}
        gestureHandling={"greedy"}
      >
        {firstCorner && (
          <AdvancedMarker position={firstCorner}>
            <Pin
              background={"#2ecc71"}
              borderColor={"#1f8f53"}
              glyphColor={"#fff"}
            />
          </AdvancedMarker>
        )}
        {secondCorner && (
          <AdvancedMarker position={secondCorner}>
            <Pin
              background={"#e74c3c"}
              borderColor={"#a93427"}
              glyphColor={"#fff"}
            />
          </AdvancedMarker>
        )}
        {rectBounds && (
          <RectOverlay
            bounds={rectBounds}
            options={{
              strokeColor: "#1e88e5",
              strokeOpacity: 0.9,
              strokeWeight: 2,
              fillColor: "#1e88e5",
              fillOpacity: 0.08,
            }}
          />
        )}
      </Map>

      {/* UI de contrôle */}
      <div
        style={{
          position: "absolute",
          bottom: 24,
          left: 24,
          right: 24,
          background: "white",
          padding: 16,
          borderRadius: 12,
          boxShadow: "0 6px 24px rgba(0,0,0,0.15)",
          display: "grid",
          gap: 12,
          maxWidth: 760,
        }}
      >
        <div style={{ fontWeight: 600, textAlign: "center" }}>
          Sélection Paysage (rectangle)
        </div>

        <div
          style={{
            display: "grid",
            gap: 8,
            gridTemplateColumns: "1fr 1fr",
            alignItems: "center",
          }}
        >
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <label style={{ width: 90, color: "#333" }}>Pas (m)</label>
            <input
              value={stepMeters}
              onChange={(e) => setStepMeters(e.target.value)}
              type="number"
              min="1"
              step="1"
              placeholder="ex: 50"
              style={{
                flex: 1,
                border: "1px solid #ccc",
                borderRadius: 6,
                padding: "8px 10px",
                height: 40,
              }}
            />
          </div>

          {/* Options backend */}
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <label style={{ width: 90, color: "#333" }}>zScale</label>
            <input
              value={zScale}
              onChange={(e) => setZScale(e.target.value)}
              type="number"
              step="0.1"
              placeholder="1.0"
              style={{
                flex: 1,
                border: "1px solid #ccc",
                borderRadius: 6,
                padding: "8px 10px",
                height: 40,
              }}
            />
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <label style={{ width: 90, color: "#333" }}>decimate</label>
            <input
              value={decimate}
              onChange={(e) => setDecimate(e.target.value)}
              type="number"
              step="0.05"
              min="0"
              max="1"
              placeholder="0.0"
              style={{
                flex: 1,
                border: "1px solid #ccc",
                borderRadius: 6,
                padding: "8px 10px",
                height: 40,
              }}
            />
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <label style={{ width: 90, color: "#333" }}>step_m</label>
            <input
              value={forceStepM}
              onChange={(e) => setForceStepM(e.target.value)}
              type="number"
              step="1"
              min="0"
              placeholder="optionnel"
              style={{
                flex: 1,
                border: "1px solid #ccc",
                borderRadius: 6,
                padding: "8px 10px",
                height: 40,
              }}
            />
          </div>

          <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <label style={{ color: "#333" }}>
              <input
                type="checkbox"
                checked={normalizeMin0}
                onChange={(e) => setNormalizeMin0(e.target.checked)}
              />
              &nbsp;normalizeMin0
            </label>
            <label style={{ color: "#333" }}>
              <input
                type="checkbox"
                checked={triangulate}
                onChange={(e) => setTriangulate(e.target.checked)}
              />
              &nbsp;triangulate
            </label>
            <label style={{ color: "#333" }}>
              <input
                type="checkbox"
                checked={centerMesh}
                onChange={(e) => setCenterMesh(e.target.checked)}
              />
              &nbsp;center
            </label>
          </div>
        </div>

        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <button
            onClick={exportCSV}
            disabled={busy || !bbox}
            style={{
              flex: "1 1 260px",
              height: 40,
              borderRadius: 8,
              border: "none",
              background: busy ? "#90caf9" : "#1e88e5",
              color: "white",
              fontWeight: 600,
              cursor: busy ? "default" : "pointer",
            }}
          >
            {busy
              ? `Export… ${
                  progress.total
                    ? Math.round((progress.done / progress.total) * 100)
                    : 0
                }%`
              : "Exporter CSV (matrice altitudes)"}
          </button>

          <button
            onClick={sendCsvForOBJ}
            disabled={busy || !bbox}
            style={{
              flex: "1 1 260px",
              height: 40,
              borderRadius: 8,
              border: "none",
              background: "#3949ab",
              color: "white",
              fontWeight: 600,
              cursor: busy ? "default" : "pointer",
            }}
            title="Génère le CSV puis appelle le backend FastAPI pour recevoir mesh.obj"
          >
            Envoyer au backend (OBJ)
          </button>

          <button
            onClick={reset}
            disabled={busy}
            style={{
              width: 130,
              height: 40,
              borderRadius: 8,
              border: "none",
              background: "#e53935",
              color: "white",
              fontWeight: 600,
              cursor: busy ? "default" : "pointer",
            }}
          >
            Réinitialiser
          </button>
        </div>

        <div style={{ fontSize: 12, color: "#555", textAlign: "center" }}>
          Clique 2 fois sur la carte pour définir un rectangle.
          {BACKEND_URL ? (
            <div style={{ marginTop: 6 }}>
              Backend: <code>{BACKEND_URL}</code>
            </div>
          ) : (
            <div style={{ marginTop: 6, color: "#b71c1c" }}>
              Attention: VITE_BACKEND_URL non défini — j'utilise
              http://localhost:8000
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
