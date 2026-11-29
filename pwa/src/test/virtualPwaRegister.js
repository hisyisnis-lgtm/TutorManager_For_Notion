// 컴포넌트 테스트가 훅을 명시적으로 mock하도록 한다. SW 등록·네트워크는 금지한다.
export function useRegisterSW() {
  throw new Error('컴포넌트 테스트에서 useRegisterSW를 mock해야 합니다.');
}
