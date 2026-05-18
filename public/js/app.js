'use strict';

const socket = io();

// ── Mapas ────────────────────────────────────────────────────────
const SENSOR_LABELS = {
  puerta_principal: 'Puerta Principal',
  sala_principal:   'Sala Principal',
  patio_trasero:    'Patio Trasero',
  puerta_trasera:   'Puerta Trasera',
  sistema:          'Sistema',
};

const SENSOR_ORDER = ['puerta_principal', 'sala_principal', 'patio_trasero', 'puerta_trasera'];

// ── Estado ───────────────────────────────────────────────────────
const eventCounts = { puerta_principal: 0, sala_principal: 0, patio_trasero: 0, puerta_trasera: 0 };
const typeCounts  = { MAG: 0, PIR: 0 };
const timeline    = [];

// ── Paleta light ─────────────────────────────────────────────────
const C = {
  border:  '#e2e8f0',
  text:    '#64748b',
  muted:   '#94a3b8',
  blue:    '#2563eb',
  rose:    '#f43f5e',
  red:     '#ef4444',
  emerald: '#10b981',
};

// ── Charts ───────────────────────────────────────────────────────
let barChart, areaChart, donutChart;

function initCharts() {
  barChart = new ApexCharts(document.getElementById('bar-chart'), {
    series: [{ name: 'Alertas', data: [0, 0, 0, 0] }],
    chart: {
      type: 'bar', height: 220,
      background: 'transparent',
      toolbar: { show: false },
      animations: { enabled: true, speed: 400 },
    },
    theme: { mode: 'light' },
    colors: [C.blue],
    plotOptions: {
      bar: { borderRadius: 4, columnWidth: '40%', dataLabels: { position: 'top' } },
    },
    dataLabels: {
      enabled: true,
      style: { fontSize: '11px', fontWeight: 600, colors: [C.text] },
      offsetY: -18,
    },
    xaxis: {
      categories: ['Puerta Ppal', 'Sala', 'Patio', 'Puerta Tras.'],
      labels: { style: { colors: C.text, fontSize: '11px', fontFamily: 'Inter' } },
      axisBorder: { show: false },
      axisTicks: { show: false },
    },
    yaxis: {
      labels: { style: { colors: C.muted, fontFamily: 'Inter' } },
      min: 0,
      forceNiceScale: true,
    },
    grid: { borderColor: C.border, strokeDashArray: 3, padding: { top: 8, right: 0, left: 0 } },
    tooltip: { theme: 'light', style: { fontFamily: 'Inter' } },
  });
  barChart.render();

  areaChart = new ApexCharts(document.getElementById('area-chart'), {
    series: [{ name: 'Alertas', data: [] }],
    chart: {
      type: 'area', height: 200,
      background: 'transparent',
      toolbar: { show: false },
      animations: { enabled: true, easing: 'linear', dynamicAnimation: { speed: 500 } },
    },
    theme: { mode: 'light' },
    colors: [C.blue],
    stroke: { curve: 'smooth', width: 1.5 },
    fill: {
      type: 'gradient',
      gradient: { shadeIntensity: 1, opacityFrom: 0.15, opacityTo: 0.01, stops: [0, 100] },
    },
    xaxis: {
      type: 'datetime',
      labels: { style: { colors: C.text, fontFamily: 'Inter', fontSize: '11px' }, datetimeUTC: false, format: 'HH:mm' },
      axisBorder: { show: false },
      axisTicks: { show: false },
    },
    yaxis: {
      labels: { style: { colors: C.muted, fontFamily: 'Inter' } },
      min: 0,
      forceNiceScale: true,
    },
    grid: { borderColor: C.border, strokeDashArray: 3 },
    dataLabels: { enabled: false },
    markers: { size: 3, colors: [C.blue], strokeColors: '#fff', strokeWidth: 2, hover: { size: 5 } },
    tooltip: { theme: 'light', x: { format: 'HH:mm' }, style: { fontFamily: 'Inter' } },
  });
  areaChart.render();

  donutChart = new ApexCharts(document.getElementById('donut-chart'), {
    series: [0, 0],
    chart: { type: 'donut', height: 220, background: 'transparent' },
    theme: { mode: 'light' },
    colors: [C.blue, C.rose],
    labels: ['Magnético', 'Movimiento'],
    legend: { position: 'bottom', labels: { colors: C.text }, fontSize: '12px', fontFamily: 'Inter' },
    plotOptions: {
      pie: {
        donut: {
          size: '70%',
          labels: {
            show: true,
            total: { show: true, label: 'Total', color: C.text, fontFamily: 'Inter', fontWeight: 600 },
          },
        },
      },
    },
    dataLabels: { enabled: false },
    tooltip: { theme: 'light', style: { fontFamily: 'Inter' } },
  });
  donutChart.render();
}

