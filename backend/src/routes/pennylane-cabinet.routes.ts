import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import {
  superadminSeulement,
  listerSocietes,
  analyserSocietes,
  rattacher,
} from '../controllers/pennylane-cabinet.controller';

// Portefeuille Pennylane du cabinet AKILI (jeton Firm, PENNYLANE_FIRM_TOKEN).
// Réservé au superadmin : vérification explicite du rôle, pas requireRole.
const router = Router();
router.use(authMiddleware);
router.use(superadminSeulement);

router.get('/societes',   listerSocietes);
router.post('/analyser',  analyserSocietes);
router.post('/rattacher', rattacher);

export default router;
