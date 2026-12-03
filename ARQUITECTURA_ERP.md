# Arquitectura Técnica — Bench App V3 (ERP Ingeniería Bench)

**Stack:** React 19 + TypeScript (`strict: true`) + Vite 8 (Rolldown) + Tailwind CSS v4 + Firebase v13 (Auth + Firestore con caché persistente multi-pestaña).  
**Despliegue:** GitHub Actions (`.github/workflows/deploy.yml`) → build `dist/` → `rsync`/SSH con `known_hosts` al VPS (`ingenieriabench.mx`).  
**Ruteo:** SPA basada en estado (`activeView: ModuloApp` en `src/App.tsx`) con carga diferida (`React.lazy` + `Suspense`) por módulo y `import('xlsx')` dinámico bajo demanda.

---

## 1. Árbol de Carpetas de `src/`

```text
src/
├── main.tsx                         # Punto de entrada React DOM
├── App.tsx                          # Auth Firebase (fail-closed), tema, menú lateral y carga lazy de módulos
├── firebase.ts                      # Init Firebase Auth + Firestore (persistentLocalCache) + helper secondaryAuth
├── types.ts                         # Interfaces/tipos globales (ERP, Usuarios, Presupuestos y Maquinaria)
├── index.css                        # Tailwind v4 (@import "tailwindcss") + estilos globales e impresión
├── context/
│   └── ErpDataContext.tsx           # Provider compartido (obras, materiales, modelos) con 1 listener por colección
├── utils/
│   ├── pricing.ts                   # Motor financiero único (constantes de acero, pintura, IVA y totales)
│   └── errors.ts                    # Helpers type-safe para catch (err: unknown): getErrorCode / getErrorMessage
└── components/
    ├── Login.tsx                    # Inicio de sesión y recuperación de contraseña (sin enumeración de cuentas)
    ├── Obras.tsx                    # Contratos/obras, elementos, precios factura y órdenes de taller/cliente
    ├── Presupuestos.tsx             # Cotizador multipartida/prototipos, precios por kg, PDF vertical y CSV
    ├── FacturacionCobranza.tsx      # Facturas, abonos 1–4, importación/exportación Excel y conciliación maquinaria
    ├── Inventario.tsx               # Requerimientos vs. compras de tramos por obra y acceso a catálogo
    ├── DestajosTaller.tsx           # Avance físico de taller y liquidación de destajos 1:1
    ├── ModelosHerreria.tsx          # Catálogo de modelos estructurales y recetas de perfiles (ml)
    ├── CatalogoMateriales.tsx       # Perfiles de acero (kg/m, tramo), carga masiva writeBatch y uso en O(1)
    ├── MachineryControl.tsx         # Equipos, operadores, ubicaciones, bitácora diaria (writeBatch) y mantenimiento
    ├── Reportes.tsx                 # Analítica de maquinaria con consulta acotada por rango de fechas
    └── ControlUsuarios.tsx          # Alta/edición/desactivación de usuarios y matriz de permisos por módulo
```

**Archivos raíz relevantes:** `firestore.rules` (RBAC en servidor), `firestore.indexes.json` (índices compuestos), `vite.config.ts` (`codeSplitting` por vendor), `.env.example`, `.github/workflows/deploy.yml`.

---

## 2. Esquema de Colecciones y Campos en Firestore

