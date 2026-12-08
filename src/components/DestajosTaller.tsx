import { useState, useEffect, useRef, Fragment } from 'react';
import { doc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useErpData } from '../context/ErpDataContext';
import { getErrorMessage } from '../utils/errors';
import type {
  Obra,
  ElementoObra,
  EtapaProduccion,
  MovimientoProduccion,
  MaterialRequerido,
  PrecioFactura,
  SemanaDestajoObra,
  ModeloHerreria,
} from '../types';

const MESES_ES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

interface SemanaCalendario {
  clave: string;
  anio: number;
  semana: number;
  titulo: string;
  rangoTexto: string;
  trimestre: 1 | 2 | 3 | 4;
}

function generarSemanasDelAnio(anio: number): SemanaCalendario[] {
  const semanas: SemanaCalendario[] = [];
  const finAnio = new Date(anio, 11, 31);
  let cursor = new Date(anio, 0, 1);
  let numSemana = 1;

  while (cursor <= finAnio && numSemana <= 53) {
    const inicio = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate());
    const diaSemana = inicio.getDay(); // 0 = domingo, 1 = lunes ... 6 = sábado
    const diasHastaDomingo = diaSemana === 0 ? 0 : 7 - diaSemana;
    let fin = new Date(inicio.getFullYear(), inicio.getMonth(), inicio.getDate() + diasHastaDomingo);
    if (fin > finAnio) fin = new Date(finAnio.getTime());

    const d1 = inicio.getDate();
    const m1 = inicio.getMonth();
    const d2 = fin.getDate();
    const m2 = fin.getMonth();

    const rangoTexto =
      m1 === m2
        ? `del ${d1} al ${d2} de ${MESES_ES[m1]}`
        : `del ${d1} de ${MESES_ES[m1]} al ${d2} de ${MESES_ES[m2]}`;

    const trimestre = (Math.floor(m1 / 3) + 1) as 1 | 2 | 3 | 4;

    semanas.push({
      clave: `${anio}-S${numSemana}`,
      anio,
      semana: numSemana,
      titulo: `Semana ${numSemana} ${anio}`,
      rangoTexto,
      trimestre,
    });

    cursor = new Date(fin.getFullYear(), fin.getMonth(), fin.getDate() + 1);
    numSemana++;
  }

  return semanas;
}

const ETIQUETA_ETAPA: Record<EtapaProduccion, string> = {
  en_fabricacion: 'Inicio Fabricación',
  terminados: 'Término Fab. (Terminados)',
  en_pintura: 'Envío a Pintura',
  por_instalar: 'Recogido de Pintura (Por Instalar)',
  instalados: 'Instalación en Obra',
};

interface ModalMovimientoState {
  elementoId: string;
  modeloNombre: string;
  etapa: EtapaProduccion;
  maxCantidad: number;
  cantidad: string;
  fecha: string;
}

interface ModalEditarElementoState {
  elementoId: string;
  codigo: string;
  descripcion: string;
  cantidad: string;
  minCantidad: number;
}

interface ModalAgregarModeloState {
  modo: 'existente' | 'nuevo';
  modeloId: string;
  codigo: string;
  descripcion: string;
  cantidad: string;
  guardarEnCatalogo: boolean;
  receta: MaterialRequerido[];
  tempMatId: string;
  tempMatMetros: string;
}

function getHoyISO(): string {
  return new Date().toISOString().split('T')[0];
}

function calcularDiasTranscurridos(fechaISO?: string): number {
  if (!fechaISO) return 0;
  const partes = fechaISO.split('-').map(Number);
  if (partes.length !== 3 || partes.some(Number.isNaN)) return 0;
  const fecha = new Date(partes[0], partes[1] - 1, partes[2]);
  const hoy = new Date();
  hoy.setHours(0, 0, 0, 0);
  const diffMs = hoy.getTime() - fecha.getTime();
  return Math.floor(diffMs / 86400000);
}

function obtenerUltimaFechaEtapa(movs: MovimientoProduccion[], etapa: EtapaProduccion): string | undefined {
  for (let i = movs.length - 1; i >= 0; i--) {
    if (movs[i].etapa === etapa) return movs[i].fecha;
  }
  return undefined;
}

export interface DestajosTallerProps {
  esAdmin?: boolean;
  puedeVerAvanceFisico?: boolean;
  puedeVerMaterialesConPrecio?: boolean;
  puedeVerSeccionDestajos?: boolean;
  puedeEditarPrecioDestajo?: boolean;
  puedeMarcarPagoDestajo?: boolean;
  puedeVerResumenGlobal?: boolean;
}

