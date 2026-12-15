import { expressionValueFromNumber } from '@pointercad/expression';
import {
  CATALOG_FAMILY_ID, STANDARD_CATALOG_ID, addComponent, addVec3, belowMagnitude, applyAccessorySet, findDeepGrooveBallBearing, PRODUCT_CATALOG_REGISTRY, createComponentFor, crossVec3, dotVec3, lengthVec3, quaternionFromAxisAngle, resolveSubShapeReference, scaleVec3,
  subVec3, moveComponent, rigidGroupMemberIds, withinMagnitude, type AccessoryChoices, type AccessorySetId,
  type AssemblyComponent, type AssemblyDocument, type MateTarget, type Quaternion, type SolidBody, type SolidEdgeEntry, type SolidFaceEntry, type Vec3,
} from '@pointercad/model';

import type { AssemblyView } from '../store/assemblySlice.js';
import { commitCatalogItemChoice } from './catalogFamilyChoices.js';
import { commitStandardPartChoice } from './standardPartPicker.js';
import { commitMate, createMateDraft, resolveCurrentMateTarget } from './mateCommands.js';

const Z: Vec3 = [0, 0, 1];
const AXIS_SEAT_ANGULAR_TOLERANCE = 1e-6;
const AXIS_SEAT_LENGTH_TOLERANCE = 1e-6;

const RADIAL_BEARINGS = new Set<string>([
  CATALOG_FAMILY_ID.selfAligningBallCylindrical,
  CATALOG_FAMILY_ID.selfAligningRollerCylindrical,
  CATALOG_FAMILY_ID.thinOpenDeepGrooveBearing,
  CATALOG_FAMILY_ID.angularContactBallBearing, CATALOG_FAMILY_ID.cylindricalRollerBearingNu, CATALOG_FAMILY_ID.cylindricalRollerBearingNj,
  CATALOG_FAMILY_ID.cylindricalRollerBearingNup, CATALOG_FAMILY_ID.cylindricalRollerBearingN, CATALOG_FAMILY_ID.cylindricalRollerBearingNf,
]);

function radialSeat(d: number | undefined, D: number | undefined, width: number | undefined): 0 | null {
  // Both radial builders extrude their inner ring from the XY plane along +Z over the published width.
  return d !== undefined && D !== undefined && width !== undefined && d > 0 && d < D && width > 0
    && Number.isFinite(D) && Number.isFinite(width) ? 0 : null;
}

interface RingMountProfile { readonly kind: 'ring'; readonly seatHeight: 0 }
interface SinteredMountProfile { readonly kind: 'sinteredSleeve'; readonly seatHeight: 0; readonly sleeve: SinteredSleeveMount }
type CatalogMountProfile = RingMountProfile | SinteredMountProfile
  | { readonly kind: 'camFollower'; readonly seatHeight: number }
  | { readonly kind: 'adjuster'; readonly seatHeight: number };
export type ReleasedMountProfile = RingMountProfile | SinteredMountProfile | { readonly kind: 'shaft'; readonly seatHeight: 0 };

const RING_MOUNT: RingMountProfile = { kind: 'ring', seatHeight: 0 };

/** One catalogue profile controls both seat height and the support geometry required at placement. */
function catalogMountProfile(familyId: string, itemKey: string): CatalogMountProfile | null {
  if (familyId === CATALOG_FAMILY_ID.wrappedBush) return RING_MOUNT;
  if (familyId === CATALOG_FAMILY_ID.sinteredBushStraight) {
    const sleeve = sinteredSleeveMount(itemKey);
    return sleeve === null ? null : { kind: 'sinteredSleeve', seatHeight: 0, sleeve };
  }
  const row = PRODUCT_CATALOG_REGISTRY.loaded(familyId)?.rows.find((entry) => entry.key === itemKey);
  if (RADIAL_BEARINGS.has(familyId)) {
    return row?.verified === true && radialSeat(row.dims.boreDiameter, row.dims.outsideDiameter, row.dims.width) !== null
      ? RING_MOUNT : null;
  }
  if (familyId === CATALOG_FAMILY_ID.camFollowerStudMetric) {
    const width = row?.dims.ringWidth;
    const length = row?.dims.overallLength;
    // The modeled shoulder is where the outer ring ends and the coaxial stud emerges.
    return row?.verified === true && width !== undefined && length !== undefined
      && Number.isFinite(width) && Number.isFinite(length) && width > 0 && width < length
      ? { kind: 'camFollower', seatHeight: width } : null;
  }
  if (familyId !== CATALOG_FAMILY_ID.tSlotAdjuster) return null;
  const dims = row?.dims;
  if (dims?.padDiameter === undefined || dims.padThickness === undefined) return null;
  const height = dims.padThickness + (dims.hexHeight ?? 0);
  return Number.isFinite(height) && height > 0 ? { kind: 'adjuster', seatHeight: height } : null;
}

