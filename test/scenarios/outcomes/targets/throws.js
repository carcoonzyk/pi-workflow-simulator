// E2E outcome target (pi-workflow-simulator#23 item 1): the workflow script itself
// throws before returning anything. Execution boundary = rejected.
throw new Error("the workflow rejected the change");
