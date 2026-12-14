import { findComponent, type AssemblyDocument, type JointKind, type MateKind } from '@pointercad/model';
import type { ToolMenuItem } from './menuItem.js';
import { AngleConstraintIcon, ChainIcon, ChamferIcon, CoincidentConstraintIcon, ConcentricConstraintIcon, CubeIcon, CylinderIcon, DistanceConstraintIcon, FixConstraintIcon, LayersIcon, MeasureIcon, ParallelConstraintIcon, PerpendicularConstraintIcon, RevolveIcon, ScaleIcon, SphereIcon, SymmetricConstraintIcon, TangentConstraintIcon, ThreadShaftIcon, TransformIcon, WidthCenterConstraintIcon } from '../icons.js';

export type AssemblyMenuActionId =
  | 'placePart'
  | 'placeStandardPart'
  | 'placeWorker'
  | 'placeSubAssembly'
  | 'replacePart'
  | 'toggleFixed'
  | 'boltedJoint'
  | 'frameSlotFastening'
  | 'releaseFastening'
  | 'filletWeld'
  | 'circularFilletWeld'
  | 'jointCheck'
  | 'jointSwap'
  | 'memberStretch'
  | 'dimensionMove'
  | 'driveBelt'
  | 'createPart';

/**
 * 「組む」の正本。配置・置換・固定の後に締結、溶接、接合の確認と変更、伸縮、寸法移動、ベルト・チェーン、部品の作成を並べる。
 */
export const ASSEMBLY_MENU_ITEMS: readonly ToolMenuItem<AssemblyMenuActionId>[] = [
  { id: 'placePart', labelKey: 'assembly.tool.placePart', tooltipKey: 'assembly.tool.placePartTooltip', Icon: CubeIcon },
  { id: 'placeStandardPart', labelKey: 'assembly.tool.placeStandardPart', tooltipKey: 'assembly.tool.placeStandardPartTooltip', Icon: ThreadShaftIcon },
  { id: 'placeSubAssembly', labelKey: 'assembly.tool.placeSubAssembly', tooltipKey: 'assembly.tool.placeSubAssemblyTooltip', Icon: LayersIcon },
  { id: 'replacePart', labelKey: 'assembly.tool.replacePart', tooltipKey: 'assembly.tool.replacePartTooltip', Icon: TransformIcon },
  { id: 'toggleFixed', labelKey: 'assembly.tool.fixComponent', tooltipKey: 'assembly.tool.fixComponentTooltip', Icon: FixConstraintIcon },
  { id: 'boltedJoint', labelKey: 'assembly.boltedJoint.tool', tooltipKey: 'assembly.boltedJoint.toolTooltip', Icon: ThreadShaftIcon },
  { id: 'frameSlotFastening', labelKey: 'assembly.frameSlot.tool', tooltipKey: 'assembly.frameSlot.toolTooltip', Icon: ThreadShaftIcon },
  { id: 'releaseFastening', labelKey: 'assembly.boltedJoint.release', tooltipKey: 'assembly.boltedJoint.releaseTooltip', Icon: TransformIcon },
  { id: 'filletWeld', labelKey: 'assembly.filletWeld.tool', tooltipKey: 'assembly.filletWeld.toolTooltip', Icon: ChamferIcon },
  { id: 'circularFilletWeld', labelKey: 'assembly.circularFilletWeld.title', tooltipKey: 'assembly.circularFilletWeld.pickPlane', Icon: ChamferIcon },
  { id: 'jointCheck', labelKey: 'assembly.tool.jointCheck', tooltipKey: 'assembly.jointCheck.tooltip', Icon: PerpendicularConstraintIcon },
  { id: 'jointSwap', labelKey: 'assembly.tool.jointSwap', tooltipKey: 'assembly.jointSwap.tooltip', Icon: TransformIcon },
  { id: 'memberStretch', labelKey: 'assembly.tool.memberStretch', tooltipKey: 'assembly.memberStretch.tooltip', Icon: ScaleIcon },
  { id: 'dimensionMove', labelKey: 'assembly.tool.dimensionMove', tooltipKey: 'assembly.dimensionMove.tooltip', Icon: MeasureIcon },
  { id: 'driveBelt', labelKey: 'assembly.tool.driveBelt', tooltipKey: 'assembly.drive.tooltip', Icon: ChainIcon },
  { id: 'createPart', labelKey: 'assembly.tool.createPart', tooltipKey: 'assembly.tool.createPartTooltip', Icon: CubeIcon },
  { id: 'placeWorker', labelKey: 'assembly.worker.title', tooltipKey: 'assembly.worker.toolGuide', Icon: SphereIcon },
];

