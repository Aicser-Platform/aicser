/**
 * Whether this page runs inside a live try-it workspace, for code that can't use hooks (utils/api.ts's gate prompts,
 * the pricing listener). useSandboxStatus keeps it current. Plans mean nothing to a visitor trying the product:
 * there, a gate offers to keep the work instead.
 */
let active = false;

export function setInSandbox(value: boolean): void {
  active = value;
}

export function inSandbox(): boolean {
  return active;
}
