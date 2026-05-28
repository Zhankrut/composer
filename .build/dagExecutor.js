import axios from "axios";
import { apiRegistry } from "./apiRegistry.js";
const BASE_URL = process.env.INTERNAL_API_BASE_URL || "http://localhost:3000";
export class DAGExecutor {
    flow;
    initialPayload;
    authHeader;
    mode;
    results = {};
    startTimes = {};
    constructor(flow, initialPayload, authHeader, mode = "speed") {
        this.flow = flow;
        this.initialPayload = initialPayload;
        this.authHeader = authHeader;
        this.mode = mode;
    }
    /**
     * Executes the DAG flow.
     */
    async execute() {
        const startTime = Date.now();
        const pending = new Set(Object.keys(this.flow));
        let roundCount = 0;
        while (pending.size > 0) {
            roundCount++;
            // Find nodes whose dependencies are all met
            const currentRound = Array.from(pending).filter(alias => {
                const node = this.flow[alias];
                return node.dependsOn.every(dep => dep in this.results);
            });
            if (currentRound.length === 0) {
                throw new Error("Deadlock detected in DAG or missing dependencies.");
            }
            // Execute current round in parallel
            await Promise.all(currentRound.map(alias => this.executeStep(alias)));
            // Remove executed nodes from pending
            currentRound.forEach(alias => pending.delete(alias));
        }
        const totalDuration = Date.now() - startTime;
        const totalCost = Object.values(this.results).reduce((sum, r) => sum + r.cost, 0);
        return {
            totalDuration,
            totalCost,
            rounds: roundCount,
            results: this.results
        };
    }
    async executeStep(alias) {
        const node = this.flow[alias];
        const selectedKey = this.selectBestKey(node);
        const entry = apiRegistry[selectedKey];
        const stepStart = Date.now();
        const result = {
            alias,
            key: selectedKey,
            status: 0,
            data: null,
            duration: 0,
            cost: entry.costPerInvocation
        };
        try {
            const body = this.resolveBody(node);
            const method = entry.method;
            const url = `${BASE_URL}${this.resolvePath(entry.path, body)}`;
            const headers = {
                ...(this.authHeader ? { Authorization: this.authHeader } : {}),
                "Content-Type": "application/json"
            };
            const config = {
                url,
                method,
                headers,
                data: body,
                validateStatus: () => true
            };
            const response = await axios(config);
            result.status = response.status;
            result.data = response.data;
        }
        catch (err) {
            result.status = 500;
            result.error = err.message;
        }
        finally {
            result.duration = Date.now() - stepStart;
            this.results[alias] = result;
        }
    }
    /**
     * Logic for "Cost-Aware" selection.
     */
    selectBestKey(node) {
        if (!node.alternatives || node.alternatives.length === 0)
            return node.key;
        const options = [node.key, ...node.alternatives];
        return options.reduce((best, current) => {
            const bestEntry = apiRegistry[best];
            const currentEntry = apiRegistry[current];
            if (this.mode === "cost") {
                return currentEntry.costPerInvocation < bestEntry.costPerInvocation ? current : best;
            }
            else {
                return currentEntry.estimatedLatency < bestEntry.estimatedLatency ? current : best;
            }
        });
    }
    /**
     * Injects data from previous steps into the current request body.
     */
    resolveBody(node) {
        const body = { ...(this.initialPayload[node.key] || this.initialPayload[node.description] || {}) };
        if (node.dataFrom) {
            for (const [targetField, sourcePath] of Object.entries(node.dataFrom)) {
                const [sourceAlias, ...pathParts] = sourcePath.split(".");
                const sourceResult = this.results[sourceAlias];
                if (sourceResult) {
                    let val = sourceResult;
                    for (const part of pathParts) {
                        val = val ? val[part] : undefined;
                    }
                    body[targetField] = val;
                }
            }
        }
        return body;
    }
    /**
     * Resolves path parameters (e.g. /products/:id -> /products/123)
     */
    resolvePath(path, body) {
        let resolvedPath = path;
        const matches = path.match(/:\w+/g);
        if (matches) {
            for (const match of matches) {
                const paramName = match.substring(1);
                if (body[paramName]) {
                    resolvedPath = resolvedPath.replace(match, body[paramName]);
                    // Optionally remove from body if it's strictly a path param
                    // delete body[paramName]; 
                }
            }
        }
        return resolvedPath;
    }
}
