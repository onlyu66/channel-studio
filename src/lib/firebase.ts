import { FirebaseApp, getApps, initializeApp } from 'firebase/app';
import { Auth, getAuth } from 'firebase/auth';
import {
  Firestore,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { getFirebaseOptimizationFlags } from '../config/firebase.config';

export const FIREBASE_PROJECT_ID: string = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID: string =
  (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId || '(default)';

function initFirebaseClientApp(): FirebaseApp {
  const existing = getApps();
  if (existing.length > 0) {
    return existing[0];
  }
  return initializeApp(firebaseConfig);
}

export const app: FirebaseApp = initFirebaseClientApp();

function initFirestoreInstance(firebaseApp: FirebaseApp, databaseId: string): Firestore {
  const flags = getFirebaseOptimizationFlags();
  const hasIndexedDb =
    typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';

  if (flags.enablePersistentLocalCache && hasIndexedDb) {
    try {
      return initializeFirestore(
        firebaseApp,
        {
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager()
          })
        },
        databaseId
      );
    } catch {
      // Nếu đã khởi tạo trước đó trong cùng phiên thì lấy instance hiện có
      return getFirestore(firebaseApp, databaseId);
    }
  }

  return getFirestore(firebaseApp, databaseId);
}

export let db: Firestore = initFirestoreInstance(app, FIRESTORE_DATABASE_ID);
export const auth: Auth = getAuth(app);

/**
 * Khôi phục lại kết nối Firestore nếu client từng bị đóng (terminated) trước đó
 */
export function reinitializeFirestoreClient(): Firestore {
  try {
    db = initializeFirestore(
      app,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager()
        })
      },
      FIRESTORE_DATABASE_ID
    );
  } catch {
    db = getFirestore(app, FIRESTORE_DATABASE_ID);
  }
  return db;
}

/**
 * Xóa dữ liệu bộ nhớ đệm cục bộ nhạy cảm khi đăng xuất (Mục 3.7)
 * Không gọi terminate(db) trên singleton đang sống của SPA để tránh lỗi
 * "The client has already been terminated" khi người dùng đăng nhập lại ngay trên cùng tab.
 */
export async function clearFirestoreLocalCacheOnLogout(): Promise<void> {
  try {
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem('channel_studio_local_workspace_v1');
      window.localStorage.removeItem('channel_studio_diagnostic_logs_v1');
      window.localStorage.removeItem('channel_studio_unsaved_outputs_buffer_v1');
      window.localStorage.removeItem('channel_studio_google_drive_session_v1');
      window.sessionStorage?.clear();
    }
  } catch {
    // ignore storage errors
  }
}
