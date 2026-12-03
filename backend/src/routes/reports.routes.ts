import { Router } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { getCompteRenduGestion, exportCRGExcel } from '../controllers/crg.controller';
import { getEtatLocatif } from '../controllers/etat_locatif.controller';
import { getPatrimoine } from '../controllers/patrimoine.controller';

const router = Router();
router.use(authMiddleware);

router.get('/compte-rendu-gestion',        getCompteRenduGestion);
router.get('/compte-rendu-gestion/export', exportCRGExcel);
router.get('/etat-locatif',                getEtatLocatif);
router.get('/patrimoine',                  getPatrimoine);

export default router;
