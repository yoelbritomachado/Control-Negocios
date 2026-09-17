# spec: doc-hub-shell

## Requisitos

### Req: Layout multipágina navegable
El hub DEBE ser una web estática multipágina (index + páginas por sección) con menú lateral y navegación interna coherente entre todas las páginas.

#### Escenario: Navegación interna completa
- **GIVEN** cualquier página del hub abierta en el navegador
- **WHEN** el usuario selecciona un enlace del menú lateral o interno
- **THEN** la página destino carga dentro del hub SIN modificar rutas ni código del CRM

### Req: Funcionamiento 100% offline
El hub DEBE abrirse y navegarse completamente sin red. NO DEPENDE de CDNs, fuentes remotas ni APIs externas.

#### Escenario: Navegación sin conexión
- **GIVEN** el equipo SIN conexión a internet
- **WHEN** el usuario abre el index y navega todas las páginas
- **THEN** todo el contenido, estilos e interacciones funcionan sin errores de red

### Req: Buscador funcional
El hub DEBE incluir un buscador indexado localmente que DEBE devolver resultados de secciones y entradas relevantes.

#### Escenario: Búsqueda por término
- **GIVEN** el index cargado offline
- **WHEN** el usuario busca un término presente en el contenido
- **THEN** se listan las secciones coincidentes y cada resultado abre su página
