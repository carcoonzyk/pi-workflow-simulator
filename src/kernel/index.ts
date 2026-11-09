export {
	createSimulationKernel,
	type KernelStatus,
	type SimulationConsoleEntry,
	type SimulationKernel,
	type SimulationKernelOptions,
	type SimulationRunError,
	type SimulationRunResult,
} from "./simulation-kernel.ts";
export {
	CapabilityLedger,
	UNMODELLED_SURFACE_REASONS,
	UnsupportedCapabilityError,
	scanUnmodelledAsyncCapabilities,
	tracedHostSurfaceCapability,
	unsupportedCapability,
} from "./capabilities.ts";
export { createLaunchBridge, toErrorShape, type KernelLaunch, type KernelLaunchBridge, type LaunchBridge } from "./launch-bridge.ts";
export {
	pendingCalls,
	TraceProjector,
	type SimulationTraceEvent,
	type TraceCallOutcome,
	type TraceCallRecord,
	type TraceRawCallRecord,
} from "./trace.ts";
