import { useLayoutEffect, useRef } from 'react';
import { PANDA_ADULT_ARM_JOINTS, PANDA_ADULT_ELBOW, PANDA_PALETTE } from '../../constants/pandaMascot.js';

// Each row gives a point and its cubic handle. Neighboring segments share
// that handle's tangent, even while the elbow bends the outline.
const ARM_OUTLINE = [
  [0, -34, 23, 0], [50, -5, 8, 17], [55, 68, 0, 24],
  [56, 150, 1, 28], [60, 229, 0, 22], [44, 267, -12, 12],
  [0, 284, -20, 0], [-44, 267, -12, -12], [-60, 229, 0, -22],
  [-56, 150, 1, -28], [-55, 68, 0, -24], [-50, -5, 8, -17],
];
const ELBOW_BLEND_START = PANDA_ADULT_ELBOW - 68;
const ELBOW_BLEND_LENGTH = 136;
const point = (x, y) => `${Math.round(x * 1000) / 1000} ${Math.round(y * 1000) / 1000}`;

function armOutline(cosine, sine) {
  const knots = ARM_OUTLINE.map(([x, y, tx, ty]) => {
    const t = Math.min(1, Math.max(0, (y - ELBOW_BLEND_START) / ELBOW_BLEND_LENGTH));
    const weight = t * t * (3 - 2 * t);
    const tangentWeight = 6 * t * (1 - t) * ty / ELBOW_BLEND_LENGTH;
    const elbowOffset = y - PANDA_ADULT_ELBOW;
    const deltaX = (cosine - 1) * x - sine * elbowOffset;
    const deltaY = sine * x + (cosine - 1) * elbowOffset;
    return {
      x: x + weight * deltaX,
      y: y + weight * deltaY,
      tx: tx + weight * ((cosine - 1) * tx - sine * ty) + tangentWeight * deltaX,
      ty: ty + weight * (sine * tx + (cosine - 1) * ty) + tangentWeight * deltaY,
    };
  });
  const segments = knots.map((from, index) => {
    const to = knots[(index + 1) % knots.length];
    return 'C' + point(from.x + from.tx, from.y + from.ty) + ' '
      + point(to.x - to.tx, to.y - to.ty) + ' ' + point(to.x, to.y);
  });
  return 'M' + point(knots[0].x, knots[0].y) + segments.join('') + 'Z';
}

const BIND_OUTLINE = armOutline(1, 0);

export default function PandaAdultArm({ side, id, skinId, greeting }) {
  const skinRef = useRef(null);
  const elbowRef = useRef(null);
  const { x, y, bind } = PANDA_ADULT_ARM_JOINTS[side];
  const bindPose = `translate(${x} ${y}) rotate(${bind})`;

  useLayoutEffect(() => {
    if (!greeting) return undefined;
    const skin = skinRef.current;
    const elbow = elbowRef.current;
    let frame, previous;
    const draw = () => {
      const transform = getComputedStyle(elbow).transform;
      if (transform !== previous) {
        previous = transform;
        const matrix = /^matrix(?:3d)?\(([^,]+),\s*([^,]+)/.exec(transform);
        skin.setAttribute('d', matrix ? armOutline(Number(matrix[1]), Number(matrix[2])) : BIND_OUTLINE);
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      skin.setAttribute('d', BIND_OUTLINE);
    };
  }, [greeting]);

  return <g id={id} data-part={'arm-' + side} fill={PANDA_PALETTE.ink}>
    <path ref={skinRef} id={skinId} data-part="arm-skin" d={BIND_OUTLINE} transform={bindPose} />
    <g transform={bindPose}>
      <g ref={elbowRef} className={'panda-mascot__forearm panda-mascot__forearm--' + side} data-motion-part="elbow"
        style={{ transformOrigin: `0px ${PANDA_ADULT_ELBOW}px` }} />
    </g>
  </g>;
}
