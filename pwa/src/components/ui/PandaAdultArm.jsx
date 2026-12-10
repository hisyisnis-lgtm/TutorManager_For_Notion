import { useLayoutEffect, useRef } from 'react';
import { PANDA_ADULT_ARM_JOINTS, PANDA_ADULT_ELBOW, PANDA_ADULT_WRIST } from '../../constants/pandaMascot.js';
import { createPandaArmBend } from '../../constants/pandaArmMorph.js';

function rotationComponents(transform) {
  const matrix = /^matrix(?:3d)?\(([^,]+),\s*([^,]+)/.exec(transform);
  return matrix ? [Number(matrix[1]), Number(matrix[2])] : [1, 0];
}

export default function PandaAdultArm({ side, id, skinId, outline, fill, greeting }) {
  const skinRef = useRef(null);
  const elbowRef = useRef(null);
  const wristRef = useRef(null);
  const joint = PANDA_ADULT_ARM_JOINTS[side];
  const { x, y, bind } = joint;
  const bindPose = `translate(${x} ${y}) rotate(${bind})`;

  useLayoutEffect(() => {
    if (!greeting) return undefined;
    const skin = skinRef.current;
    const elbow = elbowRef.current;
    const wrist = wristRef.current;
    const bend = createPandaArmBend(outline, joint, PANDA_ADULT_ELBOW, PANDA_ADULT_WRIST);
    let frame, previousElbow, previousWrist;
    const draw = () => {
      const elbowRotation = window.getComputedStyle(elbow).transform;
      const wristRotation = window.getComputedStyle(wrist).transform;
      if (elbowRotation !== previousElbow || wristRotation !== previousWrist) {
        previousElbow = elbowRotation;
        previousWrist = wristRotation;
        skin.setAttribute('d', bend(rotationComponents(elbowRotation), rotationComponents(wristRotation)));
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
        style={{ transformOrigin: `0px ${PANDA_ADULT_ELBOW}px` }}>
        <g ref={wristRef} className={'panda-mascot__wrist panda-mascot__wrist--' + side} data-motion-part="wrist"
          style={{ transformOrigin: `0px ${PANDA_ADULT_WRIST}px` }} />
      </g>
    </g>
  </g>;
}
