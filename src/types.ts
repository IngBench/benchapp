export interface Material {
    id: string;
    nombre: string;
    pesoPorMetro: number;
    costoPorMetro: number;
    longitudTramo: number;
}

export interface MaterialRequerido {
    materialId: string;
    cantidadMetros: number;
}

export interface ModeloHerreria {
    id: string;
    nombre: string;
    receta: MaterialRequerido[];
    imagenBase64?: string;
}

export type EtapaProduccion =
    | 'en_fabricacion'
    | 'terminados'
    | 'en_pintura'
    | 'por_instalar'
    | 'instalados';

export interface MovimientoProduccion {
    id: string;
    etapa: EtapaProduccion;
    cantidad: number;
    fecha: string;
}

export interface PartidaContratoObra {
    id: string;
    lote?: string;
    nombrePartida?: string;
    modeloId?: string;
    codigo?: string;
    descripcion: string;
    unidad: string;
    cantidad: number;
    precioUnitarioAutorizado: number;
    importe: number;
}

export interface ElementoObra {
    id: string;
    modeloId: string;
    cantidad: number;
    // Referencia y etiquetas cuando el concepto proviene del Catálogo Autorizado (con o sin modelo vinculado)
    partidaContratoId?: string;
    codigo?: string;
    descripcion?: string;
    // Campos existentes de control de taller y nómina
    cantFabricacion?: number;
    cantTerminados?: number;
    cantInstalados?: number;
    cantPagados?: number;
    precioDestajoManual?: number;
    // Nuevos campos para flujo por etapas, pintura, fechas y lotes parciales
    fechaInicioFab?: string;
    fechaTerminoFab?: string;
    cantEnPintura?: number;
    fechaEnvioPintura?: string;
    cantPorInstalar?: number;
    fechaRecogidoPintura?: string;
    fechaInstalacion?: string;
    movimientos?: MovimientoProduccion[];
    // Receta de materiales específica para fabricación en esta obra (copia independiente del catálogo)
    recetaFabricacion?: MaterialRequerido[];
}

export interface PrecioFactura {
    materialId: string;
    costoRealPorMetro: number;
}

export interface CompraMaterial {
    id: string;
    materialId: string;
    factura: string;
    cantidadTramos: number;
    fecha: string;
}

export interface CeldaDestajoSemanal {
    proyectado?: number;
    real?: number;
}

export interface SemanaDestajoObra {
    clave: string; // Ej. "2026-S1"
    anio: number;
    semana: number;
    celdas: Record<string, CeldaDestajoSemanal>;
    pagada?: boolean;
    fechaPago?: string;
}

export interface Obra {
    id: string;
    nombre: string;
    cliente: string;
    descripcion: string;
    ubicacion: string;
    contrato: string;
    montoSubtotal: number;
    fechaInicio: string;
    fechaFin: string;
    residente: string;
    estatus: 'Activa' | 'Terminada';
    elementos: ElementoObra[];
    preciosFactura: PrecioFactura[];
    compras: CompraMaterial[];
    catalogoAutorizado?: PartidaContratoObra[];
    destajosSemanales?: SemanaDestajoObra[];
}

export interface PrecioMaterialPresupuesto {
    materialId: string;
    precioTramo: number;
}

export interface PartidaPresupuesto {
    id: string;
    lote?: string; // Opcional: Lote o ubicación específica
    nombrePartida?: string; // Opcional: Nombre de la partida/prototipo (ej. TULIPAN PB)
    modeloId: string;
    codigo: string;
    descripcion: string;
    unidad: string;
    cantidad: number;
    modulos: number;
    // Nuevos campos para pintura
    largo: number;
    ancho: number;
    tipoPintura: 'Esmalte' | 'Electroestática' | 'Ninguna';
}

