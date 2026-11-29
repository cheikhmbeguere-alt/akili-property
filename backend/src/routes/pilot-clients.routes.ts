import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { superadminSeulement } from '../controllers/pennylane-cabinet.controller';
import { apercuAcces, importer, listerClients, listerSocietes, synchroniserAcces } from '../controllers/pilot-clients.controller';

// Base clients du cabinet lue dans akili-pilot. Réservé au superadmin AKILI.
const router = Router();
router.use(authMiddleware);
router.use(superadminSeulement);

router.get('/',               listerClients);
router.get('/:id/societes',   listerSocietes);
router.post('/:id/importer',  importer);
router.get('/:id/acces',      apercuAcces);
router.post('/:id/acces/synchroniser', synchroniserAcces);

export default router;