export function releasedMountProfile(source: AssemblyComponent['source']): ReleasedMountProfile | null {
  if (source.kind !== 'standardPart') return null;
  if (source.catalog === STANDARD_CATALOG_ID.deepGrooveBallBearing) return RING_MOUNT;
  if (source.catalog !== STANDARD_CATALOG_ID.catalogItem) return null;
  const family = source.options.family ?? '';
  if (family === CATALOG_FAMILY_ID.linearShaftSpecified) return { kind: 'shaft', seatHeight: 0 };
  const profile = catalogMountProfile(family, source.options.item ?? '');
  if (profile === null) return null;
  switch (profile.kind) {
    case 'ring': case 'sinteredSleeve': return profile;
    case 'camFollower': case 'adjuster': return null;
    default: return profile satisfies never;
  }
}

export function supportsMechanicalMount(familyId: string, itemKey: string): boolean {
  return catalogMountProfile(familyId, itemKey) !== null;
}

interface CatalogMountChoice {
  readonly familyId: string;
  readonly itemKey: string;
  readonly values: Readonly<Record<string, string>> | undefined;
}

export type MechanicalMountChoice = CatalogMountChoice | { readonly standardBearing: string };

export function supportsStandardBearingMount(choiceKey: string): boolean {
  return standardBearingSeat(choiceKey) !== null;
}

function standardBearingSeat(choiceKey: string): number | null {
  const selected = commitStandardPartChoice(STANDARD_CATALOG_ID.deepGrooveBallBearing, choiceKey, '', 'annexJA', 'coarse');
  if (!selected.ok) return null;
  const row = findDeepGrooveBallBearing(selected.value.source.size);
  return row?.verified === true ? radialSeat(row.boreDiameter, row.outsideDiameter, row.width) : null;
}

interface MechanicalMountOptions {
  readonly accessory?: { readonly setId: AccessorySetId; readonly choices: AccessoryChoices };
  readonly axis: MateTarget;
  readonly seat: MateTarget;
  readonly reversed: boolean;
  readonly documentId: string;
}

export type MechanicalMountRequest = MechanicalMountOptions & MechanicalMountChoice;
export type MechanicalMountFixture = Omit<MechanicalMountOptions, 'axis' | 'seat'> & MechanicalMountChoice;

function rotationToAxis(direction: Vec3): Quaternion {
  const cross = crossVec3(Z, direction);
  const sine = lengthVec3(cross);
  const cosine = dotVec3(Z, direction);
  return sine < 1e-12 ? (cosine < 0 ? [1, 0, 0, 0] : [0, 0, 0, 1])
    : quaternionFromAxisAngle(scaleVec3(cross, 1 / sine), Math.atan2(sine, cosine));
}

export function mechanicalContactFor(document: AssemblyDocument, view: AssemblyView, axisRef: MateTarget, seatRef: MateTarget):
{ readonly point: Vec3; readonly axis: Vec3; readonly seatSign: number } | null {
  if (axisRef.componentId !== seatRef.componentId || axisRef.kind !== 'subShape' || seatRef.kind !== 'subShape') return null;
  const axis = resolveCurrentMateTarget(document, view, axisRef);
  const seat = resolveCurrentMateTarget(document, view, seatRef);
  if (!axis.ok || axis.target.kind !== 'cylinder' || axis.target.axisOrigin === undefined
    || axis.target.direction === null || !seat.ok || seat.target.kind !== 'plane'
    || seat.target.direction === null) return null;
  const alignment = dotVec3(axis.target.direction, seat.target.direction);
  if (!Number.isFinite(alignment) || belowMagnitude(alignment, 1 - AXIS_SEAT_ANGULAR_TOLERANCE)) return null;
  const along = dotVec3(subVec3(seat.target.point, axis.target.axisOrigin), seat.target.direction) / alignment;
  return { point: addVec3(axis.target.axisOrigin, scaleVec3(axis.target.direction, along)),
    axis: axis.target.direction, seatSign: Math.sign(alignment) };
}

