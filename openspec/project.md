# SDD Init — D:\mch_crm_full (BizControl / Miss Chulerías CRM)

Change objetivo: `crm-documentation-hub`
Fecha init: 2026-09-16 · Modo artefactos: openspec (no existía previamente; creado por esta fase)
Idioma de artefactos: Español (el sitio documental objetivo está en español).

## Stack detectado

### Backend (`server/`)
- Node.js >= 18, CommonJS
- Express 5, better-sqlite3 (multi-DB: `inventory.db`, `crm.db`, `mch.db`, `pos.db`, `mch_control.db`), multer, sharp, nodemailer, adm-zip/archiver/unzipper
- Entry: `server/index.js`; rutas modulares (`routes_admin_period.js`, `routes_banker.js`, `entry_docs.js`, etc.)
- Dev: nodemon

### Frontend (`client/`)
- React 19 + Vite + react-router-dom 7
- Tailwind CSS 4 + tailwindcss-animate
- three.js / @react-three/fiber+drei, framer-motion, gsap, recharts, lucide-react, react-icons
- Offline: idb (IndexedDB), wa-sqlite (PWA offline-first con QR sync)
- jsPDF + jspdf-autotable, xlsx, html5-qrcode, qrcode.react
- ESLint 9 (flat config `eslint.config.js`, react-hooks plugin)
- Build: `npm run build` (Vite) · Lint: `npm run lint` (solo client)

### Orquestación (raíz `package.json`)
- `npm test` = `node --check server/index.js && cd client && npm run build` (sintaxis + build como "test")
- `npm run dev` (concurrently server+client, client en :5173)

## Capacidades de testing

- **No hay suite de tests unitarios** (`server` test script = error placeholder).
- Verificación real disponible:
  1. `npm test` (root): syntax-check backend + build Vite del client
  2. `cd client && npm run lint`
  3. Scripts Playwright ad-hoc en raíz (`test_login_suite.mjs`, `test_playwright_runner.mjs`) — requieren `localhost:5173` corriendo y Playwright instalado en `D:/J work/Trading/node_modules` (path externo hardcodeado)
  4. Snapshots QA manuales en `qa/` (01–14: login, POS, carrito, pagos, gastos)
- **strict_tdd: false** — Modo TDD estándar. Verificación por build + lint + Playwright manual.

## Convenciones del proyecto

- Commits: conventional commits, SIN atribución de AI ("Co-Authored-By" prohibido).
- Prohibido: build post-cambio (`npm run build` solo para verificación manual bajo demanda).
- No modificar código funcional del CRM sin cambio SDD aprobado.
- Reglas de negocio offline-first: delta sync, auth cerrada, POS con cola IndexedDB (ver skills crm-* / pwa-offline-*).
- Documentación histórica ya existente en `docs/` (cronología, matrices `_mat_*.md`, HTMLs previos `CRM_Atlas_Completo.html`, `CRM_Evolucion_Interactiva.html`, PDF ejecutivo) — insumo principal para `crm-documentation-hub`.

## Estado openspec

- `openspec/` NO existía antes de esta fase → creado ahora (bootstrap, sin tocar artefactos previos).
- Estructura: `openspec/project.md`, `openspec/changes/`, `openspec/specs/`.

## Riesgos / notas para fases siguientes

- `docs/` ya tiene ~20+ archivos de evolución histórica; el change debe decidir si migra/reemplaza los HTML previos o convive.
- Tests E2E Playwright dependen de un path externo (`D:/J work/Trading`) — frágil.
- Espejos de DB y backups en `server/` conviven con código; no tocar.
