import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { superadminSeulement } from '../controllers/pennylane-cabinet.controller';
import { importer, listerClients, listerSocietes } from '../controllers/pilot-clients.controller';

// Base clients du cabinet lue dans akili-pilot. Réservé au superadmin AKILI.
const router = Router();
router.use(authMiddleware);
router.use(superadminSeulement);

router.get('/',               listerClients);
router.get('/:id/societes',   listerSocietes);
router.post('/:id/importer',  importer);

export default router;