// ── Refresh ──────────────────────────────────────────────────────
function refreshBar() {
  barChart.updateSeries([{ name: 'Alertas', data: SENSOR_ORDER.map(s => eventCounts[s]) }]);
}

function refreshDonut() {
  donutChart.updateSeries([typeCounts.MAG, typeCounts.PIR]);
}

function refreshArea() {
  areaChart.updateSeries([{ name: 'Alertas', data: [...timeline] }]);
}

function pushTimeline(timestamp) {
  const m = new Date(timestamp);
  m.setSeconds(0, 0);
  const key = m.getTime();

  const point = timeline.find(p => p.x === key);
  if (point) {
    point.y++;
  } else {
    timeline.push({ x: key, y: 1 });
    timeline.sort((a, b) => a.x - b.x);
  }

  const cutoff = Date.now() - 60 * 60 * 1000;
  while (timeline.length && timeline[0].x < cutoff) timeline.shift();

  refreshArea();
}

// ── UI ───────────────────────────────────────────────────────────
function setZoneState(zona, activa) {
  const card  = document.getElementById(`card-${zona}`);
  if (!card) return;
  const dot   = card.querySelector('.zone-dot');
  const label = card.querySelector('.zone-status');

  if (activa) {
    card.style.borderColor     = '#fca5a5';
    card.style.backgroundColor = '#fff7f7';
    card.style.boxShadow       = '0 0 0 3px rgba(239,68,68,.06)';
    dot.style.background       = '#ef4444';
    dot.classList.add('animate-pulse');
    label.textContent          = 'Alerta';
    label.style.color          = '#dc2626';
    label.style.fontWeight     = '600';
  } else {
    card.style.borderColor     = '';
    card.style.backgroundColor = '';
    card.style.boxShadow       = '';
    dot.style.background       = '#10b981';
    dot.classList.remove('animate-pulse');
    label.textContent          = 'Sin actividad';
    label.style.color          = '#94a3b8';
    label.style.fontWeight     = '';
  }
}

function setSystemState(estado) {
  const badge = document.getElementById('system-badge');
  const dot   = document.getElementById('system-dot');
  const text  = document.getElementById('system-text');
  text.textContent = estado === 'ARMADO' ? 'Armado' : 'Desarmado';

  if (estado === 'ARMADO') {
    badge.style.cssText = 'display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:9999px;font-size:12px;font-weight:600;border:1px solid #fca5a5;background:#fff7f7;color:#dc2626;transition:all .3s';
    dot.style.background = '#ef4444';
    dot.classList.add('animate-pulse');
  } else {
    badge.style.cssText = 'display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border-radius:9999px;font-size:12px;font-weight:600;border:1px solid #a7f3d0;background:#f0fdf9;color:#059669;transition:all .3s';
    dot.style.background = '#10b981';
    dot.classList.remove('animate-pulse');
  }
}

