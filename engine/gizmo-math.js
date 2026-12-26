const EPSILON = 1e-6;

export function projectGizmoPoint(viewProjection, point, width, height, minimumClipW = 0.001) {
  if (!viewProjection || viewProjection.length !== 16 || !point || point.length < 3 ||
      ![...viewProjection, point[0], point[1], point[2], width, height, minimumClipW].every(Number.isFinite) ||
      width <= 0 || height <= 0 || minimumClipW <= 0) return null;
  const [x,y,z]=point;
  const clipX=viewProjection[0]*x+viewProjection[4]*y+viewProjection[8]*z+viewProjection[12];
  const clipY=viewProjection[1]*x+viewProjection[5]*y+viewProjection[9]*z+viewProjection[13];
  const clipZ=viewProjection[2]*x+viewProjection[6]*y+viewProjection[10]*z+viewProjection[14];
  const clipW=viewProjection[3]*x+viewProjection[7]*y+viewProjection[11]*z+viewProjection[15];
  if(!Number.isFinite(clipW)||!Number.isFinite(clipZ)||clipW<=minimumClipW||clipZ<0||clipZ>clipW)return null;
  const px=(clipX/clipW*0.5+0.5)*width;
  const py=(0.5-clipY/clipW*0.5)*height;
  if(!Number.isFinite(px)||!Number.isFinite(py))return null;
  return {x:px,y:py,clipW};
}

export function projectedAxisDelta(deltaX,deltaY,screenAxis,worldLength,minimumScreenLength=3) {
  if(!screenAxis||![deltaX,deltaY,screenAxis.x,screenAxis.y,worldLength,minimumScreenLength].every(Number.isFinite)||
    worldLength<=0||minimumScreenLength<0)return null;
  const screenLength=Math.hypot(screenAxis.x,screenAxis.y);
  if(!Number.isFinite(screenLength)||screenLength<minimumScreenLength||screenLength<EPSILON)return null;
  const unitX=screenAxis.x/screenLength,unitY=screenAxis.y/screenLength;
  const result=(deltaX*unitX+deltaY*unitY)*worldLength/screenLength;
  return Number.isFinite(result)?result:null;
}

export function wrappedAngleDelta(currentAngle,startAngle) {
  if(!Number.isFinite(currentAngle)||!Number.isFinite(startAngle))return 0;
  let delta=currentAngle-startAngle;
  while(delta>Math.PI)delta-=Math.PI*2;
  while(delta<-Math.PI)delta+=Math.PI*2;
  return delta;
}

export function snapScalar(value,step) {
  if(!Number.isFinite(value))throw new TypeError("Snap value must be finite.");
  if(!Number.isFinite(step)||step<0)throw new RangeError("Snap step must be a non-negative finite value.");
  return step>0?Math.round(value/step)*step:value;
}

export function scaleAxisValue(initialValue,worldDelta,{sensitivity=0.35,snapStep=0,minValue=0.01}={}) {
  if(![initialValue,worldDelta,sensitivity,snapStep,minValue].every(Number.isFinite)||
     sensitivity<0||snapStep<0||minValue<=0)throw new RangeError("Scale drag parameters are invalid.");
  return Math.max(minValue,snapScalar(initialValue+worldDelta*sensitivity,snapStep));
}
