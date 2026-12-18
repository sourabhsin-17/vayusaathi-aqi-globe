import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  handleAssistant,
  handleHealth,
  handleRecommendations,
  handleReverseGeocode,
} from './src/lib/serverAiHandlers.ts';
import {
  handleAckAlert,
  handleCleanAirRoutes,
  handleCreateReport,
  handleDeleteFamilyProfile,
  handleDeleteLocation,
  handleFireHotspots,
  handleGetAlertConfig,
  handleGetAlertLog,
  handleGetFamilyProfiles,
  handleGetLocations,
  handleGetReports,
  handleGlobeExplain,
  handleHistoryQuery,
  handleLogAlert,
  handleRecordHistory,
  handleSaveAlertConfig,
  handleSystemHealth,
  handleUpdateReportStatus,
  handleUpvoteReport,
  handleUpsertFamilyProfile,
  handleUpsertLocation,
} from './src/lib/platformHandlers.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

// Sliding-window in-memory rate limiter for /api/* (120 req/min per IP)
const rateBuckets = new Map<string, number[]>();
function apiRateLimiter(req: Request, res: Response, next: NextFunction) {
  if (!req.path.startsWith('/api/')) {
    next();
    return;
  }
  const ip = req.ip || 'local';
  const now = Date.now();
  const windowStart = now - 60_000;
  const timestamps = (rateBuckets.get(ip) ?? []).filter((t) => t > windowStart);
  if (timestamps.length >= 160) {
    res.status(429).json({ ok: false, error: 'Rate limit exceeded. Please wait briefly.' });
    return;
  }
  timestamps.push(now);
  rateBuckets.set(ip, timestamps);
  next();
}

async function createServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '512kb' }));
  app.use(apiRateLimiter);

  app.get('/api/health', (_req: Request, res: Response) => {
    const result = handleHealth();
    res.status(result.status).json(result.body);
  });

  app.get('/api/system/health', async (_req: Request, res: Response) => {
    const result = await handleSystemHealth();
    res.status(result.status).json(result.body);
  });

  app.get('/api/reverse-geocode', async (req: Request, res: Response) => {
    const result = await handleReverseGeocode(req.query.lat, req.query.lon);
    res.status(result.status).json(result.body);
  });

  app.post('/api/recommendations', async (req: Request, res: Response) => {
    const result = await handleRecommendations(req.body);
    res.status(result.status).json(result.body);
  });

  app.post('/api/assistant', async (req: Request, res: Response) => {
    const result = await handleAssistant(req.body);
    res.status(result.status).json(result.body);
  });

  app.post('/api/globe-explain', async (req: Request, res: Response) => {
    const result = await handleGlobeExplain(req.body);
    res.status(result.status).json(result.body);
  });

  // History & Analytics
  app.get('/api/history', async (req: Request, res: Response) => {
    const result = await handleHistoryQuery(req.query.lat, req.query.lon, req.query.range);
    res.status(result.status).json(result.body);
  });

  app.post('/api/history/record', async (req: Request, res: Response) => {
    const result = await handleRecordHistory(req.body);
    res.status(result.status).json(result.body);
  });

  // Saved Locations (Home, Office, School)
  app.get('/api/locations', async (_req: Request, res: Response) => {
    const result = await handleGetLocations();
    res.status(result.status).json(result.body);
  });

  app.post('/api/locations', async (req: Request, res: Response) => {
    const result = await handleUpsertLocation(req.body);
    res.status(result.status).json(result.body);
  });

  app.delete('/api/locations/:id', async (req: Request, res: Response) => {
    const result = await handleDeleteLocation(req.params.id);
    res.status(result.status).json(result.body);
  });

  // Smart Alerts
  app.get('/api/alerts/config', async (_req: Request, res: Response) => {
    const result = await handleGetAlertConfig();
    res.status(result.status).json(result.body);
  });

  app.put('/api/alerts/config', async (req: Request, res: Response) => {
    const result = await handleSaveAlertConfig(req.body);
    res.status(result.status).json(result.body);
  });

  app.get('/api/alerts/log', async (_req: Request, res: Response) => {
    const result = await handleGetAlertLog();
    res.status(result.status).json(result.body);
  });

  app.post('/api/alerts/log', async (req: Request, res: Response) => {
    const result = await handleLogAlert(req.body);
    res.status(result.status).json(result.body);
  });

  app.post('/api/alerts/log/:id/ack', async (req: Request, res: Response) => {
    const result = await handleAckAlert(req.params.id);
    res.status(result.status).json(result.body);
  });

  // Family Profiles
  app.get('/api/family-profiles', async (_req: Request, res: Response) => {
    const result = await handleGetFamilyProfiles();
    res.status(result.status).json(result.body);
  });

  app.post('/api/family-profiles', async (req: Request, res: Response) => {
    const result = await handleUpsertFamilyProfile(req.body);
    res.status(result.status).json(result.body);
  });

  app.delete('/api/family-profiles/:id', async (req: Request, res: Response) => {
    const result = await handleDeleteFamilyProfile(req.params.id);
    res.status(result.status).json(result.body);
  });

  // Community Pollution Reports
  app.get('/api/reports', async (_req: Request, res: Response) => {
    const result = await handleGetReports();
    res.status(result.status).json(result.body);
  });

  app.post('/api/reports', async (req: Request, res: Response) => {
    const result = await handleCreateReport(req.body);
    res.status(result.status).json(result.body);
  });

  app.post('/api/reports/:id/upvote', async (req: Request, res: Response) => {
    const result = await handleUpvoteReport(req.params.id);
    res.status(result.status).json(result.body);
  });

  app.patch('/api/reports/:id/status', async (req: Request, res: Response) => {
    const result = await handleUpdateReportStatus(req.params.id, req.body);
    res.status(result.status).json(result.body);
  });

  // NASA EONET / FIRMS Active Fire Hotspots
  app.get('/api/hotspots', async (req: Request, res: Response) => {
    const result = await handleFireHotspots(
      req.query.lat,
      req.query.lon,
      req.query.radiusKm,
      req.query.days,
      req.query.windDir
    );
    res.status(result.status).json(result.body);
  });

  // Clean-Air Route Finder
  app.post('/api/routes/clean-air', async (req: Request, res: Response) => {
    const result = await handleCleanAirRoutes(req.body);
    res.status(result.status).json(result.body);
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distPath, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`VayuSaathi server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start VayuSaathi server:', err);
  process.exit(1);
});
