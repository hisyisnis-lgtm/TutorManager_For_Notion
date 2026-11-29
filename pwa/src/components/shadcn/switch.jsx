"use client"

import * as React from "react"
import * as SwitchPrimitives from "@radix-ui/react-switch"

import { cn } from "@/lib/utils"
import { SWITCH_OFF } from '../../constants/theme.js'

/**
 * shadcn Switch (공식 소스 기반). 상류에서 바꾼 것 — 되돌리지 말 것:
 *  1. transition-colors → transition-[scale,background-color,border-color].
 *     전역 CSS의 press scale(§7.2-bis)을 특이도로 덮지 않기 위함 (button.jsx 4번과 동일).
 *  2. focus ring(ring-2·ring-offset) 제거. 상류의 outline-none도 함께 지웠다 —
 *     전역 :focus-visible 아웃라인(index.css, offset 2px)이 그대로 적용돼
 *     체크 상태(빨간 트랙)에서도 포커스가 보인다(WCAG 2.4.7, Accordion과 동일 패턴).
 */
const Switch = React.forwardRef(({ className, style, ...props }, ref) => (
  <SwitchPrimitives.Root
    className={cn(
      "peer relative inline-flex h-11 w-11 shrink-0 cursor-pointer items-center rounded-full border-0 bg-transparent before:absolute before:inset-x-0 before:top-1/2 before:h-6 before:-translate-y-1/2 before:rounded-full before:transition-colors before:duration-150 disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:before:bg-primary data-[state=unchecked]:before:bg-[var(--switch-off)]",
      className
    )}
    style={{ '--switch-off': SWITCH_OFF, ...style }}
    {...props}
    ref={ref}>
    <SwitchPrimitives.Thumb
      className={cn(
        "pointer-events-none relative block h-[18px] w-[18px] rounded-full bg-white ring-0 transition-transform duration-150 data-[state=checked]:translate-x-[23px] data-[state=unchecked]:translate-x-[3px]"
      )} />
  </SwitchPrimitives.Root>
))
Switch.displayName = SwitchPrimitives.Root.displayName

export { Switch }