/** A selected adjuster seat must be the face at the mouth of that bore. */
function isAdjusterBoreSeat(view: AssemblyView, axis: MateTarget, seat: MateTarget): boolean {
  if (axis.kind !== 'subShape' || seat.kind !== 'subShape' || axis.ref.bodyFeatureId !== seat.ref.bodyFeatureId) return false;
  const partKey = view.resolved.partKeys.get(axis.componentId);
  const bodies = partKey === undefined ? [] : view.bodies.get(partKey)?.filter((body) => body.featureId === axis.ref.bodyFeatureId) ?? [];
  const body = bodies[0];
  if (bodies.length !== 1 || body?.isValid !== true) return false;
  const cylinderMatch = resolveSubShapeReference(body, axis.ref);
  const planeMatch = resolveSubShapeReference(body, seat.ref);
  if (cylinderMatch.status !== 'matched' || planeMatch.status !== 'matched') return false;
  const cylinder = body.faces.find((face) => face.index === cylinderMatch.match.reference.index && face.surfaceKind === 'cylinder');
  const plane = body.faces.find((face) => face.index === planeMatch.match.reference.index && face.surfaceKind === 'plane');
  return body.edges.some((edge) => edge.curveKind === 'circle' && edge.axis !== null && edge.length > 0
    && cylinder?.boundaryEdgeIndices?.includes(edge.index) === true
    && plane?.boundaryEdgeIndices?.includes(edge.index) === true);
}

interface SinteredSleeveMount {
  readonly innerRadius: number;
  readonly outerRadius: number;
  readonly length: number;
}

function sinteredSleeveMount(itemKey: string): SinteredSleeveMount | null {
  const row = PRODUCT_CATALOG_REGISTRY.loaded(CATALOG_FAMILY_ID.sinteredBushStraight)?.rows.find((entry) => entry.key === itemKey);
  if (row?.verified !== true) return null;
  const { innerDiameter, outerDiameter, length } = row.dims;
  return innerDiameter !== undefined && outerDiameter !== undefined && length !== undefined
    && radialSeat(innerDiameter, outerDiameter, length) !== null
    ? { innerRadius: innerDiameter / 2, outerRadius: outerDiameter / 2, length } : null;
}

/** Show exactly the catalogue dimensions used by the compatible shaft check. */
export function sinteredSleeveSupportDimensions(familyId: string, itemKey: string):
{ readonly diameter: number; readonly length: number } | null {
  if (familyId !== CATALOG_FAMILY_ID.sinteredBushStraight) return null;
  const sleeve = sinteredSleeveMount(itemKey);
  return sleeve === null ? null : { diameter: 2 * sleeve.innerRadius, length: sleeve.length };
}

function currentMountFace(view: AssemblyView, target: MateTarget): { body: SolidBody; face: SolidFaceEntry } | null {
  if (target.kind !== 'subShape') return null;
  const partKey = view.resolved.partKeys.get(target.componentId);
  const bodies = partKey === undefined ? [] : view.bodies.get(partKey)?.filter((body) => body.featureId === target.ref.bodyFeatureId) ?? [];
  const body = bodies[0];
  if (bodies.length !== 1 || body?.isValid !== true || body.bodyKind !== 'solid') return null;
  const resolved = resolveSubShapeReference(body, target.ref);
  if (resolved.status !== 'matched' || resolved.match.geometry.kind !== 'face') return null;
  const face = body.faces.find((entry) => entry.index === resolved.match.reference.index);
  return face === undefined ? null : { body, face };
}

interface SleeveSupportSpan {
  readonly origin: Vec3;
  readonly axis: Vec3;
  readonly from: number;
  readonly to: number;
}

function sinteredShaft(view: AssemblyView, axis: MateTarget, sleeve: SinteredSleeveMount) {
  const selected = currentMountFace(view, axis);
  if (selected === null) return null;
  const { surfaceKind, cylinderExterior, cylinderSpan, axis: direction, axisOrigin, radius } = selected.face;
  if (surfaceKind !== 'cylinder' || cylinderExterior !== true || cylinderSpan == null
    || direction === null || !withinMagnitude(lengthVec3(direction) - 1, AXIS_SEAT_ANGULAR_TOLERANCE)
    || axisOrigin == null || !axisOrigin.every(Number.isFinite)
    || radius === null || !withinMagnitude(radius - sleeve.innerRadius, AXIS_SEAT_LENGTH_TOLERANCE)) return null;
  const [from, to] = cylinderSpan;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from
    || to - from + AXIS_SEAT_LENGTH_TOLERANCE < sleeve.length) return null;
  const support: SleeveSupportSpan = { origin: axisOrigin, axis: direction, from, to };
  return { ...selected, support };
}

