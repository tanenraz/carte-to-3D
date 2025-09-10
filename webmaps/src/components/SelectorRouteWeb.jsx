import SearchBox from "./SearchBox";
import React, {
  useMemo,
  useRef,
  useState,
  useEffect,
  useCallback,
} from "react";
import { Map, AdvancedMarker, Pin, useMap } from "@vis.gl/react-google-maps";

/* ========= Config backend ========= */
const BACKEND_URL = import.meta.env.VITE_BACKEND_URL || "http://localhost:8000";

/* ========= Utils ========= */
function downloadTextFile(filename, text, mime = "text/csv;charset=utf-8") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function polylineLengthMeters(path) {
  let L = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i];
    const R = 6371000;
    const dLat = ((b.lat - a.lat) * Math.PI) / 180;
    const dLon = ((b.lng - a.lng) * Math.PI) / 180;
    const lat1 = (a.lat * Math.PI) / 180;
    const lat2 = (b.lat * Math.PI) / 180;
    const h =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
    L += 2 * R * Math.asin(Math.sqrt(h));
  }
  return L;
}

/* Projection locale simple (ENU) centrée sur lat0,lon0 */
function metersPerDeg(latDeg) {
  const mLat = 111320.0;
  const mLon = 111320.0 * Math.cos((latDeg * Math.PI) / 180);
  return { mLat, mLon };
}
function latlonToLocalXY(lat, lon, lat0, lon0) {
  const { mLat, mLon } = metersPerDeg(lat0);
  const dx = (lon - lon0) * mLon; // Est (+) / Ouest (-)
  const dy = (lat - lat0) * mLat; // Nord (+) / Sud (-)
  return { x: dx, y: dy };
}

/* ========= Overlay natif Google (Polyline) ========= */
function PolylineOverlay({ path, options }) {
  const map = useMap();
  const ref = useRef(null);
  const stableOptions = useMemo(() => options, [JSON.stringify(options || {})]);
  useEffect(() => {
    if (!map || !window.google?.maps) return;
    if (!ref.current)
      ref.current = new window.google.maps.Polyline({
        map,
        clickable: false,
        ...stableOptions,
      });
    if (path && path.length >= 2)
      ref.current.setOptions({ map, path, ...stableOptions });
    else ref.current.setMap(null);
    return () => {
      ref.current?.setMap?.(null);
      ref.current = null;
    };
  }, [map, path, stableOptions]);
  return null;
}

