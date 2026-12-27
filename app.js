(() => {
  const DATA = window.VIALATTEA_DATA;
  const { imgW, imgH, crop, sectors, lifts, georef, demoSpots } = DATA;

  // =========================================================================
  // 1. THIN-PLATE SPLINE (TPS) GPS -> MAP PROJECTION
  // =========================================================================
  function tpsBasis(r2) {
    return r2 < 1e-12 ? 0 : r2 * Math.log(r2) * 0.5;
  }

  function gpsToMap(lat, lon) {
    const x = (lon - georef.lon0) * 111.32 * georef.cos0;
    const y = (lat - georef.lat0) * 110.574;
    const n = georef.coords.length;
    let pdfX = georef.wx[n] + georef.wx[n + 1] * x + georef.wx[n + 2] * y;
    let pdfY = georef.wy[n] + georef.wy[n + 1] * x + georef.wy[n + 2] * y;
    for (let i = 0; i < n; i++) {
      const dx = x - georef.coords[i][0];
      const dy = y - georef.coords[i][1];
      const u = tpsBasis(dx * dx + dy * dy);
      pdfX += georef.wx[i] * u;
      pdfY += georef.wy[i] * u;
    }
    const mapX = (pdfX - crop.x) * crop.scale;
    const mapY = (pdfY - crop.y) * crop.scale;
    const inside = mapX >= -80 && mapX <= imgW + 80 && mapY >= -80 && mapY <= imgH + 80;
    return { x: mapX, y: mapY, inside };
  }

  function findNearestLift(mapX, mapY) {
    let best = null;
    let bestD = Infinity;
    for (const l of lifts) {
      const d = Math.hypot(l.x - mapX, l.y - mapY);
      if (d < bestD) {
        bestD = d;
        best = l;
      }
    }
    return best;
  }

  // =========================================================================
  // 2. LEAFLET MAP SETUP (L.CRS.Simple, 100% offline image overlay)
  // =========================================================================
  const bounds = [[0, 0], [imgH, imgW]];
  const map = L.map('map', {
    crs: L.CRS.Simple,
    minZoom: -2.2,
    maxZoom: 2.2,
    zoomSnap: 0.25,
    zoomDelta: 0.5,
    wheelPxPerZoomLevel: 90,
    maxBounds: [[-350, -350], [imgH + 350, imgW + 350]],
    maxBoundsViscosity: 0.85,
    zoomControl: false,
    attributionControl: true,
  });

  map.attributionControl.setPrefix('Vialattea 2026/2027 • TPS 57 GCPs OSM');
  L.imageOverlay('./assets/vialattea-map-2026.jpg', bounds).addTo(map);
  map.fitBounds(bounds);

  // =========================================================================
  // 3. INTERACTIVE LIFT MARKERS (74 LIFTS)
  // =========================================================================
  const liftLayer = L.layerGroup().addTo(map);
  const markerById = new Map();

  for (const lift of lifts) {
    const sector = sectors[lift.sector];
    const icon = L.divIcon({
      className: 'lift-marker-wrap',
      html: `<div class="lift-pill" style="--c:${sector.color}"><span class="lift-pill-num">${lift.id}</span><span class="lift-pill-name">${lift.name}</span></div>`,
      iconSize: [0, 0],
    });
    const m = L.marker([lift.y, lift.x], { icon, riseOnHover: true }).addTo(liftLayer);
    m.on('click', () => openLiftSheet(lift));
    markerById.set(String(lift.id), { marker: m, lift });
  }

  // Toggle full lift names vs compact numbers
  const btnLabels = document.getElementById('btn-labels');
  let showLabels = true;
  btnLabels.addEventListener('click', () => {
    showLabels = !showLabels;
    btnLabels.classList.toggle('active', showLabels);
    document.body.classList.toggle('labels-hidden', !showLabels);
  });

  // =========================================================================
  // 4. LIFT DETAIL BOTTOM SHEET & LIVE OPENING STATUS
  // =========================================================================
  const liftSheet = document.getElementById('lift-sheet');
  document.getElementById('sheet-close').addEventListener('click', () => {
    liftSheet.classList.add('hidden');
  });

  function computeLiftStatus(hoursStr) {
    if (!hoursStr || hoursStr === 'SN') {
      return { text: 'Selon enneigement (SN)', cls: 'status-soon' };
    }
    const m = hoursStr.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
    if (!m) return { text: hoursStr, cls: '' };
    const now = new Date();
    const curMin = now.getHours() * 60 + now.getMinutes();
    const openMin = parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    const closeMin = parseInt(m[3], 10) * 60 + parseInt(m[4], 10);

    if (curMin < openMin) return { text: `Ouvre à ${m[1]}:${m[2]}`, cls: 'status-closed' };
    if (curMin >= closeMin) return { text: `Fermé (${m[3]}:${m[4]})`, cls: 'status-closed' };
    const rem = closeMin - curMin;
    if (rem <= 45) return { text: `Ferme dans ${rem} min !`, cls: 'status-soon' };
    return { text: `Ouvert (jusqu'à ${m[3]}:${m[4]})`, cls: 'status-open' };
  }

  function openLiftSheet(lift) {
    const sector = sectors[lift.sector];
    const numEl = document.getElementById('sheet-num');
    numEl.textContent = lift.id;
    numEl.style.background = sector.color;
    document.getElementById('sheet-name').textContent = lift.name;
    document.getElementById('sheet-sector').textContent = sector.title;
    document.getElementById('sheet-type').textContent = `${lift.typeFr} (${lift.type})`;
    document.getElementById('sheet-hours').textContent = lift.hours;
    document.getElementById('sheet-ped').textContent = lift.ped ? 'Oui — Piétons autorisés (P)' : 'Skieurs uniquement';

    const st = computeLiftStatus(lift.hours);
    const stEl = document.getElementById('sheet-status');
    stEl.textContent = st.text;
    stEl.className = st.cls;

    liftSheet.classList.remove('hidden');
  }

  // =========================================================================
  // 5. SECTOR QUICK-JUMP CHIPS & SEARCH
  // =========================================================================
  const sectorChips = document.getElementById('sector-chips');
  for (const s of Object.values(sectors)) {
    const btn = document.createElement('button');
    btn.className = 'chip';
    btn.dataset.sector = s.id;
    btn.textContent = s.shortTitle;
    btn.style.borderLeft = `4px solid ${s.color}`;
    sectorChips.appendChild(btn);
  }

  sectorChips.addEventListener('click', (e) => {
    const btn = e.target.closest('.chip');
    if (!btn) return;
    sectorChips.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
    btn.classList.add('active');
    const secId = btn.dataset.sector;
    if (secId === 'all') {
      map.flyToBounds(bounds, { duration: 0.6 });
    } else if (sectors[secId]) {
      map.flyToBounds(sectors[secId].bounds, { duration: 0.6, padding: [20, 20] });
    }
  });

  document.getElementById('btn-reset').addEventListener('click', () => {
    sectorChips.querySelectorAll('.chip').forEach((c) => c.classList.toggle('active', c.dataset.sector === 'all'));
    map.flyToBounds(bounds, { duration: 0.6 });
  });

  // Search bar
  const searchInput = document.getElementById('search-input');
  const searchResults = document.getElementById('search-results');
  const searchClear = document.getElementById('search-clear');

  function norm(s) {
    return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  }

  function renderSearch(q) {
    const clean = norm(q).trim();
    searchClear.classList.toggle('hidden', !clean);
    if (!clean) {
      searchResults.classList.add('hidden');
      return;
    }
    const hits = lifts.filter(
      (l) =>
        norm(l.name).includes(clean) ||
        norm(String(l.id)) === clean ||
        norm(sectors[l.sector].title).includes(clean)
    ).slice(0, 12);

    if (hits.length === 0) {
      searchResults.innerHTML = `<div class="search-item"><div class="search-sub">Aucune remontée trouvée pour « ${q} »</div></div>`;
    } else {
      searchResults.innerHTML = hits
        .map((l) => {
          const s = sectors[l.sector];
          return `
            <div class="search-item" data-id="${l.id}">
              <span class="search-num" style="background:${s.color}">${l.id}</span>
              <div class="search-main">
                <div class="search-name">${l.name}</div>
                <div class="search-sub">${s.shortTitle} • ${l.typeFr} • ${l.hours}</div>
              </div>
            </div>`;
        })
        .join('');
    }
    searchResults.classList.remove('hidden');
  }

  searchInput.addEventListener('input', (e) => renderSearch(e.target.value));
  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    renderSearch('');
    searchInput.focus();
  });
  searchResults.addEventListener('click', (e) => {
    const item = e.target.closest('.search-item');
    if (!item || !item.dataset.id) return;
    const entry = markerById.get(item.dataset.id);
    if (!entry) return;
    searchResults.classList.add('hidden');
    searchInput.blur();
    map.flyTo([entry.lift.y, entry.lift.x], 0.75, { duration: 0.65 });
    openLiftSheet(entry.lift);
  });

  map.on('click', () => {
    searchResults.classList.add('hidden');
  });

  // =========================================================================
  // 6. REAL-TIME GPS TRACKING & DEMO SIMULATOR
  // =========================================================================
  const btnGps = document.getElementById('btn-gps');
  const gpsBanner = document.getElementById('gps-banner');
  const gpsBannerText = document.getElementById('gps-banner-text');

  let watchId = null;
  let gpsMarker = null;
  let gpsAccuracyCircle = null;
  let followGps = false;
  let isDemo = false;

  const gpsIcon = L.divIcon({
    className: 'gps-beacon-wrap',
    html: '<div class="gps-beacon"><div class="gps-pulse"></div><div class="gps-core"></div></div>',
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });

  function showGpsBanner(text, mode = '') {
    gpsBanner.className = `gps-banner ${mode}`;
    gpsBannerText.textContent = text;
    gpsBanner.classList.remove('hidden');
  }

  function updateGpsPosition(lat, lon, accuracyMeters = 15, altitude = null, demoLabel = null) {
    const proj = gpsToMap(lat, lon);
    if (!proj.inside) {
      showGpsBanner(
        `Hors du domaine Vialattea (${lat.toFixed(4)}, ${lon.toFixed(4)}) — essaie le mode Démo !`,
        'error'
      );
      return;
    }

    if (!gpsMarker) {
      gpsMarker = L.marker([proj.y, proj.x], { icon: gpsIcon, zIndexOffset: 2000 }).addTo(map);
    } else {
      gpsMarker.setLatLng([proj.y, proj.x]);
    }

    // Approximate map pixels per meter (~0.24 px/m on panoramic view)
    const radiusPx = Math.max(18, Math.min(140, accuracyMeters * 0.35));
    if (!gpsAccuracyCircle) {
      gpsAccuracyCircle = L.circle([proj.y, proj.x], {
        radius: radiusPx,
        color: '#0284c7',
        weight: 1.5,
        fillColor: '#38bdf8',
        fillOpacity: 0.16,
      }).addTo(map);
    } else {
      gpsAccuracyCircle.setLatLng([proj.y, proj.x]);
      gpsAccuracyCircle.setRadius(radiusPx);
    }

    const nearest = findNearestLift(proj.x, proj.y);
    const altStr = altitude != null ? ` • ${Math.round(altitude)} m` : '';
    const nearStr = nearest ? ` • Près de [${nearest.id}] ${nearest.name}` : '';
    if (demoLabel) {
      showGpsBanner(`DÉMO : ${demoLabel}${nearStr}`, 'demo');
    } else {
      showGpsBanner(`GPS ±${Math.round(accuracyMeters)} m${altStr}${nearStr}`);
    }

    if (followGps) {
      map.flyTo([proj.y, proj.x], Math.max(map.getZoom(), 0.5), { duration: 0.65 });
      followGps = false;
    }
  }

  function startRealGps() {
    if (!('geolocation' in navigator)) {
      showGpsBanner('GPS non disponible sur ce navigateur', 'error');
      return;
    }
    stopDemo();
    followGps = true;
    btnGps.classList.add('tracking');
    showGpsBanner('Acquisition du signal GPS…');

    if (watchId !== null) {
      navigator.geolocation.clearWatch(watchId);
    }
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        updateGpsPosition(
          pos.coords.latitude,
          pos.coords.longitude,
          pos.coords.accuracy,
          pos.coords.altitude,
          null
        );
      },
      (err) => {
        const msg =
          err.code === 1
            ? 'Autorisation GPS refusée (active la localisation)'
            : err.code === 2
            ? 'Signal GPS indisponible (teste le mode Démo)'
            : 'Délai GPS dépassé';
        showGpsBanner(msg, 'error');
        btnGps.classList.remove('tracking');
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 }
    );
  }

  btnGps.addEventListener('click', () => {
    startRealGps();
  });

  // Demo mode UI
  const btnDemo = document.getElementById('btn-demo');
  const demoPanel = document.getElementById('demo-panel');
  const demoList = document.getElementById('demo-list');
  const demoStop = document.getElementById('demo-stop');

  function stopDemo() {
    isDemo = false;
    btnDemo.classList.remove('active');
    demoStop.classList.add('hidden');
  }

  demoSpots.forEach((spot) => {
    const b = document.createElement('button');
    b.className = 'demo-spot-btn';
    b.textContent = `📍 ${spot.name}`;
    b.addEventListener('click', () => {
      if (watchId !== null) {
        navigator.geolocation.clearWatch(watchId);
        watchId = null;
        btnGps.classList.remove('tracking');
      }
      isDemo = true;
      followGps = true;
      btnDemo.classList.add('active');
      demoStop.classList.remove('hidden');
      demoPanel.classList.add('hidden');
      updateGpsPosition(spot.lat, spot.lon, 12, null, spot.name);
    });
    demoList.appendChild(b);
  });

  btnDemo.addEventListener('click', () => demoPanel.classList.toggle('hidden'));
  document.getElementById('demo-close').addEventListener('click', () => demoPanel.classList.add('hidden'));
  demoStop.addEventListener('click', () => {
    stopDemo();
    if (gpsMarker) { map.removeLayer(gpsMarker); gpsMarker = null; }
    if (gpsAccuracyCircle) { map.removeLayer(gpsAccuracyCircle); gpsAccuracyCircle = null; }
    gpsBanner.classList.add('hidden');
    demoPanel.classList.add('hidden');
  });

  // =========================================================================
  // 7. SERVICE WORKER REGISTRATION (100% OFFLINE SUPPORT)
  // =========================================================================
  const toast = document.getElementById('toast');
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.remove('hidden');
    setTimeout(() => toast.classList.add('hidden'), 3200);
  }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').then(() => {
      showToast('Carte Vialattea prête hors-ligne ✓');
    }).catch(() => {});
  }
})();
