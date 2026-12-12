// 계단식(`steps()`) 무한 애니메이션을 한 박자에 맞춘다 — 스피너는 초당 30번만 바뀌게 그렸는데(1/30초 단계), 각자 붙은 시각이
// 달라 바뀌는 순간이 어긋나면 합쳐서 다시 주사율만큼 그린다(실측 120 → 맞추면 30 + 내용 갱신). 시작 시각을 타임라인 0 에 두면
// 단계 길이가 1/30초인 애니메이션은 모두 같은 순간에 바뀐다 — 그래서 새 스피너의 길이 · 단계 수 · 지연은 1/30초의 배수로 쓴다.
// 시작 시각만 바꾸므로 CSS `animation-play-state`(최소화 정지 · theme.css)는 그대로 먹는다.

interface StepAnimation {
  readonly animationName?: string;
  startTime: number | null;
  readonly effect: {
    getComputedTiming(): { iterations?: number | null };
    getKeyframes?(): { easing?: string }[];
  } | null;
}

/** 계단식 무한 애니메이션이면 시작 시각을 타임라인 0 에 둔다. 맞췄으면 `true` */
export function alignStepAnimation(anim: StepAnimation): boolean {
  const effect = anim.effect;
  if (!effect || effect.getComputedTiming().iterations !== Infinity) return false;
  if (!effect.getKeyframes?.().some((k) => k.easing?.startsWith("steps("))) return false;
  if (anim.startTime === 0) return false;
  anim.startTime = 0;
  return true;
}

/** 문서에서 시작하는 CSS 애니메이션을 지켜 본다 — `animationstart` 는 거품이 올라와 리스너 하나로 된다 */
export function watchAnimationClock(): () => void {
  if (typeof document === "undefined") return () => {};
  const onStart = (ev: AnimationEvent) => {
    const target = ev.target;
    if (!(target instanceof Element) || typeof target.getAnimations !== "function") return;
    for (const anim of target.getAnimations()) {
      if ((anim as Animation & { animationName?: string }).animationName === ev.animationName) {
        alignStepAnimation(anim as unknown as StepAnimation);
      }
    }
  };
  document.addEventListener("animationstart", onStart, true);
  return () => document.removeEventListener("animationstart", onStart, true);
}
