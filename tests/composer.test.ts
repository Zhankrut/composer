import request from 'supertest';
import express, { Application, Request, Response, NextFunction } from 'express';
import composerRouter from '../composer.js';
import multer from 'multer';

// Mock app setup similar to handler.ts
const upload = multer({ storage: multer.memoryStorage() });
const app: Application = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.get('/health', (req: Request, res: Response) => res.json({ status: 'ok' }));
app.use('/', upload.any(), composerRouter);
app.use((err: Error, req: Request, res: Response, next: NextFunction) => {
    res.status(500).json({ error: err.message });
});

describe('Composer API tests', () => {
  it('GET /health should return 200 OK', async () => {
    const response = await request(app).get('/health');
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ status: 'ok' });
  });

  it('POST /composer without payload should return 400', async () => {
    const response = await request(app).post('/composer').send({});
    expect(response.status).toBe(400);
    expect(response.body.error).toBe("Missing 'flowId' or 'payload'.");
  });

  it('POST /composer with invalid flowId should return 404', async () => {
    const response = await request(app)
      .post('/composer')
      .send({ flowId: 'non-existent-flow', payload: {} });
    expect(response.status).toBe(404);
  });
});
