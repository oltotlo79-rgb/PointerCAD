import { useLayoutEffect, useRef, useState } from 'react';

import { beginDocumentRequest } from '../store/documentRequest.js';
import { useAppStore } from '../store/useAppStore.js';
import { commitCatalogItemChoice } from './catalogFamilyChoices.js';
import { requiresMeasuredSpringPlacement, resolveMeasuredSpringPlacement } from './measuredSpringPlacement.js';
import type { AccessoryChoices, AccessorySetId } from '@pointercad/model';

type SubmitResult = 'placed' | 'refused' | 'invalidGeometry' | 'stale';
interface MeasuredSpringAccessories {
  readonly setId: AccessorySetId;
  readonly choices: AccessoryChoices;
}

export function useMeasuredSpringSubmission(familyId: string | undefined, itemKey: string | undefined,
  values: Readonly<Record<string, string>>) {
  const required = familyId !== undefined && requiresMeasuredSpringPlacement(familyId);
  const identity = required ? JSON.stringify([familyId, itemKey, Object.entries(values).sort()]) : '';
  const currentLoan = useRef<object | null>(null);
  const [checking, setChecking] = useState(false);
  useLayoutEffect(() => {
    currentLoan.current = null;
    setChecking(false);
    return () => { currentLoan.current = null; };
  }, [identity]);

  const invalidate = (): void => {
    if (currentLoan.current === null) return;
    currentLoan.current = null;
    setChecking(false);
  };

  const submit = async (accessory: MeasuredSpringAccessories | undefined): Promise<SubmitResult> => {
    if (currentLoan.current !== null) return 'stale';
    if (!required || familyId === undefined || itemKey === undefined) return 'refused';
    const initial = useAppStore.getState();
    const runner = initial.assemblyReplacementRunner;
    if (!initial.standardPartPickerOpen || initial.assembly === null || runner === null) return 'refused';
    const selected = commitCatalogItemChoice(familyId, itemKey, values);
    if (!selected.ok) return 'refused';
    const request = beginDocumentRequest('placeMeasuredSpring', initial);
    const loan = {};
    currentLoan.current = loan;
    setChecking(true);
    const isCurrent = () => {
      const state = useAppStore.getState();
      return currentLoan.current === loan && request.isCurrent() && state.standardPartPickerOpen
        && state.assemblyComponentPick === initial.assemblyComponentPick;
    };
    try {
      const bodies = await resolveMeasuredSpringPlacement(runner, selected.value.source, isCurrent);
      if (!isCurrent()) return 'stale';
      return useAppStore.getState().placeCatalogItemWithGeometry(familyId, itemKey, values, { accessory, bodies })
        ? 'placed' : 'invalidGeometry';
    } catch {
      return isCurrent() ? 'invalidGeometry' : 'stale';
    } finally {
      if (currentLoan.current === loan) {
        currentLoan.current = null;
        setChecking(false);
      }
    }
  };
  return { required, checking, invalidate, submit };
}
