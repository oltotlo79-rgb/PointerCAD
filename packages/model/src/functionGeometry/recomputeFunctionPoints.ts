/** Resolve each selected branch against the current parent before any sketch consumes it. */
import {savePointCalculationInput,decodePointContinuationRequest,MathInputProblem} from '@pointercad/expression/math/contracts';
import type {ParameterAnalysis} from '../parameters/types.js';
import {evaluatedDocumentMathValue,type DocumentMathContext} from '../part/evaluateDocumentMath.js';
import type {PartDocument} from '../part/types.js';
import {collectFunctionPointReferences} from './collectFunctionPointReferences.js';
import type {Vec3} from '../sketch/vec3.js';
import {functionPointReferenceKey,type FunctionPointReference,type FunctionPointResolver} from './functionPointReference.js';
import {functionPointRequest} from './functionPointRequest.js';
import {resolveFunctionInputs} from './resolveFunctionInputs.js';
import type {FunctionRecomputeContext} from './recomputeFunctionCurves.js';
import {functionDirectionSource} from './functionDirectionSource.js';
import { internalFunctionPlotFailure } from './functionPlotFailure.js';
import { FailureTextError, plainText, type FailureText } from '../failureText.js';

/** Shown on the point's owner when its calculation did not finish in time (not a wrong choice, range or accuracy). */
const POINT_DEADLINE_MESSAGE: FailureText = { key: 'partError.functionPoint.recomputeDeadline', parameters: {} };
function pointDeadlineText(completion: { readonly status: string; readonly unstarted?: true }): FailureText {
  return completion.unstarted === true ? { key: 'math.notStarted', parameters: {} } : POINT_DEADLINE_MESSAGE;
}

export async function recomputeFunctionPoints(document:PartDocument,analysis:ParameterAnalysis|undefined,
  math:DocumentMathContext|undefined,context:FunctionRecomputeContext|undefined,
  previousInvalid:ReadonlyMap<string,FailureText>,shouldCancel:()=>boolean) {
  const points=new Map<string,Vec3>(),invalidInputs=new Map(previousInvalid);
  const current=()=>!shouldCancel() && !math?.signal?.aborted && (math?.isCurrent()??true);
  const key=(reference:FunctionPointReference,owner:string)=>JSON.stringify([owner,functionPointReferenceKey(reference)]);
  const result=(cancelled:boolean)=>({cancelled,invalidInputs,
    resolve:((reference,owner)=>cancelled || invalidInputs.has(owner)?null:points.get(key(reference,owner))??null) satisfies FunctionPointResolver});
  let inputRevision=0;
  for(const {ownerId,reference,sketch,solidIndex} of collectFunctionPointReferences(document)) {
    if(!current()) return result(true);
    if(invalidInputs.has(ownerId)) continue;
    if(points.has(key(reference,ownerId))) continue;
    try {
      if(math===undefined || context?.points===undefined || analysis===undefined) throw new FailureTextError({ key: 'partError.functionPoint.engineNotReady', parameters: {} });
      const selected=functionDirectionSource(document,reference,ownerId,sketch,invalidInputs);
      const parent=selected.parent;
      const parentSketch=parent.kind==='curve'?document.sketches.find(item=>item.id===parent.sketchId):undefined;
      const source=parent.kind==='surface'?document.solids.find(item=>item.id===parent.featureId):parentSketch?.features.find(item=>item.id===parent.featureId);
      if(source===undefined || (source.kind!=='functionCurve' && source.kind!=='functionSurface')
        || (parent.kind==='surface')!==(source.kind==='functionSurface')
        || (source.kind==='functionSurface' && source.suppressed) || invalidInputs.has(source.id)) throw new FailureTextError({ key: 'partError.functionPoint.parentUnavailable', parameters: {} });
      if(sketch!==undefined && parentSketch?.id===sketch.id
        && parentSketch.features.findIndex(item=>item.id===source.id)>=sketch.index) throw new FailureTextError({ key: 'partError.functionPoint.parentAfterPoint', parameters: {} });
      if(solidIndex!==undefined && parent.kind==='surface'
        && document.solids.findIndex(item=>item.id===source.id)>=solidIndex) throw new FailureTextError({ key: 'partError.functionPoint.parentAfterOperation', parameters: {} });
      const inputs=await resolveFunctionInputs(document,source.definition,analysis,current);
      if(inputs.status==='cancelled') return result(true);
      const known=selected.known.map(item=>{
        const value=evaluatedDocumentMathValue(document,item.value);
        if(value===null || !Number.isFinite(value.value)) throw new FailureTextError({ key: 'partError.functionPoint.knownCoordinateInvalid', parameters: {} });
        return {axis:item.axis,value:value.value};
      });
      const request=functionPointRequest(source.definition.formula,inputs.ranges,known,{coefficients:inputs.coefficients,
        identity:{...math.identity,editorId:'document-function-point',inputRevision:++inputRevision}});
      const saved=savePointCalculationInput(request);
      const length=reference.direction?evaluatedDocumentMathValue(document,reference.direction.length):undefined;
      if(reference.direction&&(length===null||length===undefined||!Number.isFinite(length.value)||length.value<=0))throw new FailureTextError({ key: 'partError.functionPoint.directionLength', parameters: {} });
      const direction=reference.direction&&length?{kind:reference.direction.kind,length:length.value,reverse:reference.direction.reverse}:undefined;
      const continuation=decodePointContinuationRequest({identity:request.identity,previous:selected.choice.input,current:saved,anchor:selected.choice.location,...(direction?{direction}:{})});
      const completion=await context.points.evaluate(continuation,5_000,math.signal);
      if(!current() || completion.status==='cancelled') return result(true);
      // A stop by the time limit says nothing about the saved choice: the next recomputation calculates it again.
      if(completion.status==='deadline' || completion.status==='result'
        && completion.result.status==='stopped' && completion.result.reason==='deadline') throw new FailureTextError(pointDeadlineText(completion));
      if (completion.status !== 'result') {
        throw new FailureTextError({ key: 'partError.functionPoint.recomputeIncomplete', parameters: {} });
      }
      if (completion.result.status !== 'ready') {
        throw new FailureTextError(completion.result.status === 'invalid'
          ? completion.result.diagnostic ?? plainText(completion.result.message)
          : { key: 'partError.functionPoint.recomputeUnconfirmed', parameters: {} });
      }
      if(direction&&!completion.result.endpoint)throw new Error('missingDirectionEndpoint');
      points.set(key(reference,ownerId),completion.result.endpoint?.point??completion.result.candidate.point);
    } catch(error) {
      if(!current()) return result(true);
      const reason = error instanceof FailureTextError ? error.text
        : error instanceof MathInputProblem ? error.diagnostic ?? plainText(error.message)
        : internalFunctionPlotFailure('point recompute', { ownerId, cause: error });
      invalidInputs.set(ownerId, reason);
    }
  }
  return result(false);
}
