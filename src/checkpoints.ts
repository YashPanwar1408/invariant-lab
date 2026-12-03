import { AsyncLocalStorage } from "node:async_hooks";

type Listener = (label: string) => Promise<void>;
const context = new AsyncLocalStorage<Listener>();

/** Cooperative instrumentation. Outside a bound test operation this is a no-op. */
export async function checkpoint(label: string) {
  await context.getStore()?.(label);
}
export function withCheckpoints<T>(
  listener: Listener,
  operation: () => Promise<T>,
) {
  return context.run(listener, operation);
}

function latch() {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

/** All admitted requests wait here until the runner opens their individual gates. */
export class BatchGate {
  private readonly allHere = latch();
  private readonly gates = new Map<string, ReturnType<typeof latch>>();
  private readonly arrived = new Set<string>();
  constructor(ids: string[]) {
    for (const id of ids) this.gates.set(id, latch());
  }
  wait(id: string) {
    const gate = this.gates.get(id);
    if (!gate || this.arrived.has(id))
      throw new Error("Unexpected checkpoint arrival");
    this.arrived.add(id);
    if (this.arrived.size === this.gates.size) this.allHere.open();
    return gate.promise;
  }
  async ready() {
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.allHere.promise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error("Batch checkpoint timed out")),
            8000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  release(id: string) {
    const gate = this.gates.get(id);
    if (!gate) throw new Error("Unknown release ID");
    gate.open();
  }
  releaseAll() {
    for (const gate of this.gates.values()) gate.open();
  }
}
