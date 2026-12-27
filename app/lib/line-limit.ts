/** Most units of one version an order may hold. Every place that limits a quantity reads it here. A quad takes four motors. */
export function lineLimit(sku: string | null | undefined): number {
  return sku?.startsWith('OPENMOTOR-') ? 200 : 50;
}
