// 마스코트 일러스트 전용 팔레트. UI 상태색과 분리해 원본의 평면 벡터 색을 유지한다.
export const PANDA_PALETTE = Object.freeze({
  ink: '#191916',
  inkLight: '#1c1d19',
  feedingInk: '#000000',
  fur: '#fffefa',
  furShade: '#fdfcf8',
  furEdge: '#ece8df',
  eye: '#ffffff',
  cheek: '#fd5d72',
  tongue: '#fe7355',
  scarf: '#840309',
  scarfFold: '#720107',
  scarfLight: '#940009',
  gold: '#e8bd55',
  goldLight: '#f5d877',
  goldEdge: '#d6a642',
  goldInk: '#9b7526',
  bamboo: '#6d995c',
  bambooLight: '#b7cf8e',
  shell: '#fff9e9',
  shellEdge: '#e9dfc4',
  shadow: '#dbd4c6',
  hand: '#ffffff',
  handShade: '#f2f2ef',
  handLight: '#ffffff',
  handCrease: '#30332f',
});

export const PANDA_MOTION_DURATION = Object.freeze({ eating: 1200, petting: 1100 });

export const PANDA_ADULT_ARM_JOINTS = {
  right: { x: 738, y: 716, bind: -20.6 },
  left: { x: 512, y: 716, bind: 20.6 },
};
export const PANDA_ADULT_ELBOW = 151;
export const PANDA_ADULT_WRIST = 211;

export const PANDA_STAGE_LABELS = [
  '알',
  '알에서 깨어나는 판다',
  '아기 판다',
  '어린이 판다',
  '청소년 판다',
  '다 자란 판다',
];
