/**
 * 本番ビルド時の環境変数。
 * deploy/build.mjs から各プロジェクトの build に渡されます。
 *
 * RUNWITH_APP_URL: app.runwith.shigotoku.com（本番）
 */
export const RUNWITH_APP_URL = 'https://app.runwith.shigotoku.com';
export const BUZZIT_APP_URL = 'https://app.buzzit.shigotoku.com';
export const CLIPIT_APP_URL = 'https://app.clipit.shigotoku.com';
export const SHAPEIT_APP_URL = 'https://app.shapeit.shigotoku.com';
export const DECKIT_APP_URL = 'https://app.deckit.shigotoku.com';
export const WRAPIT_APP_URL = 'https://app.wrapit.shigotoku.com';
export const RAISEIT_APP_URL = 'https://app.raiseit.shigotoku.com';
export const PREDECK_APP_URL = 'https://app.predeck.shigotoku.com';
export const CORPORATE_URL = 'https://shigotoku.com';
export const RUNWITH_LP_URL = 'https://shigotoku.com/runwith';
export const BUZZIT_LP_URL = 'https://shigotoku.com/buzzit';
export const CLIPIT_LP_URL = 'https://shigotoku.com/clipit';
export const SHAPEIT_LP_URL = 'https://shigotoku.com/shapeit';
export const DECKIT_LP_URL = 'https://shigotoku.com/deckit';
export const WRAPIT_LP_URL = 'https://shigotoku.com/wrapit';

/** GA4 測定 ID（未設定時は計測タグを出力しない） */
export const GA_MEASUREMENT_ID = process.env.PUBLIC_GA_MEASUREMENT_ID ?? '';

/**
 * BuzzIt 専用（shigotoku-buzzit-prod）。旧 shigotoku-prod とは独立。
 * Web API キーはコミットしない: ビルド時に環境変数 BUZZIT_FIREBASE_API_KEY で渡す
 * （Firebase Console → プロジェクト設定 → Web アプリ。GitHub Environment の変数として保持）。
 */
export const BUZZIT_FIREBASE = {
  apiKey: process.env.BUZZIT_FIREBASE_API_KEY ?? '',
  authDomain: 'shigotoku-buzzit-prod.firebaseapp.com',
  projectId: 'shigotoku-buzzit-prod',
  storageBucket: 'shigotoku-buzzit-prod.firebasestorage.app',
  messagingSenderId: '194095220768',
  appId: '1:194095220768:web:51d367e6724d17b54f1445',
};

/** BuzzIt アプリ専用 GA4（コーポレート/LP の GA_MEASUREMENT_ID とは別。プロパティ 567004739） */
export const BUZZIT_GA_MEASUREMENT_ID = 'G-JD9J8PELR8';

/** ランウィズ専用（shigotoku-runwith-prod） */
export const RUNWITH_FIREBASE = {
  apiKey: 'AIzaSyBtF2OFFtr8aWFli-GPhTc7KfpxFAvSuhY',
  authDomain: 'shigotoku-runwith-prod.firebaseapp.com',
  projectId: 'shigotoku-runwith-prod',
  storageBucket: 'shigotoku-runwith-prod.firebasestorage.app',
  messagingSenderId: '117117503874',
  appId: '1:117117503874:web:58300b18c09acdbbfbe79b',
};

/** クリッピット専用（shigotoku-clipit-prod-ad9ee / meditoku.jp@gmail.com） */
export const CLIPIT_FIREBASE = {
  apiKey: 'AIzaSyApVwjoPSTnnciLZ30xm6g5xjF4T_10BvQ',
  authDomain: 'shigotoku-clipit-prod-ad9ee.firebaseapp.com',
  projectId: 'shigotoku-clipit-prod-ad9ee',
  storageBucket: 'shigotoku-clipit-prod-ad9ee.firebasestorage.app',
  messagingSenderId: '40045424162',
  appId: '1:40045424162:web:ecae24ef2b4ae6b211e47b',
};

