import { useState, useEffect, useMemo, Fragment } from 'react';
import { collection, doc, setDoc, updateDoc, deleteDoc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { useErpData } from '../context/ErpDataContext';
import { calcularFinanzasPartidaUtil } from '../utils/pricing';
import { getErrorMessage } from '../utils/errors';
import type {
  Obra,
  Presupuesto,
  PartidaContratoObra,
  ElementoObra,
  PrecioFactura,
} from '../types';

export default function Obras() {
  // ESTADOS COMPARTIDOS DESDE CONTEXTO ERP
  const { obras, modelos, materiales, cargandoObras: cargando, errorDatos } = useErpData();
  const [presupuestos, setPresupuestos] = useState<Presupuesto[]>([]);
  const [errorRed, setErrorRed] = useState<string | null>(null);
  const [exitoMsg, setExitoMsg] = useState<string | null>(null);
  const [guardandoObra, setGuardandoObra] = useState(false);
  const [guardandoCatalogo, setGuardandoCatalogo] = useState(false);

  const [obraActiva, setObraActiva] = useState<Obra | null>(null);

  // Formulario para Crear / Editar Obra
  const [formData, setFormData] = useState({
    nombre: '',
    cliente: '',
    descripcion: '',
    ubicacion: '',
    contrato: '',
    montoSubtotal: '',
    fechaInicio: '',
    fechaFin: '',
    residente: '',
  });

  const [modalEditarObra, setModalEditarObra] = useState(false);
  const [editandoObraId, setEditandoObraId] = useState<string | null>(null);

  // Formulario para Agregar / Editar Concepto del Catálogo Autorizado
  const [editandoPartidaId, setEditandoPartidaId] = useState<string | null>(null);
  const [formPartida, setFormPartida] = useState({
    nombrePartida: '',
    lote: '',
    codigo: '',
    modeloId: '',
    descripcion: '',
    unidad: 'PZA',
    cantidad: '1',
    precioUnitarioAutorizado: '',
  });

  // Selector para importar desde presupuesto
  const [presupuestoImportarId, setPresupuestoImportarId] = useState('');
  const [partidasRegistradasLocal, setPartidasRegistradasLocal] = useState<string[]>([]);
  const [inputNuevaPartida, setInputNuevaPartida] = useState('');
  const [imprimiendoCliente, setImprimiendoCliente] = useState(false);
  const [imagenLightbox, setImagenLightbox] = useState<{ src: string; titulo: string } | null>(null);

  useEffect(() => {
    if (errorDatos) setErrorRed(errorDatos);
  }, [errorDatos]);

  // Escucha de presupuestos para importación al contrato
  useEffect(() => {
    const desuscribirPresupuestos = onSnapshot(
      collection(db, 'presupuestos'),
      (snapshot) => {
        const presupuestosData = snapshot.docs.map((d) => ({ ...d.data(), id: d.id } as Presupuesto));
        setPresupuestos(presupuestosData);
      },
      (err) => {
        console.error('Error escuchando presupuestos en Obras:', err);
      }
    );
    return () => desuscribirPresupuestos();
  }, []);

  // Mantener sincronizada la obra activa
  useEffect(() => {
    if (obraActiva) {
      const actualizada = obras.find((o) => o.id === obraActiva.id);
      if (actualizada) {
        setObraActiva(actualizada);
      } else if (!cargando) {
        setObraActiva(null);
      }
    }
  }, [obras, cargando]);

  useEffect(() => {
    if (imprimiendoCliente) {
      window.print();
      const timer = setTimeout(() => setImprimiendoCliente(false), 500);
      return () => clearTimeout(timer);
    }
  }, [imprimiendoCliente]);

  const mostrarExito = (msg: string) => {
    setExitoMsg(msg);
    setTimeout(() => setExitoMsg(null), 4500);
  };

  const manejarCambioForm = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  // ============================================================================
  // SINCRONIZACIÓN AUTOMÁTICA: catalogoAutorizado -> elementos[] & preciosFactura[]
  // Incluye todos los conceptos del Catálogo Autorizado (con o sin modelo vinculado)
  // Mantiene intactos los avances de taller (DestajosTaller) y suministros (Inventario)
  // ============================================================================
  const sincronizarElementosDesdeCatalogo = (
    catalogo: PartidaContratoObra[],
    elementosActuales: ElementoObra[],
    preciosActuales: PrecioFactura[]
  ): { elementos: ElementoObra[]; preciosFactura: PrecioFactura[] } => {
    const partidasValidas = catalogo.filter((p) => (Number(p.cantidad) || 0) > 0);
    const elementosResult: ElementoObra[] = [];
    const usados = new Set<string>();

    // 1. Para cada concepto del Catálogo Autorizado, enlazar con su elemento existente o crear uno nuevo
    partidasValidas.forEach((p, idx) => {
      let match = (elementosActuales || []).find(
        (el) => !usados.has(el.id) && el.partidaContratoId === p.id
      );
      if (!match && p.modeloId) {
        match = (elementosActuales || []).find(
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
          id: `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          partidaContratoId: p.id,
          modeloId: p.modeloId || '',
          codigo: p.codigo || '',
          descripcion: p.descripcion || '',
          cantidad: Number(p.cantidad) || 0,
          ...(mod?.receta ? { recetaFabricacion: mod.receta.map((r) => ({ ...r })) } : {}),
        });
      }
    });

    // 2. Conservar elementos legados que ya tengan avances físicos o pagos registrados en taller
    (elementosActuales || []).forEach((el) => {
      if (usados.has(el.id)) return;
      const tieneAvances =
        (el.cantFabricacion || 0) > 0 ||
        (el.cantTerminados || 0) > 0 ||
        (el.cantEnPintura || 0) > 0 ||
        (el.cantPorInstalar || 0) > 0 ||
        (el.cantInstalados || 0) > 0 ||
        (el.cantPagados || 0) > 0 ||
        (el.movimientos && el.movimientos.length > 0);
      if (tieneAvances) {
        elementosResult.push(el);
      }
    });

    // 3. Asegurar que los materiales de las recetas existan en preciosFactura[]
    const preciosResult: PrecioFactura[] = [...(preciosActuales || [])];
    elementosResult.forEach((el) => {
      const mod = el.modeloId ? modelos.find((m) => m.id === el.modeloId) : undefined;
      const receta = Array.isArray(el.recetaFabricacion) ? el.recetaFabricacion : (mod?.receta || []);
      receta.forEach((req) => {
        if (!preciosResult.some((pf) => pf.materialId === req.materialId)) {
          preciosResult.push({ materialId: req.materialId, costoRealPorMetro: 0 });
        }
      });
    });

    return { elementos: elementosResult, preciosFactura: preciosResult };
  };

  // Persistir catálogo autorizado + sincronización de elementos en una sola llamada atómica
  const persistirCatalogoAutorizado = async (
    obra: Obra,
    nuevoCatalogo: PartidaContratoObra[],
    mensajeOk: string
  ) => {
    setGuardandoCatalogo(true);
    setErrorRed(null);
    try {
      const { elementos, preciosFactura } = sincronizarElementosDesdeCatalogo(
        nuevoCatalogo,
        obra.elementos || [],
        obra.preciosFactura || []
      );
      const montoContractual = nuevoCatalogo.reduce((acc, item) => acc + (item.importe || 0), 0);

      await updateDoc(doc(db, 'obras', obra.id), {
        catalogoAutorizado: nuevoCatalogo,
        elementos,
        preciosFactura,
        ...(nuevoCatalogo.length > 0 ? { montoSubtotal: Number(montoContractual.toFixed(2)) } : {}),
      });
      mostrarExito(mensajeOk);
    } catch (err: unknown) {
      console.error('Error al actualizar catálogo autorizado de obra:', err);
      setErrorRed(getErrorMessage(err, 'No se pudo guardar el catálogo autorizado en la nube.'));
    } finally {
      setGuardandoCatalogo(false);
    }
  };

  // CREAR NUEVO CONTRATO / OBRA
  const crearObra = async (e: React.FormEvent) => {
    e.preventDefault();
    if (guardandoObra) return;
    setGuardandoObra(true);
    setErrorRed(null);
    const nuevaObra: Obra = {
      id: Date.now().toString(),
      ...formData,
      montoSubtotal: Number(formData.montoSubtotal) || 0,
      estatus: 'Activa',
      elementos: [],
      preciosFactura: [],
      compras: [],
      catalogoAutorizado: [],
    };

    try {
      await setDoc(doc(db, 'obras', nuevaObra.id), nuevaObra);
      setFormData({
        nombre: '',
        cliente: '',
        descripcion: '',
        ubicacion: '',
        contrato: '',
        montoSubtotal: '',
        fechaInicio: '',
        fechaFin: '',
        residente: '',
      });
      mostrarExito('Obra registrada exitosamente.');
    } catch (err: unknown) {
      console.error('Error al registrar obra en la nube:', err);
      setErrorRed(getErrorMessage(err, 'Error al registrar obra.'));
    } finally {
      setGuardandoObra(false);
    }
  };

  // ABRIR EDICIÓN DE OBRA
  const abrirEdicionObra = (obra: Obra) => {
    setEditandoObraId(obra.id);
    setFormData({
      nombre: obra.nombre || '',
      cliente: obra.cliente || '',
      descripcion: obra.descripcion || '',
      ubicacion: obra.ubicacion || '',
      contrato: obra.contrato || '',
      montoSubtotal: (obra.montoSubtotal || 0).toString(),
      fechaInicio: obra.fechaInicio || '',
      fechaFin: obra.fechaFin || '',
      residente: obra.residente || '',
    });
    setModalEditarObra(true);
  };

  // GUARDAR EDICIÓN DE OBRA
  const guardarEdicionObra = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editandoObraId) return;
    setErrorRed(null);

    try {
      await updateDoc(doc(db, 'obras', editandoObraId), {
        nombre: formData.nombre.trim(),
        cliente: formData.cliente.trim(),
        descripcion: formData.descripcion.trim(),
        ubicacion: formData.ubicacion.trim(),
        contrato: formData.contrato.trim(),
        montoSubtotal: Number(formData.montoSubtotal) || 0,
        fechaInicio: formData.fechaInicio,
        fechaFin: formData.fechaFin,
        residente: formData.residente.trim(),
      });

      setModalEditarObra(false);
      setEditandoObraId(null);
      setFormData({
        nombre: '',
        cliente: '',
        descripcion: '',
        ubicacion: '',
        contrato: '',
        montoSubtotal: '',
        fechaInicio: '',
        fechaFin: '',
        residente: '',
      });
      mostrarExito('Datos generales de la obra actualizados.');
    } catch (err: unknown) {
      console.error('Error al editar obra:', err);
      setErrorRed(getErrorMessage(err, 'Error al guardar cambios de la obra.'));
    }
  };

  // ELIMINAR OBRA
  const eliminarObra = async (id: string, nombre: string) => {
    if (confirm(`¿Estás seguro de que deseas eliminar permanentemente la obra "${nombre}"?`)) {
      setErrorRed(null);
      try {
        await deleteDoc(doc(db, 'obras', id));
        if (obraActiva?.id === id) setObraActiva(null);
        mostrarExito('Obra eliminada del sistema.');
      } catch (err: unknown) {
        console.error('Error al eliminar obra:', err);
        setErrorRed(getErrorMessage(err, 'No se pudo eliminar la obra.'));
      }
    }
  };

  // Limpiar partidas locales temporales al cambiar de obra activa
  useEffect(() => {
    setPartidasRegistradasLocal([]);
    setInputNuevaPartida('');
  }, [obraActiva?.id]);

  // Lista unificada de partidas creadas o presentes en el Catálogo Autorizado de la obra activa
  const partidasDisponiblesCatalogo = Array.from(
    new Set([
      ...(obraActiva?.catalogoAutorizado || [])
        .map((p) => (p.nombrePartida || '').trim().toUpperCase())
        .filter(Boolean),
      ...partidasRegistradasLocal,
    ])
  );

  const agregarNuevaPartidaCatalogo = () => {
    const limpia = inputNuevaPartida.trim().toUpperCase();
    if (!limpia) return;
    if (!partidasDisponiblesCatalogo.includes(limpia)) {
      setPartidasRegistradasLocal((prev) => [...prev, limpia]);
    }
    setFormPartida((prev) => ({ ...prev, nombrePartida: limpia }));
    setInputNuevaPartida('');
  };

  // LIMPIAR FORMULARIO DE CONCEPTO (conserva la partida activa cuando se capturan varios conceptos seguidos)
  const limpiarFormPartida = (conservarPartida = false) => {
    setEditandoPartidaId(null);
    setFormPartida((prev) => ({
      nombrePartida: conservarPartida ? prev.nombrePartida : '',
      lote: '',
      codigo: '',
      modeloId: '',
      descripcion: '',
      unidad: 'PZA',
      cantidad: '1',
      precioUnitarioAutorizado: '',
    }));
  };

  // GUARDAR O EDITAR CONCEPTO EN CATÁLOGO AUTORIZADO
  const guardarConceptoCatalogo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!obraActiva || guardandoCatalogo) return;

    const descripcionLimpia = formPartida.descripcion.trim();
    const cantNum = Number(formPartida.cantidad) || 0;
    const puNum = Number(formPartida.precioUnitarioAutorizado) || 0;

    if (!descripcionLimpia) {
      setErrorRed('Por favor captura la descripción del concepto.');
      return;
    }
    if (cantNum <= 0) {
      setErrorRed('La cantidad contratada debe ser mayor a 0.');
      return;
    }

    const importe = Number((cantNum * puNum).toFixed(2));
    const catalogoActual = obraActiva.catalogoAutorizado || [];

    const partidaObj: PartidaContratoObra = {
      id: editandoPartidaId || `${Date.now()}`,
      ...(formPartida.nombrePartida.trim()
        ? { nombrePartida: formPartida.nombrePartida.trim().toUpperCase() }
        : {}),
      ...(formPartida.lote.trim() ? { lote: formPartida.lote.trim() } : {}),
      ...(formPartida.codigo.trim() ? { codigo: formPartida.codigo.trim().toUpperCase() } : {}),
      ...(formPartida.modeloId ? { modeloId: formPartida.modeloId } : {}),
      descripcion: descripcionLimpia,
      unidad: formPartida.unidad.trim().toUpperCase() || 'PZA',
      cantidad: cantNum,
      precioUnitarioAutorizado: puNum,
      importe,
    };

    const nuevoCatalogo = editandoPartidaId
      ? catalogoActual.map((p) => (p.id === editandoPartidaId ? partidaObj : p))
      : [...catalogoActual, partidaObj];

    await persistirCatalogoAutorizado(
      obraActiva,
      nuevoCatalogo,
      editandoPartidaId
        ? 'Concepto actualizado y sincronizado con Almacén y Taller.'
        : 'Concepto agregado al catálogo autorizado y sincronizado con Almacén y Taller.'
    );
    limpiarFormPartida(!editandoPartidaId);
  };

  // CARGAR CONCEPTO PARA EDICIÓN
  const cargarConceptoParaEditar = (p: PartidaContratoObra) => {
    setEditandoPartidaId(p.id);
    setFormPartida({
      nombrePartida: p.nombrePartida || '',
      lote: p.lote || '',
      codigo: p.codigo || '',
      modeloId: p.modeloId || '',
      descripcion: p.descripcion,
      unidad: p.unidad || 'PZA',
      cantidad: String(p.cantidad),
      precioUnitarioAutorizado: String(p.precioUnitarioAutorizado),
    });
  };

  // ELIMINAR CONCEPTO DEL CATÁLOGO AUTORIZADO
  const eliminarConceptoCatalogo = async (partidaId: string, desc: string) => {
    if (!obraActiva || guardandoCatalogo) return;
    if (!confirm(`¿Eliminar el concepto "${desc}" del catálogo autorizado?`)) return;

    const nuevoCatalogo = (obraActiva.catalogoAutorizado || []).filter((p) => p.id !== partidaId);
    if (editandoPartidaId === partidaId) limpiarFormPartida();

    await persistirCatalogoAutorizado(
      obraActiva,
      nuevoCatalogo,
      'Concepto eliminado del catálogo autorizado.'
    );
  };

  // IMPORTAR PARTIDAS DESDE UN PRESUPUESTO GUARDADO
  const importarDesdePresupuesto = async (presupuesto: Presupuesto) => {
    if (!obraActiva || guardandoCatalogo) return;
    if (!presupuesto.partidas || presupuesto.partidas.length === 0) {
      setErrorRed('El presupuesto seleccionado no tiene partidas registradas para importar.');
      return;
    }

    const catalogoActual = obraActiva.catalogoAutorizado || [];
    let reemplazar = true;
    if (catalogoActual.length > 0) {
      const deseaReemplazar = confirm(
        `Esta obra ya tiene ${catalogoActual.length} concepto(s) en su catálogo autorizado.\n\n• Aceptar: REEMPLAZAR el catálogo con las ${presupuesto.partidas.length} partidas de "${presupuesto.nombre || presupuesto.desarrollo}".\n• Cancelar: ANEXAR las nuevas partidas al catálogo existente.`
      );
      reemplazar = deseaReemplazar;
    }

    const baseTs = Date.now();
    const partidasImportadas: PartidaContratoObra[] = presupuesto.partidas.map((p, idx) => {
      const fin = calcularFinanzasPartidaUtil(
        p,
        modelos,
        materiales,
        presupuesto.preciosMateriales,
        presupuesto.precioGlobalKg
      );
      const cantidadTotal = (Number(p.cantidad) || 0) * (Number(p.modulos) || 1);
      const puAutorizado = Number(fin.precioUnitarioFinal.toFixed(2));
      const importe = Number((cantidadTotal * puAutorizado).toFixed(2));
      const nomPartida = (p.nombrePartida || presupuesto.nombrePartida || '').trim().toUpperCase();

      return {
        id: `imp-${baseTs}-${idx}`,
        ...(p.lote ? { lote: p.lote } : {}),
        ...(nomPartida ? { nombrePartida: nomPartida } : {}),
        ...(p.modeloId ? { modeloId: p.modeloId } : {}),
        ...(p.codigo ? { codigo: p.codigo } : {}),
        descripcion: p.descripcion,
        unidad: p.unidad || 'PZA',
        cantidad: cantidadTotal,
        precioUnitarioAutorizado: puAutorizado,
        importe,
      };
    });

    const nuevoCatalogo = reemplazar
      ? partidasImportadas
      : [...catalogoActual, ...partidasImportadas];

    await persistirCatalogoAutorizado(
      obraActiva,
      nuevoCatalogo,
      `Se importaron ${partidasImportadas.length} partida(s) desde "${presupuesto.nombre || presupuesto.desarrollo}" y se sincronizaron los modelos con Almacén y Taller.`
    );
    setPresupuestoImportarId('');
  };

  // Agrupación del catálogo autorizado por partida / lote
  const gruposCatalogo = useMemo(() => {
    const lista = obraActiva?.catalogoAutorizado || [];
    const mapa = new Map<string, PartidaContratoObra[]>();
    lista.forEach((item) => {
      const grupo =
        item.nombrePartida?.trim() ||
        (item.lote?.trim() ? `LOTE ${item.lote.trim()}` : 'CATÁLOGO GENERAL');
      const arr = mapa.get(grupo) || [];
      arr.push(item);
      mapa.set(grupo, arr);
    });
    return Array.from(mapa.entries());
  }, [obraActiva?.catalogoAutorizado]);

  // ============================================================================
  // VISTA DE DETALLE DE LA OBRA ACTIVA (CONTRATO CON EL CLIENTE)
  // ============================================================================
  if (obraActiva) {
    const catalogo = obraActiva.catalogoAutorizado || [];
    const totalContractual = catalogo.reduce((acc, p) => acc + (p.importe || 0), 0);
    const presupuestosVinculados = presupuestos.filter(
      (p) =>
        p.obraId === obraActiva.id ||
        (p.desarrollo && obraActiva.nombre && p.desarrollo.toLowerCase() === obraActiva.nombre.toLowerCase())
    );
    const otrosPresupuestos = presupuestos.filter(
      (p) => !presupuestosVinculados.some((v) => v.id === p.id)
    );
    const totalModelosSincronizados = (obraActiva.elementos || []).length;

    return (
      <div className="space-y-6">
        {/* VISTA DE IMPRESIÓN PDF CLIENTE (EXCLUSIVA CONTRACTUAL) */}
        <div className="hidden print:block bg-white text-black p-8 absolute top-0 left-0 w-full min-h-full z-50">
          <div className="border-b-2 border-gray-800 pb-4 mb-6 flex justify-between items-end">
            <div>
              <h1 className="text-2xl font-black tracking-tight">INGENIERÍA BENCH S.A. DE C.V.</h1>
              <p className="text-xs font-bold text-gray-600">Estructuras de Concreto, Acero y Herrería</p>
            </div>
            <div className="text-right text-xs">
              <p><strong>Fecha:</strong> {new Date().toLocaleDateString('es-MX')}</p>
              <p><strong>Obra:</strong> {obraActiva.nombre}</p>
              <p><strong>Contrato / O.C.:</strong> {obraActiva.contrato || 'N/D'}</p>
            </div>
          </div>

          <h2 className="text-lg font-bold mb-4 text-center bg-gray-100 py-2 uppercase">
            Catálogo de Conceptos Autorizado
          </h2>

          <div className="grid grid-cols-2 gap-4 mb-5 text-xs">
            <div>
              <p><strong>Cliente:</strong> {obraActiva.cliente}</p>
              <p><strong>Ubicación:</strong> {obraActiva.ubicacion || 'N/D'}</p>
            </div>
            <div>
              <p><strong>Residente:</strong> {obraActiva.residente || 'N/D'}</p>
              <p><strong>Alcance:</strong> {obraActiva.descripcion || 'N/D'}</p>
            </div>
          </div>

          <table className="w-full text-left text-xs border-collapse border border-gray-400 mb-6">
            <thead className="bg-gray-200 font-bold">
              <tr>
                <th className="p-2 border border-gray-400 w-20">Código</th>
                <th className="p-2 border border-gray-400">Concepto / Descripción</th>
                <th className="p-2 border border-gray-400 text-center w-14">Unidad</th>
                <th className="p-2 border border-gray-400 text-right w-16">Cant.</th>
                <th className="p-2 border border-gray-400 text-right w-24">P.U. Autorizado</th>
                <th className="p-2 border border-gray-400 text-right w-28">Importe</th>
              </tr>
            </thead>
            <tbody>
              {gruposCatalogo.map(([grupo, items]) => (
                <Fragment key={grupo}>
                  <tr className="bg-gray-100 font-bold">
                    <td colSpan={6} className="p-1.5 px-2 border border-gray-400 uppercase text-[11px]">
                      {grupo}
                    </td>
                  </tr>
                  {items.map((item) => (
                    <tr key={item.id}>
                      <td className="p-1.5 border border-gray-400 font-bold">{item.codigo || '-'}</td>
                      <td className="p-1.5 border border-gray-400">{item.descripcion}</td>
                      <td className="p-1.5 border border-gray-400 text-center">{item.unidad}</td>
                      <td className="p-1.5 border border-gray-400 text-right font-semibold">{item.cantidad}</td>
                      <td className="p-1.5 border border-gray-400 text-right">
                        ${item.precioUnitarioAutorizado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td className="p-1.5 border border-gray-400 text-right font-bold">
                        ${item.importe.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </Fragment>
              ))}
            </tbody>
          </table>

          <div className="flex justify-end mt-6">
            <div className="w-64 border-t-2 border-gray-800 pt-2 text-right space-y-1">
              <p className="text-base font-black">
                TOTAL CONTRACTUAL: ${(catalogo.length > 0 ? totalContractual : obraActiva.montoSubtotal).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </p>
              <p className="text-[10px] text-gray-500">Precios autorizados conforme a contrato vigente.</p>
            </div>
          </div>
        </div>

        {/* INTERFAZ PRINCIPAL DE LA OBRA (SOLO CONTRACTUAL) */}
        <div className="print:hidden space-y-6">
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

          {/* ENCABEZADO DE EXPEDIENTE DE OBRA */}
          <div className="bg-gray-900 text-white p-6 rounded-xl shadow-lg">
            <div className="flex flex-wrap justify-between items-start gap-3 mb-4">
              <div>
                <span className="text-xs text-blue-400 uppercase tracking-widest font-bold">
                  Expediente Contractual de Obra
                </span>
                <h2 className="text-2xl font-black text-white">{obraActiva.nombre}</h2>
                {obraActiva.descripcion && (
                  <p className="text-xs text-gray-300 mt-1">{obraActiva.descripcion}</p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setImprimiendoCliente(true)}
                  className="bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold py-2 px-3.5 rounded-lg shadow transition-colors cursor-pointer"
                >
                  🖨️ Imprimir Catálogo Cliente
                </button>
                <button
                  type="button"
                  onClick={() => abrirEdicionObra(obraActiva)}
                  className="bg-yellow-600 hover:bg-yellow-500 text-white text-xs font-bold py-2 px-3 rounded-lg shadow transition-colors cursor-pointer"
                >
                  ✏️ Editar Obra
                </button>
                <button
                  type="button"
                  onClick={() => eliminarObra(obraActiva.id, obraActiva.nombre)}
                  className="bg-red-800 hover:bg-red-700 text-white text-xs font-bold py-2 px-3 rounded-lg shadow transition-colors cursor-pointer"
                >
                  🗑️ Borrar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    limpiarFormPartida();
                    setObraActiva(null);
                  }}
                  className="bg-gray-700 hover:bg-gray-600 px-3.5 py-2 rounded-lg text-xs font-bold text-gray-200 cursor-pointer"
                >
                  ✕ Cerrar
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mt-4 text-xs border-t border-gray-800 pt-4">
              <div>
                <span className="text-gray-400 block font-semibold">Cliente</span>
                <span className="font-bold">{obraActiva.cliente}</span>
              </div>
              <div>
                <span className="text-gray-400 block font-semibold">Contrato / O.C.</span>
                <span className="font-bold">{obraActiva.contrato || 'N/A'}</span>
              </div>
              <div>
                <span className="text-gray-400 block font-semibold">Residente</span>
                <span className="font-bold">{obraActiva.residente || 'Por asignar'}</span>
              </div>
              <div>
                <span className="text-gray-400 block font-semibold">Modelos en Taller/Almacén</span>
                <span className="font-bold text-blue-300">{totalModelosSincronizados} modelo(s) sincronizado(s)</span>
              </div>
              <div>
                <span className="text-gray-400 block font-semibold">Monto Contractual</span>
                <span className="font-black text-emerald-400 text-sm">
                  ${(catalogo.length > 0 ? totalContractual : obraActiva.montoSubtotal || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>

          {/* IMPORTAR PARTIDAS DESDE PRESUPUESTO GUARDADO */}
          <div className="bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 p-4 rounded-xl shadow-sm space-y-3">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div>
                <h4 className="text-xs font-black uppercase tracking-wider text-blue-900 dark:text-blue-300 flex items-center gap-1.5">
                  <span>📥</span> Importar Catálogo Autorizado desde Presupuesto
                </h4>
                <p className="text-[11px] text-blue-800/80 dark:text-blue-300/80">
                  Trae las partidas y precios autorizados de un presupuesto guardado; los modelos vinculados se sincronizan automáticamente con Almacén y Taller.
                </p>
              </div>
            </div>

            {presupuestosVinculados.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                {presupuestosVinculados.map((p) => (
                  <div
                    key={p.id}
                    className="bg-white dark:bg-gray-900 p-3 rounded-lg border border-blue-200 dark:border-blue-800 text-xs shadow-sm flex flex-col justify-between gap-2"
                  >
                    <div>
                      <p className="font-bold text-gray-900 dark:text-white truncate">{p.nombre || p.desarrollo}</p>
                      <p className="text-gray-500 dark:text-gray-400 text-[11px]">
                        {p.partidas?.length || 0} partida(s) • Fecha: {p.fecha}
                      </p>
                      {p.promocion && (
                        <p className="text-blue-700 dark:text-blue-400 font-semibold text-[11px]">
                          Promo: {p.promocion}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={guardandoCatalogo}
                      onClick={() => importarDesdePresupuesto(p)}
                      className="w-full bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold py-1.5 px-3 rounded-lg text-[11px] transition-colors cursor-pointer"
                    >
                      📥 Importar Partidas al Contrato
                    </button>
                  </div>
                ))}
              </div>
            )}

            {otrosPresupuestos.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-blue-200/70 dark:border-blue-900/70">
                <select
                  className="flex-1 min-w-[240px] p-2 border border-blue-300 dark:border-blue-800 rounded-lg text-xs bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                  value={presupuestoImportarId}
                  onChange={(e) => setPresupuestoImportarId(e.target.value)}
                >
                  <option value="">-- O seleccionar otro presupuesto guardado para importar --</option>
                  {otrosPresupuestos.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.nombre || p.desarrollo} ({p.cliente} • {p.partidas?.length || 0} partidas)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!presupuestoImportarId || guardandoCatalogo}
                  onClick={() => {
                    const sel = otrosPresupuestos.find((p) => p.id === presupuestoImportarId);
                    if (sel) importarDesdePresupuesto(sel);
                  }}
                  className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold px-4 py-2 rounded-lg text-xs shadow transition-colors cursor-pointer"
                >
                  Importar Seleccionado
                </button>
              </div>
            )}
          </div>

          {/* FORMULARIO PARA AGREGAR / EDITAR CONCEPTO CONTRACTUAL */}
          <div className={`p-5 rounded-xl border shadow-sm ${editandoPartidaId ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800' : 'bg-white dark:bg-gray-900 border-gray-200 dark:border-gray-800'}`}>
            <div className="flex justify-between items-center mb-3 pb-2 border-b border-gray-200 dark:border-gray-800">
              <h3 className="font-bold text-sm text-gray-900 dark:text-white flex items-center gap-2">
                <span>📋</span>
                {editandoPartidaId ? 'Editando Concepto del Catálogo Autorizado' : 'Agregar Concepto al Catálogo Autorizado'}
              </h3>
              {editandoPartidaId && (
                <button
                  type="button"
                  onClick={() => limpiarFormPartida(false)}
                  className="text-xs bg-gray-500 hover:bg-gray-600 text-white font-bold px-3 py-1 rounded-lg cursor-pointer"
                >
                  Cancelar Edición
                </button>
              )}
            </div>

            {/* BARRA PREVIA DE PARTIDAS DEL CATÁLOGO (OPCIONAL — SE MANTIENE ACTIVA ENTRE CONCEPTOS) */}
            <div className="mb-4 p-3 rounded-xl bg-slate-50 dark:bg-gray-800/70 border border-slate-200 dark:border-gray-700 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-black uppercase tracking-wide text-slate-700 dark:text-gray-200 flex items-center gap-1.5">
                  <span>🏷️</span> Partidas del Catálogo (Opcional):
                </span>
                <div className="flex items-center gap-1.5 flex-1 sm:flex-initial max-w-sm">
                  <input
                    type="text"
                    placeholder="Nueva partida (ej. DEPARTAMENTOS 3N+RG)"
                    className="flex-1 min-w-[180px] px-2.5 py-1.5 border border-indigo-300 dark:border-indigo-700 rounded-lg text-xs uppercase bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
                    value={inputNuevaPartida}
                    onChange={(e) => setInputNuevaPartida(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        agregarNuevaPartidaCatalogo();
                      }
                    }}
                  />
                  <button
                    type="button"
                    onClick={agregarNuevaPartidaCatalogo}
                    disabled={!inputNuevaPartida.trim()}
                    className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white font-bold px-3 py-1.5 rounded-lg text-xs whitespace-nowrap shadow-sm transition-colors cursor-pointer"
                  >
                    + Agregar Partida
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setFormPartida((prev) => ({ ...prev, nombrePartida: '' }))}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                    !formPartida.nombrePartida
                      ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-gray-900 border-slate-800 dark:border-slate-200 shadow-sm'
                      : 'bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-300 border-gray-300 dark:border-gray-700 hover:bg-gray-100 dark:hover:bg-gray-800'
                  }`}
                >
                  Sin partida (Catálogo General)
                </button>
                {partidasDisponiblesCatalogo.map((nomPartida) => {
                  const activa = formPartida.nombrePartida.trim().toUpperCase() === nomPartida;
                  return (
                    <button
                      key={nomPartida}
                      type="button"
                      onClick={() => setFormPartida((prev) => ({ ...prev, nombrePartida: nomPartida }))}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                        activa
                          ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
                          : 'bg-white dark:bg-gray-900 text-indigo-800 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800 hover:bg-indigo-50 dark:hover:bg-indigo-950/50'
                      }`}
                    >
                      🏷️ {nomPartida}
                    </button>
                  );
                })}
              </div>
            </div>

            <form onSubmit={guardarConceptoCatalogo} className="grid grid-cols-2 md:grid-cols-12 gap-3 items-end">
              <div className="col-span-1 md:col-span-3">
                <label className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Partida / Prototipo
                </label>
                <select
                  className="w-full p-2 border border-indigo-300 dark:border-indigo-700 rounded-lg text-xs font-bold uppercase bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  value={formPartida.nombrePartida.trim().toUpperCase()}
                  onChange={(e) => setFormPartida({ ...formPartida, nombrePartida: e.target.value })}
                >
                  <option value="">-- Sin partida (Catálogo General) --</option>
                  {partidasDisponiblesCatalogo.map((nomPartida) => (
                    <option key={nomPartida} value={nomPartida}>
                      {nomPartida}
                    </option>
                  ))}
                  {formPartida.nombrePartida.trim() &&
                    !partidasDisponiblesCatalogo.includes(formPartida.nombrePartida.trim().toUpperCase()) && (
                      <option value={formPartida.nombrePartida.trim().toUpperCase()}>
                        {formPartida.nombrePartida.trim().toUpperCase()}
                      </option>
                    )}
                </select>
              </div>
              <div className="col-span-1 md:col-span-2">
                <label className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Lote (Opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ej. L-14"
                  className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-xs bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  value={formPartida.lote}
                  onChange={(e) => setFormPartida({ ...formPartida, lote: e.target.value })}
                />
              </div>
              <div className="col-span-1 md:col-span-2">
                <label className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Código
                </label>
                <input
                  type="text"
                  placeholder="Ej. H-09"
                  className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-xs uppercase font-bold bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  value={formPartida.codigo}
                  onChange={(e) => setFormPartida({ ...formPartida, codigo: e.target.value })}
                />
              </div>
              <div className="col-span-1 md:col-span-5">
                <label className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Modelo Vinculado (Sincroniza Taller y Almacén)
                </label>
                <select
                  className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-xs bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  value={formPartida.modeloId}
                  onChange={(e) => {
                    const modId = e.target.value;
                    const mod = modelos.find((m) => m.id === modId);
                    setFormPartida((prev) => ({
                      ...prev,
                      modeloId: modId,
                      descripcion: prev.descripcion || mod?.nombre || '',
                    }));
                  }}
                >
                  <option value="">-- Sin modelo vinculado (solo concepto contractual) --</option>
                  {modelos.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.nombre}
                    </option>
                  ))}
                </select>
              </div>

              <div className="col-span-2 md:col-span-6">
                <label className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Concepto / Descripción <span className="text-red-500">*</span>
                </label>
                <input
                  required
                  type="text"
                  placeholder="Descripción autorizada por el cliente..."
                  className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-xs bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  value={formPartida.descripcion}
                  onChange={(e) => setFormPartida({ ...formPartida, descripcion: e.target.value })}
                />
              </div>
              <div className="col-span-1 md:col-span-1">
                <label className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Unidad
                </label>
                <input
                  type="text"
                  className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-xs uppercase text-center bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  value={formPartida.unidad}
                  onChange={(e) => setFormPartida({ ...formPartida, unidad: e.target.value })}
                />
              </div>
              <div className="col-span-1 md:col-span-1">
                <label className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-1">
                  Cantidad <span className="text-red-500">*</span>
                </label>
                <input
                  required
                  type="number"
                  min="0.01"
                  step="any"
                  className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded-lg text-xs font-bold text-center bg-white dark:bg-gray-800 text-gray-900 dark:text-white"
                  value={formPartida.cantidad}
                  onChange={(e) => setFormPartida({ ...formPartida, cantidad: e.target.value })}
                />
              </div>
              <div className="col-span-1 md:col-span-2">
                <label className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 mb-1">
                  P.U. Autorizado ($) <span className="text-red-500">*</span>
                </label>
                <input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="0.00"
                  className="w-full p-2 border border-blue-300 dark:border-blue-700 rounded-lg text-xs font-bold text-right text-blue-700 dark:text-blue-300 bg-white dark:bg-gray-800"
                  value={formPartida.precioUnitarioAutorizado}
                  onChange={(e) =>
                    setFormPartida({ ...formPartida, precioUnitarioAutorizado: e.target.value })
                  }
                />
              </div>
              <div className="col-span-1 md:col-span-2">
                <button
                  type="submit"
                  disabled={guardandoCatalogo}
                  className={`w-full font-bold py-2 px-3 rounded-lg text-xs text-white shadow transition-colors cursor-pointer disabled:opacity-50 ${
                    editandoPartidaId
                      ? 'bg-amber-600 hover:bg-amber-700'
                      : 'bg-blue-600 hover:bg-blue-700'
                  }`}
                >
                  {guardandoCatalogo
                    ? 'Guardando...'
                    : editandoPartidaId
                    ? '✓ Guardar Cambios'
                    : '+ Agregar Concepto'}
                </button>
              </div>
            </form>
          </div>

          {/* TABLA PRINCIPAL: CATÁLOGO AUTORIZADO POR EL CLIENTE */}
          <div className="bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm overflow-hidden">
            <div className="p-4 bg-gray-50 dark:bg-gray-800/80 border-b border-gray-200 dark:border-gray-700 flex flex-wrap justify-between items-center gap-2">
              <div>
                <h3 className="text-sm font-black uppercase tracking-wider text-gray-800 dark:text-white">
                  Catálogo Autorizado por el Cliente ({catalogo.length} concepto{catalogo.length === 1 ? '' : 's'})
                </h3>
                <p className="text-[11px] text-gray-500 dark:text-gray-400">
                  Precios unitarios contractuales. El control físico de fabricación, pintura y destajos se gestiona en <strong>Taller y Destajos</strong>.
                </p>
              </div>
              <div className="bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 px-3.5 py-1.5 rounded-lg text-right">
                <span className="block text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400">
                  Suma Contractual
                </span>
                <span className="text-base font-black text-emerald-800 dark:text-emerald-300">
                  ${totalContractual.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-200 border-b border-gray-200 dark:border-gray-700">
                  <tr>
                    <th className="p-3 font-bold w-24">Código</th>
                    <th className="p-3 font-bold min-w-[260px]">Concepto / Descripción</th>
                    <th className="p-3 font-bold text-center w-16">Unidad</th>
                    <th className="p-3 font-bold text-right w-24">Cantidad</th>
                    <th className="p-3 font-bold text-right w-32">P.U. Autorizado</th>
                    <th className="p-3 font-bold text-right w-36 text-emerald-700 dark:text-emerald-400">Importe</th>
                    <th className="p-3 font-bold text-center w-28">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {catalogo.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-gray-400 dark:text-gray-500 italic">
                        Aún no hay conceptos en el catálogo autorizado. Agrega conceptos manualmente arriba o impórtalos desde un presupuesto guardado.
                      </td>
                    </tr>
                  ) : (
                    gruposCatalogo.map(([grupo, items]) => {
                      const subtotalGrupo = items.reduce((acc, it) => acc + (it.importe || 0), 0);
                      return (
                        <Fragment key={grupo}>
                          <tr className="bg-slate-800 text-white">
                            <td colSpan={5} className="p-2 px-3 font-black uppercase tracking-wider text-[11px]">
                              🏷️ {grupo} ({items.length})
                            </td>
                            <td className="p-2 px-3 text-right font-black text-emerald-300 text-[11px]">
                              ${subtotalGrupo.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                            <td className="p-2"></td>
                          </tr>
                          {items.map((item) => {
                            const mod = item.modeloId ? modelos.find((m) => m.id === item.modeloId) : undefined;
                            const esEditando = editandoPartidaId === item.id;
                            return (
                              <tr
                                key={item.id}
                                className={
                                  esEditando
                                    ? 'bg-amber-50 dark:bg-amber-950/40'
                                    : 'hover:bg-gray-50 dark:hover:bg-gray-800/50'
                                }
                              >
                                <td className="p-3 font-bold text-gray-800 dark:text-gray-100 whitespace-nowrap">
                                  <div>{item.codigo || '-'}</div>
                                  {item.lote && (
                                    <span className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400">
                                      Lote: {item.lote}
                                    </span>
                                  )}
                                </td>
                                <td className="p-3 text-gray-700 dark:text-gray-200">
                                  <div className="flex items-start gap-2.5">
                                    {mod?.imagenBase64 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setImagenLightbox({ src: mod.imagenBase64!, titulo: mod.nombre })
                                        }
                                        className="w-9 h-9 rounded border border-gray-200 dark:border-gray-700 overflow-hidden flex-shrink-0 cursor-zoom-in"
                                        title="Ver imagen del modelo"
                                      >
                                        <img
                                          src={mod.imagenBase64}
                                          alt={mod.nombre}
                                          className="w-full h-full object-cover"
                                        />
                                      </button>
                                    )}
                                    <div>
                                      <p className="font-medium leading-snug">{item.descripcion}</p>
                                      {mod && (
                                        <span className="inline-block mt-1 text-[10px] bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 px-1.5 py-0.5 rounded font-semibold">
                                          📐 Modelo: {mod.nombre}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                </td>
                                <td className="p-3 text-center font-semibold text-gray-600 dark:text-gray-300">
                                  {item.unidad}
                                </td>
                                <td className="p-3 text-right font-bold text-gray-900 dark:text-white">
                                  {item.cantidad.toLocaleString('en-US')}
                                </td>
                                <td className="p-3 text-right font-semibold text-blue-700 dark:text-blue-300">
                                  ${item.precioUnitarioAutorizado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </td>
                                <td className="p-3 text-right font-black text-emerald-700 dark:text-emerald-400">
                                  ${item.importe.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                </td>
                                <td className="p-3 text-center whitespace-nowrap space-x-1">
                                  <button
                                    type="button"
                                    onClick={() => cargarConceptoParaEditar(item)}
                                    className="bg-blue-100 dark:bg-blue-950/60 hover:bg-blue-200 dark:hover:bg-blue-900 text-blue-800 dark:text-blue-300 font-bold px-2 py-1 rounded text-[11px] cursor-pointer"
                                  >
                                    Editar
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => eliminarConceptoCatalogo(item.id, item.descripcion)}
                                    className="bg-red-100 dark:bg-red-950/60 hover:bg-red-200 dark:hover:bg-red-900 text-red-700 dark:text-red-300 font-bold px-2 py-1 rounded text-[11px] cursor-pointer"
                                  >
                                    ✕
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </Fragment>
                      );
                    })
                  )}
                </tbody>
                {catalogo.length > 0 && (
                  <tfoot className="bg-gray-900 text-white">
                    <tr>
                      <td colSpan={5} className="p-3 text-right font-bold uppercase text-xs tracking-wider">
                        Monto Contractual Total Autorizado:
                      </td>
                      <td className="p-3 text-right font-black text-base text-emerald-400">
                        ${totalContractual.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </td>
                      <td></td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>
        </div>

        {/* MODAL LIGHTBOX PARA IMAGEN AMPLIADA */}
        {imagenLightbox && (
          <div
            onClick={() => setImagenLightbox(null)}
            className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 print:hidden"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl max-w-3xl w-full overflow-hidden border border-gray-200 dark:border-gray-700"
            >
              <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center">
                <h4 className="font-bold text-sm text-gray-900 dark:text-white truncate pr-4">
                  📐 {imagenLightbox.titulo}
                </h4>
                <button
                  type="button"
                  onClick={() => setImagenLightbox(null)}
                  className="text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white font-bold px-2 py-1 rounded-lg cursor-pointer"
                >
                  ✕
                </button>
              </div>
              <div className="p-4 bg-gray-100 dark:bg-gray-950 flex items-center justify-center max-h-[80vh]">
                <img
                  src={imagenLightbox.src}
                  alt={imagenLightbox.titulo}
                  className="max-w-full max-h-[72vh] object-contain rounded-lg shadow"
                />
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  // ============================================================================
  // VISTA PRINCIPAL: LISTADO Y ALTA DE OBRAS
  // ============================================================================
  return (
    <div className="space-y-8">
      {errorRed && (
        <div className="bg-red-50 dark:bg-red-950/60 border border-red-300 dark:border-red-800 text-red-700 dark:text-red-300 px-4 py-3 rounded-lg text-xs font-bold flex items-center justify-between">
          <span>⚠️ {errorRed}</span>
          <button type="button" onClick={() => setErrorRed(null)} className="ml-3 cursor-pointer">✕</button>
        </div>
      )}

      {exitoMsg && (
        <div className="bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 px-4 py-3 rounded-lg text-xs font-bold flex items-center justify-between">
          <span>✓ {exitoMsg}</span>
          <button type="button" onClick={() => setExitoMsg(null)} className="ml-3 cursor-pointer">✕</button>
        </div>
      )}

      {/* FORMULARIO PARA APERTURAR OBRA */}
      <div className="bg-white dark:bg-gray-900 p-6 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm">
        <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-4 border-b border-gray-200 dark:border-gray-800 pb-2 flex items-center gap-2">
          <span>🏗️</span> Aperturar Nuevo Contrato / Obra
        </h3>
        <form onSubmit={crearObra} className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
              Nombre del Proyecto <span className="text-red-500">*</span>
            </label>
            <input required type="text" name="nombre" placeholder="Ej. Herrería 60u Tesistán" className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.nombre} onChange={manejarCambioForm} />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
              Cliente <span className="text-red-500">*</span>
            </label>
            <input required type="text" name="cliente" placeholder="Ej. GRUPO SAN CARLOS" className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.cliente} onChange={manejarCambioForm} />
          </div>
          <div className="md:col-span-3">
            <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Descripción de Trabajos (Alcances)</label>
            <textarea name="descripcion" rows={2} placeholder="Descripción de los alcances de herrería y estructura..." className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.descripcion} onChange={manejarCambioForm} />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Ubicación de la Obra</label>
            <input type="text" name="ubicacion" placeholder="Ej. Tesistán, Zapopan" className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.ubicacion} onChange={manejarCambioForm} />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Contrato / O.C.</label>
            <input type="text" name="contrato" placeholder="Ej. 5559" className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.contrato} onChange={manejarCambioForm} />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">
              Monto Contractual Inicial <span className="text-red-500">*</span>
            </label>
            <input required type="number" step="0.01" name="montoSubtotal" placeholder="0.00" className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm font-bold text-blue-800 dark:text-blue-300 bg-white dark:bg-gray-800" value={formData.montoSubtotal} onChange={manejarCambioForm} />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Fecha Inicio</label>
            <input type="date" name="fechaInicio" className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.fechaInicio} onChange={manejarCambioForm} />
          </div>
          <div>
            <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Fecha Fin (Programa)</label>
            <input type="date" name="fechaFin" className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.fechaFin} onChange={manejarCambioForm} />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Ingeniero / Residente Asignado</label>
            <input type="text" name="residente" placeholder="Ej. Ing. Filiberto Procel" className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.residente} onChange={manejarCambioForm} />
          </div>
          <div className="md:col-span-3 flex justify-end mt-2">
            <button
              type="submit"
              disabled={guardandoObra}
              className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold py-2.5 px-8 rounded-lg shadow transition-colors text-sm cursor-pointer"
            >
              {guardandoObra ? 'Guardando...' : '+ Registrar Proyecto'}
            </button>
          </div>
        </form>
      </div>

      {/* MODAL PARA EDITAR OBRA */}
      {modalEditarObra && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-900 rounded-xl shadow-2xl max-w-2xl w-full p-6 border border-gray-200 dark:border-gray-700 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b border-gray-200 dark:border-gray-700 pb-3 mb-4">
              <h3 className="font-bold text-lg text-gray-900 dark:text-white flex items-center gap-2">
                <span>✏️</span> Modificar Datos de la Obra
              </h3>
              <button onClick={() => setModalEditarObra(false)} className="text-gray-400 hover:text-gray-600 font-bold cursor-pointer">✕</button>
            </div>
            <form onSubmit={guardarEdicionObra} className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Nombre del Proyecto <span className="text-red-500">*</span></label>
                <input required type="text" name="nombre" className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.nombre} onChange={manejarCambioForm} />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Cliente <span className="text-red-500">*</span></label>
                <input required type="text" name="cliente" className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.cliente} onChange={manejarCambioForm} />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Contrato / O.C.</label>
                <input type="text" name="contrato" className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.contrato} onChange={manejarCambioForm} />
              </div>
              <div className="md:col-span-2">
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Descripción</label>
                <textarea name="descripcion" rows={2} className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.descripcion} onChange={manejarCambioForm} />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Ubicación</label>
                <input type="text" name="ubicacion" className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.ubicacion} onChange={manejarCambioForm} />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Monto Contractual</label>
                <input required type="number" step="0.01" name="montoSubtotal" className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded text-sm font-bold bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.montoSubtotal} onChange={manejarCambioForm} />
              </div>
              <div>
                <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Residente</label>
                <input type="text" name="residente" className="w-full p-2 border border-gray-300 dark:border-gray-700 rounded text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white" value={formData.residente} onChange={manejarCambioForm} />
              </div>
              <div className="flex justify-end gap-2 md:col-span-2 pt-3 border-t border-gray-200 dark:border-gray-700 mt-2">
                <button type="button" onClick={() => setModalEditarObra(false)} className="px-4 py-2 border border-gray-300 dark:border-gray-700 rounded text-xs font-bold text-gray-600 dark:text-gray-300 cursor-pointer">Cancelar</button>
                <button type="submit" className="px-5 py-2 bg-blue-600 text-white rounded text-xs font-bold hover:bg-blue-700 shadow cursor-pointer">Guardar Cambios</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* LISTADO DE OBRAS ACTIVAS */}
      <div>
        <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-4 flex items-center gap-2">
          <span>📁</span> Expedientes de Obras Activas ({obras.length})
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {obras.length === 0 ? (
            <div className="col-span-full bg-white dark:bg-gray-900 p-10 text-center rounded-xl border border-dashed border-gray-300 dark:border-gray-700 text-gray-400">
              No hay obras dadas de alta en el sistema.
            </div>
          ) : (
            obras.map((obra) => {
              const presDeObra = presupuestos.filter(
                (p) =>
                  p.obraId === obra.id ||
                  (p.desarrollo && obra.nombre && p.desarrollo.toLowerCase() === obra.nombre.toLowerCase())
              );
              const cantConceptos = obra.catalogoAutorizado?.length || 0;
              const montoMostrar =
                cantConceptos > 0
                  ? (obra.catalogoAutorizado || []).reduce((acc, it) => acc + (it.importe || 0), 0)
                  : obra.montoSubtotal || 0;

              return (
                <div
                  key={obra.id}
                  className="bg-white dark:bg-gray-900 p-5 rounded-xl border border-gray-200 dark:border-gray-800 shadow-sm hover:shadow-md transition-shadow relative flex flex-col justify-between"
                >
                  <div>
                    <div className="flex justify-between items-start gap-2 mb-2">
                      <h4 className="font-extrabold text-base text-gray-900 dark:text-white pr-2">{obra.nombre}</h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 rounded-full">
                        {obra.estatus}
                      </span>
                    </div>
                    <p className="text-xs text-gray-600 dark:text-gray-300 mb-2 font-medium">{obra.cliente}</p>
                    <div className="text-xs text-gray-500 dark:text-gray-400 space-y-1 mb-3">
                      <p><strong>Residente:</strong> {obra.residente || 'Sin asignar'}</p>
                      <p><strong>Contrato:</strong> {obra.contrato || 'N/A'}</p>
                      <p><strong>Monto Contractual:</strong> ${montoMostrar.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                      <p><strong>Catálogo:</strong> {cantConceptos} concepto(s) • {obra.elementos?.length || 0} modelo(s)</p>
                    </div>

                    {presDeObra.length > 0 && (
                      <div className="mb-3 bg-blue-50/70 dark:bg-blue-950/40 p-2 rounded text-[11px] text-blue-800 dark:text-blue-300 font-semibold border border-blue-200/60 dark:border-blue-800/60">
                        📝 {presDeObra.length} presupuesto(s) vinculado(s)
                      </div>
                    )}
                  </div>

                  <div className="space-y-2 pt-2 border-t border-gray-100 dark:border-gray-800">
                    <button
                      type="button"
                      onClick={() => setObraActiva(obra)}
                      className="w-full bg-gray-900 dark:bg-blue-600 hover:bg-gray-800 dark:hover:bg-blue-700 text-white py-2 rounded-lg text-xs font-bold transition-colors shadow cursor-pointer"
                    >
                      Abrir Catálogo Autorizado
                    </button>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        onClick={() => abrirEdicionObra(obra)}
                        className="bg-yellow-50 dark:bg-yellow-950/50 hover:bg-yellow-100 dark:hover:bg-yellow-900/60 text-yellow-800 dark:text-yellow-300 border border-yellow-200 dark:border-yellow-800 py-1.5 rounded-lg text-xs font-bold transition-colors text-center cursor-pointer"
                      >
                        ✏️ Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => eliminarObra(obra.id, obra.nombre)}
                        className="bg-red-50 dark:bg-red-950/50 hover:bg-red-100 dark:hover:bg-red-900/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 py-1.5 rounded-lg text-xs font-bold transition-colors text-center cursor-pointer"
                      >
                        🗑️ Borrar
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
