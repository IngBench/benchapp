import { createContext, useContext, useState, useEffect, type ReactNode } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import type { Obra, Material, ModeloHerreria, UsuarioERP, ModuloApp } from '../types';

interface ErpDataContextValue {
  obras: Obra[];
  materiales: Material[];
  modelos: ModeloHerreria[];
  cargandoObras: boolean;
  cargandoCatalogos: boolean;
  errorDatos: string | null;
}

const ErpDataContext = createContext<ErpDataContextValue>({
  obras: [],
  materiales: [],
  modelos: [],
  cargandoObras: true,
  cargandoCatalogos: true,
  errorDatos: null,
});

interface ErpDataProviderProps {
  perfilUsuario: UsuarioERP;
  children: ReactNode;
}

function tieneAlgunPermiso(perfil: UsuarioERP, modulos: ModuloApp[]): boolean {
  if (!perfil.activo) return false;
  if (perfil.rol === 'Administrador') return true;
  return modulos.some((m) => perfil.permisos?.[m] === true);
}

/**
 * Proveedor compartido de colecciones base del ERP (obras, materiales, modelos).
 * Mantiene una sola suscripción en tiempo real por colección durante toda la sesión,
 * respetando exactamente los permisos definidos en firestore.rules y evitando
 * lecturas duplicadas al cambiar de pestaña.
 */
export function ErpDataProvider({ perfilUsuario, children }: ErpDataProviderProps) {
  const [obras, setObras] = useState<Obra[]>([]);
  const [materiales, setMateriales] = useState<Material[]>([]);
  const [modelos, setModelos] = useState<ModeloHerreria[]>([]);
  const [cargandoObras, setCargandoObras] = useState(true);
  const [cargandoCatalogos, setCargandoCatalogos] = useState(true);
  const [errorDatos, setErrorDatos] = useState<string | null>(null);

  const puedeLeerObras = tieneAlgunPermiso(perfilUsuario, [
    'obras',
    'almacen',
    'fabricacion',
    'presupuestos',
    'facturacion',
    'reportes',
  ]);
  const puedeLeerMateriales = tieneAlgunPermiso(perfilUsuario, [
    'materiales',
    'catalogo',
    'almacen',
    'obras',
    'presupuestos',
    'fabricacion',
  ]);
  const puedeLeerModelos = tieneAlgunPermiso(perfilUsuario, [
    'catalogo',
    'materiales',
    'almacen',
    'obras',
    'presupuestos',
    'fabricacion',
  ]);

  useEffect(() => {
    const unsubs: (() => void)[] = [];

    if (puedeLeerObras) {
      unsubs.push(
        onSnapshot(
          collection(db, 'obras'),
          (snap) => {
            setObras(snap.docs.map((d) => ({ ...d.data(), id: d.id } as Obra)));
            setCargandoObras(false);
            setErrorDatos(null);
          },
          (err) => {
            console.error('Error escuchando obras (ErpDataContext):', err);
            setErrorDatos('No se pudo sincronizar obras desde la nube.');
            setCargandoObras(false);
          }
        )
      );
    } else {
      setObras([]);
      setCargandoObras(false);
    }

    if (puedeLeerMateriales) {
      unsubs.push(
        onSnapshot(
          collection(db, 'materiales'),
          (snap) => {
            setMateriales(snap.docs.map((d) => ({ ...d.data(), id: d.id } as Material)));
            setCargandoCatalogos(false);
          },
          (err) => {
            console.error('Error escuchando materiales (ErpDataContext):', err);
            setCargandoCatalogos(false);
          }
        )
      );
    } else {
      setMateriales([]);
      setCargandoCatalogos(false);
    }

    if (puedeLeerModelos) {
      unsubs.push(
        onSnapshot(
          collection(db, 'modelos'),
          (snap) => {
            setModelos(snap.docs.map((d) => ({ ...d.data(), id: d.id } as ModeloHerreria)));
          },
          (err) => {
            console.error('Error escuchando modelos (ErpDataContext):', err);
          }
        )
      );
    } else {
      setModelos([]);
    }

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [puedeLeerObras, puedeLeerMateriales, puedeLeerModelos]);

  return (
    <ErpDataContext.Provider
      value={{
        obras,
        materiales,
        modelos,
        cargandoObras,
        cargandoCatalogos,
        errorDatos,
      }}
    >
      {children}
    </ErpDataContext.Provider>
  );
}

export function useErpData() {
  return useContext(ErpDataContext);
}
