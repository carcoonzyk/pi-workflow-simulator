/**
 * Structural host types for the pi extension (lane B2, pi-workflow-simulator#20
 * item 3).
 *
 * The extension deliberately does **not** import `@earendil-works/pi-coding-agent`.
 * Two reasons, both structural rather than stylistic:
 *
 * - `test/guards/no-real-dispatch.test.ts` forbids that specifier in authored code:
 *   a simulator that could import the host extension could reach a real sub-agent
 *   dispatcher, which is the one thing this project must never do;
 * - the tool surface this package needs is four fields wide, so depending on the
 *   host's full type graph would couple the simulator to a package it is not
 *   allowed to load.
 *
 * What is declared here is exactly the shape the host reads at runtime: a name, a
 * description, a JSON-Schema parameter object, an exposure, and an `execute()`
 * returning `content` plus `details`. `structuredContent` is what a Codemode script
 * receives instead of text (the host substitutes it when `outputSchema` is present).
 */

interface TextContent {
  readonly type: "text";
  readonly text: string;
}

export interface ToolResult {
  readonly content: readonly TextContent[];
  /** Model-facing detail for rendering; never the whole trace. */
  readonly details: Readonly<Record<string, unknown>>;
  /** Structured payload for Codemode scripts; must match `outputSchema`. */
  readonly structuredContent?: unknown;
  /** True only when no judgement could be produced (exit 2 or 4). */
  readonly isError?: boolean;
}

/** A tool as the host registers it; only the fields this package uses. */
export interface SimulatorToolDefinition {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  /** JSON Schema object; the host validates call arguments against it. */
  readonly parameters: Readonly<Record<string, unknown>>;
  /** JSON Schema of `structuredContent`; makes the result structured for scripts. */
  readonly outputSchema: Readonly<Record<string, unknown>>;
  readonly exposure: "deferred";
  readonly namespace?: {
    readonly name: string;
    readonly aliases?: readonly string[];
    readonly description?: string;
  };
  readonly annotations?: {
    readonly readOnlyHint?: boolean;
    readonly destructiveHint?: boolean;
    readonly idempotentHint?: boolean;
    readonly openWorldHint?: boolean;
  };
  execute(
    toolCallId: string,
    params: unknown,
    signal: AbortSignal | undefined,
    onUpdate: unknown,
    context: unknown,
  ): Promise<ToolResult>;
}

/** The host's notification surface: a system message, never model context. */
export interface ExtensionContext {
  readonly ui: {
    notify(message: string, type?: "info" | "warning" | "error"): void;
  };
}

/** The slice of the host API the factory needs. */
export interface ExtensionApi {
  registerTool(definition: SimulatorToolDefinition): void;
  /**
   * Lifecycle seam (pi-workflow-simulator#108). Optional on purpose: the drawer's
   * final check needs `session_start`, while a host that offers no events (and the
   * registration probes) must still get phase-1 registration without a crash.
   */
  on?(event: "session_start", handler: (event: unknown, ctx: ExtensionContext) => void): void;
}