/** 操作対象と同じ部品の固定状態から、次に行う操作の名前を決める。 */
export function assemblyMenuItems(
  assembly: AssemblyDocument,
  selection: readonly string[],
): readonly ToolMenuItem<AssemblyMenuActionId>[] {
  const components = selection.map(id => findComponent(assembly, id)).filter(component => component !== undefined);
  const component = components.length === 1 ? components[0] : undefined;
  return ASSEMBLY_MENU_ITEMS.map(item => {
    if (item.id !== 'toggleFixed') return item;
    if (component === undefined) return { ...item,
      labelKey: 'assembly.tool.toggleFixed', tooltipKey: 'assembly.tool.toggleFixedTooltip' };
    return component.fixed ? { ...item,
      labelKey: 'assembly.tool.unfixComponent', tooltipKey: 'assembly.tool.unfixComponentTooltip' } : item;
  });
}

export const ASSEMBLY_MATE_TOOLS: readonly (ToolMenuItem<MateKind> & { readonly kind: MateKind })[] = [
  { id: 'coincident', kind: 'coincident', labelKey: 'assembly.tool.mateCoincident', tooltipKey: 'assembly.mate.coincidentTooltip', Icon: CoincidentConstraintIcon },
  { id: 'concentric', kind: 'concentric', labelKey: 'assembly.tool.mateConcentric', tooltipKey: 'assembly.mate.concentricTooltip', Icon: ConcentricConstraintIcon },
  { id: 'distance', kind: 'distance', labelKey: 'assembly.tool.mateDistance', tooltipKey: 'assembly.mate.distanceTooltip', Icon: DistanceConstraintIcon },
  { id: 'angle', kind: 'angle', labelKey: 'assembly.tool.mateAngle', tooltipKey: 'assembly.mate.angleTooltip', Icon: AngleConstraintIcon },
  { id: 'parallel', kind: 'parallel', labelKey: 'assembly.tool.mateParallel', tooltipKey: 'assembly.mate.parallelTooltip', Icon: ParallelConstraintIcon },
  { id: 'perpendicular', kind: 'perpendicular', labelKey: 'assembly.tool.matePerpendicular', tooltipKey: 'assembly.mate.perpendicularTooltip', Icon: PerpendicularConstraintIcon },
  { id: 'symmetric', kind: 'symmetric', labelKey: 'assembly.tool.mateSymmetric', tooltipKey: 'assembly.mate.symmetricTooltip', Icon: SymmetricConstraintIcon },
  { id: 'width', kind: 'width', labelKey: 'assembly.tool.mateWidth', tooltipKey: 'assembly.mate.widthTooltip', Icon: WidthCenterConstraintIcon },
  { id: 'tangent', kind: 'tangent', labelKey: 'assembly.tool.mateTangent', tooltipKey: 'assembly.mate.tangentTooltip', Icon: TangentConstraintIcon },
];

export const ASSEMBLY_JOINT_TOOLS: readonly (ToolMenuItem<JointKind> & { readonly kind: JointKind })[] = [
  { id: 'revolute', kind: 'revolute', labelKey: 'assembly.tool.jointRevolute', tooltipKey: 'assembly.joint.revoluteTooltip', Icon: RevolveIcon },
  { id: 'slider', kind: 'slider', labelKey: 'assembly.tool.jointSlider', tooltipKey: 'assembly.joint.sliderTooltip', Icon: TransformIcon },
  { id: 'cylindrical', kind: 'cylindrical', labelKey: 'assembly.tool.jointCylindrical', tooltipKey: 'assembly.joint.cylindricalTooltip', Icon: CylinderIcon },
  { id: 'ball', kind: 'ball', labelKey: 'assembly.tool.jointBall', tooltipKey: 'assembly.joint.ballTooltip', Icon: SphereIcon },
];

export type MateMenuAction = MateKind | JointKind;
/** 「合わせる」の正本。合致9種 + ジョイント4種。 */
export const MATE_MENU_ITEMS: readonly ToolMenuItem<MateMenuAction>[] = [
  ...ASSEMBLY_MATE_TOOLS,
  ...ASSEMBLY_JOINT_TOOLS,
];
