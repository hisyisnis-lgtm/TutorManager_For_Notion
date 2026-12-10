import { useLayoutEffect, useRef } from 'react';
import { PANDA_ADULT_ARM_JOINTS, PANDA_ADULT_ELBOW } from '../../constants/pandaMascot.js';
import { createPandaArmBend } from '../../constants/pandaArmMorph.js';

export default function PandaAdultArm({ side, id, skinId, outline, fill, greeting }) {
  const skinRef = useRef(null);
  const elbowRef = useRef(null);
  const joint = PANDA_ADULT_ARM_JOINTS[side];
  const { x, y, bind } = joint;
  const bindPose = `translate(${x} ${y}) rotate(${bind})`;

  useLayoutEffect(() => {
    if (!greeting) return undefined;
    const skin = skinRef.current;
    const elbow = elbowRef.current;
    const bend = createPandaArmBend(outline, joint, PANDA_ADULT_ELBOW);
    let frame, previous;
    const draw = () => {
      const transform = getComputedStyle(elbow).transform;
      if (transform !== previous) {
        previous = transform;
        const matrix = /^matrix(?:3d)?\(([^,]+),\s*([^,]+)/.exec(transform);
        skin.setAttribute('d', matrix ? bend(Number(matrix[1]), Number(matrix[2])) : outline);
      }
      frame = requestAnimationFrame(draw);
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      skin.setAttribute('d', outline);
    };
  }, [greeting, joint, outline]);

  return <g id={id} data-part={'arm-' + side}>
    <path ref={skinRef} id={skinId} data-part="arm-skin" d={outline} fill={fill} />
    <g transform={bindPose}>
      <g ref={elbowRef} className={'panda-mascot__forearm panda-mascot__forearm--' + side} data-motion-part="elbow"
        style={{ transformOrigin: `0px ${PANDA_ADULT_ELBOW}px` }} />
    </g>
  </g>;
}