| Colección | Doc ID | Campos principales | Notas / Estructuras embebidas |
|---|---|---|---|
| `usuarios` | `UID` de Auth | `id`, `email`, `nombre`, `rol`, `activo`, `permisos`, `fechaCreacion?`, `creadoPor?` | `permisos: Record<ModuloApp, boolean>` |
| `obras` | Timestamp | `id`, `nombre`, `cliente`, `descripcion`, `ubicacion`, `contrato`, `montoSubtotal`, `fechaInicio`, `fechaFin`, `residente`, `estatus` (`Activa`\|`Terminada`), `elementos[]`, `preciosFactura[]`, `compras[]` | `elementos`: `{ id, modeloId, cantidad, cantFabricacion?, cantTerminados?, cantInstalados?, cantPagados? }`<br>`preciosFactura`: `{ materialId, costoRealPorMetro }` *(almacena $/tramo)*<br>`compras`: `{ id, materialId, factura, cantidadTramos, fecha }` |
| `presupuestos` | Timestamp | `id`, `nombre?`, `obraId?`, `promocion`, `desarrollo`, `ciudad`, `fecha`, `cliente`, `precioGlobalKg?`, `mostrarLote?`, `nombrePartida?`, `listaPartidas[]?`, `partidas[]`, `preciosMateriales[]` | `partidas`: `{ id, lote?, nombrePartida?, modeloId, codigo, descripcion, unidad, cantidad, modulos, largo, ancho, tipoPintura }`<br>`preciosMateriales`: `{ materialId, precioTramo }` |
| `materiales` | Timestamp | `id`, `nombre`, `pesoPorMetro`, `costoPorMetro`, `longitudTramo` | Default `longitudTramo = 6` m |
| `modelos` | Timestamp | `id`, `nombre`, `receta[]` | `receta`: `{ materialId, cantidadMetros }[]` |
| `facturas_cobranza` | `inv-...` | `id`, `folio`, `serie?`, `numeroFactura?`, `obraId`, `concepto`, `descripcion?`, `fechaEmision`, `monto`, `abono1..4?`, `fechaAbono1..4?`, `totalAbonado?`, `saldoPendiente?`, `estatus` (`Pendiente`\|`Pagada`\|`Cancelada`), `notas?`, `createdAt?` | Índices propuestos: `(obraId, fechaEmision)`, `(obraId, estatus)` |
| `maquinaria_equipos` | `mach-...` | `id`, `numero`, `name`, `marca`, `modelo`, `anio`, `type`, `currentHours` | Horómetro actualizado atómicamente con `writeBatch` |
| `maquinaria_operadores` | `op-...` | `id`, `name`, `age`, `nss`, `phone` | Catálogo de operadores |
| `maquinaria_ubicaciones` | `loc-...` | `id`, `name`, `client?`, `city?`, `notes?` | Frentes/obras de maquinaria |
| `maquinaria_registros` | `log-...` | `id`, `date` (`YYYY-MM-DD`), `locationId?`, `locationName`, `machineId`, `machineName`, `operatorId?`, `operatorName?`, `ticketNumber?`, `fuelLiters`, `initialHours`, `finalHours`, `hoursWorked`, `extraHours`, `billingNotes`, `createdAt` | Consultada en `Reportes.tsx` por rango `date` (`>=`, `<=`). Índices: `(machineId\|locationId\|operatorId, date)` |
| `maquinaria_mantenimientos` | `maint-...` | `id`, `date`, `machineId`, `machineName`, `hoursAtService`, `description`, `createdAt` | Historial de servicios por equipo |

*Datos compartidos en memoria:* `ErpDataContext` mantiene una única suscripción activa para `obras`, `materiales` y `modelos` (solo si el usuario tiene permiso), evitando relecturas al navegar entre pestañas.

---

## 3. Módulos y Archivo Controlador

| `ModuloApp` (ID) | Módulo en UI | Archivo controlador | Colecciones Firestore usadas |
|---|---|---|---|
| `obras` | Obras y Contratos | `src/components/Obras.tsx` | `obras`*, `modelos`*, `materiales`*, `presupuestos` |
| `presupuestos` | Presupuestos (Cotizador) | `src/components/Presupuestos.tsx` | `presupuestos`, `obras`*, `modelos`*, `materiales`* |
| `facturacion` | Facturación y Cobranza | `src/components/FacturacionCobranza.tsx` | `facturas_cobranza`, `obras`, `maquinaria_equipos`, `maquinaria_registros` |
| `almacen` | Almacén y Compras | `src/components/Inventario.tsx` | `obras`*, `materiales`*, `modelos`* (+ modal `CatalogoMateriales`) |
| `fabricacion` | Taller y Destajos | `src/components/DestajosTaller.tsx` | `obras`*, `modelos`*, `materiales`* |
| `catalogo` | Modelos de Herrería | `src/components/ModelosHerreria.tsx` | `modelos`*, `materiales`* |
| `materiales` | Catálogo de Materiales | `src/components/CatalogoMateriales.tsx` | `materiales`*, `modelos`*, `presupuestos` |
| `maquinaria` | Control de Maquinaria | `src/components/MachineryControl.tsx` | `maquinaria_equipos`, `maquinaria_operadores`, `maquinaria_ubicaciones`, `maquinaria_registros`, `maquinaria_mantenimientos` |
| `reportes` | Reportes y Analítica | `src/components/Reportes.tsx` | `maquinaria_equipos`, `maquinaria_registros`, `maquinaria_ubicaciones`, `maquinaria_operadores` |
| `usuarios` | Control de Usuarios | `src/components/ControlUsuarios.tsx` | `usuarios` + Firebase Auth (`registrarNuevoUsuarioAuth`, `sendPasswordResetEmail`) |

