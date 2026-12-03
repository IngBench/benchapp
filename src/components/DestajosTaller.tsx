import { useState, useEffect, useRef, Fragment } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useErpData } from '../context/ErpDataContext';
import { getErrorMessage } from '../utils/errors';
import type { Obra, ElementoObra, EtapaProduccion, MovimientoProduccion } from '../types';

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

interface ModalPagoState {
  elementoId: string;
  modeloNombre: string;
  maxPorCobrar: number;
  cantidadPagar: string;
  costoUnitario: number;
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
  puedeEditarPrecioDestajo?: boolean;
  puedeVerDestajos?: boolean;
}

export default function DestajosTaller({
  esAdmin = false,
  puedeEditarPrecioDestajo = false,
  puedeVerDestajos = false,
}: DestajosTallerProps = {}) {
  const { obras: obrasCloud, modelos, materiales, cargandoObras, errorDatos } = useErpData();
  const [obras, setObras] = useState<Obra[]>(obrasCloud);
  const [obraActivaId, setObraActivaId] = useState<string>('');
  const [errorRed, setErrorRed] = useState<string | null>(null);
  const [exitoMsg, setExitoMsg] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const [expandedHistorialId, setExpandedHistorialId] = useState<string | null>(null);
  const [modalMovimiento, setModalMovimiento] = useState<ModalMovimientoState | null>(null);
  const [modalPago, setModalPago] = useState<ModalPagoState | null>(null);

  const debouncePrecioRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const debounceCantidadAdminRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

    const mod = modelos.find((m) => m.id === el.modeloId);
    setModalMovimiento({
      elementoId: el.id,
      modeloNombre: mod?.nombre || 'Modelo',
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

  // Confirmar pago/liquidación de destajos (estrictamente limitado a piezas instaladas)
  const confirmarPagoDestajo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!puedeVerDestajos || !obraActiva || !modalPago || guardando) return;

    const cantPagar = Math.floor(Number(modalPago.cantidadPagar));
    if (!Number.isFinite(cantPagar) || cantPagar <= 0) {
      setErrorRed('Ingresa una cantidad válida mayor a 0.');
      return;
    }

    const elActual = obraActiva.elementos.find((item) => item.id === modalPago.elementoId);
    if (!elActual) return;

    const instaladas = elActual.cantInstalados || 0;
    const yaPagadas = elActual.cantPagados || 0;
    const porCobrar = Math.max(0, instaladas - yaPagadas);

    if (cantPagar > porCobrar) {
      setErrorRed(`No puedes pagar ${cantPagar} pzas; solo hay ${porCobrar} pza(s) instaladas pendientes de pago.`);
      return;
    }

    const elementosActualizados = obraActiva.elementos.map((el) =>
      el.id === elActual.id ? { ...el, cantPagados: yaPagadas + cantPagar } : el
    );

    setModalPago(null);
    await guardarElementosEnNube(
      obraActiva.id,
      elementosActualizados,
      `Pago registrado: ${cantPagar} pza(s) de "${modalPago.modeloNombre}" ($${(cantPagar * modalPago.costoUnitario).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}).`
    );
  };

  // Calcular costo destajo unitario (manual si existe, de lo contrario receta * preciosFactura)
  const calcularCostoDestajoUnitario = (el: ElementoObra) => {
    const mod = modelos.find((m) => m.id === el.modeloId);
    let calculado = 0;
    mod?.receta.forEach((req) => {
      const mat = materiales.find((m) => m.id === req.materialId);
      const longitudVenta = mat?.longitudTramo || 6;
      const precioObj = obraActiva?.preciosFactura?.find((p) => p.materialId === req.materialId);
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

  // Totales financieros de la obra seleccionada
  let granTotalContratado = 0;
  let granTotalPagado = 0;
  let granTotalPorCobrar = 0;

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
          <span>👨‍🏭</span> {puedeVerDestajos ? 'Control de Taller, Pintura y Destajos' : 'Control de Taller, Pintura y Montaje'}
        </h2>
        <select
          className="flex-1 min-w-[260px] p-2.5 border border-gray-700 bg-gray-800 text-white rounded-lg text-sm font-medium focus:ring-2 focus:ring-blue-500"
          value={obraActivaId}
          onChange={(e) => {
            setObraActivaId(e.target.value);
            setExpandedHistorialId(null);
          }}
          disabled={cargandoObras}
        >
          <option value="">
            {cargandoObras
              ? 'Cargando obras desde la nube...'
              : puedeVerDestajos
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
          {/* ==================================================================== */}
          {/* SECCIÓN 1: AVANCE FÍSICO, PINTURA Y MONTAJE (10 COLUMNAS EN ORDEN) */}
          {/* ==================================================================== */}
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
              <div className="flex flex-wrap gap-2 text-[11px] font-bold">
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
                    const mod = modelos.find((m) => m.id === el.modeloId);
                    const { enFab, terminados, enPintura, porInstalar, instalados, pendiente } = obtenerConteos(el);
                    const diasPintura = enPintura > 0 ? calcularDiasTranscurridos(el.fechaEnvioPintura) : 0;
                    const alertaPintura = enPintura > 0 && diasPintura > 7;
                    const movs = el.movimientos || [];
                    const historialAbierto = expandedHistorialId === el.id;

                    return (
                      <Fragment key={el.id}>
                        <tr className="hover:bg-gray-50 dark:hover:bg-gray-800/50 transition-colors">
                          {/* 1. Modelo / Concepto */}
                          <td className="p-2.5 sticky left-0 bg-white dark:bg-gray-900 z-10 border-r border-gray-200 dark:border-gray-800">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <p className="font-bold text-gray-900 dark:text-white whitespace-normal max-w-[200px] leading-tight">
                                  {mod?.nombre || 'Modelo sin nombre'}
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
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => setExpandedHistorialId(historialAbierto ? null : el.id)}
                                className={`text-[10px] font-bold px-1.5 py-1 rounded border transition-colors cursor-pointer flex-shrink-0 ${
                                  historialAbierto
                                    ? 'bg-blue-600 text-white border-blue-600'
                                    : 'bg-gray-50 dark:bg-gray-800 text-gray-600 dark:text-gray-300 border-gray-300 dark:border-gray-700 hover:bg-blue-50'
                                }`}
                                title="Ver historial de movimientos y opción Deshacer"
                              >
                                🕒 {movs.length}
                              </button>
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

                        {/* PANEL DESPLEGABLE DE HISTORIAL DE MOVIMIENTOS + DESHACER */}
                        {historialAbierto && (
                          <tr className="bg-slate-50 dark:bg-gray-950/70">
                            <td colSpan={10} className="p-3.5 whitespace-normal">
                              <div className="flex flex-wrap justify-between items-center gap-2 mb-2">
                                <span className="text-xs font-black text-gray-800 dark:text-gray-200">
                                  🕒 Historial de movimientos — {mod?.nombre} ({movs.length})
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

          {/* ==================================================================== */}
          {/* SECCIÓN 2: LIQUIDACIÓN DE DESTAJOS (SOLO ADMINISTRADOR Y ADMINISTRACIÓN) */}
          {/* ==================================================================== */}
          {puedeVerDestajos && (
            <div className="bg-white dark:bg-gray-900 p-5 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
            <div className="mb-4 border-b border-gray-200 dark:border-gray-800 pb-3">
              <h3 className="font-black text-gray-900 dark:text-white text-base">
                2. Liquidación de Destajos (Conectado a Piezas Instaladas)
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Solo se habilita el cobro sobre piezas efectivamente instaladas. Puedes ajustar el costo unitario manualmente si aplica un precio acordado.
              </p>
            </div>

            <div className="overflow-x-auto mb-6 rounded-lg border border-gray-200 dark:border-gray-800">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-gray-800 text-white border-b border-gray-700">
                  <tr>
                    <th className="p-3 font-bold">Modelo</th>
                    <th className="p-3 text-center font-bold">Contratadas</th>
                    <th className="p-3 text-center font-bold text-emerald-300">Instaladas</th>
                    <th className="p-3 text-center font-bold text-blue-300">Ya Pagadas</th>
                    <th className="p-3 text-center font-bold text-amber-300 bg-gray-700/80">Por Cobrar</th>
                    <th className="p-3 text-right font-bold text-gray-300">Costo Destajo Unitario</th>
                    <th className="p-3 text-right font-bold text-emerald-300">Monto Por Cobrar ($)</th>
                    <th className="p-3 text-center font-bold">Liquidación</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {(!obraActiva.elementos || obraActiva.elementos.length === 0) && (
                    <tr>
                      <td colSpan={8} className="p-6 text-center text-gray-400 dark:text-gray-500 italic">
                        Sin modelos registrados en esta obra.
                      </td>
                    </tr>
                  )}
                  {obraActiva.elementos?.map((el) => {
                    const mod = modelos.find((m) => m.id === el.modeloId);
                    const instaladas = el.cantInstalados || 0;
                    const yaPagadas = el.cantPagados || 0;
                    const porCobrar = Math.max(0, instaladas - yaPagadas);
                    const { calculado, tieneManual, aplicado } = calcularCostoDestajoUnitario(el);
                    const montoPorCobrar = porCobrar * aplicado;

                    granTotalContratado += el.cantidad * aplicado;
                    granTotalPagado += yaPagadas * aplicado;
                    granTotalPorCobrar += montoPorCobrar;

                    return (
                      <tr key={el.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                        <td className="p-3 font-bold text-gray-900 dark:text-white">
                          {mod?.nombre || 'Modelo sin nombre'}
                        </td>
                        <td className="p-3 text-center font-semibold text-gray-600 dark:text-gray-300">
                          {el.cantidad} pz
                        </td>
                        <td className="p-3 text-center font-black text-emerald-700 dark:text-emerald-400">
                          {instaladas} pz
                        </td>
                        <td className="p-3 text-center font-bold text-blue-700 dark:text-blue-400">
                          {yaPagadas} pz
                        </td>
                        <td className="p-3 text-center bg-amber-50/70 dark:bg-amber-950/30">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full font-black ${
                              porCobrar > 0
                                ? 'bg-amber-200 dark:bg-amber-900/70 text-amber-900 dark:text-amber-200'
                                : 'bg-gray-100 dark:bg-gray-800 text-gray-400'
                            }`}
                          >
                            {porCobrar} pz
                          </span>
                        </td>
                        <td className="p-3 text-right">
                          {puedeEditarPrecioDestajo ? (
                            <div className="flex flex-col items-end gap-0.5">
                              <div className="inline-flex items-center border border-amber-300 dark:border-amber-700 rounded bg-white dark:bg-gray-800 px-2 py-0.5 shadow-inner">
                                <span className="text-amber-700 dark:text-amber-400 font-bold text-xs mr-1">$</span>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  placeholder={calculado.toFixed(2)}
                                  className="w-24 text-right font-bold text-gray-900 dark:text-white bg-transparent outline-none text-xs placeholder:text-gray-400"
                                  value={el.precioDestajoManual ?? ''}
                                  onChange={(e) => actualizarPrecioManual(el.id, e.target.value)}
                                  title="Deja vacío para usar el costo calculado automáticamente"
                                />
                              </div>
                              <span className="text-[10px] text-gray-400">
                                {tieneManual
                                  ? `Calc: $${calculado.toFixed(2)}`
                                  : 'Calculado por receta'}
                              </span>
                            </div>
                          ) : (
                            <div className="flex flex-col items-end">
                              <span className="font-bold text-gray-800 dark:text-gray-200">
                                ${aplicado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                              </span>
                              <span className="text-[10px] text-gray-400">
                                {tieneManual ? 'Precio autorizado' : 'Calculado por receta'}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="p-3 text-right font-black text-sm text-emerald-700 dark:text-emerald-400">
                          ${montoPorCobrar.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td className="p-3 text-center">
                          <button
                            type="button"
                            disabled={porCobrar <= 0 || guardando}
                            onClick={() =>
                              setModalPago({
                                elementoId: el.id,
                                modeloNombre: mod?.nombre || 'Modelo',
                                maxPorCobrar: porCobrar,
                                cantidadPagar: String(porCobrar),
                                costoUnitario: aplicado,
                              })
                            }
                            className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white font-bold px-3 py-1.5 rounded-lg text-[11px] shadow-sm transition-colors cursor-pointer"
                          >
                            💰 Registrar Pago
                          </button>
                        </td>
                      </tr>
                    );
                  })}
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
                  Por Cobrar (Instalado)
                </p>
                <p className="text-xl font-black text-amber-700 dark:text-amber-300">
                  ${granTotalPorCobrar.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-emerald-50 dark:bg-emerald-950/40 p-4 rounded-xl text-center border border-emerald-200 dark:border-emerald-800">
                <p className="text-xs text-emerald-700 dark:text-emerald-300 font-bold mb-1">
                  Monto Ya Pagado
                </p>
                <p className="text-xl font-black text-emerald-700 dark:text-emerald-300">
                  ${granTotalPagado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
              <div className="bg-red-50 dark:bg-red-950/40 p-4 rounded-xl text-center border border-red-200 dark:border-red-800">
                <p className="text-xs text-red-700 dark:text-red-300 font-bold mb-1">
                  Saldo Total Contrato
                </p>
                <p className="text-xl font-black text-red-700 dark:text-red-300">
                  ${Math.max(0, granTotalContratado - granTotalPagado).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </p>
              </div>
            </div>
          </div>
          )}
        </>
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

      {/* MODAL PARA REGISTRAR PAGO DE DESTAJO */}
      {puedeVerDestajos && modalPago && (
        <div
          onClick={() => setModalPago(null)}
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl max-w-md w-full p-6 border border-gray-200 dark:border-gray-700"
          >
            <div className="flex justify-between items-center border-b border-gray-200 dark:border-gray-700 pb-3 mb-4">
              <div>
                <h4 className="font-black text-base text-gray-900 dark:text-white">
                  💰 Registrar Pago de Destajo
                </h4>
                <p className="text-xs text-gray-500 dark:text-gray-400">{modalPago.modeloNombre}</p>
              </div>
              <button
                type="button"
                onClick={() => setModalPago(null)}
                className="text-gray-400 hover:text-gray-600 font-bold cursor-pointer"
              >
                ✕
              </button>
            </div>

            <form onSubmit={confirmarPagoDestajo} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Piezas instaladas a liquidar (Máximo por cobrar: {modalPago.maxPorCobrar})
                </label>
                <input
                  autoFocus
                  required
                  type="number"
                  min={1}
                  max={modalPago.maxPorCobrar}
                  className="w-full p-2.5 border border-emerald-300 dark:border-emerald-700 rounded-lg text-base font-black text-center text-emerald-700 dark:text-emerald-300 bg-white dark:bg-gray-800"
                  value={modalPago.cantidadPagar}
                  onChange={(e) =>
                    setModalPago({ ...modalPago, cantidadPagar: e.target.value })
                  }
                />
              </div>

              <div className="bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 rounded-xl p-3 text-center">
                <span className="block text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                  Total a Liquidar
                </span>
                <span className="text-xl font-black text-emerald-800 dark:text-emerald-200">
                  ${((Number(modalPago.cantidadPagar) || 0) * modalPago.costoUnitario).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-gray-200 dark:border-gray-700">
                <button
                  type="button"
                  onClick={() => setModalPago(null)}
                  className="px-4 py-2 border border-gray-300 dark:border-gray-700 rounded-lg text-xs font-bold text-gray-600 dark:text-gray-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={guardando}
                  className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold rounded-lg text-xs shadow cursor-pointer"
                >
                  {guardando ? 'Guardando...' : '✓ Confirmar Pago'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