/** ShapeIt 専用（shigotoku-shapeit-prod / meditoku.jp@gmail.com） */
export const SHAPEIT_FIREBASE = {
  apiKey: 'AIzaSyCTwpIDqlFesxKzrwszEp4l-LRzHaUZRBw',
  authDomain: 'shigotoku-shapeit-prod.firebaseapp.com',
  projectId: 'shigotoku-shapeit-prod',
  storageBucket: 'shigotoku-shapeit-prod.firebasestorage.app',
  messagingSenderId: '379009375324',
  appId: '1:379009375324:web:bfeb626a2e22a4dd1e5a99',
};

/** DeckIt 専用（shigotoku-deckit-prod 作成後に Console の値で埋める） */
export const DECKIT_FIREBASE = {
  apiKey: process.env.DECKIT_FIREBASE_API_KEY ?? 'AIzaSyDVFKsBYRNNIoj6NTIj5vydvO3cfD4-ERs',
  authDomain: process.env.DECKIT_FIREBASE_AUTH_DOMAIN ?? 'shigotoku-deckit-prod.firebaseapp.com',
  projectId: process.env.DECKIT_FIREBASE_PROJECT_ID ?? 'shigotoku-deckit-prod',
  storageBucket:
    process.env.DECKIT_FIREBASE_STORAGE_BUCKET ?? 'shigotoku-deckit-prod.firebasestorage.app',
  messagingSenderId: process.env.DECKIT_FIREBASE_MESSAGING_SENDER_ID ?? '174186643296',
  appId: process.env.DECKIT_FIREBASE_APP_ID ?? '1:174186643296:web:687b7796001cb98c78a805',
};

/** WrapIt 専用（shigotoku-wrapit-prod）。公開 Web キー（秘密ではない） */
export const WRAPIT_FIREBASE = {
  apiKey: process.env.WRAPIT_FIREBASE_API_KEY ?? 'AIzaSyChE7qAlrPsT5zG9lQNxqFiFXtc3y5CbIM',
  authDomain: process.env.WRAPIT_FIREBASE_AUTH_DOMAIN ?? 'shigotoku-wrapit-prod.firebaseapp.com',
  projectId: process.env.WRAPIT_FIREBASE_PROJECT_ID ?? 'shigotoku-wrapit-prod',
  storageBucket:
    process.env.WRAPIT_FIREBASE_STORAGE_BUCKET ?? 'shigotoku-wrapit-prod.firebasestorage.app',
  messagingSenderId: process.env.WRAPIT_FIREBASE_MESSAGING_SENDER_ID ?? '389583286040',
  appId: process.env.WRAPIT_FIREBASE_APP_ID ?? '1:389583286040:web:31a4d8d8f2381ac1c3f86d',
};

/**
 * PreDeck 専用（shigotoku-predeck-prod）。プロジェクト作成後、Console の Web アプリ設定を
 * 環境変数 PREDECK_FIREBASE_* で渡す（キーをリポジトリに直書きしない）。
 */
export const PREDECK_FIREBASE = {
  apiKey: process.env.PREDECK_FIREBASE_API_KEY ?? 'AIzaSyAMFVJ0tp6F3R7ThZx4Igj_yhmacOfq2FA',
  authDomain: process.env.PREDECK_FIREBASE_AUTH_DOMAIN ?? 'shigotoku-predeck-prod.firebaseapp.com',
  projectId: process.env.PREDECK_FIREBASE_PROJECT_ID ?? 'shigotoku-predeck-prod',
  storageBucket: process.env.PREDECK_FIREBASE_STORAGE_BUCKET ?? 'shigotoku-predeck-prod.firebasestorage.app',
  messagingSenderId: process.env.PREDECK_FIREBASE_MESSAGING_SENDER_ID ?? '960489447480',
  appId: process.env.PREDECK_FIREBASE_APP_ID ?? '1:960489447480:web:9b3c46d10e4d5d539a86cd',
};

