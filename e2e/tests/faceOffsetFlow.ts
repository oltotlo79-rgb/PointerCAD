import type { Page, TestInfo } from '@playwright/test';
import { clickWorldPoint } from './homeViewProjection.js';

export type ClickWorldPoint = typeof clickWorldPoint;

export async function faceOffsetFlow(page: Page, info: TestInfo, entry: string): Promise<void> {
  const { faceOffsetRuntime } = await import('./faceOffsetRuntime.js');
  return faceOffsetRuntime.faceOffsetFlow(page, info, entry, clickWorldPoint);
}

export async function pushPullFlow(page: Page, entry: string): Promise<void> {
  const { faceOffsetRuntime } = await import('./faceOffsetRuntime.js');
  return faceOffsetRuntime.pushPullFlow(page, entry, clickWorldPoint);
}

export async function faceOffsetHandleFlow(page: Page, entry: string): Promise<void> {
  const { faceOffsetRuntime } = await import('./faceOffsetRuntime.js');
  return faceOffsetRuntime.faceOffsetHandleFlow(page, entry, clickWorldPoint);
}

export async function extrudeHandleFlow(page: Page): Promise<void> {
  const { faceOffsetRuntime } = await import('./faceOffsetRuntime.js');
  return faceOffsetRuntime.extrudeHandleFlow(page);
}
