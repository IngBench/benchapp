import { useState, useEffect, useRef } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useErpData } from '../context/ErpDataContext';
import type { Obra } from '../types';

export default function DestajosTaller() {
    // OBRAS, MODELOS Y MATERIALES COMPARTIDOS DESDE CONTEXTO ERP
    const { obras: obrasCloud, modelos, materiales, cargandoObras, errorDatos } = useErpData();
    const [obras, setObras] = useState<Obra[]>(obrasCloud);
    const [errorRed, setErrorRed] = useState<string | null>(null);

    const [obraActivaId, setObraActivaId] = useState<string>('');
    const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        setObras(obrasCloud);
    }, [obrasCloud]);

    useEffect(() => {
        if (errorDatos) setErrorRed(errorDatos);
    }, [errorDatos]);

    useEffect(() => {
        return () => {
            if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        };
    }, []);

    const cargando = cargandoObras;

    const obraActiva = obras.find(o => o.id === obraActivaId);

    // FUNCIÓN CON ACTUALIZACIÓN OPTIMISTA + DEBOUNCE (500ms) PARA EVITAR ESCRITURAS POR TECLA
    const actualizarAvance = (
        elementoId: string,
        campo: 'cantFabricacion' | 'cantTerminados' | 'cantInstalados' | 'cantPagados',
        valor: number
    ) => {
        if (!obraActiva) return;
        const valorSeguro = Number.isFinite(valor) && valor >= 0 ? valor : 0;

        const elementosActualizados = obraActiva.elementos.map(el =>
            el.id === elementoId ? { ...el, [campo]: valorSeguro } : el
        );

        // Actualización optimista local inmediata
        setObras(prev =>
            prev.map(o => (o.id === obraActiva.id ? { ...o, elementos: elementosActualizados } : o))
        );

        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        const obraIdTarget = obraActiva.id;
        debounceTimerRef.current = setTimeout(async () => {
            try {
                await updateDoc(doc(db, 'obras', obraIdTarget), {
                    elementos: elementosActualizados
                });
                setErrorRed(null);
            } catch (error) {
                console.error("Error al actualizar avance de taller en la nube:", error);
                setErrorRed("No se pudo guardar el avance en la nube. Verifica tu conexión e intenta de nuevo.");
            }
        }, 500);
    };

    // FUNCIÓN PARA ACTUALIZAR PRECIO MANUAL DE DESTAJO POR MODELO (OPTIMISTA + DEBOUNCE 500ms)
    const actualizarPrecioManual = (elementoId: string, valorTexto: string) => {
        if (!obraActiva) return;
        const limpio = valorTexto.trim();
        const numero = limpio === '' ? null : Number(limpio);
        if (numero !== null && (!Number.isFinite(numero) || numero < 0)) return;

        const elementosActualizados = obraActiva.elementos.map(el => {
            if (el.id !== elementoId) return el;
            if (numero === null || numero === 0) {
                const { precioDestajoManual: _omit, ...resto } = el;
                return resto;
            }
            return { ...el, precioDestajoManual: numero };
        });

        setObras(prev =>
            prev.map(o => (o.id === obraActiva.id ? { ...o, elementos: elementosActualizados } : o))
        );

        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        const obraIdTarget = obraActiva.id;
        debounceTimerRef.current = setTimeout(async () => {
            try {
                await updateDoc(doc(db, 'obras', obraIdTarget), {
                    elementos: elementosActualizados
                });
                setErrorRed(null);
            } catch (error) {
                console.error("Error al actualizar precio manual de destajo en la nube:", error);
                setErrorRed("No se pudo guardar el precio manual en la nube. Verifica tu conexión e intenta de nuevo.");
            }
        }, 500);
    };

    // Cálculos globales de la obra seleccionada
    let granTotalDestajo = 0;
    let granTotalPagado = 0;

    return (
        <div className="space-y-8">
            {errorRed && (
                <div className="bg-red-50 border border-red-300 text-red-700 px-4 py-3 rounded-lg text-xs font-bold flex items-center justify-between">
                    <span>⚠️ {errorRed}</span>
                    <button type="button" onClick={() => setErrorRed(null)} className="text-red-500 hover:text-red-800 ml-3">✕</button>
                </div>
            )}

            {/* Selector de Obra */}
            <div className="bg-gray-900 p-4 rounded text-white flex gap-4 items-center shadow">
                <h2 className="font-bold text-lg">Control de Taller y Nómina</h2>
                <select
                    className="flex-1 p-2 border border-gray-700 bg-gray-800 text-white rounded"
                    value={obraActivaId}
                    onChange={e => setObraActivaId(e.target.value)}
                    disabled={cargando}
                >
                    <option value="">
                        {cargando ? 'Cargando obras desde la nube...' : '-- Seleccione una Obra para controlar avances --'}
                    </option>
                    {obras.map(o => <option key={o.id} value={o.id}>{o.nombre} ({o.cliente})</option>)}
                </select>
            </div>

            {obraActiva && (
                <>
                    {/* TABLA 1: AVANCE FÍSICO (ESTATUS DE FABRICACIÓN) */}
                    <div className="bg-white p-5 rounded border border-gray-200 shadow-sm">
                        <h3 className="font-bold text-gray-800 mb-4 border-b pb-2 text-lg">1. Avance Físico y Montaje</h3>
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-sm">
                                <thead className="bg-gray-100 border-b">
                                    <tr>
                                        <th className="p-3 text-gray-700 font-bold">Elemento / Modelo</th>
                                        <th className="p-3 text-center text-gray-700 font-bold">Meta Total</th>
                                        <th className="p-3 text-center text-yellow-700 font-bold bg-yellow-50">En Fabricación</th>
                                        <th className="p-3 text-center text-blue-700 font-bold bg-blue-50">Terminados (Taller)</th>
                                        <th className="p-3 text-center text-green-700 font-bold bg-green-50">Instalados (Obra)</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-200">
                                    {obraActiva.elementos.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-gray-500">No hay elementos en esta obra.</td></tr>}
                                    {obraActiva.elementos.map(el => {
                                        const mod = modelos.find(m => m.id === el.modeloId);
                                        return (
                                            <tr key={el.id} className="hover:bg-gray-50 transition-colors">
                                                <td className="p-3 font-medium text-gray-800">{mod?.nombre}</td>
                                                <td className="p-3 text-center font-bold text-gray-900">{el.cantidad} pz</td>
                                                <td className="p-3 text-center bg-yellow-50/50">
                                                    <input type="number" min="0" className="w-16 p-1 border rounded text-center font-bold text-yellow-700"
                                                        value={el.cantFabricacion || 0} onChange={e => actualizarAvance(el.id, 'cantFabricacion', Number(e.target.value))} />
                                                </td>
                                                <td className="p-3 text-center bg-blue-50/50">
                                                    <input type="number" min="0" className="w-16 p-1 border rounded text-center font-bold text-blue-700"
                                                        value={el.cantTerminados || 0} onChange={e => actualizarAvance(el.id, 'cantTerminados', Number(e.target.value))} />
                                                </td>
                                                <td className="p-3 text-center bg-green-50/50">
                                                    <input type="number" min="0" className="w-16 p-1 border rounded text-center font-bold text-green-700"
                                                        value={el.cantInstalados || 0} onChange={e => actualizarAvance(el.id, 'cantInstalados', Number(e.target.value))} />
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    {/* TABLA 2: AVANCE FINANCIERO (PAGOS A HERREROS) */}
                    <div className="bg-white p-5 rounded border border-gray-200 shadow-sm">
                        <h3 className="font-bold text-gray-800 mb-4 border-b pb-2 text-lg">2. Liquidación de Destajos (Avance Financiero)</h3>
                        <div className="overflow-x-auto mb-6">
                            <table className="w-full text-left text-sm">
                                <thead className="bg-gray-800 text-white border-b">
                                    <tr>
                                        <th className="p-3 font-bold">Elemento / Modelo</th>
                                        <th className="p-3 text-center font-bold">Meta Total</th>
                                        <th className="p-3 text-right font-bold text-gray-300">P.U. Destajo (1 pz)</th>
                                        <th className="p-3 text-center font-bold text-amber-300 bg-gray-700/80">P.U. Manual (1 pz)</th>
                                        <th className="p-3 text-center font-bold text-green-300 bg-gray-700">Pzas Pagadas</th>
                                        <th className="p-3 text-right font-bold text-blue-300">Monto Abonado</th>
                                        <th className="p-3 text-right font-bold text-red-300">Saldo Pendiente</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-200">
                                    {obraActiva.elementos.map(el => {
                                        const mod = modelos.find(m => m.id === el.modeloId);

                                        // Calcular el Precio Unitario (P.U.) de Destajo por 1 sola pieza con base en acero
                                        let destajoCalculado = 0;
                                        mod?.receta.forEach(req => {
                                            const mat = materiales.find(m => m.id === req.materialId);
                                            const longitudVenta = mat?.longitudTramo || 6;
                                            const precioObj = obraActiva.preciosFactura.find(p => p.materialId === req.materialId);
                                            const precioPorTramo = precioObj ? precioObj.costoRealPorMetro : 0;
                                            destajoCalculado += (req.cantidadMetros * (precioPorTramo / longitudVenta));
                                        });

                                        const tienePrecioManual =
                                            typeof el.precioDestajoManual === 'number' && el.precioDestajoManual > 0;
                                        const destajoUnitario = tienePrecioManual
                                            ? el.precioDestajoManual!
                                            : destajoCalculado;

                                        const totalAPagar = destajoUnitario * el.cantidad;
                                        const pzasPagadas = el.cantPagados || 0;
                                        const montoPagado = destajoUnitario * pzasPagadas;
                                        const saldoPendiente = totalAPagar - montoPagado;

                                        granTotalDestajo += totalAPagar;
                                        granTotalPagado += montoPagado;

                                        return (
                                            <tr key={el.id} className="hover:bg-gray-50">
                                                <td className="p-3 font-medium text-gray-800">{mod?.nombre}</td>
                                                <td className="p-3 text-center font-bold text-gray-600">{el.cantidad} pz</td>
                                                <td className={`p-3 text-right ${tienePrecioManual ? 'text-gray-400 line-through' : 'text-gray-600 font-medium'}`}>
                                                    ${destajoCalculado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                                </td>
                                                <td className="p-3 text-center bg-amber-50/60">
                                                    <div className="inline-flex items-center border border-amber-300 rounded bg-white px-2 py-0.5 shadow-inner focus-within:ring-2 focus-within:ring-amber-400">
                                                        <span className="text-amber-700 font-bold text-xs mr-1">$</span>
                                                        <input
                                                            type="number"
                                                            step="0.01"
                                                            min="0"
                                                            placeholder={destajoCalculado.toFixed(2)}
                                                            className="w-24 text-right font-bold text-amber-800 bg-transparent outline-none text-sm placeholder:text-gray-300 placeholder:font-normal"
                                                            value={el.precioDestajoManual ?? ''}
                                                            onChange={e => actualizarPrecioManual(el.id, e.target.value)}
                                                            title="Deja vacío para usar el P.U. Destajo calculado automáticamente"
                                                        />
                                                    </div>
                                                </td>
                                                <td className="p-3 text-center bg-gray-100">
                                                    <input type="number" min="0" max={el.cantidad} className="w-16 p-1 border border-gray-400 rounded text-center font-black text-green-700 shadow-inner"
                                                        value={pzasPagadas} onChange={e => actualizarAvance(el.id, 'cantPagados', Number(e.target.value))} />
                                                </td>
                                                <td className="p-3 text-right font-bold text-blue-700">${montoPagado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                <td className="p-3 text-right font-bold text-red-600">${saldoPendiente.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* RESUMEN FINANCIERO */}
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <div className="bg-gray-100 p-4 rounded text-center border">
                                <p className="text-sm text-gray-600 font-bold mb-1">Costo Total del Contrato (Mano de Obra)</p>
                                <p className="text-xl font-black text-gray-800">${granTotalDestajo.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                            </div>
                            <div className="bg-green-50 p-4 rounded text-center border border-green-200">
                                <p className="text-sm text-green-700 font-bold mb-1">Monto Total Pagado</p>
                                <p className="text-xl font-black text-green-700">${granTotalPagado.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                            </div>
                            <div className="bg-red-50 p-4 rounded text-center border border-red-200">
                                <p className="text-sm text-red-700 font-bold mb-1">Deuda Pendiente (Saldo Taller)</p>
                                <p className="text-xl font-black text-red-700">${(granTotalDestajo - granTotalPagado).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                            </div>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
}