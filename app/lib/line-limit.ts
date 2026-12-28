/** Most units of one version an order may hold. Every place that limits a quantity reads it here. A quad takes four motors and a build four propeller sets. */
export function lineLimit(sku: string | null | undefined): number {
  return /^(?:OPENMOTOR|ACC-PROP)-/.test(sku ?? '') ? 200 : 50;
}
