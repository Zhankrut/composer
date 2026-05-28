import { Router, Request, Response } from "express";
import { allFlows } from "./dag.js";
import { DAGExecutor, OptimizationMode } from "./dagExecutor.js";
import { apiRegistry, resolveKey } from "./apiRegistry.js";
import axios from "axios";
import FormData from "form-data";
import logger, { child } from "./logger.js";

export interface ExperimentMeta {
    case?: string;
    run?: number;
    loadLevel?: number;
    size?: string;
}

const router = Router();
const BASE_URL = process.env.INTERNAL_API_BASE_URL || "http://localhost:3000";
const FALLBACK_AUTH_TOKEN = process.env.COMPOSER_SERVICE_AUTH_TOKEN;

function normalizeAuthorizationHeader(value: string | undefined): string | undefined {
    if (!value) return undefined;

    const trimmed = value.trim();
    if (!trimmed) return undefined;

    const bearerMatch = trimmed.match(/^Bearer\s+(.+)$/i);
    if (bearerMatch?.[1]) {
        return `Bearer ${bearerMatch[1].trim()}`;
    }

    if (!/\s/.test(trimmed)) {
        return `Bearer ${trimmed}`;
    }

    return trimmed;
}

function resolveAuthorizationHeader(req: Request): string | undefined {
    const incoming = typeof req.headers.authorization === "string"
        ? normalizeAuthorizationHeader(req.headers.authorization)
        : undefined;

    if (incoming) return incoming;

    if (typeof FALLBACK_AUTH_TOKEN === "string") {
        return normalizeAuthorizationHeader(FALLBACK_AUTH_TOKEN);
    }

    return undefined;
}

function parseOptimizationMode(header: unknown): OptimizationMode {
    if (header === "cost" || header === "speed") return header;
    if (header && header !== "speed") {
        logger.warn("config:invalid_optimize", { value: String(header), fallback: "speed" });
    }
    return "speed";
}

function parseExperimentMeta(req: Request): ExperimentMeta | undefined {
    const caseName = req.headers["x-experiment-case"];
    const run = Number(req.headers["x-experiment-run"]);
    const loadLevel = Number(req.headers["x-experiment-load"]);
    const size = req.headers["x-experiment-size"];

    const meta: ExperimentMeta = {};
    if (typeof caseName === "string" && caseName) meta.case = caseName;
    if (Number.isFinite(run) && run > 0) meta.run = run;
    if (Number.isFinite(loadLevel) && loadLevel > 0) meta.loadLevel = loadLevel;
    if (typeof size === "string" && size) meta.size = size;

    return Object.keys(meta).length > 0 ? meta : undefined;
}

function countFailedSteps(results: Record<string, { status: number }>): number {
    return Object.values(results).filter((r) => r.status < 200 || r.status >= 300).length;
}

type RequestWithLog = Request & { log?: ReturnType<typeof child> };

router.post("/composer", async (req: Request, res: Response) => {
    const reqLog = (req as RequestWithLog).log ?? logger;
    const { flowId, payload } = req.body;
    const authHeader = resolveAuthorizationHeader(req);
    const mode = parseOptimizationMode(req.headers["x-optimize"]);
    const experimentMeta = parseExperimentMeta(req);

    if (flowId) {
        const flow = allFlows[flowId];
        if (!flow) {
            reqLog.warn("composer:flow_not_found", { flowId });
            return res.status(404).json({ success: false, error: `Flow "${flowId}" not found.` });
        }

        const start = Date.now();
        reqLog.info("composer:dag:start", { flowId, mode, experimentMeta });

        try {
            const executor = new DAGExecutor(flow, payload || {}, authHeader, mode, experimentMeta, reqLog);
            const result = await executor.execute();

            const failedSteps = countFailedSteps(result.results);
            reqLog.info("composer:dag:complete", {
                flowId,
                mode,
                totalDuration: result.totalDuration,
                totalCost: result.totalCost,
                rounds: result.rounds,
                failedSteps,
                durationMs: Date.now() - start,
            });

            return res.status(200).json({ success: true, type: "dag_flow", flowId, ...result });
        } catch (err: any) {
            reqLog.error("composer:dag:error", {
                flowId,
                error: err.message,
                durationMs: Date.now() - start,
            });
            return res.status(500).json({ success: false, error: err.message });
        }
    }

    if (payload && typeof payload === "object") {
        const results: any[] = [];
        const startTime = Date.now();
        let totalCost = 0;

        reqLog.info("composer:legacy:start", { stepCount: Object.keys(payload).length });

        for (const [alias, call] of Object.entries(payload as Record<string, any>)) {
            const registryKey = resolveKey(call.method || "GET", alias) || alias;
            const entry = apiRegistry[registryKey];

            if (!entry) {
                results.push({ alias, status: 404, error: "Route not found" });
                continue;
            }

            totalCost += entry.costPerInvocation;
            const stepStart = Date.now();

            try {
                let requestData = call.body || {};
                let headers: Record<string, string> = {
                    ...(authHeader ? { Authorization: authHeader } : {}),
                    "Accept-Encoding": "gzip",
                    ...(process.env._X_AMZN_TRACE_ID ? { "X-Amzn-Trace-Id": process.env._X_AMZN_TRACE_ID } : {})
                };

                if (entry.contentType === "multipart/form-data") {
                    const form = new FormData();
                    for (const [k, v] of Object.entries(requestData)) {
                        form.append(k, v);
                    }
                    requestData = form;
                    headers = { ...headers, ...form.getHeaders() };
                } else if (entry.contentType === "application/json") {
                    headers["Content-Type"] = "application/json";
                }

                const response = await axios({
                    url: `${BASE_URL}${entry.path}`,
                    method: entry.method,
                    headers,
                    data: requestData,
                    validateStatus: () => true
                });

                results.push({
                    alias,
                    status: response.status,
                    data: response.data,
                    duration: Date.now() - stepStart,
                    cost: entry.costPerInvocation
                });
            } catch (err: any) {
                results.push({ alias, status: 500, error: err.message });
            }
        }

        const totalDuration = Date.now() - startTime;
        reqLog.info("composer:legacy:complete", {
            totalDuration,
            totalCost,
            failedSteps: results.filter((r) => r.status < 200 || r.status >= 300).length,
        });

        return res.json({
            success: true,
            type: "sequential_legacy",
            totalDuration,
            totalCost,
            results
        });
    }

    reqLog.warn("composer:bad_request", { reason: "missing_flowId_and_payload" });
    return res.status(400).json({ success: false, error: "Missing 'flowId' or 'payload'." });
});

export default router;
