import { Router } from 'express';

import type { AppConfig } from '../config';
import { checkPlatformAuth } from '../services/platformAuth';

export function createHealthRouter(config: AppConfig): Router {
  const router = Router();

  router.get('/', async (_req, res) => {
    const authCheck = await checkPlatformAuth(config);
    const warnings: string[] = [];

    if (!authCheck.ok && authCheck.warning) {
      warnings.push(authCheck.warning);
    }

    res.status(200).json({
      status: 'ok',
      platform: config.platform,
      agent: config.agent,
      model: config.agentModel,
      authCheck: {
        ok: authCheck.ok,
      },
      config: {
        botHandle: config.botHandle,
        reviewerUsername: config.reviewerUsername,
        repoPath: config.repoPath,
        repoRemote: config.repoRemote,
        defaultBranch: config.defaultBranch,
        sqlitePath: config.sqlitePath,
        port: config.port,
        logLevel: config.logLevel,
      },
      warnings,
    });
  });

  return router;
}
