require('dotenv').config();

const express         = require('express');
const { createServer } = require('http');
const { Server }      = require('socket.io');
const mqtt            = require('mqtt');
const { Pool }        = require('pg');
const path            = require('path');

const app        = express();
const httpServer = createServer(app);
const io         = new Server(httpServer);

// ── PostgreSQL ──────────────────────────────────────────────────
const pool = new Pool({
  host:     process.env.PG_HOST     || 'localhost',
  port:     parseInt(process.env.PG_PORT) || 5432,
  database: process.env.PG_DATABASE || 'alarma',
  user:     process.env.PG_USER     || 'postgres',
  password: process.env.PG_PASSWORD || '',
});

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS eventos (
      id         SERIAL PRIMARY KEY,
      sensor     VARCHAR(100) NOT NULL,
      tipo       VARCHAR(20)  NOT NULL,
      gpio       INTEGER,
      estado     VARCHAR(30)  NOT NULL,
      created_at TIMESTAMPTZ  DEFAULT NOW()
    )
  `);
  console.log('[DB] Tabla lista');
}

// ── Express ─────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

app.get('/api/eventos', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const { rows } = await pool.query(
      'SELECT * FROM eventos ORDER BY created_at DESC LIMIT $1',
      [limit]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/stats/sensor', async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT sensor, tipo, COUNT(*)::int AS total
      FROM eventos
      WHERE estado = 'ALERTA'
      GROUP BY sensor, tipo
      ORDER BY total DESC
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/stats/timeline', async (req, res) => {
  try {
    const { rows } = await pool.query(`
      SELECT
        date_trunc('minute', created_at) AS minuto,
        COUNT(*)::int                    AS total
      FROM eventos
      WHERE estado = 'ALERTA'
        AND created_at > NOW() - INTERVAL '60 minutes'
      GROUP BY minuto
      ORDER BY minuto
    `);
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Estado actual del sistema (para carga inicial en App Inventor)
app.get('/api/estado', (req, res) => {
  res.type('text/plain').send(systemState);
});

// Endpoint para App Inventor (devuelve JSON array de strings legibles)
app.get('/api/eventos-app', async (req, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const { rows } = await pool.query(
      'SELECT sensor, tipo, estado, created_at FROM eventos ORDER BY created_at DESC LIMIT $1',
      [limit]
    );
    const LABELS = {
      puerta_principal: 'Puerta Ppal',
      sala_principal:   'Sala',
      patio_trasero:    'Patio',
      puerta_trasera:   'Puerta Tras.',
      sistema:          'Sistema',
    };
    const lines = rows.map(r => {
      const hora = new Date(r.created_at).toLocaleTimeString('es-CO', {
        hour: '2-digit', minute: '2-digit', timeZone: 'America/Bogota',
      });
      return `${hora} · ${LABELS[r.sensor] || r.sensor} · ${r.estado}`;
    });
    res.json(lines);
  } catch (err) {
    res.status(500).json([]);
  }
});

// ── Estado en memoria ───────────────────────────────────────────
let systemState = 'DESARMADO';
const zoneState = { zona1: false, zona2: false, zona3: false, zona4: false };

const SENSOR_ZONE = {
  puerta_principal: 'zona1',
  sala_principal:   'zona2',
  patio_trasero:    'zona3',
  puerta_trasera:   'zona4',
};

// ── MQTT ────────────────────────────────────────────────────────
const mqttClient = mqtt.connect(
  `mqtts://${process.env.MQTT_HOST}:${process.env.MQTT_PORT || 8883}`,
  {
    username: process.env.MQTT_USER,
    password: process.env.MQTT_PASS,
  }
);

mqttClient.on('connect', () => {
  const topic = process.env.MQTT_TOPIC || 'alarma/eventos';
  console.log('[MQTT] Conectado — suscrito a', topic);
  mqttClient.subscribe(topic);
});

mqttClient.on('message', async (_topic, message) => {
  let ev;
  try { ev = JSON.parse(message.toString()); } catch { return; }

  const ts = new Date();

  if (ev.sensor === 'sistema') {
    systemState = ev.estado;
    io.emit('system_state', { estado: systemState });
  }

  const zone = SENSOR_ZONE[ev.sensor];
  if (zone && ev.estado === 'ALERTA') {
    zoneState[zone] = true;
    io.emit('zone_state', { zona: zone, activa: true });

    setTimeout(() => {
      zoneState[zone] = false;
      io.emit('zone_state', { zona: zone, activa: false });
    }, 4000);
  }

  try {
    const gpio = (typeof ev.gpio === 'number' && ev.gpio >= 0) ? ev.gpio : null;
    await pool.query(
      'INSERT INTO eventos (sensor, tipo, gpio, estado) VALUES ($1, $2, $3, $4)',
      [ev.sensor, ev.tipo, gpio, ev.estado]
    );
  } catch (err) {
    console.error('[DB] Error insertando:', err.message);
  }

  io.emit('evento', { ...ev, timestamp: ts.toISOString() });
  console.log('[MQTT]', ev.sensor, '->', ev.estado);
});

mqttClient.on('error', (err) => console.error('[MQTT] Error:', err.message));

// ── Socket.io ───────────────────────────────────────────────────
io.on('connection', (socket) => {
  console.log('[WS] Cliente conectado:', socket.id);
  socket.emit('init', { systemState, zoneState });
  socket.on('disconnect', () => console.log('[WS] Cliente desconectado:', socket.id));
});

// ── Arranque ────────────────────────────────────────────────────
const PORT = parseInt(process.env.PORT) || 3000;

initDB()
  .then(() => httpServer.listen(PORT, () => {
    console.log(`[WEB] Servidor en http://localhost:${PORT}`);
  }))
  .catch((err) => {
    console.error('[DB] Error inicializando:', err.message);
    process.exit(1);
  });