/** The shoulder opens onto the end of the actual supporting cylinder. */
function sleeveSupportFromShoulder(support: SleeveSupportSpan, plane: SolidFaceEntry, center: Vec3, length: number): boolean {
  if (plane.axis === null || !withinMagnitude(lengthVec3(plane.axis) - 1, AXIS_SEAT_ANGULAR_TOLERANCE)) return false;
  const direction = dotVec3(support.axis, plane.axis);
  if (!withinMagnitude(Math.abs(direction) - 1, AXIS_SEAT_ANGULAR_TOLERANCE)) return false;
  const offset = subVec3(center, support.origin);
  const t = dotVec3(offset, support.axis);
  if (!withinMagnitude(lengthVec3(crossVec3(offset, support.axis)), AXIS_SEAT_LENGTH_TOLERANCE)
    || !withinMagnitude(dotVec3(subVec3(center, plane.centroid), plane.axis), AXIS_SEAT_LENGTH_TOLERANCE)) return false;
  const start = direction > 0 ? support.from : support.to;
  const end = t + Math.sign(direction) * length;
  return withinMagnitude(t - start, AXIS_SEAT_LENGTH_TOLERANCE)
    && end >= support.from - AXIS_SEAT_LENGTH_TOLERANCE && end <= support.to + AXIS_SEAT_LENGTH_TOLERANCE;
}

function fullShoulderCircle(edge: SolidEdgeEntry): boolean {
  return edge.curveKind === 'circle' && edge.radius !== null && edge.radius > 0 && edge.axis !== null
    && edge.axisOrigin != null && withinMagnitude(edge.length - 2 * Math.PI * edge.radius, AXIS_SEAT_LENGTH_TOLERANCE);
}

function sinteredShaftSeat(view: AssemblyView, axis: MateTarget, seat: MateTarget, sleeve: SinteredSleeveMount): boolean {
  const shaft = sinteredShaft(view, axis, sleeve);
  const shoulder = currentMountFace(view, seat);
  if (axis.componentId !== seat.componentId || shaft === null || shoulder === null || shaft.body !== shoulder.body
    || shoulder.face.surfaceKind !== 'plane' || shoulder.face.boundaryEdgeIndices?.length !== 2) return false;
  const edges = shaft.body.edges.filter((edge) => shoulder.face.boundaryEdgeIndices?.includes(edge.index) === true);
  if (edges.length !== 2 || !edges.every(fullShoulderCircle)) return false;
  const inner = edges.find((edge) => shaft.face.boundaryEdgeIndices?.includes(edge.index) === true);
  const outer = edges.find((edge) => edge !== inner);
  if (inner?.axisOrigin == null || inner.radius === null || outer?.axisOrigin == null || outer.radius === null) return false;
  return withinMagnitude(inner.radius - sleeve.innerRadius, AXIS_SEAT_LENGTH_TOLERANCE)
    && outer.radius > inner.radius
    && outer.radius + AXIS_SEAT_LENGTH_TOLERANCE >= sleeve.outerRadius
    && withinMagnitude(lengthVec3(subVec3(inner.axisOrigin, outer.axisOrigin)), AXIS_SEAT_LENGTH_TOLERANCE)
    && sleeveSupportFromShoulder(shaft.support, shoulder.face, inner.axisOrigin, sleeve.length);
}

/** Resolve the support without relaxing the requirements of the corresponding placement action. */
export function mechanicalMountContact(document: AssemblyDocument, view: AssemblyView,
  profile: CatalogMountProfile | ReleasedMountProfile, axis: MateTarget, seat: MateTarget): ReturnType<typeof mechanicalContactFor> {
  switch (profile.kind) {
    case 'sinteredSleeve': if (!sinteredShaftSeat(view, axis, seat, profile.sleeve)) return null; break;
    case 'adjuster': if (!isAdjusterBoreSeat(view, axis, seat)) return null; break;
    case 'ring': case 'camFollower': case 'shaft': break;
    default: return profile satisfies never;
  }
  return mechanicalContactFor(document, view, axis, seat);
}

/** Accept the same shaft selected for the final two-mate action. */
export function supportsMechanicalMountShaft(document: AssemblyDocument, view: AssemblyView,
  choice: MechanicalMountChoice, target: MateTarget): boolean {
  const resolved = resolveCurrentMateTarget(document, view, target);
  if (!resolved.ok || resolved.target.kind !== 'cylinder' || resolved.target.axisOrigin === undefined) return false;
  if (!('familyId' in choice) || choice.familyId !== CATALOG_FAMILY_ID.sinteredBushStraight) return true;
  const profile = catalogMountProfile(choice.familyId, choice.itemKey);
  return profile?.kind === 'sinteredSleeve' && sinteredShaft(view, target, profile.sleeve) !== null;
}

