import type { Machine, Operator, MachineryLocation, DailyLog } from '../types';

export interface RegistroExcelPreview {
  tempId: string;
  hoja: string;
  date: string; // YYYY-MM-DD
  machineNumber: number;
  machineId: string;
  machineName: string;
  locationId: string;
  locationName: string;
  operatorId: string;
  operatorName: string;
  ticketNumber: string;
  fuelLiters: number;
  initialHours: number;
  finalHours: number;
  hoursWorked: number;
  extraHours: number;
  billingNotes: string;
  esDuplicado: boolean;
  maquinaNoEncontrada: boolean;
  seleccionado: boolean;
}

export interface HojaExcelInfo {
  nombre: string;
  mes: number | null; // 1..12
  anioDetectado: number | null;
}

const MESES_MAP: Record<string, number> = {
  enero: 1,
  ene: 1,
  febrero: 2,
  feb: 2,
  marzo: 3,
  mar: 3,
  abril: 4,
  abr: 4,
  mayo: 5,
  may: 5,
  junio: 6,
  jun: 6,
  julio: 7,
  jul: 7,
  agosto: 8,
  ago: 8,
  septiembre: 9,
  setiembre: 9,
  sep: 9,
  sept: 9,
  octubre: 10,
  oct: 10,
  noviembre: 11,
  nov: 11,
  diciembre: 12,
  dic: 12,
};

const DIAS_SEMANA = new Set([
  'lunes',
  'martes',
  'miercoles',
  'jueves',
  'viernes',
  'sabado',
  'domingo',
  'lun',
  'mar',
  'mie',
  'jue',
  'vie',
  'sab',
  'dom',
]);