function addEventRow(ev, prepend = true) {
  const tbody = document.getElementById('event-log');
  const tr    = document.createElement('tr');
  tr.className = 'hover:bg-slate-50 transition-colors duration-100';

  const time = new Date(ev.timestamp || ev.created_at)
    .toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const stateStyle = {
    ALERTA:    'color:#dc2626;font-weight:600',
    ARMADO:    'color:#2563eb;font-weight:600',
    DESARMADO: 'color:#059669;font-weight:500',
  }[ev.estado] || 'color:#94a3b8';

  tr.innerHTML = `
    <td class="py-3 px-5 text-xs font-mono text-slate-400">${time}</td>
    <td class="py-3 px-5 text-sm text-slate-700">${SENSOR_LABELS[ev.sensor] || ev.sensor}</td>
    <td class="py-3 px-5 text-xs text-slate-400">${ev.tipo || '—'}</td>
    <td class="py-3 px-5 text-sm" style="${stateStyle}">${ev.estado}</td>
  `;

  if (prepend) {
    tbody.insertBefore(tr, tbody.firstChild);
    while (tbody.children.length > 20) tbody.removeChild(tbody.lastChild);
  } else {
    tbody.appendChild(tr);
  }
}

function showNotification(ev) {
  if (ev.estado !== 'ALERTA') return;

  const container = document.getElementById('notifications');
  const n = document.createElement('div');
  n.className = 'notif-enter pointer-events-auto flex items-center gap-3 px-4 py-3 rounded-lg shadow-lg text-sm font-semibold';
  n.style.cssText = 'background:#fff;border:1px solid #fca5a5;color:#dc2626;';
  n.innerHTML = `
    <svg class="w-4 h-4 shrink-0 text-red-500" fill="currentColor" viewBox="0 0 20 20">
      <path fill-rule="evenodd" d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z" clip-rule="evenodd"/>
    </svg>
    <span>${SENSOR_LABELS[ev.sensor] || ev.sensor} · Alerta</span>
  `;

  container.appendChild(n);
  setTimeout(() => {
    n.style.transition = 'opacity .25s ease';
    n.style.opacity    = '0';
    setTimeout(() => n.remove(), 250);
  }, 5000);
}

// ── Socket.io ────────────────────────────────────────────────────
socket.on('init', ({ systemState, zoneState }) => {
  setSystemState(systemState);
  Object.entries(zoneState).forEach(([zona, activa]) => setZoneState(zona, activa));
});

socket.on('system_state', ({ estado })        => setSystemState(estado));
socket.on('zone_state',   ({ zona, activa })  => setZoneState(zona, activa));

socket.on('evento', (ev) => {
  if (ev.estado === 'ALERTA' && ev.sensor in eventCounts) {
    eventCounts[ev.sensor]++;
    refreshBar();

    if (ev.tipo in typeCounts) {
      typeCounts[ev.tipo]++;
      refreshDonut();
    }

    pushTimeline(ev.timestamp);
  }

  addEventRow(ev, true);
  showNotification(ev);
});

// ── Carga inicial ────────────────────────────────────────────────
async function loadInitialData() {
  try {
    const [statsRes, timelineRes, eventosRes] = await Promise.all([
      fetch('/api/stats/sensor'),
      fetch('/api/stats/timeline'),
      fetch('/api/eventos?limit=20'),
    ]);

    const stats   = await statsRes.json();
    const tlData  = await timelineRes.json();
    const eventos = await eventosRes.json();

    stats.forEach(row => {
      if (row.sensor in eventCounts) eventCounts[row.sensor] += row.total;
      if (row.tipo   in typeCounts)  typeCounts[row.tipo]    += row.total;
    });
    refreshBar();
    refreshDonut();

    tlData.forEach(row => timeline.push({ x: new Date(row.minuto).getTime(), y: row.total }));
    refreshArea();

    [...eventos].reverse().forEach(ev => addEventRow(ev, true));
  } catch (err) {
    console.error('Error cargando datos iniciales:', err);
  }
}

initCharts();
loadInitialData();
