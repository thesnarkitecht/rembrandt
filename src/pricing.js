// Plans and prices in one place (USD). The server enforces what each plan allows.
// Cloud sync is one plan in five storage sizes; every size includes sync on every device, your
// originals kept online, the hosted web editor and share links. Yearly is ten months' price.
// keys: Paddle price keys in CONFIG.prices (website checkout).
const tier = (id, gb, month) => ({
  id, size: gb >= 1000 ? `${gb / 1000} TB` : `${gb} GB`,
  name: `Cloud sync ${gb >= 1000 ? `${gb / 1000} TB` : `${gb} GB`}`,
  month, year: month * 10, storage: gb * 1e9,
  keys: { month: `${id}_monthly`, year: `${id}_yearly` },
});
export const TIERS = [
  tier('cloud_128', 128, 7),
  tier('cloud_192', 192, 9),
  tier('cloud_256', 256, 11),
  tier('cloud_512', 512, 13),
  tier('cloud_1tb', 1000, 15),
];
export const PLANS = { free: { id: 'free', name: 'Free', month: 0, year: 0, storage: 0 }, ...Object.fromEntries(TIERS.map((t) => [t.id, t])) };
export const planName = (id) => (PLANS[id] || PLANS.free).name;
export const isPaid = (id) => TIERS.some((t) => t.id === id);
export const hasCloudStorage = isPaid;
