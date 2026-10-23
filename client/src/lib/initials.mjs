export const AVATAR_TONES = 5;

export function initials(name) {
  if (typeof name !== 'string') return '';
  const clean = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
  const words = clean.match(/[A-Z]+/g) || clean.match(/[A-Z0-9]+/g) || [];
  if (words.length === 0) return '';
  if (words.length === 1) return words[0][0];
  return words[0][0] + words[1][0];
}

export function avatarTone(name) {
  const code = initials(name);
  let sum = 0;
  for (let i = 0; i < code.length; i += 1) {
    sum += code.charCodeAt(i);
  }
  return sum % AVATAR_TONES;
}

export function avatarClass(name) {
  return `skin-avatar skin-avatar--${avatarTone(name)}`;
}
