export type DesktopNsisOptions = readonly [defines: Record<string, unknown>, commands: Record<string, unknown>];
export function windowsPortableBuilderHooks(platform: string): {
  effectiveOptionComputed?: (options: DesktopNsisOptions) => Promise<boolean>;
};
