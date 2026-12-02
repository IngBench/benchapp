import { useState } from 'react';
import { doc, setDoc, updateDoc, deleteDoc, deleteField } from 'firebase/firestore';
import { db } from '../firebase';
import { useErpData } from '../context/ErpDataContext';
import { compressImageToBase64 } from '../utils/imageCompressor';
import { getErrorMessage } from '../utils/errors';
import type { ModeloHerreria, MaterialRequerido } from '../types';

export default function ModelosHerreria() {
    // MATERIALES Y MODELOS COMPARTIDOS DESDE CONTEXTO ERP (evita listeners duplicados)
    const { materiales, modelos } = useErpData();

    const [nombre, setNombre] = useState('');
    const [receta, setReceta] = useState<MaterialRequerido[]>([]);
    const [matId, setMatId] = useState('');
    const [cantidad, setCantidad] = useState('');
    const [imagenBase64, setImagenBase64] = useState<string | undefined>(undefined);
    const [procesandoImagen, setProcesandoImagen] = useState(false);
    const [errorImagen, setErrorImagen] = useState<string | null>(null);
    const [imagenLightbox, setImagenLightbox] = useState<{ src: string; titulo: string } | null>(null);

    // Estado para controlar la edición
    const [editandoId, setEditandoId] = useState<string | null>(null);

    const manejarSeleccionImagen = async (file: File | undefined) => {
        if (!file) return;
        setErrorImagen(null);
        setProcesandoImagen(true);
        try {
            const comprimida = await compressImageToBase64(file);
            setImagenBase64(comprimida);
        } catch (err: unknown) {
            console.error('Error comprimiendo imagen de modelo:', err);
            setErrorImagen(getErrorMessage(err, 'No se pudo procesar la imagen seleccionada.'));
        } finally {
            setProcesandoImagen(false);
        }
    };

    const agregarMaterial = () => {
        if (!matId || !cantidad) return;
        setReceta([...receta, { materialId: matId, cantidadMetros: Number(cantidad) }]);
        setMatId('');
        setCantidad('');
    };

    const quitarMaterialDeReceta = (index: number) => {
        setReceta(receta.filter((_, i) => i !== index));
    };

    // Guardar o actualizar modelo
    const guardarModelo = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!nombre.trim()) {
            alert('Por favor asigna un nombre al modelo.');
            return;
        }
        if (receta.length === 0) {
            alert('La receta debe incluir al menos un material de acero.');
            return;
        }

        try {
            if (editandoId) {
                await updateDoc(doc(db, 'modelos', editandoId), {
                    nombre: nombre.trim(),
                    receta,
                    imagenBase64: imagenBase64 ?? deleteField(),
                });
                setEditandoId(null);
            } else {
                const nuevoId = Date.now().toString();
                const nuevoModelo: ModeloHerreria = {
                    id: nuevoId,
                    nombre: nombre.trim(),
                    receta,
                    ...(imagenBase64 ? { imagenBase64 } : {}),
                };
                await setDoc(doc(db, 'modelos', nuevoId), nuevoModelo);
            }

            setNombre('');
            setReceta([]);
            setImagenBase64(undefined);
            setErrorImagen(null);
        } catch (error: unknown) {
            console.error('Error al guardar el modelo en la nube:', error);
            alert(getErrorMessage(error, 'Hubo un error al sincronizar con el servidor.'));
        }
    };

    const cargarParaEditar = (modelo: ModeloHerreria) => {
        setNombre(modelo.nombre);
        setReceta(modelo.receta);
        setImagenBase64(modelo.imagenBase64);
        setErrorImagen(null);
        setEditandoId(modelo.id);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    };

    const cancelarEdicion = () => {
        setNombre('');
        setReceta([]);
        setImagenBase64(undefined);
        setErrorImagen(null);
        setEditandoId(null);
        setMatId('');
        setCantidad('');
    };

    // Eliminar modelo
    const eliminarModelo = async (id: string) => {
        if (confirm('¿Estás seguro de dar de baja este modelo del catálogo?')) {
            try {
                await deleteDoc(doc(db, 'modelos', id));
                if (editandoId === id) cancelarEdicion();
            } catch (error) {
                console.error('Error al eliminar el modelo:', error);
                alert('No se pudo eliminar el registro del servidor.');
            }
        }
    };

    return (
        <div className="space-y-6">
            <div className={`p-6 rounded-lg border shadow-sm ${editandoId ? 'bg-yellow-50 border-yellow-300' : 'bg-white border-gray-200'}`}>
                <div className="flex justify-between items-center mb-4">
                    <h3 className="text-lg font-bold text-gray-800 flex items-center gap-2">
                        <span>📐</span>
                        {editandoId ? 'Modificar Receta Existente' : 'Armar Explosión de Insumos (Volumetría de Modelo)'}
                    </h3>
                    {editandoId && (
                        <button onClick={cancelarEdicion} className="text-xs bg-gray-500 text-white px-3 py-1.5 rounded hover:bg-gray-600 font-bold">
                            Cancelar Edición
                        </button>
                    )}
                </div>

                <div className="grid grid-cols-1 md:grid-cols-12 gap-4 mb-4 items-start">
                    <div className="md:col-span-8">
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Nombre del Elemento / Modelo (Ej. Zaguán PTR 2x2, Reja Tipo A...)</label>
                        <input
                            type="text"
                            placeholder="Escribe el nombre del modelo..."
                            className="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded text-sm bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500"
                            value={nombre}
                            onChange={e => setNombre(e.target.value)}
                        />
                    </div>

                    {/* Carga de imagen / plano del modelo */}
                    <div className="md:col-span-4">
                        <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1">Imagen / Plano del Modelo (Opcional)</label>
                        <div className="flex items-center gap-3 p-2 border border-gray-200 dark:border-gray-700 rounded-lg bg-gray-50 dark:bg-gray-800/60">
                            <button
                                type="button"
                                onClick={() => {
                                    if (imagenBase64) {
                                        setImagenLightbox({ src: imagenBase64, titulo: nombre || 'Vista previa del modelo' });
                                    }
                                }}
                                className={`w-12 h-12 rounded-lg border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-900 flex items-center justify-center overflow-hidden flex-shrink-0 ${
                                    imagenBase64 ? 'cursor-zoom-in' : 'cursor-default'
                                }`}
                                title={imagenBase64 ? 'Clic para ampliar' : 'Sin imagen'}
                            >
                                {imagenBase64 ? (
                                    <img src={imagenBase64} alt="Vista previa" className="w-full h-full object-cover" />
                                ) : (
                                    <span className="text-lg text-gray-400 dark:text-gray-500">📐</span>
                                )}
                            </button>
                            <div className="flex flex-col gap-1 flex-1 min-w-0">
                                <label
                                    className={`text-center text-[11px] font-bold py-1.5 px-2.5 rounded-lg transition-colors cursor-pointer ${
                                        procesandoImagen
                                            ? 'bg-gray-400 text-white cursor-wait'
                                            : 'bg-blue-600 hover:bg-blue-700 text-white'
                                    }`}
                                >
                                    {procesandoImagen ? '⏳ Comprimiendo...' : imagenBase64 ? '📷 Cambiar imagen' : '📷 Subir imagen'}
                                    <input
                                        type="file"
                                        accept="image/*"
                                        hidden
                                        disabled={procesandoImagen}
                                        onChange={e => {
                                            const file = e.target.files?.[0];
                                            e.target.value = '';
                                            manejarSeleccionImagen(file);
                                        }}
                                    />
                                </label>
                                {imagenBase64 && (
                                    <button
                                        type="button"
                                        disabled={procesandoImagen}
                                        onClick={() => {
                                            setImagenBase64(undefined);
                                            setErrorImagen(null);
                                        }}
                                        className="text-[11px] font-bold text-red-600 dark:text-red-400 hover:underline text-left cursor-pointer"
                                    >
                                        🗑️ Quitar imagen
                                    </button>
                                )}
                            </div>
                        </div>
                        {errorImagen && (
                            <p className="text-[11px] font-semibold text-red-600 dark:text-red-400 mt-1">
                                ⚠️ {errorImagen}
                            </p>
                        )}
                    </div>
                </div>

                {/* Selección de material del catálogo */}
                <div className="flex flex-wrap gap-2 items-end mb-4 bg-gray-100 p-4 rounded-lg border border-gray-200">
                    <div className="flex-1 min-w-[240px]">
                        <label className="block text-xs font-bold text-gray-700 mb-1">
                            Perfil Requerido (Catálogo de Materiales)
                        </label>
                        <select
                            className="w-full p-2 border border-gray-300 rounded text-sm bg-white focus:ring-2 focus:ring-blue-500"
                            value={matId}
                            onChange={e => setMatId(e.target.value)}
                        >
                            <option value="">-- Selecciona un perfil del catálogo ({materiales.length} disponibles) --</option>
                            {materiales.map(m => (
                                <option key={m.id} value={m.id}>
                                    {m.nombre} {m.pesoPorMetro ? `(${m.pesoPorMetro} kgs/ml)` : ''}
                                </option>
                            ))}
                        </select>
                        {materiales.length === 0 && (
                            <p className="text-xs text-amber-700 mt-1">
                                ⚠️ No hay materiales registrados. Ve a <strong>Almacén y Compras</strong> y haz clic en <strong>"Catálogo de Materiales"</strong> para registrarlos.
                            </p>
                        )}
                    </div>
                    <div className="w-36">
                        <label className="block text-xs font-bold text-gray-700 mb-1">Metros Lineales (ml)</label>
                        <input
                            type="number"
                            step="0.01"
                            placeholder="0.00"
                            className="w-full p-2 border border-gray-300 rounded text-sm font-bold text-blue-800"
                            value={cantidad}
                            onChange={e => setCantidad(e.target.value)}
                        />
                    </div>
                    <button
                        type="button"
                        onClick={agregarMaterial}
                        className="bg-gray-800 hover:bg-gray-900 text-white font-bold py-2 px-5 rounded text-sm transition-colors shadow"
                    >
                        + Añadir
                    </button>
                </div>

                <div className="mb-4">
                    <label className="block text-xs font-bold text-gray-500 uppercase tracking-wide mb-1">Insumos de la Receta:</label>
                    <ul className="space-y-1.5 text-sm text-gray-700 bg-white p-3 rounded-lg border border-gray-200">
                        {receta.length === 0 && <li className="text-gray-400 italic text-xs">No hay insumos agregados a este modelo.</li>}
                        {receta.map((r, i) => {
                            const mat = materiales.find(m => m.id === r.materialId);
                            return (
                                <li key={i} className="flex justify-between items-center border-b border-gray-100 pb-1.5 text-sm">
                                    <span>
                                        <strong className="text-gray-800">{mat?.nombre || 'Perfil'}</strong>{' '}
                                        {mat?.pesoPorMetro ? <span className="text-blue-600 text-xs">({mat.pesoPorMetro} kgs/ml)</span> : null}{' '}
                                        <span className="text-gray-500 font-semibold">— {r.cantidadMetros} ml</span>
                                    </span>
                                    <button onClick={() => quitarMaterialDeReceta(i)} className="text-red-500 hover:text-red-700 font-bold px-2 text-sm">✕</button>
                                </li>
                            );
                        })}
                    </ul>
                </div>

                <button
                    onClick={guardarModelo}
                    className={`w-full font-bold py-2.5 rounded-lg text-white shadow transition-colors ${editandoId ? 'bg-yellow-600 hover:bg-yellow-700' : 'bg-blue-600 hover:bg-blue-700'}`}
                >
                    {editandoId ? 'Guardar Cambios del Modelo' : 'Guardar Nuevo Modelo Estructural'}
                </button>
            </div>

            {/* Listado de modelos */}
            <div className="overflow-x-auto bg-white rounded-lg border border-gray-200 shadow-sm">
                <div className="p-3 bg-gray-50 border-b border-gray-200 font-bold text-xs uppercase tracking-wider text-gray-600">
                    Modelos Registrados ({modelos.length})
                </div>
                <table className="w-full text-left text-sm">
                    <thead className="bg-gray-100 dark:bg-gray-800 text-xs uppercase text-gray-600 dark:text-gray-300">
                        <tr>
                            <th className="p-3 border-b dark:border-gray-700 w-16 text-center">Imagen</th>
                            <th className="p-3 border-b dark:border-gray-700">Elemento Fabricado</th>
                            <th className="p-3 border-b dark:border-gray-700">Insumos Contemplados</th>
                            <th className="p-3 border-b dark:border-gray-700 text-center w-32">Acciones</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                        {modelos.length === 0 ? (
                            <tr><td colSpan={4} className="p-6 text-center text-gray-400 italic">Sin modelos registrados todavía.</td></tr>
                        ) : (
                            modelos.map(m => (
                                <tr key={m.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/60">
                                    <td className="p-2.5 text-center">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                if (m.imagenBase64) {
                                                    setImagenLightbox({ src: m.imagenBase64, titulo: m.nombre });
                                                }
                                            }}
                                            className={`w-10 h-10 rounded-lg border border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-800 inline-flex items-center justify-center overflow-hidden ${
                                                m.imagenBase64 ? 'cursor-zoom-in hover:ring-2 hover:ring-blue-500' : 'cursor-default'
                                            }`}
                                            title={m.imagenBase64 ? 'Ver imagen ampliada' : 'Sin imagen'}
                                        >
                                            {m.imagenBase64 ? (
                                                <img src={m.imagenBase64} alt={m.nombre} className="w-full h-full object-cover" />
                                            ) : (
                                                <span className="text-base text-gray-400 dark:text-gray-500">📐</span>
                                            )}
                                        </button>
                                    </td>
                                    <td className="p-3 font-bold text-gray-800 dark:text-gray-100">{m.nombre}</td>
                                    <td className="p-3 text-xs text-gray-600 dark:text-gray-300">
                                        {m.receta.map(r => {
                                            const mat = materiales.find(mat => mat.id === r.materialId);
                                            return `${mat?.nombre || 'Perfil'} (${r.cantidadMetros}m)`;
                                        }).join(', ')}
                                    </td>
                                    <td className="p-3 text-center space-x-1">
                                        <button onClick={() => cargarParaEditar(m)} className="bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/60 px-2.5 py-1 rounded font-bold text-xs transition-colors">
                                            Editar
                                        </button>
                                        <button onClick={() => eliminarModelo(m.id)} className="bg-red-50 dark:bg-red-950/50 text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-900/60 px-2.5 py-1 rounded font-bold text-xs transition-colors">
                                            Borrar
                                        </button>
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>
            </div>

            {/* MODAL LIGHTBOX PARA IMAGEN AMPLIADA */}
            {imagenLightbox && (
                <div
                    onClick={() => setImagenLightbox(null)}
                    className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
                >
                    <div
                        onClick={e => e.stopPropagation()}
                        className="bg-white dark:bg-gray-900 rounded-2xl shadow-2xl max-w-3xl w-full overflow-hidden border border-gray-200 dark:border-gray-700"
                    >
                        <div className="px-4 py-3 border-b border-gray-200 dark:border-gray-700 flex justify-between items-center">
                            <h4 className="font-bold text-sm text-gray-900 dark:text-white truncate pr-4">
                                📐 {imagenLightbox.titulo}
                            </h4>
                            <button
                                type="button"
                                onClick={() => setImagenLightbox(null)}
                                className="text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-white font-bold px-2 py-1 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 cursor-pointer"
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
