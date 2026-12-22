/**
 * 計算部(model)が返した失敗の文の鍵と差し込む値から、画面の文を作る(D4「失敗の文は画面の側の一覧に持つ」)。
 * 文は文言の表(ja/*.json)が鍵ごとに 1 つ持ち、model は文を持たない。鍵が表に無い時(作る側の誤り)は、内部の鍵を
 * 画面に出さず、共通の 1 つの文(assembly.error.internal)にする(統括の決定 2026-11-20 18:4x の D4-1)。
 */
import { failureDisplayText, type FailureText, type SolidBodyFailure } from '@pointercad/model';

import { MESSAGE_KEYS, t, type MessageKey } from './t.js';

/** 文言の表の差し込みの目印(名前は英字と数字だけ)。 */
const PLACEHOLDER = /\{([A-Za-z0-9]+)\}/gu;

type GeometryCode = NonNullable<NonNullable<SolidBodyFailure['parameters']>['geometryCode']>;
const GEOMETRY_KEYS: Readonly<Record<GeometryCode, MessageKey>> = {
  'geometry-open-solid': 'solidFailure.boolean.openSolid',
  'geometry-union-count': 'solidFailure.boolean.unionCount',
  'geometry-nothing-left': 'solidFailure.boolean.nothingLeft',
  'geometry-profile-no-removal': 'solidFailure.boolean.profileNoRemoval',
  'geometry-profile-no-inside': 'solidFailure.boolean.profileNoInside',
  'geometry-profile-no-outside': 'solidFailure.boolean.profileNoOutside',
  'geometry-pattern-missing-input': 'solidFailure.pattern.missingInput',
  'geometry-pattern-upstream-failed': 'solidFailure.pattern.upstreamFailed',
  'geometry-pattern-mesh-input': 'solidFailure.pattern.meshInput',
  'geometry-spring-coil': 'partError.spring.coilDiameter',
  'geometry-spring-wire': 'partError.spring.wireDiameter',
  'geometry-spring-wire-size': 'springError.wireTooThick',
  'geometry-spring-pitch': 'partError.spring.pitch',
  'geometry-spring-turns': 'partError.spring.turns',
  'geometry-spring-pitch-size': 'springError.pitchTooSmall',
  'geometry-spring-axis': 'solidFailure.spring.axis',
  'geometry-spring-build': 'solidFailure.spring.build',
  'geometry-spring-not-solid': 'solidFailure.spring.notSolid',
  'geometry-spring-interrupted': 'solidFailure.spring.interrupted',
  'geometry-spring-internal': 'assembly.error.internal',
  'geometry-pattern-detached': 'solidFailure.pattern.detached',
  'geometry-transform-not-finite': 'solidFailure.transform.notFinite',
  'geometry-transform-axis': 'solidFailure.transform.axis',
  'geometry-plane-not-finite': 'solidFailure.transform.planeNotFinite',
  'geometry-mirror-normal': 'solidFailure.transform.mirrorNormal',
  'geometry-scale-factor': 'solidFailure.transform.scaleFactor',
  'geometry-scale-choice': 'solidFailure.transform.scaleChoice',
  'geometry-placement-not-finite': 'solidFailure.placement.notFinite',
  'geometry-placement-rotation': 'solidFailure.placement.rotation',
  'geometry-functionSurface-sourceBudget': 'solidFailure.nativeFunctionSurface.sourceBudget',
  'geometry-functionSurface-vertexArity': 'solidFailure.nativeFunctionSurface.vertexArity',
  'geometry-functionSurface-vertexFinite': 'solidFailure.nativeFunctionSurface.vertexFinite',
  'geometry-functionSurface-vertexIndex': 'solidFailure.nativeFunctionSurface.vertexIndex',
  'geometry-functionSurface-faceArity': 'solidFailure.nativeFunctionSurface.faceArity',
  'geometry-functionSurface-faceRepeatedVertex': 'solidFailure.nativeFunctionSurface.faceRepeatedVertex',
  'geometry-functionSurface-faceDuplicate': 'solidFailure.nativeFunctionSurface.faceDuplicate',
  'geometry-functionSurface-edgeOrientation': 'solidFailure.nativeFunctionSurface.edgeOrientation',
  'geometry-functionSurface-edgeBuild': 'solidFailure.nativeFunctionSurface.edgeBuild',
  'geometry-functionSurface-wireBuild': 'solidFailure.nativeFunctionSurface.wireBuild',
  'geometry-functionSurface-wireOpen': 'solidFailure.nativeFunctionSurface.wireOpen',
  'geometry-functionSurface-triangleScale': 'solidFailure.nativeFunctionSurface.triangleScale',
  'geometry-functionSurface-triangleCollinear': 'solidFailure.nativeFunctionSurface.triangleCollinear',
  'geometry-functionSurface-faceBuild': 'solidFailure.nativeFunctionSurface.faceBuild',
  'geometry-functionSurface-noSurface': 'solidFailure.nativeFunctionSurface.noSurface',
  'geometry-functionClip-required': 'solidFailure.nativeFunctionClip.required',
  'geometry-functionClip-axisPairs': 'solidFailure.nativeFunctionClip.axisPairs',
  'geometry-functionClip-orderedFinite': 'solidFailure.nativeFunctionClip.orderedFinite',
  'geometry-functionClip-boundsRead': 'solidFailure.nativeFunctionClip.boundsRead',
  'geometry-functionClip-escaped': 'solidFailure.nativeFunctionClip.escaped',
  'geometry-functionClip-dimension': 'solidFailure.nativeFunctionClip.dimension',
  'geometry-functionClip-sourceInvalid': 'solidFailure.nativeFunctionClip.sourceInvalid',
  'geometry-functionClip-operationFailed': 'solidFailure.nativeFunctionClip.operationFailed',
  'geometry-functionClip-resultInvalid': 'solidFailure.nativeFunctionClip.resultInvalid',
  'geometry-functionSurface-primitiveShape': 'solidFailure.nativeFunctionSurface.primitiveShape',
  'geometry-functionSurface-sphere': 'solidFailure.nativeFunctionSurface.sphere',
  'geometry-functionSurface-torus': 'solidFailure.nativeFunctionSurface.torus',
  'geometry-functionSurface-primitiveKind': 'solidFailure.nativeFunctionSurface.primitiveKind',
  'geometry-functionSurface-classifiedFaceLimit': 'solidFailure.nativeFunctionSurface.classifiedFaceLimit',
  'geometry-functionSurface-classifiedComponentLimit': 'solidFailure.nativeFunctionSurface.classifiedComponentLimit',
  'geometry-sheetMetal-flatOutline': 'solidFailure.sheetMetal.native.flatOutline',
  'geometry-sheetMetal-flatVolume': 'solidFailure.sheetMetal.native.flatVolume',
  'geometry-sheetMetal-bendContourThickness': 'solidFailure.sheetMetal.native.bendContourThickness',
  'geometry-functionSurface-clipPrecision': 'solidFailure.nativeFunctionSurface.clipPrecision',
  'geometry-functionSurface-clipCoordinate': 'solidFailure.nativeFunctionSurface.clipCoordinate',
  'geometry-functionSurface-clipIntersectionLimit': 'solidFailure.nativeFunctionSurface.clipIntersectionLimit',
  'geometry-functionSurface-clipFaceLimit': 'solidFailure.nativeFunctionSurface.clipFaceLimit',
  'geometry-functionSurface-clipVertexLimit': 'solidFailure.nativeFunctionSurface.clipVertexLimit',
  'geometry-functionSurface-splineKnotsMissing': 'solidFailure.nativeFunctionSurface.splineKnotsMissing',
  'geometry-functionSurface-splineKnotsFinite': 'solidFailure.nativeFunctionSurface.splineKnotsFinite',
  'geometry-functionSurface-splineKnotsOrder': 'solidFailure.nativeFunctionSurface.splineKnotsOrder',
  'geometry-functionSurface-splineShape': 'solidFailure.nativeFunctionSurface.splineShape',
  'geometry-functionSurface-splineKeys': 'solidFailure.nativeFunctionSurface.splineKeys',
  'geometry-functionSurface-splinePoleCount': 'solidFailure.nativeFunctionSurface.splinePoleCount',
  'geometry-functionSurface-splinePrecision': 'solidFailure.nativeFunctionSurface.splinePrecision',
  'geometry-functionSurface-splinePoleFinite': 'solidFailure.nativeFunctionSurface.splinePoleFinite',
  'geometry-functionSurface-splineCubicBuild': 'solidFailure.nativeFunctionSurface.splineCubicBuild',
  'geometry-functionSurface-splineFaceBuild': 'solidFailure.nativeFunctionSurface.splineFaceBuild',
  'geometry-sew-positiveTolerance': 'solidFailure.sewProfiles.positiveTolerance',
  'geometry-sew-maximumTolerance': 'solidFailure.sewProfiles.maximumTolerance',
  'geometry-sew-insufficientProfiles': 'solidFailure.sewProfiles.insufficientProfiles',
  'geometry-sew-openEdges': 'solidFailure.sewProfiles.openEdges',
  'geometry-sew-noShell': 'solidFailure.sewProfiles.noShell',
  'geometry-sew-separateShells': 'solidFailure.sewProfiles.separateShells',
  'geometry-sew-solidBuild': 'solidFailure.sewProfiles.solidBuild',
  'geometry-sew-invalidSolid': 'solidFailure.sewProfiles.invalidSolid',
  'geometry-draft-neutralDirection': 'solidFailure.draft.neutralDirection',
  'geometry-draft-angle': 'solidFailure.draft.angle',
  'geometry-draft-noFaces': 'solidFailure.draft.noFaces',
  'geometry-draft-neutralPlanar': 'solidFailure.draft.neutralPlanar',
  'geometry-draft-addFailed': 'solidFailure.draft.addFailed',
  'geometry-draft-buildFailed': 'solidFailure.draft.buildFailed',
  'geometry-shell-positiveThickness': 'solidFailure.shell.positiveThickness',
  'geometry-shell-tooThick': 'solidFailure.shell.tooThick',
  'geometry-shell-emptyTarget': 'solidFailure.shell.emptyTarget',
  'geometry-shell-notSolid': 'solidFailure.shell.notSolid',
  'geometry-ellipse-majorRadius': 'solidFailure.ellipse.majorRadius',
  'geometry-ellipse-minorRadius': 'solidFailure.ellipse.minorRadius',
  'geometry-ellipse-radiiOrder': 'solidFailure.ellipse.radiiOrder',
  'geometry-ellipse-edgeBuild': 'solidFailure.ellipse.edgeBuild',
  'geometry-sheetProfile-conicParameters': 'solidFailure.sheetProfile.conicParameters',
  'geometry-sheetProfile-profilePlane': 'solidFailure.sheetProfile.profilePlane',
  'geometry-sheetProfile-shortEdge': 'solidFailure.sheetProfile.shortEdge',
  'geometry-sheetProfile-edgeBuild': 'solidFailure.sheetProfile.edgeBuild',
  'geometry-sheetProfile-edgeBind': 'solidFailure.sheetProfile.edgeBind',
  'geometry-sheetProfile-openWire': 'solidFailure.sheetProfile.openWire',
  'geometry-sheetProfile-notClosed': 'solidFailure.sheetProfile.notClosed',
  'geometry-sheetProfile-bendParameters': 'solidFailure.sheetProfile.bendParameters',
  'geometry-sheetProfile-outsideTangents': 'solidFailure.sheetProfile.outsideTangents',
  'geometry-sheetProfile-faceBuild': 'solidFailure.sheetProfile.faceBuild',
  'geometry-sheetProfile-intersectingLoops': 'solidFailure.sheetProfile.intersectingLoops',
  'geometry-sheetProfile-thicken': 'solidFailure.sheetProfile.thicken',
  'geometry-sheetProfile-notSolid': 'solidFailure.sheetProfile.notSolid',
  'geometry-sheetProfile-lostVolume': 'solidFailure.sheetProfile.lostVolume',
  'geometry-sheetProfile-noPanels': 'solidFailure.sheetProfile.noPanels',
  'geometry-sheetProfile-disconnected': 'solidFailure.sheetProfile.disconnected',
  'geometry-sheetProfile-materialMismatch': 'solidFailure.sheetProfile.materialMismatch',
  'geometry-sheetFlange-edgeRequired': 'solidFailure.sheetFlange.edgeRequired',
  'geometry-sheetFlange-profileDimensions': 'solidFailure.sheetFlange.profileDimensions',
  'geometry-sheetBase-thicken': 'solidFailure.sheetBase.thicken',
  'geometry-sheetBase-notSolid': 'solidFailure.sheetBase.notSolid',
  'geometry-sheetBase-thickness': 'solidFailure.sheetBase.thickness',
  'geometry-sheetBase-normal': 'solidFailure.sheetBase.normal',
  'geometry-sheetBase-loopPlane': 'solidFailure.sheetBase.loopPlane',
  'geometry-sheetBase-touchingLoop': 'solidFailure.sheetBase.touchingLoop',
  'geometry-sheetBase-smallLoop': 'solidFailure.sheetBase.smallLoop',
  'geometry-sheetBase-loopSubtraction': 'solidFailure.sheetBase.loopSubtraction',
  'geometry-sheetBase-loopOutside': 'solidFailure.sheetBase.loopOutside',
  'geometry-sheetBend-frame': 'solidFailure.sheetBend.frame',
  'geometry-sheetBend-legLengths': 'solidFailure.sheetBend.legLengths',
  'geometry-sheetBend-flangeLength': 'solidFailure.sheetBend.flangeLength',
  'geometry-sheetBend-unbentBand': 'solidFailure.sheetBend.unbentBand',
  'geometry-sheetBend-dimensions': 'solidFailure.sheetBend.dimensions',
  'geometry-sheetBend-coordinates': 'solidFailure.sheetBend.coordinates',
  'geometry-sheetBend-widthBuild': 'solidFailure.sheetBend.widthBuild',
  'geometry-sheetBend-notSolid': 'solidFailure.sheetBend.notSolid',
  'geometry-loft-segments': 'solidFailure.loft.segments',
  'geometry-loft-open-profile': 'solidFailure.loft.openProfile',
  'geometry-loft-two-spheres': 'solidFailure.loft.twoSpheres',
  'geometry-loft-sphere-profile': 'solidFailure.loft.sphereProfile',
  'geometry-loft-sphere-tangent': 'solidFailure.loft.sphereTangent',
  'geometry-loft-build': 'solidFailure.loft.build',
  'geometry-loft-not-solid': 'solidFailure.loft.notSolid',
  'geometry-loft-twist': 'solidFailure.loft.twist',
  'geometry-loft-sphere-radius': 'solidFailure.loft.sphereRadius',
  'geometry-loft-missing-face': 'solidFailure.loft.missingFace',
  'geometry-loft-unusable-face': 'solidFailure.loft.unusableFace',
  'geometry-loft-face-with-holes': 'solidFailure.loft.faceWithHoles',
  'geometry-loft-sections': 'solidFailure.loft.sections',
  'geometry-pathSweep-path-disconnected': 'solidFailure.pathSweep.pathDisconnected',
  'geometry-pathSweep-profile-disconnected': 'solidFailure.pathSweep.profileDisconnected',
  'geometry-pathSweep-guide-disconnected': 'solidFailure.pathSweep.guideDisconnected',
  'geometry-pathSweep-no-path': 'solidFailure.pathSweep.noPath',
  'geometry-pathSweep-no-profile': 'solidFailure.pathSweep.noProfile',
  'geometry-pathSweep-open-profile': 'solidFailure.pathSweep.openProfile',
  'geometry-pathSweep-non-planar-profile': 'solidFailure.pathSweep.nonPlanarProfile',
  'geometry-pathSweep-self-intersecting-profile': 'solidFailure.pathSweep.selfIntersectingProfile',
  'geometry-pathSweep-no-tangent': 'solidFailure.pathSweep.noTangent',
  'geometry-pathSweep-build': 'solidFailure.pathSweep.build',
  'geometry-pathSweep-not-solid': 'solidFailure.pathSweep.notSolid',
  'geometry-pathSweep-incomplete': 'solidFailure.pathSweep.incomplete',
  'geometry-pathSweep-tight': 'solidFailure.pathSweep.tight',
  'geometry-pathSweep-law-with-guide': 'solidFailure.pathSweep.lawWithGuide',
  'geometry-pathSweep-guide-interval': 'solidFailure.pathSweep.guideInterval',
  'geometry-pathSweep-guide-degenerate': 'solidFailure.pathSweep.guideDegenerate',
  'geometry-pathSweep-guide-contact': 'solidFailure.pathSweep.guideContact',
  'geometry-pathSweep-guide-change': 'solidFailure.pathSweep.guideChange',
  'geometry-pathSweep-guide-section': 'solidFailure.pathSweep.guideSection',
  'geometry-pathSweep-law-frame': 'solidFailure.pathSweep.lawFrame',
  'geometry-pathSweep-law-joint': 'solidFailure.pathSweep.lawJoint',
  'geometry-pathSweep-law-closed': 'solidFailure.pathSweep.lawClosed',
  'geometry-pathSweep-law-twist': 'solidFailure.pathSweep.lawTwist',
  'geometry-pathSweep-law-scale': 'solidFailure.pathSweep.lawScale',
  'geometry-pathSweep-hole-disconnected': 'solidFailure.pathSweep.holeDisconnected',
  'geometry-pathSweep-offset-disconnected': 'solidFailure.pathSweep.offsetDisconnected',
  'geometry-pathSweep-wall-with-holes': 'solidFailure.pathSweep.wallWithHoles',
  'geometry-pathSweep-wall-value': 'solidFailure.pathSweep.wallValue',
  'geometry-pathSweep-wall-too-thick': 'solidFailure.pathSweep.wallTooThick',
  'geometry-pathSweep-hollow-cut': 'solidFailure.pathSweep.hollowCut',
  'geometry-surface-direction': 'solidFailure.surface.direction',
  'geometry-surface-extrude-distance': 'partError.extrude.distance',
  'geometry-surface-revolve-angle': 'solidFailure.surface.revolveAngle',
  'geometry-surface-axis': 'solidFailure.revolve.axis',
  'geometry-surface-build': 'solidFailure.surface.build',
  'geometry-surface-face-required': 'solidFailure.surface.faceRequired',
  'geometry-surface-solid-result': 'solidFailure.surface.solidResult',
  'geometry-surface-offset-distance': 'solidFailure.surface.offsetDistance',
  'geometry-surface-offset-build': 'solidFailure.surface.offsetBuild',
  'geometry-profile-continuousSplinePoles': 'partError.sketchKernel.continuousSplinePoles',
  'geometry-profile-continuousSplinePoint': 'partError.sketchKernel.continuousSplinePoint',
  'geometry-profile-continuousSplineDegree': 'partError.sketchKernel.continuousSplineDegree',
  'geometry-profile-polylineProfilePoints': 'partError.sketchKernel.polylineProfilePoints',
  'geometry-profile-polylineProfilePoint': 'partError.sketchKernel.polylineProfilePoint',
  'geometry-profile-splineProfileForm': 'partError.sketchKernel.splineProfileForm',
  'geometry-profile-splineProfileKnots': 'partError.sketchKernel.splineProfileKnots',
  'geometry-profile-splineLinearForm': 'partError.sketchKernel.splineLinearForm',
  'geometry-profile-profileSegmentBuild': 'partError.sketchKernel.profileSegmentBuild',
  'geometry-profile-faceNoCurves': 'partError.sketchKernel.faceNoCurves',
  'geometry-profile-notConnected': 'partError.sketchKernel.notConnected',
  'geometry-profile-faceOpen': 'partError.sketchKernel.faceOpen',
  'geometry-profile-faceNotPlanar': 'partError.sketchKernel.faceNotPlanar',
  'geometry-profile-faceSelfIntersection': 'partError.sketchKernel.faceSelfIntersection',
  'geometry-profile-segmentEdge': 'partError.sketchKernel.segmentEdge',
  'geometry-profile-arcEdge': 'partError.sketchKernel.arcEdge',
  'geometry-profile-arcRadius': 'partError.sketchKernel.arcRadius',
  'geometry-curve-pattern-plane': 'machiningError.curvePattern.plane',
  'geometry-curve-pattern-curve': 'machiningError.curvePattern.curve',
  'geometry-curve-pattern-spacing': 'machiningError.curvePattern.spacing',
  'geometry-curve-pattern-count': 'machiningError.curvePattern.count',
  'geometry-curve-pattern-tangent': 'machiningError.curvePattern.tangent',
  'geometry-curve-pattern-anchor': 'machiningError.curvePattern.anchor',
  'geometry-curve-pattern-duplicate': 'machiningError.curvePattern.duplicate',
  'geometry-volume-accuracy': 'measureError.volumeAccuracy',
  'geometry-internal': 'assembly.error.internal',
};

