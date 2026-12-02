import { initializeApp, getApps } from "firebase/app";
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  type Firestore
} from "firebase/firestore";
import { getAuth, createUserWithEmailAndPassword, signOut } from "firebase/auth";

export const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyA3fj71UAECy-6xQumx3Kxbh8vp0Jv_VdE",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "benchapp-30666.firebaseapp.com",
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID || "benchapp-30666",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || "benchapp-30666.firebasestorage.app",
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID || "707386659062",
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:707386659062:web:c2db797a37f52f2c2edcd7"
};

// Inicializar Firebase
const app = initializeApp(firebaseConfig);

// Inicializar Firestore con caché persistente multi-pestaña para reducir lecturas facturables y acelerar cargas
let firestoreInstance: Firestore;
try {
  firestoreInstance = initializeFirestore(app, {
    localCache: persistentLocalCache({
      tabManager: persistentMultipleTabManager()
    })
  });
} catch {
  firestoreInstance = getFirestore(app);
}

// Exportar la Base de Datos y la Autenticación para usarlas en toda la app
export const db = firestoreInstance;
export const auth = getAuth(app);

// Helper para crear un nuevo usuario en Firebase Auth sin cerrar la sesión actual del administrador
export const registrarNuevoUsuarioAuth = async (email: string, pass: string) => {
  const secondaryAppName = "BenchAppAuthAdmin";
  const existingApp = getApps().find(a => a.name === secondaryAppName);
  const secondaryApp = existingApp || initializeApp(firebaseConfig, secondaryAppName);
  const secondaryAuth = getAuth(secondaryApp);
  
  const userCredential = await createUserWithEmailAndPassword(secondaryAuth, email, pass);
  await signOut(secondaryAuth);
  return userCredential.user;
};
