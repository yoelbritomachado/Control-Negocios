# Tareas: Unicidad Nexus empresa

- [ ] 1.1 Añadir helper estable para el ID de nodo de empresa por `company_id`, con compatibilidad del ID canónico de Miss Chulerías.
- [ ] 1.2 Reconciliar grupos de nodos empresa duplicados durante sync: mantener uno, archivar extras y auditar la acción.
- [ ] 1.3 Sustituir `sedes: 3` por conteo de inventarios por company_id, preservando parent/posición manuales.
- [ ] 1.4 Modificar POST de nodos empresa para reutilizar el nodo canónico existente y evitar insertar IDs aleatorios duplicados.
- [ ] 2.1 Probar migración, sync repetido y POST idempotente en clon de laboratorio.
- [ ] 2.2 Aplicar en producción con transacción tras éxito de laboratorio.
- [ ] 2.3 Verificar `/api/nexus/nodes`, métricas y logs del servidor en vivo.
- [ ] 2.4 Actualizar `FIX_NEXUS_DUP_REAL.md` con respaldo, cambios y evidencia.
