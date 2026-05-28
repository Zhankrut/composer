import axios, { AxiosRequestConfig } from "axios";
import FormData from "form-data";
import { apiRegistry, RouteRegistryEntry } from "./apiRegistry.js";
import { DAGFlow, DAGNode } from "./dag.js";
import logger, { child } from "./logger.js";
import { ExperimentMeta } from "./composer.js";

const BASE_URL = process.env.INTERNAL_API_BASE_URL || "http://localhost:3000";
const MAX_FAN_OUT = readPositiveInt("COMPOSER_MAX_FAN_OUT", 3);
const FAN_OUT_JITTER_MS = readNonNegativeInt("COMPOSER_FAN_OUT_JITTER_MS", 150);
const ENABLE_STEP_METRICS = process.env.COMPOSER_ENABLE_STEP_METRICS !== "0";

export type OptimizationMode = "cost" | "speed";

export interface StepResult {
    alias: string;
    key: string;
    status: number;
    data: any;
    duration: number;
    cost: number;
    error?: string;
    metrics?: StepMetrics;
}

export interface ExecutionSummary {
    totalDuration: number;
    totalCost: number;
    rounds: number;
    results: Record<string, StepResult>;
}

export interface StepMetrics {
    requestBytes: number;
    responseBytes: number;
    httpDuration: number;
    fanOutLimit: number;
    jitterMs: number;
    compressed: boolean;
}

type StepLogger = ReturnType<typeof child>;

export class DAGExecutor {
    private results: Record<string, StepResult> = {};
    private correlationId: string;
    private log: StepLogger;

    constructor(
        private flow: DAGFlow,
        private initialPayload: Record<string, any>,
        private authHeader?: string,
        private mode: OptimizationMode = "speed",
        private experimentMeta?: ExperimentMeta,
        requestLog?: StepLogger
    ) {
        this.correlationId = process.env._X_AMZN_TRACE_ID || crypto.randomUUID();
        this.log = (requestLog ?? logger).child({
            correlationId: this.correlationId,
            mode: this.mode,
            ...this.experimentMeta,
        });
    }

    async execute(): Promise<ExecutionSummary> {
        const startTime = Date.now();
        const pending = new Set(Object.keys(this.flow));
        let roundCount = 0;

        this.log.info("dag:flow:start", { steps: Object.keys(this.flow) });

        while (pending.size > 0) {
            roundCount++;
            const currentRound = Array.from(pending).filter(alias => {
                const node = this.flow[alias];
                return node.dependsOn.every(dep => dep in this.results);
            });

            if (currentRound.length === 0) {
                throw new Error("Deadlock detected in DAG or missing dependencies.");
            }

            await this.executeRound(currentRound);
            currentRound.forEach(alias => pending.delete(alias));
        }

        const totalDuration = Date.now() - startTime;
        const totalCost = Object.values(this.results).reduce((sum, r) => sum + r.cost, 0);
        const failedSteps = Object.values(this.results).filter(
            (r) => r.status < 200 || r.status >= 300
        ).length;

        this.log.info("dag:flow:complete", {
            totalDuration,
            totalCost,
            rounds: roundCount,
            failedSteps,
        });

        return {
            totalDuration,
            totalCost,
            rounds: roundCount,
            results: this.results
        };
    }

    private async executeRound(aliases: string[]): Promise<void> {
        let cursor = 0;
        const workerCount = Math.min(MAX_FAN_OUT, aliases.length);
        const workers = Array.from({ length: workerCount }, async () => {
            while (cursor < aliases.length) {
                const alias = aliases[cursor++];
                await this.executeStep(alias);
            }
        });

        await Promise.all(workers);
    }

