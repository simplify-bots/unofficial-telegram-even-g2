export const speechLanguages = {ru:'Русский',en:'English',fr:'Français',es:'Español','pt-BR':'Português (Brasil)'};

export function speechPreference(value) {
  return value==='auto' || Object.hasOwn(speechLanguages,value) ? value : 'keyboard';
}

export function dictationLanguage(preference,keyboard) {
  const choice=speechPreference(preference);
  return choice==='keyboard' ? (Object.hasOwn(speechLanguages,keyboard)?keyboard:'ru') : choice;
}
