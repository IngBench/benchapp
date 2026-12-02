import type {
  Material,
  ModeloHerreria,
  PartidaPresupuesto,
  PrecioMaterialPresupuesto,
  Presupuesto,
} from '../types';

export const FACTOR_DESPERDICIO = 1.1;
export const FACTOR_IVA = 1.16;
export const FACTOR_UTILIDAD_ACERO = 2.3;
export const PRECIO_PINTURA_ESMALTE = 225.4;
export const PRECIO_PINTURA_ELECTROESTATICA = 350.0;
export const LONGITUD_TRAMO_DEFAULT = 6;

export interface FinanzasPartida {
  kgTotales: number;
  precioKgCalculado: number;
  precioKgFinal: number;
  precioKgCliente: number;
  m2Pintura: number;
  costoPintura: number;
  subtotalUnitario: number;
  precioUnitarioFinal: number;
}

/**
 * Motor financiero único para calcular peso, acero, pintura y precio unitario de una partida.
 */
export function calcularFinanzasPartidaUtil(
  partida: PartidaPresupuesto,
  modelos: ModeloHerreria[],
  materiales: Material[],
  preciosMateriales: PrecioMaterialPresupuesto[] | undefined,
  precioGlobalFijado?: number
): FinanzasPartida {
  const mod = modelos.find((m) => m.id === partida.modeloId);
  let kgTotales = 0;
  let sumaCostoMaterialesBase = 0;

  mod?.receta.forEach((req) => {
    const mat = materiales.find((m) => m.id === req.materialId);
    if (mat) {
      kgTotales += req.cantidadMetros * mat.pesoPorMetro;
      const longVenta = mat.longitudTramo || LONGITUD_TRAMO_DEFAULT;
      const precioTramo =
        preciosMateriales?.find((p) => p.materialId === mat.id)?.precioTramo || 0;
      const proporcionTramo = req.cantidadMetros / longVenta;
      sumaCostoMaterialesBase += proporcionTramo * precioTramo;
    }
  });

  const costoMas10 = sumaCostoMaterialesBase * FACTOR_DESPERDICIO;
  const costoMasIva = costoMas10 * FACTOR_IVA;
  const formulaTotalAcero = costoMasIva * FACTOR_UTILIDAD_ACERO;
  const precioKgCalculado = kgTotales > 0 ? formulaTotalAcero / kgTotales : 0;
  const precioKgFinal =
    precioGlobalFijado && precioGlobalFijado > 0 ? precioGlobalFijado : precioKgCalculado;
  const precioAceroVenta = kgTotales * precioKgFinal;

  const m2Pintura = partida.largo * partida.ancho * 2;
  let costoPintura = 0;
  if (partida.tipoPintura === 'Esmalte') costoPintura = m2Pintura * PRECIO_PINTURA_ESMALTE;
  else if (partida.tipoPintura === 'Electroestática')
    costoPintura = m2Pintura * PRECIO_PINTURA_ELECTROESTATICA;

  const subtotalUnitario = precioAceroVenta + costoPintura;
  const precioUnitarioFinal = subtotalUnitario * FACTOR_IVA;
  const precioKgCliente = kgTotales > 0 ? precioUnitarioFinal / kgTotales : 0;

  return {
    kgTotales,
    precioKgCalculado,
    precioKgFinal,
    precioKgCliente,
    m2Pintura,
    costoPintura,
    subtotalUnitario,
    precioUnitarioFinal,
  };
}

/**
 * Calcula el gran total de un presupuesto reutilizando el motor financiero único.
 */
export function calcularTotalPresupuestoUtil(
  presupuesto: Presupuesto,
  modelos: ModeloHerreria[],
  materiales: Material[]
): number {
  return (presupuesto.partidas || []).reduce((total, partida) => {
    const fin = calcularFinanzasPartidaUtil(
      partida,
      modelos,
      materiales,
      presupuesto.preciosMateriales,
      presupuesto.precioGlobalKg
    );
    return total + fin.precioUnitarioFinal * (partida.cantidad * partida.modulos);
  }, 0);
}
