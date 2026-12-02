import { z } from 'zod';
import { executer, type Appelant } from './contexte';
import { outil, outilsPour, type Outil } from './outils';

// Le protocole MCP, sans etat (Streamable HTTP, reponses JSON), spec 2025-06-18.
// Quatre methodes suffisent : initialize, ping, tools/list, tools/call.

export const VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
const VERSION_DEFAUT = '2025-06-18';
export const VERSION_SERVEUR = '1.0.0';

type Id = string | number | null;
export type Message = { jsonrpc?: unknown; id?: Id; method?: unknown; params?: unknown };
export type Reponse = { jsonrpc: '2.0'; id: Id; result?: unknown; error?: { code: number; message: string } };

export const erreur = (id: Id, code: number, message: string): Reponse => ({ jsonrpc: '2.0', id, error: { code, message } });
const resultat = (id: Id, result: unknown): Reponse => ({ jsonrpc: '2.0', id, result });

const INSTRUCTIONS =
  'akiliproperty est l\'outil de gestion locative de l\'utilisateur. Cherchez toujours un identifiant avec un outil de recherche avant de le fournir ; n\'inventez jamais un identifiant.';

/** Schema JSON d'un schema zod (les types utilises par les outils). */
export function versJsonSchema(s: z.ZodTypeAny): Record<string, unknown> {
  const d: Record<string, unknown> = {};
  const desc = s.description;
  let r: Record<string, unknown>;
  if (s instanceof z.ZodOptional || s instanceof z.ZodNullable) r = versJsonSchema(s._def.innerType);
  else if (s instanceof z.ZodDefault) r = { ...versJsonSchema(s._def.innerType), default: s._def.defaultValue() };
  else if (s instanceof z.ZodEffects) r = versJsonSchema(s._def.schema);
  else if (s instanceof z.ZodString) r = { type: 'string' };
  else if (s instanceof z.ZodNumber) r = { type: s._def.checks.some((c: any) => c.kind === 'int') ? 'integer' : 'number' };
  else if (s instanceof z.ZodBoolean) r = { type: 'boolean' };
  else if (s instanceof z.ZodEnum) r = { type: 'string', enum: s._def.values };
  else if (s instanceof z.ZodLiteral) r = { const: s._def.value };
  else if (s instanceof z.ZodArray) r = { type: 'array', items: versJsonSchema(s._def.type) };
  else if (s instanceof z.ZodObject) {
    const shape = s.shape as Record<string, z.ZodTypeAny>;
    const required = Object.keys(shape).filter((k) => !shape[k].isOptional());
    r = {
      type: 'object',
      properties: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, versJsonSchema(v)])),
      ...(required.length ? { required } : {}),
      ...(s._def.unknownKeys === 'strict' ? { additionalProperties: false } : {}),
    };
  } else r = d;
  return desc && !r.description ? { ...r, description: desc } : r;
}

/** Traite UN message JSON-RPC. Rend `null` pour une notification (pas de reponse). */
export async function traiterMessage(m: Message, a: Appelant): Promise<Reponse | null> {
  const id = m.id ?? null;
  const notification = m.id === undefined;
  if (m.jsonrpc !== '2.0' || typeof m.method !== 'string') return notification ? null : erreur(id, -32600, 'Requête invalide.');
  if (notification) return null;

  const params = (m.params && typeof m.params === 'object' && !Array.isArray(m.params) ? m.params : {}) as Record<string, unknown>;

  switch (m.method) {
    case 'initialize': {
      const demandee = typeof params.protocolVersion === 'string' ? params.protocolVersion : VERSION_DEFAUT;
      return resultat(id, {
        protocolVersion: (VERSIONS as readonly string[]).includes(demandee) ? demandee : VERSION_DEFAUT,
        capabilities: { tools: {} },
        serverInfo: { name: 'akiliproperty', version: VERSION_SERVEUR },
        instructions: INSTRUCTIONS,
      });
    }
    case 'ping':
      return resultat(id, {});
    case 'tools/list':
      return resultat(id, {
        tools: outilsPour(a).map((o) => ({
          name: o.nom,
          description: o.description,
          inputSchema: versJsonSchema(o.schema),
          annotations: { readOnlyHint: o.lecture, destructiveHint: o.destructif ?? false },
        })),
      });
    case 'tools/call': {
      if (typeof params.name !== 'string') return erreur(id, -32602, 'Paramètres invalides : nom de l\'outil manquant.');
      return resultat(id, await appelerOutil(params, a));
    }
    default:
      return erreur(id, -32601, `Méthode inconnue : ${m.method}`);
  }
}

type RenduOutil = { content: { type: 'text'; text: string }[]; structuredContent?: unknown; isError: boolean };

/** Un refus est un RESULTAT d'outil en erreur (lisible par le modele), pas une erreur de protocole. */
const refus = (phrase: string): RenduOutil => ({ content: [{ type: 'text', text: phrase }], isError: true });

async function appelerOutil(params: Record<string, unknown>, a: Appelant): Promise<RenduOutil> {
  const o: Outil | undefined = outil(params.name);
  if (!o || !outilsPour(a).includes(o)) return refus(`Outil inconnu : ${String(params.name)}.`);

  const brut = params.arguments === undefined ? {} : params.arguments;
  const v = o.schema.safeParse(brut);
  if (!v.success) {
    // Un champ inconnu (schema `.strict()`) est nomme : Claude doit savoir lequel retirer.
    const detail = v.error.issues
      .map((i) =>
        i.code === 'unrecognized_keys'
          ? `Champ non accepté par cet outil : ${i.keys.join(', ')}. Ce qui n'est pas dans sa description se saisit à l'écran.`
          : i.path.length ? `${i.path.join('.')} : ${i.message}` : i.message)
      .join(' ; ');
    return refus(`Arguments invalides. ${detail}`);
  }

  try {
    const r = await executer(a, () => o.executer(a, v.data));
    if (r.erreur) return refus(r.erreur);
    return { content: [{ type: 'text', text: JSON.stringify(r.contenu) }], structuredContent: r.contenu, isError: false };
  } catch (e) {
    console.error(`[mcp] outil ${o.nom} :`, e);
    return refus('Une erreur est survenue pendant l\'exécution de l\'outil. Réessayez dans un instant.');
  }
}
