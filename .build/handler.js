import 'dotenv/config';
import express from 'express';
import serverless from 'serverless-http';
import composerRouter from './composer.js';
// Create Express app for this Lambda
const app = express();
// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
// Health check
app.get('/health', (req, res) => {
    res.json({ status: 'ok', service: 'composer-lambda' });
});
// Mount routes
app.use('/', composerRouter);
// Error handler
app.use((err, req, res, next) => {
    res.status(500).json({
        error: err.message,
        source: 'composer-lambda',
    });
});
// Convert to Lambda handler
export const handler = serverless(app);
export default handler;
