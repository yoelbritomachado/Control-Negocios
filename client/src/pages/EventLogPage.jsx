/**
 * Visor del Registro de Sucesos (EVENT LOG v2) — solo administradores.
 * Ruta: /admin/logs
 *
 * Muestra el log unificado backend+frontend (server/logs/app.log en JSON-lines):
 *  - clics (UI_CLICK), navegaciones (NAV), peticiones HTTP, errores de API y de JS.
 *  - Filtros por nivel, contexto, texto, correlation-id y rango de fechas.
 *  - "Ver cadena": filtra por el correlation-id de una fila y muestra la
 *    secuencia completa clic -> petición -> respuesta/error del servidor.
 *  - Exportar a JSON / CSV.
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import api from '../api';

const LEVELS = ['INFO', 'CLICK', 'WARN', 'ERROR'];

const levelStyle = (lvl) => {
  switch (String(lvl).toUpperCase()) {
    case 'ERROR': return { background: '#fee2e2', color: '#b91c1c', border: '1px solid #fecaca' };
    case 'WARN': return { background: '#fef3c7', color: '#92400e', border: '1px solid #fde68a' };
    case 'CLICK': return { background: '#e0e7ff', color: '#3730a3', border: '1px solid #c7d2fe' };
    default: return { background: '#f1f5f9', color: '#475569', border: '1px solid #e2e8f0' };
  }
};

function fmtTs(ts) {
  if (!ts) return '—';
  try {
    const d = new Date(ts);
    return d.toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  } catch (_) { return ts; }
}

function toCSV(rows) {
  const esc = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const head = ['ts', 'level', 'ctx', 'msg', 'cid', 'session', 'user', 'path'];
  const lines = [head.join(',')];
  for (const r of rows) {
    lines.push([r.ts, r.level, r.ctx, r.msg, r.cid, r.session, r.userName || r.user, r.path].map(esc).join(','));
  }
  return lines.join('\n');
}

export default function EventLogPage() {
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [files, setFiles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [auto, setAuto] = useState(true);
  const [detail, setDetail] = useState(null);
  const [f, setF] = useState({ levels: [], ctx: '', q: '', cid: '', from: '', to: '', file: 'app.log', limit: '500' });
  const timer = useRef(null);

  const fetchLogs = useCallback(async () => {
    setLoading(true);
    try {
      const params = {
        level: f.levels.join(','),
        ctx: f.ctx, q: f.q, cid: f.cid,
        from: f.from, to: f.to,
        file: f.file, limit: f.limit, order: 'desc'
      };
      const res = await api.get('/logs', { params });
      setLogs(res.data.logs || []);
      setTotal(res.data.total ?? (res.data.logs || []).length);
    } catch (e) {
      console.error('[EventLog] Error cargando logs:', e);
    } finally {
      setLoading(false);
    }
  }, [f]);

  useEffect(() => {
    api.get('/logs/files').then(r => setFiles(r.data.files || [])).catch(() => {});
  }, []);

  useEffect(() => {
    fetchLogs();
    if (timer.current) clearInterval(timer.current);
    if (auto) timer.current = setInterval(fetchLogs, 5000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [fetchLogs, auto]);

  const toggleLevel = (lv) => {
    setF(prev => ({
      ...prev,
      levels: prev.levels.includes(lv) ? prev.levels.filter(x => x !== lv) : [...prev.levels, lv]
    }));
  };

  const setField = (k, v) => setF(prev => ({ ...prev, [k]: v }));

  const clearFilters = () => setF({ levels: [], ctx: '', q: '', cid: '', from: '', to: '', file: 'app.log', limit: '500' });

  const download = (name, content, type) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  };

  return (
    <div style={{ padding: 16, maxWidth: 1400, margin: '0 auto' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontSize: 20 }}>Registro de Sucesos</h2>
        <span style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))' }}>
          {loading ? 'Cargando…' : `${logs.length} mostrados / ${total} coinciden`}
        </span>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 4 }}>
            <input type="checkbox" checked={auto} onChange={e => setAuto(e.target.checked)} /> Auto (5s)
          </label>
          <button onClick={fetchLogs} style={btn}>Actualizar</button>
          <button onClick={() => download('eventlog.json', JSON.stringify(logs, null, 2), 'application/json')} style={btn}>JSON</button>
          <button onClick={() => download('eventlog.csv', toCSV(logs), 'text/csv')} style={btn}>CSV</button>
        </div>
      </div>

      {/* Filtros */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12, padding: 10, background: 'hsl(var(--muted))', borderRadius: 8, border: '1px solid hsl(var(--border))' }}>
        <div style={{ display: 'flex', gap: 4 }}>
          {LEVELS.map(lv => (
            <button key={lv} onClick={() => toggleLevel(lv)}
              style={{ ...btn, ...(f.levels.includes(lv) ? { background: 'hsl(var(--primary))', color: 'hsl(var(--primary-foreground))', borderColor: 'hsl(var(--primary))' } : {}) }}>
              {lv}
            </button>
          ))}
        </div>
        <input placeholder="Contexto (ej. UI_CLICK, API_ERROR)" value={f.ctx} onChange={e => setField('ctx', e.target.value)} style={inp} />
        <input placeholder="Buscar texto…" value={f.q} onChange={e => setField('q', e.target.value)} style={{ ...inp, minWidth: 180 }} />
        <input placeholder="Correlation ID" value={f.cid} onChange={e => setField('cid', e.target.value)} style={{ ...inp, fontFamily: 'monospace', minWidth: 200 }} title="Pega aquí un correlation-id para ver la cadena completa clic → petición → error" />
        <input type="datetime-local" value={f.from} onChange={e => setField('from', e.target.value)} style={inp} title="Desde" />
        <input type="datetime-local" value={f.to} onChange={e => setField('to', e.target.value)} style={inp} title="Hasta" />
        <select value={f.file} onChange={e => setField('file', e.target.value)} style={inp} title="Archivo de log">
          {files.length === 0 && <option value="app.log">app.log</option>}
          {files.map(x => <option key={x.name} value={x.name}>{x.name} ({Math.round(x.size / 1024)} KB)</option>)}
        </select>
        <select value={f.limit} onChange={e => setField('limit', e.target.value)} style={inp}>
          <option value="200">200</option>
          <option value="500">500</option>
          <option value="1000">1000</option>
          <option value="2000">2000</option>
        </select>
        <button onClick={clearFilters} style={btn}>Limpiar</button>
      </div>

      {f.cid && (
        <div style={{ marginBottom: 10, padding: 8, background: 'color-mix(in srgb, hsl(var(--info)) 14%, transparent)', border: '1px solid hsl(var(--info))', borderRadius: 8, fontSize: 13 }}>
          Viendo la cadena completa del correlation-id <code style={{ fontFamily: 'monospace' }}>{f.cid}</code>
          {' '}<button onClick={() => setField('cid', '')} style={btnSm}>Quitar filtro</button>
        </div>
      )}

      {/* Tabla */}
      <div style={{ overflowX: 'auto', border: '1px solid hsl(var(--border))', borderRadius: 8 }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr style={{ background: 'hsl(var(--muted))', textAlign: 'left' }}>
              <th style={th}>Hora</th>
              <th style={th}>Nivel</th>
              <th style={th}>Contexto</th>
              <th style={th}>Suceso</th>
              <th style={th}>Usuario</th>
              <th style={th}>Corr. ID</th>
              <th style={th}></th>
            </tr>
          </thead>
          <tbody>
            {logs.map((r, i) => (
              <tr key={i} style={{ borderTop: '1px solid hsl(var(--border))', cursor: 'pointer' }} onClick={() => setDetail(r)}>
                <td style={td}>{fmtTs(r.ts)}</td>
                <td style={td}><span style={{ ...badge, ...levelStyle(r.level) }}>{r.level}</span></td>
                <td style={{ ...td, fontFamily: 'monospace', fontSize: 11 }}>{r.ctx}</td>
                <td style={{ ...td, maxWidth: 520, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.msg}>{r.msg}</td>
                <td style={td}>{r.userName || r.user || '—'}</td>
                <td style={{ ...td, fontFamily: 'monospace', fontSize: 11 }}>
                  {r.cid ? (
                    <span title="Clic para ver la cadena completa" style={{ color: 'hsl(var(--info))', textDecoration: 'underline', cursor: 'pointer' }}
                      onClick={(e) => { e.stopPropagation(); setField('cid', r.cid); }}>
                      {String(r.cid).slice(0, 8)}…
                    </span>
                  ) : '—'}
                </td>
                <td style={td}>
                  {r.cid && (
                    <button style={btnSm} onClick={(e) => { e.stopPropagation(); setField('cid', r.cid); }}>Ver cadena</button>
                  )}
                </td>
              </tr>
            ))}
            {logs.length === 0 && !loading && (
              <tr><td colSpan={7} style={{ ...td, textAlign: 'center', color: 'hsl(var(--muted-foreground))', padding: 24 }}>
                Sin sucesos. Interactúa con el sistema (clics, ventas, etc.) y aparecerán aquí.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Detalle */}
      {detail && (
        <div style={overlay} onClick={() => setDetail(null)}>
          <div style={modal} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
              <span style={{ ...badge, ...levelStyle(detail.level) }}>{detail.level}</span>
              <code style={{ fontSize: 12 }}>{detail.ctx}</code>
              <span style={{ marginLeft: 'auto', fontSize: 12, color: 'hsl(var(--muted-foreground))' }}>{fmtTs(detail.ts)}</span>
              <button onClick={() => setDetail(null)} style={btn}>Cerrar</button>
            </div>
            <div style={{ fontSize: 13, marginBottom: 8 }}><strong>Mensaje:</strong> {detail.msg}</div>
            <div style={{ fontSize: 12, color: 'hsl(var(--muted-foreground))', marginBottom: 8, display: 'flex', gap: 12, flexWrap: 'wrap' }}>
              <span><strong>Usuario:</strong> {detail.userName || detail.user || '—'}</span>
              <span><strong>Sesión:</strong> <code>{detail.session || '—'}</code></span>
              <span><strong>Pantalla:</strong> <code>{detail.path || '—'}</code></span>
            </div>
            {detail.cid && (
              <div style={{ marginBottom: 8 }}>
                <strong style={{ fontSize: 12 }}>Correlation ID:</strong>{' '}
                <code style={{ fontSize: 12 }}>{detail.cid}</code>{' '}
                <button style={btnSm} onClick={() => { setField('cid', detail.cid); setDetail(null); }}>Ver cadena completa</button>
              </div>
            )}
            <strong style={{ fontSize: 12 }}>Detalles técnicos:</strong>
            <pre style={{ background: '#0f172a', color: '#e2e8f0', padding: 12, borderRadius: 8, fontSize: 11, overflow: 'auto', maxHeight: 320 }}>
              {JSON.stringify(detail.details || {}, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}

const btn = { padding: '6px 10px', borderRadius: 6, border: '1px solid hsl(var(--border))', background: 'hsl(var(--card))', color: 'hsl(var(--card-foreground))', cursor: 'pointer', fontSize: 12 };
const btnSm = { ...btn, padding: '3px 8px', fontSize: 11 };
const inp = { padding: '6px 8px', borderRadius: 6, border: '1px solid hsl(var(--input))', fontSize: 12, background: 'hsl(var(--card))', color: 'hsl(var(--card-foreground))', colorScheme: 'light dark' };
const th = { padding: '8px 10px', fontSize: 11, textTransform: 'uppercase', color: 'hsl(var(--muted-foreground))', letterSpacing: 0.4 };
const td = { padding: '7px 10px', verticalAlign: 'top' };
const badge = { display: 'inline-block', padding: '2px 8px', borderRadius: 999, fontSize: 11, fontWeight: 600 };
const overlay = { position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: 16 };
const modal = { background: 'hsl(var(--card))', color: 'hsl(var(--card-foreground))', border: '1px solid hsl(var(--border))', borderRadius: 12, padding: 16, maxWidth: 760, width: '100%', maxHeight: '90vh', overflow: 'auto' };
