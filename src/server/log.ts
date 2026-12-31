/**
 * The per-call log: one JSON line on stderr for every tool call.
 *
 * A line carries the tool, how it ended (`ok`, or the problem code with its
 * HTTP status), the milliseconds it took and the bytes of the result the agent
 * received. It never carries arguments (a query or a memory is the user's
 * content) nor a credential. Success logs at DEBUG; a refusal by request rate
 * or a server-side failure (429, 5xx) at WARN; any other failure at INFO.
 *
 * stderr, because on stdio stdout carries only protocol frames.
 */

import type { LogLevel } from "../config/index.js";
import type { Outcome } from "./result.js";

const RANK: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface ToolCall {
  tool: string;
  outcome: Outcome;
  ms: number;
  resultBytes: number;
}

export class CallLog {
  constructor(
    private readonly threshold: LogLevel,
    private readonly write: (line: string) => void = (line) =>
      process.stderr.write(`${line}\n`),
  ) {}

  call({ tool, outcome, ms, resultBytes }: ToolCall): void {
    const level = levelOf(outcome);
    if (RANK[level] < RANK[this.threshold]) return;
    this.write(
      JSON.stringify({
        ts: new Date().toISOString(),
        level,
        event: "tool_call",
        tool,
        status: outcome.status,
        ...(outcome.http === undefined ? {} : { http: outcome.http }),
        ms: Math.round(ms * 10) / 10,
        result_bytes: resultBytes,
      }),
    );
  }
}

function levelOf(outcome: Outcome): LogLevel {
  if (outcome.status === "ok") return "debug";
  if (outcome.http !== undefined && (outcome.http === 429 || outcome.http >= 500))
    return "warn";
  return "info";
}
