# Requisitos: Entradas avanzadas

## SHALL integrar capacidades en `/entradas`
La ruta existente SHALL ofrecer búsqueda, filtros por etiqueta/precio/estado, vistas lista y cuadrícula, resumen financiero, alta/edición con imágenes, revisión de coincidencias y exportación Excel/PDF usando componentes y API del CRM; SHALL NOT incrustar ni ejecutar la app externa.

### Scenario: usuario abre Entradas
- GIVEN una sesión CRM autorizada y una empresa activa
- WHEN navega a `/entradas`
- THEN ve únicamente documentos/productos de esa empresa y las capacidades avanzadas integradas.

## SHALL limitar el destino por empresa y tipo
El selector SHALL listar solo inventarios activos `type='warehouse'` cuya `company_id` sea la empresa activa. El servidor SHALL volver a validar empresa, estado y tipo; SHALL rechazar kioscos/POS aunque el cliente envíe su ID.

### Scenario: payload manipulado apunta a un POS
- GIVEN un editor autenticado en la empresa A
- WHEN intenta crear/aplicar hacia un kiosco o warehouse de la empresa B
- THEN la API responde 403/422 y no escribe documento, líneas ni stock.

## SHALL persistir contexto confiable
Cada documento SHALL persistir `company_id` y `destination_inventory_id`. `business` SHALL derivarse en servidor desde el destino/empresa y SHALL ignorarse cualquier valor enviado por el cliente.

### Scenario: cliente falsifica business
- WHEN envía `business='OTRO'` con un warehouse válido
- THEN el documento guarda el business derivado por el CRM.

## SHALL aplicar documento, líneas y stock atómicamente
La confirmación SHALL validar todas las líneas y ejecutar documento, líneas, movimientos y `product_inventory` en una transacción. Cualquier error SHALL revertir todo. Una `idempotency_key` única por empresa SHALL devolver el resultado previo en reintentos equivalentes y rechazar payloads diferentes.

### Scenario: reintento tras timeout
- WHEN el mismo request se reenvía con igual clave y payload
- THEN existe un solo documento y un solo efecto de stock.

## SHALL mantener desconocidos pendientes
Una línea sin `product_id` confirmado SHALL guardar estado `pending`, candidatos y datos originales; SHALL NOT crear producto ni aplicar stock. El documento SHALL permanecer `pending_review` hasta resolver, descartar explícitamente o corregir todas esas líneas.

### Scenario: archivo contiene producto desconocido
- THEN la línea queda revisable y el stock permanece sin cambios.

## SHALL proteger documentos aplicados
Un documento `applied` SHALL NOT admitir hard delete ni edición destructiva. Correcciones SHALL producir ajuste/reversión transaccional con motivo, usuario y timestamps, sin stock negativo. Borradores no aplicados podrán archivarse mediante soft delete.

### Scenario: usuario elimina una entrada aplicada
- THEN la API rechaza DELETE físico y ofrece anulación/reversión auditada.

## SHALL preservar legacy sin stock
Documentos `source='legacy'` SHALL ser consultables/editables solo como historia compatible, pero ninguna edición, resolución, aplicación o anulación SHALL modificar `product_inventory`.

### Scenario: se edita una línea legacy
- THEN cambia el registro histórico permitido y el stock queda idéntico.