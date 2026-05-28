import { Router } from "express";
import { allFlows } from "./dag.js";
import { DAGExecutor } from "./dagExecutor.js";
import { apiRegistry, resolveKey } from "./apiRegistry.js";
import axios from "axios";
const router = Router();
const BASE_URL = process.env.INTERNAL_API_BASE_URL || "http://localhost:3000";
/**
 * POST /composer
 *
 * Orchestrates multiple API calls.
 *
 * Priority 1: DAG Flow Execution
 * If 'flowId' is provided, it executes a predefined DAG flow from dag.ts.
 * This is parallelized, cost-aware, and handles dependencies.
 *
 * Priority 2: Sequential Execution (Legacy)
 * If 'payload' is provided without 'flowId', it executes routes one-by-one.
 */
router.post("/composer", async (req, res) => {
    const { flowId, payload } = req.body;
    const authHeader = req.headers.authorization;
    const mode = req.headers["x-optimize"] || "speed";
    // ── DAG FLOW EXECUTION ──────────────────────────────────────────────────
    if (flowId) {
        const flow = allFlows[flowId];
        if (!flow) {
            return res.status(404).json({
                success: false,
                error: `Flow "${flowId}" not found in DAG registry.`,
            });
        }
        try {
            const executor = new DAGExecutor(flow, payload || {}, authHeader, mode);
            const result = await executor.execute();
            return res.status(200).json({
                success: true,
                type: "dag_flow",
                flowId,
                optimization: mode,
                ...result
            });
        }
        catch (err) {
            return res.status(500).json({
                success: false,
                error: err.message,
                stack: process.env.NODE_ENV === "development" ? err.stack : undefined
            });
        }
    }
    // ── LEGACY SEQUENTIAL EXECUTION ──────────────────────────────────────────
    if (payload && typeof payload === "object") {
        const results = [];
        const startTime = Date.now();
        let totalCost = 0;
        for (const [alias, call] of Object.entries(payload)) {
            const registryKey = resolveKey(call.method || "GET", alias) || alias;
            const entry = apiRegistry[registryKey];
            if (!entry) {
                results.push({ alias, status: 404, error: "Route not found" });
                continue;
            }
            totalCost += entry.costPerInvocation;
            const stepStart = Date.now();
            try {
                const response = await axios({
                    url: `${BASE_URL}${entry.path}`,
                    method: entry.method,
                    headers: {
                        ...(authHeader ? { Authorization: authHeader } : {}),
                        "Content-Type": "application/json"
                    },
                    data: call.body || {},
                    validateStatus: () => true
                });
                results.push({
                    alias,
                    status: response.status,
                    data: response.data,
                    duration: Date.now() - stepStart,
                    cost: entry.costPerInvocation
                });
            }
            catch (err) {
                results.push({ alias, status: 500, error: err.message });
            }
        }
        return res.json({
            success: true,
            type: "sequential_legacy",
            totalDuration: Date.now() - startTime,
            totalCost,
            results
        });
    }
    return res.status(400).json({
        success: false,
        error: "Missing 'flowId' or 'payload' in request body.",
    });
});
export default router;
