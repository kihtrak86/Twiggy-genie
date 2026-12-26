import { Router } from 'express';
import { handleEvalToken } from '../controllers/auth.controller.js';
export const evalRouter = Router();
// Exact automated evaluator contract: POST /api/eval/token -> { token }
evalRouter.post('/token', handleEvalToken);
