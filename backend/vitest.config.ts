import { defineConfig } from 'vitest/config'

// Meme fuseau que l'application (src/index.ts) : les TIMESTAMP sans fuseau
// sont lus en UTC. La base locale vient de backend/.env (dotenv dans
// src/config/database.ts).
process.env.TZ = 'UTC'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    // Une seule base partagee : pas de fichiers en parallele.
    fileParallelism: false,
  },
})
