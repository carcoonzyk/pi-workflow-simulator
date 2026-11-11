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
export {
	appendHarnessTrailer,
	assertLaunchShape,
	createLaunchBridge,
	LAUNCH_SHAPE_CODES,
	LaunchShapeError,
	stripHarnessTrailer,
	toErrorShape,
	type HarnessTrailerMode,
	type KernelLaunch,
	type KernelLaunchBridge,
	type LaunchAdmission,
	type LaunchBridge,
	type LaunchBridgeOptions,
	type LaunchShapeCode,
	type LaunchShapeField,
} from "./launch-bridge.ts";
export {
	pendingCalls,
	TraceProjector,
	type SimulationTraceEvent,
	type TraceCallOutcome,
	type TraceCallRecord,
	type TraceRawCallRecord,
} from "./trace.ts";