export default function DestajosTaller({
  esAdmin = false,
  puedeVerAvanceFisico = true,
  puedeVerMaterialesConPrecio = false,
  puedeVerSeccionDestajos = false,
  puedeEditarPrecioDestajo = false,
  puedeMarcarPagoDestajo = false,
  puedeVerResumenGlobal = false,
}: DestajosTallerProps = {}) {
  const { obras: obrasCloud, modelos, materiales, cargandoObras, errorDatos } = useErpData();
  const [obras, setObras] = useState<Obra[]>(obrasCloud);
  const [obraActivaId, setObraActivaId] = useState<string>('');
  const [errorRed, setErrorRed] = useState<string | null>(null);
  const [exitoMsg, setExitoMsg] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const [expandedHistorialId, setExpandedHistorialId] = useState<string | null>(null);
  const [expandedMaterialesId, setExpandedMaterialesId] = useState<string | null>(null);
  const [recetaBorrador, setRecetaBorrador] = useState<MaterialRequerido[]>([]);
  const [nuevoMatId, setNuevoMatId] = useState<string>('');
  const [nuevoMatMetros, setNuevoMatMetros] = useState<string>('');
  const [modalMovimiento, setModalMovimiento] = useState<ModalMovimientoState | null>(null);
  const [modalEditarElemento, setModalEditarElemento] = useState<ModalEditarElementoState | null>(null);
  const [modalAgregarModelo, setModalAgregarModelo] = useState<ModalAgregarModeloState | null>(null);

  // Control de matriz semanal de destajos (52 semanas)
  const [anioDestajo, setAnioDestajo] = useState<number>(2026);
  const [filtroSemanas, setFiltroSemanas] = useState<'todas' | 'con_movimiento' | 'q1' | 'q2' | 'q3' | 'q4'>('todas');

  // Control de Sección 4: Concentrado Global por Semana (Todas las Obras)
  const [anioGlobal, setAnioGlobal] = useState<number>(2026);
  const [filtroGlobal, setFiltroGlobal] = useState<'con_movimiento' | 'todas' | 'q1' | 'q2' | 'q3' | 'q4'>('con_movimiento');

  const debouncePrecioRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debounceCantidadAdminRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debouncePrecioMatRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debounceSemanalRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setObras(obrasCloud);
  }, [obrasCloud]);

  useEffect(() => {
    if (errorDatos) setErrorRed(errorDatos);
  }, [errorDatos]);

  useEffect(() => {
    return () => {
      if (debouncePrecioRef.current) clearTimeout(debouncePrecioRef.current);
      if (debounceCantidadAdminRef.current) clearTimeout(debounceCantidadAdminRef.current);
      if (debouncePrecioMatRef.current) clearTimeout(debouncePrecioMatRef.current);
      if (debounceSemanalRef.current) clearTimeout(debounceSemanalRef.current);
    };
  }, []);

  const obraActiva = obras.find((o) => o.id === obraActivaId);

  const mostrarExito = (msg: string) => {
    setExitoMsg(msg);
    setTimeout(() => setExitoMsg(null), 4000);
  };

  // Persistir elementos actualizados en Firestore de forma atómica
  const guardarElementosEnNube = async (
    obraId: string,
    elementosActualizados: ElementoObra[],
    mensajeOk?: string
  ) => {
    setGuardando(true);
    setErrorRed(null);
    try {
      await updateDoc(doc(db, 'obras', obraId), {
        elementos: elementosActualizados,
      });
      if (mensajeOk) mostrarExito(mensajeOk);
    } catch (err: unknown) {
      console.error('Error al actualizar elementos en Taller y Destajos:', err);
      setErrorRed(getErrorMessage(err, 'No se pudo guardar el movimiento en Firestore.'));
    } finally {
      setGuardando(false);
    }
  };

  // Helpers de conteo estricto por etapas
  const obtenerConteos = (el: ElementoObra) => {
    const enFab = el.cantFabricacion || 0;
    const terminados = el.cantTerminados || 0;
    const enPintura = el.cantEnPintura || 0;
    const porInstalar = el.cantPorInstalar || 0;
    const instalados = el.cantInstalados || 0;
    const sumaEtapas = enFab + terminados + enPintura + porInstalar + instalados;
    const pendiente = Math.max(0, (el.cantidad || 0) - sumaEtapas);
    return { enFab, terminados, enPintura, porInstalar, instalados, sumaEtapas, pendiente };
  };

  // Abrir modal de transición de etapa (precargado con total disponible para hacerlo en 1 clic)
  const abrirModalMovimiento = (
    el: ElementoObra,
    etapa: EtapaProduccion,
    fechaPreseleccionada?: string
  ) => {
    const { pendiente, enFab, terminados, enPintura, porInstalar } = obtenerConteos(el);
    let maxCantidad = 0;
    if (etapa === 'en_fabricacion') maxCantidad = pendiente;
    else if (etapa === 'terminados') maxCantidad = enFab;
    else if (etapa === 'en_pintura') maxCantidad = terminados;
    else if (etapa === 'por_instalar') maxCantidad = enPintura;
    else if (etapa === 'instalados') maxCantidad = porInstalar;

    if (maxCantidad <= 0) return;

    setModalMovimiento({
      elementoId: el.id,
      modeloNombre: obtenerNombreElemento(el),
      etapa,
      maxCantidad,
      cantidad: String(maxCantidad),
      fecha: fechaPreseleccionada || getHoyISO(),
    });
  };

  // Ejecutar transición de piezas entre etapas con validación estricta
  const confirmarMovimiento = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!obraActiva || !modalMovimiento || guardando) return;

    const cant = Math.floor(Number(modalMovimiento.cantidad));
    const fecha = modalMovimiento.fecha.trim() || getHoyISO();

    if (!Number.isFinite(cant) || cant <= 0) {
      setErrorRed('La cantidad a mover debe ser mayor a 0.');
      return;
    }

    const elActual = obraActiva.elementos.find((item) => item.id === modalMovimiento.elementoId);
    if (!elActual) return;

    const { enFab, terminados, enPintura, porInstalar, instalados, pendiente } = obtenerConteos(elActual);

    let nEnFab = enFab;
    let nTerminados = terminados;
    let nEnPintura = enPintura;
    let nPorInstalar = porInstalar;
    let nInstalados = instalados;

    if (modalMovimiento.etapa === 'en_fabricacion') {
      if (cant > pendiente) {
        setErrorRed(`No puedes iniciar ${cant} pzas; solo quedan ${pendiente} pzas pendientes.`);
        return;
      }
      nEnFab += cant;
    } else if (modalMovimiento.etapa === 'terminados') {
      if (cant > enFab) {
        setErrorRed(`No puedes terminar ${cant} pzas; solo hay ${enFab} pzas en fabricación.`);
        return;
      }
      nEnFab -= cant;
      nTerminados += cant;
    } else if (modalMovimiento.etapa === 'en_pintura') {
      if (cant > terminados) {
        setErrorRed(`No puedes enviar a pintura ${cant} pzas; solo hay ${terminados} pzas terminadas.`);
        return;
      }
      nTerminados -= cant;
      nEnPintura += cant;
    } else if (modalMovimiento.etapa === 'por_instalar') {
      if (cant > enPintura) {
        setErrorRed(`No puedes recoger ${cant} pzas; solo hay ${enPintura} pzas en pintura.`);
        return;
      }
      nEnPintura -= cant;
      nPorInstalar += cant;
    } else if (modalMovimiento.etapa === 'instalados') {
      if (cant > porInstalar) {
        setErrorRed(`No puedes instalar ${cant} pzas; solo hay ${porInstalar} pzas por instalar.`);
        return;
      }
      nPorInstalar -= cant;
      nInstalados += cant;
    }

    // Validación global estricta: la suma nunca debe exceder elemento.cantidad
    const sumaFinal = nEnFab + nTerminados + nEnPintura + nPorInstalar + nInstalados;
    if (sumaFinal > elActual.cantidad) {
      setErrorRed(`Error de integridad: la suma de etapas (${sumaFinal}) supera la cantidad contratada (${elActual.cantidad}).`);
      return;
    }

    const nuevoMov: MovimientoProduccion = {
      id: `${Date.now()}`,
      etapa: modalMovimiento.etapa,
      cantidad: cant,
      fecha,
    };

    const elementosActualizados = obraActiva.elementos.map((el) => {
      if (el.id !== elActual.id) return el;
      return {
        ...el,
        cantFabricacion: nEnFab,
        cantTerminados: nTerminados,
        cantEnPintura: nEnPintura,
        cantPorInstalar: nPorInstalar,
        cantInstalados: nInstalados,
        ...(modalMovimiento.etapa === 'en_fabricacion' ? { fechaInicioFab: fecha } : {}),
        ...(modalMovimiento.etapa === 'terminados' ? { fechaTerminoFab: fecha } : {}),
        ...(modalMovimiento.etapa === 'en_pintura' ? { fechaEnvioPintura: fecha } : {}),
        ...(modalMovimiento.etapa === 'por_instalar' ? { fechaRecogidoPintura: fecha } : {}),
        ...(modalMovimiento.etapa === 'instalados' ? { fechaInstalacion: fecha } : {}),
        movimientos: [...(el.movimientos || []), nuevoMov],
      };
    });

    setModalMovimiento(null);
    await guardarElementosEnNube(
      obraActiva.id,
      elementosActualizados,
      `${ETIQUETA_ETAPA[modalMovimiento.etapa]}: ${cant} pza(s) registradas con fecha ${fecha}.`
    );
  };

  // Deshacer último movimiento registrado en una fila
  const deshacerUltimoMovimiento = async (el: ElementoObra) => {
    if (!obraActiva || guardando) return;
    const movs = el.movimientos || [];
    if (movs.length === 0) return;

    const ultimo = movs[movs.length - 1];
    const { enFab, terminados, enPintura, porInstalar, instalados } = obtenerConteos(el);

    let nEnFab = enFab;
    let nTerminados = terminados;
    let nEnPintura = enPintura;
    let nPorInstalar = porInstalar;
    let nInstalados = instalados;

    if (ultimo.etapa === 'en_fabricacion') {
      if (nEnFab < ultimo.cantidad) {
        setErrorRed('No se puede deshacer: esas piezas ya avanzaron a una etapa posterior.');
        return;
      }
      nEnFab -= ultimo.cantidad;
    } else if (ultimo.etapa === 'terminados') {
      if (nTerminados < ultimo.cantidad) {
        setErrorRed('No se puede deshacer: esas piezas ya fueron enviadas a pintura.');
        return;
      }
      nTerminados -= ultimo.cantidad;
      nEnFab += ultimo.cantidad;
    } else if (ultimo.etapa === 'en_pintura') {
      if (nEnPintura < ultimo.cantidad) {
        setErrorRed('No se puede deshacer: esas piezas ya fueron recogidas de pintura.');
        return;
      }
      nEnPintura -= ultimo.cantidad;
      nTerminados += ultimo.cantidad;
    } else if (ultimo.etapa === 'por_instalar') {
      if (nPorInstalar < ultimo.cantidad) {
        setErrorRed('No se puede deshacer: esas piezas ya fueron instaladas.');
        return;
      }
      nPorInstalar -= ultimo.cantidad;
      nEnPintura += ultimo.cantidad;
    } else if (ultimo.etapa === 'instalados') {
      const pagadas = el.cantPagados || 0;
      if (nInstalados - ultimo.cantidad < pagadas) {
        setErrorRed(
          `No se puede deshacer: ya existen ${pagadas} pzas pagadas en liquidación de destajos.`
        );
        return;
      }
      nInstalados -= ultimo.cantidad;
      nPorInstalar += ultimo.cantidad;
    }

    const movsRestantes = movs.slice(0, -1);

    const elementosActualizados = obraActiva.elementos.map((item) => {
      if (item.id !== el.id) return item;
      const actualizado: ElementoObra = {
        ...item,
        cantFabricacion: nEnFab,
        cantTerminados: nTerminados,
        cantEnPintura: nEnPintura,
        cantPorInstalar: nPorInstalar,
        cantInstalados: nInstalados,
        movimientos: movsRestantes,
      };
      const fInicio = obtenerUltimaFechaEtapa(movsRestantes, 'en_fabricacion');
      const fTerm = obtenerUltimaFechaEtapa(movsRestantes, 'terminados');
      const fEnvPint = obtenerUltimaFechaEtapa(movsRestantes, 'en_pintura');
      const fRecPint = obtenerUltimaFechaEtapa(movsRestantes, 'por_instalar');
      const fInst = obtenerUltimaFechaEtapa(movsRestantes, 'instalados');

      if (fInicio) actualizado.fechaInicioFab = fInicio;
      else delete actualizado.fechaInicioFab;
      if (fTerm) actualizado.fechaTerminoFab = fTerm;
      else delete actualizado.fechaTerminoFab;
      if (fEnvPint) actualizado.fechaEnvioPintura = fEnvPint;
      else delete actualizado.fechaEnvioPintura;
      if (fRecPint) actualizado.fechaRecogidoPintura = fRecPint;
      else delete actualizado.fechaRecogidoPintura;
      if (fInst) actualizado.fechaInstalacion = fInst;
      else delete actualizado.fechaInstalacion;

      return actualizado;
    });

    await guardarElementosEnNube(
      obraActiva.id,
      elementosActualizados,
      `Se deshizo el último movimiento (${ETIQUETA_ETAPA[ultimo.etapa]} — ${ultimo.cantidad} pzas).`
    );
  };

  // Edición directa de cantidades por etapa (exclusivo Administrador, con validación de meta y debounce)
  const actualizarCantidadAdmin = (
    elementoId: string,
    campo: 'cantFabricacion' | 'cantTerminados' | 'cantEnPintura' | 'cantPorInstalar' | 'cantInstalados',
    valorTexto: string
  ) => {
    if (!esAdmin || !obraActiva) return;
    const limpio = valorTexto.trim();
    const nuevoValor = limpio === '' ? 0 : Math.floor(Number(limpio));
    if (!Number.isFinite(nuevoValor) || nuevoValor < 0) return;

    const elActual = obraActiva.elementos.find((item) => item.id === elementoId);
    if (!elActual) return;

    const { enFab, terminados, enPintura, porInstalar, instalados } = obtenerConteos(elActual);
    const valorActualCampo =
      campo === 'cantFabricacion'
        ? enFab
        : campo === 'cantTerminados'
        ? terminados
        : campo === 'cantEnPintura'
        ? enPintura
        : campo === 'cantPorInstalar'
        ? porInstalar
        : instalados;

    const sumaOtrasEtapas = enFab + terminados + enPintura + porInstalar + instalados - valorActualCampo;
    const maxPermitido = Math.max(0, (elActual.cantidad || 0) - sumaOtrasEtapas);

    if (nuevoValor > maxPermitido) {
      setErrorRed(
        `No puedes asignar ${nuevoValor} pzas aquí: el máximo disponible sin exceder la meta (${elActual.cantidad} pz) es ${maxPermitido} pzas.`
      );
      return;
    }

    if (campo === 'cantInstalados' && nuevoValor < (elActual.cantPagados || 0)) {
      setErrorRed(
        `No puedes reducir Instaladas a ${nuevoValor} porque ya hay ${elActual.cantPagados || 0} pzas pagadas en destajos.`
      );
      return;
    }

    setErrorRed(null);
    const elementosActualizados = obraActiva.elementos.map((el) =>
      el.id === elementoId ? { ...el, [campo]: nuevoValor } : el
    );

    setObras((prev) =>
      prev.map((o) => (o.id === obraActiva.id ? { ...o, elementos: elementosActualizados } : o))
    );

    if (debounceCantidadAdminRef.current) clearTimeout(debounceCantidadAdminRef.current);
    const obraIdTarget = obraActiva.id;
    debounceCantidadAdminRef.current = setTimeout(async () => {
      try {
        await updateDoc(doc(db, 'obras', obraIdTarget), {
          elementos: elementosActualizados,
        });
        setErrorRed(null);
      } catch (err: unknown) {
        console.error('Error guardando ajuste directo de cantidad (Admin):', err);
        setErrorRed(getErrorMessage(err, 'No se pudo guardar el ajuste de cantidad en Firestore.'));
      }
    }, 500);
  };

  // Precio manual de destajo por modelo (optimista + debounce 500ms, restringido a roles autorizados)
  const actualizarPrecioManual = (elementoId: string, valorTexto: string) => {
    if (!puedeEditarPrecioDestajo || !obraActiva) return;
    const limpio = valorTexto.trim();
    const numero = limpio === '' ? null : Number(limpio);
    if (numero !== null && (!Number.isFinite(numero) || numero < 0)) return;

    const elementosActualizados = obraActiva.elementos.map((el) => {
      if (el.id !== elementoId) return el;
      if (numero === null || numero === 0) {
        const { precioDestajoManual: _omit, ...resto } = el;
        return resto;
      }
      return { ...el, precioDestajoManual: numero };
    });

    setObras((prev) =>
      prev.map((o) => (o.id === obraActiva.id ? { ...o, elementos: elementosActualizados } : o))
    );

    if (debouncePrecioRef.current) clearTimeout(debouncePrecioRef.current);
    const obraIdTarget = obraActiva.id;
    debouncePrecioRef.current = setTimeout(async () => {
      try {
        await updateDoc(doc(db, 'obras', obraIdTarget), {
          elementos: elementosActualizados,
        });
        setErrorRed(null);
      } catch (err: unknown) {
        console.error('Error al actualizar precio manual de destajo:', err);
        setErrorRed(getErrorMessage(err, 'No se pudo guardar el precio manual en Firestore.'));
      }
    }, 500);
  };

  // Actualizar Proyección (lunes) o Real (viernes) en la matriz semanal
  const actualizarCeldaSemanal = (
    claveSemana: string,
    anio: number,
    semana: number,
    elementoId: string,
    campo: 'proyectado' | 'real',
    valorStr: string
  ) => {
    if (!obraActiva) return;
    const existentes = obraActiva.destajosSemanales || [];
    const semActual = existentes.find((s) => s.clave === claveSemana);

    // Solo usuarios con acceso a la sección de destajos pueden capturar proyección/real
    if (!puedeVerSeccionDestajos) return;

    // Si la semana ya está marcada como pagada, solo Admin / Administración puede modificarla
    if (semActual?.pagada && !puedeMarcarPagoDestajo) {
      setErrorRed('Esta semana ya fue liquidada/pagada y está bloqueada para edición.');
      return;
    }

    const limpio = valorStr.trim();
    let num = limpio === '' ? 0 : Math.max(0, Math.floor(Number(limpio)));
    if (Number.isNaN(num)) return;

    // Validar que el acumulado REAL de todas las semanas no exceda la meta contratada del modelo
    if (campo === 'real') {
      const el = obraActiva.elementos.find((e) => e.id === elementoId);
      if (el) {
        let realOtrasSemanas = 0;
        existentes.forEach((s) => {
          if (s.clave !== claveSemana) {
            realOtrasSemanas += s.celdas?.[elementoId]?.real || 0;
          }
        });
        const maxPermitido = Math.max(0, (el.cantidad || 0) - realOtrasSemanas);
        if (num > maxPermitido) {
          num = maxPermitido;
          setErrorRed(
            `El total real acumulado de "${obtenerNombreElemento(el)}" no puede superar las ${el.cantidad} piezas contratadas (máximo disponible para esta semana: ${maxPermitido}).`
          );
        } else {
          setErrorRed(null);
        }
      }
    }

    const celdasActuales = { ...(semActual?.celdas || {}) };
    const celdaPrev = { ...(celdasActuales[elementoId] || {}) };
    if (num > 0) {
      celdaPrev[campo] = num;
    } else {
      delete celdaPrev[campo];
    }

    if ((celdaPrev.proyectado || 0) > 0 || (celdaPrev.real || 0) > 0) {
      celdasActuales[elementoId] = celdaPrev;
    } else {
      delete celdasActuales[elementoId];
    }

    const tieneDatos = Object.keys(celdasActuales).length > 0 || !!semActual?.pagada;
    let semanasActualizadas: SemanaDestajoObra[];
    if (tieneDatos) {
      const nuevaSem: SemanaDestajoObra = {
        clave: claveSemana,
        anio,
        semana,
        celdas: celdasActuales,
        ...(semActual?.pagada ? { pagada: true, fechaPago: semActual.fechaPago } : {}),
      };
      semanasActualizadas = semActual
        ? existentes.map((s) => (s.clave === claveSemana ? nuevaSem : s))
        : [...existentes, nuevaSem];
    } else {
      semanasActualizadas = existentes.filter((s) => s.clave !== claveSemana);
    }

    setObras((prev) =>
      prev.map((o) => (o.id === obraActiva.id ? { ...o, destajosSemanales: semanasActualizadas } : o))
    );

    if (debounceSemanalRef.current) clearTimeout(debounceSemanalRef.current);
    const obraIdTarget = obraActiva.id;
    debounceSemanalRef.current = setTimeout(async () => {
      try {
        await updateDoc(doc(db, 'obras', obraIdTarget), {
          destajosSemanales: semanasActualizadas,
        });
      } catch (err: unknown) {
        console.error('Error al guardar programación semanal de destajos:', err);
        setErrorRed(getErrorMessage(err, 'No se pudo guardar la programación semanal en Firestore.'));
      }
    }, 500);
  };

  // Marcar / desmarcar una semana como Pagada (solo Admin y Administración)
  const toggleSemanaPagada = async (claveSemana: string, anio: number, semana: number) => {
    if (!puedeMarcarPagoDestajo || !obraActiva || guardando) return;
    const existentes = obraActiva.destajosSemanales || [];
    const semActual = existentes.find((s) => s.clave === claveSemana);
    const nuevoEstado = !semActual?.pagada;

    const celdas = semActual?.celdas || {};
    let semanasActualizadas: SemanaDestajoObra[];
    if (nuevoEstado || Object.keys(celdas).length > 0) {
      const actualizada: SemanaDestajoObra = {
        clave: claveSemana,
        anio,
        semana,
        celdas,
        pagada: nuevoEstado,
        ...(nuevoEstado ? { fechaPago: getHoyISO() } : {}),
      };
      semanasActualizadas = semActual
        ? existentes.map((s) => (s.clave === claveSemana ? actualizada : s))
        : [...existentes, actualizada];
    } else {
      semanasActualizadas = existentes.filter((s) => s.clave !== claveSemana);
    }

    setObras((prev) =>
      prev.map((o) => (o.id === obraActiva.id ? { ...o, destajosSemanales: semanasActualizadas } : o))
    );

    setGuardando(true);
    setErrorRed(null);
    try {
      await updateDoc(doc(db, 'obras', obraActiva.id), {
        destajosSemanales: semanasActualizadas,
      });
      mostrarExito(
        nuevoEstado
          ? `Semana ${semana} ${anio} marcada como PAGADA.`
          : `Semana ${semana} ${anio} reabierta como pendiente de pago.`
      );
    } catch (err: unknown) {
      console.error('Error al actualizar estatus de pago semanal:', err);
      setErrorRed(getErrorMessage(err, 'No se pudo actualizar el estatus de pago de la semana.'));
    } finally {
      setGuardando(false);
    }
  };

  // Nombre legible del elemento (código + descripción del Catálogo Autorizado o nombre del Modelo)
  const obtenerNombreElemento = (el: ElementoObra): string => {
    const mod = el.modeloId ? modelos.find((m) => m.id === el.modeloId) : undefined;
    const desc = el.descripcion?.trim();
    const cod = el.codigo?.trim();
    if (cod && desc) return `${cod} — ${desc}`;
    if (desc) return desc;
    if (cod && mod?.nombre) return `${cod} — ${mod.nombre}`;
    return mod?.nombre || cod || 'Concepto sin nombre';
  };

  // Receta efectiva de fabricación para un elemento (usa la copia personalizada de esta obra o la del catálogo)
  const obtenerRecetaEfectiva = (el: ElementoObra): MaterialRequerido[] => {
    if (Array.isArray(el.recetaFabricacion)) {
      return el.recetaFabricacion;
    }
    const mod = el.modeloId ? modelos.find((m) => m.id === el.modeloId) : undefined;
    return mod?.receta || [];
  };

  // Detectar si el Catálogo Autorizado de Obras y Contratos tiene conceptos faltantes o con distinta cantidad
  const hayModelosPorSincronizar = (() => {
    if (!obraActiva?.catalogoAutorizado?.length) return false;
    const partidasValidas = obraActiva.catalogoAutorizado.filter((p) => (Number(p.cantidad) || 0) > 0);
    if (partidasValidas.length === 0) return false;
    const elementos = obraActiva.elementos || [];
    for (const p of partidasValidas) {
      const match =
        elementos.find((el) => el.partidaContratoId === p.id) ||
        (p.modeloId ? elementos.find((el) => !el.partidaContratoId && el.modeloId === p.modeloId) : undefined);
      if (!match || match.cantidad !== Number(p.cantidad)) return true;
    }
    return false;
  })();

  // Copiar / sincronizar TODOS los conceptos desde Obras y Contratos (catalogoAutorizado -> elementos[])
  const sincronizarModelosDesdeObra = async () => {
    if (!esAdmin || !obraActiva || guardando) return;
    const partidasValidas = (obraActiva.catalogoAutorizado || []).filter(
      (p) => (Number(p.cantidad) || 0) > 0
    );

    if (partidasValidas.length === 0) {
      setErrorRed('Esta obra no tiene conceptos con cantidad mayor a 0 en su Catálogo Autorizado (Obras y Contratos).');
      return;
    }

    const elementosResult: ElementoObra[] = [];
    const usados = new Set<string>();
    let agregados = 0;

    partidasValidas.forEach((p, idx) => {
      let match = (obraActiva.elementos || []).find(
        (el) => !usados.has(el.id) && el.partidaContratoId === p.id
      );
      if (!match && p.modeloId) {
        match = (obraActiva.elementos || []).find(
          (el) => !usados.has(el.id) && !el.partidaContratoId && el.modeloId === p.modeloId
        );
      }

      if (match) {
        usados.add(match.id);
        elementosResult.push({
          ...match,
          partidaContratoId: p.id,
          modeloId: p.modeloId || match.modeloId || '',
          codigo: p.codigo || '',
          descripcion: p.descripcion || '',
          cantidad: Number(p.cantidad) || 0,
        });
      } else {
        const mod = p.modeloId ? modelos.find((m) => m.id === p.modeloId) : undefined;
        elementosResult.push({
          id: `el_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`,
          partidaContratoId: p.id,
          modeloId: p.modeloId || '',
          codigo: p.codigo || '',
          descripcion: p.descripcion || '',
          cantidad: Number(p.cantidad) || 0,
          cantFabricacion: 0,
          cantTerminados: 0,
          cantEnPintura: 0,
          cantPorInstalar: 0,
          cantInstalados: 0,
          cantPagados: 0,
          movimientos: [],
          recetaFabricacion: mod?.receta ? mod.receta.map((r) => ({ ...r })) : [],
        });
        agregados++;
      }
    });

    // Conservar elementos legados previos que no estén en el catálogo (p. ej. si ya tenían avances)
    (obraActiva.elementos || []).forEach((el) => {
      if (!usados.has(el.id)) {
        elementosResult.push(el);
      }
    });

    // Asegurar que todos los materiales de las recetas existan en preciosFactura
    const preciosActualizados: PrecioFactura[] = [...(obraActiva.preciosFactura || [])];
    const idsPrecios = new Set(preciosActualizados.map((p) => p.materialId));
    elementosResult.forEach((el) => {
      obtenerRecetaEfectiva(el).forEach((req) => {
        if (!idsPrecios.has(req.materialId)) {
          idsPrecios.add(req.materialId);
          preciosActualizados.push({ materialId: req.materialId, costoRealPorMetro: 0 });
        }
      });
    });

    setGuardando(true);
    setErrorRed(null);
    try {
      await updateDoc(doc(db, 'obras', obraActiva.id), {
        elementos: elementosResult,
        preciosFactura: preciosActualizados,
      });
      mostrarExito(
        agregados > 0
          ? `Se importaron ${agregados} concepto(s) nuevo(s) desde el Catálogo Autorizado de Obras y Contratos.`
          : 'Conceptos y cantidades sincronizados con Obras y Contratos.'
      );
    } catch (err: unknown) {
      console.error('Error al sincronizar conceptos desde Obras y Contratos:', err);
      setErrorRed(getErrorMessage(err, 'No se pudieron sincronizar los conceptos desde Obras y Contratos.'));
    } finally {
      setGuardando(false);
    }
  };

  // Abrir modal para añadir modelo existente o crear uno nuevo en la obra (exclusivo Admin)
  const abrirModalAgregarModelo = () => {
    if (!esAdmin || !obraActiva) return;
    setModalAgregarModelo({
      modo: 'existente',
      modeloId: '',
      codigo: '',
      descripcion: '',
      cantidad: '1',
      guardarEnCatalogo: true,
      receta: [],
      tempMatId: '',
      tempMatMetros: '',
    });
  };

  const agregarPerfilAModalNuevo = () => {
    if (!modalAgregarModelo) return;
    const metros = Number(modalAgregarModelo.tempMatMetros);
    if (!modalAgregarModelo.tempMatId || !Number.isFinite(metros) || metros <= 0) {
      setErrorRed('Selecciona un perfil y captura una cantidad de metros mayor a 0.');
      return;
    }
    setErrorRed(null);
    setModalAgregarModelo({
      ...modalAgregarModelo,
      receta: [
        ...modalAgregarModelo.receta,
        { materialId: modalAgregarModelo.tempMatId, cantidadMetros: metros },
      ],
      tempMatId: '',
      tempMatMetros: '',
    });
  };

  const confirmarAgregarModelo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!esAdmin || !obraActiva || !modalAgregarModelo || guardando) return;

    const cant = Math.floor(Number(modalAgregarModelo.cantidad));
    if (!Number.isFinite(cant) || cant <= 0) {
      setErrorRed('La cantidad meta debe ser mayor a 0.');
      return;
    }

    const codigoLimpio = modalAgregarModelo.codigo.trim().toUpperCase();
    const descLimpia = modalAgregarModelo.descripcion.trim();

    let modeloIdFinal = '';
    let recetaFinal: MaterialRequerido[] = [];

    if (modalAgregarModelo.modo === 'existente') {
      if (!modalAgregarModelo.modeloId) {
        setErrorRed('Selecciona un modelo existente del catálogo.');
        return;
      }
      const mod = modelos.find((m) => m.id === modalAgregarModelo.modeloId);
      if (!mod) {
        setErrorRed('No se encontró el modelo seleccionado.');
        return;
      }
      modeloIdFinal = mod.id;
      recetaFinal = (mod.receta || []).map((r) => ({ ...r }));
    } else {
      if (!descLimpia) {
        setErrorRed('Ingresa un nombre o descripción para el nuevo modelo.');
        return;
      }
      recetaFinal = modalAgregarModelo.receta
        .filter((r) => r.materialId && Number(r.cantidadMetros) > 0)
        .map((r) => ({ materialId: r.materialId, cantidadMetros: Number(r.cantidadMetros) }));

      if (modalAgregarModelo.guardarEnCatalogo) {
        const nuevoId = `mod_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const nuevoModelo: ModeloHerreria = {
          id: nuevoId,
          nombre: descLimpia,
          receta: recetaFinal,
        };
        setGuardando(true);
        setErrorRed(null);
        try {
          await setDoc(doc(db, 'modelos', nuevoId), nuevoModelo);
          modeloIdFinal = nuevoId;
        } catch (err: unknown) {
          console.error('Error al crear modelo en catálogo desde Taller:', err);
          setErrorRed(getErrorMessage(err, 'No se pudo guardar el nuevo modelo en el catálogo.'));
          setGuardando(false);
          return;
        }
      }
    }

    const nuevoElemento: ElementoObra = {
      id: `el_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      modeloId: modeloIdFinal,
      codigo: codigoLimpio,
      descripcion: descLimpia || (modelos.find((m) => m.id === modeloIdFinal)?.nombre || ''),
      cantidad: cant,
      cantFabricacion: 0,
      cantTerminados: 0,
      cantEnPintura: 0,
      cantPorInstalar: 0,
      cantInstalados: 0,
      cantPagados: 0,
      movimientos: [],
      recetaFabricacion: recetaFinal,
    };

    const elementosActualizados = [...(obraActiva.elementos || []), nuevoElemento];

    // Asegurar que los perfiles de la receta aparezcan en preciosFactura
    const preciosActualizados: PrecioFactura[] = [...(obraActiva.preciosFactura || [])];
    const idsPrecios = new Set(preciosActualizados.map((p) => p.materialId));
    recetaFinal.forEach((req) => {
      if (!idsPrecios.has(req.materialId)) {
        idsPrecios.add(req.materialId);
        preciosActualizados.push({ materialId: req.materialId, costoRealPorMetro: 0 });
      }
    });

    setGuardando(true);
    setErrorRed(null);
    try {
      await updateDoc(doc(db, 'obras', obraActiva.id), {
        elementos: elementosActualizados,
        preciosFactura: preciosActualizados,
      });
      setModalAgregarModelo(null);
      mostrarExito(
        `Modelo "${codigoLimpio ? `${codigoLimpio} — ` : ''}${nuevoElemento.descripcion}" agregado (${cant} pz).`
      );
    } catch (err: unknown) {
      console.error('Error al agregar modelo en Taller:', err);
      setErrorRed(getErrorMessage(err, 'No se pudo agregar el modelo a la obra.'));
    } finally {
      setGuardando(false);
    }
  };

  // Abrir modal para editar datos de un modelo/concepto en Taller (exclusivo Admin)
  const abrirModalEditarElemento = (el: ElementoObra) => {
    if (!esAdmin) return;
    const { enFab, terminados, enPintura, porInstalar, instalados } = obtenerConteos(el);
    const minEnProceso = enFab + terminados + enPintura + porInstalar + instalados;
    const mod = el.modeloId ? modelos.find((m) => m.id === el.modeloId) : undefined;
    setModalEditarElemento({
      elementoId: el.id,
      codigo: el.codigo || '',
      descripcion: el.descripcion || mod?.nombre || '',
      cantidad: String(el.cantidad || 1),
      minCantidad: Math.max(1, minEnProceso, el.cantPagados || 0),
    });
  };

  const confirmarEditarElemento = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!esAdmin || !obraActiva || !modalEditarElemento || guardando) return;
    const nuevaCant = Math.floor(Number(modalEditarElemento.cantidad));
    if (!Number.isFinite(nuevaCant) || nuevaCant < modalEditarElemento.minCantidad) {
      setErrorRed(
        `La cantidad meta debe ser al menos ${modalEditarElemento.minCantidad} (piezas ya en proceso o pagadas).`
      );
      return;
    }
    const nuevaDesc = modalEditarElemento.descripcion.trim();
    const nuevoCod = modalEditarElemento.codigo.trim().toUpperCase();
    if (!nuevaDesc && !nuevoCod) {
      setErrorRed('Captura al menos un código o descripción para el modelo.');
      return;
    }

    const elementosActualizados = obraActiva.elementos.map((el) =>
      el.id === modalEditarElemento.elementoId
        ? { ...el, codigo: nuevoCod, descripcion: nuevaDesc, cantidad: nuevaCant }
        : el
    );

    setModalEditarElemento(null);
    await guardarElementosEnNube(
      obraActiva.id,
      elementosActualizados,
      `Modelo "${nuevoCod ? `${nuevoCod} — ` : ''}${nuevaDesc}" actualizado (${nuevaCant} pz).`
    );
  };

  // Eliminar un modelo/concepto de la obra en Taller (exclusivo Admin)
  const eliminarElementoTaller = async (el: ElementoObra) => {
    if (!esAdmin || !obraActiva || guardando) return;
    const nombre = obtenerNombreElemento(el);
    if (
      !confirm(
        `¿Seguro que deseas eliminar "${nombre}" de Taller y Destajos para esta obra? (Esta acción no afecta al Catálogo Autorizado en Obras y Contratos).`
      )
    ) {
      return;
    }
    const elementosActualizados = obraActiva.elementos.filter((item) => item.id !== el.id);
    if (expandedMaterialesId === el.id) {
      setExpandedMaterialesId(null);
      setRecetaBorrador([]);
    }
    if (expandedHistorialId === el.id) {
      setExpandedHistorialId(null);
    }
    await guardarElementosEnNube(
      obraActiva.id,
      elementosActualizados,
      `Modelo "${nombre}" eliminado de Taller y Destajos.`
    );
  };

  // Abrir/cerrar panel de materiales de fabricación por modelo
  const toggleMaterialesElemento = (el: ElementoObra) => {
    if (expandedMaterialesId === el.id) {
      setExpandedMaterialesId(null);
      setRecetaBorrador([]);
      setNuevoMatId('');
      setNuevoMatMetros('');
      return;
    }
    setExpandedMaterialesId(el.id);
    setRecetaBorrador(obtenerRecetaEfectiva(el).map((r) => ({ ...r })));
    setNuevoMatId('');
    setNuevoMatMetros('');
  };

  const agregarMaterialABorrador = () => {
    const metros = Number(nuevoMatMetros);
    if (!nuevoMatId || !Number.isFinite(metros) || metros <= 0) {
      setErrorRed('Selecciona un perfil y captura una cantidad de metros mayor a 0.');
      return;
    }
    setErrorRed(null);
    setRecetaBorrador((prev) => [...prev, { materialId: nuevoMatId, cantidadMetros: metros }]);
    setNuevoMatId('');
    setNuevoMatMetros('');
  };

  // Guardar receta de fabricación personalizada (solo para esta obra, exclusivo Admin)
  const guardarRecetaFabricacion = async (elementoId: string, modeloNombre: string) => {
    if (!esAdmin || !obraActiva || guardando) return;
    const recetaLimpia = recetaBorrador
      .filter((r) => r.materialId && Number(r.cantidadMetros) > 0)
      .map((r) => ({ materialId: r.materialId, cantidadMetros: Number(r.cantidadMetros) }));

    const elementosActualizados = obraActiva.elementos.map((el) =>
      el.id === elementoId ? { ...el, recetaFabricacion: recetaLimpia } : el
    );

    // Asegurar que los materiales nuevos aparezcan en preciosFactura
    const preciosActualizados: PrecioFactura[] = [...(obraActiva.preciosFactura || [])];
    const idsPrecios = new Set(preciosActualizados.map((p) => p.materialId));
    recetaLimpia.forEach((req) => {
      if (!idsPrecios.has(req.materialId)) {
        idsPrecios.add(req.materialId);
        preciosActualizados.push({ materialId: req.materialId, costoRealPorMetro: 0 });
      }
    });

    setGuardando(true);
    setErrorRed(null);
    try {
      await updateDoc(doc(db, 'obras', obraActiva.id), {
        elementos: elementosActualizados,
        preciosFactura: preciosActualizados,
      });
      mostrarExito(`Materiales de fabricación actualizados para "${modeloNombre}" (solo en esta obra).`);
    } catch (err: unknown) {
      console.error('Error al guardar receta de fabricación:', err);
      setErrorRed(getErrorMessage(err, 'No se pudieron guardar los materiales de fabricación.'));
    } finally {
      setGuardando(false);
    }
  };

  // Restaurar receta de fabricación desde el catálogo maestro (exclusivo Admin)
  const restaurarRecetaCatalogo = async (el: ElementoObra, modeloNombre: string) => {
    if (!esAdmin || !obraActiva || guardando) return;
    const mod = modelos.find((m) => m.id === el.modeloId);
    const recetaOriginal = (mod?.receta || []).map((r) => ({ ...r }));

    const elementosActualizados = obraActiva.elementos.map((item) => {
      if (item.id !== el.id) return item;
      const copia = { ...item };
      delete copia.recetaFabricacion;
      return copia;
    });

    setRecetaBorrador(recetaOriginal);
    await guardarElementosEnNube(
      obraActiva.id,
      elementosActualizados,
      `Receta de "${modeloNombre}" restaurada desde el Catálogo de Modelos.`
    );
  };

  // Actualizar precio por tramo de un material en la obra (Admin y Administración)
  const actualizarPrecioMaterialObra = (materialId: string, valorStr: string) => {
    if (!puedeEditarPrecioDestajo || !obraActiva) return;
    const num = valorStr.trim() === '' ? 0 : Math.max(0, Number(valorStr));
    if (Number.isNaN(num)) return;

    const existentes = obraActiva.preciosFactura || [];
    const yaExiste = existentes.some((p) => p.materialId === materialId);
    const preciosActualizados: PrecioFactura[] = yaExiste
      ? existentes.map((p) => (p.materialId === materialId ? { ...p, costoRealPorMetro: num } : p))
      : [...existentes, { materialId, costoRealPorMetro: num }];

    setObras((prev) =>
      prev.map((o) => (o.id === obraActiva.id ? { ...o, preciosFactura: preciosActualizados } : o))
    );

    if (debouncePrecioMatRef.current) clearTimeout(debouncePrecioMatRef.current);
    const obraIdTarget = obraActiva.id;
    debouncePrecioMatRef.current = setTimeout(async () => {
      try {
        await updateDoc(doc(db, 'obras', obraIdTarget), {
          preciosFactura: preciosActualizados,
        });
        setErrorRed(null);
      } catch (err: unknown) {
        console.error('Error al actualizar precio de material en Taller:', err);
        setErrorRed(getErrorMessage(err, 'No se pudo guardar el precio del material en Firestore.'));
      }
    }, 500);
  };

  // Calcular costo destajo unitario para un elemento de cualquier obra (manual o receta * preciosFactura)
  const calcularCostoUnitarioEnObra = (obra: Obra | undefined, el: ElementoObra) => {
    const receta = obtenerRecetaEfectiva(el);
    let calculado = 0;
    receta.forEach((req) => {
      const mat = materiales.find((m) => m.id === req.materialId);
      const longitudVenta = mat?.longitudTramo || 6;
      const precioObj = obra?.preciosFactura?.find((p) => p.materialId === req.materialId);
      const precioPorTramo = precioObj ? precioObj.costoRealPorMetro : 0;
      calculado += req.cantidadMetros * (precioPorTramo / longitudVenta);
    });
    const tieneManual = typeof el.precioDestajoManual === 'number' && el.precioDestajoManual > 0;
    return {
      calculado,
      tieneManual,
      aplicado: tieneManual ? el.precioDestajoManual! : calculado,
    };
  };

  // Calcular costo destajo unitario (manual si existe, de lo contrario receta de fabricación * preciosFactura)
  const calcularCostoDestajoUnitario = (el: ElementoObra) =>
    calcularCostoUnitarioEnObra(obraActiva, el);

  // Lista consolidada de todos los materiales usados por todos los modelos de la obra activa
  // Suma (metros por pieza × cantidad de piezas de cada modelo)
  const materialesConsolidados = (() => {
    if (!obraActiva?.elementos?.length) return [];
    const mapa = new Map<
      string,
      { materialId: string; totalMetros: number; desgloseModelos: string[] }
    >();

    obraActiva.elementos.forEach((el) => {
      const nombreMod = obtenerNombreElemento(el);
      const cantPiezas = Number(el.cantidad) || 0;
      if (cantPiezas <= 0) return;
      const receta = obtenerRecetaEfectiva(el);
      receta.forEach((req) => {
        const metrosPza = Number(req.cantidadMetros) || 0;
        if (!req.materialId || metrosPza <= 0) return;
        const metrosTot = metrosPza * cantPiezas;
        const actual = mapa.get(req.materialId) || {
          materialId: req.materialId,
          totalMetros: 0,
          desgloseModelos: [],
        };
        actual.totalMetros += metrosTot;
        actual.desgloseModelos.push(
          `${nombreMod} (${cantPiezas} pz × ${metrosPza.toFixed(2)}m = ${metrosTot.toFixed(2)}m)`
        );
        mapa.set(req.materialId, actual);
      });
    });

    return Array.from(mapa.values())
      .map((entry) => {
        const mat = materiales.find((m) => m.id === entry.materialId);
        const longitudTramo = mat?.longitudTramo && mat.longitudTramo > 0 ? mat.longitudTramo : 6;
        const tramos = entry.totalMetros > 0 ? Math.ceil(entry.totalMetros / longitudTramo) : 0;
        const precioObj = obraActiva.preciosFactura?.find((p) => p.materialId === entry.materialId);
        const precioPorTramo = precioObj ? precioObj.costoRealPorMetro : 0;
        const costoPorMetro = precioPorTramo / longitudTramo;
        const costoTotal = entry.totalMetros * costoPorMetro;
        return {
          materialId: entry.materialId,
          nombre: mat?.nombre || entry.materialId,
          pesoPorMetro: mat?.pesoPorMetro || 0,
          longitudTramo,
          totalMetros: entry.totalMetros,
          tramos,
          precioPorTramo,
          costoPorMetro,
          costoTotal,
          desgloseModelos: entry.desgloseModelos,
        };
      })
      .sort((a, b) => b.totalMetros - a.totalMetros);
  })();

  // Helper para priorizar los perfiles en uso de la obra al inicio del dropdown
  const renderOpcionesPerfilesObra = () => {
    const idsEnObra = new Set(materialesConsolidados.map((m) => m.materialId));
    const enObra = materiales.filter((m) => idsEnObra.has(m.id));
    const resto = materiales.filter((m) => !idsEnObra.has(m.id));
    if (enObra.length === 0) {
      return materiales.map((m) => (
        <option key={m.id} value={m.id}>
          {m.nombre} ({m.pesoPorMetro} kg/m • Tramo {m.longitudTramo || 6}m)
        </option>
      ));
    }
    return (
      <>
        <optgroup label="⭐ Perfiles usados en esta obra">
          {enObra.map((m) => (
            <option key={m.id} value={m.id}>
              {m.nombre} ({m.pesoPorMetro} kg/m • Tramo {m.longitudTramo || 6}m)
            </option>
          ))}
        </optgroup>
        {resto.length > 0 && (
          <optgroup label="📋 Todos los demás perfiles">
            {resto.map((m) => (
              <option key={m.id} value={m.id}>
                {m.nombre} ({m.pesoPorMetro} kg/m • Tramo {m.longitudTramo || 6}m)
              </option>
            ))}
          </optgroup>
        )}
      </>
    );
  };

  // Datos calculados para la matriz semanal de destajos
  const semanasCalendario = generarSemanasDelAnio(anioDestajo);
  const mapaSemanasGuardadas = new Map<string, SemanaDestajoObra>();
  (obraActiva?.destajosSemanales || []).forEach((s) => {
    mapaSemanasGuardadas.set(s.clave, s);
  });

  // Acumulados reales por elemento (a lo largo de todas las semanas guardadas)
  const acumuladoRealPorElemento = new Map<string, number>();
  (obraActiva?.destajosSemanales || []).forEach((s) => {
    Object.entries(s.celdas || {}).forEach(([elId, celda]) => {
      if (celda?.real) {
        acumuladoRealPorElemento.set(elId, (acumuladoRealPorElemento.get(elId) || 0) + celda.real);
      }
    });
  });

  // Totales financieros de la obra seleccionada (para Admin y Administración)
  const elementosObra = obraActiva?.elementos || [];
  let granTotalContratado = 0;
  let granTotalProyectadoDinero = 0;
  let granTotalRealDinero = 0;
  let granTotalPagadoDinero = 0;

  if (obraActiva && puedeVerSeccionDestajos) {
    elementosObra.forEach((el) => {
      const { aplicado } = calcularCostoDestajoUnitario(el);
      granTotalContratado += (el.cantidad || 0) * aplicado;
    });
    (obraActiva.destajosSemanales || []).forEach((s) => {
      let realSem = 0;
      let proySem = 0;
      elementosObra.forEach((el) => {
        const { aplicado } = calcularCostoDestajoUnitario(el);
        const celda = s.celdas?.[el.id];
        if (celda?.proyectado) proySem += celda.proyectado * aplicado;
        if (celda?.real) realSem += celda.real * aplicado;
      });
      granTotalProyectadoDinero += proySem;
      granTotalRealDinero += realSem;
      if (s.pagada) granTotalPagadoDinero += realSem;
    });
  }

  const semanasVisibles = semanasCalendario.filter((sem) => {
    if (filtroSemanas === 'todas') return true;
    if (filtroSemanas === 'q1') return sem.trimestre === 1;
    if (filtroSemanas === 'q2') return sem.trimestre === 2;
    if (filtroSemanas === 'q3') return sem.trimestre === 3;
    if (filtroSemanas === 'q4') return sem.trimestre === 4;
    if (filtroSemanas === 'con_movimiento') {
      const guardada = mapaSemanasGuardadas.get(sem.clave);
      if (!guardada) return false;
      if (guardada.pagada) return true;
      return Object.values(guardada.celdas || {}).some(
        (c) => (c?.proyectado || 0) > 0 || (c?.real || 0) > 0
      );
    }
    return true;
  });

  // ====================================================================
  // SECCIÓN 4: CÁLCULO DEL CONCENTRADO GLOBAL POR SEMANA (TODAS LAS OBRAS)
  // ====================================================================
  const semanasCalendarioGlobal = generarSemanasDelAnio(anioGlobal);
  const resumenGlobalPorSemana = (() => {
    if (!puedeVerResumenGlobal) return [];

    // Pre-indexar semanas guardadas por obra para acceso O(1)
    const obrasConMapa = obras.map((obra) => {
      const mapa = new Map<string, SemanaDestajoObra>();
      (obra.destajosSemanales || []).forEach((s) => mapa.set(s.clave, s));
      return { obra, mapa };
    });

    return semanasCalendarioGlobal.map((sem) => {
      let totalProyectado = 0;
      let totalReal = 0;
      let totalPagado = 0;
      const desgloseObras: {
        obraId: string;
        obraNombre: string;
        proyectado: number;
        real: number;
        pagada: boolean;
      }[] = [];

      obrasConMapa.forEach(({ obra, mapa }) => {
        const guardada = mapa.get(sem.clave);
        if (!guardada) return;

        let proyObra = 0;
        let realObra = 0;
        let pzasObra = 0;

        (obra.elementos || []).forEach((el) => {
          const celda = guardada.celdas?.[el.id];
          if (!celda) return;
          const p = celda.proyectado || 0;
          const r = celda.real || 0;
          if (p <= 0 && r <= 0) return;
          pzasObra += p + r;
          const { aplicado } = calcularCostoUnitarioEnObra(obra, el);
          proyObra += p * aplicado;
          realObra += r * aplicado;
        });

        if (pzasObra > 0 || guardada.pagada) {
          totalProyectado += proyObra;
          totalReal += realObra;
          if (guardada.pagada) totalPagado += realObra;
          desgloseObras.push({
            obraId: obra.id,
            obraNombre: obra.nombre,
            proyectado: proyObra,
            real: realObra,
            pagada: !!guardada.pagada,
          });
        }
      });

      return {
        sem,
        desgloseObras,
        totalProyectado,
        totalReal,
        totalPagado,
        totalPendiente: Math.max(0, totalReal - totalPagado),
      };
    });
  })();

  const resumenGlobalVisibles = resumenGlobalPorSemana.filter((row) => {
    if (filtroGlobal === 'todas') return true;
    if (filtroGlobal === 'q1') return row.sem.trimestre === 1;
    if (filtroGlobal === 'q2') return row.sem.trimestre === 2;
    if (filtroGlobal === 'q3') return row.sem.trimestre === 3;
    if (filtroGlobal === 'q4') return row.sem.trimestre === 4;
    if (filtroGlobal === 'con_movimiento') return row.desgloseObras.length > 0;
    return true;
  });

  const kpiGlobalProyectado = resumenGlobalPorSemana.reduce((acc, r) => acc + r.totalProyectado, 0);
  const kpiGlobalReal = resumenGlobalPorSemana.reduce((acc, r) => acc + r.totalReal, 0);
  const kpiGlobalPagado = resumenGlobalPorSemana.reduce((acc, r) => acc + r.totalPagado, 0);
  const kpiGlobalPendiente = Math.max(0, kpiGlobalReal - kpiGlobalPagado);

  return (
    <div className="space-y-6">
      {errorRed && (
        <div className="bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 px-4 py-3 rounded-xl text-xs font-bold flex items-center justify-between">
          <span>⚠️ {errorRed}</span>
          <button type="button" onClick={() => setErrorRed(null)} className="ml-3 font-black cursor-pointer">✕</button>
        </div>
      )}

      {exitoMsg && (
        <div className="bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 px-4 py-3 rounded-xl text-xs font-bold flex items-center justify-between">
          <span>✓ {exitoMsg}</span>
          <button type="button" onClick={() => setExitoMsg(null)} className="ml-3 font-black cursor-pointer">✕</button>
        </div>
      )}

      {/* SELECTOR DE OBRA */}
      <div className="bg-gray-900 p-4 rounded-xl text-white flex flex-wrap gap-4 items-center shadow-lg">
        <h2 className="font-black text-lg flex items-center gap-2">
          <span>👨‍🏭</span> {puedeVerSeccionDestajos ? 'Control de Taller, Pintura y Destajos' : 'Control de Taller, Pintura y Montaje'}
        </h2>
        <select
          className="flex-1 min-w-[260px] p-2.5 border border-gray-700 bg-gray-800 text-white rounded-lg text-sm font-medium focus:ring-2 focus:ring-blue-500"
          value={obraActivaId}
          onChange={(e) => {
            setObraActivaId(e.target.value);
            setExpandedHistorialId(null);
            setExpandedMaterialesId(null);
            setRecetaBorrador([]);
          }}
          disabled={cargandoObras}
        >
          <option value="">
            {cargandoObras
              ? 'Cargando obras desde la nube...'
              : puedeVerSeccionDestajos
                ? '-- Seleccione una Obra para controlar producción y destajos --'
                : '-- Seleccione una Obra para controlar producción --'}
          </option>
          {obras.map((o) => (
            <option key={o.id} value={o.id}>
              {o.nombre} ({o.cliente})
            </option>
          ))}
        </select>
      </div>

      {obraActiva && (
        <>
          {!puedeVerAvanceFisico && !puedeVerMaterialesConPrecio && !puedeVerSeccionDestajos && !puedeVerResumenGlobal && (
            <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 rounded-xl p-6 text-center text-xs font-bold text-amber-800 dark:text-amber-200">
              No tienes submódulos habilitados en Taller y Destajos. Solicita al administrador activar al menos una sección en Control de Usuarios.
            </div>
          )}

          {/* ==================================================================== */}
          {/* SECCIÓN 1: AVANCE FÍSICO, PINTURA Y MONTAJE (10 COLUMNAS EN ORDEN) */}
          {/* ==================================================================== */}
          {puedeVerAvanceFisico && (
          <div className="bg-white dark:bg-gray-900 p-5 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
            <div className="flex flex-wrap justify-between items-center gap-2 mb-4 border-b border-gray-200 dark:border-gray-800 pb-3">
              <div>
                <h3 className="font-black text-gray-900 dark:text-white text-base">
                  1. Avance Físico, Pintura y Montaje
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Mueve lotes totales o parciales etapa por etapa. Selecciona una fecha o haz clic en el botón de cada etapa para trasladar piezas.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold">
                {esAdmin && (
                  <button
                    type="button"
                    disabled={guardando}
                    onClick={abrirModalAgregarModelo}
                    className="px-3 py-1 rounded-full bg-indigo-600 hover:bg-indigo-700 text-white border border-indigo-600 shadow-sm transition-colors cursor-pointer disabled:opacity-50"
                    title="Añadir un modelo existente del catálogo o crear un modelo nuevo en esta obra"
                  >
                    ➕ Agregar Modelo
                  </button>
                )}
                {esAdmin && (
                  <button
                    type="button"
                    disabled={guardando}
                    onClick={sincronizarModelosDesdeObra}
                    className={`px-3 py-1 rounded-full border transition-colors cursor-pointer disabled:opacity-50 ${
                      hayModelosPorSincronizar
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 shadow-sm animate-pulse'
                        : 'bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                    }`}
                    title="Copiar o actualizar los modelos contratados desde Obras y Contratos hacia esta sección"
                  >
                    🔄 {hayModelosPorSincronizar ? 'Copiar modelos nuevos de Obras' : 'Sincronizar desde Obras'}
                  </button>
                )}
                {esAdmin && (
                  <span className="px-2.5 py-1 rounded-full bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-300 dark:border-blue-800">
                    🛡️ Modo Admin: cantidades editables
                  </span>
                )}
                <span className="px-2.5 py-1 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800">
                  ⏳ Alerta: &gt;7 días en pintura
                </span>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-800">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-b border-gray-200 dark:border-gray-700">
                  <tr>
                    <th className="p-2.5 font-bold min-w-[210px] sticky left-0 bg-gray-100 dark:bg-gray-800 z-10 border-r border-gray-200 dark:border-gray-700">
                      1. Modelo / Concepto
                    </th>
                    <th className="p-2.5 text-center font-bold bg-yellow-50 dark:bg-yellow-950/40 text-yellow-800 dark:text-yellow-300">
                      2. En Fabricación
                    </th>
                    <th className="p-2.5 text-center font-bold">3. Inicio Fab.</th>
                    <th className="p-2.5 text-center font-bold">4. Término Fab.</th>
                    <th className="p-2.5 text-center font-bold bg-blue-50 dark:bg-blue-950/40 text-blue-800 dark:text-blue-300">
                      5. Terminados
                    </th>
                    <th className="p-2.5 text-center font-bold">6. Envío a Pintura</th>
                    <th className="p-2.5 text-center font-bold bg-purple-50 dark:bg-purple-950/40 text-purple-800 dark:text-purple-300">
                      7. En Pintura
                    </th>
                    <th className="p-2.5 text-center font-bold">8. Recogidos Pintura</th>
                    <th className="p-2.5 text-center font-bold bg-cyan-50 dark:bg-cyan-950/40 text-cyan-800 dark:text-cyan-300">
                      9. Por Instalar
                    </th>
                    <th className="p-2.5 text-center font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300">
                      10. Fecha Instalación
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {(!obraActiva.elementos || obraActiva.elementos.length === 0) && (
                    <tr>
                      <td colSpan={10} className="p-8 text-center text-gray-400 dark:text-gray-500 italic">
                        No hay modelos asignados a esta obra. Agrégalos o impórtalos desde <strong>Obras y Contratos</strong>.
                      </td>
                    </tr>
                  )}
                  {obraActiva.elementos?.map((el) => {
                    const nombreEl = obtenerNombreElemento(el);
                    const { enFab, terminados, enPintura, porInstalar, instalados, pendiente } = obtenerConteos(el);
                    const diasPintura = enPintura > 0 ? calcularDiasTranscurridos(el.fechaEnvioPintura) : 0;
                    const alertaPintura = enPintura > 0 && diasPintura > 7;
                    const movs = el.movimientos || [];
                    const historialAbierto = expandedHistorialId === el.id;
                    const recetaEfectiva = obtenerRecetaEfectiva(el);
                    const materialesAbierto = expandedMaterialesId === el.id;
                    const recetaPersonalizada = Array.isArray(el.recetaFabricacion);

                    return (
                      <Fragment key={el.id}>
                        <tr className="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
                          {/* 1. Modelo / Concepto */}
                          <td className="p-2.5 sticky left-0 bg-white dark:bg-gray-900 z-10 border-r border-gray-200 dark:border-gray-800">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="font-bold text-gray-900 dark:text-white whitespace-normal max-w-[220px] leading-tight">
                                  {nombreEl}
                                </p>
                                <div className="flex flex-wrap items-center gap-1.5 mt-1 text-[10px]">
                                  <span className="font-bold bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 px-1.5 py-0.5 rounded">
                                    Meta: {el.cantidad} pz
                                  </span>
                                  <span
                                    className={`font-bold px-1.5 py-0.5 rounded ${
                                      pendiente > 0
                                        ? 'bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-200'
                                        : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300'
                                    }`}
                                  >
                                    Pend: {pendiente}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => toggleMaterialesElemento(el)}
                                    className={`font-bold px-1.5 py-0.5 rounded border transition-colors cursor-pointer ${
                                      materialesAbierto
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-indigo-100 dark:bg-indigo-950/60 hover:bg-indigo-200 dark:hover:bg-indigo-900/70 text-indigo-700 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800'
                                    }`}
                                    title={
                                      esAdmin
                                        ? 'Haz clic para ver y editar los materiales y cantidades de este modelo'
                                        : 'Haz clic para ver los materiales y cantidades de este modelo'
                                    }
                                  >
                                    {recetaPersonalizada ? '✏️ Receta obra' : '🔩 Ver receta'} ({recetaEfectiva.length})
                                  </button>
                                </div>
                              </div>
                              <div className="flex flex-col gap-1 flex-shrink-0">
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => toggleMaterialesElemento(el)}
                                    className={`text-[10px] font-bold px-1.5 py-1 rounded border transition-colors cursor-pointer ${
                                      materialesAbierto
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700 hover:bg-indigo-100'
                                    }`}
                                    title={
                                      esAdmin
                                        ? 'Ver y editar materiales de fabricación de este modelo (solo esta obra)'
                                        : 'Ver lista de materiales de fabricación de este modelo'
                                    }
                                  >
                                    🔩 {recetaEfectiva.length}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setExpandedHistorialId(historialAbierto ? null : el.id)}
                                    className={`text-[10px] font-bold px-1.5 py-1 rounded border transition-colors cursor-pointer ${
                                      historialAbierto
                                        ? 'bg-blue-600 text-white border-blue-600'
                                        : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-300 dark:border-gray-700 hover:bg-blue-50'
                                    }`}
                                    title="Ver historial de movimientos y opción Deshacer"
                                  >
                                    🕒 {movs.length}
                                  </button>
                                </div>
                                {esAdmin && (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={guardando}
                                      onClick={() => abrirModalEditarElemento(el)}
                                      className="flex-1 text-[10px] font-bold px-1.5 py-0.5 rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 hover:bg-amber-100 transition-colors cursor-pointer disabled:opacity-50"
                                      title="Editar código, descripción o cantidad meta de este modelo"
                                    >
                                      ✏️
                                    </button>
                                    <button
                                      type="button"
                                      disabled={guardando}
                                      onClick={() => eliminarElementoTaller(el)}
                                      className="flex-1 text-[10px] font-bold px-1.5 py-0.5 rounded border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 hover:bg-red-100 transition-colors cursor-pointer disabled:opacity-50"
                                      title="Eliminar este modelo de Taller y Destajos"
                                    >
                                      🗑️
                                    </button>
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* 2. En Fabricación */}
                          <td className="p-2.5 text-center bg-yellow-50/50 dark:bg-yellow-950/20">
                            {esAdmin ? (
                              <input
                                type="number"
                                min={0}
                                max={enFab + pendiente}
                                value={enFab}
                                onChange={(e) => actualizarCantidadAdmin(el.id, 'cantFabricacion', e.target.value)}
                                className="w-16 px-1.5 py-1 rounded-lg font-black text-sm text-center text-yellow-800 dark:text-yellow-300 bg-white dark:bg-gray-800 border border-yellow-400 dark:border-yellow-700 focus:ring-2 focus:ring-yellow-500 outline-none"
                                title="Edición directa Admin: En Fabricación"
                              />
                            ) : (
                              <span className="inline-block min-w-[36px] px-2 py-1 rounded-lg font-black text-sm text-yellow-800 dark:text-yellow-300 bg-yellow-100/80 dark:bg-yellow-900/40">
                                {enFab}
                              </span>
                            )}
                          </td>

                          {/* 3. Inicio Fab. */}
                          <td className="p-2.5 text-center">
                            <div className="flex flex-col items-center gap-1">
                              <input
                                type="date"
                                value={el.fechaInicioFab || ''}
                                disabled={pendiente <= 0 || guardando}
                                onChange={(e) => {
                                  if (e.target.value && pendiente > 0) {
                                    abrirModalMovimiento(el, 'en_fabricacion', e.target.value);
                                  }
                                }}
                                className="p-1 border border-gray-300 dark:border-gray-700 rounded text-[11px] bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200 disabled:opacity-50"
                              />
                              <button
                                type="button"
                                disabled={pendiente <= 0 || guardando}
                                onClick={() => abrirModalMovimiento(el, 'en_fabricacion')}
                                className="w-full bg-yellow-600 hover:bg-yellow-700 disabled:opacity-40 text-white font-bold px-2 py-0.5 rounded text-[10px] cursor-pointer transition-colors"
                              >
                                + Iniciar ({pendiente})
                              </button>
                            </div>
                          </td>

                          {/* 4. Término Fab. */}
                          <td className="p-2.5 text-center">
                            <div className="flex flex-col items-center gap-1">
                              <input
                                type="date"
                                value={el.fechaTerminoFab || ''}
                                disabled={enFab <= 0 || guardando}
                                onChange={(e) => {
                                  if (e.target.value && enFab > 0) {
                                    abrirModalMovimiento(el, 'terminados', e.target.value);
                                  }
                                }}
                                className="p-1 border border-gray-300 dark:border-gray-700 rounded text-[11px] bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200 disabled:opacity-50"
                              />
                              <button
                                type="button"
                                disabled={enFab <= 0 || guardando}
                                onClick={() => abrirModalMovimiento(el, 'terminados')}
                                className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white font-bold px-2 py-0.5 rounded text-[10px] cursor-pointer transition-colors"
                              >
                                → Terminar ({enFab})
                              </button>
                            </div>
                          </td>

                          {/* 5. Terminados */}
                          <td className="p-2.5 text-center bg-blue-50/50 dark:bg-blue-950/20">
                            {esAdmin ? (
                              <input
                                type="number"
                                min={0}
                                max={terminados + pendiente}
                                value={terminados}
                                onChange={(e) => actualizarCantidadAdmin(el.id, 'cantTerminados', e.target.value)}
                                className="w-16 px-1.5 py-1 rounded-lg font-black text-sm text-center text-blue-800 dark:text-blue-300 bg-white dark:bg-gray-800 border border-blue-400 dark:border-blue-700 focus:ring-2 focus:ring-blue-500 outline-none"
                                title="Edición directa Admin: Terminados"
                              />
                            ) : (
                              <span className="inline-block min-w-[36px] px-2 py-1 rounded-lg font-black text-sm text-blue-800 dark:text-blue-300 bg-blue-100/80 dark:bg-blue-900/40">
                                {terminados}
                              </span>
                            )}
                          </td>

                          {/* 6. Envío a Pintura (Fecha) */}
                          <td className="p-2.5 text-center">
                            <div className="flex flex-col items-center gap-1">
                              <input
                                type="date"
                                value={el.fechaEnvioPintura || ''}
                                disabled={terminados <= 0 || guardando}
                                onChange={(e) => {
                                  if (e.target.value && terminados > 0) {
                                    abrirModalMovimiento(el, 'en_pintura', e.target.value);
                                  }
                                }}
                                className="p-1 border border-gray-300 dark:border-gray-700 rounded text-[11px] bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200 disabled:opacity-50"
                              />
                              <button
                                type="button"
                                disabled={terminados <= 0 || guardando}
                                onClick={() => abrirModalMovimiento(el, 'en_pintura')}
                                className="w-full bg-purple-600 hover:bg-purple-700 disabled:opacity-40 text-white font-bold px-2 py-0.5 rounded text-[10px] cursor-pointer transition-colors"
                              >
                                → Pintura ({terminados})
                              </button>
                            </div>
                          </td>

                          {/* 7. En Pintura (+ Alerta >7 días) */}
                          <td className="p-2.5 text-center bg-purple-50/50 dark:bg-purple-950/20">
                            <div className="flex flex-col items-center gap-1">
                              {esAdmin ? (
                                <input
                                  type="number"
                                  min={0}
                                  max={enPintura + pendiente}
                                  value={enPintura}
                                  onChange={(e) => actualizarCantidadAdmin(el.id, 'cantEnPintura', e.target.value)}
                                  className={`w-16 px-1.5 py-1 rounded-lg font-black text-sm text-center bg-white dark:bg-gray-800 outline-none focus:ring-2 ${
                                    alertaPintura
                                      ? 'text-red-700 dark:text-red-300 border-2 border-red-400 focus:ring-red-500'
                                      : 'text-purple-800 dark:text-purple-300 border border-purple-400 dark:border-purple-700 focus:ring-purple-500'
                                  }`}
                                  title="Edición directa Admin: En Pintura"
                                />
                              ) : (
                                <span
                                  className={`inline-block min-w-[36px] px-2 py-1 rounded-lg font-black text-sm ${
                                    alertaPintura
                                      ? 'bg-red-100 dark:bg-red-900/60 text-red-700 dark:text-red-300 ring-1 ring-red-400'
                                      : 'bg-purple-100/80 dark:bg-purple-900/40 text-purple-800 dark:text-purple-300'
                                  }`}
                                >
                                  {enPintura}
                                </span>
                              )}
                              {alertaPintura && (
                                <span
                                  className="text-[10px] font-black px-1.5 py-0.5 rounded bg-amber-100 dark:bg-red-950/80 text-red-700 dark:text-amber-300 border border-red-300 dark:border-red-700"
                                  title={`Enviado el ${el.fechaEnvioPintura} (hace ${diasPintura} días)`}
                                >
                                  ⚠️ {diasPintura}d sin recoger
                                </span>
                              )}
                            </div>
                          </td>

                          {/* 8. Recogidos de Pintura */}
                          <td className="p-2.5 text-center">
                            <div className="flex flex-col items-center gap-1">
                              <input
                                type="date"
                                value={el.fechaRecogidoPintura || ''}
                                disabled={enPintura <= 0 || guardando}
                                onChange={(e) => {
                                  if (e.target.value && enPintura > 0) {
                                    abrirModalMovimiento(el, 'por_instalar', e.target.value);
                                  }
                                }}
                                className="p-1 border border-gray-300 dark:border-gray-700 rounded text-[11px] bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200 disabled:opacity-50"
                              />
                              <button
                                type="button"
                                disabled={enPintura <= 0 || guardando}
                                onClick={() => abrirModalMovimiento(el, 'por_instalar')}
                                className="w-full bg-cyan-600 hover:bg-cyan-700 disabled:opacity-40 text-white font-bold px-2 py-0.5 rounded text-[10px] cursor-pointer transition-colors"
                              >
                                → Recoger ({enPintura})
                              </button>
                            </div>
                          </td>

                          {/* 9. Por Instalar */}
                          <td className="p-2.5 text-center bg-cyan-50/50 dark:bg-cyan-950/20">
                            {esAdmin ? (
                              <input
                                type="number"
                                min={0}
                                max={porInstalar + pendiente}
                                value={porInstalar}
                                onChange={(e) => actualizarCantidadAdmin(el.id, 'cantPorInstalar', e.target.value)}
                                className="w-16 px-1.5 py-1 rounded-lg font-black text-sm text-center text-cyan-800 dark:text-cyan-300 bg-white dark:bg-gray-800 border border-cyan-400 dark:border-cyan-700 focus:ring-2 focus:ring-cyan-500 outline-none"
                                title="Edición directa Admin: Por Instalar"
                              />
                            ) : (
                              <span className="inline-block min-w-[36px] px-2 py-1 rounded-lg font-black text-sm text-cyan-800 dark:text-cyan-300 bg-cyan-100/80 dark:bg-cyan-900/40">
                                {porInstalar}
                              </span>
                            )}
                          </td>

                          {/* 10. Fecha Instalación (-> Instalados) */}
                          <td className="p-2.5 text-center bg-emerald-50/50 dark:bg-emerald-950/20">
                            <div className="flex flex-col items-center gap-1">
                              <div className="flex items-center gap-1">
                                {esAdmin ? (
                                  <div className="inline-flex items-center gap-1 bg-white dark:bg-gray-800 border border-emerald-400 dark:border-emerald-700 rounded px-1.5 py-0.5">
                                    <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300">Inst:</span>
                                    <input
                                      type="number"
                                      min={el.cantPagados || 0}
                                      max={instalados + pendiente}
                                      value={instalados}
                                      onChange={(e) => actualizarCantidadAdmin(el.id, 'cantInstalados', e.target.value)}
                                      className="w-12 text-center font-black text-[11px] text-emerald-800 dark:text-emerald-300 bg-transparent outline-none"
                                      title="Edición directa Admin: Instalados"
                                    />
                                    <span className="text-[10px] font-bold text-gray-500 dark:text-gray-400">/{el.cantidad}</span>
                                  </div>
                                ) : (
                                  <span className="text-[10px] font-black text-emerald-700 dark:text-emerald-300 bg-emerald-100 dark:bg-emerald-900/50 px-1.5 py-0.5 rounded">
                                    Inst: {instalados}/{el.cantidad}
                                  </span>
                                )}
                              </div>
                              <input
                                type="date"
                                value={el.fechaInstalacion || ''}
                                disabled={porInstalar <= 0 || guardando}
                                onChange={(e) => {
                                  if (e.target.value && porInstalar > 0) {
                                    abrirModalMovimiento(el, 'instalados', e.target.value);
                                  }
                                }}
                                className="p-1 border border-emerald-300 dark:border-emerald-700 rounded text-[11px] bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200 disabled:opacity-50"
                              />
                              <button
                                type="button"
                                disabled={porInstalar <= 0 || guardando}
                                onClick={() => abrirModalMovimiento(el, 'instalados')}
                                className="w-full bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold px-2 py-0.5 rounded text-[10px] cursor-pointer transition-colors"
                              >
                                ✓ Instalar ({porInstalar})
                              </button>
                            </div>
                          </td>
                        </tr>

                        {/* PANEL DESPLEGABLE DE MATERIALES DE FABRICACIÓN DEL MODELO */}
                        {materialesAbierto && (
                          <tr className="bg-indigo-50/60 dark:bg-indigo-950/30">
                            <td colSpan={10} className="p-4 whitespace-normal">
                              <div className="flex flex-wrap justify-between items-center gap-2 mb-3">
                                <div>
                                  <span className="text-xs font-black text-indigo-950 dark:text-indigo-200">
                                    🔩 Materiales de Fabricación — {nombreEl} ({el.cantidad} pz contratadas)
                                  </span>
                                  <p className="text-[11px] text-gray-600 dark:text-gray-400">
                                    {esAdmin
                                      ? 'Edita los perfiles o metros para la fabricación de esta obra. Los cambios no alteran el Catálogo de Modelos ni otras obras.'
                                      : 'Lista de perfiles y metros asignados para fabricar este modelo en esta obra.'}
                                  </p>
                                </div>
                                {esAdmin && (
                                  <div className="flex flex-wrap items-center gap-2">
                                    <select
                                      defaultValue=""
                                      onChange={(e) => {
                                        const modeloOrigen = modelos.find((m) => m.id === e.target.value);
                                        if (modeloOrigen) {
                                          setRecetaBorrador(modeloOrigen.receta.map((r) => ({ ...r })));
                                        }
                                        e.target.value = '';
                                      }}
                                      className="p-1.5 border border-indigo-300 dark:border-indigo-700 rounded-lg text-[11px] font-bold bg-white dark:bg-gray-800 text-indigo-900 dark:text-indigo-200"
                                      title="Copiar materiales desde un modelo existente del Catálogo de Modelos"
                                    >
                                      <option value="">📋 Cargar receta de modelo...</option>
                                      {modelos.map((m) => (
                                        <option key={m.id} value={m.id}>
                                          {m.nombre} ({m.receta.length} perf.)
                                        </option>
                                      ))}
                                    </select>
                                    {recetaPersonalizada && el.modeloId && (
                                      <button
                                        type="button"
                                        disabled={guardando}
                                        onClick={() => restaurarRecetaCatalogo(el, nombreEl)}
                                        className="bg-gray-200 dark:bg-gray-800 hover:bg-gray-300 dark:hover:bg-gray-700 text-gray-800 dark:text-gray-200 font-bold px-3 py-1.5 rounded-lg text-[11px] transition-colors cursor-pointer"
                                      >
                                        ↩️ Restaurar del Catálogo
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      disabled={guardando}
                                      onClick={() => guardarRecetaFabricacion(el.id, nombreEl)}
                                      className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold px-3.5 py-1.5 rounded-lg text-[11px] shadow-sm transition-colors cursor-pointer"
                                    >
                                      💾 Guardar Materiales
                                    </button>
                                  </div>
                                )}
                              </div>

                              <div className="overflow-x-auto rounded-lg border border-indigo-200 dark:border-indigo-800 bg-white dark:bg-gray-900">
                                <table className="w-full text-left text-xs">
                                  <thead className="bg-indigo-100/70 dark:bg-indigo-950/60 text-indigo-950 dark:text-indigo-200 border-b border-indigo-200 dark:border-indigo-800 text-[11px]">
                                    <tr>
                                      <th className="p-2 font-bold">Perfil / Material</th>
                                      <th className="p-2 text-center font-bold">Metros / pza</th>
                                      <th className="p-2 text-center font-bold">Total Obra ({el.cantidad} pz)</th>
                                      {puedeVerMaterialesConPrecio && (
                                        <th className="p-2 text-right font-bold">Costo Material / pza</th>
                                      )}
                                      {esAdmin && <th className="p-2 text-center font-bold w-14">Quitar</th>}
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                                    {(esAdmin ? recetaBorrador : recetaEfectiva).length === 0 ? (
                                      <tr>
                                        <td
                                          colSpan={3 + (puedeVerMaterialesConPrecio ? 1 : 0) + (esAdmin ? 1 : 0)}
                                          className="p-4 text-center text-gray-400 italic"
                                        >
                                          Sin materiales asignados a este modelo.
                                        </td>
                                      </tr>
                                    ) : (
                                      (esAdmin ? recetaBorrador : recetaEfectiva).map((req, idx) => {
                                        const mat = materiales.find((m) => m.id === req.materialId);
                                        const longTramo = mat?.longitudTramo && mat.longitudTramo > 0 ? mat.longitudTramo : 6;
                                        const totalMl = (Number(req.cantidadMetros) || 0) * (el.cantidad || 0);
                                        const tramosEst = totalMl > 0 ? Math.ceil(totalMl / longTramo) : 0;
                                        const precioObj = obraActiva.preciosFactura?.find(
                                          (p) => p.materialId === req.materialId
                                        );
                                        const precioTramo = precioObj ? precioObj.costoRealPorMetro : 0;
                                        const costoPza = (Number(req.cantidadMetros) || 0) * (precioTramo / longTramo);

                                        return (
                                          <tr key={`${req.materialId}_${idx}`} className="hover:bg-gray-50 dark:hover:bg-gray-800/40">
                                            <td className="p-2 font-semibold text-gray-900 dark:text-gray-100">
                                              {esAdmin ? (
                                                <select
                                                  value={req.materialId}
                                                  onChange={(e) => {
                                                    const val = e.target.value;
                                                    setRecetaBorrador((prev) =>
                                                      prev.map((r, i) => (i === idx ? { ...r, materialId: val } : r))
                                                    );
                                                  }}
                                                  className="w-full max-w-sm p-1.5 border border-indigo-300 dark:border-indigo-700 rounded bg-white dark:bg-gray-800 text-xs font-semibold text-gray-900 dark:text-white"
                                                >
                                                  {renderOpcionesPerfilesObra()}
                                                </select>
                                              ) : (
                                                <span>
                                                  {mat?.nombre || req.materialId}{' '}
                                                  <span className="text-[10px] text-gray-400 font-normal">
                                                    (Tramo {longTramo}m)
                                                  </span>
                                                </span>
                                              )}
                                            </td>
                                            <td className="p-2 text-center">
                                              {esAdmin ? (
                                                <input
                                                  type="number"
                                                  step="0.01"
                                                  min="0.01"
                                                  value={req.cantidadMetros}
                                                  onChange={(e) => {
                                                    const val = Number(e.target.value);
                                                    setRecetaBorrador((prev) =>
                                                      prev.map((r, i) =>
                                                        i === idx ? { ...r, cantidadMetros: Number.isNaN(val) ? 0 : val } : r
                                                      )
                                                    );
                                                  }}
                                                  className="w-20 p-1 text-center font-bold border border-indigo-300 dark:border-indigo-700 rounded bg-white dark:bg-gray-800 text-indigo-800 dark:text-indigo-200"
                                                />
                                              ) : (
                                                <span className="font-bold text-gray-800 dark:text-gray-200">
                                                  {Number(req.cantidadMetros).toFixed(2)} ml
                                                </span>
                                              )}
                                            </td>
                                            <td className="p-2 text-center text-gray-700 dark:text-gray-300 font-semibold">
                                              {totalMl.toFixed(2)} ml{' '}
                                              <span className="text-[10px] text-indigo-600 dark:text-indigo-400 font-bold">
                                                ({tramosEst} trm)
                                              </span>
                                            </td>
                                            {puedeVerMaterialesConPrecio && (
                                              <td className="p-2 text-right font-bold text-emerald-700 dark:text-emerald-400">
                                                ${costoPza.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                              </td>
                                            )}
                                            {esAdmin && (
                                              <td className="p-2 text-center">
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    setRecetaBorrador((prev) => prev.filter((_, i) => i !== idx))
                                                  }
                                                  className="text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-950/50 px-2 py-0.5 rounded font-black cursor-pointer"
                                                  title="Quitar perfil de este modelo"
                                                >
                                                  ✕
                                                </button>
                                              </td>
                                            )}
                                          </tr>
                                        );
                                      })
                                    )}
                                  </tbody>
                                </table>
                              </div>

                              {esAdmin && (
                                <div className="mt-3 flex flex-wrap items-center gap-2 bg-white dark:bg-gray-900 p-2.5 rounded-lg border border-indigo-200 dark:border-indigo-800">
                                  <span className="text-[11px] font-bold text-indigo-900 dark:text-indigo-300">
                                    + Agregar perfil:
                                  </span>
                                  <select
                                    value={nuevoMatId}
                                    onChange={(e) => setNuevoMatId(e.target.value)}
                                    className="flex-1 min-w-[220px] p-1.5 border border-indigo-300 dark:border-indigo-700 rounded text-xs bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                                  >
                                    <option value="">-- Selecciona perfil de acero... --</option>
                                    {renderOpcionesPerfilesObra()}
                                  </select>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0.01"
                                    placeholder="Metros / pza"
                                    value={nuevoMatMetros}
                                    onChange={(e) => setNuevoMatMetros(e.target.value)}
                                    className="w-28 p-1.5 border border-indigo-300 dark:border-indigo-700 rounded text-xs text-center font-bold bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                                  />
                                  <button
                                    type="button"
                                    onClick={agregarMaterialABorrador}
                                    className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold px-3 py-1.5 rounded text-xs cursor-pointer"
                                  >
                                    + Agregar
                                  </button>
                                </div>
                              )}
                            </td>
                          </tr>
                        )}

                        {/* PANEL DESPLEGABLE DE HISTORIAL DE MOVIMIENTOS + DESHACER */}
                        {historialAbierto && (
                          <tr className="bg-slate-50 dark:bg-gray-950/70">
                            <td colSpan={10} className="p-3.5 whitespace-normal">
                              <div className="flex flex-wrap justify-between items-center gap-2 mb-2">
                                <span className="text-xs font-black text-gray-800 dark:text-gray-200">
                                  🕒 Historial de movimientos — {nombreEl} ({movs.length})
                                </span>
                                {movs.length > 0 && (
                                  <button
                                    type="button"
                                    disabled={guardando}
                                    onClick={() => deshacerUltimoMovimiento(el)}
                                    className="bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold px-3 py-1 rounded-lg text-[11px] shadow-sm transition-colors cursor-pointer"
                                  >
                                    ↩️ Deshacer último movimiento
                                  </button>
                                )}
                              </div>

                              {movs.length === 0 ? (
                                <p className="text-xs text-gray-400 dark:text-gray-500 italic">
                                  Aún no hay movimientos registrados para este modelo.
                                </p>
                              ) : (
                                <div className="flex flex-wrap gap-2">
                                  {movs.map((m, idx) => (
                                    <div
                                      key={m.id}
                                      className={`px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center gap-2 ${
                                        idx === movs.length - 1
                                          ? 'bg-blue-50 dark:bg-blue-950/50 border-blue-300 dark:border-blue-700 text-blue-900 dark:text-blue-200 font-bold'
                                          : 'bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300'
                                      }`}
                                    >
                                      <span className="font-mono text-[10px] text-gray-500 dark:text-gray-400">
                                        {m.fecha}
                                      </span>
                                      <span>{ETIQUETA_ETAPA[m.etapa]}</span>
                                      <span className="bg-gray-800 dark:bg-gray-700 text-white px-1.5 py-0.2 rounded font-black text-[10px]">
                                        {m.cantidad} pz
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          )}

          {/* ==================================================================== */}
          {/* SECCIÓN 2: LISTA CONSOLIDADA DE MATERIALES Y PRECIOS BASE (ADMIN Y ADMINISTRACIÓN) */}
          {/* ==================================================================== */}
          {puedeVerMaterialesConPrecio && (
            <div className="bg-white dark:bg-gray-900 p-5 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
              <div className="flex flex-wrap justify-between items-center gap-2 mb-4 border-b border-gray-200 dark:border-gray-800 pb-3">
                <div>
                  <h3 className="font-black text-gray-900 dark:text-white text-base">
                    2. Lista Consolidada de Materiales y Precios Base
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Resumen automático de todos los perfiles requeridos por los modelos de esta obra. Captura el precio por tramo para calcular el costo base en Liquidación de Destajos.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px] font-bold">
                  <span className="px-2.5 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
                    🔩 {materialesConsolidados.length} perfil(es)
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-blue-50 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
                    📦 {materialesConsolidados.reduce((acc, m) => acc + m.tramos, 0)} tramos req.
                  </span>
                  <span className="px-2.5 py-1 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                    💰 Total Mat: $
                    {materialesConsolidados
                      .reduce((acc, m) => acc + m.costoTotal, 0)
                      .toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-800">
                <table className="w-full text-left text-xs whitespace-nowrap">
                  <thead className="bg-slate-800 text-white border-b border-slate-700">
                    <tr>
                      <th className="p-3 font-bold">Perfil / Material</th>
                      <th className="p-3 text-center font-bold">Tramo</th>
                      <th className="p-3 text-right font-bold">Metros Totales</th>
                      <th className="p-3 text-center font-bold text-blue-300">Tramos Req.</th>
                      <th className="p-3 text-right font-bold text-amber-300">Precio por Tramo ($)</th>
                      <th className="p-3 text-right font-bold text-gray-300">Costo / ml</th>
                      <th className="p-3 text-right font-bold text-emerald-300">Importe Material ($)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                    {materialesConsolidados.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="p-6 text-center text-gray-400 dark:text-gray-500 italic">
                          Sin materiales registrados en los modelos de esta obra.
                        </td>
                      </tr>
                    ) : (
                      materialesConsolidados.map((item) => (
                        <tr key={item.materialId} className="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                          <td className="p-3 whitespace-normal min-w-[260px]">
                            <p className="font-bold text-gray-900 dark:text-white">{item.nombre}</p>
                            <p className="text-[10px] text-gray-500 dark:text-gray-400 leading-snug mt-0.5">
                              {item.pesoPorMetro > 0 ? `${item.pesoPorMetro} kg/m • ` : ''}
                              {item.desgloseModelos.join('  +  ')}
                            </p>
                          </td>
                          <td className="p-3 text-center text-gray-600 dark:text-gray-300 font-semibold">
                            {item.longitudTramo}m
                          </td>
                          <td className="p-3 text-right font-bold text-gray-800 dark:text-gray-200">
                            {item.totalMetros.toFixed(2)} ml
                          </td>
                          <td className="p-3 text-center">
                            <span className="inline-block px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 font-black">
                              {item.tramos} trm
                            </span>
                          </td>
                          <td className="p-3 text-right">
                            {puedeEditarPrecioDestajo ? (
                              <div className="inline-flex items-center border border-amber-300 dark:border-amber-700 rounded bg-white dark:bg-gray-800 px-2 py-0.5 shadow-inner">
                                <span className="text-amber-700 dark:text-amber-400 font-bold text-xs mr-1">$</span>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  placeholder="0.00"
                                  value={item.precioPorTramo || ''}
                                  onChange={(e) => actualizarPrecioMaterialObra(item.materialId, e.target.value)}
                                  className="w-24 text-right font-bold text-gray-900 dark:text-white bg-transparent outline-none text-xs placeholder:text-gray-400"
                                  title="Precio por tramo comercial para calcular el costo base de destajo"
                                />
                              </div>
                            ) : (
                              <span className="font-bold text-gray-800 dark:text-gray-200">
                                ${item.precioPorTramo.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                            )}
                          </td>
                          <td className="p-3 text-right text-gray-600 dark:text-gray-400 font-semibold">
                            ${item.costoPorMetro.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="p-3 text-right font-black text-emerald-700 dark:text-emerald-400">
                            ${item.costoTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ==================================================================== */}
          {/* SECCIÓN 3 (O 2 PARA ADMIN DE TALLER): LIQUIDACIÓN SEMANAL DE DESTAJOS */}
          {/* Oculta para el rol "Taller".                                         */}
          {/* "Administrador de Taller": captura Proy./Real y ve precios/totales $,*/}
          {/* sin editar precios ni marcar pagado.                                 */}
          {/* "Admin" y "Administración": control completo (precios + marcar pago).*/}
          {/* ==================================================================== */}
          {puedeVerSeccionDestajos && (
            <div className="bg-white dark:bg-gray-900 p-5 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
              <div className="flex flex-wrap justify-between items-start gap-3 mb-4 border-b border-gray-200 dark:border-gray-800 pb-3">
                <div>
                  <h3 className="font-black text-gray-900 dark:text-white text-base">
                    {puedeVerMaterialesConPrecio
                      ? '3. Liquidación de Destajos Semanal (Proyectado vs. Real)'
                      : '2. Liquidación de Destajos Semanal (Proyectado vs. Real)'}
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {puedeEditarPrecioDestajo
                      ? 'Administrador de Taller captura la proyección (lunes) y el avance real (viernes). Administración define el precio manual con referencia de materiales y liquida por semana.'
                      : 'Captura al inicio de semana la proyección (lunes) y el viernes el avance real para calcular el monto a liquidar. Los precios y estatus de pago son definidos por Administración.'}
                  </p>
                </div>

              {/* Controles de Año y Filtro rápido de semanas */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <select
                  value={anioDestajo}
                  onChange={(e) => setAnioDestajo(Number(e.target.value))}
                  className="px-2.5 py-1.5 border border-gray-300 dark:border-gray-700 rounded-lg font-black bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  title="Año del calendario semanal"
                >
                  {[2025, 2026, 2027, 2028].map((a) => (
                    <option key={a} value={a}>
                      Año {a}
                    </option>
                  ))}
                </select>

                <div className="inline-flex flex-wrap rounded-lg border border-gray-300 dark:border-gray-700 overflow-hidden bg-gray-50 dark:bg-gray-800">
                  {(
                    [
                      { id: 'todas', label: `Todas (${semanasCalendario.length})` },
                      { id: 'con_movimiento', label: 'Con movimiento' },
                      { id: 'q1', label: 'T1' },
                      { id: 'q2', label: 'T2' },
                      { id: 'q3', label: 'T3' },
                      { id: 'q4', label: 'T4' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFiltroSemanas(f.id)}
                      className={`px-2.5 py-1.5 font-bold text-[11px] transition-colors cursor-pointer ${
                        filtroSemanas === f.id
                          ? 'bg-blue-600 text-white'
                          : 'text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* MATRIZ SEMANAL CON SCROLL INTERNO Y ENCABEZADOS FIJOS */}
            <div className="overflow-auto max-h-[58vh] min-h-[260px] mb-5 rounded-lg border border-gray-200 dark:border-gray-800">
              <table className="w-full text-left text-xs whitespace-nowrap border-collapse">
                <thead className="sticky top-0 z-20 shadow-sm">
                  {/* Fila 1 de encabezado: Semanas + Modelos (nombre, meta, precio unitario editable) + Totales */}
                  <tr className="bg-gray-900 text-white border-b border-gray-700">
                    <th
                      rowSpan={2}
                      className="p-3 font-black min-w-[175px] sticky left-0 bg-gray-900 z-30 border-r border-gray-700 align-middle"
                    >
                      <div>Semana del Año</div>
                      <div className="text-[10px] font-normal text-gray-400">Rango de fechas</div>
                    </th>

                    {elementosObra.map((el) => {
                      const { calculado, tieneManual } = calcularCostoDestajoUnitario(el);
                      const acumuladoReal = acumuladoRealPorElemento.get(el.id) || 0;
                      const codigoCorto = el.codigo?.trim() || obtenerNombreElemento(el);
                      const nombreCompleto = obtenerNombreElemento(el);

                      return (
                        <th
                          key={el.id}
                          colSpan={2}
                          className="p-2.5 text-center border-r border-gray-700 min-w-[155px] align-top"
                          title={nombreCompleto}
                        >
                          <div className="font-black text-white text-xs truncate max-w-[175px] mx-auto">
                            {codigoCorto}
                          </div>
                          {el.codigo?.trim() && el.descripcion?.trim() && (
                            <div className="text-[10px] text-gray-400 font-normal truncate max-w-[175px] mx-auto">
                              {el.descripcion}
                            </div>
                          )}
                          <div className="flex items-center justify-center gap-1.5 mt-1 text-[10px]">
                            <span className="bg-gray-800 border border-gray-700 text-gray-200 px-1.5 py-0.5 rounded font-bold">
                              Meta: {el.cantidad} pz
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded font-bold ${
                                acumuladoReal >= el.cantidad && el.cantidad > 0
                                  ? 'bg-emerald-900/70 text-emerald-300'
                                  : 'bg-blue-900/60 text-blue-300'
                              }`}
                            >
                              Real: {acumuladoReal}/{el.cantidad}
                            </span>
                          </div>

                          {/* Precio Destajo Unitario (editable para Admin/Administración, solo lectura para Admin de Taller) */}
                          <div className="mt-1.5 flex flex-col items-center gap-0.5">
                            {puedeEditarPrecioDestajo ? (
                              <>
                                <div className="inline-flex items-center border border-amber-500/70 rounded bg-gray-800 px-1.5 py-0.5">
                                  <span className="text-amber-400 font-bold text-[11px] mr-1">$</span>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    placeholder={calculado.toFixed(2)}
                                    value={el.precioDestajoManual ?? ''}
                                    onChange={(e) => actualizarPrecioManual(el.id, e.target.value)}
                                    className="w-20 text-right font-bold text-white bg-transparent outline-none text-[11px] placeholder:text-gray-400"
                                    title="Captura el precio acordado de destajo. Si queda vacío, se usa el costo de referencia de materiales."
                                  />
                                </div>
                                <span className="text-[9px] text-gray-400 font-normal">
                                  Ref. mat: ${calculado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </span>
                              </>
                            ) : (
                              <>
                                <span className="text-amber-300 font-black text-[11px] bg-gray-800 border border-amber-500/40 px-2 py-0.5 rounded">
                                  ${(tieneManual ? el.precioDestajoManual! : calculado).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} / pz
                                </span>
                                <span className="text-[9px] text-gray-400 font-normal">
                                  {tieneManual ? 'Precio autorizado' : 'Ref. base'}
                                </span>
                              </>
                            )}
                          </div>
                        </th>
                      );
                    })}

                    <th
                      rowSpan={2}
                      className="p-2.5 text-right font-bold text-amber-300 bg-gray-800 border-r border-gray-700 min-w-[115px] align-middle"
                    >
                      <div>Proyectado ($)</div>
                      <div className="text-[9px] font-normal text-amber-200/70">Prep. financiera</div>
                    </th>
                    <th
                      rowSpan={2}
                      className="p-2.5 text-right font-bold text-emerald-300 bg-gray-800 border-r border-gray-700 min-w-[115px] align-middle"
                    >
                      <div>A Pagar Real ($)</div>
                      <div className="text-[9px] font-normal text-emerald-200/70">Liquidación viernes</div>
                    </th>
                    <th
                      rowSpan={2}
                      className="p-2.5 text-center font-bold bg-gray-900 min-w-[120px] align-middle"
                    >
                      {puedeMarcarPagoDestajo ? 'Pago' : 'Estatus'}
                    </th>
                  </tr>

                  {/* Fila 2 de encabezado: Sub-columnas Proy. | Real debajo de cada modelo */}
                  <tr className="bg-gray-800 text-[10px] uppercase tracking-wider border-b border-gray-700">
                    {elementosObra.map((el) => (
                      <Fragment key={`sub-${el.id}`}>
                        <th className="py-1.5 px-2 text-center font-bold text-amber-300 bg-gray-800/90 border-r border-gray-700/60">
                          Proy. (Lun)
                        </th>
                        <th className="py-1.5 px-2 text-center font-bold text-emerald-300 bg-gray-800/90 border-r border-gray-700">
                          Real (Vie)
                        </th>
                      </Fragment>
                    ))}
                  </tr>
                </thead>

                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {elementosObra.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="p-8 text-center text-gray-400 dark:text-gray-500 italic">
                        Sin modelos registrados en esta obra. Sincronízalos en la Sección 1 para comenzar la programación semanal.
                      </td>
                    </tr>
                  ) : semanasVisibles.length === 0 ? (
                    <tr>
                      <td
                        colSpan={1 + elementosObra.length * 2 + 3}
                        className="p-8 text-center text-gray-400 dark:text-gray-500 italic"
                      >
                        No hay semanas con movimientos capturados en {anioDestajo}. Cambia el filtro a "Todas" para capturar.
                      </td>
                    </tr>
                  ) : (
                    semanasVisibles.map((sem) => {
                      const guardada = mapaSemanasGuardadas.get(sem.clave);
                      const esPagada = !!guardada?.pagada;
                      const bloqueada = esPagada && !puedeMarcarPagoDestajo;

                      let totalPzasProy = 0;
                      let totalPzasReal = 0;
                      let montoProyectadoSem = 0;
                      let montoRealSem = 0;

                      elementosObra.forEach((el) => {
                        const celda = guardada?.celdas?.[el.id];
                        const p = celda?.proyectado || 0;
                        const r = celda?.real || 0;
                        totalPzasProy += p;
                        totalPzasReal += r;
                        const { aplicado } = calcularCostoDestajoUnitario(el);
                        montoProyectadoSem += p * aplicado;
                        montoRealSem += r * aplicado;
                      });

                      const tieneActividad = totalPzasProy > 0 || totalPzasReal > 0 || esPagada;

                      return (
                        <tr
                          key={sem.clave}
                          className={`transition-colors ${
                            esPagada
                              ? 'bg-emerald-50/50 dark:bg-emerald-950/20'
                              : tieneActividad
                                ? 'bg-blue-50/30 dark:bg-blue-950/10'
                                : 'hover:bg-gray-50 dark:hover:bg-gray-800/40'
                          }`}
                        >
                          {/* Columna 1 fija: Semana X 2026 + rango de fechas */}
                          <td
                            className={`p-2.5 sticky left-0 z-10 border-r border-gray-200 dark:border-gray-800 ${
                              esPagada
                                ? 'bg-emerald-50 dark:bg-emerald-950/60'
                                : 'bg-white dark:bg-gray-900'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1.5">
                              <div>
                                <div className="font-black text-gray-900 dark:text-white leading-tight">
                                  {sem.titulo}
                                </div>
                                <div className="text-[10px] text-gray-500 dark:text-gray-400">
                                  {sem.rangoTexto}
                                </div>
                              </div>
                              {esPagada && (
                                <span
                                  className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-200 dark:bg-emerald-900 text-emerald-900 dark:text-emerald-200"
                                  title={guardada?.fechaPago ? `Pagada el ${guardada.fechaPago}` : 'Semana pagada'}
                                >
                                  ✓ Pagada
                                </span>
                              )}
                            </div>
                          </td>

                          {/* Celdas Proy. y Real por cada modelo */}
                          {elementosObra.map((el) => {
                            const celda = guardada?.celdas?.[el.id];
                            const valProy = celda?.proyectado || 0;
                            const valReal = celda?.real || 0;

                            return (
                              <Fragment key={`${sem.clave}-${el.id}`}>
                                <td className="p-1.5 text-center bg-amber-50/30 dark:bg-amber-950/10 border-r border-gray-200/70 dark:border-gray-800">
                                  <input
                                    type="number"
                                    min={0}
                                    disabled={bloqueada}
                                    placeholder="0"
                                    value={valProy || ''}
                                    onChange={(e) =>
                                      actualizarCeldaSemanal(
                                        sem.clave,
                                        sem.anio,
                                        sem.semana,
                                        el.id,
                                        'proyectado',
                                        e.target.value
                                      )
                                    }
                                    className="w-14 px-1 py-1 text-center font-bold text-xs rounded border border-amber-300/80 dark:border-amber-800 bg-white dark:bg-gray-800 text-amber-900 dark:text-amber-200 placeholder:text-gray-300 dark:placeholder:text-gray-600 focus:ring-2 focus:ring-amber-500 outline-none disabled:opacity-50"
                                    title={`Proyección (Lunes) — ${sem.titulo}`}
                                  />
                                </td>
                                <td className="p-1.5 text-center bg-emerald-50/30 dark:bg-emerald-950/10 border-r border-gray-200 dark:border-gray-800">
                                  <input
                                    type="number"
                                    min={0}
                                    disabled={bloqueada}
                                    placeholder="0"
                                    value={valReal || ''}
                                    onChange={(e) =>
                                      actualizarCeldaSemanal(
                                        sem.clave,
                                        sem.anio,
                                        sem.semana,
                                        el.id,
                                        'real',
                                        e.target.value
                                      )
                                    }
                                    className="w-14 px-1 py-1 text-center font-black text-xs rounded border border-emerald-300/80 dark:border-emerald-800 bg-white dark:bg-gray-800 text-emerald-900 dark:text-emerald-200 placeholder:text-gray-300 dark:placeholder:text-gray-600 focus:ring-2 focus:ring-emerald-500 outline-none disabled:opacity-50"
                                    title={`Avance Real (Viernes) — ${sem.titulo}`}
                                  />
                                </td>
                              </Fragment>
                            );
                          })}

                          {/* Columnas derechas: Montos ($) + Marcar Pagada (Admin/Administración) o Estatus solo lectura (Admin de Taller) */}
                          <td className="p-2.5 text-right font-bold text-amber-800 dark:text-amber-300 bg-amber-50/40 dark:bg-amber-950/20 border-r border-gray-200 dark:border-gray-800">
                            ${montoProyectadoSem.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="p-2.5 text-right font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50/40 dark:bg-emerald-950/20 border-r border-gray-200 dark:border-gray-800">
                            ${montoRealSem.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="p-2 text-center">
                            {puedeMarcarPagoDestajo ? (
                              <button
                                type="button"
                                disabled={guardando || (!esPagada && totalPzasReal <= 0)}
                                onClick={() => toggleSemanaPagada(sem.clave, sem.anio, sem.semana)}
                                className={`px-2.5 py-1 rounded-lg font-bold text-[11px] transition-colors cursor-pointer disabled:opacity-40 ${
                                  esPagada
                                    ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm'
                                    : 'bg-gray-200 dark:bg-gray-800 hover:bg-emerald-600 hover:text-white text-gray-800 dark:text-gray-200'
                                }`}
                                title={
                                  esPagada
                                    ? 'Haz clic para quitar marca de pagada'
                                    : 'Marcar esta semana como liquidada/pagada'
                                }
                              >
                                {esPagada ? '✓ Pagada' : '💰 Pagar'}
                              </button>
                            ) : (
                              <span
                                className={`inline-block px-2 py-0.5 rounded-full font-bold text-[10px] ${
                                  esPagada
                                    ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200'
                                    : totalPzasReal > 0
                                      ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300'
                                      : 'text-gray-400'
                                }`}
                              >
                                {esPagada ? '✓ Pagada' : totalPzasReal > 0 ? 'Pendiente' : '—'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* RESUMEN FINANCIERO DE DESTAJOS */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-gray-100 dark:bg-gray-800 p-4 rounded-xl text-center border border-gray-200 dark:border-gray-700">
                <p className="text-xs text-gray-600 dark:text-gray-400 font-bold mb-1">
                  Destajo Total Contratado
                </p>
                <p className="text-xl font-black text-gray-900 dark:text-white">
                  ${granTotalContratado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-amber-50 dark:bg-amber-950/40 p-4 rounded-xl text-center border border-amber-200 dark:border-amber-800">
                <p className="text-xs text-amber-800 dark:text-amber-300 font-bold mb-1">
                  Proyectado Acumulado
                </p>
                <p className="text-xl font-black text-amber-700 dark:text-amber-300">
                  ${granTotalProyectadoDinero.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-emerald-50 dark:bg-emerald-950/40 p-4 rounded-xl text-center border border-emerald-200 dark:border-emerald-800">
                <p className="text-xs text-emerald-700 dark:text-emerald-300 font-bold mb-1">
                  Real Pagado (Semanas Pagadas)
                </p>
                <p className="text-xl font-black text-emerald-700 dark:text-emerald-300">
                  ${granTotalPagadoDinero.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-blue-50 dark:bg-blue-950/40 p-4 rounded-xl text-center border border-blue-200 dark:border-blue-800">
                <p className="text-xs text-blue-700 dark:text-blue-300 font-bold mb-1">
                  Real Pendiente de Pago
                </p>
                <p className="text-xl font-black text-blue-700 dark:text-blue-300">
                  ${Math.max(0, granTotalRealDinero - granTotalPagadoDinero).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
            </div>
          </div>
          )}
        </>
      )}

      {/* ==================================================================== */}
      {/* SECCIÓN 4: CONCENTRADO GLOBAL DE DESTAJOS POR SEMANA (TODAS LAS OBRAS) */}
      {/* Visible incluso sin obra seleccionada para planeación financiera      */}
      {/* ==================================================================== */}
      {puedeVerResumenGlobal && (
        <div className="bg-white dark:bg-gray-900 p-5 rounded-xl border border-indigo-200 dark:border-indigo-900 shadow-sm">
          <div className="flex flex-wrap justify-between items-start gap-3 mb-4 border-b border-gray-200 dark:border-gray-800 pb-3">
            <div>
              <h3 className="font-black text-gray-900 dark:text-white text-base flex items-center gap-2">
                <span>📊</span> 4. Concentrado Global de Destajos por Semana (Todas las Obras)
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Suma automática de todas las obras ({obras.length} obra{obras.length === 1 ? '' : 's'}) por semana para conocer el total semanal proyectado y real a pagar.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <select
                value={anioGlobal}
                onChange={(e) => setAnioGlobal(Number(e.target.value))}
                className="px-2.5 py-1.5 border border-gray-300 dark:border-gray-700 rounded-lg font-black bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                title="Año del concentrado global"
              >
                {[2025, 2026, 2027, 2028].map((a) => (
                  <option key={a} value={a}>
                    Año {a}
                  </option>
                ))}
              </select>

              <div className="inline-flex flex-wrap rounded-lg border border-gray-300 dark:border-gray-700 overflow-hidden bg-gray-50 dark:bg-gray-800">
                {(
                  [
                    { id: 'con_movimiento', label: 'Con movimiento' },
                    { id: 'todas', label: `Todas (${semanasCalendarioGlobal.length})` },
                    { id: 'q1', label: 'T1' },
                    { id: 'q2', label: 'T2' },
                    { id: 'q3', label: 'T3' },
                    { id: 'q4', label: 'T4' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setFiltroGlobal(f.id)}
                    className={`px-2.5 py-1.5 font-bold text-[11px] transition-colors cursor-pointer ${
                      filtroGlobal === f.id
                        ? 'bg-indigo-600 text-white'
                        : 'text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* KPIs GLOBALES DEL AÑO */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
            <div className="bg-amber-50 dark:bg-amber-950/40 p-3.5 rounded-xl text-center border border-amber-200 dark:border-amber-800">
              <p className="text-[11px] text-amber-800 dark:text-amber-300 font-bold mb-0.5">
                Proyectado Global {anioGlobal}
              </p>
              <p className="text-lg font-black text-amber-700 dark:text-amber-300">
                ${kpiGlobalProyectado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
            <div className="bg-indigo-50 dark:bg-indigo-950/40 p-3.5 rounded-xl text-center border border-indigo-200 dark:border-indigo-800">
              <p className="text-[11px] text-indigo-800 dark:text-indigo-300 font-bold mb-0.5">
                Total Real Generado {anioGlobal}
              </p>
              <p className="text-lg font-black text-indigo-800 dark:text-indigo-200">
                ${kpiGlobalReal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
            <div className="bg-emerald-50 dark:bg-emerald-950/40 p-3.5 rounded-xl text-center border border-emerald-200 dark:border-emerald-800">
              <p className="text-[11px] text-emerald-700 dark:text-emerald-300 font-bold mb-0.5">
                Total Ya Pagado
              </p>
              <p className="text-lg font-black text-emerald-700 dark:text-emerald-300">
                ${kpiGlobalPagado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
            <div className="bg-red-50 dark:bg-red-950/40 p-3.5 rounded-xl text-center border border-red-200 dark:border-red-800">
              <p className="text-[11px] text-red-700 dark:text-red-300 font-bold mb-0.5">
                Total Pendiente de Pago
              </p>
              <p className="text-lg font-black text-red-700 dark:text-red-300">
                ${kpiGlobalPendiente.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
            </div>
          </div>

          {/* TABLA CONCENTRADA POR SEMANA */}
          <div className="overflow-auto max-h-[52vh] min-h-[200px] rounded-lg border border-gray-200 dark:border-gray-800">
            <table className="w-full text-left text-xs whitespace-nowrap border-collapse">
              <thead className="sticky top-0 z-10 bg-indigo-950 text-white shadow-sm">
                <tr>
                  <th className="p-3 font-black min-w-[175px] sticky left-0 bg-indigo-950 z-20 border-r border-indigo-800">
                    Semana del Año
                  </th>
                  <th className="p-3 font-bold min-w-[280px]">Desglose por Obra</th>
                  <th className="p-3 text-right font-bold text-amber-300">Total Proyectado ($)</th>
                  <th className="p-3 text-right font-bold text-emerald-300">Total A Pagar Real ($)</th>
                  <th className="p-3 text-right font-bold text-blue-300">Ya Pagado ($)</th>
                  <th className="p-3 text-right font-bold text-rose-300">Pendiente Pago ($)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                {resumenGlobalVisibles.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-8 text-center text-gray-400 dark:text-gray-500 italic">
                      No hay movimientos semanales registrados en {anioGlobal} en ninguna obra. Cambia el filtro a "Todas" o captura piezas en una obra.
                    </td>
                  </tr>
                ) : (
                  resumenGlobalVisibles.map((row) => {
                    const todoLiquidado = row.totalReal > 0 && row.totalPendiente === 0;
                    return (
                      <tr
                        key={`global-${row.sem.clave}`}
                        className={`transition-colors ${
                          todoLiquidado
                            ? 'bg-emerald-50/40 dark:bg-emerald-950/20'
                            : row.totalPendiente > 0
                              ? 'bg-amber-50/30 dark:bg-amber-950/10'
                              : 'hover:bg-gray-50 dark:hover:bg-gray-800/40'
                        }`}
                      >
                        <td className="p-2.5 sticky left-0 bg-white dark:bg-gray-900 z-10 border-r border-gray-200 dark:border-gray-800">
                          <div className="font-black text-gray-900 dark:text-white leading-tight">
                            {row.sem.titulo}
                          </div>
                          <div className="text-[10px] text-gray-500 dark:text-gray-400">
                            {row.sem.rangoTexto}
                          </div>
                        </td>
                        <td className="p-2.5 whitespace-normal">
                          {row.desgloseObras.length === 0 ? (
                            <span className="text-gray-400 italic text-[11px]">Sin movimientos</span>
                          ) : (
                            <div className="flex flex-wrap gap-1.5">
                              {row.desgloseObras.map((d) => (
                                <button
                                  key={`${row.sem.clave}-${d.obraId}`}
                                  type="button"
                                  onClick={() => setObraActivaId(d.obraId)}
                                  className={`px-2 py-0.5 rounded-md border text-[10px] font-bold transition-colors cursor-pointer ${
                                    d.pagada
                                      ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                                      : 'bg-gray-100 dark:bg-gray-800 border-gray-300 dark:border-gray-700 text-gray-800 dark:text-gray-200 hover:bg-indigo-50 dark:hover:bg-indigo-950/50'
                                  }`}
                                  title="Haz clic para abrir el detalle de esta obra arriba"
                                >
                                  {d.obraNombre}: Proy ${d.proyectado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} | Real ${d.real.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                  {d.pagada ? ' ✓' : ''}
                                </button>
                              ))}
                            </div>
                          )}
                        </td>
                        <td className="p-2.5 text-right font-bold text-amber-800 dark:text-amber-300 bg-amber-50/30 dark:bg-amber-950/10">
                          ${row.totalProyectado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="p-2.5 text-right font-black text-emerald-700 dark:text-emerald-300 bg-emerald-50/30 dark:bg-emerald-950/10">
                          ${row.totalReal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="p-2.5 text-right font-bold text-blue-700 dark:text-blue-300">
                          ${row.totalPagado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="p-2.5 text-right font-black">
                          {todoLiquidado ? (
                            <span className="inline-block px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 text-[10px]">
                              ✓ Liquidada
                            </span>
                          ) : (
                            <span className={row.totalPendiente > 0 ? 'text-red-700 dark:text-red-400' : 'text-gray-400'}>
                              ${row.totalPendiente.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODAL PARA AGREGAR MODELO EXISTENTE O CREAR NUEVO MODELO (EXCLUSIVO ADMIN) */}
      {esAdmin && modalAgregarModelo && (
        <div
          onClick={() => setModalAgregarModelo(null)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl max-w-lg w-full p-6 border border-gray-200 dark:border-gray-700 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex justify-between items-center border-b border-gray-200 dark:border-gray-700 pb-3 mb-4">
              <h4 className="font-black text-base text-gray-900 dark:text-white">
                ➕ Agregar Modelo a esta Obra
              </h4>
              <button
                type="button"
                onClick={() => setModalAgregarModelo(null)}
                className="text-gray-400 hover:text-gray-600 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            {/* Pestañas: Modelo Existente vs Crear Nuevo Modelo */}
            <div className="grid grid-cols-2 gap-2 mb-4 bg-gray-100 dark:bg-gray-800 p-1 rounded-xl">
              <button
                type="button"
                onClick={() =>
                  setModalAgregarModelo({
                    ...modalAgregarModelo,
                    modo: 'existente',
                  })
                }
                className={`py-2 px-3 rounded-lg text-xs font-black transition-colors cursor-pointer ${
                  modalAgregarModelo.modo === 'existente'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                }`}
              >
                📦 Modelo Existente
              </button>
              <button
                type="button"
                onClick={() =>
                  setModalAgregarModelo({
                    ...modalAgregarModelo,
                    modo: 'nuevo',
                  })
                }
                className={`py-2 px-3 rounded-lg text-xs font-black transition-colors cursor-pointer ${
                  modalAgregarModelo.modo === 'nuevo'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                }`}
              >
                ✨ Crear Nuevo Modelo
              </button>
            </div>

            <form onSubmit={confirmarAgregarModelo} className="space-y-4">
              {modalAgregarModelo.modo === 'existente' && (
                <div>
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                    Seleccionar Modelo del Catálogo *
                  </label>
                  <select
                    required
                    value={modalAgregarModelo.modeloId}
                    onChange={(e) => {
                      const selId = e.target.value;
                      const mod = modelos.find((m) => m.id === selId);
                      setModalAgregarModelo({
                        ...modalAgregarModelo,
                        modeloId: selId,
                        descripcion: mod ? mod.nombre : modalAgregarModelo.descripcion,
                      });
                    }}
                    className="w-full p-2.5 border border-indigo-300 dark:border-indigo-700 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white font-semibold"
                  >
                    <option value="">-- Selecciona un modelo... --</option>
                    {modelos.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.nombre} ({m.receta?.length || 0} perfiles)
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                    Código (Opcional)
                  </label>
                  <input
                    type="text"
                    placeholder="Ej. H-07"
                    className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm uppercase font-bold bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                    value={modalAgregarModelo.codigo}
                    onChange={(e) =>
                      setModalAgregarModelo({ ...modalAgregarModelo, codigo: e.target.value })
                    }
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                    {modalAgregarModelo.modo === 'nuevo'
                      ? 'Nombre / Descripción del Nuevo Modelo *'
                      : 'Descripción en Obra (Editable)'}
                  </label>
                  <input
                    required={modalAgregarModelo.modo === 'nuevo'}
                    type="text"
                    placeholder="Ej. PUERTA PEATONAL 1.00 X 2.10"
                    className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                    value={modalAgregarModelo.descripcion}
                    onChange={(e) =>
                      setModalAgregarModelo({ ...modalAgregarModelo, descripcion: e.target.value })
                    }
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Cantidad Meta (piezas) *
                </label>
                <input
                  required
                  type="number"
                  min={1}
                  className="w-full p-2.5 border border-indigo-300 dark:border-indigo-700 rounded-lg text-base font-black text-center text-indigo-800 dark:text-indigo-300 bg-white dark:bg-gray-800"
                  value={modalAgregarModelo.cantidad}
                  onChange={(e) =>
                    setModalAgregarModelo({ ...modalAgregarModelo, cantidad: e.target.value })
                  }
                />
              </div>

              {modalAgregarModelo.modo === 'nuevo' && (
                <>
                  <label className="flex items-center gap-2 text-xs font-bold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 p-3 rounded-xl border border-emerald-200 dark:border-emerald-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={modalAgregarModelo.guardarEnCatalogo}
                      onChange={(e) =>
                        setModalAgregarModelo({
                          ...modalAgregarModelo,
                          guardarEnCatalogo: e.target.checked,
                        })
                      }
                      className="rounded"
                    />
                    <span>Guardar también en el Catálogo General de Modelos de Herrería</span>
                  </label>

                  {/* Materiales iniciales (opcionales) */}
                  <div className="bg-gray-50 dark:bg-gray-800/70 p-3 rounded-xl border border-gray-200 dark:border-gray-700 space-y-2.5">
                    <span className="block text-xs font-black text-gray-800 dark:text-gray-200">
                      🔩 Materiales / Receta inicial (Opcional)
                    </span>
                    <div className="flex flex-wrap gap-2">
                      <select
                        value={modalAgregarModelo.tempMatId}
                        onChange={(e) =>
                          setModalAgregarModelo({ ...modalAgregarModelo, tempMatId: e.target.value })
                        }
                        className="flex-1 min-w-[180px] p-1.5 border border-gray-300 dark:border-gray-600 rounded text-xs bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                      >
                        <option value="">-- Selecciona perfil... --</option>
                        {renderOpcionesPerfilesObra()}
                      </select>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        placeholder="Metros/pz"
                        value={modalAgregarModelo.tempMatMetros}
                        onChange={(e) =>
                          setModalAgregarModelo({
                            ...modalAgregarModelo,
                            tempMatMetros: e.target.value,
                          })
                        }
                        className="w-24 p-1.5 border border-gray-300 dark:border-gray-600 rounded text-xs text-center font-bold bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                      />
                      <button
                        type="button"
                        onClick={agregarPerfilAModalNuevo}
                        className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-3 py-1.5 rounded text-xs cursor-pointer"
                      >
                        +
                      </button>
                    </div>

                    {modalAgregarModelo.receta.length > 0 && (
                      <ul className="divide-y divide-gray-200 dark:divide-gray-700 text-xs bg-white dark:bg-gray-900 rounded-lg border border-gray-200 dark:border-gray-700">
                        {modalAgregarModelo.receta.map((r, idx) => {
                          const mat = materiales.find((m) => m.id === r.materialId);
                          return (
                            <li
                              key={`${r.materialId}_${idx}`}
                              className="px-2.5 py-1.5 flex justify-between items-center gap-2"
                            >
                              <span className="font-semibold text-gray-800 dark:text-gray-200 truncate">
                                {mat?.nombre || r.materialId} — <strong>{r.cantidadMetros} ml/pza</strong>
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setModalAgregarModelo({
                                    ...modalAgregarModelo,
                                    receta: modalAgregarModelo.receta.filter((_, i) => i !== idx),
                                  })
                                }
                                className="text-red-500 hover:text-red-700 font-black px-1 cursor-pointer"
                              >
                                ✕
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-gray-200 dark:border-gray-700">
                <button
                  type="button"
                  onClick={() => setModalAgregarModelo(null)}
                  className="px-4 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-xs font-bold text-gray-600 dark:text-gray-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={guardando}
                  className={`px-5 py-2 disabled:opacity-50 text-white font-bold rounded-lg text-xs shadow cursor-pointer ${
                    modalAgregarModelo.modo === 'nuevo'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : 'bg-indigo-600 hover:bg-indigo-700'
                  }`}
                >
                  {guardando
                    ? 'Guardando...'
                    : modalAgregarModelo.modo === 'nuevo'
                      ? '✨ Crear y Agregar a Obra'
                      : '✓ Agregar Modelo a Obra'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL PARA EDITAR MODELO / CONCEPTO EN TALLER (EXCLUSIVO ADMIN) */}
      {esAdmin && modalEditarElemento && (
        <div
          onClick={() => setModalEditarElemento(null)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl max-w-md w-full p-6 border border-gray-200 dark:border-gray-700"
          >
            <div className="flex justify-between items-center border-b border-gray-200 dark:border-gray-700 pb-3 mb-4">
              <h4 className="font-black text-base text-gray-900 dark:text-white">
                ✏️ Editar Modelo / Concepto
              </h4>
              <button
                type="button"
                onClick={() => setModalEditarElemento(null)}
                className="text-gray-400 hover:text-gray-600 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={confirmarEditarElemento} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Código (Opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ej. H-01"
                  className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm uppercase font-bold bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  value={modalEditarElemento.codigo}
                  onChange={(e) =>
                    setModalEditarElemento({ ...modalEditarElemento, codigo: e.target.value })
                  }
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Descripción / Nombre *
                </label>
                <input
                  autoFocus
                  required
                  type="text"
                  className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  value={modalEditarElemento.descripcion}
                  onChange={(e) =>
                    setModalEditarElemento({ ...modalEditarElemento, descripcion: e.target.value })
                  }
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Cantidad Meta (piezas) — Mínimo: {modalEditarElemento.minCantidad}
                </label>
                <input
                  required
                  type="number"
                  min={modalEditarElemento.minCantidad}
                  className="w-full p-2.5 border border-amber-300 dark:border-amber-700 rounded-lg text-base font-black text-center text-amber-800 dark:text-amber-300 bg-white dark:bg-gray-800"
                  value={modalEditarElemento.cantidad}
                  onChange={(e) =>
                    setModalEditarElemento({ ...modalEditarElemento, cantidad: e.target.value })
                  }
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-gray-200 dark:border-gray-700">
                <button
                  type="button"
                  onClick={() => setModalEditarElemento(null)}
                  className="px-4 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-xs font-bold text-gray-600 dark:text-gray-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={guardando}
                  className="px-5 py-2 bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold rounded-lg text-xs shadow cursor-pointer"
                >
                  {guardando ? 'Guardando...' : '✓ Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL PARA REGISTRAR MOVIMIENTO DE ETAPA (LOTE TOTAL O PARCIAL) */}
      {modalMovimiento && (
        <div
          onClick={() => setModalMovimiento(null)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl max-w-md w-full p-6 border border-gray-200 dark:border-gray-700"
          >
            <div className="flex justify-between items-center border-b border-gray-200 dark:border-gray-700 pb-3 mb-4">
              <div>
                <h4 className="font-black text-base text-gray-900 dark:text-white">
                  {ETIQUETA_ETAPA[modalMovimiento.etapa]}
                </h4>
                <p className="text-xs text-gray-500 dark:text-gray-400">{modalMovimiento.modeloNombre}</p>
              </div>
              <button
                type="button"
                onClick={() => setModalMovimiento(null)}
                className="text-gray-400 hover:text-gray-600 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={confirmarMovimiento} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Cantidad de piezas (Máximo disponible: {modalMovimiento.maxCantidad})
                </label>
                <input
                  autoFocus
                  required
                  type="number"
                  min={1}
                  max={modalMovimiento.maxCantidad}
                  className="w-full p-2.5 border border-blue-300 dark:border-blue-700 rounded-lg text-base font-black text-center text-blue-700 dark:text-blue-300 bg-white dark:bg-gray-800"
                  value={modalMovimiento.cantidad}
                  onChange={(e) =>
                    setModalMovimiento({ ...modalMovimiento, cantidad: e.target.value })
                  }
                />
                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                  Precargado con el total disponible para confirmar en 1 clic, o ajusta para mover un lote parcial.
                </p>
              </div>

              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Fecha del movimiento
                </label>
                <input
                  required
                  type="date"
                  className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  value={modalMovimiento.fecha}
                  onChange={(e) =>
                    setModalMovimiento({ ...modalMovimiento, fecha: e.target.value })
                  }
                />
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-gray-200 dark:border-gray-700">
                <button
                  type="button"
                  onClick={() => setModalMovimiento(null)}
                  className="px-4 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-xs font-bold text-gray-600 dark:text-gray-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={guardando}
                  className="px-5 py-2 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold rounded-lg text-xs shadow cursor-pointer"
                >
                  {guardando ? 'Guardando...' : '✓ Confirmar Movimiento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