function geometryMessageKey(text: FailureText<string>): MessageKey | undefined {
  if (text.key !== 'partError.plainText') return undefined;
  const code = text.parameters.geometryCode;
  return typeof code === 'string' ? GEOMETRY_MESSAGE_KEYS.get(code) : undefined;
}

const GEOMETRY_MESSAGE_KEYS: ReadonlyMap<string, MessageKey> = new Map(Object.entries(GEOMETRY_KEYS));

/**
 * 鍵の文の目印 {名前} を、差し込む値で 1 回で置き換える(0b-3h2)。差し込んだ値の中の {…}(利用者の名前・計算部の文の波かっこ)は
 * 読み直さないので、別の値に置き換わらない。値の無い目印はそのまま残す。
 */
export function failureMessage(input: FailureText<string>): string {
  const text = failureDisplayText(input) ?? input;
  const key = geometryMessageKey(text)
    ?? MESSAGE_KEYS.find((candidate) => candidate === text.key)
    ?? 'assembly.error.internal';
  return t(key).replace(PLACEHOLDER, (placeholder: string, name: string) => {
    const value = Object.hasOwn(text.parameters, name) ? text.parameters[name] : undefined;
    if (value === undefined) return placeholder;
    return typeof value === 'string' ? value : failureMessage(value);
  });
}

