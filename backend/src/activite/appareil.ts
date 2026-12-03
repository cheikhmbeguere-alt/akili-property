/** Famille d'appareil depuis le navigateur ; null si on ne sait pas. (Repris d'akili-pilot.) */
export function appareilDe(ua: string | null | undefined): 'ordinateur' | 'telephone' | 'tablette' | null {
  if (!ua) return null;
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) return 'tablette';
  if (/iPhone|iPod|Android.*Mobile|Mobile Safari|Windows Phone/i.test(ua)) return 'telephone';
  if (/Windows NT|Macintosh|X11|Linux x86_64|CrOS/i.test(ua)) return 'ordinateur';
  return null;
}
