import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'

describe('empreinte du contrat v1', () => {
  it('la premiere ligne porte le sha256 de tout le reste du fichier', () => {
    const texte = readFileSync(path.join(__dirname, '../../src/console/contrat-v1.ts'), 'utf8')
    const fin = texte.indexOf('\n')
    const premiere = texte.slice(0, fin)
    const m = /^\/\/ empreinte-contrat-v1: ([0-9a-f]{64})$/.exec(premiere)
    expect(m, 'premiere ligne « // empreinte-contrat-v1: <sha256> » absente').not.toBeNull()
    const calculee = createHash('sha256').update(texte.slice(fin + 1)).digest('hex')
    expect(m![1]).toBe(calculee)
  })
})