    private async executeStep(alias: string): Promise<void> {
        const node = this.flow[alias];
        const selectedKey = this.selectBestKey(node);
        const entry = apiRegistry[selectedKey];
        const stepStart = Date.now();
        const jitterMs = FAN_OUT_JITTER_MS > 0 ? Math.floor(Math.random() * (FAN_OUT_JITTER_MS + 1)) : 0;

        const result: StepResult = {
            alias,
            key: selectedKey,
            status: 0,
            data: null,
            duration: 0,
            cost: entry?.costPerInvocation ?? 0,
        };

        if (!entry) {
            result.status = 500;
            result.error = `Registry key "${selectedKey}" not found`;
            result.duration = Date.now() - stepStart;
            this.results[alias] = result;
            this.log.error("dag:step:missing_registry", { alias, key: selectedKey });
            return;
        }

        try {
            if (jitterMs > 0) await sleep(jitterMs);

            const bodyData = this.resolveBody(alias, node);
            const url = this.buildUrl(entry, bodyData);

            let requestData: any = bodyData;
            let headers: Record<string, string> = {
                ...(this.authHeader ? { Authorization: this.authHeader } : {}),
                "Accept-Encoding": "gzip",
                "x-correlation-id": this.correlationId,
                ...(process.env._X_AMZN_TRACE_ID ? { "X-Amzn-Trace-Id": process.env._X_AMZN_TRACE_ID } : {}),
                ...(this.experimentMeta?.case ? { "x-experiment-case": this.experimentMeta.case } : {}),
                ...(this.experimentMeta?.run ? { "x-experiment-run": String(this.experimentMeta.run) } : {}),
            };

            if (entry.contentType === "multipart/form-data") {
                const form = new FormData();
                for (const [key, value] of Object.entries(bodyData)) {
                    form.append(key, value);
                }
                requestData = form;
                headers = { ...headers, ...form.getHeaders() };
            } else if (entry.contentType === "application/json") {
                headers["Content-Type"] = "application/json";
            }

            const config: AxiosRequestConfig = {
                url,
                method: entry.method,
                headers,
                data: requestData,
                validateStatus: () => true
            };
            const requestBytes = estimateRequestBytes(requestData);

            this.log.info("dag:step:start", {
                alias,
                key: selectedKey,
                dependsOn: node.dependsOn,
            });

            const httpStart = Date.now();
            const response = await axios(config);
            const httpDuration = Date.now() - httpStart;

            result.status = response.status;
            result.data = response.data;
            result.metrics = {
                requestBytes,
                responseBytes: estimateResponseBytes(response.data, response.headers["content-length"]),
                httpDuration,
                fanOutLimit: MAX_FAN_OUT,
                jitterMs,
                compressed: String(response.headers["content-encoding"] || "").toLowerCase().includes("gzip"),
            };

            if (response.status >= 400) {
                result.error = `Step "${alias}" failed with status ${response.status}`;
                this.log.warn("dag:step:failed", {
                    alias,
                    key: selectedKey,
                    status: response.status,
                });
            }
        } catch (err: any) {
            result.status = 500;
            result.error = err.message;
            this.log.error("dag:step:error", {
                alias,
                key: selectedKey,
                error: err.message,
            });
        } finally {
            result.duration = Date.now() - stepStart;
            this.results[alias] = result;
            this.log.info("dag:step:complete", {
                alias,
                key: selectedKey,
                status: result.status,
                duration: result.duration,
                cost: result.cost,
                ...(ENABLE_STEP_METRICS ? result.metrics : {}),
                ...(result.error ? { error: result.error } : {}),
            });
        }
    }

    private selectBestKey(node: DAGNode): string {
        if (!node.alternatives || node.alternatives.length === 0) return node.key;
        const options = [node.key, ...node.alternatives];
        return options.reduce((best, current) => {
            const bestEntry = apiRegistry[best];
            const currentEntry = apiRegistry[current];
            if (!bestEntry) return current;
            if (!currentEntry) return best;
            if (this.mode === "cost") {
                return currentEntry.costPerInvocation < bestEntry.costPerInvocation ? current : best;
            }
            return currentEntry.estimatedLatency < bestEntry.estimatedLatency ? current : best;
        });
    }

    private resolveBody(alias: string, node: DAGNode): any {
        const sharedFields = Object.fromEntries(
            Object.entries(this.initialPayload).filter(([, value]) =>
                value === null || ["string", "number", "boolean"].includes(typeof value)
            )
        );

        const scopedPayload =
            this.getScopedPayload(alias) ??
            this.getScopedPayload(node.key) ??
            this.getScopedPayload(node.description) ??
            {};

        const body = { ...sharedFields, ...scopedPayload };
        if (node.dataFrom) {
            for (const [targetField, sourcePath] of Object.entries(node.dataFrom)) {
                body[targetField] = this.resolveDataFrom(sourcePath);
            }
        }
        return body;
    }