function normalizarTexto(val: unknown): string {
  return String(val ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function parseNumero(val: unknown): number {
  if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
  const s = String(val ?? '')
    .replace(/,/g, '')
    .replace(/[^\d.-]/g, '')
    .trim();
  if (!s) return 0;
  const n = Number(s);
  return Number.isFinite(n) ? n : 0;
}

function detectarMesYAnioDeHoja(nombreHoja: string): { mes: number | null; anioDetectado: number | null } {
  const norm = normalizarTexto(nombreHoja);
  let mes: number | null = null;
  for (const [clave, num] of Object.entries(MESES_MAP)) {
    const regex = new RegExp(`(^|\\b)${clave}(\\b|$)`);
    if (regex.test(norm)) {
      mes = num;
      break;
    }
  }
  const matchAnio = norm.match(/\b(20\d{2})\b/);
  const anioDetectado = matchAnio ? Number(matchAnio[1]) : null;
  return { mes, anioDetectado };
}

function detectarHorasExtraEnNotas(notas: string): number {
  if (!notas) return 0;
  const norm = normalizarTexto(notas);
  const m = norm.match(/(\d+(?:[.,]\d+)?)\s*(?:hrs?|horas?|h)\s*extras?/i);
  if (!m) return 0;
  const n = Number(m[1].replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function esFechaValida(anio: number, mes: number, dia: number): boolean {
  if (dia < 1 || dia > 31 || mes < 1 || mes > 12) return false;
  const d = new Date(anio, mes - 1, dia);
  return d.getFullYear() === anio && d.getMonth() === mes - 1 && d.getDate() === dia;
}

function formatearISO(anio: number, mes: number, dia: number): string {
  const mm = String(mes).padStart(2, '0');
  const dd = String(dia).padStart(2, '0');
  return `${anio}-${mm}-${dd}`;
}

/**
 * Extrae el número de día (1..31) de una celda que puede contener:
 * - Un entero 1..31
 * - Un número serial de fecha de Excel (ej. 46143 -> 2026-05-01 -> día 1)
 * - Un objeto Date
 * - Un string ("1", "01/05/2026", "2026-05-01")
 */
function extraerDiaDeCelda(val: unknown): { dia: number; mesExcel?: number; anioExcel?: number } | null {
  if (val === null || val === undefined || val === '') return null;

  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return {
      dia: val.getDate(),
      mesExcel: val.getMonth() + 1,
      anioExcel: val.getFullYear(),
    };
  }

  if (typeof val === 'number' && Number.isFinite(val)) {
    if (Number.isInteger(val) && val >= 1 && val <= 31) {
      return { dia: val };
    }
    // Número serial de fecha de Excel (rango 1980..2099 aprox: 29221..73050)
    if (val >= 29221 && val <= 73050) {
      const utcMs = Date.UTC(1899, 11, 30) + Math.round(val) * 86400000;
      const d = new Date(utcMs);
      return {
        dia: d.getUTCDate(),
        mesExcel: d.getUTCMonth() + 1,
        anioExcel: d.getUTCFullYear(),
      };
    }
    return null;
  }

  const str = String(val).trim();
  if (!str) return null;

  if (/^\d{1,2}$/.test(str)) {
    const n = Number(str);
    if (n >= 1 && n <= 31) return { dia: n };
  }

  // Formato ISO YYYY-MM-DD
  const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (isoMatch) {
    return {
      anioExcel: Number(isoMatch[1]),
      mesExcel: Number(isoMatch[2]),
      dia: Number(isoMatch[3]),
    };
  }

  // Formato DD/MM/YYYY o DD-MM-YYYY
  const latamMatch = str.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (latamMatch) {
    const anioRaw = Number(latamMatch[3]);
    return {
      dia: Number(latamMatch[1]),
      mesExcel: Number(latamMatch[2]),
      anioExcel: anioRaw < 100 ? 2000 + anioRaw : anioRaw,
    };
  }

  return null;
}

/** Obtiene la primera celda no vacía de una fila y su índice */
function primeraCeldaNoVacia(row: unknown[]): { idx: number; texto: string; norm: string } | null {
  for (let i = 0; i < row.length; i++) {
    const texto = String(row[i] ?? '').trim();
    if (texto !== '') {
      return { idx: i, texto, norm: normalizarTexto(texto) };
    }
  }
  return null;
}

/** Obtiene el texto de etiqueta de una fila buscando en las columnas a la izquierda de los días */
function obtenerEtiquetaFila(row: unknown[], maxColExclusiva: number): string {
  const limite = Math.max(1, Math.min(row.length, maxColExclusiva));
  for (let i = 0; i < limite; i++) {
    const norm = normalizarTexto(row[i]);
    if (norm !== '') return norm;
  }
  return '';
}

export async function leerHojasExcel(archivo: File): Promise<{
  buffer: ArrayBuffer;
  hojas: HojaExcelInfo[];
}> {
  const XLSX = await import('xlsx');
  const buffer = await archivo.arrayBuffer();
  const wb = XLSX.read(buffer, { type: 'array' });
  const hojas: HojaExcelInfo[] = wb.SheetNames.map((nombre) => {
    const { mes, anioDetectado } = detectarMesYAnioDeHoja(nombre);
    return { nombre, mes, anioDetectado };
  });
  return { buffer, hojas };
}

export async function parsearExcelMaquinaria(params: {
  buffer: ArrayBuffer;
  hojasSeleccionadas: string[];
  anioDefault: number;
  machines: Machine[];
  operators: Operator[];
  locations: MachineryLocation[];
  existingLogs: DailyLog[];
}): Promise<RegistroExcelPreview[]> {
  const { buffer, hojasSeleccionadas, anioDefault, machines, operators, locations, existingLogs } = params;
  const XLSX = await import('xlsx');
  const wb = XLSX.read(buffer, { type: 'array' });

  // Índice rápido de duplicados por (machineId + date)
  const existentesKey = new Set<string>();
  existingLogs.forEach((log) => {
    existentesKey.add(`${log.machineId}__${log.date}`);
  });

  const resultados: RegistroExcelPreview[] = [];
  let seq = 0;

  for (const nombreHoja of hojasSeleccionadas) {
    const sheet = wb.Sheets[nombreHoja];
    if (!sheet) continue;

    const { mes, anioDetectado } = detectarMesYAnioDeHoja(nombreHoja);
    if (!mes) continue;
    const anioHoja = anioDetectado || anioDefault;

    const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: true,
      defval: '',
    });

    let currentMachineNum: number | null = null;
    let currentUbicacion = '';
    let currentOperador = '';

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r] || [];
      const primera = primeraCeldaNoVacia(row);

      // 1. Detectar encabezado de bloque de Máquina (en cualquier columna inicial)
      if (primera && primera.norm.startsWith('maquina')) {
        const valorSiguiente = row
          .slice(primera.idx + 1)
          .find((c) => String(c ?? '').trim() !== '');
        const fuenteNum =
          valorSiguiente !== undefined ? String(valorSiguiente) : primera.texto;
        const numMatch = fuenteNum.match(/\d+/);
        currentMachineNum = numMatch ? Number(numMatch[0]) : null;
        currentUbicacion = '';
        currentOperador = '';
        continue;
      }

      if (primera && primera.norm.startsWith('ubicacion')) {
        const valorSiguiente = row
          .slice(primera.idx + 1)
          .find((c) => String(c ?? '').trim() !== '');
        currentUbicacion = String(valorSiguiente ?? '').trim();
        continue;
      }

      if (primera && primera.norm.startsWith('operador')) {
        const valorSiguiente = row
          .slice(primera.idx + 1)
          .find((c) => String(c ?? '').trim() !== '');
        currentOperador = String(valorSiguiente ?? '').trim();
        continue;
      }

      // 2. Detectar fila de días de la semana ("Lunes", "Martes", ..., "Domingo")
      const dayCols: number[] = [];
      for (let c = 0; c < row.length; c++) {
        const txt = normalizarTexto(row[c]);
        if (DIAS_SEMANA.has(txt)) {
          dayCols.push(c);
        }
      }

      if (dayCols.length >= 5 && currentMachineNum !== null) {
        const firstDayCol = dayCols[0];

        // Buscar filas hijas de esta semana (hasta la próxima fila de Lunes o Máquina o máximo 12 filas)
        let rowDias: unknown[] | null = null;
        let rowVale: unknown[] | null = null;
        let rowLitros: unknown[] | null = null;
        let rowHorIni: unknown[] | null = null;
        let rowHorFin: unknown[] | null = null;
        let rowTotalHrs: unknown[] | null = null;
        let rowNotas: unknown[] | null = null;

        let endIdx = Math.min(rows.length - 1, r + 14);
        for (let k = r + 1; k <= endIdx; k++) {
          const sub = rows[k] || [];
          const subPrimera = primeraCeldaNoVacia(sub);

          // Cortar si inicia otra máquina u otra semana
          if (subPrimera && subPrimera.norm.startsWith('maquina')) {
            endIdx = k - 1;
            break;
          }
          const esOtraSemana = sub.some((cell) => {
            const t = normalizarTexto(cell);
            return t === 'lunes' || t === 'lun';
          });
          if (esOtraSemana) {
            endIdx = k - 1;
            break;
          }

          const etiqueta = obtenerEtiquetaFila(sub, firstDayCol);

          if (!rowDias && (etiqueta === '' || etiqueta.includes('dia') || etiqueta.includes('fecha'))) {
            const tieneDias = dayCols.some((c) => extraerDiaDeCelda(sub[c]) !== null);
            if (tieneDias) {
              rowDias = sub;
              continue;
            }
          }

          if (etiqueta.includes('vale')) {
            rowVale = sub;
          } else if (etiqueta.includes('litro')) {
            rowLitros = sub;
          } else if (etiqueta.includes('horometro') && etiqueta.includes('inicial')) {
            rowHorIni = sub;
          } else if (etiqueta.includes('horometro') && etiqueta.includes('final')) {
            rowHorFin = sub;
          } else if (etiqueta.includes('total horas')) {
            rowTotalHrs = sub;
          } else if (etiqueta.includes('nota')) {
            rowNotas = sub;
          }
        }

        if (rowDias) {
          // Resolver máquina, ubicación y operador contra catálogos existentes
          const mach = machines.find((m) => m.numero === currentMachineNum);
          const machineId = mach ? mach.id : `mach-unmatched-${currentMachineNum}`;
          const machineName = mach
            ? `Máquina ${mach.numero} - ${mach.marca} ${mach.modelo}`
            : `Máquina ${currentMachineNum} (No encontrada en Base Máquinas)`;

          const ubicNorm = normalizarTexto(currentUbicacion);
          const locMatch = ubicNorm
            ? locations.find((l) => {
                const ln = normalizarTexto(l.name);
                return ln === ubicNorm || ln.includes(ubicNorm) || ubicNorm.includes(ln);
              })
            : undefined;

          const opNorm = normalizarTexto(currentOperador);
          const opMatch = opNorm
            ? operators.find((o) => {
                const on = normalizarTexto(o.name);
                return on === opNorm || on.includes(opNorm) || opNorm.includes(on);
              })
            : undefined;

          for (const col of dayCols) {
            const diaInfo = extraerDiaDeCelda(rowDias[col]);
            if (!diaInfo) continue;

            const anioFinal = diaInfo.anioExcel || anioHoja;
            const mesFinal = diaInfo.mesExcel || mes;
            const diaNum = diaInfo.dia;
            if (!esFechaValida(anioFinal, mesFinal, diaNum)) continue;

            const ticketNumber = rowVale ? String(rowVale[col] ?? '').trim() : '';
            const fuelLiters = rowLitros ? Math.max(0, parseNumero(rowLitros[col])) : 0;
            const rawIni = rowHorIni ? parseNumero(rowHorIni[col]) : 0;
            const rawFin = rowHorFin ? parseNumero(rowHorFin[col]) : 0;
            const rawTot = rowTotalHrs ? Math.max(0, parseNumero(rowTotalHrs[col])) : 0;
            const billingNotes = rowNotas ? String(rowNotas[col] ?? '').trim() : '';

            // Omitir días completamente vacíos
            const tieneAlgo =
              rawIni > 0 || rawFin > 0 || fuelLiters > 0 || ticketNumber !== '' || billingNotes !== '';
            if (!tieneAlgo) continue;

            const initialHours = rawIni;
            const finalHours =
              rawFin > 0 ? rawFin : rawIni > 0 ? Number((rawIni + rawTot).toFixed(2)) : 0;
            const hoursWorked =
              finalHours >= initialHours
                ? Number((finalHours - initialHours).toFixed(2))
                : rawTot;
            const extraHours = detectarHorasExtraEnNotas(billingNotes);

            const dateISO = formatearISO(anioFinal, mesFinal, diaNum);
            const esDuplicado = existentesKey.has(`${machineId}__${dateISO}`);
            const maquinaNoEncontrada = !mach;

            resultados.push({
              tempId: `imp-${seq++}-${dateISO}-${currentMachineNum}`,
              hoja: nombreHoja,
              date: dateISO,
              machineNumber: currentMachineNum,
              machineId,
              machineName,
              locationId: locMatch?.id || '',
              locationName: locMatch ? locMatch.name : currentUbicacion || 'Ubicación General',
              operatorId: opMatch?.id || '',
              operatorName: opMatch ? opMatch.name : currentOperador || 'Sin asignar',
              ticketNumber,
              fuelLiters,
              initialHours,
              finalHours,
              hoursWorked,
              extraHours,
              billingNotes,
              esDuplicado,
              maquinaNoEncontrada,
              seleccionado: !esDuplicado && !maquinaNoEncontrada,
            });
          }
        }

        // Avanzar el cursor al final de esta semana para no re-escanearla
        r = endIdx;
      }
    }
  }

  // Ordenar por fecha ascendente y luego por número de máquina
  resultados.sort((a, b) => {
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.machineNumber - b.machineNumber;
  });

  return resultados;
}
