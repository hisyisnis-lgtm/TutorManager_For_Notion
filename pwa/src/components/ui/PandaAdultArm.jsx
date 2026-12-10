import { PANDA_ADULT_ARM_JOINTS, PANDA_ADULT_ELBOW, PANDA_PALETTE } from '../../constants/pandaMascot.js';

// Both pieces have a straight bind axis. The rounded elbow overlaps the
// forearm so their shared silhouette stays continuous through the bend.
const UPPER_ARM = 'M0 -34C32 -34 55 -13 55 17L49 151C49 178 27 198 0 198C-27 198 -49 178 -49 151L-55 17C-55 -13 -32 -34 0 -34Z';
const FOREARM = 'M0 105C27 105 49 125 49 151L47 232C47 261 29 280 0 280C-29 280 -47 261 -47 232L-49 151C-49 125 -27 105 0 105Z';

export default function PandaAdultArm({ side, id, upperArmId }) {
  const { x, y, bind } = PANDA_ADULT_ARM_JOINTS[side];
  const bindPose = `translate(${x} ${y}) rotate(${bind})`;
  return <g id={id} data-part={'arm-' + side} fill={PANDA_PALETTE.ink}>
    <path id={upperArmId} data-part="upper-arm" d={UPPER_ARM} transform={bindPose} />
    <g transform={bindPose}>
      <g className={'panda-mascot__forearm panda-mascot__forearm--' + side} data-motion-part="elbow"
        style={{ transformOrigin: `0px ${PANDA_ADULT_ELBOW}px` }}>
        <path data-part="forearm" d={FOREARM} />
      </g>
    </g>
  </g>;
}
