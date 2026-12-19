import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  getFirestore,
  initializeFirestore,
  doc,
  getDocFromServer,
  setLogLevel,
  type Firestore
} from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

// Suppress internal gRPC idle stream disconnection messages in Node.js & browser
setLogLevel('silent');

// Initialize Firebase for project: moinbattle
const app = !getApps().length ? initializeApp(firebaseConfig) : getApp();

// Connect to the project's (default) Firestore database shared with the Android User App
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId || 'moinbattle';
export const FIREBASE_STORAGE_BUCKET = firebaseConfig.storageBucket || 'moinbattle.firebasestorage.app';
const configuredDbId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;
export const DATABASE_ID =
  !configuredDbId || configuredDbId === '(default)' ? '(default)' : configuredDbId;
export const FIRESTORE_DATABASE_ID = DATABASE_ID;

function initFirestoreClient(): Firestore {
  const dbIdArg = DATABASE_ID === '(default)' ? undefined : DATABASE_ID;
  if (typeof window !== 'undefined') {
    try {
      return dbIdArg
        ? initializeFirestore(app, { experimentalAutoDetectLongPolling: true }, dbIdArg)
        : initializeFirestore(app, { experimentalAutoDetectLongPolling: true });
    } catch {
      // Already initialized (e.g., module reload) -> reuse existing Firestore instance
    }
  }
  return dbIdArg ? getFirestore(app, dbIdArg) : getFirestore(app);
}

export const db = initFirestoreClient();
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Connection testing routine as required by Firebase skill
export async function testConnection() {
  if (typeof window === 'undefined') return;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    console.log('[Firebase] Connected to moinbattle Firestore database:', DATABASE_ID);
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('[Firebase] Client is offline or Firestore config needs attention:', error.message);
    }
  }
}

// Initial test trigger only in browser environment
if (typeof window !== 'undefined') {
  testConnection();
}