/* ========= Envoi backend (OBJ) ========= */
async function sendCsvToBackendForOBJ(
  csvText,
  { block = 20, normalize = 1 } = {}
) {
  const fd = new FormData();
  const file = new File([csvText], "route_xyz.csv", { type: "text/csv" });
  fd.append("mode", "route"); // l'API unifiée /csv-to-obj supporte mode=route
  fd.append("csv_route", file);
  fd.append("block", String(block)); // longueur ~bloc en mètres
  fd.append("normalize", String(normalize)); // 1 = Zmin->0

  const res = await fetch(`${BACKEND_URL}/csv-to-obj`, {
    method: "POST",
    body: fd,
  });
  if (!res.ok) throw new Error(await res.text());
  const blob = await res.blob();

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "road.obj";
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/* ========= Composant principal ========= */
export default function SelectorRouteWeb({ mapId = "DEMO_MAP_ID" }) {
  const [start, setStart] = useState(null);
  const [end, setEnd] = useState(null);
  const [routePath, setRoutePath] = useState(null); // polyline détaillée (steps.path)
  const [stepMeters, setStepMeters] = useState("2"); // pas d’échantillonnage altitude
  const [travelMode, setTravelMode] = useState("DRIVING");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState("");

  // options backend (pour OBJ)
  const [blockLen, setBlockLen] = useState("20"); // m ~taille bloc
  const [normalizeZ, setNormalizeZ] = useState(true); // Z min -> 0

  // const defaultCenter = { lat: 48.8566, lng: 2.3522 };

  // 2 clics : départ puis arrivée
  const handleMapClick = useCallback(
    (e) => {
      const { latLng } = e.detail;
      const coord = { lat: latLng.lat, lng: latLng.lng };
      if (!start) setStart(coord);
      else if (!end) setEnd(coord);
      else
        alert(
          'Deux points déjà définis. Clique "Réinitialiser" pour recommencer.'
        );
    },
    [start, end]
  );

  // Directions API → trace réel de la chaussée
  useEffect(() => {
    async function fetchDirections() {
      if (!start || !end || !window.google?.maps) return;
      setBusy(true);
      setStatusMsg("Calcul de l’itinéraire…");
      try {
        const svc = new window.google.maps.DirectionsService();
        const res = await svc.route({
          origin: start,
          destination: end,
          travelMode:
            window.google.maps.TravelMode[travelMode] ||
            window.google.maps.TravelMode.DRIVING,
        });
        const route = res.routes?.[0];
        if (!route) throw new Error("Aucune route retournée");

        // Concaténer steps.path pour un tracé fin
        const path = [];
        for (const leg of route.legs || []) {
          for (const step of leg.steps || []) {
            const stepPath = step.path || [];
            for (const ll of stepPath)
              path.push({ lat: ll.lat(), lng: ll.lng() });
          }
        }
        if (path.length < 2) throw new Error("Chemin trop court");
        setRoutePath(path);
        setStatusMsg(
          `Itinéraire trouvé (${Math.round(polylineLengthMeters(path))} m).`
        );
      } catch (err) {
        console.error(err);
        setRoutePath(null);
        setStatusMsg("Échec Directions: " + (err.message || String(err)));
      } finally {
        setBusy(false);
      }
    }
    fetchDirections();
  }, [start, end, travelMode]);

  // Elevation API → échantillonnage + CSV x,y,z (téléchargement local)
  const exportCSV = useCallback(async () => {
    if (!window.google?.maps) return alert("Google Maps JS API non chargée");
    if (!routePath || routePath.length < 2)
      return alert("Pas d’itinéraire. Clique 2 points (départ/arrivée).");
    const step = parseFloat(stepMeters);
    if (!(step > 0)) return alert("Le pas (m) doit être > 0");

    try {
      setBusy(true);
      setStatusMsg("Échantillonnage altitudes…");

      const svc = new window.google.maps.ElevationService();
      const length = polylineLengthMeters(routePath);
      const samples = Math.max(2, Math.ceil(length / step));

      const results = await new Promise((resolve, reject) => {
        svc.getElevationAlongPath(
          { path: routePath, samples },
          (res, status) => {
            if (status === "OK" && Array.isArray(res)) resolve(res);
            else reject(new Error(status || "ElevationAlongPath error"));
          }
        );
      });

      const lat0 = results[0].location.lat();
      const lon0 = results[0].location.lng();

      const lines = ["x,y,z"]; // mètres
      for (const r of results) {
        const lat = r.location.lat();
        const lon = r.location.lng();
        const { x, y } = latlonToLocalXY(lat, lon, lat0, lon0);
        const z = r.elevation;
        lines.push(`${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`);
      }

      const csv = lines.join("\n");
      downloadTextFile("route_xyz.csv", csv, "text/csv;charset=utf-8");
      setStatusMsg(`Export OK — ${results.length} points.`);
    } catch (err) {
      console.error(err);
      alert(`Erreur: ${err.message || String(err)}`);
      setStatusMsg("Erreur: " + (err.message || String(err)));
    } finally {
      setBusy(false);
    }
  }, [routePath, stepMeters]);

  // Génère CSV x,y,z → envoie au backend → récupère road.obj
  const exportAndSendToBackend = useCallback(async () => {
    if (!window.google?.maps) return alert("Google Maps JS API non chargée");
    if (!routePath || routePath.length < 2)
      return alert("Pas d’itinéraire. Clique 2 points (départ/arrivée).");
    const step = parseFloat(stepMeters);
    if (!(step > 0)) return alert("Le pas (m) doit être > 0");

    try {
      setBusy(true);
      setStatusMsg("Échantillonnage altitudes…");

      const svc = new window.google.maps.ElevationService();
      const length = polylineLengthMeters(routePath);
      const samples = Math.max(2, Math.ceil(length / step));

      const results = await new Promise((resolve, reject) => {
        svc.getElevationAlongPath(
          { path: routePath, samples },
          (res, status) => {
            if (status === "OK" && Array.isArray(res)) resolve(res);
            else reject(new Error(status || "ElevationAlongPath error"));
          }
        );
      });

      const lat0 = results[0].location.lat();
      const lon0 = results[0].location.lng();

      const lines = ["x,y,z"];
      for (const r of results) {
        const lat = r.location.lat();
        const lon = r.location.lng();
        const { x, y } = latlonToLocalXY(lat, lon, lat0, lon0);
        const z = r.elevation;
        lines.push(`${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`);
      }
      const csv = lines.join("\n");

      await sendCsvToBackendForOBJ(csv, {
        block: parseFloat(blockLen) || 20,
        normalize: normalizeZ ? 1 : 0,
      });
      setStatusMsg(`OBJ généré côté backend — ${results.length} points.`);
    } catch (err) {
      console.error(err);
      alert(`Erreur: ${err.message || String(err)}`);
      setStatusMsg("Erreur: " + (err.message || String(err)));
    } finally {
      setBusy(false);
    }
  }, [routePath, stepMeters, blockLen, normalizeZ]);

  const reset = useCallback(() => {
    setStart(null);
    setEnd(null);
    setRoutePath(null);
    setStatusMsg("");
  }, []);

  return (
    <div style={{ height: "100vh", width: "100%", position: "relative" }}>
      {/* Barre Départ / Arrivée */}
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
          display: "grid",
          gap: 8,
        }}
      >
        <div style={{ display: "flex", gap: 8 }}>
          <SearchBox
            placeholder="Départ…"
            onPlaceSelected={({ lat, lng }) => {
              // on fige le départ
              // si tu veux zoomer, SearchBox le fait déjà
              // on garde aussi le clic sur la carte si l’utilisateur préfère
              setStart({ lat, lng });
            }}
          />
          <SearchBox
            placeholder="Arrivée…"
            onPlaceSelected={({ lat, lng }) => {
              setEnd({ lat, lng });
            }}
          />
        </div>

        {/* Option : bouton pour inverser départ/arrivée */}
        <div style={{ display: "flex", gap: 8 }}>
          <button
            onClick={() => {
              if (start && end) {
                const s = start;
                setStart(end);
                setEnd(s);
              }
            }}
            style={{
              height: 36,
              borderRadius: 8,
              border: "1px solid #ccc",
              padding: "0 10px",
            }}
          >
            Inverser
          </button>
          <button
            onClick={() => {
              setStart(null);
              setEnd(null);
            }}
            style={{
              height: 36,
              borderRadius: 8,
              border: "1px solid #ccc",
              padding: "0 10px",
            }}
          >
            Effacer
          </button>
        </div>
      </div>

      <Map
        mapId={mapId} // style géré dans la Cloud Console si mapId défini
        defaultCenter={{ lat: 48.8566, lng: 2.3522 }}
        defaultZoom={13}
        onClick={handleMapClick}
        gestureHandling={"greedy"}
      >
        {/* Marqueurs */}
        {start && (
          <AdvancedMarker position={start}>
            <Pin
              background={"#2ecc71"}
              borderColor={"#1f8f53"}
              glyphColor={"#fff"}
            />
          </AdvancedMarker>
        )}
        {end && (
          <AdvancedMarker position={end}>
            <Pin
              background={"#e74c3c"}
              borderColor={"#a93427"}
              glyphColor={"#fff"}
            />
          </AdvancedMarker>
        )}
        {/* Tracé Directions */}
        {routePath && (
          <PolylineOverlay
            path={routePath}
            options={{
              strokeColor: "#1e88e5",
              strokeOpacity: 0.95,
              strokeWeight: 4,
            }}
          />
        )}
      </Map>

      {/* Panneau de contrôle */}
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
          maxWidth: 860,
        }}
      >
        <div style={{ fontWeight: 600, textAlign: "center" }}>
          Sélection route (2 clics) — Directions + Elevation → CSV{" "}
          <code>x,y,z</code>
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
            <label style={{ width: 180, color: "#333" }}>
              Pas altitude (m)
            </label>
            <input
              value={stepMeters}
              onChange={(e) => setStepMeters(e.target.value)}
              type="number"
              min="0.5"
              step="0.5"
              placeholder="ex: 2"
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
            <label style={{ width: 180, color: "#333" }}>Mode de trajet</label>
            <select
              value={travelMode}
              onChange={(e) => setTravelMode(e.target.value)}
              style={{
                flex: 1,
                border: "1px solid #ccc",
                borderRadius: 6,
                padding: "8px 10px",
                height: 40,
              }}
            >
              <option value="DRIVING">DRIVING</option>
              <option value="WALKING">WALKING</option>
              <option value="BICYCLING">BICYCLING</option>
              <option value="TRANSIT">TRANSIT</option>
            </select>
          </div>

          {/* Options backend OBJ */}
          <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
            <label style={{ width: 180, color: "#333" }}>
              Longueur bloc OBJ (m)
            </label>
            <input
              value={blockLen}
              onChange={(e) => setBlockLen(e.target.value)}
              type="number"
              min="5"
              step="5"
              placeholder="ex: 20"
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
            <label style={{ width: 180, color: "#333" }}>
              Normaliser Z (min→0)
            </label>
            <input
              type="checkbox"
              checked={normalizeZ}
              onChange={(e) => setNormalizeZ(e.target.checked)}
              style={{ transform: "scale(1.2)" }}
            />
          </div>
        </div>

        <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
          <button
            onClick={exportCSV}
            disabled={busy || !start || !end || !routePath}
            style={{
              flex: "1 1 260px",
              height: 40,
              borderRadius: 8,
              border: "none",
              background: busy ? "#90caf9" : "#1e88e5",
              color: "white",
              fontWeight: 600,
            }}
          >
            {busy ? "Calcul…" : "Exporter CSV (x,y,z)"}
          </button>

          <button
            onClick={exportAndSendToBackend}
            disabled={busy || !start || !end || !routePath}
            style={{
              flex: "1 1 260px",
              height: 40,
              borderRadius: 8,
              border: "none",
              background: "#3949ab",
              color: "white",
              fontWeight: 600,
            }}
            title="Génère le CSV puis appelle le backend FastAPI pour recevoir road.obj"
          >
            Envoyer au backend (OBJ)
          </button>

          <button
            onClick={reset}
            disabled={busy}
            style={{
              width: 180,
              height: 40,
              borderRadius: 8,
              border: "none",
              background: "#e53935",
              color: "white",
              fontWeight: 600,
            }}
          >
            Réinitialiser
          </button>
        </div>

        <div style={{ fontSize: 12, color: "#555", textAlign: "center" }}>
          Clique 1× pour le <b>départ</b>, puis 1× pour l’<b>arrivée</b>.
          {statusMsg && <span> — {statusMsg}</span>}
          <div style={{ marginTop: 6 }}>
            Backend: <code>{BACKEND_URL}</code>
          </div>
        </div>
      </div>
    </div>
  );
}