*\*Colecciones consumidas vía `useErpData()` desde `ErpDataContext.tsx`.*

---

## 4. Roles de Usuario, Permisos y Reglas de Seguridad (`firestore.rules`)

### Plantillas de Roles (`RolUsuario` en `ControlUsuarios.tsx`)

| Rol | `obras` | `presupuestos` | `facturacion` | `almacen` | `fabricacion` | `catalogo` | `materiales` | `maquinaria` | `reportes` | `usuarios` |
|---|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|:---:|
| **Administrador** | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| **Cotizador** | — | ✓ | — | — | — | ✓ | ✓ | — | ✓ | — |
| **Residente** | ✓ | — | — | ✓ | — | — | — | ✓ | ✓ | — |
| **Taller** | — | — | — | ✓ | ✓ | ✓ | — | — | — | — |
| **Personalizado** | Configurable individualmente por módulo en la matriz de permisos (`PERMISOS_DEFAULT` + toggles) |

### Reglas de Seguridad Vigentes (`firestore.rules` + `App.tsx`)

1. **Autenticación y Fail-Closed:** Todo acceso exige `request.auth != null`, existencia del documento `usuarios/{request.auth.uid}` y `activo == true`. Si el perfil no existe o falla la red, `App.tsx` bloquea el acceso (no auto-crea administradores).
2. **Protección contra escalación de privilegios (`usuarios/{userId}`):**
   - `read`: el propio usuario (`request.auth.uid == userId`) o `isAdmin()`.
   - `create` / `update`: solo `isAdmin()`.
   - `delete`: solo `isAdmin()` y `request.auth.uid != userId`.
3. **RBAC por colección (`hasPerm(modulo)` = `isAdmin()` o `permisos.get(modulo, false) == true`):**
   - `obras`: lectura (`obras`, `almacen`, `fabricacion`, `presupuestos`, `facturacion`, `reportes`); escritura (`obras`, `almacen`, `fabricacion`, `facturacion`); borrado (`isAdmin` o `obras`).
   - `presupuestos`: lectura (`presupuestos`, `obras`, `materiales`); escritura/borrado (`presupuestos`).
   - `materiales`: lectura (`materiales`, `catalogo`, `almacen`, `obras`, `presupuestos`, `fabricacion`); escritura/borrado (`materiales`).
   - `modelos`: lectura (`catalogo`, `materiales`, `almacen`, `obras`, `presupuestos`, `fabricacion`); creación/edición (`catalogo`, `obras`, `presupuestos`); borrado (`catalogo`).
   - `facturas_cobranza`: CRUD completo con `facturacion` (borrado masivo en UI restringido a `Administrador`).
   - `maquinaria_equipos` / `maquinaria_registros`: lectura (`maquinaria`, `reportes`, `facturacion`); CRUD (`maquinaria`).
   - `maquinaria_operadores` / `maquinaria_ubicaciones`: lectura (`maquinaria`, `reportes`); CRUD (`maquinaria`).
   - `maquinaria_mantenimientos`: CRUD (`maquinaria`).
4. **Denegación por defecto:** `match /{document=**} { allow read, write: if false; }`.
