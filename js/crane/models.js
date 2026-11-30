// Crane model catalogue + liveries.
export const CRANE_MODELS = {
  hj150: {
    id: 'hj150', name: 'HJ 150 EC', type: 'flattop',
    desc: 'Dependable 150 t·m flat-top. 60 m jib, 10 t max, 2.5 t at the tip.',
    jib: 60, counterJib: 18, maxLoad: 10000, tipLoad: 2500, falls: 4,
    mastW: 2.0, sectionH: 5.0, jibH: 1.9, jibW: 1.6,
    hoistFast: 1.9, hoistSlow: 0.6, trolleyMax: 1.3, slewMax: 0.09,
    slewAcc: 0.03, trolleyAcc: 0.35, hoistAcc: 0.8,
    counterweights: 5, price: 0, grade: 0,
  },
  hj280: {
    id: 'hj280', name: 'HJ 280 EC-B', type: 'flattop',
    desc: 'Heavier flat-top with faster drives. 65 m jib, 12 t max, 3.5 t at the tip.',
    jib: 65, counterJib: 20, maxLoad: 12000, tipLoad: 3500, falls: 4,
    mastW: 2.1, sectionH: 5.4, jibH: 2.1, jibW: 1.7,
    hoistFast: 2.3, hoistSlow: 0.8, trolleyMax: 1.55, slewMax: 0.1,
    slewAcc: 0.035, trolleyAcc: 0.4, hoistAcc: 0.9,
    counterweights: 6, price: 60000, grade: 2,
  },
  hj420: {
    id: 'hj420', name: 'HJ 420 Hammerhead', type: 'hammerhead',
    desc: 'Classic hammerhead with tower head and pendant ties. 70 m jib, 16 t max, 4.4 t at the tip.',
    jib: 70, counterJib: 22, maxLoad: 16000, tipLoad: 4400, falls: 4,
    mastW: 2.2, sectionH: 5.8, jibH: 2.0, jibW: 1.7,
    hoistFast: 2.5, hoistSlow: 0.9, trolleyMax: 1.6, slewMax: 0.1,
    slewAcc: 0.032, trolleyAcc: 0.4, hoistAcc: 0.95,
    counterweights: 7, price: 140000, grade: 4,
  },
};

export const LIVERIES = [
  { id: 'yellow', name: 'Site Yellow', main: 0xf2b51c, accent: 0x2a2a2a, cab: 0xf1f1ee, stripe: 0xf2b51c },
  { id: 'white', name: 'White & Red', main: 0xe9e9e4, accent: 0xc62f24, cab: 0xf4f4f1, stripe: 0xc62f24 },
  { id: 'red', name: 'Signal Red', main: 0xc8352a, accent: 0xefefea, cab: 0xf1f1ee, stripe: 0xc8352a },
  { id: 'orange', name: 'Hi-Vis Orange', main: 0xee8a1e, accent: 0x262626, cab: 0xf1f1ee, stripe: 0xee8a1e },
  { id: 'blue', name: 'Harbour Blue', main: 0x2f6db5, accent: 0xf2b51c, cab: 0xf1f1ee, stripe: 0x2f6db5 },
];

export function capacityAt(model, r) {
  const moment = model.tipLoad * model.jib;
  return Math.min(model.maxLoad, moment / Math.max(r, 1));
}
