
import 'dotenv/config';
import express, { Application, NextFunction, Request, Response } from 'express';
import serverless from 'serverless-http';
import composerRouter from './composer.js';
import multer from 'multer';
import logger, { child } from "./logger.js";
import { randomUUID } from "crypto";

const upload = multer({ storage: multer.memoryStorage() });

const app: Application = express();

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

let isColdStart = true;

app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId =
        (typeof req.headers["x-request-id"] === "string" && req.headers["x-request-id"]) ||
        randomUUID();

    res.setHeader("x-request-id", requestId);
    (req as Request & { log: ReturnType<typeof child> }).log = child({
        requestId,
        method: req.method,
        path: req.path,
    });

    const start = Date.now();
    const reqLog = (req as Request & { log: ReturnType<typeof child> }).log;

    reqLog.info("request:start", {
        coldStart: isColdStart,
        optimize: req.headers["x-optimize"],
    });
    isColdStart = false;

    res.on("finish", () => {
        reqLog.info("request:complete", {
            statusCode: res.statusCode,
            durationMs: Date.now() - start,
        });
    });

    next();
});

app.get('/health', (req: Request, res: Response) => {
    res.json({ status: 'ok', service: 'composer-lambda' });
});

app.use('/', upload.any(), composerRouter);

app.use((err: Error & { status?: number; type?: string }, req: Request, res: Response, _next: NextFunction) => {
    const reqLog = (req as Request & { log?: ReturnType<typeof child> }).log ?? logger;
    const status = err.status || (err.type === "entity.parse.failed" ? 400 : 500);

    reqLog.error("request:error", {
        statusCode: status,
        error: err.message,
        type: err.type,
    });

    res.status(status).json({
        success: false,
        error: err.type === "entity.parse.failed" ? "Invalid JSON body." : err.message,
        source: 'composer-lambda',
    });
});

export const handler = serverless(app, {
    binary: ['multipart/form-data', 'image/jpeg', 'image/png', 'image/webp']
});

export default handler;
