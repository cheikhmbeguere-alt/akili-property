// Géocodage d'une adresse par la Base Adresse Nationale (IGN, service public,
// sans clé). Seule l'adresse est envoyée : jamais le nom du client ni de la SCI.
const URL_BAN = 'https://data.geopf.fr/geocodage/search';

export interface Position { latitude: number; longitude: number; code_postal: string | null; score: number }

async function chercher(q: string, codePostal: string | null): Promise<Position | null> {
  const params = new URLSearchParams({ q, limit: '1', index: 'address' });
  if (codePostal) params.set('postcode', codePostal);
  const ctrl = new AbortController();
  const minuterie = setTimeout(() => ctrl.abort(), 5000);
  try {
    const r = await fetch(`${URL_BAN}?${params}`, { signal: ctrl.signal, headers: { 'User-Agent': 'akiliproperty' } });
    if (!r.ok) return null;
    const d: any = await r.json();
    const f = d?.features?.[0];
    const score = Number(f?.properties?.score ?? 0);
    if (!f || score < 0.5) return null; // trop incertain : mieux vaut ne pas placer l'immeuble
    const [longitude, latitude] = f.geometry.coordinates;
    return { latitude, longitude, code_postal: f.properties.postcode ?? null, score };
  } catch {
    return null;
  } finally {
    clearTimeout(minuterie);
  }
}

export async function geocoder(adresse: string, codePostal?: string | null, ville?: string | null): Promise<Position | null> {
  const q = [adresse, ville && !adresse.toLowerCase().includes(ville.toLowerCase()) ? ville : null].filter(Boolean).join(' ').trim();
  if (q.length < 3) return null;
  const cp = codePostal && /^\d{5}$/.test(codePostal) ? codePostal : null;
  const pos = await chercher(q, cp);
  if (pos || !cp) return pos;
  // Code postal faux ou approximatif (Paris 16e : 75016 / 75116) : sans lui,
  // en gardant le même département pour ne pas placer l'immeuble ailleurs.
  const sans = await chercher(q, null);
  return sans && sans.code_postal?.slice(0, 2) === cp.slice(0, 2) ? sans : null;
}
