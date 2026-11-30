import { Router } from 'express';
import { authMiddleware, requireRole } from '../middleware/auth.middleware';
import { creer, propositions } from '../controllers/cadastre.controller';

// Biens proposés depuis le cadastre (DGFiP), pour une SCI gérée par l'utilisateur.
const router = Router();
router.use(authMiddleware);

router.get('/propositions', requireRole('editor', 'admin'), propositions);
router.post('/creer',       requireRole('editor', 'admin'), creer);

export default router;
