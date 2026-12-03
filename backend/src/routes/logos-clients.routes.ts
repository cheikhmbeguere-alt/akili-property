import express, { Router } from 'express';
import { authMiddleware, requireRole } from '../middleware/auth.middleware';
import { deleteLogo, getLogo, putLogo } from '../controllers/logos-clients.controller';

const router = Router();
router.use(authMiddleware);
router.get('/:id', getLogo);
router.put('/:id', requireRole('superadmin'), express.json({ limit: '2mb' }), putLogo);
router.delete('/:id', requireRole('superadmin'), deleteLogo);
export default router;