/** 鍵と差し込む値の組を、画面の文にする(値が無い時は鍵の文のまま)。読めなかった理由の知らせ(FileMessage・復元の案内)が使う。 */
export function messageText(message: { readonly key: MessageKey; readonly parameters?: Readonly<Record<string, string>> | undefined }): string {
  return message.parameters === undefined ? t(message.key) : failureMessage({ key: message.key, parameters: message.parameters });
}

/** 知らせの文の後に、詳しい文が在る時だけ続ける。部品・組立・図面の帯が、行の文とツールチップの両方に使う。 */
export function messageWithDetail(text: string, message: { readonly detail?: string | undefined } | null): string {
  return message?.detail === undefined ? text : `${text} ${message.detail}`;
}

/**
 * 合致の断りの文(文字。合致の道を鍵へ移す D4 の 0c までは model の文)と、組立の誤りの鍵と値が混ざる一覧を、画面の文にする。
 * 0c で合致の道も鍵になったら消す。
 */
export function mixedFailureMessages(items: readonly (string | FailureText)[]): string[] {
  return items.map((item) => typeof item === 'string' ? item : failureMessage(item));
}

/**
 * 梁の解析の断り(AnalysisIssue か、投げられた InputIssue)の英語の診断の文の目印 {failures} の所へ、組立の誤りの文を「; 」で
 * つないで入れる(統括の決定 2026-11-20 19:4x。並びと区切りは鍵へ移す前の `solved.messages.join('; ')` と同じ)。
 * 目印を含む文を画面・診断へ出す所は、全部この口を通す(通していない所が無い事は、0a の束の README の道具で確かめる)。
 */
export function issueMessage(issue: { readonly message: string; readonly failures?: readonly (string | FailureText)[] | undefined }): string {
  if (issue.failures === undefined) return issue.message;
  return issue.message.split('{failures}').join(mixedFailureMessages(issue.failures).join('; '));
}
