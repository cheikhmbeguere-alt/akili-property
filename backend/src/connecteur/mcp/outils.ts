import { z } from 'zod';
import type { Appelant } from './contexte';

// Registre des outils MCP du connecteur Claude. Vide ici : les outils sont
// ajoutes par les taches suivantes via `enregistrer`.
// Spec : docs/superpowers/specs/2026-12-02-connecteur-claude-design.md § 2, § 6.

export type ResultatOutil = { contenu: unknown; erreur?: string };

export type Outil = {
  nom: string;
  description: string;
  schema: z.ZodObject<any>;
  /** Vrai pour un outil qui ne modifie rien : le seul genre accessible a un `viewer`. */
  lecture: boolean;
  /** Vrai pour un outil qui remplace des valeurs existantes (annotation MCP `destructiveHint`). */
  destructif?: boolean;
  executer(a: Appelant, args: any): Promise<ResultatOutil>;
};

const registre = new Map<string, Outil>();

export function enregistrer(o: Outil): void {
  registre.set(o.nom, o);
}

/** Pour les tests : vide le registre. */
export function viderRegistre(): void {
  registre.clear();
}

export function outil(nom: unknown): Outil | undefined {
  return typeof nom === 'string' ? registre.get(nom) : undefined;
}

/** Un viewer ne recoit que les outils de lecture. */
export function outilsPour(a: Appelant): Outil[] {
  return [...registre.values()].filter((o) => o.lecture || a.role !== 'viewer');
}