export const projectEnv = {
  'predeck-landing': {
    PUBLIC_APP_URL: PREDECK_APP_URL,
    PUBLIC_GA_MEASUREMENT_ID: GA_MEASUREMENT_ID,
  },
  'predeck-app': {
    VITE_PREDECK_API_URL: `/api`,
    VITE_FIREBASE_API_KEY: PREDECK_FIREBASE.apiKey,
    VITE_FIREBASE_AUTH_DOMAIN: PREDECK_FIREBASE.authDomain,
    VITE_FIREBASE_PROJECT_ID: PREDECK_FIREBASE.projectId,
    VITE_FIREBASE_STORAGE_BUCKET: PREDECK_FIREBASE.storageBucket,
    VITE_FIREBASE_MESSAGING_SENDER_ID: PREDECK_FIREBASE.messagingSenderId,
    VITE_FIREBASE_APP_ID: PREDECK_FIREBASE.appId,
  },
  'corporate-site': {
    PUBLIC_RUNWITH_APP_URL: RUNWITH_APP_URL,
    PUBLIC_BUZZIT_APP_URL: BUZZIT_APP_URL,
    PUBLIC_CLIPIT_APP_URL: CLIPIT_APP_URL,
    PUBLIC_SHAPEIT_APP_URL: SHAPEIT_APP_URL,
    PUBLIC_DECKIT_APP_URL: DECKIT_APP_URL,
    PUBLIC_PREDECK_APP_URL: PREDECK_APP_URL,
    PUBLIC_WRAPIT_APP_URL: WRAPIT_APP_URL,
    PUBLIC_RAISEIT_APP_URL: RAISEIT_APP_URL,
    PUBLIC_GA_MEASUREMENT_ID: GA_MEASUREMENT_ID,
    PUBLIC_FORMSPREE_FORM_ID: process.env.PUBLIC_FORMSPREE_FORM_ID ?? '',
  },
  'runwith-landing': {
    PUBLIC_APP_URL: RUNWITH_APP_URL,
    PUBLIC_GA_MEASUREMENT_ID: GA_MEASUREMENT_ID,
  },
  'buzzit-landing': {
    PUBLIC_APP_URL: BUZZIT_APP_URL,
    PUBLIC_CORPORATE_URL: `${CORPORATE_URL}/`,
    PUBLIC_GA_MEASUREMENT_ID: GA_MEASUREMENT_ID,
  },
  'clipit-landing': {
    PUBLIC_APP_URL: CLIPIT_APP_URL,
    PUBLIC_GA_MEASUREMENT_ID: GA_MEASUREMENT_ID,
  },
  'shapeit-landing': {
    PUBLIC_APP_URL: SHAPEIT_APP_URL,
    PUBLIC_GA_MEASUREMENT_ID: GA_MEASUREMENT_ID,
  },
  'deckit-landing': {
    PUBLIC_APP_URL: DECKIT_APP_URL,
    PUBLIC_GA_MEASUREMENT_ID: GA_MEASUREMENT_ID,
  },
  'wrapit-landing': {
    PUBLIC_APP_URL: WRAPIT_APP_URL,
    PUBLIC_GA_MEASUREMENT_ID: GA_MEASUREMENT_ID,
    PUBLIC_WRAPIT_FORMSPREE_FORM_ID: process.env.PUBLIC_WRAPIT_FORMSPREE_FORM_ID ?? '',
  },
  'raiseit-landing': {
    PUBLIC_APP_URL: RAISEIT_APP_URL,
    PUBLIC_CORPORATE_URL: `${CORPORATE_URL}/`,
    PUBLIC_GA_MEASUREMENT_ID: GA_MEASUREMENT_ID,
  },
  'runwith-app': {
    VITE_LANDING_URL: RUNWITH_LP_URL,
    VITE_FIREBASE_API_KEY: RUNWITH_FIREBASE.apiKey,
    VITE_FIREBASE_AUTH_DOMAIN: RUNWITH_FIREBASE.authDomain,
    VITE_FIREBASE_PROJECT_ID: RUNWITH_FIREBASE.projectId,
    VITE_FIREBASE_STORAGE_BUCKET: RUNWITH_FIREBASE.storageBucket,
    VITE_FIREBASE_MESSAGING_SENDER_ID: RUNWITH_FIREBASE.messagingSenderId,
    VITE_FIREBASE_APP_ID: RUNWITH_FIREBASE.appId,
  },
  'buzzit-app': {
    VITE_LANDING_URL: BUZZIT_LP_URL,
    VITE_FIREBASE_API_KEY: BUZZIT_FIREBASE.apiKey,
    VITE_FIREBASE_AUTH_DOMAIN: BUZZIT_FIREBASE.authDomain,
    VITE_FIREBASE_PROJECT_ID: BUZZIT_FIREBASE.projectId,
    VITE_FIREBASE_STORAGE_BUCKET: BUZZIT_FIREBASE.storageBucket,
    VITE_FIREBASE_MESSAGING_SENDER_ID: BUZZIT_FIREBASE.messagingSenderId,
    VITE_FIREBASE_APP_ID: BUZZIT_FIREBASE.appId,
    VITE_GA_MEASUREMENT_ID: BUZZIT_GA_MEASUREMENT_ID,
  },
  'clipit-app': {
    VITE_API_URL: `${CLIPIT_APP_URL}/api`,
    VITE_LANDING_URL: CLIPIT_LP_URL,
    VITE_FIREBASE_API_KEY: CLIPIT_FIREBASE.apiKey,
    VITE_FIREBASE_AUTH_DOMAIN: CLIPIT_FIREBASE.authDomain,
    VITE_FIREBASE_PROJECT_ID: CLIPIT_FIREBASE.projectId,
    VITE_FIREBASE_STORAGE_BUCKET: CLIPIT_FIREBASE.storageBucket,
    VITE_FIREBASE_MESSAGING_SENDER_ID: CLIPIT_FIREBASE.messagingSenderId,
    VITE_FIREBASE_APP_ID: CLIPIT_FIREBASE.appId,
  },
  'shapeit-app': {
    VITE_API_URL: `${SHAPEIT_APP_URL}/api`,
    VITE_LANDING_URL: SHAPEIT_LP_URL,
    VITE_FIREBASE_API_KEY: SHAPEIT_FIREBASE.apiKey,
    VITE_FIREBASE_AUTH_DOMAIN: SHAPEIT_FIREBASE.authDomain,
    VITE_FIREBASE_PROJECT_ID: SHAPEIT_FIREBASE.projectId,
    VITE_FIREBASE_STORAGE_BUCKET: SHAPEIT_FIREBASE.storageBucket,
    VITE_FIREBASE_MESSAGING_SENDER_ID: SHAPEIT_FIREBASE.messagingSenderId,
    VITE_FIREBASE_APP_ID: SHAPEIT_FIREBASE.appId,
  },
  'wrapit-app': {
    NEXT_PUBLIC_LANDING_URL: WRAPIT_LP_URL,
    NEXT_PUBLIC_WRAPIT_DATA_MODE: 'firebase',
    NEXT_PUBLIC_FIREBASE_API_KEY: WRAPIT_FIREBASE.apiKey,
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: WRAPIT_FIREBASE.authDomain,
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: WRAPIT_FIREBASE.projectId,
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: WRAPIT_FIREBASE.storageBucket,
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: WRAPIT_FIREBASE.messagingSenderId,
    NEXT_PUBLIC_FIREBASE_APP_ID: WRAPIT_FIREBASE.appId,
  },
  'deckit-app': {
    NEXT_PUBLIC_LANDING_URL: DECKIT_LP_URL,
    NEXT_PUBLIC_DECKIT_DATA_MODE: 'firebase',
    NEXT_PUBLIC_FIREBASE_API_KEY: DECKIT_FIREBASE.apiKey,
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: DECKIT_FIREBASE.authDomain,
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: DECKIT_FIREBASE.projectId,
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: DECKIT_FIREBASE.storageBucket,
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: DECKIT_FIREBASE.messagingSenderId,
    NEXT_PUBLIC_FIREBASE_APP_ID: DECKIT_FIREBASE.appId,
  },
};
