import { initializeApp } from "firebase/app";
import { CustomProvider, initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getAI, GoogleAIBackend } from "firebase/ai";
import { initializeFirestore, persistentLocalCache, persistentMultipleTabManager } from "firebase/firestore";
import { getAuth } from "firebase/auth";
import { createDevAppCheckTokenFetcher } from "./appCheckDev";

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

export const app = initializeApp(firebaseConfig);

// App Check is required by Firebase AI Logic. In dev, we coalesce calls and back off on 429s
// while printing a single actionable registration command to the console.
export const appCheck = import.meta.env.DEV
  ? (() => {
      const fetcher = createDevAppCheckTokenFetcher({
        projectId: firebaseConfig.projectId ?? "",
        appId: firebaseConfig.appId ?? "",
        apiKey: firebaseConfig.apiKey ?? "",
        configuredToken: import.meta.env.VITE_APPCHECK_DEBUG_TOKEN,
      });
      return initializeAppCheck(app, {
        provider: new CustomProvider({
          getToken: () => fetcher.getToken(),
        }),
        isTokenAutoRefreshEnabled: false,
      });
    })()
  : initializeAppCheck(app, {
      provider: new ReCaptchaEnterpriseProvider(
        import.meta.env.VITE_RECAPTCHA_ENTERPRISE_KEY ?? "missing-key",
      ),
      isTokenAutoRefreshEnabled: true,
    });

export const ai = getAI(app, { backend: new GoogleAIBackend() });

// Offline persistence is the heart of the sync story: writes queue locally and flush on reconnect.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

export const auth = getAuth(app);
