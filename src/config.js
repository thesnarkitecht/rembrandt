// Configuration. Everything works without any of these; each key only switches on an optional
// service. Official builds, self-hosters and packagers can override them without rebuilding by
// defining `window.LUMEN_CONFIG` in a script loaded before the app (rembrandt-server writes one).
const DEFAULTS = {
  repo: 'thesnarkitecht/rembrandt',   // GitHub repository: releases, update check, issues
  supportUrl: '',                     // a donation page; the Support button only shows when this is set
  siteUrl: '',                        // the Rembrandt website (pricing page, share links, OAuth redirects); defaults to this page's origin
  serverUrl: undefined,               // set by rembrandt-server ('' = same origin): its photos folder
  hosted: false,                      // true only on the official website's editor: it opens for Cloud sync subscribers

  // Rembrandt Cloud (sync between devices) doesn't exist yet. Everything about it stays hidden and
  // switched off unless a build sets `cloud: true` together with the Supabase project below (the anon
  // key is public by design; row-level security protects the data).
  cloud: false,
  supabaseUrl: '',          // https://<project>.supabase.co
  supabaseAnonKey: '',
  paddleClientToken: '',    // Paddle Billing client-side token (checkout on the website)
  paddleEnvironment: 'sandbox',
  prices: {                 // Paddle price ids for each Cloud sync size (see src/pricing.js)
    cloud_128_monthly: '', cloud_128_yearly: '',
    cloud_192_monthly: '', cloud_192_yearly: '',
    cloud_256_monthly: '', cloud_256_yearly: '',
    cloud_512_monthly: '', cloud_512_yearly: '',
    cloud_1tb_monthly: '', cloud_1tb_yearly: '',
  },


  // Import from and export to cloud services. Each needs your own (free) developer app key; see
  // docs/cloud-services.md. A service without keys is shown as unavailable.
  googleClientId: '',       // Google Cloud OAuth client (Web): Google Photos, and with the two below Google Drive
  googleApiKey: '',         // browser API key restricted to the Picker API
  googleAppId: '',          // Google Cloud project number
  dropboxAppKey: '',        // Dropbox app key (Chooser); add your domain under "Chooser / Saver domains"
  onedriveClientId: '',     // Microsoft Entra app (SPA) client id
  adobeClientId: '',        // Adobe Developer Console: OAuth Single-Page App credential with the Lightroom API

  // Smart search model files (src/ai/clip.js): defaults to the pinned Hugging Face revision; a
  // self-hosted copy can serve them from its own folder, e.g. 'models/clip/'.
  clipBase: '',

  // The Rembrandt API (rembrandt-cloud/api): Send feedback, product-update sign-ups and the opt-in
  // anonymous usage counts. Empty turns all three off (feedback then opens a GitHub issue).
  // The official API is api.rembrandteditor.dev; it is off until that service is set up.
  apiUrl: '',
};

export const CONFIG = { ...DEFAULTS, ...(globalThis.LUMEN_CONFIG || {}), prices: { ...DEFAULTS.prices, ...(globalThis.LUMEN_CONFIG?.prices || {}) } };
export const backendConfigured = () => !!(CONFIG.cloud === true && CONFIG.supabaseUrl && CONFIG.supabaseAnonKey);
export const supportUrl = () => CONFIG.supportUrl || `https://github.com/${CONFIG.repo}#help-out`;
