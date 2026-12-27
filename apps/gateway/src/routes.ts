export const SERVICES = ['albums', 'photos', 'notifications', 'reports'] as const;
export type ServiceName = (typeof SERVICES)[number];

/** Which container answers which address. The first match wins, so the exact ones come first.
 * Addresses under /internal are for the services themselves and must not be added here. */
const ROUTES: readonly (readonly [RegExp, ServiceName])[] = [
  [/^\/albums\/[^/]+\/(photos|face-groups)$/, 'photos'],
  [/^\/(albums|public|shared)(\/|$)/, 'albums'],
  [/^\/photos\//, 'photos'],
  [/^\/(notifications|socket\.io)(\/|$)/, 'notifications'],
  [/^\/(reports|admin|me)(\/|$)/, 'reports'],
];

export function serviceFor(path: string): ServiceName | undefined {
  return ROUTES.find(([pattern]) => pattern.test(path))?.[1];
}
