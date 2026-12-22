import type { ElectronApplication, Page, TestInfo } from '@playwright/test';


export const EX18_A_ROUTES = ['a', 'b', 'c', 'd', 'e'] as const;
export type Ex18ARoute = typeof EX18_A_ROUTES[number];
export const EX18_B_HOLE_ROUTES = ['b', 'c', 'd', 'e'] as const;
export const EX18_C_BASIC_ROUTES = ['a', 'b', 'd', 'e'] as const;


export async function ex18ARoutesFlow(page: Page, info: TestInfo, entry: string, route: Ex18ARoute,
  app?: ElectronApplication): Promise<void> {
  const { ex18RoutesRuntime } = await import('./ex18RoutesRuntime.js');
  return ex18RoutesRuntime.ex18ARoutesFlow(page, info, entry, route, app);
}

export async function ex18BRevolveFlow(page: Page, info: TestInfo, entry: string,
  app?: ElectronApplication): Promise<void> {
  const { ex18RoutesRuntime } = await import('./ex18RoutesRuntime.js');
  return ex18RoutesRuntime.ex18BRevolveFlow(page, info, entry, app);
}

export async function ex18BFlangeFlow(page: Page, info: TestInfo, entry: string,
  route: typeof EX18_B_HOLE_ROUTES[number], app?: ElectronApplication): Promise<void> {
  const { ex18RoutesRuntime } = await import('./ex18RoutesRuntime.js');
  return ex18RoutesRuntime.ex18BFlangeFlow(page, info, entry, route, app);
}

export async function ex18CStepFlow(page: Page, info: TestInfo, entry: string,
  app?: ElectronApplication): Promise<void> {
  const { ex18RoutesRuntime } = await import('./ex18RoutesRuntime.js');
  return ex18RoutesRuntime.ex18CStepFlow(page, info, entry, app);
}

export async function ex18CObliqueFlow(page: Page, info: TestInfo, entry: string,
  route: typeof EX18_C_BASIC_ROUTES[number], app?: ElectronApplication): Promise<void> {
  const { ex18RoutesRuntime } = await import('./ex18RoutesRuntime.js');
  return ex18RoutesRuntime.ex18CObliqueFlow(page, info, entry, route, app);
}