export interface Presupuesto {
    id: string;
    nombre?: string;
    obraId?: string;
    promocion: string;
    desarrollo: string;
    ciudad: string;
    fecha: string;
    cliente: string;
    partidas: PartidaPresupuesto[];
    preciosMateriales: PrecioMaterialPresupuesto[]; // Precios congelados para este presupuesto
    precioGlobalKg?: number; // <--- NUEVO CAMPO AGREGADO
    mostrarLote?: boolean; // Habilitar/Deshabilitar columna de Lote para este presupuesto
    nombrePartida?: string; // Nombre de la partida/prototipo principal (ej. TULIPAN PB)
    listaPartidas?: string[]; // Lista de partidas / prototipos (ej. ['TULIPAN PB', 'TULIPAN PA', 'TULIPAN 1ER NIVEL'])
}

// CONTROL DE USUARIOS Y ACCESOS
export type ModuloApp = 
    | 'obras' 
    | 'presupuestos' 
    | 'facturacion'
    | 'almacen' 
    | 'fabricacion' 
    | 'catalogo' 
    | 'materiales' 
    | 'maquinaria'
    | 'reportes'
    | 'usuarios';

export type SubmoduloTaller =
    | 'tallerAvance'
    | 'tallerMateriales'
    | 'tallerDestajos'
    | 'tallerPrecios'
    | 'tallerPagar'
    | 'tallerResumenGlobal';

export interface PermisosUsuario {
    obras: boolean;
    presupuestos: boolean;
    facturacion?: boolean;
    almacen: boolean;
    fabricacion: boolean;
    // Submódulos granulares de Taller y Destajos (fabricacion)
    tallerAvance?: boolean;
    tallerMateriales?: boolean;
    tallerDestajos?: boolean;
    tallerPrecios?: boolean;
    tallerPagar?: boolean;
    tallerResumenGlobal?: boolean;
    catalogo: boolean;
    materiales: boolean;
    maquinaria?: boolean;
    reportes?: boolean;
    usuarios: boolean;
}

export const SUBMODULOS_TALLER: {
    id: SubmoduloTaller;
    nombre: string;
    nombreCorto: string;
    icono: string;
}[] = [
    { id: 'tallerAvance', nombre: '1. Avance Físico, Pintura y Montaje', nombreCorto: 'Avance', icono: '🔧' },
    { id: 'tallerMateriales', nombre: '2. Materiales Consolidados y Precios', nombreCorto: 'Mat.$', icono: '🔩' },
    { id: 'tallerDestajos', nombre: '3. Liquidación de Destajos Semanal', nombreCorto: 'Destajos', icono: '💰' },
    { id: 'tallerPrecios', nombre: 'Editar Precios de Destajo', nombreCorto: 'Precios', icono: '✏️' },
    { id: 'tallerPagar', nombre: 'Autorizar / Pagar Destajos', nombreCorto: 'Pagar', icono: '✅' },
    { id: 'tallerResumenGlobal', nombre: '4. Concentrado Global por Semana (Todas las Obras)', nombreCorto: 'Global', icono: '📊' },
];

export function resolverSubmoduloTaller(
    usuario: { rol: RolUsuario; permisos?: PermisosUsuario },
    sub: SubmoduloTaller
): boolean {
    if (usuario.rol === 'Administrador') return true;
    const valorExplicito = usuario.permisos?.[sub];
    if (typeof valorExplicito === 'boolean') return valorExplicito;
    // Compatibilidad hacia atrás para usuarios creados antes de los submódulos
    if (sub === 'tallerAvance') return !!usuario.permisos?.fabricacion;
    if (sub === 'tallerMateriales') return usuario.rol === 'Administración';
    if (sub === 'tallerDestajos') {
        return usuario.rol === 'Administración' || usuario.rol === 'Administrador de Taller';
    }
    if (sub === 'tallerPrecios' || sub === 'tallerPagar' || sub === 'tallerResumenGlobal') {
        return usuario.rol === 'Administración';
    }
    return false;
}

export type RolUsuario =
    | 'Administrador'
    | 'Administración'
    | 'Administrador de Taller'
    | 'Cotizador'
    | 'Residente'
    | 'Taller'
    | 'Personalizado';

