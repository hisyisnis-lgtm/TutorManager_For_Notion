/** 명시된 성별 값만 정규화한다. 이름이나 사진으로 성별을 추정하지 않는다. */
export function normalizeStudentGender(value) {
  if (typeof value !== 'string') return null;
  switch (value.trim().toLowerCase()) {
    case 'male': case 'm': case '남성': case '남자': case '남':
      return 'male';
    case 'female': case 'f': case '여성': case '여자': case '여':
      return 'female';
    default:
      return null;
  }
}

export const STUDENT_GENDER_OPTIONS = [
  { value: '', label: '미설정' },
  { value: 'male', label: '남성' },
  { value: 'female', label: '여성' },
];
