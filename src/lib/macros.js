export const KG_TO_LBS = 2.20462262;
export const CM_TO_IN = 0.39370079;

export function kgToLbs(kg) {
  return Number((Number(kg) * KG_TO_LBS).toFixed(1));
}
export function lbsToKg(lbs) {
  return Number((Number(lbs) / KG_TO_LBS).toFixed(1));
}
export function cmToIn(cm) {
  return Number((Number(cm) * CM_TO_IN).toFixed(1));
}
export function inToCm(inches) {
  return Number((Number(inches) / CM_TO_IN).toFixed(1));
}

export function formatHeight(cm, unitSystem = 'metric') {
  if (unitSystem === 'imperial') {
    const totalIn = Math.round(Number(cm) * CM_TO_IN);
    const ft = Math.floor(totalIn / 12);
    const remIn = totalIn % 12;
    return `${ft}'${remIn}"`;
  }
  return `${Math.round(Number(cm))} cm`;
}

export function calcTargets(profile, dayType = 'training', eatingMode = 'standard') {
  const weight = Math.max(30, Math.min(300, Number(profile.weight) || 80));
  const height = Math.max(100, Math.min(250, Number(profile.height) || 175));
  const age = Math.max(16, Math.min(100, Number(profile.age) || 25));
  const sexOffset = profile.sex === 'female' ? -161 : 5;
  const bodyType = profile.bodyType || 'endomorph';

  // Mifflin-St Jeor BMR
  const bmr = (10 * weight) + (6.25 * height) - (5 * age) + sexOffset;
  const tdee = bmr * 1.45;

  let delta = -500;
  if (bodyType === 'mesomorph') delta = -250;
  if (bodyType === 'ectomorph') delta = 350;

  let kcal = Math.round(tdee + delta);
  if (dayType === 'rest') kcal -= (bodyType === 'ectomorph' ? 100 : 150);
  if (eatingMode === 'lowappetite') kcal -= 250;
  if (eatingMode === 'recovery') kcal -= 150;

  const minFloor = profile.sex === 'female' ? 1200 : 1500;
  kcal = Math.max(minFloor, kcal);

  const proMult = bodyType === 'mesomorph' ? 1.8 : 1.65;
  const pro = Math.round(Math.min(210, Math.max(95, weight * proMult)));
  const fatPct = bodyType === 'ectomorph' ? 0.24 : 0.27;
  const fat = Math.round((kcal * fatPct) / 9);
  const carb = Math.max(50, Math.round((kcal - (pro * 4) - (fat * 9)) / 4));

  return { kcal, pro, carb, fat, bmr: Math.round(bmr), tdee: Math.round(tdee) };
}