export interface UsuarioERP {
    id: string; // UID de Firebase Auth o ID del documento
    email: string;
    nombre: string;
    rol: RolUsuario;
    activo: boolean;
    permisos: PermisosUsuario;
    fechaCreacion?: string;
    creadoPor?: string;
}

export const LISTA_MODULOS: { id: ModuloApp; nombre: string; icono: string; descripcion: string }[] = [
    { id: 'obras', nombre: 'Obras y Contratos', icono: '🏗️', descripcion: 'Gestión de obras, clientes, contratos y avance' },
    { id: 'presupuestos', nombre: 'Presupuestos (Cotizador)', icono: '📝', descripcion: 'Cotizaciones, precios por kg y reportes' },
    { id: 'facturacion', nombre: 'Facturación y Cobranza', icono: '💼', descripcion: 'Emisión de facturas, cobranza por obra y conciliación de maquinaria' },
    { id: 'almacen', nombre: 'Almacén y Compras', icono: '📦', descripcion: 'Inventario, registro de facturas y tramos' },
    { id: 'fabricacion', nombre: 'Taller y Destajos', icono: '👨‍🏭', descripcion: 'Control de destajos, taller y nómina' },
    { id: 'catalogo', nombre: 'Modelos de Herrería', icono: '📐', descripcion: 'Catálogo de modelos estructurales e insumos' },
    { id: 'materiales', nombre: 'Catálogo de Materiales', icono: '🔩', descripcion: 'Perfiles de acero, pesos y medidas' },
    { id: 'maquinaria', nombre: 'Control de Maquinaria', icono: '🚜', descripcion: 'Horómetros, combustible, rendimiento y operadores' },
    { id: 'reportes', nombre: 'Reportes y Analítica', icono: '📊', descripcion: 'Consumos, rendimientos, horas por día, semana y mes' },
    { id: 'usuarios', nombre: 'Control de Usuarios', icono: '👥', descripcion: 'Cuentas de usuario y tabla de permisos de acceso' },
];

export const PERMISOS_DEFAULT: PermisosUsuario = {
    obras: false,
    presupuestos: false,
    facturacion: false,
    almacen: false,
    fabricacion: false,
    tallerAvance: false,
    tallerMateriales: false,
    tallerDestajos: false,
    tallerPrecios: false,
    tallerPagar: false,
    tallerResumenGlobal: false,
    catalogo: false,
    materiales: false,
    maquinaria: false,
    reportes: false,
    usuarios: false,
};

export const PERMISOS_ADMIN: PermisosUsuario = {
    obras: true,
    presupuestos: true,
    facturacion: true,
    almacen: true,
    fabricacion: true,
    tallerAvance: true,
    tallerMateriales: true,
    tallerDestajos: true,
    tallerPrecios: true,
    tallerPagar: true,
    tallerResumenGlobal: true,
    catalogo: true,
    materiales: true,
    maquinaria: true,
    reportes: true,
    usuarios: true,
};

// ============================================================================
// CONTROL DE MAQUINARIA Y REPORTES
// ============================================================================
export interface Machine {
    id: string;
    numero: number;
    name: string;
    marca: string;
    modelo: string;
    anio: number;
    type: string;
    currentHours: number;
}

export interface Operator {
    id: string;
    name: string;
    age: number;
    nss: string;
    phone: string;
}

export interface MachineryLocation {
    id: string;
    name: string;
    client?: string;
    city?: string;
    notes?: string;
}

export interface DailyLog {
    id: string;
    date: string;
    locationId?: string;
    locationName: string;
    machineId: string;
    machineName: string;
    operatorId?: string;
    operatorName?: string;
    ticketNumber?: string;
    fuelLiters: number;
    initialHours: number;
    finalHours: number;
    hoursWorked: number;
    extraHours: number;
    billingNotes: string;
    createdAt: string;
}

export interface MaintenanceLog {
    id: string;
    date: string;
    machineId: string;
    machineName: string;
    hoursAtService: number;
    description: string;
    createdAt: string;
}


