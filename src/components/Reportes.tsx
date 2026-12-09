import React, { useState, useEffect, useMemo } from 'react';
import { collection, onSnapshot, query, where, orderBy } from 'firebase/firestore';
import { db } from '../firebase';
import type { Machine, Operator, MachineryLocation, DailyLog } from '../types';
export type { Machine, Operator, MachineryLocation, DailyLog };

type PeriodoPreset = 'hoy' | 'semana' | 'mes' | 'ultimos30' | 'personalizado' | 'historico';
type AgrupacionTipo = 'dia' | 'semana' | 'mes';

export const Reportes: React.FC = () => {
  // Pestaña principal del módulo de reportes (Extensible a otros módulos)
  const [activeReportModule, setActiveReportModule] = useState<'maquinaria' | 'obras' | 'presupuestos' | 'almacen'>('maquinaria');

  // Datos en tiempo real desde Firestore
  const [machines, setMachines] = useState<Machine[]>([]);
  const [dailyLogs, setDailyLogs] = useState<DailyLog[]>([]);
  const [locations, setLocations] = useState<MachineryLocation[]>([]);
  const [operators, setOperators] = useState<Operator[]>([]);
  const [loading, setLoading] = useState(true);

  // Estados de Filtros para Maquinaria
  const [periodoPreset, setPeriodoPreset] = useState<PeriodoPreset>('mes');
  const [agrupacion, setAgrupacion] = useState<AgrupacionTipo>('dia');
  const [filtroMaquinaId, setFiltroMaquinaId] = useState<string>('all');
  const [filtroUbicacionId, setFiltroUbicacionId] = useState<string>('all');
  const [filtroOperadorId, setFiltroOperadorId] = useState<string>('all');
  const [soloMaquinasActivas, setSoloMaquinasActivas] = useState<boolean>(false);
  const [mesSeleccionado, setMesSeleccionado] = useState<string>(String(new Date().getMonth() + 1)); // 'all' | '1'..'12'
  const [anioSeleccionado, setAnioSeleccionado] = useState<number>(new Date().getFullYear());

  // Rango de fechas
  const todayStr = new Date().toISOString().split('T')[0];
  const [fechaDesde, setFechaDesde] = useState<string>(() => {
    const d = new Date();
    d.setDate(1); // Primer día del mes actual
    return d.toISOString().split('T')[0];
  });
  const [fechaHasta, setFechaHasta] = useState<string>(todayStr);

  const [errorRed, setErrorRed] = useState<string | null>(null);

  // Suscripción a catálogos de maquinaria en tiempo real
  useEffect(() => {
    const manejarError = (origen: string) => (err: Error) => {
      console.error(`Error escuchando ${origen} en Reportes:`, err);
      setErrorRed(`No se pudo cargar ${origen} desde la nube. Verifica tu conexión o permisos.`);
    };

    const unsubMachines = onSnapshot(
      collection(db, 'maquinaria_equipos'),
      (snap) => {
        const list = snap.docs.map((d) => ({ ...d.data(), id: d.id } as Machine));
        list.sort((a, b) => a.numero - b.numero);
        setMachines(list);
      },
      manejarError('maquinaria_equipos')
    );

    const unsubLocations = onSnapshot(
      collection(db, 'maquinaria_ubicaciones'),
      (snap) => {
        const list = snap.docs.map((d) => ({ ...d.data(), id: d.id } as MachineryLocation));
        setLocations(list);
      },
      manejarError('maquinaria_ubicaciones')
    );

    const unsubOperators = onSnapshot(
      collection(db, 'maquinaria_operadores'),
      (snap) => {
        const list = snap.docs.map((d) => ({ ...d.data(), id: d.id } as Operator));
        setOperators(list);
      },
      manejarError('maquinaria_operadores')
    );

    return () => {
      unsubMachines();
      unsubLocations();
      unsubOperators();
    };
  }, []);

  // Consulta acotada por rango de fechas en Firestore (evita descargar todo el historial)
  useEffect(() => {
    setLoading(true);
    const logsQuery =
      fechaDesde && fechaHasta
        ? query(
            collection(db, 'maquinaria_registros'),
            where('date', '>=', fechaDesde),
            where('date', '<=', fechaHasta),
            orderBy('date', 'desc')
          )
        : query(collection(db, 'maquinaria_registros'), orderBy('date', 'desc'));

    const unsubLogs = onSnapshot(
      logsQuery,
      (snap) => {
        const list = snap.docs.map((d) => ({ ...d.data(), id: d.id } as DailyLog));
        setDailyLogs(list);
        setErrorRed(null);
        setLoading(false);
      },
      (err) => {
        console.error('Error escuchando maquinaria_registros en Reportes:', err);
        setErrorRed('No se pudieron cargar los registros de maquinaria. Verifica tu conexión o permisos.');
        setLoading(false);
      }
    );

    return () => unsubLogs();
  }, [fechaDesde, fechaHasta]);

  // Aplicar filtro directo por Mes + Año (súper claro para vista ejecutiva)
  const aplicarMesYAnio = (mesVal: string, anioVal: number) => {
    setMesSeleccionado(mesVal);
    setAnioSeleccionado(anioVal);
    if (mesVal === 'all') {
      setPeriodoPreset('personalizado');
      setFechaDesde(`${anioVal}-01-01`);
      setFechaHasta(`${anioVal}-12-31`);
      setAgrupacion('mes');
    } else {
      const mesNum = Number(mesVal);
      const ultimoDia = new Date(anioVal, mesNum, 0).getDate();
      const mm = String(mesNum).padStart(2, '0');
      const dd = String(ultimoDia).padStart(2, '0');
      setPeriodoPreset('mes');
      setFechaDesde(`${anioVal}-${mm}-01`);
      setFechaHasta(`${anioVal}-${mm}-${dd}`);
      setAgrupacion('semana');
    }
  };

  // Actualizar fechas al cambiar el preset
  const aplicarPreset = (preset: PeriodoPreset) => {
    setPeriodoPreset(preset);
    const hoy = new Date();

    if (preset === 'hoy') {
      const f = hoy.toISOString().split('T')[0];
      setFechaDesde(f);
      setFechaHasta(f);
      setAgrupacion('dia');
    } else if (preset === 'semana') {
      // Lunes de la semana actual
      const day = hoy.getDay();
      const diff = hoy.getDate() - day + (day === 0 ? -6 : 1);
      const lunes = new Date(hoy.setDate(diff));
      setFechaDesde(lunes.toISOString().split('T')[0]);
      setFechaHasta(new Date().toISOString().split('T')[0]);
      setAgrupacion('dia');
    } else if (preset === 'mes') {
      const m = hoy.getMonth() + 1;
      const a = hoy.getFullYear();
      aplicarMesYAnio(String(m), a);
      return;
    } else if (preset === 'ultimos30') {
      const d = new Date();
      d.setDate(d.getDate() - 30);
      setFechaDesde(d.toISOString().split('T')[0]);
      setFechaHasta(todayStr);
      setAgrupacion('semana');
    } else if (preset === 'historico') {
      setMesSeleccionado('all');
      setFechaDesde('2020-01-01');
      setFechaHasta(todayStr);
      setAgrupacion('mes');
    }
  };

  // Filtrado de registros diarios
  const logsFiltrados = useMemo(() => {
    return dailyLogs.filter((log) => {
      // 1. Filtro por fecha
      if (periodoPreset !== 'historico') {
        if (fechaDesde && log.date < fechaDesde) return false;
        if (fechaHasta && log.date > fechaHasta) return false;
      }

      // 2. Filtro por máquina
      if (filtroMaquinaId !== 'all' && log.machineId !== filtroMaquinaId) {
        return false;
      }

      // 3. Filtro por ubicación
      if (filtroUbicacionId !== 'all') {
        if (log.locationId && log.locationId !== filtroUbicacionId) return false;
        const locObj = locations.find((l) => l.id === filtroUbicacionId);
        if (locObj && log.locationName !== locObj.name) return false;
      }

      // 4. Filtro por operador
      if (filtroOperadorId !== 'all') {
        if (log.operatorId && log.operatorId !== filtroOperadorId) return false;
        const opObj = operators.find((op) => op.id === filtroOperadorId);
        if (opObj && log.operatorName !== opObj.name) return false;
      }

      return true;
    });
  }, [dailyLogs, periodoPreset, fechaDesde, fechaHasta, filtroMaquinaId, filtroUbicacionId, filtroOperadorId, locations, operators]);

  // KPIs Globales del período
  const kpis = useMemo(() => {
    const totalHoras = logsFiltrados.reduce((acc, l) => acc + (l.hoursWorked || 0), 0);
    const totalExtras = logsFiltrados.reduce((acc, l) => acc + (l.extraHours || 0), 0);
    const totalCombustible = logsFiltrados.reduce((acc, l) => acc + (l.fuelLiters || 0), 0);
    const rendimiento = totalHoras > 0 ? totalCombustible / totalHoras : 0;
    const totalVales = logsFiltrados.length;

    // Conteo de máquinas únicas que tuvieron actividad
    const maquinasActivasSet = new Set(logsFiltrados.map((l) => l.machineId));

    return {
      totalHoras,
      totalExtras,
      totalCombustible,
      rendimiento,
      totalVales,
      maquinasActivas: maquinasActivasSet.size,
    };
  }, [logsFiltrados]);

  // Resumen individual por máquina
  const resumenPorMaquina = useMemo(() => {
    const map = new Map<string, {
      machine: Machine;
      horas: number;
      extras: number;
      combustible: number;
      rendimiento: number;
      vales: number;
    }>();

    // Inicializar con las máquinas del catálogo
    machines.forEach((m) => {
      if (filtroMaquinaId === 'all' || filtroMaquinaId === m.id) {
        map.set(m.id, {
          machine: m,
          horas: 0,
          extras: 0,
          combustible: 0,
          rendimiento: 0,
          vales: 0,
        });
      }
    });

    // Sumar registros
    logsFiltrados.forEach((l) => {
      const item = map.get(l.machineId);
      if (item) {
        item.horas += l.hoursWorked || 0;
        item.extras += l.extraHours || 0;
        item.combustible += l.fuelLiters || 0;
        item.vales += 1;
      } else {
        // En caso de que la máquina no esté en el catálogo principal
        const fakeMachine: Machine = {
          id: l.machineId,
          numero: 0,
          name: l.machineName || 'Equipo sin registrar',
          marca: '',
          modelo: '',
          anio: 0,
          type: 'Maquinaria',
          currentHours: l.finalHours || 0,
        };
        map.set(l.machineId, {
          machine: fakeMachine,
          horas: l.hoursWorked || 0,
          extras: l.extraHours || 0,
          combustible: l.fuelLiters || 0,
          rendimiento: 0,
          vales: 1,
        });
      }
    });

    // Calcular rendimientos y convertir a array
    const result = Array.from(map.values()).map((item) => ({
      ...item,
      rendimiento: item.horas > 0 ? item.combustible / item.horas : 0,
      pctCombustible: kpis.totalCombustible > 0 ? (item.combustible / kpis.totalCombustible) * 100 : 0,
    }));

    // Ordenar por número de máquina
    return result.sort((a, b) => (a.machine.numero || 999) - (b.machine.numero || 999));
  }, [machines, logsFiltrados, filtroMaquinaId, kpis.totalCombustible]);

  // Helper para agrupar por semana
  const getWeekKey = (dateStr: string) => {
    const d = new Date(dateStr + 'T00:00:00');
    const day = d.getDay();
    const diff = d.getDate() - day + (day === 0 ? -6 : 1); // Lunes
    const monday = new Date(d.setDate(diff));
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    
    const pad = (n: number) => String(n).padStart(2, '0');
    const label = `Semana ${pad(monday.getDate())}/${pad(monday.getMonth() + 1)} al ${pad(sunday.getDate())}/${pad(sunday.getMonth() + 1)}/${sunday.getFullYear()}`;
    const sortKey = monday.toISOString().split('T')[0];
    return { sortKey, label };
  };

  // Helper para agrupar por mes
  const getMonthKey = (dateStr: string) => {
    const [year, month] = dateStr.split('-');
    const nombresMes = [
      'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
      'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
    ];
    const mIdx = parseInt(month, 10) - 1;
    const label = `${nombresMes[mIdx] || month} ${year}`;
    const sortKey = `${year}-${month}`;
    return { sortKey, label };
  };

  // Agrupación temporal: Por Día, Por Semana o Por Mes
  const datosAgrupados = useMemo(() => {
    const map = new Map<string, {
      clave: string;
      label: string;
      fechaSort: string;
      horas: number;
      extras: number;
      combustible: number;
      vales: number;
      maquinasIds: Set<string>;
      logs: DailyLog[];
    }>();

    logsFiltrados.forEach((log) => {
      let clave = log.date;
      let label = log.date;
      let fechaSort = log.date;

      if (agrupacion === 'dia') {
        clave = log.date;
        label = log.date;
        fechaSort = log.date;
      } else if (agrupacion === 'semana') {
        const wk = getWeekKey(log.date);
        clave = wk.sortKey;
        label = wk.label;
        fechaSort = wk.sortKey;
      } else if (agrupacion === 'mes') {
        const mk = getMonthKey(log.date);
        clave = mk.sortKey;
        label = mk.label;
        fechaSort = mk.sortKey;
      }

      if (!map.has(clave)) {
        map.set(clave, {
          clave,
          label,
          fechaSort,
          horas: 0,
          extras: 0,
          combustible: 0,
          vales: 0,
          maquinasIds: new Set(),
          logs: [],
        });
      }

      const item = map.get(clave)!;
      item.horas += log.hoursWorked || 0;
      item.extras += log.extraHours || 0;
      item.combustible += log.fuelLiters || 0;
      item.vales += 1;
      item.maquinasIds.add(log.machineId);
      item.logs.push(log);
    });

    const list = Array.from(map.values()).map((item) => ({
      ...item,
      rendimiento: item.horas > 0 ? item.combustible / item.horas : 0,
      totalMaquinas: item.maquinasIds.size,
    }));

    // Ordenar de más reciente a más antiguo
    return list.sort((a, b) => b.fechaSort.localeCompare(a.fechaSort));
  }, [logsFiltrados, agrupacion]);

  // Exportar a CSV (Excel)
  const exportarCSV = () => {
    if (datosAgrupados.length === 0) {
      alert('No hay datos en el período seleccionado para exportar.');
      return;
    }

    const encabezados = [
      'Periodo',
      'Horas Trabajadas',
      'Horas Extras',
      'Combustible (Litros)',
      'Rendimiento (L/h)',
      'Maquinas Activas',
      'Vales Registrados',
    ];

    const filas = datosAgrupados.map((d) => [
      `"${d.label}"`,
      d.horas.toFixed(1),
      d.extras.toFixed(1),
      d.combustible.toFixed(1),
      d.rendimiento.toFixed(2),
      d.totalMaquinas,
      d.vales,
    ]);

    // Fila de totales
    filas.push([
      '"TOTALES GENERALES"',
      kpis.totalHoras.toFixed(1),
      kpis.totalExtras.toFixed(1),
      kpis.totalCombustible.toFixed(1),
      kpis.rendimiento.toFixed(2),
      kpis.maquinasActivas,
      kpis.totalVales,
    ]);

    const csvContent =
      'data:text/csv;charset=utf-8,\uFEFF' +
      [encabezados.join(','), ...filas.map((e) => e.join(','))].join('\n');

    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute(
      'download',
      `Reporte_Maquinaria_Bench_${agrupacion}_${fechaDesde}_al_${fechaHasta}.csv`
    );
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Imprimir reporte
  const imprimirReporte = () => {
    window.print();
  };

  const maquinaSeleccionadaObj = machines.find((m) => m.id === filtroMaquinaId);
  const ubicacionSeleccionadaObj = locations.find((l) => l.id === filtroUbicacionId);
  const operadorSeleccionadoObj = operators.find((op) => op.id === filtroOperadorId);

  // Formatear YYYY-MM-DD a texto legible en español (ej. "1 de mayo de 2026")
  const formatearFechaLarga = (iso: string): string => {
    if (!iso) return '';
    const partes = iso.split('-').map(Number);
    if (partes.length !== 3 || partes.some(Number.isNaN)) return iso;
    const meses = [
      'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
      'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
    ];
    return `${partes[2]} de ${meses[partes[1] - 1] || ''} de ${partes[0]}`;
  };

  // Resumen mensual dedicado para la impresión PDF (orden cronológico, 100% sin recortes)
  const resumenMensualPDF = useMemo(() => {
    const mesesNom = [
      'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
      'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre',
    ];
    const map = new Map<
      string,
      { clave: string; label: string; horas: number; extras: number; combustible: number; vales: number; logs: DailyLog[] }
    >();
    logsFiltrados.forEach((l) => {
      if (!l.date || l.date.length < 7) return;
      const clave = l.date.slice(0, 7); // YYYY-MM
      const [y, m] = clave.split('-').map(Number);
      const label = `${mesesNom[(m || 1) - 1] || clave} ${y}`;
      const actual = map.get(clave) || {
        clave,
        label,
        horas: 0,
        extras: 0,
        combustible: 0,
        vales: 0,
        logs: [],
      };
      actual.horas += l.hoursWorked || 0;
      actual.extras += l.extraHours || 0;
      actual.combustible += l.fuelLiters || 0;
      actual.vales += 1;
      actual.logs.push(l);
      map.set(clave, actual);
    });
    return Array.from(map.values())
      .map((item) => {
        // Ordenar cronológicamente para obtener el primer horómetro inicial y último horómetro final del mes
        const ordenados = [...item.logs].sort((a, b) => {
          if (a.date !== b.date) return a.date.localeCompare(b.date);
          return (a.initialHours || 0) - (b.initialHours || 0);
        });
        const primerConHorom = ordenados.find((l) => (l.initialHours || 0) > 0) || ordenados[0];
        const ultimoConHorom =
          [...ordenados].reverse().find((l) => (l.finalHours || 0) > 0) ||
          ordenados[ordenados.length - 1];

        return {
          clave: item.clave,
          label: item.label,
          horas: item.horas,
          extras: item.extras,
          combustible: item.combustible,
          vales: item.vales,
          rendimiento: item.horas > 0 ? item.combustible / item.horas : 0,
          horometroInicial: primerConHorom?.initialHours || 0,
          valeInicial: primerConHorom?.ticketNumber || '',
          horometroFinal: ultimoConHorom?.finalHours || 0,
          valeFinal: ultimoConHorom?.ticketNumber || '',
        };
      })
      .sort((a, b) => a.clave.localeCompare(b.clave));
  }, [logsFiltrados]);

  return (
    <div className="space-y-6 text-gray-900 print:text-black">
      {errorRed && (
        <div className="bg-red-50 border border-red-300 text-red-700 px-4 py-3 rounded-xl text-xs font-bold flex items-center justify-between print:hidden">
          <span>⚠️ {errorRed}</span>
          <button type="button" onClick={() => setErrorRed(null)} className="text-red-500 hover:text-red-800 ml-3">✕</button>
        </div>
      )}
      {/* ======================================================================== */}
      {/* 1. CABECERA Y SELECTOR DE MÓDULOS DE REPORTES (PANTALLA) */}
      {/* ======================================================================== */}
      <div className="bg-white p-5 rounded-2xl shadow-sm border border-gray-200 print:hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-gray-100 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-2xl font-black text-gray-900 tracking-tight flex items-center gap-2">
                <span>📊</span> Centro de Reportes y Analítica
              </h2>
              <span className="bg-blue-100 text-blue-800 text-xs font-black px-2.5 py-0.5 rounded-full border border-blue-200">
                ERP Bench
              </span>
            </div>
            <p className="text-xs text-gray-500 mt-1">
              Consumos, rendimientos, horas trabajadas y auditoría de operaciones en tiempo real.
            </p>
          </div>

          {/* SELECTOR DE MÓDULO A AUDITAR */}
          <div className="flex flex-wrap items-center bg-gray-100 p-1.5 rounded-xl border border-gray-200 gap-1">
            <button
              type="button"
              onClick={() => setActiveReportModule('maquinaria')}
              className={`px-3.5 py-2 rounded-lg text-xs font-black transition-all cursor-pointer flex items-center gap-1.5 ${
                activeReportModule === 'maquinaria'
                  ? 'bg-blue-600 text-white shadow-md'
                  : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200'
              }`}
            >
              <span>🚜</span> Maquinaria ({machines.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveReportModule('obras')}
              className={`px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeReportModule === 'obras'
                  ? 'bg-blue-600 text-white shadow-md'
                  : 'text-gray-500 hover:text-gray-900 hover:bg-gray-200'
              }`}
            >
              <span>🏗️</span> Obras
            </button>
            <button
              type="button"
              onClick={() => setActiveReportModule('presupuestos')}
              className={`px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeReportModule === 'presupuestos'
                  ? 'bg-blue-600 text-white shadow-md'
                  : 'text-gray-500 hover:text-gray-900 hover:bg-gray-200'
              }`}
            >
              <span>📝</span> Presupuestos
            </button>
            <button
              type="button"
              onClick={() => setActiveReportModule('almacen')}
              className={`px-3 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                activeReportModule === 'almacen'
                  ? 'bg-blue-600 text-white shadow-md'
                  : 'text-gray-500 hover:text-gray-900 hover:bg-gray-200'
              }`}
            >
              <span>📦</span> Almacén
            </button>
          </div>
        </div>

        {/* ACCIONES SUPERIORES: EXPORTAR E IMPRIMIR */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3">
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <span>Auditando:</span>
            <strong className="text-gray-800 uppercase font-black">
              {activeReportModule === 'maquinaria' && 'Control de Maquinaria Pesada'}
              {activeReportModule === 'obras' && 'Obras y Contratos'}
              {activeReportModule === 'presupuestos' && 'Cotizaciones y Presupuestos'}
              {activeReportModule === 'almacen' && 'Inventario y Compras'}
            </strong>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={exportarCSV}
              className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold py-1.5 px-3.5 rounded-lg text-xs flex items-center gap-1.5 shadow transition-colors cursor-pointer"
            >
              <span>📥</span> Exportar Excel (CSV)
            </button>
            <button
              type="button"
              onClick={imprimirReporte}
              className="bg-gray-900 hover:bg-gray-800 text-white font-bold py-1.5 px-3.5 rounded-lg text-xs flex items-center gap-1.5 shadow transition-colors cursor-pointer"
            >
              <span>🖨️</span> Imprimir / Guardar PDF
            </button>
          </div>
        </div>
      </div>

      {/* ======================================================================== */}
      {/* CABECERA EXCLUSIVA PARA IMPRESIÓN (MEMBRETE OFICIAL + EQUIPO + PERÍODO) */}
      {/* ======================================================================== */}
      <div className="hidden print:block space-y-3 mb-4 bg-white text-gray-900">
        <div className="flex items-center justify-between border-b-2 border-gray-800 pb-3 gap-4 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <img src="/logo.jpeg" alt="Bench Ingeniería" className="h-12 object-contain flex-shrink-0" />
            <div className="min-w-0">
              <h1 className="text-lg font-black uppercase tracking-wide text-gray-900 leading-tight">
                Ingeniería Bench S.A. de C.V.
              </h1>
              <p className="text-[11px] text-gray-600 font-semibold">
                Reporte Ejecutivo de Rendimiento y Consumo de Maquinaria
              </p>
            </div>
          </div>
          <div className="text-right text-[11px] flex-shrink-0">
            <p className="font-bold text-gray-700">Emitido: {new Date().toLocaleDateString('es-MX')}</p>
          </div>
        </div>

        {/* BLOQUE DESTACADO: 1. MÁQUINA(S) Y 2. PERÍODO DEL REPORTE */}
        <div className="grid grid-cols-2 gap-3 bg-gray-100 border border-gray-300 rounded-xl p-3">
          <div>
            <span className="block text-[10px] font-black uppercase tracking-wider text-gray-500">
              Equipo / Maquinaria
            </span>
            <p className="text-sm font-black text-gray-900 leading-snug mt-0.5">
              {maquinaSeleccionadaObj
                ? `Máquina ${maquinaSeleccionadaObj.numero} — ${maquinaSeleccionadaObj.marca} ${maquinaSeleccionadaObj.modelo}${maquinaSeleccionadaObj.anio ? ` (${maquinaSeleccionadaObj.anio})` : ''}`
                : `Todas las Máquinas (${kpis.maquinasActivas} con actividad de ${machines.length})`}
            </p>
            {maquinaSeleccionadaObj && (
              <p className="text-[10px] text-gray-600 mt-0.5">
                {maquinaSeleccionadaObj.type}
                {maquinaSeleccionadaObj.name ? ` • Serie/Alias: ${maquinaSeleccionadaObj.name}` : ''}
              </p>
            )}
          </div>
          <div className="border-l border-gray-300 pl-3">
            <span className="block text-[10px] font-black uppercase tracking-wider text-gray-500">
              Período del Reporte
            </span>
            <p className="text-sm font-black text-blue-900 leading-snug mt-0.5">
              Del {formatearFechaLarga(fechaDesde)} al {formatearFechaLarga(fechaHasta)}
            </p>
            {(ubicacionSeleccionadaObj || operadorSeleccionadoObj) && (
              <p className="text-[10px] text-gray-600 mt-0.5">
                {ubicacionSeleccionadaObj ? `Ubicación: ${ubicacionSeleccionadaObj.name}` : ''}
                {ubicacionSeleccionadaObj && operadorSeleccionadoObj ? ' • ' : ''}
                {operadorSeleccionadoObj ? `Operador: ${operadorSeleccionadoObj.name}` : ''}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* INDICADOR DE CARGA */}
      {loading && (
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-gray-200 text-center flex items-center justify-center gap-3 print:hidden">
          <div className="w-5 h-5 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
          <span className="text-xs font-bold text-gray-500">Cargando métricas y registros de la nube...</span>
        </div>
      )}

      {/* ======================================================================== */}
      {/* CONTENIDO PRINCIPAL: REPORTE DE CONTROL DE MAQUINARIA */}
      {/* ======================================================================== */}
      {activeReportModule === 'maquinaria' && (
        <div className="space-y-6">
          {/* BARRA DE FILTROS AVANZADOS (PANTALLA) */}
          <div className="bg-white p-4 sm:p-5 rounded-2xl shadow-sm border border-gray-200 space-y-4 print:hidden">
            {/* FILA 1: PRESETS DE TIEMPO Y AGRUPACIÓN */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-gray-100 pb-3">
              {/* PRESETS DE PERÍODO */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-bold text-gray-600 mr-1">Período:</span>
                {(
                  [
                    { id: 'hoy', label: 'Hoy' },
                    { id: 'semana', label: 'Esta Semana' },
                    { id: 'mes', label: 'Este Mes' },
                    { id: 'ultimos30', label: 'Últimos 30 días' },
                    { id: 'historico', label: 'Histórico Completo' },
                    { id: 'personalizado', label: 'Personalizado' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => aplicarPreset(p.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                      periodoPreset === p.id
                        ? 'bg-blue-600 text-white shadow'
                        : 'bg-gray-100 text-gray-700 hover:bg-gray-200'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>

              {/* TOGGLE AGRUPACIÓN: DÍA, SEMANA, MES */}
              <div className="flex items-center gap-1 bg-gray-900 p-1 rounded-xl text-white">
                <span className="text-[11px] font-bold px-2 text-gray-400">Ver por:</span>
                <button
                  type="button"
                  onClick={() => setAgrupacion('dia')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    agrupacion === 'dia'
                      ? 'bg-blue-600 text-white shadow'
                      : 'text-gray-300 hover:text-white'
                  }`}
                >
                  📅 Día
                </button>
                <button
                  type="button"
                  onClick={() => setAgrupacion('semana')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    agrupacion === 'semana'
                      ? 'bg-amber-600 text-white shadow'
                      : 'text-gray-300 hover:text-white'
                  }`}
                >
                  📆 Semana
                </button>
                <button
                  type="button"
                  onClick={() => setAgrupacion('mes')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                    agrupacion === 'mes'
                      ? 'bg-purple-600 text-white shadow'
                      : 'text-gray-300 hover:text-white'
                  }`}
                >
                  🗓️ Mes
                </button>
              </div>
            </div>

            {/* FILA 2: SELECTORES PRINCIPALES (MES, AÑO, MÁQUINA, UBICACIÓN, OPERADOR Y FECHAS) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 text-xs">
              {/* SELECTOR DIRECTO DE MES */}
              <div>
                <label className="block font-bold text-blue-800 mb-1">🗓️ Mes</label>
                <select
                  value={mesSeleccionado}
                  onChange={(e) => aplicarMesYAnio(e.target.value, anioSeleccionado)}
                  className="w-full p-2 border border-blue-300 rounded-lg bg-blue-50/70 text-blue-950 font-black focus:bg-white focus:ring-2 focus:ring-blue-500"
                >
                  <option value="all">📅 Todo el Año ({anioSeleccionado})</option>
                  <option value="1">Enero</option>
                  <option value="2">Febrero</option>
                  <option value="3">Marzo</option>
                  <option value="4">Abril</option>
                  <option value="5">Mayo</option>
                  <option value="6">Junio</option>
                  <option value="7">Julio</option>
                  <option value="8">Agosto</option>
                  <option value="9">Septiembre</option>
                  <option value="10">Octubre</option>
                  <option value="11">Noviembre</option>
                  <option value="12">Diciembre</option>
                </select>
              </div>

              {/* SELECTOR DE AÑO */}
              <div>
                <label className="block font-bold text-blue-800 mb-1">Año</label>
                <select
                  value={anioSeleccionado}
                  onChange={(e) => aplicarMesYAnio(mesSeleccionado, Number(e.target.value))}
                  className="w-full p-2 border border-blue-300 rounded-lg bg-blue-50/70 text-blue-950 font-black focus:bg-white focus:ring-2 focus:ring-blue-500"
                >
                  {[2024, 2025, 2026, 2027, 2028].map((a) => (
                    <option key={a} value={a}>
                      {a}
                    </option>
                  ))}
                </select>
              </div>

              {/* FILTRO MÁQUINA */}
              <div>
                <label className="block font-bold text-gray-700 mb-1">🚜 Máquina</label>
                <select
                  value={filtroMaquinaId}
                  onChange={(e) => setFiltroMaquinaId(e.target.value)}
                  className="w-full p-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-900 font-bold focus:bg-white focus:ring-2 focus:ring-blue-500"
                >
                  <option value="all">Todas las Máquinas ({machines.length})</option>
                  {machines.map((m) => (
                    <option key={m.id} value={m.id}>
                      Máquina {m.numero} - {m.marca} {m.modelo}
                    </option>
                  ))}
                </select>
              </div>

              {/* FILTRO UBICACIÓN / OBRA */}
              <div>
                <label className="block font-bold text-gray-700 mb-1">Ubicación / Obra</label>
                <select
                  value={filtroUbicacionId}
                  onChange={(e) => setFiltroUbicacionId(e.target.value)}
                  className="w-full p-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-900 font-medium focus:bg-white focus:ring-2 focus:ring-blue-500"
                >
                  <option value="all">📍 Todas las Ubicaciones ({locations.length})</option>
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name} {loc.city ? `(${loc.city})` : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* FILTRO OPERADOR */}
              <div>
                <label className="block font-bold text-gray-700 mb-1">Operador</label>
                <select
                  value={filtroOperadorId}
                  onChange={(e) => setFiltroOperadorId(e.target.value)}
                  className="w-full p-2 border border-gray-300 rounded-lg bg-gray-50 text-gray-900 font-medium focus:bg-white focus:ring-2 focus:ring-blue-500"
                >
                  <option value="all">👷 Todos los Operadores ({operators.length})</option>
                  {operators.map((op) => (
                    <option key={op.id} value={op.id}>
                      {op.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* RANGO DE FECHAS PERSONALIZADO */}
              <div className="grid grid-cols-2 gap-1.5">
                <div>
                  <label className="block font-bold text-gray-500 mb-1 text-[10px]">Desde</label>
                  <input
                    type="date"
                    value={fechaDesde}
                    onChange={(e) => {
                      setFechaDesde(e.target.value);
                      setPeriodoPreset('personalizado');
                    }}
                    className="w-full p-1.5 border border-gray-300 rounded-lg bg-gray-50 text-gray-900 font-medium text-[11px] focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block font-bold text-gray-500 mb-1 text-[10px]">Hasta</label>
                  <input
                    type="date"
                    value={fechaHasta}
                    onChange={(e) => {
                      setFechaHasta(e.target.value);
                      setPeriodoPreset('personalizado');
                    }}
                    className="w-full p-1.5 border border-gray-300 rounded-lg bg-gray-50 text-gray-900 font-medium text-[11px] focus:bg-white focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* ==================================================================== */}
          {/* TARJETAS EJECUTIVAS DE KPIS GLOBALES (2x2 PERFECTO EN PDF) */}
          {/* ==================================================================== */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 print:grid-cols-2 gap-3">
            {/* HORAS TRABAJADAS TOTALES */}
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-200">
              <div className="flex items-center justify-between text-gray-500 text-xs font-bold mb-1">
                <span>TOTAL HORAS TRABAJADAS</span>
                <span className="text-base">⚡</span>
              </div>
              <div className="text-2xl font-black text-blue-600 font-mono">
                {kpis.totalHoras.toFixed(1)}{' '}
                <span className="text-xs font-semibold text-gray-500">hrs</span>
              </div>
              <p className="text-[11px] text-gray-400 mt-1">
                En {kpis.totalVales} jornadas auditadas
              </p>
            </div>

            {/* HORAS EXTRAS A COBRAR */}
            <div className="bg-amber-50/70 p-4 rounded-2xl shadow-sm border border-amber-200">
              <div className="flex items-center justify-between text-amber-800 text-xs font-bold mb-1">
                <span>HORAS EXTRAS (COBRO)</span>
                <span className="text-base">⭐</span>
              </div>
              <div className="text-2xl font-black text-amber-600 font-mono">
                {kpis.totalExtras.toFixed(1)}{' '}
                <span className="text-xs font-semibold text-amber-700">hrs</span>
              </div>
              <p className="text-[11px] text-amber-700/80 mt-1 font-medium">
                Extraordinarias a facturar
              </p>
            </div>

            {/* COMBUSTIBLE TOTAL CONSUMIDO */}
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-200">
              <div className="flex items-center justify-between text-gray-500 text-xs font-bold mb-1">
                <span>CONSUMO TOTAL DIESEL</span>
                <span className="text-base">⛽</span>
              </div>
              <div className="text-2xl font-black text-emerald-600 font-mono">
                {kpis.totalCombustible.toFixed(1)}{' '}
                <span className="text-xs font-semibold text-gray-500">Litros</span>
              </div>
              <p className="text-[11px] text-gray-400 mt-1">
                Cargados en obra
              </p>
            </div>

            {/* RENDIMIENTO GLOBAL PROMEDIO */}
            <div className="bg-purple-50/70 p-4 rounded-2xl shadow-sm border border-purple-200">
              <div className="flex items-center justify-between text-purple-800 text-xs font-bold mb-1">
                <span>RENDIMIENTO GLOBAL</span>
                <span className="text-base">📈</span>
              </div>
              <div className="text-2xl font-black text-purple-700 font-mono">
                {kpis.rendimiento.toFixed(2)}{' '}
                <span className="text-xs font-semibold text-purple-600">L / h</span>
              </div>
              <p className="text-[11px] text-purple-700/80 mt-1 font-medium">
                {kpis.totalHoras > 0 ? `${kpis.totalCombustible.toFixed(1)} L ÷ ${kpis.totalHoras.toFixed(1)} hrs` : 'Sin horas registradas'}
              </p>
            </div>

            {/* MÁQUINAS EN OPERACIÓN (SOLO PANTALLA PARA MANTENER 2x2 LIMPIO EN PDF) */}
            <div className="bg-white p-4 rounded-2xl shadow-sm border border-gray-200 print:hidden">
              <div className="flex items-center justify-between text-gray-500 text-xs font-bold mb-1">
                <span>MÁQUINAS ACTIVAS</span>
                <span className="text-base">🚜</span>
              </div>
              <div className="text-2xl font-black text-gray-900 font-mono">
                {kpis.maquinasActivas}{' '}
                <span className="text-xs font-semibold text-gray-500">de {machines.length}</span>
              </div>
              <p className="text-[11px] text-gray-400 mt-1">
                Con actividad en el período
              </p>
            </div>
          </div>

          {/* ==================================================================== */}
          {/* TABLA COMPARATIVA: CONSUMO Y RENDIMIENTO POR MÁQUINA (SOLO PANTALLA) */}
          {/* ==================================================================== */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden print:hidden">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-extrabold text-base text-gray-900 flex items-center gap-2">
                  <span>🚜</span> Consumo y Rendimiento por Máquina
                </h3>
                <p className="text-xs text-gray-500">
                  Desglose de horas trabajadas, combustible cargado y eficiencia (Litros/Hora) de cada equipo.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-700 bg-gray-100 hover:bg-gray-200 px-3 py-1.5 rounded-lg cursor-pointer transition-colors">
                  <input
                    type="checkbox"
                    checked={soloMaquinasActivas}
                    onChange={(e) => setSoloMaquinasActivas(e.target.checked)}
                    className="rounded text-blue-600 focus:ring-blue-500"
                  />
                  <span>Solo máquinas con actividad</span>
                </label>
                {maquinaSeleccionadaObj && (
                  <button
                    type="button"
                    onClick={() => setFiltroMaquinaId('all')}
                    className="bg-blue-100 hover:bg-blue-200 text-blue-800 text-xs font-bold px-3 py-1.5 rounded-full border border-blue-200 cursor-pointer"
                    title="Clic para volver a ver todas las máquinas"
                  >
                    Filtro: Máquina {maquinaSeleccionadaObj.numero} ({maquinaSeleccionadaObj.marca} {maquinaSeleccionadaObj.modelo}) ✕
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-gray-50 text-gray-600 font-bold uppercase tracking-wider text-[11px] border-b border-gray-200">
                  <tr>
                    <th className="p-3.5">Máquina</th>
                    <th className="p-3.5">Tipo / Clasificación</th>
                    <th className="p-3.5">Alias / Serie</th>
                    <th className="p-3.5 text-right text-blue-700">Horas Totales</th>
                    <th className="p-3.5 text-right text-amber-700">Horas Extras</th>
                    <th className="p-3.5 text-right text-emerald-700">Combustible (L)</th>
                    <th className="p-3.5 text-right text-purple-700 font-black">Rendimiento (L/h)</th>
                    <th className="p-3.5 text-center">% Consumo</th>
                    <th className="p-3.5 text-center">Jornadas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {resumenPorMaquina.filter((it) => !soloMaquinasActivas || it.horas > 0 || it.combustible > 0 || it.vales > 0).length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-8 text-center text-gray-400 italic">
                        No hay máquinas con actividad para los filtros seleccionados.
                      </td>
                    </tr>
                  ) : (
                    resumenPorMaquina
                      .filter((it) => !soloMaquinasActivas || it.horas > 0 || it.combustible > 0 || it.vales > 0)
                      .map((item) => {
                      const m = item.machine;
                      return (
                        <tr
                          key={m.id}
                          onClick={() => setFiltroMaquinaId(filtroMaquinaId === m.id ? 'all' : m.id)}
                          className="hover:bg-blue-50/50 transition-colors cursor-pointer"
                          title="Haz clic para filtrar solo esta máquina (o volver a ver todas)"
                        >
                          <td className="p-3.5 font-bold text-gray-900 flex items-center gap-2">
                            <span className="bg-gray-900 text-white w-6 h-6 rounded-md flex items-center justify-center font-black text-[11px]">
                              {m.numero || '#'}
                            </span>
                            <span>{m.marca} {m.modelo}</span>
                            {m.anio > 0 && <span className="text-gray-400 font-normal">({m.anio})</span>}
                          </td>
                          <td className="p-3.5 text-gray-600">
                            <span className="bg-gray-100 px-2 py-0.5 rounded text-[10px] font-semibold text-gray-700">
                              {m.type || 'Maquinaria'}
                            </span>
                          </td>
                          <td className="p-3.5 font-mono text-gray-600 font-medium">
                            {m.name || '-'}
                          </td>
                          <td className="p-3.5 text-right font-black text-blue-700 font-mono text-sm">
                            {item.horas.toFixed(1)} hrs
                          </td>
                          <td className="p-3.5 text-right font-black text-amber-700 font-mono">
                            {item.extras > 0 ? `${item.extras.toFixed(1)} hrs` : '-'}
                          </td>
                          <td className="p-3.5 text-right font-black text-emerald-700 font-mono text-sm">
                            {item.combustible.toFixed(1)} L
                          </td>
                          <td className="p-3.5 text-right font-black text-purple-700 font-mono text-sm">
                            {item.rendimiento > 0 ? `${item.rendimiento.toFixed(2)} L/h` : '0.00 L/h'}
                          </td>
                          <td className="p-3.5 text-center">
                            <div className="flex items-center justify-center gap-2">
                              <div className="w-16 bg-gray-200 rounded-full h-2 overflow-hidden">
                                <div
                                  className="bg-emerald-500 h-2 rounded-full"
                                  style={{ width: `${Math.min(100, item.pctCombustible)}%` }}
                                />
                              </div>
                              <span className="text-[11px] font-mono text-gray-600 w-10 text-right">
                                {item.pctCombustible.toFixed(1)}%
                              </span>
                            </div>
                          </td>
                          <td className="p-3.5 text-center font-bold text-gray-700 font-mono">
                            {item.vales}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
                {/* FILA DE TOTALES */}
                <tfoot className="bg-gray-100/80 font-black text-xs text-gray-900 border-t-2 border-gray-300">
                  <tr>
                    <td className="p-3.5 uppercase" colSpan={3}>
                      TOTALES GENERALES ({machines.length} Máquinas)
                    </td>
                    <td className="p-3.5 text-right text-blue-800 font-mono text-sm">
                      {kpis.totalHoras.toFixed(1)} hrs
                    </td>
                    <td className="p-3.5 text-right text-amber-800 font-mono">
                      {kpis.totalExtras.toFixed(1)} hrs
                    </td>
                    <td className="p-3.5 text-right text-emerald-800 font-mono text-sm">
                      {kpis.totalCombustible.toFixed(1)} L
                    </td>
                    <td className="p-3.5 text-right text-purple-800 font-mono text-sm">
                      {kpis.rendimiento.toFixed(2)} L/h
                    </td>
                    <td className="p-3.5 text-center font-mono">100%</td>
                    <td className="p-3.5 text-center font-mono">{kpis.totalVales}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* ==================================================================== */}
          {/* TABLA PRINCIPAL AGRUPADA: POR DÍA, POR SEMANA O POR MES (SOLO PANTALLA) */}
          {/* ==================================================================== */}
          <div className="bg-white rounded-2xl shadow-sm border border-gray-200 overflow-hidden print:hidden">
            <div className="p-4 sm:p-5 border-b border-gray-100 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="font-extrabold text-base text-gray-900 flex items-center gap-2">
                  <span>📅</span> Consumo y Horas Agrupadas ({agrupacion === 'dia' ? 'Por Día' : agrupacion === 'semana' ? 'Por Semana' : 'Por Mes'})
                </h3>
                <p className="text-xs text-gray-500">
                  Agrupación cronológica del consumo total de diesel, horas laboradas y rendimiento en el tiempo.
                </p>
              </div>

              <div className="flex items-center gap-2 text-xs font-bold text-gray-600">
                <span>Período:</span>
                <span className="bg-gray-100 text-gray-800 px-3 py-1 rounded-lg border border-gray-200 font-mono">
                  {fechaDesde} al {fechaHasta}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs whitespace-nowrap">
                <thead className="bg-gray-50 text-gray-600 font-bold uppercase tracking-wider text-[11px] border-b border-gray-200">
                  <tr>
                    <th className="p-3.5">
                      {agrupacion === 'dia' && 'Fecha'}
                      {agrupacion === 'semana' && 'Semana Calendario'}
                      {agrupacion === 'mes' && 'Mes / Año'}
                    </th>
                    <th className="p-3.5 text-center">Máquinas en Operación</th>
                    <th className="p-3.5 text-right text-blue-700">Horas Trabajadas</th>
                    <th className="p-3.5 text-right text-amber-700">Horas Extras</th>
                    <th className="p-3.5 text-right text-emerald-700">Combustible Cargado</th>
                    <th className="p-3.5 text-right text-purple-700 font-black">Rendimiento (L/h)</th>
                    <th className="p-3.5 text-center">No. de Vales</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {datosAgrupados.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-12 text-center text-gray-400 italic">
                        No se encontraron registros de maquinaria para los filtros y fechas seleccionadas.
                      </td>
                    </tr>
                  ) : (
                    datosAgrupados.map((item) => (
                      <tr key={item.clave} className="hover:bg-gray-50/80 transition-colors">
                        <td className="p-3.5 font-bold text-gray-900 font-mono text-sm">
                          {item.label}
                        </td>
                        <td className="p-3.5 text-center">
                          <span className="bg-gray-100 text-gray-800 font-bold px-2.5 py-0.5 rounded-full text-xs">
                            {item.totalMaquinas} {item.totalMaquinas === 1 ? 'máquina' : 'máquinas'}
                          </span>
                        </td>
                        <td className="p-3.5 text-right font-black text-blue-700 font-mono text-sm">
                          {item.horas.toFixed(1)} hrs
                        </td>
                        <td className="p-3.5 text-right font-black text-amber-700 font-mono">
                          {item.extras > 0 ? `${item.extras.toFixed(1)} hrs` : '-'}
                        </td>
                        <td className="p-3.5 text-right font-black text-emerald-700 font-mono text-sm">
                          {item.combustible.toFixed(1)} Litros
                        </td>
                        <td className="p-3.5 text-right font-black text-purple-700 font-mono text-sm">
                          {item.rendimiento > 0 ? `${item.rendimiento.toFixed(2)} L/h` : '0.00 L/h'}
                        </td>
                        <td className="p-3.5 text-center font-bold text-gray-700 font-mono">
                          {item.vales} vales
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
                {/* TOTALES AL PIE */}
                <tfoot className="bg-gray-100/90 font-black text-xs text-gray-900 border-t-2 border-gray-300">
                  <tr>
                    <td className="p-3.5 uppercase">
                      TOTAL DEL PERÍODO ({datosAgrupados.length} {agrupacion === 'dia' ? 'días' : agrupacion === 'semana' ? 'semanas' : 'meses'})
                    </td>
                    <td className="p-3.5 text-center font-mono">
                      {kpis.maquinasActivas} activas
                    </td>
                    <td className="p-3.5 text-right text-blue-800 font-mono text-sm">
                      {kpis.totalHoras.toFixed(1)} hrs
                    </td>
                    <td className="p-3.5 text-right text-amber-800 font-mono">
                      {kpis.totalExtras.toFixed(1)} hrs
                    </td>
                    <td className="p-3.5 text-right text-emerald-800 font-mono text-sm">
                      {kpis.totalCombustible.toFixed(1)} L
                    </td>
                    <td className="p-3.5 text-right text-purple-800 font-mono text-sm">
                      {kpis.rendimiento.toFixed(2)} L/h
                    </td>
                    <td className="p-3.5 text-center font-mono">
                      {kpis.totalVales} vales
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>

          {/* ==================================================================== */}
          {/* RESUMEN MENSUAL OPTIMIZADO PARA IMPRESIÓN PDF (100% SIN RECORTES)    */}
          {/* ==================================================================== */}
          <div className="hidden print:block space-y-4">
            <div className="bg-white rounded-xl border border-gray-300 overflow-hidden">
              <div className="px-4 py-2.5 bg-gray-900 text-white flex items-center justify-between">
                <h3 className="font-black text-xs uppercase tracking-wider">
                  Resumen Mensual de Consumo, Rendimiento y Horas Trabajadas
                </h3>
                <span className="text-[10px] font-semibold text-gray-300">
                  {resumenMensualPDF.length} {resumenMensualPDF.length === 1 ? 'mes' : 'meses'}
                </span>
              </div>
              <table className="w-full text-left text-[11px] border-collapse">
                <thead className="bg-gray-100 text-gray-700 font-bold uppercase text-[10px] border-b border-gray-300">
                  <tr>
                    <th className="p-2.5">Mes / Año</th>
                    {maquinaSeleccionadaObj && (
                      <>
                        <th className="p-2.5 text-right text-gray-800">Horómetro Inicial</th>
                        <th className="p-2.5 text-right text-gray-800">Horómetro Final</th>
                      </>
                    )}
                    <th className="p-2.5 text-right text-blue-800">Horas Trabajadas</th>
                    <th className="p-2.5 text-right text-amber-800">Horas Extras</th>
                    <th className="p-2.5 text-right text-emerald-800">Combustible (L)</th>
                    <th className="p-2.5 text-right text-purple-800">Rendimiento (L/h)</th>
                    <th className="p-2.5 text-center">Jornadas</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {resumenMensualPDF.length === 0 ? (
                    <tr>
                      <td colSpan={maquinaSeleccionadaObj ? 8 : 6} className="p-6 text-center text-gray-400 italic">
                        Sin registros en el período seleccionado.
                      </td>
                    </tr>
                  ) : (
                    resumenMensualPDF.map((item) => (
                      <tr key={`pdf-mes-${item.clave}`}>
                        <td className="p-2.5 font-bold text-gray-900">{item.label}</td>
                        {maquinaSeleccionadaObj && (
                          <>
                            <td className="p-2 text-right">
                              <div className="font-mono font-bold text-gray-900">
                                {item.horometroInicial > 0 ? item.horometroInicial.toFixed(1) : '-'}
                              </div>
                              {item.valeInicial && (
                                <div className="text-[9px] font-semibold text-gray-500">
                                  Vale: {item.valeInicial}
                                </div>
                              )}
                            </td>
                            <td className="p-2 text-right">
                              <div className="font-mono font-bold text-gray-900">
                                {item.horometroFinal > 0 ? item.horometroFinal.toFixed(1) : '-'}
                              </div>
                              {item.valeFinal && (
                                <div className="text-[9px] font-semibold text-gray-500">
                                  Vale: {item.valeFinal}
                                </div>
                              )}
                            </td>
                          </>
                        )}
                        <td className="p-2.5 text-right font-mono font-bold text-blue-800">
                          {item.horas.toFixed(1)} hrs
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold text-amber-800">
                          {item.extras > 0 ? `${item.extras.toFixed(1)} hrs` : '-'}
                        </td>
                        <td className="p-2.5 text-right font-mono font-bold text-emerald-800">
                          {item.combustible.toFixed(1)} L
                        </td>
                        <td className="p-2.5 text-right font-mono font-black text-purple-800">
                          {item.rendimiento > 0 ? `${item.rendimiento.toFixed(2)} L/h` : '0.00 L/h'}
                        </td>
                        <td className="p-2.5 text-center font-mono text-gray-700">{item.vales}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                <tfoot className="bg-gray-100 font-black text-[11px] text-gray-900 border-t-2 border-gray-400">
                  <tr>
                    <td className="p-2.5 uppercase">TOTAL DEL PERÍODO</td>
                    {maquinaSeleccionadaObj && (
                      <>
                        <td className="p-2 text-right">
                          <div className="font-mono text-gray-900">
                            {resumenMensualPDF[0]?.horometroInicial
                              ? resumenMensualPDF[0].horometroInicial.toFixed(1)
                              : '-'}
                          </div>
                          {resumenMensualPDF[0]?.valeInicial && (
                            <div className="text-[9px] font-semibold text-gray-500">
                              Vale: {resumenMensualPDF[0].valeInicial}
                            </div>
                          )}
                        </td>
                        <td className="p-2 text-right">
                          <div className="font-mono text-gray-900">
                            {resumenMensualPDF[resumenMensualPDF.length - 1]?.horometroFinal
                              ? resumenMensualPDF[resumenMensualPDF.length - 1].horometroFinal.toFixed(1)
                              : '-'}
                          </div>
                          {resumenMensualPDF[resumenMensualPDF.length - 1]?.valeFinal && (
                            <div className="text-[9px] font-semibold text-gray-500">
                              Vale: {resumenMensualPDF[resumenMensualPDF.length - 1].valeFinal}
                            </div>
                          )}
                        </td>
                      </>
                    )}
                    <td className="p-2.5 text-right font-mono text-blue-900">{kpis.totalHoras.toFixed(1)} hrs</td>
                    <td className="p-2.5 text-right font-mono text-amber-900">{kpis.totalExtras.toFixed(1)} hrs</td>
                    <td className="p-2.5 text-right font-mono text-emerald-900">{kpis.totalCombustible.toFixed(1)} L</td>
                    <td className="p-2.5 text-right font-mono text-purple-900">{kpis.rendimiento.toFixed(2)} L/h</td>
                    <td className="p-2.5 text-center font-mono">{kpis.totalVales}</td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Si el reporte incluye TODAS las máquinas, agregar también desglose compacto por máquina */}
            {filtroMaquinaId === 'all' && (
              <div className="bg-white rounded-xl border border-gray-300 overflow-hidden">
                <div className="px-4 py-2 bg-gray-800 text-white">
                  <h3 className="font-black text-xs uppercase tracking-wider">
                    Desglose por Máquina en el Período
                  </h3>
                </div>
                <table className="w-full text-left text-[11px] border-collapse">
                  <thead className="bg-gray-100 text-gray-700 font-bold uppercase text-[10px] border-b border-gray-300">
                    <tr>
                      <th className="p-2">Máquina</th>
                      <th className="p-2 text-right text-blue-800">Horas</th>
                      <th className="p-2 text-right text-amber-800">Extras</th>
                      <th className="p-2 text-right text-emerald-800">Combustible</th>
                      <th className="p-2 text-right text-purple-800">Rendimiento</th>
                      <th className="p-2 text-center">Jornadas</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {resumenPorMaquina
                      .filter((it) => !soloMaquinasActivas || it.horas > 0 || it.combustible > 0 || it.vales > 0)
                      .map((item) => (
                        <tr key={`pdf-mach-${item.machine.id}`}>
                          <td className="p-2 font-bold text-gray-900">
                            #{item.machine.numero} {item.machine.marca} {item.machine.modelo}
                          </td>
                          <td className="p-2 text-right font-mono font-bold text-blue-800">
                            {item.horas.toFixed(1)} hrs
                          </td>
                          <td className="p-2 text-right font-mono text-amber-800">
                            {item.extras > 0 ? `${item.extras.toFixed(1)} hrs` : '-'}
                          </td>
                          <td className="p-2 text-right font-mono font-bold text-emerald-800">
                            {item.combustible.toFixed(1)} L
                          </td>
                          <td className="p-2 text-right font-mono font-black text-purple-800">
                            {item.rendimiento > 0 ? `${item.rendimiento.toFixed(2)} L/h` : '0.00 L/h'}
                          </td>
                          <td className="p-2 text-center font-mono text-gray-700">{item.vales}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* PIE DE FIRMAS PARA IMPRESIÓN */}
          <div className="hidden print:block pt-12 mt-8 border-t border-gray-400">
            <div className="grid grid-cols-3 gap-8 text-center text-xs">
              <div>
                <div className="border-t border-gray-800 pt-2 font-bold text-gray-900">
                  Supervisor de Maquinaria
                </div>
                <p className="text-[10px] text-gray-500">Control de Horómetros y Vales</p>
              </div>
              <div>
                <div className="border-t border-gray-800 pt-2 font-bold text-gray-900">
                  Residente de Obra
                </div>
                <p className="text-[10px] text-gray-500">Validación de Trabajos y Frentes</p>
              </div>
              <div>
                <div className="border-t border-gray-800 pt-2 font-bold text-gray-900">
                  Dirección General / Administración
                </div>
                <p className="text-[10px] text-gray-500">Ingeniería Bench S.A. de C.V.</p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ======================================================================== */}
      {/* VISTAS FUTURAS: OBRAS, PRESUPUESTOS, ALMACÉN (PROXIMAMENTE) */}
      {/* ======================================================================== */}
      {activeReportModule !== 'maquinaria' && (
        <div className="bg-white p-12 rounded-2xl shadow-sm border border-gray-200 text-center space-y-4">
          <div className="w-16 h-16 rounded-full bg-blue-50 text-blue-600 flex items-center justify-center text-3xl mx-auto font-black">
            📊
          </div>
          <h3 className="text-xl font-bold text-gray-900">
            Reporte de {activeReportModule === 'obras' ? 'Obras y Contratos' : activeReportModule === 'presupuestos' ? 'Presupuestos' : 'Almacén e Inventario'}
          </h3>
          <p className="text-xs text-gray-500 max-w-md mx-auto leading-relaxed">
            Este submódulo de reportes se integrará a continuación. Actualmente puedes consultar todas las analíticas, consumos y rendimientos completos en la pestaña de <strong>Maquinaria</strong>.
          </p>
          <button
            type="button"
            onClick={() => setActiveReportModule('maquinaria')}
            className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-5 rounded-xl text-xs transition-colors shadow"
          >
            Ver Reportes de Maquinaria
          </button>
        </div>
      )}
    </div>
  );
};

export default Reportes;