    /** Walk alias.path; apply common id-field fallbacks for threaded writes. */
    private resolveDataFrom(sourcePath: string): unknown {
        const [sourceAlias, ...pathParts] = sourcePath.split(".");
        let val: unknown = this.results[sourceAlias];
        for (const part of pathParts) {
            val = val != null && typeof val === "object" ? (val as Record<string, unknown>)[part] : undefined;
        }

        if (val !== undefined && val !== null) return val;

        const dotted = pathParts.join(".");
        if (dotted === "data.productId" || dotted === "data.product_id") {
            return this.extractIdFromStepData(sourceAlias, ["productId", "id", "product_id"]);
        }
        if (dotted === "data.paymentId" || dotted === "data.payment_id") {
            return this.extractIdFromStepData(sourceAlias, ["paymentId", "id", "payment_id"]);
        }

        return val;
    }

    private extractIdFromStepData(alias: string, keys: string[]): unknown {
        const step = this.results[alias]?.data;
        if (!step || typeof step !== "object") return undefined;

        const envelope = step as Record<string, unknown>;
        const payload = envelope.data ?? envelope;
        if (!payload || typeof payload !== "object") return undefined;

        const record = payload as Record<string, unknown>;
        for (const key of keys) {
            if (record[key] !== undefined && record[key] !== null) return record[key];
        }
        return undefined;
    }

    private getScopedPayload(key: string): Record<string, any> | null {
        const candidate = this.initialPayload[key];
        return candidate && typeof candidate === "object" && !Array.isArray(candidate) ? candidate : null;
    }

    private buildUrl(entry: RouteRegistryEntry, body: Record<string, any>): string {
        const path = this.resolvePath(entry.path, body);
        const query = new URLSearchParams();

        for (const [name, field] of Object.entries(entry.params)) {
            if (field.in !== "query") continue;
            const value = body[name];
            if (value === undefined || value === null || value === "") continue;
            query.append(name, String(value));
        }

        const queryString = query.toString();
        return `${BASE_URL}${path}${queryString ? `?${queryString}` : ""}`;
    }

    private resolvePath(path: string, body: Record<string, any>): string {
        let resolvedPath = path;
        const matches = path.match(/:\w+/g);
        if (matches) {
            for (const match of matches) {
                const paramName = match.substring(1);
                const value = body[paramName];
                if (value === undefined || value === null || value === "" || Number.isNaN(value)) {
                    throw new Error(`Missing required path parameter "${paramName}" for route "${path}"`);
                }
                resolvedPath = resolvedPath.replace(match, String(value));
            }
        }
        return resolvedPath;
    }
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function estimateRequestBytes(data: unknown): number {
    if (Buffer.isBuffer(data)) return data.byteLength;
    if (data instanceof FormData) {
        const length = data.getLengthSync();
        return Number.isFinite(length) ? length : 0;
    }
    if (typeof data === "string") return Buffer.byteLength(data);
    if (data === undefined || data === null) return 0;
    return Buffer.byteLength(JSON.stringify(data));
}

function estimateResponseBytes(data: unknown, contentLength: unknown): number {
    const parsedLength = Number(contentLength);
    if (Number.isFinite(parsedLength) && parsedLength >= 0) return parsedLength;
    if (Buffer.isBuffer(data)) return data.byteLength;
    if (typeof data === "string") return Buffer.byteLength(data);
    if (data === undefined || data === null) return 0;
    return Buffer.byteLength(JSON.stringify(data));
}

function readPositiveInt(name: string, fallback: number): number {
    const value = Number.parseInt(process.env[name] || "", 10);
    return Number.isFinite(value) && value > 0 ? value : fallback;
}

function readNonNegativeInt(name: string, fallback: number): number {
    const value = Number.parseInt(process.env[name] || "", 10);
    return Number.isFinite(value) && value >= 0 ? value : fallback;
}