/** Build one document with the part and both mates, or no document at all. */
export function mountedMechanicalDocument(document: AssemblyDocument, view: AssemblyView,
  request: MechanicalMountRequest): AssemblyDocument | null {
  const profile = 'standardBearing' in request ? (standardBearingSeat(request.standardBearing) === null ? null : RING_MOUNT)
    : catalogMountProfile(request.familyId, request.itemKey);
  if (profile === null) return null;
  const geometry = mechanicalMountContact(document, view, profile, request.axis, request.seat);
  if (geometry === null) return null;
  const seatHeight = profile.seatHeight;
  // A reversed sleeve bears on its other end and stays on the same side of the shoulder.
  const contactHeight = profile.kind === 'sinteredSleeve' && request.reversed ? profile.sleeve.length : seatHeight;
  const orientation = (seatHeight === 0 ? 1 : -1) * (request.reversed ? -1 : 1);
  const direction = scaleVec3(geometry.axis, geometry.seatSign * orientation);
  const origin = subVec3(geometry.point, scaleVec3(direction, contactHeight));
  const picked = 'standardBearing' in request
    ? commitStandardPartChoice(STANDARD_CATALOG_ID.deepGrooveBallBearing, request.standardBearing, '', 'annexJA', 'coarse')
    : commitCatalogItemChoice(request.familyId, request.itemKey, request.values);
  if (!picked.ok) return null;
  const { source, name, materialId } = picked.value;
  const component = createComponentFor(document, source, { partName: name, placement: {
    position: [expressionValueFromNumber(origin[0]), expressionValueFromNumber(origin[1]), expressionValueFromNumber(origin[2])],
    rotation: rotationToAxis(direction),
  } });
  const added = addComponent(document, materialId === undefined ? component : { ...component, materialId });
  const seated = mountMates(added, component.id, request, { direction, targetAxis: geometry.axis, seatHeight: contactHeight, orientation });
  if (seated === null || request.accessory === undefined) return seated;
  const accessory = applyAccessorySet(seated, component.id, request.accessory.setId, request.accessory.choices);
  return accessory.ok ? accessory.value.document : null;
}

type MountTarget = Pick<MechanicalMountOptions, 'axis' | 'seat' | 'documentId'>;

/** 座へ合わせる向き(置く向き・相手の軸・座の高さ・表裏)。 */
interface MountPose { readonly direction: Vec3; readonly targetAxis: Vec3; readonly seatHeight: number; readonly orientation: number }

function mountMates(document: AssemblyDocument, id: string, request: MountTarget,
  { direction, targetAxis, seatHeight, orientation }: MountPose): AssemblyDocument | null {
  const coaxial = commitMate(document, { ...createMateDraft(request.documentId, 'concentric'),
    targets: [{ kind: 'origin', componentId: id, element: 'z' }, request.axis],
    targetKinds: ['axis', 'cylinder'], alignmentSign: dotVec3(direction, targetAxis) < 0 ? -1 : 1 });
  if (!coaxial.ok) return null;
  // The coaxial mate sets orientation. The signed point-to-plane distance persists an adjuster's base offset.
  const seated = commitMate(coaxial.document, {
    ...createMateDraft(request.documentId, seatHeight === 0 ? 'coincident' : 'distance'),
    source: expressionValueFromNumber(seatHeight).source, flipped: orientation > 0 && seatHeight !== 0,
    targets: [{ kind: 'origin', componentId: id, element: 'origin' }, request.seat],
    targetKinds: ['point', 'plane'],
  });
  return seated.ok ? seated.document : null;
}

/** The existing placement and both mates are one immutable candidate. */
export function remountOnContact(document: AssemblyDocument, view: AssemblyView, id: string,
  request: MountTarget, profile: ReleasedMountProfile, pointsIntoTarget: boolean): AssemblyDocument | null {
  if (request.axis.componentId === id || request.seat.componentId === id
    || rigidGroupMemberIds(document, id).length !== 1) return null;
  const component = document.components.find(item => item.id === id && !item.fixed && item.visible && !item.suppressed);
  const contact = mechanicalMountContact(document, view, profile, request.axis, request.seat);
  if (component === undefined || contact === null || !contact.point.every(Number.isFinite)
    || !contact.axis.every(Number.isFinite)) return null;
  const sign = contact.seatSign * (pointsIntoTarget ? -1 : 1);
  const direction = scaleVec3(contact.axis, sign);
  const position = contact.point;
  const moved = moveComponent(document, id, { position: [
    expressionValueFromNumber(position[0]), expressionValueFromNumber(position[1]), expressionValueFromNumber(position[2]),
  ], rotation: rotationToAxis(direction) });
  return mountMates(moved, id, request, { direction, targetAxis: contact.axis, seatHeight: 0, orientation: sign });
}
