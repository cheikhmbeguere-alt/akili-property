import { Router } from 'express';
import { authMiddleware, requireRole } from '../middleware/auth.middleware';
import {
  getAllQuittances,
  getQuittanceById,
  generateQuittances,
  getPDF,
  markPaid,
  cancelQuittance,
} from '../controllers/quittances.controller';
import { preparerBrouillons, synchroniser } from '../controllers/factures-pennylane.controller';

const router = Router();
router.use(authMiddleware);

// Factures en brouillon dans Pennylane (avant les routes /:id)
router.post('/pennylane/preparer',     requireRole('editor', 'admin'), preparerBrouillons);
router.post('/pennylane/synchroniser', requireRole('editor', 'admin'), synchroniser);

router.get('/',            getAllQuittances);
router.get('/:id',         getQuittanceById);
router.get('/:id/pdf',     getPDF);

router.post('/generate',   requireRole('editor', 'admin'), generateQuittances);
router.post('/:id/paid',   requireRole('editor', 'admin'), markPaid);
router.delete('/:id',      requireRole('editor', 'admin'), cancelQuittance);

export default router;
